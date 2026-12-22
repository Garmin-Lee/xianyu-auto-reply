"""
闲鱼 IM 在线聊天客户端。

功能：管理连接，查询会话和聊天记录，发送及撤回消息。
令牌获取和协议收发分别由 im_token.py、im_transport.py 提供，保留原有客户端接口。
"""
from __future__ import annotations

import asyncio
import base64
import json
import time
from typing import Any, Callable, Dict, List, Optional, Set
from urllib.parse import urlencode

import aiohttp
from loguru import logger

from common.services.im_message_puller import ImMessagePuller
from common.services.im_sync import SyncAligner
from common.utils.xianyu_message_parser import extract_sent_message_id
from common.utils.xianyu_official_accounts import ensure_xianyu_message_recipient
from common.utils.xianyu_utils import generate_device_id, generate_mid, generate_uuid, trans_cookies
from .im_token import (
    CAPTCHA_KEYWORDS as CAPTCHA_KEYWORDS,
    CAPTCHA_MAX_RETRY as CAPTCHA_MAX_RETRY,
    ImTokenMixin,
)
from .im_transport import (
    HEARTBEAT_INTERVAL as HEARTBEAT_INTERVAL,
    REQUEST_TIMEOUT as REQUEST_TIMEOUT,
    TOKEN_INVALID_LWP_CODES as TOKEN_INVALID_LWP_CODES,
    TOKEN_REJECTED_CODE,
    ImRequestRejected as ImRequestRejected,
    ImTransportMixin,
)
from .push_message_parser import PushMessageParser
from .rich_content import parse_rich_content

WS_URL = "wss://wss-goofish.dingtalk.com/"
# 位置消息的地图图标，与闲鱼网页版一致
_LOCATION_ICON = "https://img.alicdn.com/imgextra/i4/O1CN01t5Yxwi1vA3LNVBAWU_!!6000000006131-2-tps-300-300.png"


