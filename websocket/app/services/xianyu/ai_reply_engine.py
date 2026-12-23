"""
AI回复引擎模块

支持OpenAI兼容API、DashScope、Gemini等多种AI服务

流程：
1. 等买家把话说完，连着发的几条合在一起处理
2. 带上商品规格、买家订单和最近的聊天（含人工回复）生成一句短回复
3. 再对照资料复核一遍，拿不准就不回
"""
from __future__ import annotations

import asyncio
import json
import time
from dataclasses import dataclass
from datetime import datetime, timezone, timedelta
from typing import Any, Awaitable, Callable, Dict, List, Optional

import httpx
from loguru import logger
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from common.db.session import async_session_maker
from common.models.xy_account import XYAccount
from common.models.ai_chat_message import AIChatMessage
from common.models.auto_reply_message_log import XYAutoReplyMessageLog
from common.models.xy_order import XYOrder
from app.services.xianyu.ai_reply_prompt import (
    build_check_messages,
    build_history,
    build_messages,
    needs_reply,
    parse_check,
    parse_reply,
)
from app.services.xianyu.resource_manager import pause_manager
from common.services.ai_pre_reply_settings import read_ai_pre_reply_settings
from common.services.ai_provider_service import (
    DEFAULT_AI_BASE_URL,
    build_anthropic_url,
    build_gemini_url,
    clean_ai_text,
    get_ai_settings_missing_fields,
    get_ai_provider_name,
    normalize_ai_provider_type,
    normalize_openai_base_url,
    read_ai_enabled,
    resolve_ai_api_key,
)

# 买家常把一句话拆成几条发，等这么久没有新消息再处理。
MERGE_WAIT_SECONDS = 8
MODEL_TIMEOUT_SECONDS = 60
HISTORY_DAYS = 3
HISTORY_LIMIT = 30


@dataclass(frozen=True)
class AIReplyResult:
    """AI 处理结果。reply 为空表示不回，note 是依据或不回的原因。"""

    reply: str
    note: str
    merged: bool = False


