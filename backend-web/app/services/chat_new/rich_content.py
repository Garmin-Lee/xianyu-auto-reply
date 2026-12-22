"""
聊天里的卡片类消息解析

普通文本、图片、语音由 common.utils.xianyu_message_parser 处理；这里只认
订单卡片、宝贝、位置、文件和灰色提示，历史消息接口和实时推送共用。
"""
from __future__ import annotations

import json
import re
from typing import Any

# 闲鱼 IM 的内容类型
TYPE_TEXT_CARD = 6
TYPE_ITEM_CARD = 7
TYPE_TIP = 14
TYPE_ORDER_CARD = 26
TYPE_LOCATION = 30
TYPE_FILE = 33

# 订单卡片发出后状态变化（如「去发货」变成「已发货」）时，新按钮写在消息扩展里
_BUTTON_UPDATE_KEY = "_CONTENT_MAP_UPDATE_PRE_dxCard.item.main.exContent.button"


# 「工作台通知」会话的类型，是闲鱼发给卖家的交易提醒，不是买家，聊天里不显示
_NOTICE_SESSION_TYPE = "53"


def is_notice_session(extension: Any) -> bool:
    return isinstance(extension, dict) and str(extension.get("sessionType") or "") == _NOTICE_SESSION_TYPE


def parse_notice_card(content: Any) -> dict | None:
    """通知中心的一条通知：交易类带商品和买家，其他是标题加一段文字"""
    card = _dict(_dict(_dict(_dict(content).get("dxCard")).get("item")).get("main")).get("exContent")
    if not isinstance(card, dict) or not card.get("title"):
        return None
    desc, button = _dict(card.get("descInfo")), _dict(card.get("button"))
    return {
        "tag": _text(card.get("tag")),
        "title": _text(card.get("title")),
        "content": _text(card.get("content")),
        "time": _text(card.get("timeString")),
        "itemTitle": _text(desc.get("firstLineText")),
        "itemPic": str(desc.get("imgUrl") or "").replace("http://", "https://", 1),
        "buyerName": _text(desc.get("avatarName")),
        "buyerAvatar": str(desc.get("avatarUrl") or "").replace("http://", "https://", 1),
        "url": str(_dict(_dict(button.get("intent")).get("page")).get("pcJumpUrl") or ""),
    }


def _dict(value: Any) -> dict:
    return value if isinstance(value, dict) else {}


def _text(value: Any) -> str:
    return re.sub(r"<[^>]+>", "", str(value or "")).strip()


def _https(url: Any) -> str:
    return re.sub(r"^http://", "https://", str(url or ""))


def _updated_button(extension: dict | None) -> str:
    raw = _dict(extension).get(_BUTTON_UPDATE_KEY)
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except ValueError:
            return ""
    return _text(_dict(raw).get("text"))


def parse_rich_content(decoded: Any, extension: dict | None = None) -> dict | None:
    """解析卡片类消息

    Args:
        decoded: 解码后的消息内容（含 contentType）
        extension: 消息扩展字段，用来取订单卡片更新后的按钮文字

    Returns:
        {"type": "card"|"system", "text": 摘要, "card": 卡片字段或 None}；不是卡片类消息返回 None
    """
    content = _dict(decoded)
    content_type = content.get("contentType")

    if content_type == TYPE_ORDER_CARD:
        main = _dict(_dict(_dict(content.get("dxCard")).get("item")).get("main"))
        ex = _dict(main.get("exContent"))
        title = _text(ex.get("title"))
        if not title:
            return None
        return _card("order", title, desc=_text(ex.get("desc")),
                     button=_updated_button(extension) or _text(_dict(ex.get("button")).get("text")))

    if content_type == TYPE_TEXT_CARD:
        card = _dict(content.get("textCard"))
        title = _text(card.get("title"))
        return _card("order", title, desc=_text(card.get("content"))) if title else None

    if content_type == TYPE_ITEM_CARD:
        item = _dict(_dict(content.get("itemCard")).get("item"))
        if not item.get("itemId"):
            return None
        return _card("item", _text(item.get("title")) or "宝贝", desc=_text(item.get("price")),
                     image=_https(item.get("mainPic")),
                     url=f"https://www.goofish.com/item?id={item['itemId']}")

    if content_type == TYPE_LOCATION:
        place = _dict(content.get("locationCard"))
        lat, lng = place.get("latitude"), place.get("longitude")
        title = _text(place.get("title")) or "位置"
        url = f"https://uri.amap.com/marker?position={lng},{lat}" if lat and lng else ""
        return _card("location", title, desc=_text(place.get("content")), url=url)

    if content_type == TYPE_FILE:
        file = _dict(content.get("file"))
        if not file.get("fileKey"):
            return None
        return _card("file", _text(file.get("displayName")) or "文件",
                     fileKey=str(file["fileKey"]), fileSize=file.get("fileSize") or 0)

    if content_type == TYPE_TIP:
        tip = content.get("tip")
        text = _text(_dict(tip).get("tip") if isinstance(tip, dict) else tip)
        return {"type": "system", "text": text, "card": None} if text else None

    return None


def _card(kind: str, title: str, **fields: Any) -> dict:
    return {"type": "card", "text": title, "card": {"kind": kind, "title": title, **fields}}