class GoofishImClient(ImTokenMixin, ImTransportMixin):
    """闲鱼IM WebSocket客户端，用于获取会话列表和聊天记录"""

    def __init__(
        self,
        account_id: str,
        cookies_str: str,
        *,
        account_row_id: int | None = None,
    ):
        """
        初始化IM客户端

        Args:
            account_id: 账号ID（数据库account_id）
            cookies_str: Cookie字符串
            account_row_id: 账号数据库行 ID，供滑块成功后精准写回 Cookie
        """
        self.account_id = account_id
        self.account_row_id = account_row_id
        self.cookies_str = cookies_str
        self.cookies: Dict[str, str] = trans_cookies(cookies_str)
        self.myid: str = self.cookies.get("unb", "")
        self._last_token_cache_lookup_succeeded = True
        self.device_id: str = generate_device_id(self.myid)
        self.token: str = ""
        self._captcha_token_cache_saved = False

        # WebSocket相关
        self._ws: Optional[aiohttp.ClientWebSocketResponse] = None
        self._session: Optional[aiohttp.ClientSession] = None
        self._connected: bool = False
        self._registered: bool = False

        # 请求-响应配对
        self._pending: Dict[str, asyncio.Future] = {}
        # 连接代次 + 重连互斥：多个并发请求同时收到 400 时只重连一次，
        # 后到的请求发现代次已变化即直接复用新连接，不再重复断连
        self._conn_generation: int = 0
        self._reconnect_lock: asyncio.Lock = asyncio.Lock()
        # 后台任务
        self._recv_task: Optional[asyncio.Task] = None
        self._heartbeat_task: Optional[asyncio.Task] = None

        # 推送消息回调列表（用于向前端 WebSocket 转发实时消息）
        self._push_callbacks: List = []
        self._push_parser = PushMessageParser(account_id, self.myid)
        # 平时只靠推送，每 5 分钟核对一次；核对时拿到的会话顺带更新后台列表
        self.on_conversation_page: Optional[Callable[[Dict[str, Any]], None]] = None
        # 发送成功后更新后台列表：自己发的消息不会再推回这条连接
        self.on_sent: Optional[Callable[[str, Dict[str, Any], int], None]] = None
        self._puller = ImMessagePuller(
            account_id, self.myid, self._forward_push,
            slow_interval=300, fast_interval=60,
            on_missed=self._align_push, on_page=self._on_page,
        )
        self._pull_task: Optional[asyncio.Task] = None
        self._aligner: Optional[SyncAligner] = None
        self._background: Set[asyncio.Task] = set()

    # ==================== 连接管理 ====================

    async def connect(self, retry_rejected_token: bool = True) -> bool:
        """
        建立连接：获取Token -> 连接WebSocket -> 注册

        Args:
            retry_rejected_token: 缓存的 Token 被闲鱼作废时，是否换新 Token 再连一次
        Returns:
            是否连接成功
        """
        try:
            # 1. 获取IM Token
            self.token = await self._get_im_token()
            if not self.token:
                logger.error(f"【{self.account_id}】获取IM Token失败")
                return False
            logger.info(f"【{self.account_id}】获取IM Token成功")

            # 2. 建立WebSocket连接
            headers = {
                "Cookie": self.cookies_str,
                "Host": "wss-goofish.dingtalk.com",
                "Connection": "Upgrade",
                "Pragma": "no-cache",
                "Cache-Control": "no-cache",
                "User-Agent": (
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) "
                    "Chrome/146.0.0.0 Safari/537.36"
                ),
                "Origin": "https://www.goofish.com",
                "Accept-Encoding": "gzip, deflate, br, zstd",
                "Accept-Language": "zh-CN,zh;q=0.9",
            }
            self._session = aiohttp.ClientSession()
            # 超时策略（应对 wss:// 网络抖动）：
            # - total=None:      WebSocket 是长连接，原 total=30 会强制 30 秒后断开整个会话
            # - connect=30:      TCP + SSL/TLS 握手 + 连接池等待的超时（关键！wss 的 TLS 握手由此覆盖）
            # - sock_connect=30: 仅 TCP 三次握手超时（不含 TLS，作为 connect 的兜底）
            # - sock_read=None:  持久 WebSocket 不应有读超时（消息间隔可能很长）
            # - heartbeat=30:    aiohttp 库自身 PING 帧间隔 30 秒（与应用层心跳互补）
            self._ws = await self._session.ws_connect(
                WS_URL,
                headers=headers,
                heartbeat=30,
                timeout=aiohttp.ClientTimeout(
                    total=None,
                    connect=30,
                    sock_connect=30,
                    sock_read=None,
                ),
            )
            self._connected = True
            logger.info(f"【{self.account_id}】WebSocket连接成功")

            # 3. 启动消息接收循环
            self._recv_task = asyncio.create_task(self._recv_loop())

            # 4. 注册
            await self._register()
            self._registered = True
            logger.info(f"【{self.account_id}】IM注册成功")

            # 5. 注册后冷却（防止立即请求触发IM流控 400600001）
            await asyncio.sleep(3)

            # 6. 启动心跳
            self._heartbeat_task = asyncio.create_task(self._heartbeat_loop())
            self._pull_task = asyncio.create_task(
                self._puller.run(self._pull_request, lambda: self.is_connected)
            )

            return True

        except Exception as e:
            logger.error(f"【{self.account_id}】IM连接失败: {e}")
            await self.disconnect()
            if isinstance(e, ImRequestRejected) and e.code == TOKEN_REJECTED_CODE:
                await self._mark_cached_token_expired(self.token)
                if retry_rejected_token:
                    return await self.connect(retry_rejected_token=False)
            return False

    async def disconnect(self):
        """断开连接，释放资源"""
        self._connected = False
        self._registered = False

        # 取消后台任务
        for task in [self._heartbeat_task, self._recv_task, self._pull_task]:
            if task and not task.done():
                task.cancel()
                try:
                    await task
                except asyncio.CancelledError:
                    pass

        self._heartbeat_task = None
        self._recv_task = None
        self._pull_task = None

        # 拒绝所有待处理请求
        for mid, future in self._pending.items():
            if not future.done():
                future.set_exception(Exception("连接已断开"))
        self._pending.clear()

        # 关闭WebSocket
        if self._ws and not self._ws.closed:
            try:
                await self._ws.close()
            except Exception:
                pass
        self._ws = None

        # 关闭HTTP会话
        if self._session and not self._session.closed:
            try:
                await self._session.close()
            except Exception:
                pass
        self._session = None

        logger.info(f"【{self.account_id}】IM连接已断开")

    @property
    def is_connected(self) -> bool:
        """是否已连接并注册（含底层 ws 真实状态双重检查，避免标志位与实际连接不同步）"""
        return (
            self._connected
            and self._registered
            and self._ws is not None
            and not self._ws.closed
        )

    # ==================== 业务接口 ====================

    async def get_conversations(
        self, start_timestamp: Optional[int] = None, limit: int = 20
    ) -> Dict[str, Any]:
        """
        查一页会话列表。被限流时返回带 reason 的内容，由调用方决定什么时候再查

        Args:
            start_timestamp: 开始时间戳，首页传None(使用MAX_SAFE_INTEGER)，翻页传nextCursor
            limit: 每页数量

        Returns:
            包含 hasMore, nextCursor, userConvs 的字典
        """
        if start_timestamp is None:
            start_timestamp = 9007199254740991  # Number.MAX_SAFE_INTEGER

        def _build():
            mid = generate_mid()
            return mid, {
                "lwp": "/r/Conversation/listNewestPagination",
                "headers": {"mid": mid},
                "body": [start_timestamp, limit],
            }

        # code=400 时会先刷新 Token 重连再重试一次（查询幂等，可安全重试）
        response = await self._send_and_wait_with_retry(_build)
        return response.get("body", {})

    async def get_conversations_by_ids(self, cids: List[str]) -> List[Dict[str, Any]]:
        """按会话 ID 查会话，用来补新会话的买家和商品信息"""
        full_cids = [cid if "@goofish" in cid else f"{cid}@goofish" for cid in cids]
        response = await self._lwp("/r/Conversation/getByCids", [full_cids])
        body = response.get("body")
        return body if isinstance(body, list) else []

    def _on_page(self, body: Dict[str, Any]) -> None:
        if self.on_conversation_page:
            self.on_conversation_page(body)

    async def get_messages(
        self,
        cid: str,
        start_timestamp: Optional[int] = None,
        limit: int = 20,
    ) -> Dict[str, Any]:
        """
        获取单个会话的聊天记录

        Args:
            cid: 会话ID（不含@goofish后缀）
            start_timestamp: 开始时间戳，首页传None，翻页传nextCursor
            limit: 每页数量

        Returns:
            包含 hasMore, nextCursor, userMessageModels 的字典
        """
        if start_timestamp is None:
            start_timestamp = 9007199254740991

        # 确保cid带@goofish后缀
        full_cid = cid if "@goofish" in cid else f"{cid}@goofish"

        def _build():
            mid = generate_mid()
            return mid, {
                "lwp": "/r/MessageManager/listUserMessages",
                "headers": {"mid": mid},
                "body": [full_cid, False, start_timestamp, limit, False],
            }

        # code=400 时会先刷新 Token 重连再重试一次（查询幂等，可安全重试）
        response = await self._send_and_wait_with_retry(_build)
        return response.get("body", {})

    async def send_text_message(
        self, cid: str, to_user_id: str, text: str
    ) -> Dict[str, Any]:
        """
        发送文本消息

        参照 XianYuApis-master/goofish_live.py 的 send_msg 实现

        Args:
            cid: 会话ID（不含@goofish后缀）
            to_user_id: 对方用户ID
            text: 消息文本

        Returns:
            IM服务器响应
        Raises:
            ValueError: 接收方是禁止发送消息的官方机器人。
        """
        return await self._send_content(cid, to_user_id, {"contentType": 1, "text": {"text": text}})

    async def send_image_message(
        self,
        cid: str,
        to_user_id: str,
        image_url: str,
        width: int = 800,
        height: int = 600,
    ) -> Dict[str, Any]:
        """
        发送图片消息

        与 send_text_message 协议一致，仅消息体内容为 contentType=2 的图片结构。
        图片必须是已上传到闲鱼CDN的可访问URL（通过 ImageUploader 上传得到）。

        Args:
            cid: 会话ID（不含@goofish后缀）
            to_user_id: 对方用户ID
            image_url: 闲鱼CDN图片URL
            width: 图片宽度（像素），用于前端按比例渲染
            height: 图片高度（像素）

        Returns:
            包含 response、messageId、uuid 的结果字典
        Raises:
            ValueError: 接收方是禁止发送消息的官方机器人。
        """
        # pics 数组格式，与官方协议一致
        return await self._send_content(cid, to_user_id, {
            "contentType": 2,
            "image": {"pics": [{"height": int(height), "type": 0, "url": image_url, "width": int(width)}]},
        })

    async def send_item_card(self, cid: str, to_user_id: str, item: Dict[str, Any]) -> Dict[str, Any]:
        """发送宝贝卡片，item 含 itemId、title、pic、price"""
        return await self._send_card(cid, to_user_id, {
            "contentType": 7,
            "itemCard": {
                "itemTip": "我想要",
                "item": {
                    "itemId": item["itemId"],
                    "mainPic": item["pic"],
                    "price": f"¥{item['price']}",
                    "title": item["title"],
                },
            },
        })

    async def send_location(self, cid: str, to_user_id: str, place: Dict[str, Any]) -> Dict[str, Any]:
        """发送位置，place 含 name、address、latitude、longitude"""
        url = "https://market.m.taobao.com/app/idleFish-F2e/fish-base/pages/map-for-im/index.html?" + urlencode({
            "role": "consumer",
            "latitude": place["latitude"],
            "longitude": place["longitude"],
            "mainTitle": place["name"],
            "subTitle": place["address"],
        })
        return await self._send_card(cid, to_user_id, {
            "contentType": 30,
            "locationCard": {
                "action": {"actionType": 4, "page": {"url": url}},
                "height": 0,
                "width": 0,
                "title": place["name"],
                "content": place["address"],
                "jumpUrl": url,
                "latitude": str(place["latitude"]),
                "longitude": str(place["longitude"]),
                "showSender": False,
                "url": _LOCATION_ICON,
            },
        })

    async def send_file(self, cid: str, to_user_id: str, file: Dict[str, Any]) -> Dict[str, Any]:
        """发送已上传的文件，file 含 fileKey、displayName、fileSize、fileType"""
        return await self._send_card(cid, to_user_id, {"contentType": 33, "file": file})

    async def _send_card(self, cid: str, to_user_id: str, content: Dict[str, Any]) -> Dict[str, Any]:
        """发送卡片类消息，结果里带上前端展示用的卡片字段"""
        result = await self._send_content(cid, to_user_id, content, custom_type=content["contentType"])
        return {**result, "card": (parse_rich_content(content) or {}).get("card")}

    async def _send_content(
        self, cid: str, to_user_id: str, content: Dict[str, Any], custom_type: int = 1
    ) -> Dict[str, Any]:
        """发送一条消息，各类消息只有内容不同

        Raises:
            ValueError: 接收方是禁止发送消息的官方机器人。
        """
        ensure_xianyu_message_recipient(to_user_id)
        full_cid = cid if "@goofish" in cid else f"{cid}@goofish"
        full_to = to_user_id if "@goofish" in to_user_id else f"{to_user_id}@goofish"
        full_self = f"{self.myid}@goofish"
        data_b64 = base64.b64encode(json.dumps(content, ensure_ascii=False).encode("utf-8")).decode("utf-8")

        mid = generate_mid()
        message_uuid = generate_uuid()
        msg = {
            "lwp": "/r/MessageSend/sendByReceiverScope",
            "headers": {"mid": mid},
            "body": [
                {
                    "uuid": message_uuid,
                    "cid": full_cid,
                    "conversationType": 1,
                    "content": {
                        "contentType": 101,
                        "custom": {"type": custom_type, "data": data_b64},
                    },
                    "redPointPolicy": 0,
                    "extension": {"extJson": "{}"},
                    "ctx": {"appVersion": "1.0", "platform": "web"},
                    "mtags": {},
                    "msgReadStatusSetting": 1,
                },
                {"actualReceivers": [full_to, full_self]},
            ],
        }
        # 发送非幂等：code=400 时只刷新 Token 重连、不自动重发，避免重复发送同一条消息
        response = await self._send_and_wait_with_retry(
            lambda: (mid, msg), retry_after_reconnect=False
        )
        # IM 服务端对违规内容会返回带 reason 的 body（如 CSI_FORBID 安全拦截），
        # 此时虽然响应携带 body 不会在 _send_and_wait 抛错，但消息实际未送达，
        # 需在此识别为发送失败并抛出明文原因，供上层反馈给前端。
        self._raise_if_send_rejected(response)
        if self.on_sent:
            body = response.get("body")
            created_at = body.get("createAt") if isinstance(body, dict) else None
            self.on_sent(full_cid.split("@")[0], content, int(created_at or time.time() * 1000))
        # 解析服务端返回的 messageId，供消息撤回功能使用
        return {"response": response, "messageId": extract_sent_message_id(response), "uuid": message_uuid}

    async def recall_message(self, message_id: str) -> Dict[str, Any]:
        """通过闲鱼官方 IM 协议撤回一条消息"""
        mid = generate_mid()
        # 撤回同样按非幂等处理：code=400 只重连不自动重发，由用户再点一次撤回
        response = await self._send_and_wait_with_retry(
            lambda: (mid, {
                "lwp": "/r/MessageManager/recallMessage",
                "headers": {"mid": mid},
                "body": [message_id],
            }),
            retry_after_reconnect=False,
        )
        if response.get("code") != 200:
            body = response.get("body", {})
            reason = body.get("reason") if isinstance(body, dict) else ""
            raise RuntimeError(reason or "闲鱼未确认撤回成功")
        return response

    async def mark_read(self, cid: str) -> None:
        """把会话标为已读：买家会看到「已读」，同时清掉闲鱼上的未读数

        只在用户点「已读」时调用；打开会话、拉聊天记录都不会发已读回执。
        """
        body = await self.get_messages(cid, limit=50)
        messages = [m.get("message") or {} for m in body.get("userMessageModels") or []]
        incoming = [m for m in messages if m.get("messageId") and not self._is_own_message(m)]
        if incoming:
            await self._lwp("/r/MessageStatus/read", [[str(m["messageId"]) for m in incoming]])
        if messages and messages[0].get("messageId"):  # 第一条是最新的
            full_cid = cid if "@goofish" in cid else f"{cid}@goofish"
            await self._lwp("/r/Conversation/clearRedPoint", [[
                {"cid": full_cid, "messageId": str(messages[0]["messageId"])}
            ]])

    def _is_own_message(self, message: Dict[str, Any]) -> bool:
        extension = message.get("extension")
        sender = (message.get("sender") or {}).get("uid") or (
            extension.get("senderUserId") if isinstance(extension, dict) else ""
        )
        return str(sender or "").split("@")[0] == self.myid

    async def _lwp(self, path: str, body: List[Any]) -> Dict[str, Any]:
        """发一个 LWP 请求，闲鱼没有确认成功时抛出原因"""
        mid = generate_mid()
        response = await self._send_and_wait_with_retry(
            lambda: (mid, {"lwp": path, "headers": {"mid": mid}, "body": body})
        )
        if response.get("code") != 200:
            detail = response.get("body")
            raise RuntimeError((detail.get("reason") if isinstance(detail, dict) else "") or "闲鱼未确认操作成功")
        return response

    @staticmethod
    def _raise_if_send_rejected(response: Dict[str, Any]) -> None:
        """检查发送响应是否被 IM 服务端拒绝（如安全拦截），是则抛出明文原因

        Args:
            response: IM 服务器返回的完整响应

        Raises:
            Exception: 当响应 body 含 reason（业务错误）时抛出，message 为服务端原因文案
        """
        if not isinstance(response, dict):
            return
        body = response.get("body", {})
        if isinstance(body, dict) and body.get("reason"):
            reason = body.get("reason", "")
            more_info = body.get("moreInfo", "")
            # moreInfo 形如 "CSI_FORBID||安全拦截"，附在原因后便于定位拦截类型
            detail = f"{reason}（{more_info}）" if more_info else reason
            raise Exception(detail)
