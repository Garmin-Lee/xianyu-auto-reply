"""
聊天文件收发

闲鱼聊天文件存在阿里云 OSS（xy-im-file）：先用账号换一个临时凭证，再直接上传或生成下载链接。
凭证只在后端使用，不下发给浏览器。
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import time
import uuid
from email.utils import formatdate
from pathlib import PurePosixPath
from urllib.parse import quote

import aiohttp

from common.models import XYAccount

from .workbench_service import WorkbenchError, _call

BUCKET = "xy-im-file"
HOST = f"https://{BUCKET}.oss-cn-hangzhou.aliyuncs.com"
# 闲鱼限制 100MB，这里跟随网站自己的上传上限
MAX_FILE_SIZE = 50 * 1024 * 1024
ALLOWED_EXTENSIONS = {
    "rar", "zip", "txt", "doc", "docx", "pdf", "xls", "xlsx", "csv", "png", "jpg", "jpeg", "bmp", "gif",
    "psd", "heic", "mp3", "wma", "wav", "mp4", "mov", "rmvb", "avi",
}


def file_extension(name: str) -> str:
    return PurePosixPath(name.replace("\\", "/")).suffix.lstrip(".").lower()


async def _credentials(account: XYAccount, cid: str) -> dict:
    data = await _call(account, "mtop.taobao.idlemessage.file.token.v1", {"sessionId": cid, "sessionType": 1})
    if not data.get("accessKeyId"):
        raise WorkbenchError("没有拿到文件上传凭证")
    return data


def _sign(secret: str, text: str) -> str:
    return base64.b64encode(hmac.new(secret.encode(), text.encode(), hashlib.sha1).digest()).decode()


async def upload_file(account: XYAccount, cid: str, name: str, content: bytes, content_type: str) -> dict:
    """上传文件，返回聊天文件消息需要的字段"""
    ext = file_extension(name)
    if ext not in ALLOWED_EXTENSIONS:
        raise WorkbenchError("闲鱼不支持发送这种文件")
    auth = await _call(account, "mtop.taobao.idlemessage.pc.file.entry.auth", {"sessionId": cid})
    if str(auth.get("allow")).lower() != "true":
        raise WorkbenchError("这个会话暂不支持发送文件")

    cred = await _credentials(account, cid)
    key = f"{cid}/{account.account_id}/{int(time.time() * 1000)}-{uuid.uuid4()}.{ext}"
    date = formatdate(usegmt=True)
    content_type = content_type or "application/octet-stream"
    signature = _sign(
        cred["accessKeySecret"],
        f"PUT\n\n{content_type}\n{date}\nx-oss-security-token:{cred['securityToken']}\n/{BUCKET}/{key}",
    )
    headers = {
        "Date": date,
        "Content-Type": content_type,
        "x-oss-security-token": cred["securityToken"],
        "Authorization": f"OSS {cred['accessKeyId']}:{signature}",
    }
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=300)) as session:
        async with session.put(f"{HOST}/{quote(key)}", data=content, headers=headers) as resp:
            if resp.status != 200:
                raise WorkbenchError(f"文件上传失败（{resp.status}）")
    return {"fileKey": key, "displayName": name, "fileSize": len(content), "fileType": ext}


async def file_download_url(account: XYAccount, cid: str, key: str, name: str) -> str:
    """生成一小时内有效的下载链接"""
    if not key.startswith(f"{cid}/"):
        raise WorkbenchError("文件不属于这个会话")
    cred = await _credentials(account, cid)
    expires = int(time.time()) + 3600
    disposition = f'attachment; filename="{quote(name)}"'
    token = cred["securityToken"]
    signature = _sign(
        cred["accessKeySecret"],
        f"GET\n\n\n{expires}\n/{BUCKET}/{key}?response-content-disposition={disposition}&security-token={token}",
    )
    return (
        f"{HOST}/{quote(key)}?OSSAccessKeyId={quote(cred['accessKeyId'], safe='')}&Expires={expires}"
        f"&Signature={quote(signature, safe='')}&security-token={quote(token, safe='')}"
        f"&response-content-disposition={quote(disposition, safe='')}"
    )
