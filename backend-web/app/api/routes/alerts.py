"""异常提醒：账号收不到闲鱼消息、付了款的订单没有发出去、用过卡密的退款快要自动退。"""
from __future__ import annotations

from datetime import datetime, timedelta

from fastapi import APIRouter, Depends
from loguru import logger
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import deps
from app.core.config import get_settings
from app.core.http_client import get_http_client
from app.services.refund_board import refund_board
from common.models.user import User
from common.models.xy_account import XYAccount
from common.models.xy_order import XYOrder
from common.schemas.common import ApiResponse
from common.utils.time_utils import get_beijing_now_naive

router = APIRouter()

OFFLINE_SECONDS = 60  # 断开不到一分钟的一般会自己连上，不提醒
STUCK_MINUTES = 2
LOOKBACK_DAYS = 2
REFUND_WARN_HOURS = 24


async def _offline_accounts() -> dict[str, dict] | None:
    """没连上的账号：断开多少秒、原因；自动回复服务没有响应时返回 None"""
    try:
        url = f"{get_settings().websocket_service_url.rstrip('/')}/internal/accounts/connection-stats"
        response = await get_http_client().request("GET", url, timeout=5, max_retries=1)
        return response["data"].get("offline", {})
    except Exception as e:
        logger.warning(f"查询账号连接状态失败: {e}")
        return None


def _refund_alerts(now: datetime) -> list[dict]:
    """没用过的卡密申请时已禁用，等闲鱼自动退就行，不提醒"""
    alerts = []
    for refund in refund_board.current_or_refresh():
        if refund["cardState"] == "unused" or not refund["canAgree"] or not refund["deadline"]:
            continue
        minutes = int((datetime.strptime(refund["deadline"], "%Y-%m-%d %H:%M") - now).total_seconds() // 60)
        if not 0 < minutes <= REFUND_WARN_HOURS * 60:
            continue
        left = f"{minutes // 60} 小时" if minutes >= 60 else f"{minutes} 分钟"
        alerts.append({
            "id": f"refund:{refund['refundId']}", "kind": "refund",
            "title": f"「{refund['accountName']}」有退款还没处理，{left}后自动退",
            "detail": f"¥{refund['fee']}，卡密{'已使用' if refund['cardState'] == 'used' else '不确定有没有用过'}，订单 {refund['orderNo']}",
        })
    return alerts


@router.get("/alerts", response_model=ApiResponse)
async def get_alerts(
    _: User = Depends(deps.get_current_admin_user),
    session: AsyncSession = Depends(deps.get_db_session),
) -> ApiResponse:
    accounts = {
        account.account_id: account.display_name or account.remark or account.account_id
        for account in (await session.execute(select(XYAccount).where(XYAccount.status == "active"))).scalars().all()
    }
    now = get_beijing_now_naive()
    orders = (await session.execute(
        select(XYOrder)
        .join(XYAccount, XYAccount.account_id == XYOrder.account_id)
        .where(
            XYAccount.status == "active",
            or_(XYAccount.auto_confirm.is_(True), XYAccount.only_send_card == 1, XYAccount.agree_deliver_enabled == 1),
            XYOrder.status == "pending_ship",
            XYOrder.card_only_delivered == 0,
            XYOrder.placed_at >= now - timedelta(days=LOOKBACK_DAYS),
            XYOrder.placed_at <= now - timedelta(minutes=STUCK_MINUTES),
        )
        .order_by(XYOrder.placed_at.desc())
        .limit(20)
    )).scalars().all()

    offline = await _offline_accounts() if accounts else {}
    alerts: list[dict] = []
    if offline is None:
        alerts.append({"id": "service", "kind": "account", "title": "自动回复服务没有响应", "detail": "自动回复和自动发货已中断"})
    for account_id, info in (offline or {}).items():
        if account_id in accounts and info["seconds"] >= OFFLINE_SECONDS:
            alerts.append({
                "id": f"account:{account_id}", "kind": "account",
                "title": f"「{accounts[account_id]}」收不到闲鱼消息，自动回复和自动发货已中断",
                "detail": f"{info['reason']}，已断开 {info['seconds'] // 60} 分钟",
            })
    for order in orders:
        alerts.append({
            "id": f"order:{order.order_no}", "kind": "order",
            "title": f"「{accounts.get(order.account_id, order.account_id)}」有订单没有自动发货",
            "detail": "，".join(filter(None, [
                f"订单 {order.order_no}", order.spec_value, order.delivery_fail_reason or "系统还没有发货记录",
            ])),
        })
    return ApiResponse(success=True, data=alerts + _refund_alerts(now))
