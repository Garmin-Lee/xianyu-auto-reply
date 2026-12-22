"""
每个账号的会话列表，存在后台内存里。

和闲鱼卖家工作台的做法一样：连上后取一次列表，之后只跟着推送更新，打开网页直接读这一份，
不再去查闲鱼。查列表太勤会被闲鱼限流，连列表都打不开。
"""
from __future__ import annotations

import asyncio
import json
import time
from typing import TYPE_CHECKING, Any

from loguru import logger

from common.db.redis_client import get_redis_client

from .conversation_parser import parse_conversation
from .rich_content import parse_rich_content

if TYPE_CHECKING:
    from .im_client import GoofishImClient

PAGE_SIZE = 20
MAX_PAGES = 8
INITIAL_COUNT = 50  # 连上后先取多少个买家
PAGE_GAP = 1.0  # 连着翻页太快会被闲鱼限流
MIN_REFRESH_GAP = 10
FLOW_CONTROL_CODE = "400600001"
CACHE_KEY = "chat:conversations:"
CACHE_TTL = 7 * 86400
CACHE_COUNT = 300


class ConversationListError(Exception):
    """闲鱼没有返回会话列表，消息可直接给用户看"""


def _millis(value: Any) -> int:
    value = int(value or 0)
    return value * 1000 if 0 < value < 1_000_000_000_000 else value


