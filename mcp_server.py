#!/usr/bin/env python3
"""
Bilibili MCP Server
B站数据采集 MCP 服务，支持 OpenClaw / Claude Code / Cursor / Cline

功能：搜索视频、抓取评论、获取字幕、弹幕、回复评论
首次运行需扫码登录B站，凭证自动保存复用
"""

import asyncio
import atexit
import json
import time
import base64
import logging
import aiohttp
import os
import re
import subprocess
import sys
import tempfile
import unicodedata
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from mcp.server.fastmcp import FastMCP
from bili_choices import Choice, interactive_upload

from bilibili_api import video, search, comment, Credential, dynamic
from bilibili_api import hot, rank, user, session, favorite_list
from bilibili_api.video_uploader import (
    VideoUploader, VideoUploaderPage, VideoMeta,
)
from bilibili_api.utils.picture import Picture
from bilibili_api.login_v2 import QrCodeLogin, QrCodeLoginEvents

# ========== 初始化 ==========

# 凭证路径可经环境变量覆盖（DSH 插件用独立文件隔离小号凭证；未设 = 项目根目录默认值）
CRED_FILE = Path(os.environ.get("BILI_CRED_FILE") or (Path(__file__).parent / "bili_credential.json"))

mcp = FastMCP("bilibili-mcp")

# ========== 白名单门禁（BILI_MCP_TOOLS：逗号分隔的工具名单；未设 = 全量注册，兼容既有用法） ==========

_ALLOWED_TOOLS = os.environ.get("BILI_MCP_TOOLS", "").strip()
_ALLOWED_SET = (
    {t.strip() for t in _ALLOWED_TOOLS.split(",") if t.strip()} if _ALLOWED_TOOLS else None
)


def _gated_tool(*tool_args, **tool_kwargs):
    """mcp.tool() 的门禁包装：名单外工具不注册，模型不可见（最小授权）。"""

    def deco(fn):
        if _ALLOWED_SET is not None and fn.__name__ not in _ALLOWED_SET:
            return fn
        return mcp.tool(*tool_args, **tool_kwargs)(fn)

    return deco

# ========== 日志（输出到 stderr，避免污染 stdio 协议通道） ==========

logging.basicConfig(
    level=logging.INFO,
    stream=sys.stderr,
    format="%(asctime)s [%(name)s] %(levelname)s: %(message)s",
)
logger = logging.getLogger("bilibili-mcp")


# ========== 通用helper：统一返回格式 / 凭证读取 / 标题清洗 / 图片上传 ==========

def _ok(data: dict) -> str:
    """统一成功返回"""
    return json.dumps(data, ensure_ascii=False)


def _err(error: str, **extra) -> str:
    """统一错误返回：记录日志 + {"success": false, "error": ...}"""
    logger.error("%s | %s", error, extra or "")
    payload = {"success": False, "error": error}
    payload.update(extra)
    return json.dumps(payload, ensure_ascii=False)


def _load_cred_data() -> dict:
    """读取凭证文件原始数据（文件不存在、损坏或格式异常时返回空dict）"""
    if not CRED_FILE.exists():
        return {}
    try:
        with open(CRED_FILE, encoding="utf-8") as f:
            data = json.load(f)
    except (json.JSONDecodeError, OSError, UnicodeDecodeError) as e:
        logger.error("凭证文件读取失败: %s", e)
        return {}
    if not isinstance(data, dict):
        logger.error("凭证文件格式错误: 期望对象，实际为 %s", type(data).__name__)
        return {}
    return data


def _save_credential(cred: Credential) -> None:
    """原子写入凭证，避免进程中断留下半截 JSON"""
    tmp = CRED_FILE.with_name(CRED_FILE.name + ".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump({
            "sessdata": cred.sessdata,
            "bili_jct": cred.bili_jct,
            "buvid3": cred.buvid3,
            "dedeuserid": cred.dedeuserid,
        }, f, ensure_ascii=False)
    os.replace(tmp, CRED_FILE)


async def _cred_is_valid(cred: Credential) -> bool:
    """请求用户信息校验凭证是否仍然有效"""
    uid = str(cred.dedeuserid or "").strip()
    if not uid.isdigit():
        return False
    try:
        await user.User(uid=int(uid), credential=cred).get_user_info()
        return True
    except Exception as e:
        logger.info("凭证有效性校验失败: %s", e)
        return False


def load_credential() -> Credential | None:
    """从文件加载凭证"""
    data = _load_cred_data()
    if not data:
        return None
    return Credential(
        sessdata=data.get("sessdata") or "",
        bili_jct=data.get("bili_jct") or "",
        buvid3=data.get("buvid3") or "",
        dedeuserid=str(data.get("dedeuserid") or ""),
    )


def _clean_title(t: str) -> str:
    """去掉搜索结果标题中的关键词高亮标签"""
    return (t or "").replace('<em class="keyword">', "").replace("</em>", "")


async def _add_images_to_dynamic(dyn, images: list[str]) -> str | None:
    """向动态添加图片（本地路径或URL，最多9张）；成功返回 None，失败返回错误信息"""
    for img_path in (images or [])[:9]:
        img_path = (img_path or "").strip()
        if not img_path:
            continue
        try:
            if img_path.startswith(("http://", "https://")):
                pic = await Picture.load_url(img_path)
            else:
                if not os.path.isfile(img_path):
                    return f"图片文件不存在: {img_path}"
                pic = Picture.from_file(img_path)
            dyn.add_image(pic)
        except Exception as e:
            return f"图片处理失败: {img_path} - {e}"
    return None


# ========== 登录会话（进程级缓存） ==========

QR_FILE = Path(__file__).parent / "qrcode_login.png"

_login_session: QrCodeLogin | None = None


def _cleanup_qr_file() -> None:
    """删除临时二维码图片"""
    if QR_FILE.exists():
        QR_FILE.unlink()


def get_cred() -> Credential:
    """获取凭证，未登录或凭证不完整时给出明确指引（唯一以异常上报的错误）"""
    cred = load_credential()
    if not cred:
        raise Exception("未登录B站！请先调用 bili_login 工具获取登录二维码，让用户扫码登录。")
    if not (cred.sessdata and cred.bili_jct and cred.dedeuserid):
        raise Exception("本地凭证不完整（缺少 sessdata/bili_jct/dedeuserid），请删除 bili_credential.json 后重新调用 bili_login 登录。")
    return cred


# ========== Tool: 扫码登录（生成二维码） ==========

@_gated_tool()
async def bili_login(force: bool = False) -> str:
    """
    生成B站登录二维码，返回二维码图片（base64）供用户扫码。
    用户扫码后，调用 bili_login_check 检查登录状态。

    Args:
        force: 为 True 时忽略本地已有凭证，强制重新扫码登录（凭证过期或换号时使用）

    Returns:
        包含二维码base64图片数据的JSON，前端可直接渲染为图片展示给用户
    """
    global _login_session

    # 已有有效凭证时无需重复登录；凭证失效则自动重新扫码
    if not force:
        cred = load_credential()
        if cred and await _cred_is_valid(cred):
            return json.dumps({
                "status": "already_logged_in",
                "message": "已登录B站，无需重复登录；如需换号请传 force=true",
            }, ensure_ascii=False)

    # 生成新的登录会话
    try:
        _login_session = QrCodeLogin()
        await _login_session.generate_qrcode()
    except Exception as e:
        _login_session = None
        return _err(f"生成登录二维码失败: {e}")

    # 获取二维码图片的 base64（无损PNG）
    pic = _login_session.get_qrcode_picture()
    img_base64 = base64.b64encode(pic.content).decode("utf-8")

    # 保存二维码图片到项目根目录
    with open(QR_FILE, "wb") as f:
        f.write(pic.content)

    # 获取终端文本版二维码（纯文本客户端备用）
    terminal_qr = _login_session.get_qrcode_terminal()

    # 获取原始扫码URL（用户也可以手动在B站App打开）
    qr_url = getattr(_login_session, "_QrCodeLogin__qr_link", "")

    return json.dumps({
        "status": "qrcode_ready",
        "message": "请用B站App扫描二维码登录（180秒内有效）",
        "qrcode_image": f"data:image/png;base64,{img_base64}",
        "qrcode_file": str(QR_FILE),
        "qrcode_terminal": terminal_qr,
        "qrcode_url": qr_url,
        "next_step": "用户扫码后，请调用 bili_login_check 检查登录状态",
    }, ensure_ascii=False)


# ========== Tool: 检查登录状态 ==========

@_gated_tool()
async def bili_login_check() -> str:
    """
    检查B站扫码登录状态。在用户扫码后调用此工具。
    如果返回 "scanning" 或 "confirming"，请等待几秒后再次调用。
    如果返回 "done"，登录成功，可以使用其他工具了。
    如果返回 "timeout"，需要重新调用 bili_login 生成新二维码。

    Returns:
        当前登录状态
    """
    global _login_session

    if not _login_session:
        # 没有登录会话，检查是否已登录
        cred = load_credential()
        if cred and await _cred_is_valid(cred):
            return json.dumps({
                "status": "already_logged_in",
                "message": "已登录B站",
            }, ensure_ascii=False)
        return json.dumps({
            "status": "no_session",
            "message": "没有进行中的登录，请先调用 bili_login 生成二维码",
        }, ensure_ascii=False)

    try:
        state = await _login_session.check_state()
    except Exception as e:
        return _err(f"检查登录状态失败: {e}")

    if state == QrCodeLoginEvents.SCAN:
        return json.dumps({
            "status": "scanning",
            "message": "已扫码，等待用户在手机上确认...",
            "next_step": "请等待3秒后再次调用 bili_login_check",
        }, ensure_ascii=False)

    elif state == QrCodeLoginEvents.CONF:
        return json.dumps({
            "status": "confirming",
            "message": "用户已确认，正在处理...",
            "next_step": "请等待2秒后再次调用 bili_login_check",
        }, ensure_ascii=False)

    elif state == QrCodeLoginEvents.TIMEOUT:
        _login_session = None
        _cleanup_qr_file()
        return json.dumps({
            "status": "timeout",
            "message": "二维码已过期，请重新调用 bili_login 生成新二维码",
        }, ensure_ascii=False)

    elif state == QrCodeLoginEvents.DONE:
        # 登录成功，保存凭证
        try:
            _save_credential(_login_session.get_credential())
        except Exception as e:
            return _err(f"保存登录凭证失败: {e}")
        _login_session = None
        _cleanup_qr_file()
        return json.dumps({
            "status": "done",
            "message": "登录成功！凭证已保存，现在可以使用所有B站功能了",
        }, ensure_ascii=False)

    return json.dumps({
        "status": "unknown",
        "message": f"未知状态: {state}",
    }, ensure_ascii=False)


# ========== Tool: 登录状态查询 ==========

@_gated_tool()
async def bili_check_credential() -> str:
    """
    检查当前B站登录凭证是否有效

    Returns:
        登录状态信息
    """
    cred = load_credential()
    if not cred:
        return json.dumps({
            "logged_in": False,
            "message": "未登录，请调用 bili_login 进行扫码登录",
        }, ensure_ascii=False)

    # 尝试用凭证请求一下，验证是否过期
    if not str(cred.dedeuserid or "").strip().isdigit():
        return json.dumps({
            "logged_in": False,
            "message": "凭证缺少 dedeuserid（不完整），请重新调用 bili_login 登录",
        }, ensure_ascii=False)
    try:
        my_info = await user.User(
            uid=int(cred.dedeuserid), credential=cred
        ).get_user_info()
        return json.dumps({
            "logged_in": True,
            "uid": cred.dedeuserid,
            "username": my_info.get("name", ""),
            "message": "凭证有效",
        }, ensure_ascii=False)
    except Exception as e:
        return json.dumps({
            "logged_in": False,
            "message": f"凭证可能已过期: {str(e)}，请重新调用 bili_login 登录",
        }, ensure_ascii=False)


# ========== Tool 1: 搜索视频 ==========

@_gated_tool()
async def bili_search(keyword: str, num: int = 10, order: str = "totalrank") -> str:
    """
    搜索B站视频

    Args:
        keyword: 搜索关键词，如"AI Agent"、"大模型教程"
        num: 返回视频数量，默认10，最大50
        order: 排序方式 totalrank=综合 click=播放量 pubdate=最新 dm=弹幕
    
    Returns:
        JSON格式的视频列表，包含标题、BV号、播放量、评论数、UP主等
    """
    order_map = {
        "totalrank": search.OrderVideo.TOTALRANK,
        "click": search.OrderVideo.CLICK,
        "pubdate": search.OrderVideo.PUBDATE,
        "dm": search.OrderVideo.DM,
    }
    order_enum = order_map.get(order, search.OrderVideo.TOTALRANK)

    num = max(1, min(num, 50))
    try:
        videos = []
        page = 1
        # 分页抓取直到凑满num条（单页结果不足时自动停止）
        while len(videos) < num and page <= 5:
            result = await search.search_by_type(
                keyword=keyword,
                search_type=search.SearchObjectType.VIDEO,
                page=page,
                order_type=order_enum,
            )
            items = result.get("result", []) or []
            if not items:
                break
            for item in items:
                videos.append({
                    "bvid": item.get("bvid", ""),
                    "aid": item.get("aid", 0),
                    "title": _clean_title(item.get("title", "")),
                    "author": item.get("author", ""),
                    "play": item.get("play", 0),
                    "review": item.get("review", 0),
                    "danmaku": item.get("video_review", 0),
                    "duration": item.get("duration", ""),
                    "description": item.get("description", "")[:200],
                })
                if len(videos) >= num:
                    break
            page += 1
            await asyncio.sleep(0.3)
        # 值班轮自动判重（Task 2.3）：剔除账本已看过的与不看清单命中的
        videos, seen_n, avoid_n = await _filter_duty_videos(videos, "search")
        return _ok({"keyword": keyword, "count": len(videos), "videos": videos,
                    "filteredSeenCount": seen_n, "filteredAvoidCount": avoid_n})
    except Exception as e:
        return _err(f"搜索失败: {e}", keyword=keyword)


# ========== Tool 2: 获取评论 ==========

async def _fetch_comments(aid: int, cred: Credential, num: int) -> dict:
    """按点赞序抓取视频评论，返回 {"comments": [...], "error": str|None}（内部helper，供 bili_comments / bili_crawl 复用）"""
    comments = []
    page = 1
    last_error = None
    while len(comments) < num:
        try:
            resp = await comment.get_comments(
                oid=aid,
                type_=comment.CommentResourceType.VIDEO,
                page_index=page,
                order=comment.OrderType.LIKE,
                credential=cred,
            )
            replies = resp.get("replies") or []
            if not replies:
                break

            for r in replies:
                member = r.get("member", {})
                content = r.get("content", {})
                c = {
                    "rpid": r.get("rpid", 0),
                    "user": member.get("uname", ""),
                    "content": content.get("message", ""),
                    "like": r.get("like", 0),
                    "reply_count": r.get("rcount", 0),
                    "time": r.get("ctime", 0),
                }
                # 子评论
                sub_replies = []
                for sub in (r.get("replies") or [])[:2]:
                    sub_replies.append({
                        "rpid": sub.get("rpid", 0),
                        "user": sub.get("member", {}).get("uname", ""),
                        "content": sub.get("content", {}).get("message", ""),
                        "like": sub.get("like", 0),
                    })
                if sub_replies:
                    c["top_replies"] = sub_replies
                comments.append(c)

            page += 1
            await asyncio.sleep(0.5)
        except Exception as e:
            last_error = f"评论抓取在第{page}页中断: {e}"
            logger.warning("评论抓取中断(oid=%s, page=%s): %s", aid, page, e)
            break
    return {"comments": comments, "error": last_error}


@_gated_tool()
async def bili_comments(bvid: str, num: int = 30) -> str:
    """
    获取B站视频的热门评论

    Args:
        bvid: 视频BV号，如"BV1uNk1YxEJQ"
        num: 获取评论数量，默认30
    
    Returns:
        JSON格式的评论列表，包含用户名、评论内容、点赞数、回复数
    """
    num = max(1, min(num, 100))
    cred = get_cred()
    v = video.Video(bvid=bvid, credential=cred)
    try:
        info = await v.get_info()
    except Exception as e:
        return _err(f"获取视频信息失败: {e}", bvid=bvid)
    aid = info["aid"]

    data = await _fetch_comments(aid, cred, num)
    payload = {"bvid": bvid, "count": len(data["comments"][:num]), "comments": data["comments"][:num]}
    if data.get("error"):
        payload["partial"] = True
        payload["error"] = data["error"]
    # 值班轮旁路（PLAN-2026-12-09 Task 2.5）：读过评论 = 看过这个视频；顺手缓存前 3 条热评供接话扫描兜底
    if _is_auto_ledger():
        _cache_video_meta({**info, "bvid": bvid})
        top3 = [{"rpid": c.get("rpid"), "user": c.get("user"), "like": c.get("like")}
                for c in payload["comments"][:3]]
        if top3:
            _session_scanned_comments[bvid] = top3
        try:
            await _auto_record_view(bvid)
        except Exception as e:  # 记账失败不影响返回
            logger.warning("bili_comments 旁路记账失败：%s", e)
    return json.dumps(payload, ensure_ascii=False)


# ========== Tool 3: 获取字幕 ==========

# 进程级共享 HTTP 会话（PLAN-2026-10-30 Task 2.1）：避免每次字幕下载都新建/销毁
# ClientSession 造成重复 TLS 握手；连接池随进程复用。
_http_session: aiohttp.ClientSession | None = None


async def get_http_session() -> aiohttp.ClientSession:
    """全局共享 aiohttp.ClientSession（单例；关闭后自动重建）。"""
    global _http_session
    if _http_session is None or _http_session.closed:
        _http_session = aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=20))
    return _http_session


async def _fetch_subtitle(bvid: str, cred: Credential) -> dict:
    """获取字幕数据（内部helper，供 bili_subtitle / bili_crawl 复用）"""
    v = video.Video(bvid=bvid, credential=cred)
    info = await v.get_info()
    cid = info.get("cid", 0)
    if not cid and info.get("pages"):
        cid = info["pages"][0].get("cid", 0)

    if not cid:
        raise ValueError("无法获取cid，该视频可能不支持字幕提取")

    subtitle_list = await v.get_subtitle(cid=cid)
    subtitles = subtitle_list.get("subtitles", [])

    if not subtitles:
        return {"title": info.get("title", ""), "language": "", "segments": 0, "text": ""}

    # 优先AI中文字幕
    target = next(
        (s for s in subtitles if s.get("lan") in ("ai-zh", "zh-CN", "zh")),
        subtitles[0],
    )

    # 下载字幕（带超时、状态码检查与空URL防护）
    sub_url = (target.get("subtitle_url") or "").strip()
    if sub_url.startswith("//"):
        sub_url = "https:" + sub_url
    if not sub_url:
        raise ValueError("字幕下载地址为空，无法获取字幕")

    # 复用全局会话（Task 2.1）：不再每次 new ClientSession
    session = await get_http_session()
    async with session.get(sub_url) as resp:
        if resp.status != 200:
            raise RuntimeError(f"字幕下载失败，HTTP状态码 {resp.status}")
        sub_data = await resp.json(content_type=None)

    texts = [item.get("content", "") for item in sub_data.get("body", [])]
    return {
        "title": info.get("title", ""),
        "language": target.get("lan_doc", ""),
        "segments": len(texts),
        "text": "\n".join(texts),
    }


