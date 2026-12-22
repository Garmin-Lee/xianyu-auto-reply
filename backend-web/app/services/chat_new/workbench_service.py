"""
闲鱼卖家工作台接口封装（在线聊天右侧的买家、宝贝、订单卡片）

接口与 seller.goofish.com 聊天页用的相同，统一走 mtop_call（令牌过期自动刷新）。
退款涉及钱：主账号同意退款前必须由本人在支付宝页面完成验证，拿到的凭证随请求一起提交，
这里不提供跳过验证的入口，也不自动退款。
"""
from __future__ import annotations

import asyncio
from typing import Any

from loguru import logger
from sqlalchemy import update

from common.db.session import async_session_maker
from common.models import XYAccount
from common.services.xianyu_mtop import mtop_call
from common.utils.xianyu_message_parser import load_content_json

from .rich_content import parse_notice_card

_ORIGIN = "https://seller.goofish.com"
_REFERER = "https://seller.goofish.com/?site=COMMONPRO"

ORDER_QUERY_CODES = {"ALL", "NOT_PAY", "NOT_SHIP", "SHIPPED", "REFUND", "TRADE_SUCCESS", "TRADE_CLOSED"}
# 退款列表里还没处理完的几种状态：待处理、待买家退货、待卖家收货
_ACTIVE_DISPUTE_STATUSES = ("1", "2", "3")
_AGREE_REFUND_CODES = {"agreeRefundApply", "agree-refund"}
_VERIFY_CALLBACK = "https://seller.goofish.com/?site=COMMONPRO#/seller-trade/refund-manage"

_emoji_cache: list[dict] = []


class WorkbenchError(RuntimeError):
    """工作台接口返回的错误，message 可以直接给用户看"""


def _dict(value: Any) -> dict:
    return value if isinstance(value, dict) else {}


def _list(value: Any) -> list:
    return value if isinstance(value, list) else []


def _https(url: Any) -> str:
    return str(url or "").replace("http://", "https://", 1)


def _error_text(raw: str) -> str:
    """「FAIL_BIZ_XXX::提示||细节」只留提示"""
    return (raw or "").split("::")[-1].split("||")[0].strip() or "闲鱼接口调用失败"


async def _call(account: XYAccount, api: str, data: dict) -> dict:
    result = await mtop_call(
        account.account_id, account.cookie, api, "1.0", data,
        owner_id=account.owner_id,
        extra_params={"valueType": "string", "spm_cnt": "a21107h.42826273.0.0"},
        origin=_ORIGIN, referer=_REFERER,
        extra_headers={"idle_site_biz_code": "COMMONPRO"},
    )
    if not result.get("success"):
        raw = str(result.get("error") or "")
        logger.warning(f"【{account.account_id}】{api} 失败: {raw}")
        if result.get("_request_status_unknown"):
            raise WorkbenchError("网络异常，没有收到闲鱼的结果，请刷新后确认")
        if result.get("account_invalid"):
            raise WorkbenchError("账号登录失效或触发了闲鱼验证，请稍后再试")
        raise WorkbenchError(_error_text(raw))
    return _dict(_dict(result.get("res")).get("data"))


# ==================== 买家和宝贝 ====================

