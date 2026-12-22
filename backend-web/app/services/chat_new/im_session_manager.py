"""
IM会话管理器

功能：
1. 管理多账号的GoofishImClient实例（单例模式）
2. 根据account_id获取或创建IM客户端连接
3. 断开指定账号连接
4. 从数据库获取账号Cookie
5. 管理前端WebSocket客户端，将IM推送消息转发给前端
6. 服务启动后自动连上所有启用的账号并保持在线，打开聊天页时不用再等连接
"""
import asyncio
import json
import time
from typing import Any, Callable, Dict, List, Optional, Set

from loguru import logger
from sqlalchemy import func, select
from starlette.websockets import WebSocket

from common.db.session import async_session_maker
from common.models import XYAccount, XYOrder
from common.models.auto_reply_message_log import XYAutoReplyMessageLog
from common.utils.cookie_refresh import is_account_session_cooled

from .conversation_store import ConversationStore
from .im_client import GoofishImClient


# 每隔多久检查一次哪些账号掉线了
KEEP_ALIVE_INTERVAL = 30
# 连接失败后等多久再试：第一次 1 分钟，之后翻倍，最长 30 分钟
RETRY_DELAY = 60
MAX_RETRY_DELAY = 1800
# 取会话列表失败（多半是被限流）后等多久再试，之后翻倍；试得太勤反而一直解不开
LIST_RETRY_DELAY = 900
LIST_RETRIES = 6
# 被限流时先用系统里记过的会话编号顶上，最多查多少个
KNOWN_CONVERSATIONS = 60