@_gated_tool()
async def bili_subtitle(bvid: str) -> str:
    """
    获取B站视频的AI字幕（语音转文字）

    Args:
        bvid: 视频BV号，如"BV1uNk1YxEJQ"

    Returns:
        视频的完整字幕文本
    """
    cred = get_cred()
    try:
        data = await _fetch_subtitle(bvid, cred)
    except Exception as e:
        return _err(f"字幕获取失败: {e}", bvid=bvid)

    if data["segments"] == 0:
        # 无字幕 = 这条看不了字幕，记进已看清单（不占账本），避免每轮反复刷出同一条
        if _is_duty_auto_filter():
            _seen_bvids.ensure([{"bvid": bvid}])
            await asyncio.to_thread(_seen_bvids.flush)
        return _ok({"bvid": bvid, "message": "该视频没有字幕"})

    # 值班轮旁路（Task 2.5）：读到字幕原文 = 认真看过这条视频，自动记 view
    if _is_auto_ledger():
        meta = _video_meta_cache.setdefault(bvid, {})
        if data.get("title"):
            meta["title"] = data["title"]
        try:
            await _auto_record_view(bvid)
        except Exception as e:
            logger.warning("bili_subtitle 旁路记账失败：%s", e)

    return _ok({"bvid": bvid, **data})


# ========== Tool 4: 获取弹幕 ==========

@_gated_tool()
async def bili_danmaku(bvid: str, num: int = 100) -> str:
    """
    获取B站视频的弹幕

    Args:
        bvid: 视频BV号
        num: 获取弹幕数量，默认100
    
    Returns:
        弹幕列表，包含弹幕文本和出现时间
    """
    cred = get_cred()
    v = video.Video(bvid=bvid, credential=cred)

    try:
        info = await v.get_info()
        total_pages = len(info.get("pages") or []) or 1
        num = max(1, min(num, 1000))
        result = []
        # 遍历各分P直到取满num条（单分P失败不阻断其他分P）
        for page_index in range(min(total_pages, 10)):
            try:
                danmakus = await v.get_danmakus(page_index=page_index)
            except Exception as e:
                logger.warning("分P %s 弹幕获取失败: %s", page_index + 1, e)
                continue
            for d in danmakus:
                result.append({"text": d.text, "time": d.dm_time, "page": page_index + 1})
                if len(result) >= num:
                    break
            if len(result) >= num:
                break
            await asyncio.sleep(0.3)
        return _ok({"bvid": bvid, "count": len(result), "danmakus": result})
    except Exception as e:
        return _err(f"弹幕获取失败: {e}", bvid=bvid)


# ========== Tool 5: 视频详情 ==========

@_gated_tool()
async def bili_video_info(bvid: str) -> str:
    """
    获取B站视频的详细信息

    Args:
        bvid: 视频BV号
    
    Returns:
        视频标题、描述、UP主、播放量、评论数、收藏数等详细数据
    """
    cred = get_cred()
    v = video.Video(bvid=bvid, credential=cred)
    try:
        info = await v.get_info()
    except Exception as e:
        return _err(f"获取视频信息失败: {e}", bvid=bvid)
    stat = info.get("stat", {})
    _cache_video_meta(info, "info")  # 详情字段最全：标题/UP/播放/时长先入缓存，供旁路 view 使用

    return json.dumps({
        "bvid": info.get("bvid"),
        "aid": info.get("aid"),
        "title": info.get("title"),
        "description": info.get("desc"),
        "author": info.get("owner", {}).get("name"),
        "duration": info.get("duration"),
        "pages": len(info.get("pages", [])),
        "tags": [t.get("tag_name") for t in (info.get("Tag") or info.get("Tags") or info.get("tag") or []) if t.get("tag_name")],
        "stat": {
            "view": stat.get("view", 0),
            "danmaku": stat.get("danmaku", 0),
            "reply": stat.get("reply", 0),
            "favorite": stat.get("favorite", 0),
            "coin": stat.get("coin", 0),
            "like": stat.get("like", 0),
            "share": stat.get("share", 0),
        },
    }, ensure_ascii=False)


# ========== 质量门 lint：只读规则文件、哑执行（单一事实来源在 dsh-plugin/lib/persona/lint.js） ==========
#
# 分工（计划 §6.3 / §8.1）：
#   - 判据、词表、阈值全部由 JS 导出的 <家目录>/persona/lint-rules.json 决定；
#     本段只有"解释器"，**不复制任何规则**——改判据改 JS，重导一遍即可。
#   - 文件缺失 / 解析失败 / 判据写坏 → **放行 + 告警**（绝不因规则坏了全线停摆）。
#   - 只有 level=='block' 且文件里 mode=='block' 才不发；mode=='warn'（默认先跑三天）
#     照发，但把 lint 结果塞进返回体，让模型当轮就能看见"这条本该被拦"。

_LINT_EMOJI_RE = re.compile(r"\[[^\]]{1,12}\]|[\U0001F300-\U0001FAFF\u2600-\u27BF\uFE0F\u200D]")
_LINT_TAIL_RE = re.compile(r'[\s。！!？?～~….,，、:：;；·）」』"”’）)】]+$')
_LINT_SENTENCE_RE = re.compile(r"[。！？!?；;\n]+")
_LINT_QUOTE_PAIRS = (("「", "」"), ("『", "』"), ("“", "”"), ('"', '"'), ("‘", "’"))
_LINT_FORMS = ("comment", "reply", "dynamic")


def _persona_home() -> Path:
    """插件家目录：与 dsh-plugin/lib/persona/store.js 的 homeDir() 同源（BILI_FENSHEN_HOME 优先）。"""
    home = os.environ.get("BILI_FENSHEN_HOME") or os.path.join(
        os.environ.get("HOME") or os.environ.get("USERPROFILE") or ".", ".dsh", "bili-fenshen")
    return Path(home)


def _lint_rules_file() -> Path:
    """质量门规则文件路径；由 dsh-plugin/scripts/export-lint-rules.mjs 写出。"""
    return _persona_home() / "persona" / "lint-rules.json"


# ========== 值班轮自动化（PLAN-2026-12-09-PROMPT-OFFLOAD）==========
# 目标：报告 / 判重 / 记账从 Prompt 剥离——值班轮模型只管"看内容、做互动、说话"，
# 过滤、拦截与账本写入全部由本进程在工具层自动完成。
# ⭐ 安全红线：所有自动行为**严格门控在值班环境变量**下；未设置时人类交互式调用行为 100% 不变。

_BV_FULL_RE = re.compile(r"^BV[0-9A-Za-z]{8,12}$")


def _env_flag(name: str, default: str = "") -> str:
    """读一个环境变量并去空白（远程/测试注入时偶尔带空格）。"""
    return str(os.environ.get(name) or default).strip()


def _is_auto_ledger() -> bool:
    """是否启用旁路自动记账（值班 overlay 注入 BILI_AUTO_LEDGER=1）。"""
    return _env_flag("BILI_AUTO_LEDGER") == "1"


def _is_duty_auto_filter() -> bool:
    """是否启用读工具自动判重/不看清单过滤与写工具硬拦截（BILI_DUTY_AUTO_FILTER=1）。"""
    return _env_flag("BILI_DUTY_AUTO_FILTER") == "1"


def _is_ban_repeat() -> bool:
    """同视频只评一次等防重规则是否生效（BILI_BAN_REPEAT=0 表示用户已关掉，默认生效）。"""
    return _env_flag("BILI_BAN_REPEAT", "1") != "0"


def _load_avoid_list() -> list[str]:
    """读不看清单（BILI_AVOID_LIST = JSON 数组字符串）；解析失败按空清单处理，绝不阻断搜索。"""
    raw = _env_flag("BILI_AVOID_LIST")
    if not raw:
        return []
    try:
        arr = json.loads(raw)
    except json.JSONDecodeError as e:
        logger.warning("BILI_AVOID_LIST 解析失败（本轮不看清单视为空）：%s", e)
        return []
    if not isinstance(arr, list):
        return []
    return [str(x).strip() for x in arr if str(x).strip()]


# 进程级轮内状态：一次值班轮 = 一个 MCP 子进程生命周期，轮结束后随进程消失。
_video_meta_cache: dict[str, dict] = {}          # bvid -> {title, author, views, duration, source}
_session_seen_bvids: set[str] = set()            # 本轮已写入 view/skip 的 BV（读工具过滤用）
_session_viewed_bvids: set[str] = set()          # 本轮已写 view 事件的 BV
_session_skipped_bvids: set[str] = set()         # 本轮已写 skip 事件的 BV
_session_liked_bvids: set[str] = set()           # 本轮已点赞的 BV
_session_commented_bvids: set[str] = set()       # 本轮已发根评论的 BV
_session_scanned_comments: dict[str, list[dict]] = {}  # bvid -> 热评前 3 条 [{rpid,user,like}]
_session_proactive_posted: set[str] = set()      # 本轮已接话并记过 reply-scan(posted) 的 BV
_notified_reply_rpids: set[tuple[str, int]] = set()    # bili_received_replies 返回的待回 {(bvid, rpid)}


def _parse_duration_sec(val) -> int | None:
    """把时长折算成秒：兼容整数秒（duration）与 "MM:SS"/"HH:MM:SS" 字符串（length）。"""
    if isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        n = int(val)
        return n if n >= 0 else None
    s = str(val or "").strip()
    if not s:
        return None
    if s.isdigit():
        return int(s)
    parts = s.split(":")
    if not 1 <= len(parts) <= 3 or not all(p.strip().isdigit() for p in parts):
        return None
    sec = 0
    for p in parts:
        sec = sec * 60 + int(p)
    return sec


def _cache_video_meta(item: dict, source: str = "") -> None:
    """缓存视频元数据（标题/UP/播放量/时长），供旁路写 view 事件时补全字段。

    字段兼容热点榜（owner.name / stat.view）、搜索结果（author / play / duration）、
    UP 投稿列表（length）、视频详情（owner.name / stat.view / duration）等多种形状；
    同一视频可能先经列表（标题可能被清洗截断）再经详情（全量）出现，所以**新的非空值覆盖旧值**。
    """
    if not isinstance(item, dict):
        return
    bvid = str(item.get("bvid") or "").strip()
    if not _BV_FULL_RE.match(bvid):
        return
    owner = item.get("owner") if isinstance(item.get("owner"), dict) else {}
    stat = item.get("stat") if isinstance(item.get("stat"), dict) else {}
    title = _clean_title(str(item.get("title") or ""))
    author = str(item.get("author") or item.get("up") or owner.get("name") or owner.get("uname") or "").strip()
    views = item.get("play", item.get("view", stat.get("view", item.get("views"))))
    duration = _parse_duration_sec(item.get("duration", item.get("length")))
    cur = _video_meta_cache.setdefault(bvid, {})
    patch = {"title": title, "author": author, "views": views, "duration": duration}
    if source:  # 来源只在列表工具里传；详情/字幕/评论的二次缓存不该把 follow/search/hot 冲成空
        patch["source"] = str(source)
    for key, val in patch.items():
        if val not in (None, ""):
            cur[key] = val


def _lint_strip_emoji(s: str) -> str:
    return _LINT_EMOJI_RE.sub("", s)


def _lint_char_len(s: str) -> int:
    """字数口径与 JS 的 charLen 一致：去表情 token、去空白后按码点算。"""
    return len(re.sub(r"\s+", "", _lint_strip_emoji(s)))


def _lint_ngrams(s: str, n: int = 2) -> set:
    t = re.sub(r"\s+", "", _lint_strip_emoji(s))
    return {t[i:i + n] for i in range(max(0, len(t) - n + 1))}


def _lint_jaccard(a: str, b: str, n: int = 2) -> float:
    """与 JS text.js 的 jaccard 同口径（两边都太短则退化为"是否相同"）。"""
    x, y = _lint_ngrams(a, n), _lint_ngrams(b, n)
    if not x or not y:
        return 1.0 if a.strip() == b.strip() else 0.0
    hit = len(x & y)
    return hit / (len(x) + len(y) - hit)


def _lint_render(template, variables: dict) -> str:
    """按规则里的 reasonTemplate 渲染理由：占位符也来自 JS，Python 不自造文案。"""
    out = str(template or "")
    for key, value in variables.items():
        out = out.replace("{" + key + "}", str(value))
    return out


def _lint_eval_check(check: dict, text: str, form: str, limits: dict, rules: dict):
    """跑一条声明式判据；命中返回 {code, level, reason, advice}，否则 None。

    只认 lint.js 导出的 kind；未知 kind、缺阈值、坏正则一律跳过（规则升级时宁可漏判不误杀）。
    """
    if not isinstance(check, dict):
        return None
    kind = str(check.get("kind") or "")
    variables: dict = {}

    if kind == "endsWithAny":
        tail = _LINT_TAIL_RE.sub("", _lint_strip_emoji(text)).strip()
        hit = next((w for w in (check.get("words") or [])
                    if isinstance(w, str) and w and tail.endswith(w)), None)
        if not hit:
            return None
        variables["hit"] = hit
    elif kind == "startsWithAny":
        segments = [s.strip() for s in _LINT_SENTENCE_RE.split(_lint_strip_emoji(text).strip()) if s.strip()]
        head = segments[0] if segments else ""
        hit = next((w for w in (check.get("words") or [])
                    if isinstance(w, str) and w and head.startswith(w)), None)
        if not hit:
            return None
        variables["hit"] = hit
    elif kind == "quotedOnly":
        raw = text.strip()
        inner_len = -1
        for open_q, close_q in _LINT_QUOTE_PAIRS:
            if raw.startswith(open_q) and raw.endswith(close_q) and len(raw) > len(open_q) + len(close_q):
                inner_len = _lint_char_len(raw[len(open_q):len(raw) - len(close_q)])
                break
        min_chars = check.get("minChars")
        if inner_len < 0 or not isinstance(min_chars, (int, float)) or inner_len < min_chars:
            return None
        variables["len"] = inner_len
    elif kind == "maxJaccard":
        threshold = check.get("threshold")
        if not isinstance(threshold, (int, float)):
            return None
        ngram = check.get("ngram")
        ngram = ngram if isinstance(ngram, int) and ngram > 0 else 2
        texts = (rules.get("bank") or {}).get("active") or []
        if not isinstance(texts, list) or not texts:
            return None
        best, best_text = 0.0, ""
        for candidate in texts:
            if not isinstance(candidate, str):
                continue
            score = _lint_jaccard(text, candidate, ngram)
            if score > best:
                best, best_text = score, candidate
        if not best > threshold:
            return None
        variables["overlap"] = f"{best:.2f}"
        variables["threshold"] = f"{threshold:.2f}"
        variables["text"] = best_text[:12]
    elif kind == "maxChars":
        limit = limits.get(form)
        if not isinstance(limit, (int, float)):
            return None  # 规则里没这本场域的上限 ⇒ 这条判据不生效（不抄缺省值）
        length = _lint_char_len(text)
        if length <= limit:
            return None
        variables["len"] = length
        variables["limit"] = limit
        variables["mode"] = form
    elif kind == "maxCount":
        char = check.get("char")
        max_n = check.get("max")
        if not isinstance(char, str) or not char or not isinstance(max_n, (int, float)):
            return None
        count = text.count(char)
        if count <= max_n:
            return None
        variables.update({"count": count, "max": max_n, "char": char})
    elif kind == "maxCountEmoji":
        max_n = check.get("max")
        if not isinstance(max_n, (int, float)):
            return None
        count = len(_LINT_EMOJI_RE.findall(text))
        if count <= max_n:
            return None
        variables.update({"count": count, "max": max_n})
    elif kind == "containsAny":
        hit = next((w for w in (check.get("words") or [])
                    if isinstance(w, str) and w and w in text), None)
        if not hit:
            return None
        variables["hit"] = hit
    elif kind == "regexAny":
        pattern = check.get("pattern")
        if not isinstance(pattern, str) or not pattern:
            return None
        try:
            matched = re.search(pattern, text)
        except re.error as e:
            logger.warning("质量门正则无效，跳过该判据：%s（%s）", pattern, e)
            return None
        if not matched:
            return None
        variables["hit"] = matched.group(0)[:20]
    else:
        return None

    return {
        "code": str(check.get("code") or kind),
        "level": "block" if check.get("level") == "block" else "warn",
        "reason": _lint_render(check.get("reasonTemplate"), variables) or f"{check.get('code') or kind} 未通过",
        "advice": str(check.get("advice") or ""),
    }


def _lint_eval(text: str, mode: str, rules: dict) -> dict:
    """哑执行：按规则文件里的 checks 逐条跑；返回与 JS lintComment 同形的结果。"""
    form = mode if mode in _LINT_FORMS else "comment"
    limits = rules.get("limits") if isinstance(rules.get("limits"), dict) else {}
    hits = []
    for check in rules.get("checks") or []:
        hit = _lint_eval_check(check, text, form, limits, rules)
        if hit:
            hits.append(hit)
    codes, reasons, advices = [], [], []
    for hit in hits:
        if hit["code"] not in codes:
            codes.append(hit["code"])
        if hit["reason"] and hit["reason"] not in reasons:
            reasons.append(hit["reason"])
        if hit["advice"] and hit["advice"] not in advices:
            advices.append(hit["advice"])
    return {
        "ok": not hits,
        "level": "block" if any(h["level"] == "block" for h in hits) else "warn",
        "codes": codes,
        "reasons": reasons,
        "advice": "；".join(advices),
    }


def _lint_precheck(text: str, mode: str, venue: str = "") -> dict:
    """发布前质量门。返回 {"blocked": bool, "payload": dict|None, "warn": dict|None, "notice": str}。

    blocked=True 时 payload 就是工具对外返回的 JSON；放行时 warn 非空表示"本该被拦但当前档位只告警"。
    venue（剧场档，PLAN Task 3.1）：规则里带 venues 时，评论上限取 min(场域上限, venue 上限)——只收紧不放宽。
    任何意外（文件缺失/坏 JSON/判据异常）都走放行，绝不让质量门把发布整条链路拖死。
    """
    try:
        rules, why = _load_lint_rules()
        if rules is None:
            logger.warning("质量门规则不可用（%s）：本次放行", why)
            return {"blocked": False, "payload": None, "warn": None, "notice": f"lint 规则不可用，已放行：{why}"}
        # 剧场档收紧（只对 comment 场；规则没有 venues 或 venue 不在表里就按全局闸门走）
        vname = str(venue or "").strip()
        venues = rules.get("venues") if isinstance(rules.get("venues"), dict) else None
        vlist = venues.get("list") if isinstance(venues, dict) else None
        ventry = vlist.get(vname) if isinstance(vlist, dict) else None
        vmax = ventry.get("max") if isinstance(ventry, dict) else None
        if vname and isinstance(vmax, (int, float)) and mode == "comment":
            base_limits = rules.get("limits") if isinstance(rules.get("limits"), dict) else {}
            base_comment = base_limits.get("comment")
            if isinstance(base_comment, (int, float)):
                rules = dict(rules)
                rules["limits"] = {**base_limits, "comment": min(int(base_comment), int(vmax))}
        apply_mode = str(rules.get("mode") or "warn").strip().lower()
        if apply_mode not in ("off", "warn", "block"):
            apply_mode = "warn"  # 写坏档位按最保守的 warn 处理，不擅自拦
        if apply_mode == "off":
            return {"blocked": False, "payload": None, "warn": None, "notice": ""}
        verdict = _lint_eval(text, mode, rules)
        if verdict["ok"]:
            return {"blocked": False, "payload": None, "warn": None, "notice": ""}
        summary = "；".join(verdict["reasons"])
        if apply_mode == "block" and verdict["level"] == "block":
            logger.warning("质量门拦截（%s/%s）：%s", mode, apply_mode, ",".join(verdict["codes"]))
            return {
                "blocked": True,
                "payload": {
                    "success": False,
                    "ok": False,
                    "code": "LINT_BLOCKED",
                    "codes": verdict["codes"],
                    "reasons": verdict["reasons"],
                    "advice": verdict["advice"],
                    "error": f"发布前质量门拦截：{summary}",
                },
                "warn": None,
                "notice": "",
            }
        logger.warning("质量门告警（%s/%s）：%s", mode, apply_mode, ",".join(verdict["codes"]))
        return {
            "blocked": False,
            "payload": None,
            "warn": {
                "level": verdict["level"],
                "codes": verdict["codes"],
                "reasons": verdict["reasons"],
                "advice": verdict["advice"],
            },
            "notice": "",
        }
    except Exception as e:  # 兜底：质量门自身出 bug 也只告警放行
        logger.warning("质量门执行异常，本次放行：%s", e)
        return {"blocked": False, "payload": None, "warn": None, "notice": f"lint 执行异常，已放行：{e}"}


