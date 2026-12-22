"""
在线聊天(新) API路由

功能：
1. 获取当前用户的账号列表（供前端选择）
2. 连接/断开指定账号的IM
3. 获取会话列表
4. 获取聊天记录
5. 获取已连接账号列表
6. WebSocket接口，实时推送IM消息给前端

与自动回复WebSocket隔离，使用独立的token和device_id
"""
from __future__ import annotations

import asyncio
import json
import time
from urllib.parse import unquote

from fastapi import APIRouter, Depends
from loguru import logger
from pydantic import BaseModel

from app.api.deps import get_current_active_user, get_db_session
from app.services.account_service import AccountService
from app.services.chat_new import get_im_session_manager
from app.services.chat_new.conversation_parser import is_valid_nick
from app.services.chat_new.conversation_store import ConversationListError
from app.services.chat_new.avatar_service import get_user_info, avatar_cache_key, AVATAR_CACHE_TTL
from app.services.chat_new.official_blacklist_service import official_blacklist_request
from app.services.chat_new.rich_content import parse_rich_content
from common.db.redis_client import get_redis_client
from common.models import User, XYAccount
from common.schemas.common import ApiResponse
from common.utils.auth_scope import is_admin_user
from common.utils.xianyu_utils import trans_cookies
from common.utils.xianyu_message_parser import load_content_json, interpret_content
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession


router = APIRouter(prefix="/chat-new")