class AIReplyEngine:
    """AI回复引擎
    
    负责：
    - 意图检测（本地关键词）
    - AI回复生成（支持OpenAI/DashScope/Gemini）
    - 对话上下文管理
    - 议价次数控制
    """
    
    _instance: Optional["AIReplyEngine"] = None
    
    def __init__(self):
        """初始化AI回复引擎"""
        # 每个会话还没处理的买家消息，最后一条负责统一处理
        self._pending: Dict[tuple[str, str], List[tuple[object, str]]] = {}
        self._chat_locks: Dict[str, asyncio.Lock] = {}
        self._chat_locks_usage_time: Dict[str, float] = {}  # 锁使用时间记录
        self._chat_locks_lock = asyncio.Lock()
        self._chat_locks_max_size = 10000  # 最大锁数量
        self._chat_locks_expire_time = 7200  # 锁过期时间（2小时）
        logger.info("AI回复引擎初始化完成")
    
    @classmethod
    def get_instance(cls) -> "AIReplyEngine":
        """获取单例实例"""
        if cls._instance is None:
            cls._instance = AIReplyEngine()
        return cls._instance
    
    def _normalize_text(self, value: Any) -> str:
        if value is None:
            return ""
        if isinstance(value, str):
            return value.strip()
        if isinstance(value, list):
            parts: List[str] = []
            for item in value:
                if isinstance(item, str):
                    if item:
                        parts.append(item)
                    continue
                if isinstance(item, dict):
                    text = item.get("text")
                else:
                    text = getattr(item, "text", None)
                if text is not None:
                    parts.append(str(text))
            return "".join(parts).strip()
        return str(value).strip()

    def _convert_messages_to_text_parts(self, messages: List[Dict]) -> List[Dict]:
        converted_messages = []
        for msg in messages:
            content = msg.get("content")
            if isinstance(content, str):
                converted_messages.append({**msg, "content": [{"type": "text", "text": content}]})
            else:
                converted_messages.append(msg)
        return converted_messages

    async def _create_openai_completion(
        self,
        client: Any,
        settings: Dict,
        messages: List[Dict],
        max_tokens: int,
        temperature: float,
        disable_thinking: bool,
    ) -> Any:
        kwargs: Dict[str, Any] = {
            "model": settings["model_name"],
            "messages": messages,
            "max_tokens": max_tokens,
            "temperature": temperature,
        }
        if disable_thinking:
            kwargs["extra_body"] = {"enable_thinking": False}
        return await client.chat.completions.create(**kwargs)

    async def _create_openai_completion_with_fallbacks(
        self,
        client: Any,
        settings: Dict,
        messages: List[Dict],
        max_tokens: int,
        temperature: float,
    ) -> Any:
        from openai import BadRequestError

        text_part_messages = self._convert_messages_to_text_parts(messages)
        attempts = [
            ("字符串content+禁用思考", messages, True),
            ("字符串content", messages, False),
            ("数组content+禁用思考", text_part_messages, True),
            ("数组content", text_part_messages, False),
        ]
        last_error: Optional[BadRequestError] = None
        for label, attempt_messages, disable_thinking in attempts:
            try:
                return await self._create_openai_completion(
                    client=client,
                    settings=settings,
                    messages=attempt_messages,
                    max_tokens=max_tokens,
                    temperature=temperature,
                    disable_thinking=disable_thinking,
                )
            except BadRequestError as exc:
                last_error = exc
                logger.info(f"OpenAI API请求方式被拒绝，尝试下一种方式: {label}, model={settings.get('model_name')}: {exc}")
        if last_error:
            raise last_error
        raise RuntimeError("OpenAI API请求失败")

    async def _get_chat_lock(self, chat_id: str) -> asyncio.Lock:
        """获取指定chat_id的锁"""
        async with self._chat_locks_lock:
            current_time = time.time()
            
            # 定期清理过期的锁（当锁数量超过阈值时）
            if len(self._chat_locks) > self._chat_locks_max_size:
                await self._cleanup_expired_chat_locks(current_time)
            
            if chat_id not in self._chat_locks:
                self._chat_locks[chat_id] = asyncio.Lock()
            
            # 更新使用时间
            self._chat_locks_usage_time[chat_id] = current_time
            return self._chat_locks[chat_id]
    
    async def _cleanup_expired_chat_locks(self, current_time: float = None):
        """清理过期的聊天锁（防止内存泄漏）"""
        if current_time is None:
            current_time = time.time()
        
        expired_keys = [
            chat_id for chat_id, usage_time in self._chat_locks_usage_time.items()
            if current_time - usage_time > self._chat_locks_expire_time
        ]
        
        for chat_id in expired_keys:
            # 只清理未被持有的锁
            lock = self._chat_locks.get(chat_id)
            if lock and not lock.locked():
                self._chat_locks.pop(chat_id, None)
                self._chat_locks_usage_time.pop(chat_id, None)
        
        if expired_keys:
            logger.debug(f"AI回复引擎清理了 {len(expired_keys)} 个过期聊天锁")
    
    async def cleanup_chat_locks(self):
        """公开的清理方法，可在外部定期调用"""
        async with self._chat_locks_lock:
            await self._cleanup_expired_chat_locks()
    
    def detect_intent(self, message: str, cookie_id: str) -> str:
        """检测用户消息意图（基于关键词的本地检测）
        
        Args:
            message: 用户消息
            cookie_id: 账号ID
            
        Returns:
            意图类型: price/tech/default
        """
        try:
            msg_lower = message.lower()
            
            # 价格相关关键词
            price_keywords = [
                "便宜", "优惠", "刀", "降价", "价格", "多少钱",
                "能少", "还能", "最低", "底价", "实诚价", "到100", "能到",
                "包个邮"
            ]
            if any(kw in msg_lower for kw in price_keywords):
                logger.debug(f"【{cookie_id}】本地意图检测: price ({message[:20]}...)")
                return "price"
            
            # 技术相关关键词
            tech_keywords = [
                "怎么用", "参数", "坏了", "故障", "设置", "说明书",
                "功能", "用法", "教程", "驱动"
            ]
            if any(kw in msg_lower for kw in tech_keywords):
                logger.debug(f"【{cookie_id}】本地意图检测: tech ({message[:20]}...)")
                return "tech"
            
            logger.debug(f"【{cookie_id}】本地意图检测: default ({message[:20]}...)")
            return "default"
            
        except Exception as e:
            logger.error(f"【{cookie_id}】本地意图检测失败: {e}")
            return "default"
    
    async def _get_account(self, cookie_id: str, db_session: AsyncSession) -> Optional[XYAccount]:
        """获取账号信息"""
        stmt = select(XYAccount).where(XYAccount.account_id == cookie_id)
        result = await db_session.execute(stmt)
        return result.scalars().first()
    
    def _is_time_in_range(self, start_str: str, end_str: str) -> bool:
        """判断当前北京时间是否在指定范围内"""
        if not start_str or not end_str:
            return True
        try:
            from datetime import datetime, timezone, timedelta, time
            # 获取当前北京时间
            tz_bj = timezone(timedelta(hours=8))
            now_bj = datetime.now(tz_bj)
            current_time = now_bj.time()

            # 解析开始和结束时间
            def parse_time_str(t_str: str) -> time:
                parts = [int(p) for p in t_str.split(":")]
                if len(parts) == 2:
                    return time(parts[0], parts[1])
                elif len(parts) >= 3:
                    return time(parts[0], parts[1], parts[2])
                raise ValueError(f"Invalid time format: {t_str}")

            start_time = parse_time_str(start_str)
            end_time = parse_time_str(end_str)

            if start_time <= end_time:
                return start_time <= current_time <= end_time
            else:
                # 跨天情况 (例如 22:00 到 06:00)
                return current_time >= start_time or current_time <= end_time
        except Exception as e:
            logger.error(f"时间范围解析判断失败: {start_str} - {end_str}, error: {e}")
            return True

    async def is_ai_enabled(self, cookie_id: str, db_session: AsyncSession) -> bool:
        """检查指定账号是否启用AI回复（同时检查API Key是否配置及时间范围）"""
        try:
            account = await self._get_account(cookie_id, db_session)
            if not account:
                return False
            
            # 从账号的 metadata_json 中获取AI设置
            ai_settings = (account.metadata_json or {}).get("ai_reply_settings") or {}
            
            # 检查AI是否启用（兼容历史 enabled 字段）
            settings = self._extract_ai_settings(ai_settings)
            if not settings.get("ai_enabled"):
                return False
            
            missing_fields = get_ai_settings_missing_fields(settings)
            if missing_fields:
                logger.warning(f"【{cookie_id}】AI已启用但配置未填写完整，跳过AI回复: {'、'.join(missing_fields)}")
                return False
            
            # 检查启用时间范围
            start_str = settings.get("ai_time_range_start", "")
            end_str = settings.get("ai_time_range_end", "")
            if not self._is_time_in_range(start_str, end_str):
                logger.info(f"【{cookie_id}】当前时间不在AI启用时间段（{start_str} - {end_str}）内，跳过AI回复")
                return False
            
            return True
        except Exception as e:
            logger.error(f"【{cookie_id}】检查AI启用状态失败: {e}")
            return False
    
    async def get_ai_settings(self, cookie_id: str, db_session: AsyncSession) -> Dict[str, Any]:
        """获取AI回复设置"""
        try:
            account = await self._get_account(cookie_id, db_session)
            if not account:
                return self._get_default_settings()
            
            # 从账号的 metadata_json 中获取AI设置
            ai_settings = (account.metadata_json or {}).get("ai_reply_settings") or {}
            
            if not ai_settings:
                return self._get_default_settings()
            
            return self._extract_ai_settings(ai_settings)
        except Exception as e:
            logger.error(f"【{cookie_id}】获取AI设置失败: {e}")
            return self._get_default_settings()
    
    def _get_default_settings(self) -> Dict[str, Any]:
        """获取默认AI设置"""
        return {
            "ai_enabled": False,
            "provider_type": "openai_compatible",
            "api_key": "",
            "base_url": DEFAULT_AI_BASE_URL,
            "model_name": "qwen-plus",
            "max_bargain_rounds": 3,
            "max_discount_percent": 10,
            "max_discount_amount": 100,
            "custom_prompts": "",
            "ai_time_range_start": "",
            "ai_time_range_end": "",
            "manual_reply_ai_pause_enabled": False,
            "manual_reply_ai_pause_minutes": 10,
            **read_ai_pre_reply_settings({}),
        }

    def _extract_ai_settings(self, ai_settings: Dict[str, Any]) -> Dict[str, Any]:
        payload = self._get_default_settings()
        payload.update({k: v for k, v in (ai_settings or {}).items() if v is not None})
        payload["ai_enabled"] = read_ai_enabled(ai_settings)
        payload["provider_type"] = normalize_ai_provider_type(
            payload.get("provider_type"),
            payload.get("base_url"),
            payload.get("model_name"),
        )
        payload["base_url"] = clean_ai_text(payload.get("base_url"))
        payload["api_key"] = resolve_ai_api_key(payload.get("api_key"), payload["base_url"])
        payload["model_name"] = clean_ai_text(payload.get("model_name"))
        payload["max_bargain_rounds"] = int(payload.get("max_bargain_rounds") or 3)
        payload["max_discount_percent"] = int(payload.get("max_discount_percent") or 0)
        payload["max_discount_amount"] = int(payload.get("max_discount_amount") or 0)
        payload["custom_prompts"] = payload.get("custom_prompts") or ""
        payload["ai_time_range_start"] = payload.get("ai_time_range_start") or ""
        payload["ai_time_range_end"] = payload.get("ai_time_range_end") or ""
        payload["manual_reply_ai_pause_enabled"] = bool(
            payload.get("manual_reply_ai_pause_enabled", False)
        )
        payload["manual_reply_ai_pause_minutes"] = max(
            1, min(1440, int(payload.get("manual_reply_ai_pause_minutes", 10) or 10))
        )
        payload.update(read_ai_pre_reply_settings(ai_settings))
        return payload
    
    def _get_api_provider_name(self, settings: Dict) -> str:
        """识别AI服务商名称（用于日志显示）"""
        return get_ai_provider_name(
            settings.get("provider_type"),
            settings.get("base_url"),
            settings.get("model_name"),
        )

    async def _call_openai_api(
        self,
        settings: Dict,
        messages: List[Dict],
        max_tokens: int = 8192,
        temperature: float = 0.5,
    ) -> str:
        """调用OpenAI兼容API"""
        try:
            from openai import AsyncOpenAI
            
            client = AsyncOpenAI(
                api_key=settings["api_key"],
                base_url=normalize_openai_base_url(settings["base_url"]),
                timeout=MODEL_TIMEOUT_SECONDS,
                max_retries=1,
            )
            
            response = await self._create_openai_completion_with_fallbacks(
                client=client,
                settings=settings,
                messages=messages,
                max_tokens=max_tokens,
                temperature=temperature,
            )

            choice = response.choices[0]
            message = choice.message
            reply_text = self._normalize_text(message.content)
            if not reply_text:
                message_keys = []
                try:
                    message_data = message.model_dump()
                    message_keys = [key for key, val in message_data.items() if val]
                except Exception:
                    message_keys = []
                logger.warning(
                    f"OpenAI API返回空内容: finish_reason={getattr(choice, 'finish_reason', None)}, message字段={message_keys}"
                )
                if getattr(choice, "finish_reason", None) == "length":
                    retry_max_tokens = max(max_tokens * 2, 1024)
                    logger.warning(
                        f"OpenAI API输出被截断，使用 max_tokens={retry_max_tokens} 重试一次"
                    )
                    retry_response = await self._create_openai_completion_with_fallbacks(
                        client=client,
                        settings=settings,
                        messages=messages,
                        max_tokens=retry_max_tokens,
                        temperature=temperature,
                    )
                    retry_choice = retry_response.choices[0]
                    retry_message = retry_choice.message
                    reply_text = self._normalize_text(retry_message.content)
                    if not reply_text:
                        retry_keys = []
                        try:
                            retry_data = retry_message.model_dump()
                            retry_keys = [key for key, val in retry_data.items() if val]
                        except Exception:
                            retry_keys = []
                        logger.warning(
                            f"OpenAI API重试后仍返回空内容: finish_reason={getattr(retry_choice, 'finish_reason', None)}, message字段={retry_keys}"
                        )
            return reply_text
            
        except Exception as e:
            logger.error(f"OpenAI API调用失败: {e}")
            raise
    
    async def _call_dashscope_api(
        self,
        settings: Dict,
        messages: List[Dict],
        max_tokens: int = 1024,
        temperature: float = 0.7,
    ) -> str:
        """调用DashScope API"""
        try:
            base_url = settings["base_url"]
            if "/apps/" in base_url:
                app_id = base_url.split("/apps/")[-1].split("/")[0]
            else:
                raise ValueError("DashScope API URL中未找到app_id")
            
            url = f"https://dashscope.aliyuncs.com/api/v1/apps/{app_id}/completion"
            
            system_content = ""
            user_content = ""
            for msg in messages:
                if msg["role"] == "system":
                    system_content = msg["content"]
                elif msg["role"] == "user":
                    user_content = msg["content"]
            
            if system_content and user_content:
                prompt = f"{system_content}\n\n用户问题：{user_content}\n\n请直接回答用户的问题："
            elif user_content:
                prompt = user_content
            else:
                prompt = "\n".join([f"{msg['role']}: {msg['content']}" for msg in messages])
            
            data = {
                "input": {"prompt": prompt},
                "parameters": {"max_tokens": max_tokens, "temperature": temperature},
                "debug": {},
            }
            headers = {
                "Authorization": f"Bearer {settings['api_key']}",
                "Content-Type": "application/json",
            }
            
            async with httpx.AsyncClient(timeout=30) as client:
                response = await client.post(url, headers=headers, json=data)
                response.raise_for_status()
                result = response.json()
            
            if "output" in result and "text" in result["output"]:
                reply_text = self._normalize_text(result["output"]["text"])
                if not reply_text:
                    logger.warning("DashScope API返回空内容")
                return reply_text
            else:
                raise Exception(f"DashScope API响应格式错误: {result}")
                
        except Exception as e:
            logger.error(f"DashScope API调用失败: {e}")
            raise
    
    async def _call_gemini_api(
        self,
        settings: Dict,
        messages: List[Dict],
        max_tokens: int = 1024,
        temperature: float = 0.7,
    ) -> str:
        """调用Gemini API"""
        try:
            api_key = settings["api_key"]
            model_name = settings["model_name"]
            base_url = settings.get("base_url", "")
            
            url = build_gemini_url(base_url, f"/models/{model_name}:generateContent")
            
            system_instruction = ""
            user_content_parts = []
            
            for msg in messages:
                if msg["role"] == "system":
                    system_instruction = msg["content"]
                elif msg["role"] == "user":
                    user_content_parts.append(msg["content"])
            
            user_content = "\n".join(user_content_parts)
            
            if not user_content:
                raise ValueError("未在消息中找到用户内容")
            
            payload = {
                "contents": [
                    {
                        "role": "user",
                        "parts": [{"text": user_content}],
                    }
                ],
                "generationConfig": {
                    "temperature": temperature,
                    "maxOutputTokens": max_tokens,
                },
            }
            
            if system_instruction:
                payload["systemInstruction"] = {
                    "parts": [{"text": system_instruction}]
                }
            
            headers = {"Content-Type": "application/json"}
            
            async with httpx.AsyncClient(timeout=30) as client:
                response = await client.post(url, headers=headers, params={"key": api_key}, json=payload)
                response.raise_for_status()
                result = response.json()
            
            reply_text = result["candidates"][0]["content"]["parts"][0]["text"]
            normalized_reply = self._normalize_text(reply_text)
            if not normalized_reply:
                logger.warning("Gemini API返回空内容")
            return normalized_reply
            
        except Exception as e:
            logger.error(f"Gemini API调用失败: {e}")
            raise
    
    async def _call_anthropic_api(
        self,
        settings: Dict,
        messages: List[Dict],
        max_tokens: int = 1024,
        temperature: float = 0.7,
    ) -> str:
        """调用Anthropic Claude官方API"""
        try:
            api_key = settings["api_key"]
            model_name = settings["model_name"]
            base_url = settings.get("base_url", "")
            
            url = build_anthropic_url(base_url, "/messages")
            
            system_content = ""
            user_messages: List[Dict[str, Any]] = []
            for msg in messages:
                role = msg.get("role")
                content = msg.get("content", "")
                if role == "system":
                    system_content = content
                elif role in ("user", "assistant"):
                    user_messages.append({"role": role, "content": content})
            
            payload: Dict[str, Any] = {
                "model": model_name,
                "max_tokens": max_tokens,
                "temperature": temperature,
                "messages": user_messages or [{"role": "user", "content": ""}],
            }
            if system_content:
                payload["system"] = system_content
            
            headers = {
                "x-api-key": api_key,
                "anthropic-version": "2023-06-01",
                "Content-Type": "application/json",
            }
            
            async with httpx.AsyncClient(timeout=30) as client:
                response = await client.post(url, headers=headers, json=payload)
                response.raise_for_status()
                result = response.json()
            
            content_parts = result.get("content", []) if isinstance(result, dict) else []
            for item in content_parts:
                if isinstance(item, dict) and item.get("type") == "text" and item.get("text"):
                    reply_text = self._normalize_text(item["text"])
                    if not reply_text:
                        logger.warning("Anthropic API返回空内容")
                    return reply_text
            raise RuntimeError(f"Anthropic API响应格式错误: {result}")
            
        except Exception as e:
            logger.error(f"Anthropic API调用失败: {e}")
            raise

    async def _call_model(self, settings: Dict, messages: List[Dict]) -> str:
        """按服务商协议调用模型"""
        provider_type = settings["provider_type"]
        if provider_type == "dashscope_app":
            return await self._call_dashscope_api(settings, messages)
        if provider_type == "gemini":
            return await self._call_gemini_api(settings, messages)
        if provider_type == "anthropic":
            return await self._call_anthropic_api(settings, messages)
        return await self._call_openai_api(settings, messages, temperature=0.3)

    async def _load_history(
        self, db_session: AsyncSession, cookie_id: str, chat_id: str, waiting: List[str]
    ) -> List[str]:
        """从消息日志整理最近的聊天，包含人工回复。waiting 是本次一起处理的前几条，不重复列出。"""
        log = XYAutoReplyMessageLog
        stmt = (
            select(log.decision_reason, log.source_message, log.reply_text)
            .where(
                log.account_id == cookie_id,
                log.chat_id == chat_id,
                log.created_at >= datetime.now() - timedelta(days=HISTORY_DAYS),
            )
            .order_by(log.id.desc())
            .limit(HISTORY_LIMIT)
        )
        rows = [dict(row) for row in (await db_session.execute(stmt)).mappings().all()]
        left = list(waiting)
        kept = []
        for row in rows:
            if row["decision_reason"] == "ai_merged" and row["source_message"] in left:
                left.remove(row["source_message"])
                continue
            kept.append(row)
        return build_history(reversed(kept))

    async def _load_orders(
        self, db_session: AsyncSession, cookie_id: str, user_id: str
    ) -> List[tuple[str, str]]:
        """取买家最近的订单（状态，规格）"""
        if not user_id:
            return []
        stmt = (
            select(XYOrder.status, XYOrder.spec_value)
            .where(XYOrder.account_id == cookie_id, XYOrder.buyer_id == user_id)
            .order_by(XYOrder.id.desc())
            .limit(3)
        )
        return [(row[0] or "", row[1] or "") for row in (await db_session.execute(stmt)).all()]

    async def _build_discount_text(
        self, db_session: AsyncSession, settings: Dict, cookie_id: str, chat_id: str
    ) -> str:
        """拼出还价说明。折扣或减价设为 0 表示不还价，返回空。"""
        percent = settings["max_discount_percent"]
        amount = settings["max_discount_amount"]
        if percent <= 0 or amount <= 0:
            return ""
        stmt = (
            select(func.count())
            .select_from(AIChatMessage)
            .where(
                AIChatMessage.chat_id == chat_id,
                AIChatMessage.cookie_id == cookie_id,
                AIChatMessage.intent == "price",
                AIChatMessage.role == "user",
            )
        )
        count = (await db_session.execute(stmt)).scalar() or 0
        rounds = settings["max_bargain_rounds"]
        if count > rounds:
            return "已经谈到头了，不再让价"
        return f"最多便宜 {percent}%，而且不超过 {amount} 元，最多谈 {rounds} 次，现在是第 {count} 次"

    def _read_shop_prompt(self, custom_prompts: Any, intent: str) -> str:
        """读取账号自己的提示词。旧版按意图分开写的 JSON 仍然可用。"""
        text = custom_prompts if isinstance(custom_prompts, str) else ""
        parsed = custom_prompts if isinstance(custom_prompts, dict) else None
        if parsed is None and text.strip().startswith("{"):
            try:
                parsed = json.loads(text)
            except ValueError:
                parsed = None
        if isinstance(parsed, dict):
            return str(parsed.get(intent) or parsed.get("default") or "")
        return text

    def _is_latest(self, key: tuple[str, str], token: object) -> bool:
        """这条消息后面是否没有更新的买家消息"""
        pending = self._pending.get(key)
        return bool(pending) and pending[-1][0] is token

    async def generate_reply(
        self,
        message: str,
        item_info: Dict[str, Any],
        chat_id: str,
        cookie_id: str,
        user_id: str,
        item_id: str,
        db_session: AsyncSession,
        before_generation: Callable[[Dict[str, Any], Callable[[], bool]], Awaitable[None]] | None = None,
    ) -> Optional[AIReplyResult]:
        """生成AI回复
        
        Args:
            message: 用户消息
            item_info: 商品信息（title/price/skus/desc/ai_prompt）
            chat_id: 聊天ID
            cookie_id: 账号ID
            user_id: 用户ID
            item_id: 商品ID
            db_session: 数据库会话
            before_generation: 模型调用前的可选回调，接收本次设置及人工接管检查方法
            
        Returns:
            处理结果；None 表示 AI 未启用、已被人工接管或调用失败
        """
        if not await self.is_ai_enabled(cookie_id, db_session):
            return None

        key = (cookie_id, chat_id)
        token = object()
        self._pending.setdefault(key, []).append((token, message))
        merged = AIReplyResult("", "和后面的消息一起处理", merged=True)
        try:
            intent = self.detect_intent(message, cookie_id)
            db_session.add(AIChatMessage(
                chat_id=chat_id,
                cookie_id=cookie_id,
                user_id=user_id,
                item_id=item_id,
                role="user",
                content=message,
                intent=intent,
                created_at=datetime.now(timezone.utc),
            ))
            # 提交后连接归还连接池，等待期间不占用
            await db_session.commit()

            await asyncio.sleep(MERGE_WAIT_SECONDS)
            if not self._is_latest(key, token):
                return merged

            async with await self._get_chat_lock(chat_id):
                if not self._is_latest(key, token):
                    return merged

                settings = await self.get_ai_settings(cookie_id, db_session)
                if not settings.get("ai_enabled") or not self._is_time_in_range(
                    settings.get("ai_time_range_start", ""), settings.get("ai_time_range_end", "")
                ):
                    return None

                def is_paused() -> bool:
                    return pause_manager.is_chat_paused(chat_id, cookie_id) or (
                        settings.get("manual_reply_ai_pause_enabled", False)
                        and pause_manager.is_ai_reply_paused(cookie_id, user_id, item_id)
                    )

                if is_paused():
                    logger.info(f"【{cookie_id}】AI 回复前检测到人工回复暂停：buyer_id={user_id}, item_id={item_id}")
                    return None

                texts = [text for _, text in self._pending[key]]
                if not needs_reply(texts):
                    return AIReplyResult("", "只有图片或表情")

                orders = await self._load_orders(db_session, cookie_id, user_id)
                if orders and orders[0][0] == "refunding":
                    return AIReplyResult("", "买家正在退款")
                history = await self._load_history(db_session, cookie_id, chat_id, texts[:-1])
                discount = await self._build_discount_text(db_session, settings, cookie_id, chat_id)
                await db_session.commit()

                shop_prompt = self._read_shop_prompt(settings.get("custom_prompts"), intent)
                messages = build_messages(shop_prompt, item_info, orders, history, texts, discount)

                if before_generation is not None and settings.get("ai_pre_reply_enabled"):
                    try:
                        await before_generation(settings, is_paused)
                    except Exception:
                        logger.exception("【{}】AI 生成前确认消息处理异常，继续检查是否生成回复", cookie_id)
                    if is_paused():
                        return None

                logger.info(
                    f"【{cookie_id}】调用AI生成回复: 服务商={self._get_api_provider_name(settings)}, "
                    f"model={settings.get('model_name')}, 合并消息={len(texts)}条"
                )
                # 可以还价时价格由模型按还价说明定，不核对
                prices = None if discount else [
                    price for _, price in item_info.get("skus") or [("", item_info.get("price"))]
                ]
                reply, note = parse_reply(await self._call_model(settings, messages), prices)
                if reply:
                    checked, reason = parse_check(
                        await self._call_model(settings, build_check_messages(messages, shop_prompt, reply))
                    )
                    if not checked:
                        reply, note = "", f"复核没过：{reply}（{reason}）"

                # 生成期间买家又说了话，交给后一条连同这几条重新处理
                if not self._is_latest(key, token):
                    return merged
                if is_paused():
                    logger.info(f"【{cookie_id}】AI回复生成后检测到会话 {chat_id} 已被人工接管，不发送")
                    return None
                if not reply:
                    logger.info(f"【{cookie_id}】AI判断不回: {note}")
                    return AIReplyResult("", note)

                await self._save_ai_message_with_retry(cookie_id, chat_id, user_id, item_id, reply, intent)
                logger.info(f"【{cookie_id}】AI回复生成成功: {reply}（{note}）")
                return AIReplyResult(reply, note)

        except Exception as e:
            logger.error(f"【{cookie_id}】AI回复生成失败: {type(e).__name__}: {e}")
            return None
        finally:
            if self._is_latest(key, token):
                self._pending.pop(key, None)
    
    async def _save_ai_message_with_retry(
        self,
        cookie_id: str,
        chat_id: str,
        user_id: str,
        item_id: str,
        content: str,
        intent: str,
        max_retry: int = 3
    ) -> bool:
        """保存AI聊天消息（带重试机制）
        
        Args:
            cookie_id: Cookie ID
            chat_id: 会话ID
            user_id: 用户ID
            item_id: 商品ID
            content: 消息内容
            intent: 意图
            max_retry: 最大重试次数
        Returns:
            是否保存成功
        """
        for attempt in range(max_retry):
            try:
                async with async_session_maker() as db_session:
                    ai_message = AIChatMessage(
                        chat_id=chat_id,
                        cookie_id=cookie_id,
                        user_id=user_id,
                        item_id=item_id,
                        role="assistant",
                        content=content,
                        intent=intent,
                        created_at=datetime.now(timezone.utc),
                    )
                    db_session.add(ai_message)
                    await db_session.commit()
                    return True
            except Exception as e:
                if attempt < max_retry - 1:
                    logger.warning(f"【{cookie_id}】保存AI消息失败，重试({attempt + 1}/{max_retry}): {type(e).__name__}")
                    await asyncio.sleep(0.5)
                else:
                    logger.error(f"【{cookie_id}】保存AI消息最终失败: {type(e).__name__}: {e}")
        return False


# 全局AI回复引擎实例
_ai_reply_engine: Optional[AIReplyEngine] = None


def get_ai_reply_engine() -> AIReplyEngine:
    """获取全局AI回复引擎"""
    global _ai_reply_engine
    if _ai_reply_engine is None:
        _ai_reply_engine = AIReplyEngine.get_instance()
    return _ai_reply_engine
