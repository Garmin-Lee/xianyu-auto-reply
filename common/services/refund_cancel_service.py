"""
退款订单注销服务

功能：
1. 统一处理「退款订单注销」逻辑，供「消息接收（websocket）」与「退款订单获取定时任务（scheduler）」共用
2. 按账号配置调用外部注销接口，推送发货内容和链接
3. 记录注销结果到订单（is_unregistered / unregister_error_reason）

规则：
- 账号未开启注销 / 未配置URL → 不处理
- 订单不存在 / 已注销过(is_unregistered=True) → 跳过（幂等）
- 发货内容为空 → 直接标记已请求 + 错误原因「发货内容为空」
- 有发货内容 → 按 \n---\n 拆块，每块取首个链接，逐块 POST 表单（form-data，每个发货内容调一次），
  全部返回200才标记已请求；任一失败记录错误原因，不标记（下次收到退款消息 / 退款订单获取任务时重试）
- 表单字段：delivery_content（这一份发货内容）、link_url（其中第一个链接）、order_no（订单号）
- 配置了接口密钥时带上请求头 Authorization: Bearer <密钥>
- 对方返回 404（卡密在对方平台不存在）或 400（请求里找不到卡密）重试也不会成功：
  记下原因、视为这一块已处理，不再反复请求
- 退款阶段 stage（2026-12-06 用户定的规则）：
  · 订单还在「退款中」（买家刚申请）→ stage=applied：对方只禁用没用过的卡密；
    已经用过的返回 result=kept_used，先不禁用，订单不标记完成，记一句「卡密已使用，等退款成功后禁用」，
    之后订单还在退款中时不再重复请求
  · 订单「退款成功」→ stage=refunded：对方一律禁用（之前留着的已用卡密这时禁用）
"""
from __future__ import annotations

import re
import asyncio

import aiohttp
from loguru import logger
from sqlalchemy import select

from common.models.xy_order import XYOrder

# 卡密已使用、等退款成功再禁用时写在 unregister_error_reason 里的说明（也用来判断不必重复请求）
KEPT_USED_NOTE = '卡密已使用，等退款成功后禁用'


def _result_of(resp_text: str) -> str:
    """对方 JSON 响应里的 result 字段（只取这一个字段，不记录整段响应，避免带出卡密）"""
    try:
        import json
        data = json.loads(resp_text or '{}')
        if isinstance(data, dict) and data.get('result'):
            return str(data.get('result'))
    except Exception:
        pass
    return ''


