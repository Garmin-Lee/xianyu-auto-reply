"""
商品在卖状态

闲鱼上已下架或已删除的商品，本地记录不删，只在 metadata 里打 off_sale 标记：
- 商品列表、选商品、自动擦亮都跳过带标记的商品；
- 多规格、多数量发货、卡券关联、默认回复等设置保留，没处理完的订单照常发货；
- 商品重新上架后，下一次同步会去掉标记，恢复原样。
"""
from __future__ import annotations

from collections.abc import Collection

from loguru import logger
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from common.models.xy_account import XYAccount
from common.models.xy_catalog_item import XYCatalogItem

OFF_SALE_KEY = "off_sale"


def on_sale_condition():
    """只查在卖商品的 SQL 条件（没有 off_sale 标记）"""
    return func.json_extract(XYCatalogItem.metadata_json, f"$.{OFF_SALE_KEY}").is_(None)


def set_off_sale(item: XYCatalogItem, off_sale: bool) -> bool:
    """设置或去掉不在卖标记，返回是否有变化（不提交）"""
    metadata = dict(item.metadata_json or {})
    if bool(metadata.get(OFF_SALE_KEY)) == off_sale:
        return False
    if off_sale:
        metadata[OFF_SALE_KEY] = True
    else:
        metadata.pop(OFF_SALE_KEY, None)
    item.metadata_json = metadata
    flag_modified(item, "metadata_json")
    return True


async def sync_sale_state(
    session: AsyncSession, account: XYAccount, on_sale_ids: Collection[str]
) -> tuple[int, int]:
    """按闲鱼当前在卖的完整商品列表更新标记，返回 (新标记不在卖, 恢复在卖) 的数量

    只能在完整拉完在卖列表之后调用；没拉全就调用会把后面几页误标成不在卖。
    """
    ids = {str(item_id) for item_id in on_sale_ids}
    rows = (await session.execute(
        select(XYCatalogItem).where(XYCatalogItem.account_pk == account.id)
    )).scalars().all()
    hidden = restored = 0
    for item in rows:
        off_sale = item.item_id not in ids
        if set_off_sale(item, off_sale):
            hidden += off_sale
            restored += not off_sale
    if hidden or restored:
        await session.commit()
        logger.info(f"账号[{account.account_id}]商品在卖状态已同步：{hidden} 个不在卖，{restored} 个恢复在卖")
    return hidden, restored
