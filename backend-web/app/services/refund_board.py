"""
所有账号还没处理完的退款，退款页面和到期提醒共用。

闲鱼规定买家申请退款后，卖家一直不处理会到期自动退款。没用过的卡密申请时就禁用了，
等它自动退也没有损失；用过的要在到期前决定同意还是拒绝。
"""
from __future__ import annotations

import asyncio
import re
import time
from datetime import datetime, timedelta

from loguru import logger
from sqlalchemy import select

from app.services.chat_new.workbench_service import WorkbenchError, list_active_refunds
from common.db.session import async_session_maker
from common.models import XYAccount, XYOrder
from common.services.refund_cancel_service import KEPT_USED_NOTE
from common.utils.time_utils import get_beijing_now_naive

STALE_SECONDS = 600  # 提醒用的数据超过这么久就在后台更新
MIN_REFRESH_SECONDS = 15
_AUTO_REFUND = re.compile(r"(?:(\d+)天)?(?:(\d+)小?时)?(?:(\d+)分钟?)?(?:\d+秒)?后[^，,]*[，,]\s*将?自动退款")


def card_state(row: XYOrder) -> str:
    """退款中的订单，卡密有没有用过（来自「退款自动禁用卡密」的结果）：unused、used，空的是不清楚"""
    reason = row.unregister_error_reason or ""
    if reason.startswith(KEPT_USED_NOTE):
        return "used"
    return "unused" if row.is_unregistered and not reason else ""


def parse_deadline(text: str, now: datetime) -> datetime | None:
    """「2天23时18分后未处理，将自动退款」→ 自动退款的时间"""
    match = _AUTO_REFUND.search(text or "")
    if not match or not any(match.groups()):
        return None
    days, hours, minutes = (int(part or 0) for part in match.groups())
    return now + timedelta(days=days, hours=hours, minutes=minutes)


class RefundBoard:
    def __init__(self) -> None:
        self._by_account: dict[str, list[dict]] = {}
        self._errors: dict[str, str] = {}
        self._loaded_at = 0.0
        self._lock = asyncio.Lock()
        self._task: asyncio.Task | None = None

    async def load(self, force: bool = False) -> dict:
        """查所有启用账号的退款；某个账号查不到时保留它上次的结果并说明"""
        async with self._lock:
            age = time.monotonic() - self._loaded_at
            if not self._loaded_at or age > (MIN_REFRESH_SECONDS if force else STALE_SECONDS):
                await self._refresh()
        return {"refunds": self.current(), "errors": list(self._errors.values())}

    def current(self) -> list[dict]:
        """快到期的在前"""
        refunds = [refund for items in self._by_account.values() for refund in items]
        return sorted(refunds, key=lambda r: (r["deadline"] or "9999", r["createTime"]))

    def current_or_refresh(self) -> list[dict]:
        """立即返回手头的数据，旧了就在后台更新，不让调用方等"""
        stale = not self._loaded_at or time.monotonic() - self._loaded_at > STALE_SECONDS
        if stale and not (self._task and not self._task.done()):
            self._task = asyncio.create_task(self._refresh_quietly())
        return self.current()

    async def _refresh_quietly(self) -> None:
        try:
            await self.load()
        except Exception as e:
            logger.warning(f"更新退款列表失败: {e}")

    async def _refresh(self) -> None:
        async with async_session_maker() as db:
            accounts = (await db.execute(
                select(XYAccount).where(XYAccount.status == "active", XYAccount.cookie.is_not(None), XYAccount.cookie != "")
                .order_by(XYAccount.id)
            )).scalars().all()
            db.expunge_all()
        by_account, errors = {}, {}
        for account in accounts:
            name = account.display_name or account.remark or account.account_id
            try:
                refunds = await list_active_refunds(account)
                by_account[account.account_id] = await self._describe(account, name, refunds)
            except Exception as e:
                by_account[account.account_id] = self._by_account.get(account.account_id, [])
                errors[account.account_id] = f"「{name}」的退款没有查到：{e if isinstance(e, WorkbenchError) else '请稍后再试'}"
                logger.warning(f"【{account.account_id}】查退款列表失败: {type(e).__name__}: {e}")
        self._by_account, self._errors, self._loaded_at = by_account, errors, time.monotonic()

    @staticmethod
    async def _describe(account: XYAccount, name: str, refunds: dict[str, dict]) -> list[dict]:
        """补上本系统记录的规格、买家昵称和卡密情况，算出自动退款的时间"""
        if not refunds:
            return []
        async with async_session_maker() as db:
            rows = (await db.execute(select(XYOrder).where(
                XYOrder.account_id == account.account_id, XYOrder.order_no.in_(list(refunds)),
            ))).scalars().all()
            local = {row.order_no: row for row in rows}
        now = get_beijing_now_naive()
        result = []
        for order_no, refund in refunds.items():
            row = local.get(order_no)
            deadline = parse_deadline(refund["statusDesc"], now)
            result.append({
                **refund,
                "orderNo": order_no,
                "accountId": account.account_id,
                "accountName": name,
                "accountAvatar": account.avatar or "",
                "spec": (row.spec_value or "") if row else "",
                "buyerName": (row.buyer_fish_nick if row else "") or refund["buyerName"],
                "cardState": card_state(row) if row else "",
                "deadline": deadline.strftime("%Y-%m-%d %H:%M") if deadline else "",
            })
        return result


refund_board = RefundBoard()