async def process_order_unregister(account_id: str, order_no: str) -> None:
    """处理单个退款订单的注销接口调用（消息接收与定时任务共用）

    Args:
        account_id: 账号标识（xy_accounts.account_id）
        order_no: 订单号
    """
    from common.db.session import async_session_maker
    from common.models.xy_account import XYAccount

    pf = f"【{account_id}】"

    # 1. 读取账号配置 + 订单状态（短事务）
    async with async_session_maker() as session:
        account = (await session.execute(
            select(XYAccount).where(XYAccount.account_id == account_id)
        )).scalars().first()
        if not account or not account.refund_cancel_enabled:
            return  # 未开启退款订单注销
        cancel_url = (account.refund_cancel_url or '').strip()
        if not cancel_url:
            return  # 未配置URL
        timeout_seconds = account.refund_cancel_timeout or 60
        secret = (account.refund_cancel_secret or '').strip()

        order = (await session.execute(
            select(XYOrder).where(
                XYOrder.order_no == order_no,
                XYOrder.account_id == account_id,
            )
        )).scalars().first()
        if not order or order.is_unregistered:
            return  # 订单不存在或已注销过

        # 退款阶段：退款成功 → refunded；其余（买家申请、退款中）→ applied
        stage = 'refunded' if order.status == 'refunded' else 'applied'
        if stage == 'applied' and (order.unregister_error_reason or '').startswith(KEPT_USED_NOTE):
            return  # 已确认卡密用过，等退款成功再处理

        delivery_content = order.delivery_content or ''

        # 按 \n---\n 拆块（每个发货内容一块），在会话内计算以便空内容直接标记
        blocks = [b.strip() for b in delivery_content.split('\n---\n') if b.strip()]

        # 无有效发货内容（为空或拆块后无内容）→ 直接标记已请求 + 错误原因
        if not blocks:
            order.is_unregistered = True
            order.unregister_error_reason = "发货内容为空"
            await session.commit()
            logger.info(f"{pf}退款注销：订单 {order_no} 发货内容为空，标记已请求")
            return

    # 2. 逐块调用注销接口（每个发货内容调一次，HTTP 期间不持有数据库会话）
    timeout_obj = aiohttp.ClientTimeout(total=timeout_seconds)
    all_success = True
    fail_detail = ''
    final_notes: list[str] = []  # 404 / 400 这类重试也不会成功的结果
    kept_used = 0  # 申请阶段对方因卡密已使用而暂不禁用的块数
    headers = {'Authorization': f'Bearer {secret}'} if secret else None
    async with aiohttp.ClientSession(headers=headers) as http_session:
        for idx, block in enumerate(blocks, 1):
            link_match = re.search(r'https?://\S+', block)
            link_url = link_match.group(0) if link_match else ''
            payload = {'delivery_content': block, 'link_url': link_url, 'order_no': order_no, 'stage': stage}
            try:
                # 以 form-data（application/x-www-form-urlencoded）提交：data=dict
                async with http_session.post(cancel_url, data=payload, timeout=timeout_obj) as resp:
                    status_code = resp.status
                    resp_text = await resp.text()
                if status_code == 200:
                    result = _result_of(resp_text)
                    if result == 'kept_used':
                        kept_used += 1
                    logger.info(
                        f"{pf}退款注销接口成功 order={order_no} stage={stage} 第{idx}/{len(blocks)}块 result={result}"
                    )
                elif status_code in (400, 404):
                    note = '卡密在对方平台不存在' if status_code == 404 else '请求里没有找到卡密'
                    final_notes.append(f"第{idx}块{note}")
                    logger.warning(f"{pf}退款注销接口返回{status_code} order={order_no} 第{idx}块：{note}，不再重试")
                else:
                    all_success = False
                    fail_detail = f"第{idx}块返回HTTP {status_code}: {resp_text[:100]}"
                    logger.warning(f"{pf}退款注销接口非200 order={order_no} {fail_detail}")
            except (asyncio.TimeoutError, aiohttp.ClientError) as e:
                all_success = False
                fail_detail = f"第{idx}块网络异常: {e}"
                logger.warning(f"{pf}退款注销接口异常 order={order_no} {fail_detail}")

    # 3. 写回结果（短事务）
    async with async_session_maker() as session:
        order = (await session.execute(
            select(XYOrder).where(
                XYOrder.order_no == order_no,
                XYOrder.account_id == account_id,
            )
        )).scalars().first()
        if not order:
            return
        if all_success and kept_used:
            # 有卡密已经用过：先不标记完成，等退款成功后（stage=refunded）再调一次禁用
            order.unregister_error_reason = KEPT_USED_NOTE
            logger.info(f"{pf}订单 {order_no} 有 {kept_used} 份卡密已使用，等退款成功后再禁用")
        elif all_success:
            order.is_unregistered = True
            order.unregister_error_reason = ('；'.join(final_notes))[:500] if final_notes else None
            logger.info(f"{pf}✅ 订单 {order_no} 退款注销全部成功，标记 is_unregistered=True")
        else:
            order.unregister_error_reason = f"注销失败: {fail_detail}"[:500]
            logger.warning(f"{pf}订单 {order_no} 退款注销存在失败，记录错误原因，不标记已注销")
        await session.commit()
