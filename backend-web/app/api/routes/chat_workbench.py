"""
在线聊天(新) - 工作台 API 路由

右侧买家 / 宝贝 / 订单卡片、提醒收货、同意退款、备注，以及发宝贝、位置、文件。
与 chat_new.py 共用同一 prefix="/chat-new"。
"""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, File, Form, UploadFile
from loguru import logger
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_active_user, get_db_session
from app.api.routes.chat_new_image import _get_owned_chat_account
from app.services.chat_new import file_service, get_im_session_manager, workbench_service as workbench
from app.services.chat_new.workbench_service import WorkbenchError
from common.models import User, XYAccount, XYOrder
from common.schemas.common import ApiResponse
from common.services.refund_cancel_service import KEPT_USED_NOTE

router = APIRouter(prefix="/chat-new/workbench")


async def owned_account(
    account_id: str,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
) -> XYAccount | None:
    account = await _get_owned_chat_account(account_id, current_user, db)
    if account:
        # 闲鱼接口耗时较长，先归还数据库连接
        db.expunge(account)
        await db.commit()
    return account


async def _respond(account: XYAccount | None, action, message: str = "") -> ApiResponse:
    """统一处理账号校验和闲鱼接口错误，action 是接收账号的协程函数"""
    if not account or not account.cookie:
        return ApiResponse(success=False, message="账号不存在或无权操作")
    try:
        return ApiResponse(success=True, message=message, data=await action(account))
    except WorkbenchError as e:
        return ApiResponse(success=False, message=str(e))
    except Exception as e:
        logger.error(f"【{account.account_id}】聊天工作台操作失败: {e}")
        return ApiResponse(success=False, message=f"操作失败：{e}")


# ==================== 卡片数据 ====================

@router.get("/{account_id}/stats")
async def stats(account: XYAccount | None = Depends(owned_account)):
    return await _respond(account, workbench.refresh_profile)


@router.get("/{account_id}/emojis")
async def emojis(account: XYAccount | None = Depends(owned_account)):
    return await _respond(account, workbench.get_emojis)


@router.get("/{account_id}/notices/menus")
async def notice_menus(account: XYAccount | None = Depends(owned_account)):
    return await _respond(account, workbench.get_notice_menus)


@router.get("/{account_id}/notices/{session_id}")
async def notices(session_id: str, cursor: int | None = None, account: XYAccount | None = Depends(owned_account)):
    async def action(acc: XYAccount):
        client = get_im_session_manager().clients.get(acc.account_id)
        if not client or not client.is_connected:
            raise WorkbenchError("账号未连接，请稍后再试")
        return await workbench.get_notices(client, session_id, cursor)
    return await _respond(account, action)


@router.get("/{account_id}/{cid}/panel")
async def panel(cid: str, item_id: str = "", account: XYAccount | None = Depends(owned_account)):
    return await _respond(account, lambda a: workbench.get_panel(a, cid, item_id))


@router.get("/{account_id}/{cid}/buyer-items")
async def buyer_items(cid: str, scene: Literal["collect", "chat"], account: XYAccount | None = Depends(owned_account)):
    return await _respond(account, lambda a: workbench.get_buyer_items(a, cid, scene))


@router.get("/{account_id}/{cid}/items")
async def search_items(
    cid: str,
    role: Literal["own", "other"] = "own",
    keyword: str = "",
    page: int = 1,
    account: XYAccount | None = Depends(owned_account),
):
    return await _respond(account, lambda a: workbench.search_items(a, cid, role, keyword.strip(), page))


@router.get("/{account_id}/{cid}/orders")
async def orders(
    cid: str,
    status: str = "ALL",
    page: int = 1,
    account: XYAccount | None = Depends(owned_account),
    db: AsyncSession = Depends(get_db_session),
):
    async def load(a: XYAccount) -> dict:
        code = status if status in workbench.ORDER_QUERY_CODES else "ALL"
        result = await workbench.get_orders(a, cid, code, page)
        await _attach_local(db, a, result["orders"])
        return result

    return await _respond(account, load)


async def _attach_local(db: AsyncSession, account: XYAccount, items: list[dict]) -> None:
    """补上本系统记录的发货和卡密情况"""
    numbers = [item["orderNo"] for item in items]
    if not numbers:
        return
    rows = (await db.execute(select(XYOrder).where(
        XYOrder.account_id == account.account_id, XYOrder.order_no.in_(numbers),
    ))).scalars().all()
    local = {row.order_no: row for row in rows}
    for item in items:
        row = local.get(item["orderNo"])
        item["deliveryFail"] = (row.delivery_fail_reason or "") if row else ""
        item["cardOnlyDelivered"] = bool(row and row.card_only_delivered)
        item["cardState"] = _card_state(row) if row and item["inRefund"] else ""


