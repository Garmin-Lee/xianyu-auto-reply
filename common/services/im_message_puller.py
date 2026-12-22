"""
主动拉取漏推的聊天消息。

平时只靠闲鱼推送，这里隔一段时间核对一次最新会话，防止漏推。发现漏了就把消息还原成
推送的格式，交给原来的流程处理，并通知调用方重新对齐推送；恢复推送之前核对得勤一点。
"""
from __future__ import annotations

import asyncio
import base64
import json
import time
from collections import OrderedDict
from typing import Any, Awaitable, Callable

from loguru import logger

from common.utils.xianyu_message_parser import extract_push_message_ids

# 查会话列表太勤会被闲鱼限流，同一个账号的几条连接合在一起算；限流期间再去查，会一直解不开
SLOW_INTERVAL = 300
FAST_INTERVAL = 60
FLOW_CONTROL_WAIT = 900
MAX_BACKOFF = 600
FLOW_CONTROL_CODE = "400600001"
PUSH_GRACE_MS = 3000  # 推送正常时，刚发出的消息留给推送处理
MAX_AGE_MS = 10 * 60 * 1000  # 断线太久的旧消息不再补，订单由定时补发处理
CONVERSATION_LIMIT = 20
MESSAGE_LIMIT = 10
MAX_SEEN = 3000
MAX_CURSOR = 9007199254740991

# 发一个 LWP 请求并返回回执：(lwp, body) -> 回执
Request = Callable[[str, list], Awaitable[dict]]
Deliver = Callable[[dict], Awaitable[None]]


class FlowControlled(RuntimeError):
    """查得太勤，被闲鱼限流了"""


def to_push_message(message: dict) -> dict:
    """把会话列表、聊天记录里的消息还原成推送的格式"""
    custom = (message.get("content") or {}).get("custom") or {}
    raw = str(custom.get("data") or "")
    try:
        content = base64.b64decode(raw).decode("utf-8")
        json.loads(content)
    except Exception:
        content = raw
    extension = message.get("extension")
    if isinstance(extension, str):
        try:
            extension = json.loads(extension)
        except ValueError:
            extension = {}
    return {
        "1": {
            "1": {"1": (message.get("sender") or {}).get("uid") or ""},
            "2": message.get("cid") or "",
            "3": message.get("messageId") or "",
            "4": 0,
            "5": message.get("createAt") or 0,
            "6": {
                "1": 101,
                "3": {"1": "", "2": custom.get("summary") or "", "3": "", "4": custom.get("type") or 0, "5": content},
            },
            "10": extension if isinstance(extension, dict) else {},
        }
    }