class ImSessionManager:
    """IM会话管理器（单例），管理多账号的IM WebSocket客户端"""

    _instance: Optional["ImSessionManager"] = None

    def __init__(self):
        # account_id -> GoofishImClient
        self.clients: Dict[str, GoofishImClient] = {}
        self._lock = asyncio.Lock()
        # 前端 WebSocket 客户端: account_id -> Set[WebSocket]
        self._ws_clients: Dict[str, Set[WebSocket]] = {}
        # 保持在线：连续失败次数、下次可以重试的时间、上次检查时就已掉线的账号
        self._failures: Dict[str, int] = {}
        self._retry_at: Dict[str, float] = {}
        self._offline_seen: Set[str] = set()
        # 每个账号的会话列表，断线重连后继续用
        self._stores: Dict[str, ConversationStore] = {}
        self._background: Set[asyncio.Task] = set()

    @classmethod
    def get_instance(cls) -> "ImSessionManager":
        """获取单例实例"""
        if cls._instance is None:
            cls._instance = ImSessionManager()
        return cls._instance

    async def get_or_connect(self, account_id: str) -> GoofishImClient:
        """
        获取已连接的客户端，或新建连接

        Args:
            account_id: 账号ID

        Returns:
            已连接的GoofishImClient

        Raises:
            ValueError: 账号不存在或Cookie为空
            Exception: 连接失败
        """
        async with self._lock:
            # 已有连接且仍在线，直接返回
            if account_id in self.clients:
                client = self.clients[account_id]
                if client.is_connected:
                    return client
                # 已断开，清理后重建
                await client.disconnect()
                del self.clients[account_id]

            # 从数据库获取账号行 ID 和 Cookie，供滑块成功后精准持久化。
            account_context = await self._get_account_context(account_id)
            if not account_context:
                raise ValueError(f"账号Cookie为空: {account_id}")
            account_row_id, cookies_str = account_context

            # 创建并连接
            client = GoofishImClient(
                account_id,
                cookies_str,
                account_row_id=account_row_id,
            )
            success = await client.connect()
            if not success:
                raise Exception(f"IM连接失败: {account_id}")

            self.clients[account_id] = client
            self._ensure_push_callback(account_id, client)
            client.on_sent = self.store(account_id).apply_sent
            client.on_conversation_page = lambda body: self._on_conversation_page(account_id, client, body)
            self._spawn(self._load_conversations(account_id, client))
            return client

    # ==================== 会话列表 ====================

    def store(self, account_id: str) -> ConversationStore:
        return self._stores.setdefault(account_id, ConversationStore(account_id))

    def _spawn(self, coro) -> None:
        task = asyncio.create_task(coro)
        self._background.add(task)
        task.add_done_callback(self._background.discard)

    async def _load_conversations(self, account_id: str, client: GoofishImClient) -> None:
        """连上后在后台取一次列表，取到了通知网页；重启前存过的先拿来用"""
        store = self.store(account_id)
        if not store.loaded.is_set() and await store.restore():
            await self._broadcast(account_id, {"event": "conversations_changed"})
        for attempt in range(LIST_RETRIES):
            if attempt:
                await asyncio.sleep(LIST_RETRY_DELAY * 2 ** (attempt - 1))
            if self.clients.get(account_id) is not client:
                return
            try:
                await store.load(client)
                await self._broadcast(account_id, {"event": "conversations_changed"})
                return
            except Exception as e:
                logger.warning(f"【{account_id}】取会话列表失败（第{attempt + 1}次）: {e}")
            if not store.loaded.is_set():
                try:
                    await store.load_by_ids(client, await self._known_conversations(account_id))
                    await self._broadcast(account_id, {"event": "conversations_changed"})
                except Exception as e:
                    logger.warning(f"【{account_id}】按会话编号取列表失败: {e}")

    @staticmethod
    async def _known_conversations(account_id: str) -> List[str]:
        """订单和自动回复记录里出现过的会话编号，最近的在前"""
        latest: Dict[str, Any] = {}
        async with async_session_maker() as db:
            for model, moment in ((XYOrder, XYOrder.placed_at), (XYAutoReplyMessageLog, XYAutoReplyMessageLog.created_at)):
                rows = await db.execute(
                    select(model.chat_id, func.max(moment))
                    .where(model.account_id == account_id, model.chat_id.is_not(None), model.chat_id != "")
                    .group_by(model.chat_id).order_by(func.max(moment).desc()).limit(KNOWN_CONVERSATIONS)
                )
                for chat_id, at in rows.all():
                    if at and str(chat_id).split("@")[0].isdigit():
                        cid = str(chat_id).split("@")[0]
                        latest[cid] = max(latest.get(cid, at), at)
        return sorted(latest, key=lambda cid: latest[cid], reverse=True)[:KNOWN_CONVERSATIONS]

    def _on_conversation_page(self, account_id: str, client: GoofishImClient, body: dict) -> None:
        if self.store(account_id).merge_page(body, client.myid):
            self._spawn(self._broadcast(account_id, {"event": "conversations_changed"}))

    async def _complete_conversation(self, account_id: str, client: GoofishImClient, cid: str) -> None:
        try:
            await self.store(account_id).complete(client, cid)
            await self._broadcast(account_id, {"event": "conversations_changed"})
        except Exception as e:
            logger.warning(f"【{account_id}】补新会话的资料失败，等下次核对时更新: {e}")

    # ==================== 保持在线 ====================

    async def keep_connected(self) -> None:
        """常驻任务：服务启动后连上所有启用的账号，掉线自动重连"""
        while True:
            try:
                await self._connect_offline_accounts()
            except asyncio.CancelledError:
                raise
            except Exception as e:
                logger.error(f"检查在线聊天连接失败: {e}")
            for store in list(self._stores.values()):
                await store.save()
            await asyncio.sleep(KEEP_ALIVE_INTERVAL)

    async def _connect_offline_accounts(self) -> None:
        async with async_session_maker() as db:
            rows = (await db.execute(
                select(XYAccount.account_id, XYAccount.status)
                .where(XYAccount.cookie.isnot(None), XYAccount.cookie != "")
                .order_by(XYAccount.id)
            )).all()

        # 账号已删除或退出登录的，断开连接
        for account_id in set(self.clients) - {row.account_id for row in rows}:
            await self.disconnect(account_id)

        for account_id in [row.account_id for row in rows if row.status == "active"]:
            client = self.clients.get(account_id)
            if client and client.is_connected:
                self._failures.pop(account_id, None)
                self._retry_at.pop(account_id, None)
                self._offline_seen.discard(account_id)
                continue
            if client and account_id not in self._offline_seen:
                # 客户端可能正在自己刷新令牌重连，等到下一次检查还没恢复再处理
                self._offline_seen.add(account_id)
                continue
            if time.monotonic() < self._retry_at.get(account_id, 0) or is_account_session_cooled(account_id):
                continue
            try:
                await self.get_or_connect(account_id)
                logger.info(f"【{account_id}】在线聊天已自动连接")
                await self._refresh_profile(account_id)
            except Exception as e:
                failures = self._failures.get(account_id, 0) + 1
                delay = min(RETRY_DELAY * 2 ** (failures - 1), MAX_RETRY_DELAY)
                self._failures[account_id] = failures
                self._retry_at[account_id] = time.monotonic() + delay
                logger.warning(f"【{account_id}】在线聊天自动连接失败（第{failures}次），{delay}秒后重试: {e}")

    async def _refresh_profile(self, account_id: str) -> None:
        """连上后更新账号的昵称、头像和鱼小铺等级，失败不影响聊天"""
        from .workbench_service import refresh_profile  # 该模块依赖账号模型，用到时再导入

        try:
            async with async_session_maker() as db:
                account = (await db.execute(
                    select(XYAccount).where(XYAccount.account_id == account_id)
                )).scalar_one()
                db.expunge(account)
            await refresh_profile(account)
        except Exception as e:
            logger.warning(f"【{account_id}】更新账号资料失败: {e}")

    async def disconnect(self, account_id: str):
        """
        断开指定账号的IM连接

        Args:
            account_id: 账号ID
        """
        async with self._lock:
            client = self.clients.pop(account_id, None)
            if client:
                await client.disconnect()
                logger.info(f"【{account_id}】IM会话已断开并移除")

    async def disconnect_all(self):
        """断开所有连接"""
        async with self._lock:
            for account_id, client in list(self.clients.items()):
                try:
                    await client.disconnect()
                except Exception as e:
                    logger.warning(f"【{account_id}】断开连接异常: {e}")
            self.clients.clear()
            logger.info("所有IM会话已断开")

    def get_connected_account_ids(self) -> list:
        """获取所有已连接的账号ID列表"""
        return [
            aid for aid, client in self.clients.items()
            if client.is_connected
        ]

    # ==================== 前端 WebSocket 客户端管理 ====================

    async def register_ws_client(self, account_id: str, ws: WebSocket):
        """
        注册前端 WebSocket 客户端，同时在 IM 客户端上挂载推送回调

        Args:
            account_id: 账号ID
            ws: 前端 WebSocket 连接
        """
        if account_id not in self._ws_clients:
            self._ws_clients[account_id] = set()
        self._ws_clients[account_id].add(ws)
        logger.info(f"【{account_id}】前端WebSocket客户端已注册，当前连接数: {len(self._ws_clients[account_id])}")

        # 确保 IM 客户端上已挂载推送回调
        client = self.clients.get(account_id)
        if client and client.is_connected:
            self._ensure_push_callback(account_id, client)

    async def unregister_ws_client(self, account_id: str, ws: WebSocket):
        """
        注销前端 WebSocket 客户端

        Args:
            account_id: 账号ID
            ws: 前端 WebSocket 连接
        """
        clients = self._ws_clients.get(account_id)
        if clients:
            clients.discard(ws)
            if not clients:
                del self._ws_clients[account_id]
        logger.info(
            f"【{account_id}】前端WebSocket客户端已注销，"
            f"剩余连接数: {len(self._ws_clients.get(account_id, set()))}"
        )

    async def _broadcast(self, account_id: str, event: dict) -> None:
        """发给这个账号所有打开的网页"""
        payload = json.dumps(event, ensure_ascii=False)
        for ws in list(self._ws_clients.get(account_id, ())):
            try:
                await ws.send_text(payload)
            except Exception:
                await self.unregister_ws_client(account_id, ws)

    def _ensure_push_callback(self, account_id: str, client: GoofishImClient):
        """确保 IM 客户端上已挂载推送回调（避免重复注册）"""
        # 用属性标记是否已挂载
        if getattr(client, "_push_cb_registered", False):
            return

        async def _on_push(parsed_msg: dict):
            """先更新后台的会话列表，再转发给网页"""
            if parsed_msg.get("event") == "new_message" and parsed_msg.get("cid"):
                if not self.store(account_id).apply_message(parsed_msg):
                    self._spawn(self._complete_conversation(account_id, client, parsed_msg["cid"]))
            if parsed_msg.get("event") == "order_tag":
                self.store(account_id).apply_order_tag(parsed_msg)
                parsed_msg = {"event": "conversations_changed"}
            await self._broadcast(account_id, parsed_msg)

        client.add_push_callback(_on_push)
        client._push_cb_registered = True
        logger.info(f"【{account_id}】IM推送回调已挂载")

    async def _get_account_context(self, account_id: str) -> tuple[int, str] | None:
        """
        从数据库获取账号行 ID 和 Cookie。

        Args:
            account_id: 账号ID

        Returns:
            ``(账号行ID, Cookie字符串)``，账号不存在或 Cookie 为空时返回 ``None``。
        """
        try:
            async with async_session_maker() as db:
                result = await db.execute(
                    select(XYAccount).where(
                        XYAccount.account_id == account_id
                    )
                )
                account = result.scalar_one_or_none()

                if not account:
                    logger.error(
                        f"【{account_id}】数据库中未找到账号"
                    )
                    return None

                if not account.cookie:
                    logger.error(
                        f"【{account_id}】账号Cookie为空"
                    )
                    return None

                return int(account.id), account.cookie

        except Exception as e:
            logger.error(f"【{account_id}】获取账号Cookie失败: {e}")
            return None


def get_im_session_manager() -> ImSessionManager:
    """获取IM会话管理器单例的快捷方法"""
    return ImSessionManager.get_instance()