def _load_lint_rules():
    """读 <家目录>/persona/lint-rules.json。返回 (rules|None, 原因)；读不到/写坏都返回 None。"""
    file = _lint_rules_file()
    try:
        if not file.exists():
            return None, f"规则文件缺失：{file}"
        with open(file, encoding="utf-8") as f:
            data = json.load(f)
        if not isinstance(data, dict):
            return None, "规则文件内容不是对象"
        if not isinstance(data.get("checks"), list):
            return None, "规则文件缺 checks 数组"
        return data, ""
    except (json.JSONDecodeError, OSError, UnicodeDecodeError) as e:
        return None, f"{type(e).__name__}: {e}"


# ========== Tool 6: 回复评论 ==========

@_gated_tool()
async def bili_reply(bvid: str, text: str, rpid: int = 0, root: int = 0, venue: str = "普通区") -> str:
    """
    在B站视频下发表评论或回复某条评论

    Args:
        bvid: 视频BV号
        text: 评论/回复的文本内容
        rpid: 要回复的目标评论ID（0表示发表新评论）
        root: 楼层根评论ID（回复一级评论时不用填，回复楼中楼时填根评论ID）
        venue: 剧场档（普通区/生态区/AI话题区）：按视频领域选，决定评论字数闸门（35/40/50）

    主动接话（回复别人的一级评论、进他的楼中楼）：**只传 rpid=对方一级评论的 rpid，root 留空**
    （内部会把 root 置成 rpid）；返回里的 rpid 是你自己这条回复的楼层 id。
    例：bili_reply(bvid="BV1xx", text="……", rpid=321560862800)

    Returns:
        发表结果
    """
    # ⭐ 已回复目标硬判重（2026-10-29）：同一目标评论只回一次。账本里（跨轮）或本进程
    #    内存里（轮内）已经回过这个 rpid ⇒ 直接拒绝，不再碰 B站 API。
    #    通知列表里同一条还挂着 ≠ 新互动；对方又发新话 = 新 rpid，不会命中这里。
    if rpid:
        try:
            replied = _replied_targets()
            if (str(bvid), int(rpid)) in replied:
                return _err(
                    f"目标评论 {rpid} 已经回复过（同一评论只回一次；通知还挂着不等于新互动）。"
                    "若对方有新回复，请改传新那条的 rpid；不要重试本调用。",
                    bvid=bvid, rpid=int(rpid), alreadyReplied=True,
                )
        except Exception as _e:  # 判重自身异常不拦正常发送
            logger.warning("已回复目标判重异常，本次放行：%s", _e)
    # ⭐ 值班轮同一视频只评一次（PLAN-2026-12-09 Task 2.5）：仅根评论、仅在值班防重开关下生效。
    #    轮内（本进程内存）与跨轮（账本 comment 事件）两层判定；命中即在出网前拒绝。
    if rpid == 0 and _is_duty_auto_filter() and _is_ban_repeat():
        try:
            dup = bvid in _session_commented_bvids
            if not dup:
                dup = any(e.get("type") == "comment" and e.get("bvid") == bvid
                          for e in _ledger_cache.get_events())
            if dup:
                return _err(f"视频 {bvid} 此前已发过根评论（同视频只评一次），跳过本调用。",
                            bvid=bvid, alreadyCommented=True)
        except Exception as _e:  # 判重自身异常不拦正常发送
            logger.warning("同视频评论判重异常，本次放行：%s", _e)
    # 发布前质量门：规则来自 <家目录>/persona/lint-rules.json（JS 导出）；缺失/损坏则放行 + 告警
    gate = _lint_precheck(text, "reply" if rpid else "comment", venue=venue)
    if gate["blocked"]:
        return json.dumps(gate["payload"], ensure_ascii=False)
    lint_warn = gate.get("warn")

    try:
        cred = get_cred()
        v = video.Video(bvid=bvid, credential=cred)
        info = await v.get_info()
        aid = info["aid"]

        if rpid == 0:
            # 发表新评论
            result = await comment.send_comment(
                text=text,
                oid=aid,
                type_=comment.CommentResourceType.VIDEO,
                credential=cred,
            )
        else:
            # 回复评论
            # root=0 表示回复一级评论，root=rpid
            # root!=0 表示回复楼中楼，root=根评论，parent=目标评论
            actual_root = root if root != 0 else rpid
            result = await comment.send_comment(
                text=text,
                oid=aid,
                type_=comment.CommentResourceType.VIDEO,
                root=actual_root,
                parent=rpid,
                credential=cred,
            )

        rpid_out = None
        if isinstance(result, dict):
            rpid_out = result.get("rpid") or (result.get("data") or {}).get("rpid")
        # ⭐ 回复成功（rpid!=0 即回复别人的评论）⇒ 目标记进进程内存，防本轮内重复
        if rpid:
            try:
                _remember_replied_target(bvid, int(rpid))
            except Exception:
                pass
        # ⭐ 发后复核自记账（PLAN Task 3.2 方案 B）：尽力拿到 rpid 就写 verify-pending.jsonl
        #    （7 天 TTL；bili_verify_recent_comments 拿它出网核对可见性）。写失败不影响发送结果。
        if rpid_out:
            try:
                vp: dict = {
                    "t": _now_iso(), "round": _current_round_id() or None,
                    "bvid": bvid, "aid": aid, "rpid": int(rpid_out),
                    "textHead": str(text or "")[:24],
                }
                if rpid:  # 楼中楼：记下对方楼层（root），核对时走 reply/reply
                    vp["root"] = int(root if root != 0 else rpid)
                _verify_pending_append(vp)
            except Exception as _vp_e:
                logger.warning("verify-pending 写入失败（不影响发送）：%s", _vp_e)
        # ⭐ 值班轮旁路记账（Task 2.5）：先兜底 view，再按根评论 / 接话 / 跟进分类落账。
        #    任何记账异常都只告警，不影响"评论已发出"这个事实的返回。
        if _is_auto_ledger():
            try:
                _cache_video_meta({"bvid": bvid, **(info or {})})
                await _auto_record_view(bvid)
                out_rpid = int(rpid_out) if rpid_out is not None else None
                if rpid == 0:
                    ev = {"type": "comment", "bvid": bvid, "text": text, "venue": venue}
                    if out_rpid is not None:
                        ev["rpid"] = out_rpid
                    await _auto_append_ledger([ev])
                    _session_commented_bvids.add(bvid)
                    _session_seen_bvids.add(bvid)
                else:
                    parent = int(rpid)
                    is_followup = (str(bvid), parent) in _notified_reply_rpids
                    if not is_followup:
                        # 兜底：通知集合为空（模型没调 bili_received_replies）时看账本里有没有这个目标
                        is_followup = any(
                            e.get("type") == "reply-in" and e.get("bvid") == bvid
                            and str(e.get("rpid")) == str(parent)
                            for e in _ledger_cache.get_events())
                    ev = {"type": "reply-out", "bvid": bvid, "parent": parent,
                          "text": text, "venue": venue}
                    if out_rpid is not None:
                        ev["rpid"] = out_rpid
                    events = []
                    if not is_followup:
                        ev["kind"] = "proactive"
                        if bvid not in _session_proactive_posted:
                            scan = {"type": "reply-scan", "bvid": bvid,
                                    "candidates": _session_scanned_comments.get(bvid, [])[:3],
                                    "decision": "posted", "targetRpid": parent}
                            if out_rpid is not None:
                                scan["postedRpid"] = out_rpid
                            events.append(scan)
                            _session_proactive_posted.add(bvid)
                    events.append(ev)
                    await _auto_append_ledger(events)
                    _session_seen_bvids.add(bvid)
            except Exception as _al_e:
                logger.warning("bili_reply 旁路记账失败（不影响发送）：%s", _al_e)
        payload = {
            "success": True,
            "message": "评论发送成功",
            "bvid": bvid,
            "rpid": rpid_out,
        }
        if lint_warn:
            payload["lint"] = lint_warn  # warn 档：照发，但把"本该被拦"的判据回给模型
        return json.dumps(payload, ensure_ascii=False)
    except Exception as e:
        return _err(f"评论发送失败: {e}", bvid=bvid)


# ───────── 发后复核（PLAN-2026-10-30 Task 3.2 方案 B；实验依据 docs/analysis/2026-10-30-post-reply-verification-probe.md）─────────
# 数据层自记账：bili_reply 发出时写 verify-pending.jsonl（7 天 TTL）；
# 登录态出网核对（根评论走 reply/main cursor 翻页、楼中楼走 reply/reply）。
# 实测结论：游客态探测 100% 误报（未登录只回 ~3 条），已否决；复核必须登录态 + 审核宽限窗。
#
# 2026-12-03 方案 D（旁路复核）：核对不再依赖值班 Agent 自觉调工具 —— bili_received_replies（章程第 0 步，
# 每轮必调）入口顺带核对待核条目，核对结果由本进程直接写进账本（type='verify'），宿主 / 控制台只读账本。
# 零工具位、零模型回合；出网只在真有「过宽限窗」的待核条目时发生，每次最多 _VERIFY_SIDE_LIMIT 条。

_VERIFY_PENDING_TTL_DAYS = 7
_VERIFY_GRACE_MIN_DEFAULT = 10          # 审核宽限窗：发出后 N 分钟内查不到 ≠ 被压审
_VERIFY_CURSOR_PAGES_MAX = 4            # reply/main cursor 翻页上限（自己的新评论按时间序必在前面）
_VERIFY_SIDE_LIMIT = 5                  # 旁路复核单次最多核对条数
_VERIFY_SIDE_GAP_SEC = 600              # 旁路复核最小间隔：同一轮里多次调用也只核一次
_LEDGER_FILE_NAME = "ledger.jsonl"
_verify_side_last_ts = 0.0


def _verify_entry_ts(entry: dict):
    """待核记录的时间戳（秒）；解析不了返回 None。"""
    try:
        return datetime.fromisoformat(str(entry.get("t") or "").replace("Z", "+00:00")).timestamp()
    except Exception:
        return None


def _sync_verify_prune(remove_keys: set) -> list:
    """从 verify-pending.jsonl 里移除已核完的条目（键 = (bvid, rpid)），返回剩余条目。同步函数，调用方放 to_thread。"""
    path = _verify_pending_file()
    keep: list = []
    for entry in _verify_pending_read():
        key = (str(entry.get("bvid") or ""), str(entry.get("rpid") or ""))
        if key in remove_keys:
            continue
        keep.append(json.dumps(entry, ensure_ascii=False, separators=(",", ":")))
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(keep) + ("\n" if keep else ""))
    return keep


def _verify_pending_file() -> Path:
    return _persona_home() / "verify-pending.jsonl"


def _verify_pending_append(entry: dict) -> None:
    """追加一条待核记录（带 7 天 TTL 清理；同步函数，调用方放 to_thread）。"""
    path = _verify_pending_file()
    cutoff = (datetime.now(timezone.utc) - timedelta(days=_VERIFY_PENDING_TTL_DAYS)).timestamp()
    keep: list = []
    if path.exists():
        for ln in path.read_text(encoding="utf-8").split("\n"):
            ln = ln.strip()
            if not ln:
                continue
            try:
                old = json.loads(ln)
            except Exception:
                continue  # 坏行直接淘汰（复核记录丢了也只是少核一条，不值得留脏数据）
            try:
                ts = datetime.fromisoformat(str(old.get("t") or "").replace("Z", "+00:00")).timestamp()
            except Exception:
                continue
            if ts >= cutoff:
                keep.append(json.dumps(old, ensure_ascii=False, separators=(",", ":")))
    keep.append(json.dumps(entry, ensure_ascii=False, separators=(",", ":")))
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(keep) + "\n")


def _verify_pending_read() -> list:
    """读全量待核记录（7 天 TTL 内；同步函数，调用方放 to_thread）。"""
    path = _verify_pending_file()
    if not path.exists():
        return []
    cutoff = (datetime.now(timezone.utc) - timedelta(days=_VERIFY_PENDING_TTL_DAYS)).timestamp()
    out: list = []
    for ln in path.read_text(encoding="utf-8").split("\n"):
        ln = ln.strip()
        if not ln:
            continue
        try:
            obj = json.loads(ln)
        except Exception:
            continue
        try:
            ts = datetime.fromisoformat(str(obj.get("t") or "").replace("Z", "+00:00")).timestamp()
        except Exception:
            continue
        if ts >= cutoff:
            out.append(obj)
    out.sort(key=lambda e: str(e.get("t") or ""))
    return out


async def _probe_reply_visible(sess: aiohttp.ClientSession, cred_headers: dict, entry: dict) -> dict:
    """出网核对一条记录。返回 {"verdict": found/missing/probe-error, "detail": str}。不抛。"""
    aid = entry.get("aid")
    rpid = entry.get("rpid")
    root = entry.get("root")
    if not aid or not rpid:
        return {"verdict": "probe-error", "detail": "记录缺 aid/rpid（旧格式）"}
    try:
        if root:
            # 楼中楼：reply/reply 一次请求（实验 E3：稳定返回子回复列表）
            url = f"https://api.bilibili.com/x/v2/reply/reply?oid={aid}&type=1&root={int(root)}&ps=49"
            async with sess.get(url, headers=cred_headers, timeout=aiohttp.ClientTimeout(total=15)) as resp:
                data = (await resp.json(content_type=None)) or {}
            if data.get("code") != 0:
                return {"verdict": "probe-error", "detail": f"reply/reply code={data.get('code')} {str(data.get('message'))[:60]}"}
            reps = ((data.get("data") or {}).get("replies")) or []
            hit = any(str(r.get("rpid")) == str(rpid) for r in reps)
            return {"verdict": "found" if hit else "missing", "detail": f"楼中楼页内 {len(reps)} 条"}
        # 根评论：reply/main mode=2（时间序）+ cursor 翻页（实验 E1：pn 无效；新评论按时间序在前面）
        next_offset = None
        for _page in range(_VERIFY_CURSOR_PAGES_MAX):
            url = f"https://api.bilibili.com/x/v2/reply/main?oid={int(aid)}&type=1&mode=2&ps=49"
            if next_offset is not None:
                url += f"&next={next_offset}"
            async with sess.get(url, headers=cred_headers, timeout=aiohttp.ClientTimeout(total=15)) as resp:
                data = (await resp.json(content_type=None)) or {}
            if data.get("code") != 0:
                return {"verdict": "probe-error", "detail": f"reply/main code={data.get('code')} {str(data.get('message'))[:60]}"}
            d = data.get("data") or {}
            reps = d.get("replies") or []
            if any(str(r.get("rpid")) == str(rpid) for r in reps):
                return {"verdict": "found", "detail": f"主列表第 {_page + 1} 页命中"}
            cursor = d.get("cursor") or {}
            if cursor.get("is_end") or cursor.get("next") is None:
                break
            next_offset = cursor.get("next")
        return {"verdict": "missing", "detail": f"cursor 翻 {_VERIFY_CURSOR_PAGES_MAX} 页未命中（共约 55 条内）"}
    except Exception as e:
        return {"verdict": "probe-error", "detail": f"{type(e).__name__}: {e}"}


def _verify_cred_headers() -> dict:
    cred = get_cred()
    sessdata = str(getattr(cred, "sessdata", "") or "")
    buvid3 = str(getattr(cred, "buvid3", "") or "")
    dede = str(getattr(cred, "dedeuserid", "") or "")
    return {
        "User-Agent": "Mozilla/5.0 (Windows NT, 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
        "Referer": "https://www.bilibili.com/",
        "Cookie": f"SESSDATA={sessdata}; buvid3={buvid3}; DedeUserID={dede}",
    }


async def _verify_run(grace_min: int, limit: int) -> dict:
    """
    核对的核心（手动工具与旁路复核共用）。

    做四件事：读待核 → 逐条出网核对（宽限窗内的只标 in-review，不出网）→ 把核过的结果写成账本
    `verify` 事件 → 把已出结论（found / missing）的条目从待核清单移除（probe-error 的留着下轮再核）。
    返回 {"results": [...逐条...], "summary": {...}}；不抛。
    """
    try:
        pending = await asyncio.to_thread(_verify_pending_read)
    except Exception as e:
        return {"results": [], "summary": {"total": 0, "error": f"verify-pending 读取失败: {e}"}}
    if not pending:
        return {"results": [], "summary": {"total": 0, "note": "没有待核记录（bili_reply 发出时会自动记）"}}
    headers = _verify_cred_headers()
    grace = max(0, int(grace_min if grace_min is not None else _VERIFY_GRACE_MIN_DEFAULT))
    cap = max(1, min(int(limit or 20), 50))
    now_ts = datetime.now(timezone.utc).timestamp()
    batch = pending[:cap]
    results: list = []
    async with aiohttp.ClientSession() as sess:
        for entry in batch:
            ts = _verify_entry_ts(entry)
            age_min = max(0.0, (now_ts - ts) / 60.0) if ts is not None else None
            item = {
                "t": entry.get("t"), "round": entry.get("round"), "bvid": entry.get("bvid"),
                "rpid": entry.get("rpid"), "root": entry.get("root") or None,
                "textHead": entry.get("textHead") or "",
            }
            if age_min is not None and age_min < grace:
                item.update({"verdict": "in-review", "ageMin": round(age_min, 1),
                             "note": f"发出 {round(age_min, 1)} 分钟（<{grace}min 宽限窗），审核中不算压审；下轮再核"})
            else:
                probe = await _probe_reply_visible(sess, headers, entry)
                item.update({"verdict": probe["verdict"], "detail": probe["detail"],
                             **({"ageMin": round(age_min, 1)} if age_min is not None else {})})
            results.append(item)
    probed = [r for r in results if r["verdict"] != "in-review"]
    ledger_events = []
    for r in probed:
        ledger_events.append({
            "type": "verify", "t": _now_iso(), "round": _current_round_id() or r.get("round") or "",
            "bvid": r.get("bvid"), "rpid": r.get("rpid"),
            "verdict": r["verdict"],
            "visible": True if r["verdict"] == "found" else False if r["verdict"] == "missing" else None,
            "detail": r.get("detail") or "", "targetRound": r.get("round") or "",
        })
    ledger_error = ""
    if ledger_events:
        try:
            await asyncio.to_thread(_sync_append_ledger, _persona_home() / _LEDGER_FILE_NAME,
                                    [json.dumps(ev, ensure_ascii=False, separators=(",", ":")) for ev in ledger_events])
        except Exception as e:
            ledger_error = str(e)
    done_keys = {(str(r.get("bvid") or ""), str(r.get("rpid") or "")) for r in probed if r["verdict"] != "probe-error"}
    if done_keys:
        try:
            await asyncio.to_thread(_sync_verify_prune, done_keys)
        except Exception as e:
            logger.warning("verify-pending 清理失败（下次会重核，不影响结论）：%s", e)
    summary = {"total": len(pending), "checked": len(results),
               "found": sum(1 for r in results if r["verdict"] == "found"),
               "inReview": sum(1 for r in results if r["verdict"] == "in-review"),
               "missing": sum(1 for r in results if r["verdict"] == "missing"),
               "probeError": sum(1 for r in results if r["verdict"] == "probe-error")}
    if summary["missing"]:
        summary["note"] = "missing = 宽限窗后仍查不到，疑似被压审/删除；不要重发同文，先看 missing 条目的视频再定"
    if ledger_error:
        summary["ledgerError"] = f"verify 事件写账本失败: {ledger_error}"
    return {"results": results, "summary": summary}