class ImMessagePuller:
    """每个账号一个；断线重连后继续用同一个，才能补上断线期间的消息"""

    def __init__(
        self,
        account_id: str,
        my_id: str,
        deliver: Deliver,
        *,
        slow_interval: int = SLOW_INTERVAL,
        fast_interval: int = FAST_INTERVAL,
        on_missed: Callable[[], None] | None = None,
        on_page: Callable[[dict], None] | None = None,
    ) -> None:
        self.account_id = account_id
        self._my_id = my_id
        self.push_alive = True  # 没发现漏推之前都当作推送正常
        self.last_ok_at = 0.0  # 上次核对成功的时间
        self._deliver = deliver
        self._slow_interval = slow_interval
        self._fast_interval = fast_interval
        self._on_missed = on_missed
        self._on_page = on_page
        self._start_ms = int(time.time() * 1000)
        self._marks: dict[str, int] = {}  # 每个会话处理到什么时间
        self._seen: OrderedDict[str, None] = OrderedDict()
        self._pulled: OrderedDict[str, None] = OrderedDict()

    def note_push(self, message: dict) -> bool:
        """收到推送时登记；返回 False 表示这条已经主动拉取过，不用再处理"""
        ids = extract_push_message_ids(message)
        if not ids:
            return True
        duplicated = any(i in self._pulled for i in ids)
        self._remember(self._seen, ids)
        self.push_alive = True
        return not duplicated

    def is_own(self, message: dict) -> bool:
        return str(message["1"]["1"]["1"]).split("@")[0] == self._my_id

    def is_pulled(self, message: dict) -> bool:
        return any(i in self._pulled for i in extract_push_message_ids(message))

    async def run(self, request: Request, is_open: Callable[[], bool]) -> None:
        self.push_alive = True
        failures = 0
        limited = False
        while is_open():
            interval = self._slow_interval if self.push_alive else self._fast_interval
            backoff = min(interval * 2 ** failures, MAX_BACKOFF)
            await asyncio.sleep(FLOW_CONTROL_WAIT if limited else max(interval, backoff))
            limited = False
            if not is_open():
                return
            try:
                await self.poll(request)
                failures = 0
            except FlowControlled:
                limited = True
                logger.warning(f"【{self.account_id}】查会话被闲鱼限流，{FLOW_CONTROL_WAIT // 60}分钟内不再查，期间只靠推送")
            except Exception as e:
                failures = min(failures + 1, 5)
                logger.warning(f"【{self.account_id}】主动拉取消息失败: {type(e).__name__}: {e}")

    async def poll(self, request: Request) -> int:
        """查一次最新会话，处理没推过来的消息，返回处理了几条"""
        body = await self._query(request, "/r/Conversation/listNewestPagination", [MAX_CURSOR, CONVERSATION_LIMIT])
        self.last_ok_at = time.time()
        if self._on_page:
            self._on_page(body)
        now_ms = int(time.time() * 1000)
        floor = max(self._start_ms, now_ms - MAX_AGE_MS)
        missed: list[dict] = []
        for item in body.get("userConvs") or []:
            conv = item.get("singleChatUserConversation", item)
            last = (conv.get("lastMessage") or {}).get("message") or {}
            cid, created_at = last.get("cid"), int(last.get("createAt") or 0)
            since = max(self._marks.get(cid, 0), floor)
            if not cid or created_at <= since:
                continue
            if self.push_alive and now_ms - created_at < PUSH_GRACE_MS:
                continue
            if not self._is_seen(to_push_message(last)):
                missed += await self._read_missed(request, cid, since, last)
            self._marks[cid] = created_at

        # 自己发的消息不会推回发送它的那条连接，不能算漏推
        if not all(self.is_own(m) for m in missed):
            if self.push_alive:
                logger.warning(f"【{self.account_id}】闲鱼没有推送新消息，重新对齐推送，恢复前每{self._fast_interval}秒核对一次")
            self.push_alive = False
            if self._on_missed:
                self._on_missed()
        for message in sorted(missed, key=lambda m: m["1"]["5"]):
            ids = extract_push_message_ids(message)
            self._remember(self._seen, ids)
            self._remember(self._pulled, ids)
            logger.info(f"【{self.account_id}】主动拉取到消息: cid={message['1']['2']}, id={message['1']['3']}")
            await self._deliver(message)
        return len(missed)

    async def _read_missed(self, request: Request, cid: str, since: int, last: dict) -> list[dict]:
        """两次拉取之间可能来了好几条，会话列表只有最后一条，所以再查聊天记录"""
        body = await self._query(
            request, "/r/MessageManager/listUserMessages", [cid, False, MAX_CURSOR, MESSAGE_LIMIT, False],
        )
        messages = {last.get("messageId"): last}
        for model in body.get("userMessageModels") or []:
            message = model.get("message") or model
            messages[message.get("messageId")] = {**message, "cid": message.get("cid") or cid}
        pushes = [to_push_message(m) for m in messages.values() if since < int(m.get("createAt") or 0)]
        return [p for p in pushes if not self._is_seen(p)]

    @staticmethod
    async def _query(request: Request, lwp: str, params: list) -> dict[str, Any]:
        reply = await request(lwp, params)
        body = reply.get("body")
        if isinstance(body, dict) and body.get("code") == FLOW_CONTROL_CODE:
            raise FlowControlled(lwp)
        if not isinstance(body, dict) or "reason" in body:
            raise RuntimeError(f"{lwp} code={reply.get('code')} {str(body)[:120]}")
        return body

    def _is_seen(self, message: dict) -> bool:
        return any(i in self._seen for i in extract_push_message_ids(message))

    @staticmethod
    def _remember(store: OrderedDict[str, None], ids: tuple[str, ...]) -> None:
        for i in ids:
            store[i] = None
            store.move_to_end(i)
        while len(store) > MAX_SEEN:
            store.popitem(last=False)