def _card_state(row: XYOrder) -> str:
    """退款中的订单，卡密有没有用过（来自「退款自动禁用卡密」的结果）"""
    reason = row.unregister_error_reason or ""
    if reason.startswith(KEPT_USED_NOTE):
        return "used"
    return "unused" if row.is_unregistered and not reason else ""


# ==================== 订单操作 ====================

class TextRequest(BaseModel):
    text: str = Field(default="", max_length=50)


@router.post("/{account_id}/orders/{order_no}/remind")
async def remind(order_no: str, account: XYAccount | None = Depends(owned_account)):
    return await _message(account, lambda a: workbench.remind_receive(a, order_no))


@router.put("/{account_id}/orders/{order_no}/memo")
async def order_memo(order_no: str, req: TextRequest, account: XYAccount | None = Depends(owned_account)):
    return await _respond(account, lambda a: workbench.set_order_memo(a, order_no, req.text.strip()), "备注已保存")


@router.put("/{account_id}/{cid}/remark")
async def buyer_remark(cid: str, req: TextRequest, account: XYAccount | None = Depends(owned_account)):
    async def action(acc: XYAccount):
        await workbench.set_buyer_remark(acc, cid, req.text.strip())
        get_im_session_manager().store(acc.account_id).set_remark(cid, req.text.strip())

    return await _respond(account, action, "备注已保存")


class AgreeRefundRequest(BaseModel):
    refundId: str
    token: str


@router.post("/{account_id}/orders/{order_no}/refund/verify")
async def refund_verify(order_no: str, account: XYAccount | None = Depends(owned_account)):
    """同意退款第一步：返回支付宝验证页面，由本人完成验证"""
    return await _respond(account, lambda a: workbench.start_refund_verify(a, order_no))


@router.post("/{account_id}/orders/{order_no}/refund/agree")
async def refund_agree(order_no: str, req: AgreeRefundRequest, account: XYAccount | None = Depends(owned_account)):
    """同意退款第二步：验证完成后提交"""
    return await _message(account, lambda a: workbench.agree_refund(a, order_no, req.refundId, req.token))


async def _message(account: XYAccount | None, action) -> ApiResponse:
    """操作结果是一句提示时，放进 message"""
    result = await _respond(account, action)
    if result.success:
        result.message, result.data = str(result.data), None
    return result


@router.post("/{account_id}/{cid}/read")
async def mark_read(cid: str, account: XYAccount | None = Depends(owned_account)):
    """手动标为已读，买家会看到「已读」"""
    async def action(acc: XYAccount, client):
        await client.mark_read(cid)
        get_im_session_manager().store(acc.account_id).clear_unread(cid)

    return await _send(account, action)


# ==================== 发宝贝、位置、文件 ====================

class SendItemRequest(BaseModel):
    cid: str
    toUserId: str
    itemId: str
    title: str
    pic: str
    price: str


class SendLocationRequest(BaseModel):
    cid: str
    toUserId: str
    name: str
    address: str
    latitude: str
    longitude: str


async def _send(account: XYAccount | None, send) -> ApiResponse:
    client = get_im_session_manager().clients.get(account.account_id) if account else None
    if account and (not client or not client.is_connected):
        return ApiResponse(success=False, message="账号未连接")

    async def run(a: XYAccount) -> dict:
        result = await send(a, client) or {}
        return {"messageId": result.get("messageId", ""), "card": result.get("card")}

    return await _respond(account, run)


@router.post("/{account_id}/send-item")
async def send_item(req: SendItemRequest, account: XYAccount | None = Depends(owned_account)):
    return await _send(account, lambda _a, client: client.send_item_card(req.cid, req.toUserId, req.model_dump()))


@router.post("/{account_id}/send-location")
async def send_location(req: SendLocationRequest, account: XYAccount | None = Depends(owned_account)):
    return await _send(account, lambda _a, client: client.send_location(req.cid, req.toUserId, req.model_dump()))


@router.post("/{account_id}/send-file")
async def send_file(
    cid: str = Form(...),
    toUserId: str = Form(...),
    file: UploadFile = File(...),
    account: XYAccount | None = Depends(owned_account),
):
    async def upload_and_send(a: XYAccount, client) -> dict:
        if file.size is not None and file.size > file_service.MAX_FILE_SIZE:
            raise WorkbenchError("文件不能超过 50MB")
        content = await file.read()
        if not content:
            raise WorkbenchError("文件是空的")
        info = await file_service.upload_file(a, cid, file.filename or "文件", content, file.content_type or "")
        return await client.send_file(cid, toUserId, info)

    return await _send(account, upload_and_send)


@router.get("/{account_id}/{cid}/file-url")
async def file_url(cid: str, key: str, name: str = "文件", account: XYAccount | None = Depends(owned_account)):
    return await _respond(account, lambda a: file_service.file_download_url(a, cid, key, name))