async def get_panel(account: XYAccount, cid: str, item_id: str) -> dict:
    """右侧「买家信息 + 当前宝贝」，某一项查不到不影响其他项"""
    calls = [
        _call(account, "mtop.idle.web.user.panel.customer", {"sessionId": cid}),
        _call(account, "mtop.alibaba.idle.seller.pc.shop.stats.query", {"sessionId": cid}),
    ]
    if item_id:
        calls += [
            _call(account, "mtop.idle.trade.pc.message.headinfo.query",
                  {"itemId": item_id, "sessionId": cid, "sessionType": 1}),
            _call(account, "mtop.alibaba.idle.seller.pc.item.stats.query", {"itemId": item_id}),
        ]
    results = await asyncio.gather(*calls, return_exceptions=True)
    if all(isinstance(r, Exception) for r in results):
        raise results[0]
    parts = [_dict(r) if not isinstance(r, Exception) else {} for r in results] + [{}, {}]

    base = _dict(_dict(parts[0].get("module")).get("base"))
    buyer = _dict(base.get("buyer"))
    shop = _dict(parts[1].get("data"))
    panel: dict[str, Any] = {
        "buyer": {
            "name": base.get("displayName") or "",
            "avatar": _https(base.get("avatar")),
            "credit": buyer.get("levelName") or "",
            "location": buyer.get("ipLocation") or "",
            "lastVisit": buyer.get("lastVisitTime") or "",
            "goodRatio": buyer.get("buyerGoodRatio") or "",
            "orderCount": shop.get("payOrderCount"),
            "payAmount": shop.get("payAmount"),
            "payAvgAmount": shop.get("payAvgAmount"),
        },
        "item": None,
    }
    if item_id:
        head = _dict(parts[2].get("data"))
        middle = _dict(_dict(head.get("middle")).get("data"))
        stats = _dict(parts[3].get("data"))
        panel["item"] = {
            "itemId": item_id,
            "pic": _https(_dict(_dict(head.get("left")).get("data")).get("picUrl")),
            "price": middle.get("price") or "",
            "status": middle.get("itemStatusDesc") or "",
            "exposure": stats.get("exposureNum"),
            "views": stats.get("showNum"),
            "wants": stats.get("wantNum"),
        }
    return panel


async def get_buyer_items(account: XYAccount, cid: str, scene: str) -> list[dict]:
    """买家收藏（collect）或咨询过（chat）的宝贝"""
    data = await _call(account, "mtop.taobao.idlemessage.tool.item.query",
                       {"sessionId": cid, "type": scene, "currentPage": 1, "pageSize": 100})
    return [_item(item) | {"time": item.get("timestamp")} for item in _list(data.get("items"))[:10]]


async def search_items(account: XYAccount, cid: str, role: str, keyword: str, page: int) -> dict:
    """发宝贝时选商品：role=own 我的宝贝，other 买家的宝贝"""
    data = await _call(account, "mtop.taobao.idlemessage.pc.tool.item.search", {
        "sessionId": cid, "pageSize": 20, "pageNumber": page, "searchItemRole": role,
        **({"queryWord": keyword} if keyword else {}),
    })
    return {"items": [_item(item) for item in _list(data.get("items"))], "hasMore": bool(data.get("nextPage"))}


def _item(item: dict) -> dict:
    return {
        "itemId": str(item.get("itemId") or ""),
        "title": item.get("title") or "",
        "pic": _https(item.get("absoluteMajorPicture")),
        "price": str(item.get("reservePrice") or ""),
    }


async def get_notice_menus(account: XYAccount) -> list[dict]:
    """通知中心的分类，每一类对应一个会话；有下级的（交易履约、违规处理…）展开成一组"""
    data = await _call(account, "mtop.taobao.idlemessage.pc.notify.sessions.list", {})
    menus = []
    for group in _list(data.get("notifyInfoList")):
        children = [_notice_menu(child) for child in _list(group.get("children"))]
        menus.append({**_notice_menu(group), "children": [child for child in children if child["sessionId"]]})
    return [menu for menu in menus if menu["sessionId"] or menu["children"]]


def _notice_menu(raw: dict) -> dict:
    return {"key": str(raw.get("key") or ""), "title": raw.get("title") or "", "sessionId": str(raw.get("sessionId") or "")}


async def get_notices(client: Any, session_id: str, cursor: int | None) -> dict:
    """某一类通知，最新的在前；只读，不会把闲鱼上的通知标成已读"""
    body = await client.get_messages(session_id, start_timestamp=cursor, limit=30)
    if body.get("reason"):
        raise WorkbenchError(str(body.get("developerMessage") or body["reason"]))
    notices = []
    for model in _list(body.get("userMessageModels")):
        message = _dict(_dict(model).get("message"))
        custom = _dict(_dict(message.get("content")).get("custom"))
        notice = parse_notice_card(load_content_json(custom.get("data", "")))
        if notice:
            notices.append({"id": str(message.get("messageId") or ""), **notice})
    return {"notices": notices, "hasMore": body.get("hasMore") in (True, 1), "nextCursor": body.get("nextCursor")}


async def set_buyer_remark(account: XYAccount, cid: str, remark: str) -> None:
    await _call(account, "mtop.taobao.idlemessage.pc.tool.remark",
                {"sessionType": 1, "sessionId": cid, "oprType": True, "remark": remark})