async def _verify_sidepass() -> dict | None:
    """
    旁路复核入口（方案 D）：只在真有「过了宽限窗」的待核条目时出网，每次 ≤ _VERIFY_SIDE_LIMIT 条。
    返回 None = 这次没核（没待核 / 间隔太近 / 出错），调用方什么都不用做。
    """
    global _verify_side_last_ts
    now_ts = datetime.now(timezone.utc).timestamp()
    if now_ts - _verify_side_last_ts < _VERIFY_SIDE_GAP_SEC:
        return None
    try:
        pending = await asyncio.to_thread(_verify_pending_read)
        grace = _VERIFY_GRACE_MIN_DEFAULT
        due = [e for e in pending
              if (lambda ts: ts is not None and (now_ts - ts) / 60.0 >= grace)(_verify_entry_ts(e))]
        if not due:
            _verify_side_last_ts = now_ts
            return None
        _verify_side_last_ts = now_ts
        out = await _verify_run(grace, _VERIFY_SIDE_LIMIT)
        s = out.get("summary") or {}
        logger.info("发后复核（旁路）：核 %s 条 · 可见 %s · 不可见 %s · 探测失败 %s",
                    len([r for r in out.get("results") or [] if r.get("verdict") != "in-review"]),
                    s.get("found"), s.get("missing"), s.get("probeError"))
        return out
    except Exception as e:
        logger.warning("发后复核（旁路）失败，本轮跳过：%s", e)
        return None


@_gated_tool()
async def bili_verify_recent_comments(grace_min: int = _VERIFY_GRACE_MIN_DEFAULT, limit: int = 20) -> str:
    """
    发后复核（手动触发）：对 verify-pending 里的最近发出记录做登录态出网核对

    对抗压审/风控静默失败：bili_reply 返回成功 ≠ 评论真的可见。本工具逐条核对
    B 站评论区里能否看到那条评论。**审核宽限窗**：发出后 grace_min 分钟内查不到
    只报 in-review（审核中），不判 missing，杜绝把审核中误判成压审。

    说明：值班轮**不需要**调这个工具 —— 每轮第 0 步 bili_received_replies 会自动做同样的核对，
    结果直接写进账本（type='verify'），控制台概览据此报警。本工具留给账号主人手动排查。

    Args:
        grace_min: 审核宽限窗（分钟），缺省 10；宽限期内只报 in-review
        limit: 最多核对条数（默认 20，从最旧开始，避免一次出网太多）

    Returns:
        results（逐条 verdict：found / in-review / missing / probe-error）与 summary
    """
    out = await _verify_run(grace_min, limit)
    if out["summary"].get("error"):
        return _err(out["summary"]["error"])
    return _ok({"success": True, **out})

# ========== Tool 7: 批量采集 ==========

@_gated_tool()
async def bili_crawl(keyword: str, max_videos: int = 5, comments_per_video: int = 20, get_subtitles: bool = True) -> str:
    """
    批量采集：搜索B站视频并抓取每个视频的评论和字幕

    Args:
        keyword: 搜索关键词
        max_videos: 最多采集视频数，默认5
        comments_per_video: 每个视频采集评论数，默认20
        get_subtitles: 是否获取字幕，默认True
    
    Returns:
        包含视频信息、评论和字幕的完整采集数据
    """
    cred = get_cred()

    # 搜索
    try:
        search_result = await search.search_by_type(
            keyword=keyword,
            search_type=search.SearchObjectType.VIDEO,
            page=1,
            order_type=search.OrderVideo.TOTALRANK,
        )
    except Exception as e:
        return _err(f"搜索失败: {e}", keyword=keyword)

    results = []
    for item in search_result.get("result", [])[:max_videos]:
        bvid = item.get("bvid", "")
        if not bvid:
            continue

        video_data = {
            "bvid": bvid,
            "title": _clean_title(item.get("title", "")),
            "author": item.get("author", ""),
            "play": item.get("play", 0),
            "review": item.get("review", 0),
        }

        # 评论（复用搜索结果的aid，省一次视频详情请求）
        aid = item.get("aid", 0)
        if not aid:
            try:
                aid = (await video.Video(bvid=bvid, credential=cred).get_info())["aid"]
            except Exception:
                aid = 0
        comments_data = await _fetch_comments(aid, cred, comments_per_video) if aid else {"comments": [], "error": "无法获取aid"}

        # 字幕（失败不阻断，记录日志）
        subtitle_text = ""
        if get_subtitles:
            try:
                subtitle_text = (await _fetch_subtitle(bvid, cred))["text"]
            except Exception as e:
                logger.warning("字幕获取失败(bvid=%s): %s", bvid, e)

        results.append({
            "video": video_data,
            "comments": comments_data.get("comments", []),
            "comments_error": comments_data.get("error"),
            "subtitle_text": subtitle_text,
        })

        await asyncio.sleep(1)

    return json.dumps({
        "keyword": keyword,
        "video_count": len(results),
        "total_comments": sum(len(r["comments"]) for r in results),
        "results": results,
    }, ensure_ascii=False)


# ========== 辅助：封面处理 ==========

async def _grab_frame(video_path: str, second: int, out_path: str) -> bool:
    """用 ffmpeg 截取指定秒数的一帧；成功返回 True"""
    try:
        await asyncio.to_thread(
            subprocess.run,
            ["ffmpeg", "-y", "-ss", str(second), "-i", video_path,
             "-vframes", "1", "-q:v", "2", out_path],
            capture_output=True, timeout=30,
        )
    except FileNotFoundError:
        raise RuntimeError("未找到 ffmpeg，请先安装并加入 PATH")
    except subprocess.TimeoutExpired:
        logger.warning("ffmpeg 截帧超时（第%s秒）: %s", second, video_path)
        return False
    except OSError as e:
        logger.warning("ffmpeg 执行失败（第%s秒）: %s", second, e)
        return False
    return os.path.isfile(out_path) and os.path.getsize(out_path) > 0


async def _extract_cover_from_video(video_path: str) -> Picture:
    """截取视频第3秒的一帧作为封面，失败则回退到第0秒"""
    # PID + 8 位 hex UUID：多协程/多进程同 PID 场景下避免临时封面互相覆盖读写冲突
    tmp_cover = os.path.join(
        tempfile.gettempdir(),
        f"bili_cover_{os.getpid()}_{uuid.uuid4().hex[:8]}.png",
    )
    try:
        for second in (3, 0):
            if await _grab_frame(video_path, second, tmp_cover):
                return Picture.from_file(tmp_cover)
    finally:
        if os.path.isfile(tmp_cover):
            os.remove(tmp_cover)
    raise RuntimeError(f"无法从视频截取封面: {video_path}")




@_gated_tool()
async def bili_send_dynamic(
    text: str,
    images: list[str] | None = None,
    topic_id: int = 0,
    schedule_time: int = 0,
) -> str:
    """
    发布B站图文动态

    Args:
        text: 动态文本内容，支持@和表情（如 [doge]）
        images: 图片列表，每项可以是本地文件路径或图片URL，最多9张。为空则发布纯文字动态
        topic_id: 话题ID（可选，0表示不关联话题）
        schedule_time: 定时发布的Unix时间戳（可选，0表示立即发布）

    Returns:
        发布结果，包含动态ID
    """
    if not text or not text.strip():
        return json.dumps({"success": False, "error": "text 不能为空"}, ensure_ascii=False)

    # 发布前质量门：与 bili_reply 同一份规则文件（动态场域上限从规则里读）
    gate = _lint_precheck(text.strip(), "dynamic")
    if gate["blocked"]:
        return json.dumps(gate["payload"], ensure_ascii=False)
    lint_warn = gate.get("warn")

    cred = get_cred()

    dyn = dynamic.BuildDynamic.empty()
    dyn.add_plain_text(text.strip())
    # 上传图片
    if images:
        img_error = await _add_images_to_dynamic(dyn, images)
        if img_error:
            return _err(img_error)

    if topic_id:
        dyn.set_topic(topic_id)

    if schedule_time > 0:
        dyn.set_send_time(schedule_time)

    try:
        result = await dynamic.send_dynamic(info=dyn, credential=cred)
        # 值班轮旁路记账（Task 2.5）：正文里提到 BV 就挂到该视频下，纯文本动态不挂 bvid
        if _is_auto_ledger():
            try:
                m = re.search(r"BV[0-9A-Za-z]{8,12}", text)
                dyn_ev: dict = {"type": "dynamic", "text": text.strip()}
                if m:
                    dyn_ev["bvid"] = m.group(0)
                    _session_seen_bvids.add(m.group(0))
                if isinstance(result, dict):
                    dyn_id = result.get("dyn_id") or result.get("id_str") or result.get("dyn_id_str")
                    if dyn_id not in (None, ""):
                        dyn_ev["id"] = str(dyn_id)
                await _auto_append_ledger([dyn_ev])
            except Exception as _al_e:
                logger.warning("bili_send_dynamic 旁路记账失败（不影响发送）：%s", _al_e)
        payload = {
            "success": True,
            "message": "动态发布成功",
            "data": result if isinstance(result, dict) else str(result),
        }
        if lint_warn:
            payload["lint"] = lint_warn  # warn 档：照发，但把"本该被拦"的判据回给模型
        return json.dumps(payload, ensure_ascii=False)
    except Exception as e:
        return json.dumps({"success": False, "error": str(e)}, ensure_ascii=False)


# ========== Tool 9: 上传视频 ==========

@_gated_tool()
async def bili_upload_video(
    video_path: str,
    title: str,
    desc: str = "",
    tid: int = 124,
    tags: str = "AI",
    cover_path: str = "",
    source: str = "",
    dynamic_text: str = "",
    no_reprint: bool = True,
) -> str:
    """
    上传视频到B站

    Args:
        video_path: 视频文件的本地路径
        title: 视频标题（最多80字）
        desc: 视频简介描述
        tid: 分区ID，默认124（趣味科普人文-社科·法律·心理）。
             常用分区：17=单机游戏 21=日常 95=数码 122=野生技术协会
             124=社科 160=生活记录 171=电子竞技 183=影视杂谈
             188=科技资讯 201=科学 207=财经商业 208=科技 209=手工
             230=其他(生活) 231=美食 234=健身 32=完结动画
        tags: 标签，逗号分隔，如"AI,教程,编程"（至少1个标签）
        cover_path: 封面图片路径（可选，不填则B站自动截取）
        source: 转载来源URL（非原创时必填）
        dynamic_text: 粉丝动态文本（可选，投稿时同步发布的动态内容）
        no_reprint: 是否启用未经作者授权禁止转载，默认True

    Returns:
        上传结果，包含BV号
    """
    # ---- 参数校验 ----
    if not video_path or not video_path.strip():
        return json.dumps({"success": False, "error": "video_path 不能为空，请提供视频文件的本地路径"}, ensure_ascii=False)

    video_path = video_path.strip()
    if not os.path.isfile(video_path):
        return json.dumps({"success": False, "error": f"视频文件不存在: {video_path}"}, ensure_ascii=False)

    if not title or not title.strip():
        return json.dumps({"success": False, "error": "title 不能为空"}, ensure_ascii=False)

    cred = get_cred()
    progress_info = {"phase": "初始化"}

    try:
        # 准备分P
        page = VideoUploaderPage(
            path=video_path,
            title=title.strip()[:80],
            description=(desc or "")[:250],
        )

        # 标签处理
        tag_list = [t.strip() for t in (tags or "").split(",") if t.strip()]
        if not tag_list:
            tag_list = ["视频"]

        # 判断原创/转载
        is_original = not bool(source and source.strip())

        # 封面：用户提供 > 自动从视频截取
        if cover_path and cover_path.strip() and os.path.isfile(cover_path.strip()):
            cover_pic = Picture.from_file(cover_path.strip())
        else:
            cover_pic = await _extract_cover_from_video(video_path)

        meta = VideoMeta(
            tid=tid,
            title=title.strip()[:80],
            desc=(desc or "")[:2000],
            cover=cover_pic,
            tags=tag_list,
            original=is_original,
            source=source.strip() if source and source.strip() else None,
            no_reprint=no_reprint if is_original else False,
            dynamic=dynamic_text.strip() if dynamic_text and dynamic_text.strip() else None,
        )

        uploader = VideoUploader(
            pages=[page],
            meta=meta,
            credential=cred,
        )

        # 上传事件回调（记录进度）
        @uploader.on("__ALL__")
        async def on_event(data: dict):
            progress_info["phase"] = str(data)

        result = await uploader.start()
        return json.dumps({
            "success": True,
            "message": "视频上传成功",
            "data": result if isinstance(result, dict) else str(result),
        }, ensure_ascii=False)
    except Exception as e:
        return json.dumps({
            "success": False,
            "error": str(e),
            "last_phase": progress_info.get("phase", "unknown"),
        }, ensure_ascii=False)


# ========== Tool 10: 上传多P视频 ==========

@_gated_tool()
async def bili_upload_video_multi(
    video_paths: list[str],
    page_titles: list[str],
    title: str,
    desc: str = "",
    tid: int = 124,
    tags: str = "AI",
    cover_path: str = "",
    source: str = "",
    choices: list[Choice] | None = None,
    preview: bool = False,
    resume_bvid: str = "",
    retry_upload: bool = False,
) -> str:
    """
    上传多P视频到B站（多个分P合并为一个投稿）

    互动投稿：传 choices=[{"from_page":1,"text":"开门","to_page":2},
    {"from_page":1,"text":"离开","to_page":3}]。P1 为入口；有多个出口时展示按钮，
    单一出口自动跳转，没有出口时结束。每组第一个选项作为默认项。
    preview=True 在本地检查素材和分支。实际投稿分为上传素材和提交剧情树两步。
    story_pending 时保留原参数并传 resume_bvid 续提。story_submitted 表示剧情树已提交。
    遇到 check_archive 先核对创作中心；仅当确认未建稿时传 retry_upload=True。

    Args:
        video_paths: 视频文件路径列表，如["/path/p1.mp4", "/path/p2.mp4"]
        page_titles: 各分P标题列表，与video_paths一一对应
        title: 视频总标题
        desc: 视频简介
        tid: 分区ID，默认124
        tags: 标签，逗号分隔
        cover_path: 封面图片路径（可选）
        source: 转载来源URL（非原创时必填）

    Returns:
        上传结果
    """
    if choices is not None:
        try:
            result = await interactive_upload(
                paths=video_paths, titles=page_titles, title=title, desc=desc, tid=tid,
                tags=tags, cover=cover_path, source=source.strip(), choices=choices,
                preview=preview, resume_bvid=resume_bvid, retry_upload=retry_upload,
                credential_fn=get_cred, cover_fn=_extract_cover_from_video,
                state_dir=CRED_FILE.parent / "interactive_jobs",
            )
            return _ok(result)
        except Exception as exc:
            return _err(str(exc))
    if preview or resume_bvid or retry_upload:
        return _err("预检和续提需要传入 choices。")
    cred = get_cred()

    if not video_paths:
        return json.dumps({"success": False, "error": "video_paths 不能为空"}, ensure_ascii=False)
    if not page_titles:
        return json.dumps({"success": False, "error": "page_titles 不能为空"}, ensure_ascii=False)
    if len(video_paths) != len(page_titles):
        return json.dumps({"success": False, "error": "video_paths 和 page_titles 数量必须一致"}, ensure_ascii=False)

    try:
        pages = []
        for i, vp in enumerate(video_paths):
            vp = (vp or "").strip()
            if not vp or not os.path.isfile(vp):
                return json.dumps({"success": False, "error": f"文件不存在: {vp}"}, ensure_ascii=False)
            pages.append(VideoUploaderPage(
                path=vp,
                title=(page_titles[i] or "").strip()[:80] or f"P{i+1}",
                description="",
            ))

        tag_list = [t.strip() for t in (tags or "").split(",") if t.strip()] or ["视频"]
        is_original = not bool(source and source.strip())

        # 封面：用户提供 > 从第一个视频自动截取
        if cover_path and cover_path.strip() and os.path.isfile(cover_path.strip()):
            cover_pic = Picture.from_file(cover_path.strip())
        else:
            cover_pic = await _extract_cover_from_video(pages[0].path)

        meta = VideoMeta(
            tid=tid,
            title=(title or "").strip()[:80],
            desc=(desc or "")[:2000],
            cover=cover_pic,
            tags=tag_list,
            original=is_original,
            source=source.strip() if source and source.strip() else None,
        )

        uploader = VideoUploader(pages=pages, meta=meta, credential=cred)

        result = await uploader.start()
        return json.dumps({
            "success": True,
            "message": f"多P视频上传成功（共{len(pages)}P）",
            "data": result if isinstance(result, dict) else str(result),
        }, ensure_ascii=False)
    except Exception as e:
        return json.dumps({"success": False, "error": str(e)}, ensure_ascii=False)


# ========== Tool 11: 发布专栏文章 (Opus) ==========

@_gated_tool()
async def bili_send_opus(
    title: str,
    content: str,
    images: list[str] | None = None,
) -> str:
    """
    发布B站图文（以动态形式发布长图文内容）

    注意：当前通过动态接口发布，标题以【】包裹置于正文开头，
    并非独立的专栏文章；如需真正的专栏请使用B站创作中心。

    Args:
        title: 图文标题（置于正文首行）
        content: 正文内容（纯文本，段落用换行分隔）
        images: 插入的图片路径或URL列表（可选，最多9张，图片失败不阻断发布）

    Returns:
        发布结果
    """
    cred = get_cred()

    dyn = dynamic.BuildDynamic.empty()
    full_text = f"【{title}】\n\n{content}"
    dyn.add_plain_text(full_text)

    if images:
        # 图片失败不阻断发布
        await _add_images_to_dynamic(dyn, images)

    try:
        result = await dynamic.send_dynamic(info=dyn, credential=cred)
        return json.dumps({
            "success": True,
            "message": "图文发布成功",
            "data": result if isinstance(result, dict) else str(result),
        }, ensure_ascii=False)
    except Exception as e:
        return json.dumps({"success": False, "error": str(e)}, ensure_ascii=False)


