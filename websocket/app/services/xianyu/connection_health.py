"""
自动发货连接体检。

闲鱼的聊天连接要用 Token 注册。Token 过期或被别处登录顶掉后，连接和心跳都还正常，
但收不到任何消息，表现为「显示在线、却不自动发货」。处理办法：
1. 注册时看闲鱼的回执，不接受就作废这个 Token、换新的重连
2. 连上以后每分钟确认一次查询能通，查不通就重连，不只看心跳
"""
from __future__ import annotations

import asyncio
import json
import time

from loguru import logger

from common.db.session import async_session_maker
from common.models.risk_control_log import XYRiskControlLog
from common.services.token_renewal_cache_service import delete_token_cache
from common.utils.xianyu_utils import generate_mid

REGISTER_TIMEOUT = 10
CHECK_INTERVAL = 60
CHECK_TIMEOUT = 20
RECHECK_DELAY = 5
MAX_RETRY_DELAY = 600
NOTIFY_AFTER_REJECTIONS = 3
TOKEN_REJECTED_EVENT_TYPE = "token_rejected"

OK, REJECTED, NO_REPLY = "ok", "rejected", "no_reply"


class TokenRejected(Exception):
    """闲鱼不接受这个 Token，连接收不到消息"""


def classify_reply(reply: dict) -> str:
    """判断会话查询的回执；流控等带其他原因的错误说明连接是通的"""
    body = reply.get("body")
    if reply.get("code") == 401 or (reply.get("code") == 400 and not body):
        return REJECTED
    return OK


class ConnectionHealth:
    def __init__(self, xianyu):
        self.xianyu = xianyu
        self.rejections = 0  # 连续被拒次数，体检通过后清零
        self.last_ok_at = 0.0
        self._early_frames: list[dict] = []

    # ==================== 注册 ====================

    async def wait_registered(self, ws, mid: str) -> None:
        """等注册回执，等待期间收到的其他消息先存着；没等到回执时交给后面的体检判断"""
        self._early_frames = []
        deadline = time.monotonic() + REGISTER_TIMEOUT
        while (remaining := deadline - time.monotonic()) > 0:
            try:
                frame = json.loads(await asyncio.wait_for(ws.recv(), timeout=remaining))
            except asyncio.TimeoutError:
                break
            except ValueError:
                continue
            if not isinstance(frame, dict):
                continue
            headers = frame.get("headers")
            if not isinstance(headers, dict) or str(headers.get("mid")) != mid:
                self._early_frames.append(frame)
                continue
            code = frame.get("code")
            if code == 401:
                raise TokenRejected(f"注册被拒: {str(frame.get('body'))[:200]}")
            if code != 200:
                logger.warning(f"【{self.xianyu.cookie_id}】注册返回 code={code}: {str(frame.get('body'))[:200]}")
            return
        logger.warning(f"【{self.xianyu.cookie_id}】{REGISTER_TIMEOUT}秒内没有收到注册回执")

    def take_early_frames(self) -> list[dict]:
        frames, self._early_frames = self._early_frames, []
        return frames

    # ==================== 体检 ====================

    async def watch(self, ws) -> None:
        """连接期间定时体检，连续两次不通过就关掉连接，由主循环重连"""
        while True:
            await asyncio.sleep(CHECK_INTERVAL)
            # 核对漏推时刚查成功过，说明连接是通的，不用再查一遍
            recently_ok = time.time() - self.xianyu.puller.last_ok_at < CHECK_INTERVAL * 1.5
            result = OK if recently_ok else await self.check(ws)
            if result != OK:
                await asyncio.sleep(RECHECK_DELAY)
                result = await self.check(ws)
            if result == OK:
                self.rejections = 0
                self.last_ok_at = time.time()
                logger.info(f"【{self.xianyu.cookie_id}】体检通过，{'推送正常' if self.xianyu.puller.push_alive else '闲鱼没有推送，正在主动核对消息'}")
                continue
            if self.xianyu.connection_manager.is_ws_closed(ws):
                return
            if result == REJECTED:
                logger.error(f"【{self.xianyu.cookie_id}】体检不通过：连接显示正常但收不到消息，准备换新令牌重连")
                await self.discard_token()
            else:
                logger.error(f"【{self.xianyu.cookie_id}】体检不通过：闲鱼没有回应，准备重连")
            await ws.close()
            return

    async def request(self, ws, lwp: str, body: list) -> dict:
        """在这条连接上发一个查询，返回回执"""
        mid = generate_mid()
        responses = self.xianyu._lwp_responses
        future = responses.register(ws, mid, CHECK_TIMEOUT)
        try:
            await ws.send(json.dumps({"lwp": lwp, "headers": {"mid": mid}, "body": body}))
            return await responses.wait(future, mid, CHECK_TIMEOUT)
        except BaseException:
            responses.discard(future, mid)
            raise

    async def check(self, ws) -> str:
        """查一条最新会话，只读，不影响未读和已读"""
        try:
            return classify_reply(await self.request(
                ws, "/r/Conversation/listNewestPagination", [9007199254740991, 1],
            ))
        except Exception as e:
            logger.warning(f"【{self.xianyu.cookie_id}】体检没有收到回应: {type(e).__name__}: {e}")
            return NO_REPLY

    # ==================== 换令牌 ====================

    async def discard_token(self) -> None:
        """作废被拒的 Token，下次连接会取新的；别的任务刚写入的新 Token 不动"""
        x = self.xianyu
        rejected, x.current_token = x.current_token, None
        x._using_expired_startup_token = False
        self.rejections += 1
        result = await delete_token_cache(token_user_id=x.myid, expected_token=rejected)
        logger.warning(f"【{x.cookie_id}】旧令牌已作废（连续第{self.rejections}次）: {result.message}")
        await self._record()
        if self.rejections == NOTIFY_AFTER_REJECTIONS:
            x._create_tracked_task(x.send_token_refresh_notification(
                f"连续{self.rejections}次换新令牌后仍收不到闲鱼消息，自动回复和自动发货已中断，请检查账号登录和 Token 接口",
                "token_rejected",
            ))

    def retry_delay(self) -> float:
        """第一次马上重连，之后逐渐拉长，避免反复调用收费接口"""
        if self.rejections <= 1:
            return 1
        return min(10 * 2 ** (self.rejections - 2), MAX_RETRY_DELAY)

    async def _record(self) -> None:
        x = self.xianyu
        try:
            async with async_session_maker() as session:
                session.add(XYRiskControlLog(
                    owner_id=x.user_id,
                    account_identifier=x.cookie_id,
                    event_type=TOKEN_REJECTED_EVENT_TYPE,
                    event_description="聊天令牌失效，系统收不到新消息",
                    processing_result=f"已作废旧令牌，换新的重连（连续第{self.rejections}次）",
                    processing_status="success",
                ))
                await session.commit()
        except Exception as e:
            logger.warning(f"【{x.cookie_id}】记录令牌失效日志失败: {e}")
