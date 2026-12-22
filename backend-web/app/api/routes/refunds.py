"""退款处理：所有账号还没处理完的退款。同意退款仍走聊天工作台的验证流程。"""
from __future__ import annotations

from fastapi import APIRouter, Depends
from loguru import logger

from app.api import deps
from app.services.refund_board import refund_board
from common.models.user import User
from common.schemas.common import ApiResponse

router = APIRouter()


@router.get("/refunds", response_model=ApiResponse)
async def list_refunds(_: User = Depends(deps.get_current_admin_user)) -> ApiResponse:
    try:
        return ApiResponse(success=True, data=await refund_board.load(force=True))
    except Exception as e:
        logger.exception("查询退款列表失败")
        return ApiResponse(success=False, message=f"查询退款列表失败：{e}")