# ========== Tool 12: 查询分区列表 ==========

@_gated_tool()
async def bili_video_zones() -> str:
    """
    获取B站视频常用分区ID列表，供上传视频时选择tid参数

    Returns:
        常用分区ID及名称
    """
    zones = {
        "科技": {
            188: "科技资讯", 122: "野生技术协会", 95: "数码",
            208: "科技", 209: "手工",
        },
        "知识": {
            201: "科学", 124: "社科·法律·心理", 207: "财经商业",
            228: "人文历史", 36: "科技(知识)",
        },
        "生活": {
            21: "日常", 160: "生活记录", 230: "其他",
            231: "美食", 234: "健身", 161: "搞笑",
        },
        "游戏": {
            17: "单机游戏", 171: "电子竞技", 172: "手机游戏",
            65: "网络游戏",
        },
        "影视": {
            183: "影视杂谈", 138: "搞笑", 182: "影视剪辑",
        },
        "动画": {
            32: "完结动画", 33: "连载动画", 51: "MAD·AMV",
        },
        "音乐": {
            28: "原创音乐", 31: "翻唱", 59: "演奏",
        },
    }
    return json.dumps(zones, ensure_ascii=False)


# ========================================================================
#                        V1.2 — 数据分析 & 互动运营
# ========================================================================


# ========== Tool 13: 热门视频 ==========

@_gated_tool()
async def bili_hot_videos(pn: int = 1, ps: int = 20) -> str:
    """
    获取B站当前热门视频列表

    Args:
        pn: 页码，默认1
        ps: 每页数量，默认20，最大50

    Returns:
        热门视频列表，包含标题、播放量、UP主等
    """
    try:
        result = await hot.get_hot_videos(pn=pn, ps=min(ps, 50))
    except Exception as e:
        return _err(f"获取热门视频失败: {e}")
    videos = []
    for item in result.get("list", []):
        stat = item.get("stat", {})
        videos.append({
            "bvid": item.get("bvid", ""),
            "title": item.get("title", ""),
            "author": item.get("owner", {}).get("name", ""),
            "play": stat.get("view", 0),
            "like": stat.get("like", 0),
            "danmaku": stat.get("danmaku", 0),
            "reply": stat.get("reply", 0),
            "desc": (item.get("desc", "") or "")[:100],
            "duration": item.get("duration", 0),
            "tname": item.get("tname", ""),
        })
    videos, filtered_seen, filtered_avoid = await _filter_duty_videos(videos, "hot")
    out = {"page": pn, "count": len(videos), "videos": videos}
    if _is_duty_auto_filter():
        out["filteredSeenCount"] = filtered_seen
        out["filteredAvoidCount"] = filtered_avoid
    return json.dumps(out, ensure_ascii=False)


# ========== Tool 14: 热搜关键词 ==========

@_gated_tool()
async def bili_hot_buzzwords(page_num: int = 1, page_size: int = 20) -> str:
    """
    获取B站热搜词/热门关键词

    Args:
        page_num: 页码，默认1
        page_size: 每页数量，默认20

    Returns:
        热搜词列表
    """
    try:
        result = await hot.get_hot_buzzwords(page_num=page_num, page_size=page_size)
        return json.dumps(result, ensure_ascii=False)
    except Exception as e:
        return _err(f"获取热搜词失败: {e}")


# ========== Tool 15: 每周必看 ==========

@_gated_tool()
async def bili_weekly_hot(week: int = 0) -> str:
    """
    获取B站每周必看视频推荐

    Args:
        week: 期数（0表示获取期数列表，>0表示获取该期的视频）

    Returns:
        每周必看期数列表或指定期的视频列表
    """
    try:
        if week <= 0:
            result = await hot.get_weekly_hot_videos_list()
        else:
            result = await hot.get_weekly_hot_videos(week=week)
        # 值班轮自动判重（Task 2.3）：返回形状不确定，递归找出所有带 bvid 的列表逐项过滤
        if _is_duty_auto_filter() and isinstance(result, dict):
            result = dict(result)
            result["list"] = await _filter_nested_video_lists(result.get("list"), "hot")
        return json.dumps(result, ensure_ascii=False)
    except Exception as e:
        return _err(f"获取每周必看失败: {e}")


# ========== Tool 16: 排行榜 ==========

@_gated_tool()
async def bili_rank(category: str = "all", day: int = 3) -> str:
    """
    获取B站各分区排行榜

    Args:
        category: 分区名，可选值：
            all=全站 original=原创 rookie=新人
            douga=动画 music=音乐 dance=舞蹈 game=游戏
            knowledge=知识 technology=科技 sports=运动 car=汽车
            life=生活 food=美食 animal=动物 fashion=时尚
            ent=娱乐 cinephile=影视
            bangumi=番剧 guochuang=国创 guochuang_anime=国产动画
            documentary=纪录片 kichiku=鬼畜 movie=电影 tv=电视剧 variety=综艺
        day: 时间维度，3=三日 7=七日

    Returns:
        排行榜视频列表
    """
    type_map = {
        "all": rank.RankType.All, "original": rank.RankType.Original,
        "rookie": rank.RankType.Rookie, "douga": rank.RankType.Douga,
        "music": rank.RankType.Music, "dance": rank.RankType.Dance,
        "game": rank.RankType.Game, "knowledge": rank.RankType.Knowledge,
        "technology": rank.RankType.Technology, "sports": rank.RankType.Sports,
        "car": rank.RankType.Car, "life": rank.RankType.Life,
        "food": rank.RankType.Food, "animal": rank.RankType.Animal,
        "fashion": rank.RankType.Fashion, "ent": rank.RankType.Ent,
        "cinephile": rank.RankType.Cinephile,
        "bangumi": rank.RankType.Bangumi, "guochuang": rank.RankType.Guochuang,
        "guochuang_anime": rank.RankType.GuochuangAnime,
        "documentary": rank.RankType.Documentary, "kichiku": rank.RankType.Kichiku,
        "movie": rank.RankType.Movie, "tv": rank.RankType.TV,
        "variety": rank.RankType.Variety,
    }
    day_map = {3: rank.RankDayType.THREE_DAY, 7: rank.RankDayType.WEEK}

    rank_type = type_map.get(category.lower(), rank.RankType.All)
    rank_day = day_map.get(day, rank.RankDayType.THREE_DAY)

    try:
        result = await rank.get_rank(type_=rank_type, day=rank_day)
    except Exception as e:
        return _err(f"获取排行榜失败: {e}")
    videos = []
    for item in result.get("list", []):
        stat = item.get("stat", {})
        videos.append({
            "bvid": item.get("bvid", ""),
            "title": item.get("title", ""),
            "author": item.get("owner", {}).get("name", ""),
            "play": stat.get("view", 0),
            "like": stat.get("like", 0),
            "coin": stat.get("coin", 0),
            "score": item.get("score", 0),
            "tname": item.get("tname", ""),
        })
    videos, filtered_seen, filtered_avoid = await _filter_duty_videos(videos, "hot")
    out = {"category": category, "day": day, "count": len(videos), "videos": videos}
    if _is_duty_auto_filter():
        out["filteredSeenCount"] = filtered_seen
        out["filteredAvoidCount"] = filtered_avoid
    return json.dumps(out, ensure_ascii=False)


# ========== Tool 17: 用户信息 ==========

@_gated_tool()
async def bili_user_info(uid: int) -> str:
    """
    获取B站用户的详细信息

    Args:
        uid: 用户UID

    Returns:
        用户昵称、粉丝数、关注数、签名、等级、视频数等
    """
    cred = get_cred()
    u = user.User(uid=uid, credential=cred)
    try:
        info = await u.get_user_info()
    except Exception as e:
        return _err(f"获取用户信息失败: {e}", uid=uid)

    # 尝试获取UP主数据
    up_stat = {}
    try:
        up_stat = await u.get_up_stat()
    except Exception as e:
        logger.warning("获取UP主统计失败(uid=%s): %s", uid, e)

    relation = {}
    try:
        relation = await u.get_relation_info()
    except Exception as e:
        logger.warning("获取UP主关系数据失败(uid=%s): %s", uid, e)

    return json.dumps({
        "uid": uid,
        "name": info.get("name", ""),
        "sign": info.get("sign", ""),
        "level": info.get("level", 0),
        "face": info.get("face", ""),
        "fans": relation.get("follower", info.get("follower", 0)),
        "following": relation.get("following", info.get("following", 0)),
        "likes": up_stat.get("likes", 0),
        "archive_view": up_stat.get("archive", {}).get("view", 0),
        "article_view": up_stat.get("article", {}).get("view", 0),
        "is_senior_member": info.get("is_senior_member", 0),
        "top_photo": info.get("top_photo", ""),
    }, ensure_ascii=False)


# ========== Tool 18: 用户视频列表 ==========

@_gated_tool()
async def bili_user_videos(uid: int, pn: int = 1, ps: int = 30, order: str = "pubdate", keyword: str = "") -> str:
    """
    获取B站用户的投稿视频列表

    Args:
        uid: 用户UID
        pn: 页码，默认1
        ps: 每页数量，默认30
        order: 排序方式 pubdate=最新 click=播放量 stow=收藏
        keyword: 搜索关键词（在该用户视频中搜索）

    Returns:
        视频列表
    """
    cred = get_cred()
    u = user.User(uid=uid, credential=cred)

    order_map = {
        "pubdate": user.VideoOrder.PUBDATE,
        "click": user.VideoOrder.VIEW,
        "stow": user.VideoOrder.FAVORITE,
    }
    order_enum = order_map.get(order, user.VideoOrder.PUBDATE)

    try:
        result = await u.get_videos(pn=pn, ps=ps, order=order_enum, keyword=keyword)
    except Exception as e:
        return _err(f"获取用户视频失败: {e}", uid=uid)
    videos = []
    for item in result.get("list", {}).get("vlist", []):
        videos.append({
            "bvid": item.get("bvid", ""),
            "title": item.get("title", ""),
            "play": item.get("play", 0),
            "comment": item.get("comment", 0),
            "created": item.get("created", 0),
            "length": item.get("length", ""),
            "description": (item.get("description", "") or "")[:100],
        })
    # 值班轮自动判重（Task 2.3）：订阅档同样剔除已看过的与不看清单命中的
    videos, _, _ = await _filter_duty_videos(videos, "follow")
    return json.dumps({
        "uid": uid,
        "page": pn,
        "total": result.get("page", {}).get("count", 0),
        "count": len(videos),
        "videos": videos,
    }, ensure_ascii=False)


# ========== Tool 19: 收藏夹列表 ==========

@_gated_tool()
async def bili_favorite_lists(uid: int = 0) -> str:
    """
    获取用户的收藏夹列表

    Args:
        uid: 用户UID（0表示获取自己的收藏夹）

    Returns:
        收藏夹列表，包含ID、名称、视频数量
    """
    cred = get_cred()
    if uid == 0:
        # 从凭证获取自己的UID
        try:
            uid = int(_load_cred_data().get("dedeuserid") or 0)
        except (TypeError, ValueError):
            uid = 0
        if uid <= 0:
            return _err("凭证中缺少 dedeuserid，无法获取你的收藏夹，请重新登录")

    try:
        result = await favorite_list.get_video_favorite_list(uid=uid, credential=cred)
    except Exception as e:
        return _err(f"获取收藏夹列表失败: {e}")
    fav_lists = []
    for item in (result.get("list", []) or []):
        fav_lists.append({
            "id": item.get("id", 0),
            "title": item.get("title", ""),
            "media_count": item.get("media_count", 0),
            "fav_state": item.get("fav_state", 0),
        })
    return json.dumps({"uid": uid, "count": len(fav_lists), "lists": fav_lists}, ensure_ascii=False)


# ========== Tool 20: 收藏夹内容 ==========

@_gated_tool()
async def bili_favorite_content(media_id: int, page: int = 1, keyword: str = "") -> str:
    """
    获取收藏夹内的视频列表

    Args:
        media_id: 收藏夹ID（从 bili_favorite_lists 获取）
        page: 页码，默认1
        keyword: 搜索关键词（在收藏夹内搜索）

    Returns:
        收藏夹内的视频列表
    """
    cred = get_cred()
    try:
        result = await favorite_list.get_video_favorite_list_content(
            media_id=media_id,
            page=page,
            keyword=keyword if keyword else None,
            credential=cred,
        )
    except Exception as e:
        return _err(f"获取收藏夹内容失败: {e}", media_id=media_id)
    medias = []
    for item in (result.get("medias", []) or []):
        medias.append({
            "bvid": item.get("bvid", ""),
            "title": item.get("title", ""),
            "play": item.get("cnt_info", {}).get("play", 0),
            "collect": item.get("cnt_info", {}).get("collect", 0),
            "author": item.get("upper", {}).get("name", ""),
            "duration": item.get("duration", 0),
            "fav_time": item.get("fav_time", 0),
        })
    return json.dumps({
        "media_id": media_id,
        "page": page,
        "has_more": result.get("has_more", False),
        "count": len(medias),
        "medias": medias,
    }, ensure_ascii=False)


# ========== Tool 21: 发私信 ==========

@_gated_tool()
async def bili_send_message(receiver_uid: int, text: str) -> str:
    """
    给B站用户发送私信

    Args:
        receiver_uid: 接收者的UID
        text: 私信文本内容

    Returns:
        发送结果
    """
    cred = get_cred()

    if not text or not text.strip():
        return json.dumps({"success": False, "error": "text 不能为空"}, ensure_ascii=False)

    try:
        result = await session.send_msg(
            credential=cred,
            receiver_id=receiver_uid,
            msg_type=session.EventType.TEXT,
            content=text.strip(),
        )
        return json.dumps({
            "success": True,
            "message": f"私信已发送给UID:{receiver_uid}",
            "data": result if isinstance(result, dict) else str(result),
        }, ensure_ascii=False)
    except Exception as e:
        return json.dumps({"success": False, "error": str(e)}, ensure_ascii=False)


# ========== Tool 22: 未读消息 ==========

@_gated_tool()
async def bili_unread_messages() -> str:
    """
    获取B站未读消息数（私信、@、回复、点赞等）

    Returns:
        各类未读消息数量
    """
    cred = get_cred()
    try:
        result = await session.get_unread_messages(credential=cred)
        return _ok(result)
    except Exception as e:
        return _err(f"获取未读消息失败: {e}")


# ========== Tool 23: 最近收到的回复 ==========

@_gated_tool()
async def bili_received_replies() -> str:
    """
    获取最近收到的评论回复通知

    每条通知带 already_replied 标注：true = 对方那条评论我已经回过（账本+本进程内存判定）。
    ⚠️ 同一条通知每轮都会出现（B站不会因为你回过就移除它）——already_replied=true 的
    **不是新互动，直接跳过**；只有 already_replied=false 的才需要跟进。

    Returns:
        回复列表（含 already_replied / bvid / target_rpid 标注）；若本次顺带做了发后复核，另带 verify 块
    """
    # ⭐ 发后复核旁路（2026-12-03 方案 D）：本工具是章程第 0 步、每轮必调，在这里顺带核对上一轮发出的评论。
    #    结果直接写账本，模型不需要做任何事；verify 块只是告知。
    verify_block = None
    try:
        side = await _verify_sidepass()
    except Exception:
        side = None
    if side and side.get("summary"):
        s = dict(side["summary"])
        s["note"] = ("宿主已自动复核上一轮发出的评论并把结果记进账本，你不需要调用任何工具。"
                     "missing 只表示疑似压审，不要重发同文。")
        verify_block = {"summary": s,
                        "items": [{k: r.get(k) for k in ("bvid", "rpid", "verdict", "textHead")}
                                  for r in side.get("results") or [] if r.get("verdict") != "in-review"]}
    cred = get_cred()
    try:
        result = await session.get_replies(credential=cred)
    except Exception as e:
        return _err(f"获取回复通知失败: {e}")
    # ⭐ 已回复目标标注（2026-10-29）：跟进回复此前没有任何判重数据（已接话清单只认接话、
    #    seen.md 跟进行记的是自己楼层），同一评论被连回 2 轮才被发现。这里把判重做进工具返回。
    try:
        replied = _replied_targets()
        items = result.get("items") if isinstance(result, dict) else None
        annotated = 0
        if isinstance(items, list):
            for it in items:
                if not isinstance(it, dict):
                    continue
                inner = it.get("item") if isinstance(it.get("item"), dict) else {}
                m = re.search(r"/video/(BV[0-9A-Za-z]+)", str(inner.get("uri") or inner.get("native_uri") or ""))
                bv = m.group(1) if m else ""
                try:
                    src = int(inner.get("source_id"))
                except Exception:
                    src = None
                ar = bool(bv and src is not None and (bv, src) in replied)
                # 值班轮旁路（Task 2.4）：登记"待回"目标，bili_reply 据此区分主动接话与跟进
                if bv and src is not None and not ar:
                    _notified_reply_rpids.add((bv, int(src)))
                it["already_replied"] = ar
                if bv:
                    it["bvid"] = bv
                if src is not None:
                    it["target_rpid"] = src
                if ar:
                    annotated += 1
        if isinstance(result, dict):
            result = {**result,
                      "alreadyRepliedCount": annotated,
                      "note": "already_replied=true 的通知是已经回过的评论，不是新互动，别再回；只跟进 already_replied=false 的"}
            # 值班轮自动过滤（Task 2.4）：已回复的直接不返回，省掉模型逐条判读
            if _is_duty_auto_filter() and isinstance(result.get("items"), list):
                result["items"] = [x for x in result["items"]
                                   if not (isinstance(x, dict) and x.get("already_replied"))]
                result["filteredAlreadyRepliedCount"] = annotated
            if verify_block:
                result["verify"] = verify_block
        return _ok(result)
    except Exception as e:
        # 标注自身失败就原样返回，不阻断值班
        logger.warning("回复通知标注失败，原样返回：%s", e)
        return _ok(result)


# ========== Tool 24: 最近收到的@和点赞 ==========

@_gated_tool()
async def bili_received_at_and_likes() -> str:
    """
    获取最近收到的@提及和点赞通知

    Returns:
        包含 at 和 likes 两部分的通知数据
    """
    cred = get_cred()
    result: dict = {}
    errors: list = []
    # 并发获取（原串行：一侧慢/挂死会拖倍整体延迟）；单侧失败不整体报错，支持局部可用
    at_res, likes_res = await asyncio.gather(
        session.get_at(credential=cred),
        session.get_likes(credential=cred),
        return_exceptions=True,
    )
    for key, res in (("at", at_res), ("likes", likes_res)):
        if isinstance(res, BaseException):
            errors.append(f"{key}获取失败: {res}")
        else:
            result[key] = res

    payload = {"success": True, "partial": bool(errors), **result}
    if errors:
        payload["errors"] = errors
        payload["note"] = "部分通知获取失败；已有数据正常可用，缺的一半下轮再取，不要重试本调用"
        logger.warning("bili_received_at_and_likes 部分失败：%s", "; ".join(errors))
    return json.dumps(payload, ensure_ascii=False)