class ConversationStore:
    def __init__(self, account_id: str) -> None:
        self.account_id = account_id
        self.loaded = asyncio.Event()
        self.next_cursor: int | None = None
        self.has_more = False
        self._items: dict[str, dict] = {}
        self._lock = asyncio.Lock()  # 同一个账号同时只查一次列表
        self._refreshed_at = 0.0
        self._dirty = False

    # ==================== 存一份，重启后直接用 ====================

    async def restore(self) -> bool:
        """读上次存的列表；返回有没有读到"""
        try:
            raw = await (await get_redis_client()).get(f"{CACHE_KEY}{self.account_id}")
            if not raw:
                return False
            saved = json.loads(raw)
            self._items = {c["cid"]: c for c in saved["items"]} | self._items
            self.next_cursor, self.has_more = saved["nextCursor"], saved["hasMore"]
        except Exception as e:
            logger.warning(f"【{self.account_id}】读取存下的会话列表失败: {e}")
            return False
        self.loaded.set()
        return True

    async def save(self) -> None:
        if not self._dirty or not self.loaded.is_set():
            return
        self._dirty = False
        data = {"items": self.snapshot()[:CACHE_COUNT], "nextCursor": self.next_cursor, "hasMore": self.has_more}
        try:
            await (await get_redis_client()).set(
                f"{CACHE_KEY}{self.account_id}", json.dumps(data, ensure_ascii=False), ex=CACHE_TTL,
            )
        except Exception as e:
            self._dirty = True
            logger.warning(f"【{self.account_id}】保存会话列表失败: {e}")

    def _put(self, conversation: dict) -> None:
        self._items[conversation["cid"]] = conversation
        self._dirty = True

    # ==================== 读 ====================

    def snapshot(self) -> list[dict]:
        """当前列表，最近有消息的在前；返回副本，调用方可以改"""
        items = sorted(self._items.values(), key=lambda c: _millis(c["lastMessageTime"]), reverse=True)
        return [dict(c) for c in items]

    async def wait_loaded(self, timeout: float) -> None:
        try:
            await asyncio.wait_for(self.loaded.wait(), timeout)
        except asyncio.TimeoutError:
            pass

    # ==================== 查闲鱼 ====================

    async def load(self, client: "GoofishImClient") -> None:
        """连上闲鱼后取一次最近的会话"""
        async with self._lock:
            conversations, self.next_cursor, self.has_more = await self._read(client, None, INITIAL_COUNT)
            self._merge(conversations)
            self._refreshed_at = time.monotonic()
        self.loaded.set()

    async def load_by_ids(self, client: "GoofishImClient", cids: list[str]) -> int:
        """列表接口被限流时，用系统里记过的会话编号逐个查出来先顶上；返回取到几个"""
        count = 0
        for start in range(0, len(cids), PAGE_SIZE):
            if start:
                await asyncio.sleep(PAGE_GAP)
            body = await client.get_conversations_by_ids(cids[start:start + PAGE_SIZE])
            conversations = self._parse({"userConvs": body}, client.myid)
            self._merge(conversations)
            count += len(conversations)
        logger.info(f"【{self.account_id}】按会话编号查了 {len(cids)} 个，取到 {count} 个")
        if count:
            self.loaded.set()
        return count

    async def refresh(self, client: "GoofishImClient") -> None:
        """手动刷新：只查最新一页"""
        async with self._lock:
            if time.monotonic() - self._refreshed_at < MIN_REFRESH_GAP:
                return
            conversations, _, _ = await self._read(client, None, 1)
            self._merge(conversations)
            self._refreshed_at = time.monotonic()

    async def load_more(self, client: "GoofishImClient", cursor: int, limit: int) -> tuple[list[dict], int | None, bool]:
        """往下翻更早的会话，翻到的也留在后台"""
        async with self._lock:
            conversations, next_cursor, has_more = await self._read(client, cursor, limit)
            self._merge(conversations)
            if cursor == self.next_cursor:
                self.next_cursor, self.has_more = next_cursor, has_more
        return conversations, next_cursor, has_more

    async def _read(self, client: "GoofishImClient", cursor: int | None, limit: int) -> tuple[list[dict], int | None, bool]:
        """从 cursor 开始翻，直到凑够 limit 个买家（一页里混着工作台通知，去掉后可能只剩几个）"""
        found: dict[str, dict] = {}
        has_more = True
        for page in range(MAX_PAGES):
            if page:
                await asyncio.sleep(PAGE_GAP)
            body = await client.get_conversations(start_timestamp=cursor, limit=PAGE_SIZE)
            if not isinstance(body, dict) or "reason" in body:
                body = body if isinstance(body, dict) else {}
                logger.warning(f"【{self.account_id}】会话列表返回错误: code={body.get('code')}, reason={body.get('reason')}")
                if found:
                    break  # 前面几页已经拿到，剩下的下次再取
                limited = body.get("code") == FLOW_CONTROL_CODE
                raise ConversationListError("闲鱼限制了查询次数，请稍后再试" if limited else f"IM服务异常: {body.get('reason') or body.get('code')}")
            for conversation in self._parse(body, client.myid):
                found[conversation["cid"]] = conversation
            last_cursor, cursor = cursor, body.get("nextCursor")
            has_more = bool(body.get("hasMore")) and cursor is not None and cursor != last_cursor
            if not has_more or len(found) >= limit:
                break
        logger.info(f"【{self.account_id}】会话列表: 取到 {len(found)} 个买家会话, 翻了 {page + 1} 页")
        return list(found.values()), cursor, has_more

    @staticmethod
    def _parse(body: dict, my_id: str) -> list[dict]:
        convs = [
            item.get("singleChatUserConversation", item)
            for item in body.get("userConvs") or [] if isinstance(item, dict)
        ]
        return [c for c in (parse_conversation(conv, my_id) for conv in convs) if c]

    # ==================== 更新 ====================

    def merge_page(self, body: dict, my_id: str) -> bool:
        """定时核对时顺带更新；返回列表有没有变化"""
        return self._merge(self._parse(body, my_id))

    def _merge(self, conversations: list[dict]) -> bool:
        changed = False
        for conversation in conversations:
            old = self._items.get(conversation["cid"])
            if old:
                if _millis(old["lastMessageTime"]) > _millis(conversation["lastMessageTime"]):
                    # 查询期间推送先到了，最后一条消息以推送为准
                    keep = ("lastMessageTime", "lastMessageSummary", "unreadCount", "orderTag", "orderTagStyle")
                    conversation = {**conversation, **{key: old.get(key) for key in keep}}
                if not conversation.get("otherUserName"):
                    conversation = {**conversation, "otherUserName": old.get("otherUserName") or ""}
            if conversation != old:
                self._put(conversation)
                changed = True
        return changed

    def apply_message(self, event: dict) -> bool:
        """推送来了一条消息；返回 False 表示这是没见过的会话，要去补买家资料和商品图"""
        cid, message = event["cid"], event["message"]
        summary = "[图片]" if message["type"] == "image" else str(message["text"] or "")[:50]
        unread = 0 if message["isSelf"] else 1
        update = {"lastMessageSummary": summary, "lastMessageTime": message["time"]}
        if event.get("orderTag"):
            update |= {"orderTag": event["orderTag"], "orderTagStyle": event.get("orderTagStyle") or ""}
        old = self._items.get(cid)
        if old:
            if _millis(message["time"]) > _millis(old["lastMessageTime"]):
                self._put({**old, **update, "unreadCount": (old.get("unreadCount") or 0) + unread})
            return True
        self._put({
            "cid": cid, "rawCid": cid,
            "otherUserId": "" if message["isSelf"] else message["senderId"],
            "otherUserName": "" if message["isSelf"] else message["senderName"],
            "otherUserAvatar": "", "itemId": "", "itemPic": "", "itemTitle": "", "buyerRemark": "",
            "orderTag": "", "orderTagStyle": "", **update, "unreadCount": unread,
        })
        return False

    def apply_sent(self, cid: str, content: dict, created_at: int) -> None:
        """自己从网页发出去的消息"""
        if cid not in self._items:
            return
        rich = parse_rich_content(content)
        summary = "[图片]" if "image" in content else (rich or {}).get("text") or (content.get("text") or {}).get("text") or ""
        self._put({**self._items[cid], "lastMessageSummary": str(summary)[:50], "lastMessageTime": created_at})

    async def complete(self, client: "GoofishImClient", cid: str) -> None:
        """新会话只查它自己，把买家和商品图补上"""
        body = await client.get_conversations_by_ids([cid])
        self._merge(self._parse({"userConvs": body}, client.myid))

    def apply_order_tag(self, event: dict) -> None:
        cid = event["cid"]
        if cid in self._items:
            self._put({**self._items[cid], "orderTag": event["orderTag"], "orderTagStyle": event["orderTagStyle"]})

    def clear_unread(self, cid: str) -> None:
        if cid in self._items:
            self._put({**self._items[cid], "unreadCount": 0})

    def set_remark(self, cid: str, remark: str) -> None:
        if cid in self._items:
            self._put({**self._items[cid], "buyerRemark": remark})