@router.get("/accounts")
async def list_accounts(
    page: int = 1,
    page_size: int = 20,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
):
    """
    获取账号列表（管理员查看所有账号，普通用户只看自己的），支持分页
    """
    try:
        is_admin = is_admin_user(current_user)

        # 基础条件：有cookie的账号
        base_where = [XYAccount.cookie.isnot(None), XYAccount.cookie != ""]
        if not is_admin:
            base_where.append(XYAccount.owner_id == current_user.id)

        # 查总数
        count_q = select(func.count()).select_from(XYAccount).where(*base_where)
        total = (await db.execute(count_q)).scalar() or 0

        # 分页查询，按状态排序（active在前）
        query = (
            select(XYAccount)
            .where(*base_where)
            .order_by(
                # active排前面
                func.IF(XYAccount.status == "active", 0, 1),
                XYAccount.id.desc(),
            )
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
        result = await db.execute(query)
        accounts = result.scalars().all()

        # 管理员场景批量查用户名
        owner_map: dict[int, str] = {}
        if is_admin:
            owner_ids = list({acc.owner_id for acc in accounts if acc.owner_id})
            if owner_ids:
                user_result = await db.execute(
                    select(User).where(User.id.in_(owner_ids))
                )
                for u in user_result.scalars().all():
                    owner_map[u.id] = u.username or str(u.id)

        manager = get_im_session_manager()
        connected_ids = manager.get_connected_account_ids()

        items = []
        display_names_updated = False
        for acc in accounts:
            display_name = acc.display_name or ""
            if not display_name and acc.cookie:
                try:
                    tracknick = trans_cookies(acc.cookie).get("tracknick")
                    if tracknick:
                        display_name = unquote(tracknick)
                        acc.display_name = display_name
                        display_names_updated = True
                except Exception as e:
                    logger.warning(f"账号 {acc.account_id} 解析昵称失败: {e}")
            item = {
                "account_id": acc.account_id,
                "display_name": display_name,
                "avatar": acc.avatar or "",
                "shop_level": acc.shop_level or "",
                "remark": acc.remark or "",
                "connected": acc.account_id in connected_ids,
                "status": acc.status or "active",
            }
            if is_admin:
                item["owner"] = owner_map.get(acc.owner_id, str(acc.owner_id))
            items.append(item)
        if display_names_updated:
            await db.commit()

        return {
            "success": True,
            "data": items,
            "total": total,
            "hasMore": page * page_size < total,
        }

    except Exception as e:
        logger.error(f"获取账号列表失败: {e}")
        return ApiResponse(success=False, message=f"获取账号列表失败: {str(e)}")


@router.get("/connected-accounts")
async def list_connected_accounts(
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
):
    """
    获取当前用户可访问且后端 IM 已连接的账号 ID 列表。

    用于页面刷新后自动恢复前端 WebSocket 实时消息订阅。
    """
    try:
        connected_ids = set(get_im_session_manager().get_connected_account_ids())
        if not connected_ids:
            return ApiResponse(success=True, message="查询成功", data={"account_ids": []})

        owner_id = None if is_admin_user(current_user) else current_user.id
        accounts = await AccountService(db).get_accounts_for_user(owner_id, list(connected_ids))
        account_ids = [account.account_id for account in accounts]
        return ApiResponse(
            success=True,
            message="查询成功",
            data={"account_ids": account_ids},
        )

    except Exception as e:
        logger.error(f"获取已连接账号列表失败: {e}")
        return ApiResponse(success=False, message=f"获取已连接账号列表失败: {str(e)}")


@router.post("/connect/{account_id}")
async def connect_account(
    account_id: str,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
):
    """
    连接指定账号的IM WebSocket
    """
    try:
        # 校验账号归属（管理员可操作任意账号）
        query = select(XYAccount).where(XYAccount.account_id == account_id)
        if not is_admin_user(current_user):
            query = query.where(XYAccount.owner_id == current_user.id)
        result = await db.execute(query)
        account = result.scalar_one_or_none()
        if not account:
            return ApiResponse(success=False, message="账号不存在或无权操作")

        manager = get_im_session_manager()
        await manager.get_or_connect(account_id)
        return ApiResponse(success=True, message="连接成功")

    except ValueError as e:
        return ApiResponse(success=False, message=str(e))
    except Exception as e:
        logger.error(f"【{account_id}】连接IM失败: {e}")
        return ApiResponse(success=False, message=f"连接失败: {str(e)}")


@router.post("/disconnect/{account_id}")
async def disconnect_account(
    account_id: str,
    current_user: User = Depends(get_current_active_user),
):
    """
    断开指定账号的IM WebSocket
    """
    try:
        manager = get_im_session_manager()
        await manager.disconnect(account_id)
        return ApiResponse(success=True, message="已断开连接")

    except Exception as e:
        logger.error(f"【{account_id}】断开IM失败: {e}")
        return ApiResponse(success=False, message=f"断开失败: {str(e)}")


@router.get("/conversations/{account_id}")
async def get_conversations(
    account_id: str,
    cursor: int = None,
    limit: int = 50,
    refresh: bool = False,
    current_user: User = Depends(get_current_active_user),
):
    """
    获取指定账号的会话列表

    首页直接读后台存着的那一份，不查闲鱼；翻更早的会话时才去查。

    Args:
        account_id: 账号ID
        cursor: 分页游标（首页不传，翻页传nextCursor）
        limit: 翻页时至少返回多少个买家会话，默认50
        refresh: 手动刷新，先查一次最新的
    """
    try:
        manager = get_im_session_manager()
        client = manager.clients.get(account_id)
        connected = bool(client and client.is_connected)
        store = manager.store(account_id)

        if cursor is not None:
            if not connected:
                return ApiResponse(success=False, message="账号未连接，请稍后再试")
            conversations, next_cursor, has_more = await store.load_more(client, cursor, limit)
        else:
            if refresh and connected:
                try:
                    await store.refresh(client)
                except ConversationListError as e:
                    logger.warning(f"【{account_id}】刷新会话列表失败，先用后台已有的: {e}")
            if connected:
                await store.wait_loaded(8)
            conversations, next_cursor, has_more = store.snapshot(), store.next_cursor, store.has_more
            if not conversations and not store.loaded.is_set():
                return ApiResponse(success=False, message="会话列表还在加载，加载好会自动显示" if connected else "账号未连接，请稍后再试")

        # 从 Redis 批量读取所有会话的缓存，按优先级确定昵称并回写更优数据
        try:
            redis_client = await get_redis_client()
            read_pipe = redis_client.pipeline()
            for c in conversations:
                read_pipe.get(avatar_cache_key(account_id, c['cid']))
            results = await read_pipe.execute()

            write_pipe = redis_client.pipeline()
            need_write = False

            for c, cached_raw in zip(conversations, results):
                # 解析缓存数据
                cached_data = {}
                if cached_raw:
                    try:
                        parsed = json.loads(cached_raw) if isinstance(cached_raw, str) else cached_raw
                        if isinstance(parsed, str):
                            cached_data = {"avatar": parsed, "nick": ""}
                        elif isinstance(parsed, dict):
                            cached_data = parsed
                    except (json.JSONDecodeError, TypeError):
                        cached_data = {}

                cached_nick = cached_data.get("nick", "")
                cached_avatar = cached_data.get("avatar", "")
                conv_nick = c.get("otherUserName", "")  # 从会话列表 reminderTitle 提取的

                # 昵称优先级：会话列表有效昵称 > 缓存昵称；会话列表里打码的（x***0）用缓存里完整的
                if "***" in conv_nick and cached_nick and "***" not in cached_nick:
                    c["otherUserName"] = cached_nick
                elif is_valid_nick(conv_nick):
                    # 会话列表有有效昵称
                    # 如果缓存无昵称或缓存昵称带***而会话列表不带，则更新缓存
                    if not cached_nick or ("***" in cached_nick and "***" not in conv_nick):
                        new_cache = {"avatar": cached_avatar, "nick": conv_nick}
                        write_pipe.set(
                            avatar_cache_key(account_id, c['cid']),
                            json.dumps(new_cache, ensure_ascii=False),
                            ex=AVATAR_CACHE_TTL,
                        )
                        need_write = True
                else:
                    # 会话列表无有效昵称，使用缓存昵称
                    if cached_nick:
                        c["otherUserName"] = cached_nick

                # 头像：缓存有头像且会话没有时补填
                if cached_avatar and not c.get("otherUserAvatar"):
                    c["otherUserAvatar"] = cached_avatar

            if need_write:
                await write_pipe.execute()

        except Exception as e:
            logger.warning(f"【{account_id}】Redis批量处理用户信息失败: {e}")

        return ApiResponse(
            success=True,
            data={
                "conversations": conversations,
                "hasMore": has_more,
                "nextCursor": next_cursor,
            },
        )

    except ConversationListError as e:
        return ApiResponse(success=False, message=str(e))
    except Exception as e:
        logger.error(f"【{account_id}】获取会话列表失败: {e}")
        return ApiResponse(success=False, message=f"获取会话列表失败: {str(e)}")


@router.get("/messages/{account_id}/{cid}")
async def get_messages(
    account_id: str,
    cid: str,
    cursor: int = None,
    limit: int = 20,
    current_user: User = Depends(get_current_active_user),
):
    """
    获取指定会话的聊天记录

    Args:
        account_id: 账号ID
        cid: 会话ID
        cursor: 分页游标（首页不传，翻页传nextCursor）
        limit: 每页数量，默认20
    """
    try:
        manager = get_im_session_manager()
        client = manager.clients.get(account_id)
        if not client or not client.is_connected:
            return ApiResponse(success=False, message="账号未连接，请先连接")

        body = await client.get_messages(
            cid=cid, start_timestamp=cursor, limit=limit
        )

        # IM 返回错误时不能伪装成成功的空分页，否则前端会把断线补偿边界
        # 当成已补齐并清除待补偿状态，导致真实消息永久漏拉。
        if isinstance(body, dict) and "reason" in body:
            err_msg = body.get("developerMessage", body.get("reason", ""))
            logger.warning(f"【{account_id}】IM消息列表返回错误: {err_msg}，保留补偿边界等待重试")
            return ApiResponse(
                success=False,
                message=f"获取聊天记录失败，IM服务暂时不可用: {err_msg or '未知错误'}",
            )

        # 解析消息列表（IM返回倒序，需反转为正序：最旧在前，最新在后）
        messages = []
        models = body.get("userMessageModels", [])
        for model in models:
            msg_info = _parse_message(model, client.myid)
            if msg_info:
                messages.append(msg_info)
        messages.reverse()

        return ApiResponse(
            success=True,
            data={
                "messages": messages,
                "hasMore": body.get("hasMore", False)
                    if isinstance(body.get("hasMore"), bool)
                    else body.get("hasMore", 0) == 1,
                "nextCursor": body.get("nextCursor", None),
            },
        )

    except Exception as e:
        logger.error(f"【{account_id}】获取聊天记录失败: {e}")
        return ApiResponse(success=False, message=f"获取聊天记录失败: {str(e)}")


# ==================== 发送消息请求模型 ====================


class SendMessageRequest(BaseModel):
    """发送消息请求体"""
    cid: str
    toUserId: str
    text: str


class RecallMessageRequest(BaseModel):
    messageId: str
    messageTime: int


class AvatarQueryItem(BaseModel):
    """单条头像查询项"""
    userId: str
    cid: str


class AvatarQueryRequest(BaseModel):
    """批量查询头像请求体"""
    queries: list[AvatarQueryItem]


@router.post("/send-message/{account_id}")
async def send_message(
    account_id: str,
    req: SendMessageRequest,
    current_user: User = Depends(get_current_active_user),
):
    """
    发送文本消息

    Args:
        account_id: 账号ID
        req: 包含 cid（会话ID）、toUserId（对方用户ID）、text（消息内容）
    """
    try:
        manager = get_im_session_manager()
        client = manager.clients.get(account_id)
        if not client or not client.is_connected:
            return ApiResponse(success=False, message="账号未连接，请先连接")

        if not req.text.strip():
            return ApiResponse(success=False, message="消息内容不能为空")

        send_result = await client.send_text_message(
            cid=req.cid,
            to_user_id=req.toUserId,
            text=req.text,
        )
        logger.info(
            f"【{account_id}】发送消息到 {req.toUserId}: {req.text[:50]}"
        )
        return ApiResponse(
            success=True,
            message="发送成功",
            data={"messageId": send_result.get("messageId", "")},
        )

    except Exception as e:
        # send_text_message 在被 IM 安全拦截等业务错误时会抛出明文原因，
        # 直接透传给前端展示（如"内容存在不当信息..."），便于用户调整后重发。
        logger.warning(f"【{account_id}】发送消息失败: {e}")
        return ApiResponse(success=False, message=f"发送失败：{str(e)}")


@router.post("/recall-message/{account_id}")
async def recall_message(
    account_id: str,
    req: RecallMessageRequest,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
):
    if not await _get_owned_chat_account(account_id, current_user, db):
        return ApiResponse(success=False, message="账号不存在或无权操作")
    client = get_im_session_manager().clients.get(account_id)
    if not client or not client.is_connected:
        return ApiResponse(success=False, message="账号未连接")
    if not req.messageId:
        return ApiResponse(success=False, message="缺少消息ID，无法撤回")
    message_time_ms = req.messageTime * 1000 if req.messageTime < 1_000_000_000_000 else req.messageTime
    elapsed_ms = int(time.time() * 1000) - message_time_ms
    if elapsed_ms < -10_000 or elapsed_ms > 120_000:
        return ApiResponse(success=False, message="消息发送超过两分钟，无法撤回")
    try:
        await client.recall_message(req.messageId)
        return ApiResponse(success=True, message="消息已撤回")
    except Exception as e:
        logger.error(f"【{account_id}】撤回消息失败: {e}")
        return ApiResponse(success=False, message=f"撤回失败: {e}")


async def _get_owned_chat_account(account_id: str, current_user: User, db: AsyncSession) -> XYAccount | None:
    query = select(XYAccount).where(XYAccount.account_id == account_id)
    if not is_admin_user(current_user):
        query = query.where(XYAccount.owner_id == current_user.id)
    return (await db.execute(query)).scalar_one_or_none()


@router.get("/official-blacklist/{account_id}/{cid}")
async def query_official_blacklist(
    account_id: str,
    cid: str,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
):
    account = await _get_owned_chat_account(account_id, current_user, db)
    if not account or not account.cookie:
        return ApiResponse(success=False, message="账号不存在或Cookie为空")
    try:
        data = await official_blacklist_request(account.cookie, cid, "query")
        return ApiResponse(success=True, data={"blocked": bool(data.get("isInBlack"))})
    except Exception as e:
        return ApiResponse(success=False, message=f"查询黑名单状态失败: {e}")


@router.post("/official-blacklist/{account_id}/{cid}/{action}")
async def change_official_blacklist(
    account_id: str,
    cid: str,
    action: str,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
):
    if action not in {"add", "remove"}:
        return ApiResponse(success=False, message="无效操作")
    account = await _get_owned_chat_account(account_id, current_user, db)
    if not account or not account.cookie:
        return ApiResponse(success=False, message="账号不存在或Cookie为空")
    try:
        await official_blacklist_request(account.cookie, cid, action)
        blocked = action == "add"
        return ApiResponse(
            success=True,
            message="已加入闲鱼官方黑名单" if blocked else "已解除闲鱼官方黑名单",
            data={"blocked": blocked},
        )
    except Exception as e:
        return ApiResponse(success=False, message=f"黑名单操作失败: {e}")


@router.post("/avatars/{account_id}")
async def query_avatars(
    account_id: str,
    req: AvatarQueryRequest,
    current_user: User = Depends(get_current_active_user),
    db: AsyncSession = Depends(get_db_session),
):
    """
    批量查询用户头像

    优先从Redis缓存获取，缓存未命中时调用mtop API查询，结果缓存24小时

    Args:
        account_id: 账号ID
        req: 包含 session_ids 列表
    """
    try:
        # 校验账号归属并获取cookie（管理员可操作任意账号）
        query = select(XYAccount).where(XYAccount.account_id == account_id)
        if not is_admin_user(current_user):
            query = query.where(XYAccount.owner_id == current_user.id)
        result = await db.execute(query)
        account = result.scalar_one_or_none()
        if not account or not account.cookie:
            return ApiResponse(success=False, message="账号不存在或Cookie为空")

        user_infos = {}
        for idx, item in enumerate(req.queries):
            # 每次请求间隔 0.3 秒，防止 mtop API 限流
            if idx > 0:
                await asyncio.sleep(0.3)
            info = await get_user_info(
                account_id=account_id,
                cid=item.cid,
                cookies_str=account.cookie,
                db=db,
            )
            if info:
                user_infos[item.userId] = info

        return ApiResponse(success=True, data=user_infos)

    except Exception as e:
        logger.error(f"【{account_id}】批量查询头像失败: {e}")
        return ApiResponse(success=False, message=f"查询头像失败: {str(e)}")


# ==================== 消息解析辅助函数 ====================


def _parse_message(model: dict, myid: str) -> dict | None:
    """
    解析单条消息

    参照 XianYuApis-master/goofish_live.py 的解析逻辑：
    - send_user_name = user_message["message"]["extension"]["reminderTitle"]
    - send_user_id   = user_message["message"]["extension"]["senderUserId"]
    - base64解码 user_message["message"]["content"]["custom"]["data"]
    - 解码后格式：
      文本: {"contentType": 1, "text": {"text": "实际消息"}}
      图片: {"contentType": 2, "image": {"pics": [{"url":"...", "width":0, "height":0}]}}

    Args:
        model: userMessageModels 中的单条数据
        myid: 当前账号的用户ID

    Returns:
        格式化后的消息字典
    """
    try:
        message = model.get("message", {})
        extension = message.get("extension", {})
        if isinstance(extension, str):
            try:
                extension = json.loads(extension)
            except (json.JSONDecodeError, TypeError):
                extension = {}

        sender_id_raw = str(extension.get("senderUserId", "") or "") if isinstance(extension, dict) else ""
        # 去掉 @goofish 后缀，保证与 myid 比较和前端显示一致
        sender_id = sender_id_raw.split("@")[0] if "@" in sender_id_raw else sender_id_raw
        sender_name = str(extension.get("reminderTitle", "") or "") if isinstance(extension, dict) else ""
        is_self = sender_id == myid

        # 解析消息内容
        content = message.get("content", {})
        custom = content.get("custom", {})
        custom_data = custom.get("data", "")

        msg_type = "text"
        msg_text = ""
        msg_images = []
        rich = parse_rich_content(load_content_json(custom_data), extension) if custom_data else None

        if rich:
            msg_type, msg_text = rich["type"], rich["text"]
        elif custom_data:
            # 文本/图片/语音等通用内容解析统一走公共模块（HTTP 历史消息载荷为 base64）；
            # 卡片(card)与 summary 降级为本 HTTP 接口特有。这里用 load_content_json 只做解码
            # （不套 looks_like_content 内容白名单），保证纯 {title/template} 卡片（不带
            # contentType/内容键）仍能进入下方 elif 分支被识别为 card，而非被误降级成 summary。
            decoded = load_content_json(custom_data)
            if decoded is not None:
                msg_text, msg_images, msg_type = interpret_content(decoded)
                if msg_type == "image" and not msg_images:
                    # 图片但未取到 URL，占位提示
                    msg_text = "[图片]"
                elif not msg_type:
                    # 公共模块未识别：卡片/系统消息或未知类型，走本接口特有降级
                    content_type = decoded.get("contentType", 0)
                    if "title" in decoded or "template" in decoded:
                        msg_type = "card"
                        msg_text = str(
                            decoded.get("title", decoded.get("template", "[卡片消息]"))
                        )
                    else:
                        msg_type = "text"
                        summary = custom.get("summary", "")
                        msg_text = str(summary) if summary else f"[未知消息类型:{content_type}]"
            else:
                # base64解码或JSON解析失败，用 summary 降级
                summary = custom.get("summary", "")
                msg_text = str(summary) if summary else "[无法解析的消息]"
        else:
            # 没有 custom.data，用 summary 降级
            summary = custom.get("summary", "")
            msg_text = str(summary) if summary else "[系统消息]"

        # 消息时间戳（goofish IM 中字段名为 createAt）
        msg_time = message.get("createAt", 0) or message.get("time", 0)

        return {
            "messageId": str(message.get("messageId", "") or ""),
            "senderId": sender_id,
            "senderName": sender_name,
            "isSelf": is_self,
            "type": msg_type,
            "text": msg_text,
            "images": msg_images,
            "card": rich["card"] if rich else None,
            "time": msg_time,
            # 自己发的消息：没有人未读就是对方已读
            "read": is_self and message.get("unreadCount") == 0,
        }
    except Exception as e:
        logger.warning(f"解析消息失败: {e}")
        return None