# ========== Tool 28: 点赞视频（混迹轻互动） ==========

@_gated_tool()
async def bili_like(bvid: str, like: bool = True) -> str:
    """
    给B站视频点赞（或取消点赞）

    Args:
        bvid: 视频BV号，如"BV1uNk1YxEJQ"
        like: True=点赞，False=取消点赞

    Returns:
        点赞结果
    """
    # 值班轮防重（Task 2.5）：本轮已赞或账本里已赞过 ⇒ 直接返回，不再出网
    if like and _is_duty_auto_filter():
        try:
            dup = bvid in _session_liked_bvids
            if not dup:
                dup = any(e.get("type") == "like" and e.get("bvid") == bvid
                          for e in _ledger_cache.get_events())
            if dup:
                return _ok({"success": True, "bvid": bvid, "alreadyLiked": True,
                            "message": "此前已点赞，跳过重复请求"})
        except Exception as _e:  # 判重异常不拦正常点赞
            logger.warning("已点赞判重异常，本次放行：%s", _e)
    cred = get_cred()
    v = video.Video(bvid=bvid, credential=cred)
    try:
        await v.like(status=like)
        if like and _is_auto_ledger():
            try:
                await _auto_record_view(bvid)
                await _auto_append_ledger([{"type": "like", "bvid": bvid}])
                _session_liked_bvids.add(bvid)
                _session_seen_bvids.add(bvid)
            except Exception as _al_e:
                logger.warning("bili_like 旁路记账失败（不影响点赞）：%s", _al_e)
        return _ok({"success": True, "bvid": bvid, "message": "点赞成功" if like else "已取消点赞"})
    except Exception as e:
        return _err(f"点赞失败: {e}", bvid=bvid)


# ========== Tool 29: 关注列表（我关注的 UP 主） ==========

@_gated_tool()
async def bili_followings(pn: int = 1, ps: int = 50, sort: str = "attention", keyword: str = "") -> str:
    """
    获取当前账号关注的 UP 主列表（订阅列表，分页；支持「最常访问」排序）

    Args:
        pn: 页码，默认1
        ps: 每页数量，默认50（最大50）
        sort: 排序：attention=最常访问（常看的在前，默认）；follow=最近关注在前；follow_asc=最早关注在前
        keyword: 按昵称过滤（本地过滤当前页，不区分大小写）

    Returns:
        关注的 UP 主列表：mid、昵称、签名、头像；total = 当前账号总关注数；sort = 实际使用的排序
    """
    cred = get_cred()
    uid = str(cred.dedeuserid or "").strip()
    if not uid.isdigit():
        return _err("凭证里缺少 dedeuserid，无法拉取关注列表；请重新扫码登录")
    page = max(1, min(int(pn or 1), 1000))
    size = max(1, min(int(ps or 50), 50))
    sort_key = str(sort or "").strip().lower()
    attention = sort_key not in ("follow", "follow_asc")
    follow_asc = sort_key == "follow_asc"
    order_enum = user.OrderType.asc if follow_asc else user.OrderType.desc
    u = user.User(uid=int(uid), credential=cred)
    try:
        result = await u.get_followings(pn=page, ps=size, attention=attention, order=order_enum)
    except Exception as e:
        return _err(f"获取关注列表失败: {e}", uid=int(uid))
    kw = str(keyword or "").strip().lower()
    items = []
    for x in result.get("list") or []:
        name = str(x.get("uname") or "")
        if kw and kw not in name.lower():
            continue
        items.append({
            "mid": x.get("mid"),
            "uname": name,
            "sign": str(x.get("sign") or "")[:80],
            "face": x.get("face") or "",
        })
    return _ok({
        "success": True,
        "uid": int(uid),
        "page": page,
        "sort": "attention" if attention else ("follow_asc" if follow_asc else "follow"),
        "total": result.get("total", 0),
        "count": len(items),
        "followings": items,
    })


# ========== 值班轮工具 A：内容源一次拉齐（关注池最新投稿 + 账本过滤） ==========
#
# 为什么要有这个工具（计划 §16.5-1 / §17）：
#   以前一轮的发现阶段是「bili_followings + 每个 UP 一次 bili_user_videos」——
#   2026-10-29 真实日志：第三轮查了 6 个 UP ≈ 6 次调用，20 次预算被吃掉一大块，
#   模型还得在「先扫哪几个」上反复权衡（配置写的还是 40）。服务端一次循环解决：
#   关注池取前 N 个 → 并行拉每人最新 M 条 → 用账本过滤掉已看过的 → 只把没看过的返回。
# 纪律：
#   1. 纯读；单个 UP 失败只进 failures，不影响其他 UP；
#   2. 账本过滤是"尽力而为"：读不到账本就照常全部返回（seen 全 false），绝不因此失败；
#   3. 返回体积可控：默认 8 个 UP × 3 条，最多 20 × 5。

_FEED_MAX_UPS = 20
_FEED_MAX_PER_UP = 5
_FEED_CONCURRENCY = 4
# _BV_FULL_RE 已上移到「值班轮自动化」区（本段之前就有自动过滤需要用它）


def _iso_local(ts) -> str:
    """unix 秒 → 本地时区 ISO（模型看"几小时前"比看 epoch 有用）。"""
    try:
        return datetime.fromtimestamp(int(ts)).astimezone().isoformat(timespec="seconds")
    except Exception:
        return ""


def _ledger_read_events(limit: int = 0) -> list:
    """读账本事件。

    一行可能塞了多个对象（2026-10-25 的真实事故：`{...}{...}` 导致整行解析失败、
    当天配额全消失）——所以这里用 raw_decode 逐个扫，容忍老账本里的坏行。
    """
    out: list = []
    path = _persona_home() / "ledger.jsonl"
    try:
        if not path.exists():
            return out
        dec = json.JSONDecoder()
        bad = 0
        with open(path, encoding="utf-8") as f:
            for line in f:
                s = line.strip()
                if not s:
                    continue
                i = 0
                while i < len(s):
                    while i < len(s) and s[i] in " \t":
                        i += 1
                    if i >= len(s):
                        break
                    try:
                        obj, j = dec.raw_decode(s, i)
                    except Exception:
                        bad += 1
                        break
                    if isinstance(obj, dict):
                        out.append(obj)
                    i = j
        if bad:
            # 留痕：静默跳过会让"判重集合变空"这类故障无声发生（重复看/重复回）
            logger.warning("账本有 %d 处对象解析失败（已跳过，不影响其余对象）", bad)
    except Exception as e:
        logger.error("账本读取严重失败，返回空集（本轮判重可能失效）：%s", e)
        return out
    return out[-limit:] if limit and limit > 0 else out


class _LedgerCache:
    """账本增量解析缓存（PLAN-2026-10-30 Task 2.3；对齐 dsh-plugin/lib/ledger-index.js）。

    以 (size, mtime_ms) 为签名：文件没变就直接复用上次解析结果，不再整表重读——
    同一轮里 bili_feed / bili_received_replies / 判重要反复读账本，命中的调用 0 I/O。

    ponytail: 签名靠 st_mtime 的毫秒粒度。Windows 的 FAT 时间戳只有 2 秒精度（便携盘 / 某些同步盘），
    2 秒内追加「同样字节数」的写入不会换签名。升级路径：改用 mtime_ns + file index，或直接记追加时的预测签名。
    """

    _REUSE_WINDOW_S = 2.0

    def __init__(self):
        self._sig = None
        self._sig_at = float("-inf")
        self._events: list = []

    def _set_sig(self, sig) -> None:
        """签名与时间戳一起写：复用窗按「签名何时算出」计，而不是「何时失效」。"""
        self._sig = sig
        self._sig_at = time.monotonic()

    def invalidate(self) -> None:
        """手动失效（旁路记账写盘后调用）：下一次读必重新 stat + 重解析。"""
        self._sig = None
        self._sig_at = float("-inf")

    def get_events(self) -> list:
        path = _persona_home() / "ledger.jsonl"
        now = time.monotonic()
        # 签名刚算过且在 mtime 粒度盲区内：直接复用，省掉一次 stat（同一轮高频读的多数落在这里）
        if self._sig is not None and now - self._sig_at < self._REUSE_WINDOW_S:
            return self._events
        try:
            st = path.stat()
        except OSError:
            self._set_sig(None)
            return []
        sig = (st.st_size, int(st.st_mtime * 1000))
        # 手动失效只清 _sig ⇒ 这里签名必然「不同」而被迫重读。Linux/macOS 上纯读缓存（stat 零成本）
        # 不受影响；Windows 2 秒复用窗的代价见类注释，读工具每轮合计 ≤6 次账本读，可接受。
        if sig != self._sig:
            self._events = _ledger_read_events()
        self._set_sig(sig)
        return self._events


_ledger_cache = _LedgerCache()


def _ledger_seen_bvids() -> set:
    """账本里"看过/动作过"的 BV（与 dsh-plugin/lib/seen.js 同口径：任何带合法 BV 的事件都算）。"""
    seen: set = set()
    for ev in _ledger_cache.get_events():
        bv = ev.get("bvid")
        if isinstance(bv, str) and _BV_FULL_RE.match(bv):
            seen.add(bv)
    return seen


# ───────── 已看清单持久化（2026-12-09：判重窗口从「账本全量」收紧为「全历史」）─────────
# 为什么：账本会轮转 / 人工清理，而「看过就不再出现」应当是永久语义。清单与账本同目录，
# 一行一个 BV，只追加不回溯——账本被截断也不影响判重。定期清理留给以后（按行龄/行数）。
# 失效兜底：清单不存在 ⇒ 用账本全量兜底（_duty_seen_bvids 并集）；读失败 ⇒ 只告警不阻断。

_SEEN_INDEX_NAME = "seen-bvids.txt"


def _seen_index_file() -> Path:
    return _persona_home() / _SEEN_INDEX_NAME


class _SeenBvids:
    """已看 BV 的持久清单：内存集合 + (size, mtime) 文件签名，写盘时只追加磁盘还没有的。"""

    def __init__(self):
        self._set: set[str] = set()
        self._sig = None

    def _load(self) -> None:
        """从磁盘读入并与内存并集（签名没变就不读）。"""
        path = _seen_index_file()
        try:
            st = path.stat()
        except OSError:
            self._sig = None
            return  # 文件不存在：保留内存集合（可能是本轮刚记的，退出时统一落盘）
        sig = (st.st_size, int(st.st_mtime * 1000))
        if sig == self._sig:
            return
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError as e:
            logger.warning("已看清单读取失败（按账本兜底）：%s", e)
            self._sig = None
            return
        found = {ln.strip() for ln in text.splitlines() if _BV_FULL_RE.match(ln.strip())}
        self._set |= found  # 与内存并集：从别处（另一进程 / 手动）写进的 BV 不能丢掉
        self._sig = sig

    def invalidate(self) -> None:
        """手动失效（换家目录 / 测试隔离）：下次 get 必重新读盘。"""
        self._sig = None
        self._set = set()

    def get(self) -> set[str]:
        """当前已看集合的一份快照。每次都调 _load()，签名一致时不碰磁盘，变了就并集重读。"""
        self._load()
        return set(self._set)

    def ensure(self, events: list[dict]) -> bool:
        """把事件里出现的 BV 并进内存集合（不写盘）。返回是否真的有新增（调用方据此决定要不要 flush）。"""
        self._load()
        before = len(self._set)
        for ev in events or []:
            bv = ev.get("bvid") if isinstance(ev, dict) else None
            if isinstance(bv, str) and _BV_FULL_RE.match(bv):
                self._set.add(bv)
        return len(self._set) != before

    def flush(self) -> None:
        """把内存里磁盘还没有的 BV 追加写盘（失败只告警，不影响业务）。"""
        if not self._set:
            return
        path = _seen_index_file()
        on_disk: set[str] = set()
        try:
            if path.exists():
                on_disk = {ln.strip() for ln in
                           path.read_text(encoding="utf-8", errors="replace").splitlines()
                           if _BV_FULL_RE.match(ln.strip())}
        except OSError as e:
            logger.warning("已看清单读取失败（跳过本次补写）：%s", e)
            return
        fresh = sorted(bv for bv in self._set if bv not in on_disk)
        if not fresh:
            self._sig = None
            return
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            with open(path, "a", encoding="utf-8", newline="\n") as f:
                f.write("\n".join(fresh) + "\n")
            self._sig = None  # 下次 get() 重新读签名
        except OSError as e:
            logger.warning("已看清单写入失败（下次再试）：%s", e)


_seen_bvids = _SeenBvids()


def _duty_seen_bvids() -> set:
    """值班过滤用的「已看」集合 = 持久清单 ∪ 账本全量（全历史，不设时间窗）。

    顺手把内存里比磁盘新的 BV 追加落盘（失败只告警）——价值不高的是省一次写，
    代价很高的是「进程被强杀 ⇒ 本轮看过的全丢」，所以这里写穿透。
    """
    out = _seen_bvids.get() | _ledger_seen_bvids()
    if _seen_bvids.ensure([{"bvid": bv} for bv in out]):
        _seen_bvids.flush()
    return out


# ───────── 已回复目标判重（2026-10-29，配合 dsh-plugin/lib/replies.js repliedTargetsFromLedger）─────────
# 「同一评论只回一次，除非对方有新互动」：判重键 = 对方那条评论的 rpid（reply-out.parent）。
# 对方再发新话 = 新 rpid = 新互动，自然不在集合里；老 rpid 永远在集合里 ⇒ 永不重复回。
# 两层防线：账本（跨轮）+ 本进程内存（轮内，账本往往轮末才批量落盘）。

_session_replied_targets: set = set()  # {(bvid, parent_rpid)} 本 MCP 进程里成功回过的目标


def _replied_targets(window_days: int = 0) -> set:
    """账本里回过的目标评论 (bvid, parent_rpid) 集合；window_days=0 不限窗口（判重要宁多勿漏）。"""
    out: set = set()
    cutoff = 0.0
    if window_days and window_days > 0:
        cutoff = (datetime.now(timezone.utc) - timedelta(days=window_days)).timestamp()
    for ev in _ledger_cache.get_events():
        if ev.get("type") != "reply-out":
            continue
        if cutoff:
            try:
                t = datetime.fromisoformat(str(ev.get("t") or "").replace("Z", "+00:00")).timestamp()
            except Exception:
                t = None
            if t is not None and t < cutoff:
                continue
        bv = ev.get("bvid")
        try:
            parent = int(ev.get("parent"))
        except Exception:
            continue  # 没有目标 rpid 的残行没法判重
        if isinstance(bv, str) and bv:
            out.add((bv, parent))
    return out | _session_replied_targets


def _remember_replied_target(bvid: str, parent_rpid: int) -> None:
    """本轮刚回成功的目标记进进程内存（账本可能要等轮末才写，跨工具调用也得住）。"""
    if bvid and parent_rpid:
        _session_replied_targets.add((str(bvid), int(parent_rpid)))


@_gated_tool()
async def bili_feed(limit_up: int = 8, per_up: int = 3, only_new: bool = True) -> str:
    """
    一次拿到「最常访问」前 N 个关注 UP 主的最新投稿，并已按账本标好"看过/没看过"

    这是"拉内容源"的第一档首选：一次调用顶掉「bili_followings + N 次 bili_user_videos」。
    返回里 seen=True 的视频**直接丢**（账本里已经看过/赞过/评过/跳过过），别再花调用。

    Args:
        limit_up: 取前几个常看 UP 主，默认 8（上限 20）
        per_up: 每个 UP 主拉最新几条，默认 3（上限 5）
        only_new: True=只返回账本里没看过的（默认）；False=全返回并带 seen 标记

    Returns:
        videos（按发布时间倒序的候选，带 up/mid/seen）、ups（每个 UP 的新旧计数）、
        skippedSeen、failures（单个 UP 失败不影响其他人）
    """
    cred = get_cred()
    uid = str(cred.dedeuserid or "").strip()
    if not uid.isdigit():
        return _err("凭证里缺少 dedeuserid，无法拉关注池；请重新扫码登录")
    limit = max(1, min(int(limit_up or 8), _FEED_MAX_UPS))
    per = max(1, min(int(per_up or 3), _FEED_MAX_PER_UP))
    me = user.User(uid=int(uid), credential=cred)
    try:
        fol = await me.get_followings(pn=1, ps=limit, attention=True, order=user.OrderType.desc)
    except Exception as e:
        return _err(f"拉关注列表失败: {e}（可退回 bili_followings + bili_user_videos）")
    ups = [x for x in (fol.get("list") or []) if x.get("mid")]
    if not ups:
        return _ok({"success": True, "videos": [], "ups": [], "skippedSeen": 0, "failures": [],
                    "hint": "关注列表是空的（先关注几个 UP 主，或改用关键词搜索）"})
    seen = _duty_seen_bvids()
    sem = asyncio.Semaphore(_FEED_CONCURRENCY)

    async def pull(x):
        mid = int(x.get("mid"))
        name = str(x.get("uname") or "")
        async with sem:
            try:
                r = await user.User(uid=mid, credential=cred).get_videos(
                    pn=1, ps=per, order=user.VideoOrder.PUBDATE)
            except Exception as e:
                return {"mid": mid, "uname": name, "error": str(e)[:120], "videos": []}
        vlist = ((r.get("list") or {}).get("vlist")) or []
        out = []
        for it in vlist:
            bv = str(it.get("bvid") or "")
            out.append({
                "bvid": bv,
                "title": str(it.get("title") or ""),
                "play": it.get("play", 0),
                "comment": it.get("comment", 0),
                "created": it.get("created", 0),
                "publishedAt": _iso_local(it.get("created")),
                "length": str(it.get("length") or ""),
                "description": str(it.get("description") or "")[:100],
                "seen": bv in seen,
            })
        return {"mid": mid, "uname": name, "error": "", "videos": out}

    results = await asyncio.gather(*[pull(x) for x in ups])
    videos: list = []
    failures: list = []
    up_rows: list = []
    skipped = 0
    for r in results:
        if r.get("error"):
            failures.append({"mid": r["mid"], "uname": r["uname"], "error": r["error"]})
            continue
        fresh = [v for v in r["videos"] if not v["seen"]]
        skipped += len(r["videos"]) - len(fresh)
        up_rows.append({"mid": r["mid"], "uname": r["uname"], "new": len(fresh),
                        "seen": len(r["videos"]) - len(fresh), "total": len(r["videos"])})
        for v in (fresh if only_new else r["videos"]):
            v2 = dict(v)
            v2["up"] = r["uname"]
            v2["mid"] = r["mid"]
            videos.append(v2)
    videos.sort(key=lambda v: int(v.get("created") or 0), reverse=True)
    filtered_seen = filtered_avoid = 0
    if _is_duty_auto_filter():
        # 与搜索/热门同一条出口：元数据按 source="follow" 缓存（后续直接调 like/subtitle 也能补全 view），
        # 不看清单命中剔除并自动记 skip，轮内内存 + 全历史清单一起判重。
        videos, filtered_seen, filtered_avoid = await _filter_duty_videos(videos, "follow")
        new_per_mid: dict[int, int] = {}
        for v in videos:
            if v.get("mid"):
                new_per_mid[int(v["mid"])] = new_per_mid.get(int(v["mid"]), 0) + 1
        kept_rows = []
        for row in up_rows:
            new_n = new_per_mid.get(int(row["mid"]), 0)
            kept_rows.append({**row, "new": new_n,
                              "seen": row["total"] - new_n + (row["new"] - new_n)})
        up_rows = kept_rows
        skipped = sum(row["seen"] for row in up_rows) if only_new else 0
    out = {
        "success": True,
        "videos": videos,
        "ups": up_rows,
        "newVideos": sum(1 for v in videos if not v["seen"]),
        "skippedSeen": skipped,
        "failures": failures,
        "note": "seen=true 的别再看/别再评；只挑真正没看过的判",
    }
    if _is_duty_auto_filter():
        out["filteredSeenCount"] = filtered_seen
        out["filteredAvoidCount"] = filtered_avoid
    return _ok(out)