async def refresh_profile(account: XYAccount) -> dict:
    """账号自己的昵称、头像、鱼小铺等级（存库，账号列表直接用）和昨天的接待数据"""
    login, page = await asyncio.gather(
        _call(account, "mtop.taobao.idlemessage.pc.login.query", {}),
        _call(account, "mtop.idle.web.user.page.head", {"self": False, "userId": account.account_id}),
        return_exceptions=True,
    )
    if isinstance(login, Exception):
        raise login
    # 等级查不到不影响其他信息，保留原来的
    shop = _dict(_dict(page.get("module")).get("shop")) if isinstance(page, dict) else {}
    profile = {
        "display_name": login.get("fishNick") or account.display_name,
        "avatar": _https(login.get("avatar")) or account.avatar,
        "shop_level": shop.get("level") or account.shop_level,
    }
    changed = {key: value for key, value in profile.items() if value != getattr(account, key)}
    if changed:
        async with async_session_maker() as db:
            await db.execute(update(XYAccount).where(XYAccount.id == account.id).values(**changed))
            await db.commit()
    stats = _dict(login.get("statistic"))
    return {**profile, "responseRate": stats.get("responseRate"), "receptionCount": stats.get("receptionCount")}


async def get_emojis(account: XYAccount) -> list[dict]:
    """闲鱼表情（发送时用 [名字]），取到一次后留在内存里"""
    if not _emoji_cache:
        data = await _call(account, "mtop.taobao.idlemessage.face.emoji.load", {})
        _emoji_cache.extend(
            {"alias": item["iconAlias"], "url": _https(item.get("iconUrl"))}
            for item in _list(data.get("items")) if item.get("iconAlias") and item.get("iconUrl")
        )
    return _emoji_cache


# ==================== 订单 ====================

async def get_orders(account: XYAccount, cid: str, query_code: str, page: int) -> dict:
    """这个买家的订单；有退款中的订单时一并带上退款单信息"""
    data = await _call(account, "mtop.taobao.idle.trade.merchant.sold.get", {
        "queryCode": query_code, "pageNumber": page, "rowsPerPage": 5, "sessionId": cid, "sessionType": 1,
    })
    module = _dict(data.get("module"))
    orders = [_order(item) for item in _list(module.get("items"))]
    if any(order["inRefund"] for order in orders):
        refunds = await list_active_refunds(account)
        for order in orders:
            order["refund"] = refunds.get(order["orderNo"])
    return {"orders": orders, "hasMore": str(module.get("nextPage")).lower() == "true"}


def _order(raw: dict) -> dict:
    common, item, price = _dict(raw.get("commonData")), _dict(raw.get("itemVO")), _dict(raw.get("priceVO"))
    actions = {
        button.get("tradeAction")
        for button in _list(_dict(raw.get("rightVO")).get("btnList")) if isinstance(button, dict)
    }
    return {
        "orderNo": str(common.get("orderId") or ""),
        "status": common.get("orderStatus") or "",
        "createTime": common.get("createTime") or "",
        "payTime": common.get("paySuccessTime") or "",
        "consignTime": common.get("consignTime") or "",
        "consignStatus": " ".join(
            str(tip.get("text")) for tip in _list(common.get("consignTipsText")) if isinstance(tip, dict) and tip.get("text")
        ),
        "memo": common.get("memo") or "",
        "itemId": str(common.get("itemId") or ""),
        "title": item.get("title") or "",
        "pic": _https(item.get("itemPicUrl")),
        "spec": "；".join(
            str(line.get("value")) for line in _list(item.get("itemInfoLines")) if isinstance(line, dict) and line.get("value")
        ),
        "price": str(price.get("auctionPrice") or ""),
        "total": str(price.get("totalPrice") or price.get("auctionPrice") or ""),
        "quantity": price.get("buyNum") or 1,
        "inRefund": bool(common.get("inRefund")) or common.get("orderStatus") == "退款中",
        "canRemind": "REMIND_BUYER_TO_CONFIRM" in actions,
        "refund": None,
    }


