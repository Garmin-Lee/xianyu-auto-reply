"""
对齐闲鱼聊天推送的进度。

刚连上，或者积压的消息太多时，闲鱼会发一个 syncExtraType=1/2 的通知，表示先不推送了，
要客户端取一次服务端的进度再确认，之后才接着推。不处理的话，连接、心跳、查询都正常，
就是收不到聊天和付款消息。网页版闲鱼和卖家工作台都是这样做的。
"""
from __future__ import annotations

import asyncio
from typing import Any, Awaitable, Callable

from loguru import logger

# 发一个 LWP 请求并返回回执：(lwp, body) -> 回执
Request = Callable[[str, list], Awaitable[dict]]

RETRY_GAP = 2
MAX_ROUNDS = 3


def needs_align(frame: Any) -> bool:
    """这一帧是不是闲鱼在说「先不推送了，请重新对齐」"""
    body = frame.get("body") if isinstance(frame, dict) else None
    extra = body.get("syncExtraType") if isinstance(body, dict) else None
    return isinstance(extra, dict) and extra.get("type") in (1, 2)


class SyncAligner:
    """每条连接一个"""

    def __init__(self, account_id: str, request: Request) -> None:
        self.account_id = account_id
        self.aligned = False
        self._request = request
        self._running = False
        self._again = False

    async def align(self) -> None:
        """取服务端进度并确认；对齐过程中又收到通知就再来一次，最多几轮"""
        if self._running:
            self._again = True
            return
        self._running = True
        try:
            for round_no in range(MAX_ROUNDS):
                if round_no:
                    await asyncio.sleep(RETRY_GAP)
                self._again = False
                await self._align_once()
                if not self._again:
                    return
        except Exception as e:
            logger.warning(f"【{self.account_id}】对齐推送进度失败: {type(e).__name__}: {e}")
        finally:
            self._running = False

    async def _align_once(self) -> None:
        state = await self._request("/r/SyncStatus/getState", [{"topic": "sync"}])
        progress = state.get("body")
        if state.get("code") != 200 or not isinstance(progress, dict):
            raise RuntimeError(f"取进度返回 code={state.get('code')}")
        reply = await self._request("/r/SyncStatus/ackDiff", [progress])
        if reply.get("code") != 200:
            raise RuntimeError(f"确认进度返回 code={reply.get('code')}")
        self.aligned = True
        logger.info(f"【{self.account_id}】已和闲鱼对齐推送进度")