# ========== 值班轮工具 B：记账 / 报告（宿主写盘，模型不必碰文件编码） ==========
#
# 为什么要把「写账本 / 写报告」变成工具（计划 §16.5-2）：
#   模型现在用 pwsh here-string 手拼 JSONL / Markdown —— 2026-10-25 出过"一行塞两条 ⇒
#   当天配额全消失"的事故；2026-10-29 又为"控制台乱码"白烧了 2 次调用去回读校验。
#   工具化之后：t / round 由宿主补（模型不可能写错），字段按类型校验，重复条目直接拒，
#   UTF-8 一次写一行 —— 编码问题从"模型要小心"变成"结构上不可能"。

_LEDGER_REQUIRED = {
    "view": ("bvid",),
    "like": ("bvid",),
    "comment": ("bvid", "text"),
    "dynamic": ("text",),
    "skip": ("bvid", "reason"),
    "reply-out": ("bvid", "parent", "text"),
    "reply-scan": ("bvid", "decision"),
    "note": ("text",),
}
_LEDGER_MAX_EVENTS = 40


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _current_round_id() -> str:
    """本轮 round id：优先读宿主注入的 BILI_FENSHEN_ROUND_ID（与 prompt 里那个值同源），
    读不到再退 state.json.lastRunStartedAt（2026-10-29 之前它俩差 1s+，是双源 bug 的根源）。"""
    env_round = str(os.environ.get("BILI_FENSHEN_ROUND_ID") or "").strip()
    if env_round:
        return env_round
    st = _persona_read_json(_persona_home() / "state.json") or {}
    return str(st.get("lastRunStartedAt") or "")


def _validate_ledger_event(ev, idx: int, round_id: str):
    """单条事件校验 + 补 t/round。返回 (obj, error)。"""
    if not isinstance(ev, dict):
        return None, "不是对象"
    kind = str(ev.get("type") or "").strip()
    if kind not in _LEDGER_REQUIRED:
        return None, f"type 只允许 {'/'.join(_LEDGER_REQUIRED)}，收到 {kind or '空'}"
    for key in _LEDGER_REQUIRED[kind]:
        val = ev.get(key)
        if val is None or (isinstance(val, str) and not val.strip()):
            return None, f"{kind} 缺必填字段 {key}"
    bv = ev.get("bvid")
    if bv not in (None, "") and not _BV_FULL_RE.match(str(bv)):
        return None, f"bvid 格式不合法: {bv}"
    dup_reason = _duplicate_ledger_event(ev)  # 跨轮同一条同一动作的重复（如重试导致的重复点赞）
    if dup_reason:
        return None, dup_reason
    if kind == "reply-scan":
        decision = str(ev.get("decision") or "").strip()
        if decision not in ("posted", "skipped"):
            return None, "reply-scan.decision 只能是 posted / skipped"
        if decision == "posted" and ev.get("targetRpid") is None:
            return None, "reply-scan(decision=posted) 必须带 targetRpid"
    if kind == "reply-out":
        try:
            int(ev.get("parent"))
        except Exception:
            return None, "reply-out.parent 必须是对方评论 rpid（整数）"
    out = dict(ev)
    out.setdefault("t", _now_iso())
    if not out.get("round"):
        out["round"] = round_id
    return out, ""


def _duplicate_ledger_event(ev: dict) -> str:
    """账本级幂等判定：同一视频的 like/view（任意轮次）或同一文本的 comment 已存在 ⇒ 返回原因。

    为什么按语义而不是按 (round, type, bvid, text)：值班自动化后模型可能对同一次动作重试
    （已赞过一次、工具超时又调一次），按轮次键去重跨轮就会漏；like/view 同一视频只该有一条。
    只在轮内缓存已建立的进程里生效（有账本缓存才有代价）。
    """
    kind = str(ev.get("type") or "")
    bv = str(ev.get("bvid") or "")
    try:
        events = _ledger_cache.get_events()
    except Exception:
        return ""
    if kind == "like" and bv:
        return "账本里已有该视频的 like（同一视频只记一次）" if any(
            e.get("type") == "like" and e.get("bvid") == bv for e in events) else ""
    if kind == "view" and bv:
        return "账本里已有该视频的 view（同一视频只记一次）" if any(
            e.get("type") == "view" and e.get("bvid") == bv for e in events) else ""
    return ""


# ───────── 阻塞 I/O 的线程收敛（PLAN-2026-10-30 Task 2.2）─────────
# async 工具里的同步文件读写会卡住事件循环；统一封装成 sync helper，用 asyncio.to_thread 跑。


def _sync_read_text_file(path: Path) -> str:
    """整读一个小文本文件；不存在返回空串。"""
    return path.read_text(encoding="utf-8") if path.exists() else ""


def _sync_append_jsonl(path: Path, text: str) -> None:
    """追加一行（自动建父目录）；账本 / pending 等追加型文件共用。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "a", encoding="utf-8", newline="\n") as f:
        f.write(text)


def _sync_append_ledger(path: Path, lines: list) -> None:
    """账本批量追加：补上一行分隔符后写入（原逻辑原样搬进线程）。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    blob = "\n".join(lines) + "\n"
    if path.exists() and path.stat().st_size > 0:
        with open(path, "rb") as f:
            f.seek(-1, os.SEEK_END)
            tail = f.read(1)
        if tail not in (b"\n", b"\r"):
            blob = "\n" + blob
    with open(path, "a", encoding="utf-8", newline="\n") as f:
        f.write(blob)