async def remind_receive(account: XYAccount, order_no: str) -> str:
    """提醒买家确认收货，同一订单每天最多一次"""
    data = await _call(account, "mtop.taobao.idle.trade.merchant.batch.remind.confirm",
                       {"orderIdList": [order_no], "remindAllOrder": False})
    module = _dict(data.get("module"))
    if str(module.get("successNum") or "0") not in ("", "0"):
        return "已提醒买家确认收货"
    failed = _list(module.get("failOrderInfos"))
    reason = _dict(failed[0]).get("errorMsg") if failed else ""
    raise WorkbenchError(reason or "提醒失败，同一订单每天只能提醒一次")


async def set_order_memo(account: XYAccount, order_no: str, memo: str) -> None:
    await _call(account, "mtop.taobao.idle.merchant.add.memo", {"orderId": order_no, "memo": memo, "memoGroup": 1})


# ==================== 退款 ====================

async def list_active_refunds(account: XYAccount) -> dict[str, dict]:
    """所有还没处理完的退款单，按订单号索引"""
    refunds: dict[str, dict] = {}
    for status in _ACTIVE_DISPUTE_STATUSES:
        data = await _call(account, "mtop.taobao.idle.merchant.refund.list", {
            "pageNumber": 1, "rowsPerPage": 20, "queryType": "refund",
            "refundSearchParam": {"disputeStatus": status, "queryCode": "ALL"},
        })
        for item in _list(_dict(data.get("data")).get("items")):
            info, common = _dict(item.get("refundInfoVO")), _dict(item.get("commonData"))
            order_no, refund_id = str(common.get("orderId") or ""), str(info.get("refundId") or "")
            if not order_no or not refund_id:
                continue
            buttons = {
                button.get("code"): button for button in _list(_dict(item.get("rightVO")).get("btnList"))
                if isinstance(button, dict)
            }
            reject = _dict(_dict(_dict(buttons.get("rejectApply")).get("clickEvent")).get("data")).get("url")
            goods = _dict(item.get("itemVO"))
            refunds[order_no] = {
                "refundId": refund_id,
                "fee": str(_dict(item.get("priceVO")).get("refundFee") or ""),
                "reason": info.get("reason") or "",
                "status": info.get("refundStatus") or "",
                "createTime": info.get("gmtCreate") or "",
                "canAgree": bool(buttons.keys() & _AGREE_REFUND_CODES),
                "statusDesc": info.get("refundStatusDesc") or "",
                "rejectUrl": str(reject) if str(reject or "").startswith("https://") else "",
                "title": goods.get("title") or "",
                "pic": _https(goods.get("itemPicUrl")),
                "buyerName": _dict(item.get("buyerInfoVO")).get("userNick") or "",
            }
    return refunds


async def _agreeable_refund(account: XYAccount, order_no: str) -> dict:
    refund = (await list_active_refunds(account)).get(order_no)
    if not refund:
        raise WorkbenchError("这笔订单现在没有待处理的退款")
    if not refund["canAgree"]:
        raise WorkbenchError(f"这笔退款现在不能直接同意（{refund['status'] or '状态未知'}）")
    return refund


async def start_refund_verify(account: XYAccount, order_no: str) -> dict:
    """同意退款第一步：拿支付宝验证页面，由本人在页面上完成验证"""
    refund = await _agreeable_refund(account, order_no)
    data = await _call(account, "mtop.idle.alipay.verify.url.query", {
        "bizId": refund["refundId"], "scene": "REFUND_PC", "callBackUrl": _VERIFY_CALLBACK,
    })
    module = _dict(data.get("module"))
    if not module.get("verifyUrl") or not module.get("token"):
        raise WorkbenchError("没有拿到支付宝验证页面，请到闲鱼 App 处理")
    return {**refund, "verifyUrl": module["verifyUrl"], "token": module["token"]}


async def agree_refund(account: XYAccount, order_no: str, refund_id: str, token: str) -> str:
    """同意退款第二步：带上验证后的凭证提交，钱会退给买家"""
    if not token:
        raise WorkbenchError("请先完成支付宝验证")
    refund = await _agreeable_refund(account, order_no)
    if refund["refundId"] != refund_id:
        raise WorkbenchError("退款单已变化，请刷新后重试")
    await _call(account, "mtop.taobao.idle.merchant.refund.agree.refund", {"refundId": refund_id, "authToken": token})
    logger.info(f"【{account.account_id}】已同意退款 order={order_no} fee={refund['fee']}")
    return f"已同意退款 ¥{refund['fee']}"