def _sync_append_report(path: Path, head: str, sep: str, text: str) -> None:
    """日报整段追加（原逻辑原样搬进线程）。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "a", encoding="utf-8", newline="\n") as f:
        f.write(head + sep + text + "\n")


# ───────── 旁路自动记账（PLAN-2026-12-09-PROMPT-OFFLOAD Task 2.2）─────────

def _auto_append_ledger_sync(events: list[dict]) -> None:
    """同步版旁路写账本（供退出钩子直接调用；async 路径见 _auto_append_ledger）。"""
    if not _is_auto_ledger() or not events:
        return
    try:
        round_id = _current_round_id()
        if not round_id:
            logger.warning("旁路记账跳过：拿不到本轮 round id")
            return
        lines: list = []
        for idx, ev in enumerate(events):
            obj, why = _validate_ledger_event(ev, idx, round_id)
            if obj is None:
                logger.warning("旁路记账事件被拒（%s）：%s", why, ev)
                continue
            if "\ufffd" in json.dumps(obj, ensure_ascii=False):
                logger.warning("旁路记账跳过含 U+FFFD 的事件：%s", ev)
                continue
            lines.append(json.dumps(obj, ensure_ascii=False, separators=(",", ":")))
        if not lines:
            return
        _sync_append_ledger(_persona_home() / "ledger.jsonl", lines)
        _ledger_cache.invalidate()  # 同进程后续读立刻可见（绕过复用窗）
    except Exception as e:  # 记账失败绝不能影响业务工具的返回
        logger.warning("旁路记账失败（不影响业务）：%s", e)


async def _auto_append_ledger(events: list[dict]) -> None:
    """旁路写账本：校验补齐 t/round → 线程内追加；任何异常只告警，绝不外抛。

    写成功后把事件里的 BV 并进已看清单并立即落盘 —— 「动作/消费即入库」：
    只有真正进过账本的视频（看过/赞过/评过/回过的）才永久拦住，光是被列表曝光不算。
    """
    if not events:
        return
    await asyncio.to_thread(_auto_append_ledger_sync, events)
    if events:
        _seen_bvids.ensure(events)
        await asyncio.to_thread(_seen_bvids.flush)


async def _auto_record_view(bvid: str) -> None:
    """保底 view 事件：本轮首次"读过"某视频时自动记一条（已有 view 则跳过）。"""
    if not _is_auto_ledger() or bvid in _session_viewed_bvids:
        return
    _session_viewed_bvids.add(bvid)
    # 全量账本里已有该视频的 view（跨轮跟进回复的常见情形）⇒ 静默跳过，不触发冗余告警
    if bvid and any(e.get("type") == "view" and e.get("bvid") == bvid
                    for e in _ledger_cache.get_events()):
        _session_seen_bvids.add(bvid)
        return
    meta = _video_meta_cache.get(bvid, {})
    ev: dict = {"type": "view", "bvid": bvid}
    for key in ("title", "author", "views", "duration", "source"):
        val = meta.get(key)
        if val not in (None, ""):
            ev[key] = val
    await _auto_append_ledger([ev])
    _session_viewed_bvids.add(bvid)
    _session_seen_bvids.add(bvid)


def _match_avoid(item: dict, avoid_list: list[str]) -> str:
    """不看清单匹配（与原 index.js 的 avoidBlock 口径一致）；命中返回命中条目，否则空串。

    规则：BV 号完全相同（不区分大小写）/ UP 主名等于或包含 / 纯数字条目精确匹配 mid /
    标题包含该关键词（不区分大小写）。
    """
    if not avoid_list or not isinstance(item, dict):
        return ""
    bvid = str(item.get("bvid") or "").strip().lower()
    title = str(item.get("title") or "").lower()
    author = str(item.get("author") or item.get("up") or item.get("uname") or "").strip().lower()
    mid = str(item.get("mid") or item.get("uid") or "").strip()
    for entry in avoid_list:
        key = entry.strip()
        low = key.lower()
        if bvid and low == bvid:
            return key
        if key.isdigit():
            if mid and key == mid:
                return key
            continue
        if author and (low == author or low in author or author in low):
            return key
        if title and low in title:
            return key
    return ""


async def _filter_duty_videos(videos: list[dict], source: str) -> tuple[list[dict], int, int]:
    """读工具统一出口：缓存元数据 →（值班过滤开启时）剔除已看过的与不看清单命中的。

    返回 (保留列表, 已看过剔除数, 不看清单剔除数)。不看清单命中的视频自动记一条 skip 事件。
    """
    items = [v for v in (videos or []) if isinstance(v, dict)]
    for v in items:
        _cache_video_meta(v, source)
    if not _is_duty_auto_filter():
        return items, 0, 0
    if not items:
        return items, 0, 0
    # 全历史：持久清单 ∪ 账本全量 ∪ 本轮内存（用户口径：看过的视频一开始就不要再出现）
    seen = _duty_seen_bvids() | _session_seen_bvids
    avoid_list = _load_avoid_list()
    returned: set[str] = set()  # 本次返回过的 BV：分页重复 / 跨源重复只留一条
    kept: list = []
    filtered_seen = 0
    filtered_avoid = 0
    filtered_dup = 0
    skip_events: list[dict] = []
    for v in items:
        bv = str(v.get("bvid") or "")
        if bv and bv in seen:
            filtered_seen += 1
            _seen_bvids.ensure([{"bvid": bv}])  # 账本/清单判为看过的，顺手并进内存（退出统一落盘）
            continue
        if bv and bv in returned:
            filtered_dup += 1
            continue
        hit = _match_avoid(v, avoid_list)
        if hit:
            filtered_avoid += 1
            if _is_auto_ledger() and bv and bv not in _session_skipped_bvids:
                skip_events.append({
                    "type": "skip", "bvid": bv,
                    "title": str(v.get("title") or ""),
                    "author": str(v.get("author") or v.get("up") or ""),
                    "reason": f"不看清单：{hit}",
                })
                _session_skipped_bvids.add(bv)
                _session_seen_bvids.add(bv)
            continue
        if bv:
            returned.add(bv)
        kept.append(v)
    if skip_events:
        await _auto_append_ledger(skip_events)
    if filtered_dup:
        logger.debug("列表内重复 BV 已去重 %d 条（source=%s）", filtered_dup, source)
    return kept, filtered_seen, filtered_avoid


async def _filter_nested_video_lists(node, source: str):
    """递归过滤「每周必看」这类嵌套返回里所有带 bvid 的列表项。

    该接口不同版本返回层数不一（期数列表 / 视频列表 / {list:[…]}），这里只改列表成员、
    其余结构原样保留；非视频对象原样透传，保证模型仍能看到期数等元信息。
    """
    if isinstance(node, list):
        with_bvid = [x for x in node if isinstance(x, dict) and x.get("bvid")]
        kept_ids: set = set()
        if with_bvid:
            kept, _, _ = await _filter_duty_videos(with_bvid, source)
            kept_ids = {id(x) for x in kept}
        out = []
        for x in node:
            if isinstance(x, dict) and x.get("bvid"):
                if id(x) in kept_ids:
                    out.append(x)
            elif isinstance(x, (list, dict)):
                out.append(await _filter_nested_video_lists(x, source))
            else:
                out.append(x)
        return out
    if isinstance(node, dict):
        return {k: (await _filter_nested_video_lists(v, source) if isinstance(v, (list, dict)) else v)
                for k, v in node.items()}
    return node


def _flush_auto_reply_scans() -> None:
    """退出钩子：补记"扫过热评但没接话"的 reply-scan(skipped)，并把已看清单落盘。"""
    try:
        _seen_bvids.ensure(_ledger_cache.get_events())
        _seen_bvids.flush()
    except Exception as e:  # 落盘失败不能挡住后面的 reply-scan 兜底
        logger.warning("已看清单落盘失败：%s", e)
    if not _is_auto_ledger() or not _session_scanned_comments:
        return
    pending = [(bv, cands) for bv, cands in _session_scanned_comments.items()
               if bv not in _session_proactive_posted and bv not in _session_skipped_bvids]
    if not pending:
        return
    events = [{"type": "reply-scan", "bvid": bv, "candidates": (cands or [])[:3],
               "decision": "skipped", "reason": "auto-scanned"} for bv, cands in pending]
    _auto_append_ledger_sync(events)


def _flush_seen_index() -> None:
    """进程退出兜底：把内存已看集合落盘（非值班模式也生效，保证"看过"跨进程记住）。"""
    try:
        _seen_bvids.flush()
    except Exception as e:  # 退出钩子绝不抛
        logger.warning("已看清单落盘失败：%s", e)


atexit.register(_flush_auto_reply_scans)
atexit.register(_flush_seen_index)


@_gated_tool()
async def bili_ledger_append(events: list[dict], venue: str = "普通区") -> str:
    """
    把本轮动作一次性追加进账本（宿主补 t/round、校验字段、去重、UTF-8 落盘）

    **首选这个，不要用 pwsh 手写 ledger.jsonl**。每条事件的 `t` 和 `round` 缺省由宿主补，
    你只需要写业务字段。被拒的条目看 rejected 里的 reason 改完再发（不要重试同一条）。

    Args:
        events: 事件数组，每个对象带 type 与必填字段。例：
            [{"type":"view","bvid":"BV1xx","title":"…","author":"…","views":123,"duration":892,"source":"follow","grade":"worth"},
             {"type":"comment","bvid":"BV1xx","text":"正文","rpid":318480352401},
             {"type":"reply-scan","bvid":"BV1xx","candidates":[],"decision":"skipped","reason":"热评全在站队"}]
        venue: 剧场档（普通区/生态区/AI话题区）：本批评论/接话落在哪类视频，缺省补进 comment/reply-out 事件

    Returns:
        written（写入条数）、rejected（[{index,reason}]）、round（本轮 round id）
    """
    if not isinstance(events, list) or not events:
        return _err("events 必须是非空数组（一次可传多条，别再一行塞两个对象）")
    if len(events) > _LEDGER_MAX_EVENTS:
        return _err(f"一次最多 {_LEDGER_MAX_EVENTS} 条（收到 {len(events)}）")
    round_id = _current_round_id()
    if not round_id:
        return _err("读不到本轮 round id（state.json 缺 lastRunStartedAt）；退回直接写文件")
    existing = await asyncio.to_thread(_ledger_read_events, 800)
    seen_keys = {(e.get("round"), e.get("type"), e.get("bvid"), e.get("text")) for e in existing}
    path = _persona_home() / "ledger.jsonl"
    lines: list = []
    rejected: list = []
    for idx, ev in enumerate(events):
        obj, why = _validate_ledger_event(ev, idx, round_id)
        if obj is None:
            rejected.append({"index": idx, "reason": why})
            continue
        # 剧场档落账（Task 3.1）：comment / reply-out 事件缺省补 venue（事件里显式给了就以事件为准）
        if obj.get("type") in ("comment", "reply-out") and str(venue or "").strip():
            obj.setdefault("venue", str(venue).strip())
        if "\ufffd" in json.dumps(obj, ensure_ascii=False):
            rejected.append({"index": idx, "reason": "文本里有 U+FFFD（编码坏了），重发一次"})
            continue
        key = (obj.get("round"), obj.get("type"), obj.get("bvid"), obj.get("text"))
        if key in seen_keys:
            rejected.append({"index": idx, "reason": "重复条目（账本里已有同 round/type/bvid/text）"})
            continue
        seen_keys.add(key)
        lines.append(json.dumps(obj, ensure_ascii=False, separators=(",", ":")))
    if not lines:
        return _ok({"success": False, "written": 0, "rejected": rejected, "round": round_id,
                    "error": "没有一条通过校验，账本未改动"})
    try:
        await asyncio.to_thread(_sync_append_ledger, path, lines)
        _ledger_cache.invalidate()  # 同进程后续读立刻可见（绕过 2 秒复用窗）
        _seen_bvids.ensure([json.loads(ln) for ln in lines])  # 只更新内存，写盘由 exit 钩子统一做
    except Exception as e:
        return _err(f"账本写入失败: {e}")
    return _ok({"success": True, "written": len(lines), "rejected": rejected, "round": round_id,
                "path": str(path)})


_REPORT_HEADING_RE = re.compile(
    r"^##\s+.*?round\s*id\s*[:：]?\s*([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z)", re.I | re.M)


@_gated_tool()
async def bili_report_append(markdown: str) -> str:
    """
    把本轮报告整段追加到 out/<今天>.md（宿主校验标题里的 round id，重复提交会被拒）

    **首选这个，不要用 pwsh 手拼 Markdown**。标题必须是 `## <时段>轮（round id <ISO>）`，
    否则宿主回填/控制台对不上账。同一个 round id 已经写过一次 ⇒ 拒绝（防止重复追加）。

    Args:
        markdown: 本轮报告全文（从 `## …轮（round id …）` 开始，到本轮总结行为止）

    Returns:
        file、bytes、roundId
    """
    text = (markdown or "").strip("\n")
    if not text.strip():
        return _err("markdown 不能为空")
    if len(text) > 20000:
        return _err(f"单轮报告超长（{len(text)} > 20000 字）；分段发或精简")
    if "\ufffd" in text:
        return _err("文本里有 U+FFFD（编码坏了）；重发一次，别手抄")
    first = next((ln for ln in text.splitlines() if ln.strip()), "")
    if not first.startswith("## "):
        return _err("第一行必须是 `## <时段>轮（round id <ISO>）`（否则控制台对不上账）")
    hit = _REPORT_HEADING_RE.search(text)
    if not hit:
        return _err("找不到 round id：标题要写成 `## 凌晨轮（round id 2026-10-28T16:07:49.108Z）`（只写时段名+round id，别写「第三轮」这种全局编号）")
    round_id = hit.group(1)
    home = _persona_home()
    day = datetime.now().astimezone().strftime("%Y-%m-%d")
    path = home / "out" / f"{day}.md"
    try:
        old = await asyncio.to_thread(_sync_read_text_file, path)
    except Exception as e:
        return _err(f"报告写入失败: {e}")
    if round_id in old:
        return _ok({"success": False, "code": "DUPLICATE_ROUND", "error": f"这一轮（{round_id}）已经写进报告了，别重复追加",
                    "file": str(path), "roundId": round_id})
    head = "" if old else f"# {day}\n\n"
    sep = "" if not old or old.endswith("\n\n") else ("\n" if old.endswith("\n") else "\n\n")
    try:
        await asyncio.to_thread(_sync_append_report, path, head, sep, text)
    except Exception as e:
        return _err(f"报告写入失败: {e}")
    return _ok({"success": True, "file": str(path), "roundId": round_id,
                "bytes": len((head + sep + text + "\n").encode("utf-8")),
                "message": "报告已追加；账本用 bili_ledger_append 写"})


# ========== Tool: 见闻正文按需取用（C3 生成期通道 · 路径 A / W6-1） ==========
#
# 为什么要有这个工具（计划 §2.2/§2.5/§5.6/§8.3）：
#   候选视频是子进程「拉内容源」之后才出现的，而 argv 里的 prompt 在 spawn 前就定死了；
#   所以见闻只能「索引常驻、正文按需读」：模型看见视频标题/字幕/热评之后，再调本工具命中正文，
#   不占 argv 24k 硬线 —— 这正是酒馆（世界书全在编译期）做不到的「生成期世界书」。
# 三条纪律：
#   1. 中文**子串匹配**（NFKC 全角半角归一 + casefold 大小写不敏感），**绝不做整词边界** ——
#      酒馆官方自己说 match whole words 对中日文有害（中文没有空格分词）；
#   2. 排序 直命中（keys 命中数多）> 今天未用 > 索引顺序；今天用过只降权不淘汰；
#      预算 C3：≤2 条、总正文 ≤600 字，超了截断并标 truncated；
#   3. 纯读、不联网；任何异常（卡坏/目录缺失/正文缺失）都**静默降级**成 ok:false，绝不抛。

_PERSONA_LORE_MAX_ITEMS = 2
_PERSONA_LORE_MAX_CHARS = 600
_PERSONA_LORE_NO_HIT = "没有命中的见闻（这很正常，别硬凑）"
_PERSONA_LORE_HINT = "见闻是这个号自己的经历；用得上就借一句细节或一个角度，别整段复述、别当外部事实讲"


def _persona_read_json(path):
    """只读 JSON：读不到/坏 JSON/顶层不是对象都返回 None（人设工具一律按「缺失即降级」处理）。"""
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else None
    except Exception:
        return None


_RUNTIME_SPEC = "bili-fenshen.persona-runtime/v1"


def _persona_runtime_file() -> Path:
    """JS 导出的运行时文件：<家目录>/persona/persona-runtime.json（设计 §6.1）。"""
    return _persona_home() / "persona" / "persona-runtime.json"


def _persona_runtime_export():
    """读 JS 导出的 persona-runtime.json（Python 侧唯一人设真源）。

    返回 (doc|None, 原因)。缺失 / 坏 JSON / spec 不符 / 卡或库文件在导出后又被改过，
    一律返回 None + 人话原因 —— 调用方必须显式报错，**不再回落 whale**
    （P0-6：旧实现的 JS→中性、Python→whale 是两套行为，坏卡时用户看到的是另一张卡）。
    """
    file = _persona_runtime_file()
    if not file.exists():
        return None, f"人设导出缺失：{file}（请先在控制台保存一次人设）"
    try:
        with open(file, encoding="utf-8") as f:
            data = json.load(f)
    except (json.JSONDecodeError, OSError, UnicodeDecodeError) as e:
        return None, f"人设导出读不到：{type(e).__name__}: {e}"
    if not isinstance(data, dict) or data.get("spec") != _RUNTIME_SPEC:
        return None, f"人设导出格式不匹配：{data.get('spec') if isinstance(data, dict) else '（非对象）'}"
    files = data.get("files") if isinstance(data.get("files"), dict) else {}
    for role in ("card", "bank"):
        entry = files.get(role)
        if not isinstance(entry, dict) or not entry.get("path"):
            continue
        path = Path(str(entry["path"]))
        try:
            mtime_ms = path.stat().st_mtime * 1000.0
        except OSError:
            return None, f"人设导出已过期：{role} 文件缺失（{path}），请在控制台重新导出"
        try:
            recorded = float(entry.get("mtimeMs"))
        except (TypeError, ValueError):
            recorded = 0.0
        if recorded and mtime_ms > recorded + 1:
            return None, f"人设导出已过期：{role} 文件已更新（{path}），请在控制台重新导出"
    card = data.get("card")
    source = data.get("source") if isinstance(data.get("source"), dict) else {}
    if not isinstance(card, dict) or not isinstance(card.get("loreIndex"), list):
        return None, "人设导出缺少 card.loreIndex"
    if not source.get("assetsDir"):
        return None, "人设导出缺少 source.assetsDir"
    return data, ""


def _persona_lore_norm(text) -> str:
    """子串匹配前的归一：NFKC（全角→半角） + casefold（大小写不敏感）。中文本身不受影响。"""
    return unicodedata.normalize("NFKC", str(text or "")).casefold()


def _persona_lore_strip_front_matter(text: str) -> str:
    """剥掉见闻 md 的 YAML front-matter（仅当首行是 --- 且后面有闭合行）。"""
    raw = str(text or "").lstrip("\ufeff")
    lines = raw.splitlines()
    if not lines or lines[0].strip() != "---":
        return raw.strip()
    for i in range(1, len(lines)):
        if lines[i].strip() in ("---", "..."):
            return "\n".join(lines[i + 1:]).strip()
    return raw.strip()  # 没有闭合行：当正文就是全部（宁可多给，也别把正文吞掉）


def _persona_lore_used_today(lore_used, lore_id: str, now=None) -> bool:
    """state.loreUsed[id] 是不是「今天」。时间戳按**本地时区**判日；非 ISO 串退回前 10 位比较。"""
    at = lore_used.get(lore_id) if isinstance(lore_used, dict) else None
    if not isinstance(at, str) or not at.strip():
        return False
    now = now or datetime.now().astimezone()
    raw = at.strip()
    try:
        stamp = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        return raw[:10] == now.strftime("%Y-%m-%d")
    if stamp.tzinfo is not None:
        stamp = stamp.astimezone(now.tzinfo) if now.tzinfo is not None else stamp.astimezone()
    return stamp.strftime("%Y-%m-%d") == now.strftime("%Y-%m-%d")


def _persona_lore_degrade(reason: str) -> dict:
    return {"ok": False, "matched": [], "total": 0, "note": f"见闻库暂时不可用：{reason}"}


def _persona_lore_match(keyword, card, state=None, assets_dir=None, now=None) -> dict:
    """W6-1 核心（纯函数，可单测）：子串命中 → 冷却降权 → 取正文，≤2 条 ≤600 字。

    参数：keyword 现场关键词（标题 + 字幕要点 + 热评关键词）；card 人设卡；state 今日状态（读 loreUsed）；
         assets_dir 资产根（preset = 插件 prompts/persona，file = <家目录>/persona）；now 注入时钟（测试用）。
    返回 {ok, matched:[{id,oneLine,usedToday,body,chars,truncated}], total, note}；total = 命中总条数（截断前）。
    任何异常都返回 ok:false 的降级体，绝不抛（C3 纪律：失败必须静默降级）。
    """
    try:
        if not isinstance(card, dict) or not isinstance(card.get("loreIndex"), list):
            return _persona_lore_degrade("人设卡缺失或没有 loreIndex")
        if not assets_dir:
            return _persona_lore_degrade("见闻目录未知")
        assets = Path(assets_dir)
        if not assets.is_dir():
            return _persona_lore_degrade(f"见闻目录缺失：{assets}")
        lore_used = state.get("loreUsed") if isinstance(state, dict) else None
        needle = _persona_lore_norm(keyword)

        hits = []
        for order, entry in enumerate(card["loreIndex"]):
            if not isinstance(entry, dict):
                continue
            # 控制台「删」是软删除（disabled:true，卡里留着可恢复）——编译侧 resolveLoreIndex 已跳过，
            # 这里也必须跳过，否则被删的见闻 prompt 里不出现、却仍能被工具按关键词取到正文。
            if entry.get("disabled") is True:
                continue
            lore_id = str(entry.get("id") or "").strip()
            if not lore_id:
                continue
            keys = [str(k).strip() for k in (entry.get("keys") or []) if str(k).strip()]
            # 子串匹配：normalize(键) 出现在 normalize(关键词) 里即命中；不做整词边界
            hit_count = sum(1 for k in keys if _persona_lore_norm(k) and _persona_lore_norm(k) in needle)
            if not hit_count:
                continue
            hits.append({
                "id": lore_id,
                "oneLine": str(entry.get("oneLine") or "").strip(),
                "usedToday": _persona_lore_used_today(lore_used, lore_id, now),
                "_hitCount": hit_count,
                "_order": order,
            })
        if not hits:
            return {"ok": True, "matched": [], "total": 0, "note": _PERSONA_LORE_NO_HIT}

        # 排序：直命中（keys 命中数多）> 今天未用 > 索引顺序（今天用过只降权、仍可返回）
        hits.sort(key=lambda h: (-h["_hitCount"], h["usedToday"], h["_order"]))

        matched = []
        remaining = _PERSONA_LORE_MAX_CHARS
        capped = False
        for hit in hits[:_PERSONA_LORE_MAX_ITEMS]:
            if remaining <= 0:
                capped = True
                break
            body_file = assets / "lore" / f"{hit['id']}.md"
            try:
                raw = body_file.read_text(encoding="utf-8")
            except FileNotFoundError:
                return _persona_lore_degrade(f"见闻正文缺失：{body_file}")
            body = _persona_lore_strip_front_matter(raw)
            if not body:
                return _persona_lore_degrade(f"见闻正文为空：{body_file}")
            truncated = False
            if len(body) > remaining:
                # 留 1 字给省略号，保证总正文严格 ≤600 字
                body = body[: max(remaining - 1, 0)] + "…" if remaining >= 2 else "…"
                truncated = capped = True
            remaining -= len(body)
            matched.append({
                "id": hit["id"],
                "oneLine": hit["oneLine"],
                "usedToday": hit["usedToday"],
                "body": body,
                "chars": len(body),
                "truncated": truncated,
            })

        note = _PERSONA_LORE_HINT
        if len(hits) > len(matched) or capped:
            note += f"；命中 {len(hits)} 条，按相关度与冷却只给了 {len(matched)} 条（C3 预算 ≤2 条 ≤600 字）"
        return {"ok": True, "matched": matched, "total": len(hits), "note": note}
    except Exception as e:  # 兜底：工具自身出 bug 也只降级，不阻断本轮
        return _persona_lore_degrade(f"{type(e).__name__}: {e}")


@_gated_tool()
async def bili_persona_lore(keyword: str) -> str:
    """
    按现场关键词取最多 2 条「见闻正文」（生成期世界书：看见视频/热评之后再决定用哪条）。

    只在**准备写评论/回复/动态**、且标题或热评让你想起「我好像有类似经历」时调用一次；
    纯本地只读、不联网。

    Args:
        keyword: 现场关键词（把视频标题 + 字幕要点 + 热评关键词拼起来最准，如"无畏契约 上分 残局"）

    Returns:
        JSON：{ok, matched:[{id, oneLine, usedToday, body, chars, truncated}], total, note}
        - 命中：matched 最多 2 条、总正文 ≤600 字；usedToday=true 表示今天已经用过（可返回但该换一条）；
        - 没命中：matched 为空（这很正常，别硬凑，也别凭印象编细节）；
        - 见闻库不可用：ok=false、matched 为空 → 本轮照常进行，别重试；
        - 人设导出缺失/过期：{success:false, error} → 请主人在控制台保存/重新导出人设，本轮照常进行。
    """
    try:
        keyword = str(keyword or "")
        export, why = _persona_runtime_export()
        if export is None:
            # 设计 §6.2：导出缺失/过期必须显式报错，绝不悄悄回落另一张卡。
            return _err(why)
        source = export.get("source") or {}
        state = _persona_read_json(_persona_home() / "persona" / "state.json") or {}
        return _ok(_persona_lore_match(keyword, export.get("card"), state, source.get("assetsDir")))
    except Exception as e:  # 兜底：C3 通道失败必须静默降级，绝不阻断本轮
        logger.warning("见闻库不可用（静默降级）：%s", e)
        return _ok(_persona_lore_degrade(f"{type(e).__name__}: {e}"))


# ========== Tool: 人设沉淀便签（批次 2：只采集，不自动入库；人工在控制台「候选」页复核） ==========

def _persona_pending_file() -> Path:
    """growth-pending.jsonl 的路径：<家目录>/persona/。家目录解析统一复用 _persona_home()（单源，避免口径漂移）。"""
    return _persona_home() / "persona" / "growth-pending.jsonl"

_CORPUS_FORMS = {"reaction", "question", "experience", "meme", "detail", "rant"}


@_gated_tool()
async def bili_persona_note(
    kind: str,
    form: str = "",
    text: str = "",
    origin: str = "self",
    source: str = "",
    originalText: str = "",
    id: str = "",
    keys: list[str] | None = None,
    oneLine: str = "",
    body: str = "",
) -> str:
    """
    把值得沉淀的素材提交为「采集便签」。批次 2 起**只落 pending，不自动入库**；
    主人会在控制台「候选」页人工复核（接受后才进语料库/见闻库）。

    两种用法：
    - kind="corpus"：沉淀一句语料（自己说过且想再用的话用 origin="self"；
      社区都在用的公共梗用 origin="community" 并写明 source，**且必须带 originalText（原帖热评原文）**；
      **别人评论的原句绝对不许提交**）
    - kind="lore"：沉淀一条见闻（这个号的生活碎片，如"照着做菜视频煮翻车了"；
      只能编角色的生活细节，不许出现可被当真的现实事实）

    Args:
        kind: 'corpus'（语料）或 'lore'（见闻）
        form: corpus 必填：reaction/question/experience/meme/detail/rant 六桶之一
        text: corpus 必填：语料原文（≤100 字）
        origin: corpus 用：'self'（自己发过的，宿主会跟账本对账）或 'community'（公共梗，≤30 字）
        source: 来源说明（community 必填；self 可写互动情况，如"被赞 5 次"）
        originalText: **corpus/community 必填**：原帖热评原文（宿主用它做"与原帖"改写检查；缺了会被拒）
        id: lore 可选：见闻 id（字母数字-连字符；缺了宿主生成）
        keys: lore 必填：触发词列表（命中这些词时才读正文）
        oneLine: lore 必填：一行摘要（≤40 字，会常驻 prompt）
        body: lore 可选：正文（≤600 字，不注入，命中后才读）

    Returns:
        提交回执 JSON
    """
    pending = _persona_pending_file()
    try:
        existing = await asyncio.to_thread(_sync_read_text_file, pending)
        existing = [ln for ln in existing.split("\n") if ln.strip()]
    except Exception as e:
        return _err(f"候选文件读不了: {e}")

    same_kind = 0
    try:
        for ln in existing:
            obj = json.loads(ln)
            if obj.get("kind") == kind:
                same_kind += 1
    except Exception:
        same_kind = 0
    if same_kind >= 5:
        return _err(f"{kind} 候选已积压 {same_kind} 条（待控制台人工复核后再交）；沉淀是可选动作，这轮交够了")

    entry: dict = {"kind": kind, "pendingAt": __import__("datetime").datetime.now().astimezone().isoformat()}

    if kind == "corpus":
        text = (text or "").strip()
        if form not in _CORPUS_FORMS:
            return _err(f"form 必须是 {'/'.join(sorted(_CORPUS_FORMS))} 之一，收到: {form or '空'}")
        if not text:
            return _err("text 不能为空")
        if len(text) > 100:
            return _err(f"text 超长（{len(text)} > 100 字）")
        if origin not in ("self", "community"):
            return _err(f"origin 只允许 self/community，收到: {origin}")
        if origin == "community" and len(text) > 30:
            return _err(f"公共梗应 ≤30 字（当前 {len(text)}），太长说明不是梗，是自己写的——用 origin=self 或别交")
        if origin == "community" and not (source or "").strip():
            return _err("公共梗必须写 source（出处性质）")
        original_text = (originalText or "").strip()
        if origin == "community" and not original_text:
            # W2-3 的入库闸门要求 community 能跑「与原帖」改写检查；工具层先拦，免得宿主质检时才拒
            return _ok({"ok": False, "code": "NEED_ORIGINAL_TEXT", "error": "community 语料必须附原帖原文"})
        entry.update({"form": form, "text": text, "origin": origin, "source": (source or "").strip()})
        if original_text:
            entry["originalText"] = original_text
    elif kind == "lore":
        kid = (id or "").strip()
        if kid and not all(ch.isalnum() or ch in "-_" for ch in kid):
            return _err(f"id 只允许字母数字下划线连字符: {kid}")
        k = [str(x).strip() for x in (keys or []) if str(x).strip()]
        if not k:
            return _err("keys 不能为空（触发词，命中才读正文）")
        oneLine = (oneLine or "").strip()
        if not oneLine:
            return _err("oneLine 不能为空（一行摘要，会常驻 prompt）")
        if len(oneLine) > 40:
            return _err(f"oneLine 超长（{len(oneLine)} > 40 字）")
        if len((body or "").strip()) > 600:
            return _err(f"正文超长（{len(body.strip())} > 600 字）")
        entry.update({"id": kid, "keys": k, "oneLine": oneLine, "body": (body or "").strip()})
    else:
        return _err(f"kind 只允许 corpus/lore，收到: {kind or '空'}")

    try:
        await asyncio.to_thread(
            _sync_append_jsonl, pending, json.dumps(entry, ensure_ascii=False) + "\n")
    except Exception as e:
        return _err(f"候选写盘失败: {e}")

    return _ok({
        "success": True,
        "message": "已提交候选，待宿主质检入库（过审先进候选区，每天限量自动转正）",
        "kind": kind,
        "pending_of_kind": same_kind + 1,
    })


# ========== 启动 ==========

if __name__ == "__main__":
    mcp.run(transport="stdio")
