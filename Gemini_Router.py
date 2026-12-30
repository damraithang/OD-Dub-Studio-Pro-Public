# Language: Python 3.10+ | File: Gemini_Router.py
# Dependencies:
# - gemini-webapi (watch for __Secure-1PSIDTS rotation; auto-refresh runs in background)
# - playwright (requires 'python -m playwright install chromium' for manual login capture)
# - fastapi & uvicorn (serves OpenAI-compatible /v1/chat/completions endpoint)

import argparse
import asyncio
import base64
from contextlib import asynccontextmanager, ExitStack
from datetime import datetime, timezone
import enum
import json
import os
from pathlib import Path
import random
import re
import shutil
import sys
import tempfile
import threading
import time
from typing import Any, Dict, List, Optional, Tuple, Union
import uuid

# Python 3.10 compatibility shim for enum.StrEnum (required by gemini-webapi 2.0.0)
if not hasattr(enum, "StrEnum"):
    class _StrEnum(str, enum.Enum):
        def __str__(self) -> str:
            return str(self.value)

        def __format__(self, format_spec: str) -> str:
            return str.__format__(str(self.value), format_spec)

    enum.StrEnum = _StrEnum

# Force UTF-8 on Windows standard streams
if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
if hasattr(sys.stderr, "reconfigure"):
    try:
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

APP_ROOT = Path(__file__).resolve().parent
os.environ.setdefault("GEMINI_COOKIE_PATH", str(APP_ROOT / "projects" / "gemini_cookie_cache"))

# Strip IDE Node inspector/bootloader env vars so Playwright's internal Node driver never attaches a debugger
for _dbg_env in ("NODE_OPTIONS", "NODE_INSPECT", "VSCODE_INSPECTOR_OPTIONS", "ELECTRON_RUN_AS_NODE"):
    os.environ.pop(_dbg_env, None)

from curl_cffi.requests import AsyncSession as CurlAsyncSession, Cookies as CurlCookies
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from gemini_webapi import GeminiClient
from gemini_webapi.constants import AccountStatus, Endpoint, Headers, Model
from gemini_webapi.exceptions import (
    APIError,
    AuthError,
    GeminiError,
    ModelInvalid,
    TemporarilyBlocked,
    TimeoutError as GeminiTimeoutError,
    UsageLimitExceeded,
)
from gemini_webapi.utils.rotate_1psidts import _extract_cookie_value, _get_cookie_cache_dir, rotate_1psidts, save_cookies
from playwright.async_api import async_playwright
from pydantic import BaseModel
import uvicorn

DEFAULT_ACCOUNTS_FILE = APP_ROOT / "projects" / "gemini_accounts_pool.json"
LEGACY_ACCOUNTS_FILE = APP_ROOT / "accounts_pool.json"

VALID_MODEL_NAMES = {m.model_name for m in Model}
UNAVAILABLE_ACCOUNT_STATUSES = {
    AccountStatus.UNAUTHENTICATED,
    AccountStatus.ACCOUNT_REJECTED,
    AccountStatus.LOCATION_REJECTED,
    AccountStatus.ACCOUNT_REJECTED_BY_GUARDIAN,
    AccountStatus.GUARDIAN_APPROVAL_REQUIRED,
}


def resolve_accounts_file(cli_path: Optional[str] = None) -> Path:
    raw = cli_path or os.environ.get("GEMINI_ROUTER_ACCOUNTS_FILE")
    if raw:
        return Path(raw).expanduser().resolve()
    return DEFAULT_ACCOUNTS_FILE


def get_usage_stats_file() -> Path:
    return ACCOUNTS_FILE.parent / "gemini_usage_stats.json"


LOW_QUOTA_PAUSE_PCT = 30.0


def _local_date_key() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def _parse_iso_utc_ts(iso_str: Optional[str]) -> float:
    if not iso_str or not isinstance(iso_str, str):
        return 0.0
    try:
        clean = re.sub(r"\.(\d{6})\d+", r".\1", iso_str.strip())
        if clean.endswith("Z"):
            clean = clean[:-1] + "+00:00"
        return datetime.fromisoformat(clean).timestamp()
    except Exception:
        return 0.0


def _extract_balanced_json_object(text: str, start_brace: int) -> Optional[str]:
    if start_brace < 0 or start_brace >= len(text) or text[start_brace] != "{":
        return None
    depth = 0
    in_string = False
    escaped = False
    for idx in range(start_brace, len(text)):
        ch = text[idx]
        if in_string:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_string = False
            continue
        if ch == '"':
            in_string = True
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return text[start_brace : idx + 1]
    return None


def extract_get_usage_info(html: str) -> Optional[Dict[str, Any]]:
    if not html or "getUsageInfo" not in html:
        return None
    candidates: List[str] = []
    combined_chunks: List[str] = []
    for m in re.finditer(r"<script[^>]+data-bg3-relay-preload[^>]*>(.*?)</script>", html, re.S):
        raw_script = m.group(1).strip()
        if not raw_script:
            continue
        try:
            outer = json.loads(raw_script)
            for ev in outer.get("events") or []:
                ch = ev.get("chunk")
                if isinstance(ch, str):
                    combined_chunks.append(ch)
        except Exception:
            pass
    if combined_chunks:
        candidates.append("".join(combined_chunks))
    candidates.append(html.replace('\\"', '"'))

    best_partial: Optional[Dict[str, Any]] = None
    for blob in candidates:
        for m in re.finditer(r'"getUsageInfo"\s*:\s*\{', blob):
            brace_idx = blob.find("{", m.start())
            obj_str = _extract_balanced_json_object(blob, brace_idx)
            if not obj_str:
                continue
            try:
                parsed = json.loads(obj_str)
            except Exception:
                continue
            if not isinstance(parsed, dict) or not isinstance(parsed.get("pools"), list):
                continue
            has_pct = any(isinstance(p, dict) and ("percentageUsed" in p) for p in parsed["pools"])
            if parsed.get("subscriptionTier") or has_pct:
                return parsed
            if best_partial is None:
                best_partial = parsed
    return best_partial


def _normalize_pool_quota(pool_entry: Dict[str, Any], known_totals: Dict[str, int]) -> Dict[str, Any]:
    pool_type = str(pool_entry.get("poolType") or "").strip()
    raw_rem = pool_entry.get("remainingCredits")
    try:
        rem_credits = max(0, int(float(raw_rem))) if raw_rem is not None else 0
    except Exception:
        rem_credits = 0

    pct_used_raw = pool_entry.get("percentageUsed")
    has_pct = isinstance(pct_used_raw, (int, float))
    used_fraction = min(1.0, max(0.0, float(pct_used_raw))) if has_pct else (1.0 if rem_credits == 0 else 0.0)

    total_credits: Optional[int] = None
    if has_pct:
        if used_fraction <= 0.000001 and rem_credits > 0:
            total_credits = rem_credits
        elif used_fraction < 0.999 and rem_credits > 0:
            total_credits = max(rem_credits, int(round((rem_credits + 0.5) / (1.0 - used_fraction))))
        if total_credits and total_credits > 0 and pool_type:
            known_totals[pool_type] = total_credits
    if total_credits is None and pool_type and known_totals.get(pool_type):
        total_credits = max(rem_credits, int(known_totals[pool_type]))

    used_credits: Optional[int] = max(0, total_credits - rem_credits) if total_credits is not None else None
    gxu = pool_entry.get("gxu") if isinstance(pool_entry.get("gxu"), dict) else None
    refreshes_at = gxu.get("windowRefreshesAt") if gxu else None

    return {
        "pool_type": pool_type,
        "remaining_credits": rem_credits,
        "total_credits": total_credits,
        "used_credits": used_credits,
        "used_pct": round(used_fraction * 100.0, 2),
        "remaining_pct": round(max(0.0, 1.0 - used_fraction) * 100.0, 2),
        "refreshes_at": refreshes_at,
        "refreshes_at_ts": _parse_iso_utc_ts(refreshes_at),
    }


def _derive_plan_label(subscription_tier: str, capacity: Optional[int] = None, hourly_total: Optional[int] = None) -> str:
    tier_u = str(subscription_tier or "").strip().upper()
    if capacity in (2, 3) or (isinstance(hourly_total, (int, float)) and hourly_total >= 2000):
        return "Pro"
    if capacity == 4 or tier_u == "TIER1":
        return "Plus"
    if tier_u == "TIER0":
        return "Free"
    return tier_u or "Free"


ACCOUNTS_FILE = resolve_accounts_file()
_PROFILE_REFRESH_SEMAPHORE = asyncio.Semaphore(2)
_PROFILE_LOCKS: Dict[str, asyncio.Lock] = {}


def get_profiles_root() -> Path:
    return ACCOUNTS_FILE.parent / "gemini_profiles"


def sanitize_profile_id(email: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._-]+", "_", (email or "").strip().lower()).strip("._")
    return cleaned or f"acc_{int(time.time())}"


def canonicalize_email(email: str) -> str:
    s = str(email or "").strip().lower()
    if "@" not in s:
        return s
    local, domain = s.split("@", 1)
    if domain in ("gmail.com", "googlemail.com"):
        if "+" in local:
            local_main, tag = local.split("+", 1)
            local = f"{local_main.replace('.', '')}+{tag}"
        else:
            local = local.replace(".", "")
        domain = "gmail.com"
    return f"{local}@{domain}"


def find_duplicate_account(
    accounts: List[Dict[str, Any]],
    email: str = "",
    google_email: str = "",
    psid: str = "",
    exclude_email: str = "",
) -> Optional[Tuple[Dict[str, Any], str]]:
    target_email_c = canonicalize_email(email)
    target_google_c = canonicalize_email(google_email)
    target_psid = str(psid or "").strip()
    exclude_c = canonicalize_email(exclude_email) if exclude_email else ""

    for acc in accounts:
        acc_email = str(acc.get("email") or "").strip()
        acc_email_c = canonicalize_email(acc_email)
        if exclude_c and acc_email_c == exclude_c:
            continue
        acc_google_c = canonicalize_email(acc.get("google_email") or "")
        acc_psid = str(acc.get("psid") or "").strip()

        if target_email_c and (acc_email_c == target_email_c or (acc_google_c and acc_google_c == target_email_c)):
            return acc, "email"
        if target_google_c and (acc_email_c == target_google_c or (acc_google_c and acc_google_c == target_google_c)):
            return acc, "google_email"
        if target_psid and acc_psid and acc_psid == target_psid:
            return acc, "psid"
    return None


def dedupe_accounts_list(accounts: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    def _rank_key(acc: Dict[str, Any]) -> Tuple[int, float]:
        e = str(acc.get("email") or "").strip().lower()
        is_explicit = 0 if (e.startswith("google_") or e.startswith("cookie_")) else 1
        return (is_explicit, float(acc.get("updated_at") or 0.0))

    ordered = sorted(accounts, key=_rank_key, reverse=True)
    kept: List[Dict[str, Any]] = []
    duplicates_found: List[Dict[str, Any]] = []
    email_owner: Dict[str, str] = {}
    psid_owner: Dict[str, str] = {}

    for acc in ordered:
        acc_email = str(acc.get("email") or "").strip()
        email_c = canonicalize_email(acc_email)
        google_c = canonicalize_email(acc.get("google_email") or "")
        psid = str(acc.get("psid") or "").strip()

        matched_owner = ""
        matched_reason = ""
        if email_c and email_c in email_owner:
            matched_owner = email_owner[email_c]
            matched_reason = "email"
        elif google_c and google_c in email_owner:
            matched_owner = email_owner[google_c]
            matched_reason = "google_email"
        elif psid and psid in psid_owner:
            matched_owner = psid_owner[psid]
            matched_reason = "psid"

        if matched_owner:
            duplicates_found.append(
                {
                    "duplicate_email": acc_email,
                    "kept_email": matched_owner,
                    "reason": matched_reason,
                }
            )
            if email_c and email_c not in email_owner:
                email_owner[email_c] = matched_owner
            if google_c and google_c not in email_owner:
                email_owner[google_c] = matched_owner
            if psid and psid not in psid_owner:
                psid_owner[psid] = matched_owner
            continue

        kept.append(acc)
        if email_c:
            email_owner[email_c] = acc_email
        if google_c:
            email_owner[google_c] = acc_email
        if psid:
            psid_owner[psid] = acc_email

    # Restore original relative order among kept entries
    kept_set = {id(x) for x in kept}
    restored = [acc for acc in accounts if id(acc) in kept_set]
    return restored, duplicates_found


def resolve_profile_dir(email: str, profile_dir: Optional[str] = None) -> Path:
    if profile_dir:
        p = Path(profile_dir)
        return p if p.is_absolute() else (ACCOUNTS_FILE.parent / p)
    return get_profiles_root() / sanitize_profile_id(email)


def to_stored_profile_dir(profile_path: Path) -> str:
    try:
        return profile_path.resolve().relative_to(ACCOUNTS_FILE.parent.resolve()).as_posix()
    except Exception:
        return str(profile_path)


def get_profile_lock(profile_path: Path) -> asyncio.Lock:
    key = str(profile_path.resolve())
    lock = _PROFILE_LOCKS.get(key)
    if lock is None:
        lock = asyncio.Lock()
        _PROFILE_LOCKS[key] = lock
    return lock


def is_transient_playwright_nav_error(err: Exception) -> bool:
    msg = str(err or "").lower()
    return any(
        token in msg
        for token in (
            "execution context was destroyed",
            "most likely because of a navigation",
            "cannot find context with specified id",
            "frame was detached",
            "navigating",
        )
    )


def is_transient_network_error(err: Any) -> bool:
    if isinstance(err, (asyncio.TimeoutError, TimeoutError, ConnectionError, GeminiTimeoutError)):
        return True
    msg = str(err or "").lower()
    return any(
        token in msg
        for token in (
            "timed out",
            "timeout",
            "curl:",
            "failed to perform",
            "connection closed",
            "connection reset",
            "connection aborted",
            "connection refused",
            "broken pipe",
            "unexpected eof",
            "eof occurred",
            "ssl",
            "tls",
            "http/2",
            "http2",
            "rst_stream",
            "goaway",
            "empty reply from server",
            "temporarily unavailable",
            "transient http",
            "http 408",
            "http 429",
            "http 500",
            "http 502",
            "http 503",
            "http 504",
            "429 too many",
            "could not resolve host",
            "name or service not known",
            "recv failure",
            "send failure",
            "network is unreachable",
        )
    )


def _copy_valid_cookies(src: CurlCookies) -> CurlCookies:
    dst = CurlCookies()
    for ck in src.jar:
        try:
            if ck.is_expired():
                continue
        except Exception:
            pass
        name = str(ck.name or "").strip()
        value = str(ck.value or "")
        if not name or not value:
            continue
        dst.set(name, value, domain=ck.domain or ".google.com", path=ck.path or "/")
    return dst


def _has_gemini_osid(jar: CurlCookies) -> bool:
    for ck in jar.jar:
        name = str(ck.name or "")
        domain = str(ck.domain or "").lower()
        if name in ("OSID", "__Secure-OSID") and "gemini.google.com" in domain:
            return True
    return False


async def _fetch_gemini_init_session(
    base_cookies: CurlCookies,
    proxy: Optional[str] = None,
    verify: bool = True,
    connect_timeout: float = 6.0,
    total_timeout: float = 14.0,
    use_cache: bool = True,
    cookies_updated_at: float = 0.0,
) -> Tuple[str, Optional[str], Optional[str], Optional[str], Optional[str], CurlAsyncSession]:
    base_psid = _extract_cookie_value(base_cookies, "__Secure-1PSID") or ""
    base_psidts = _extract_cookie_value(base_cookies, "__Secure-1PSIDTS") or ""
    has_osid = _has_gemini_osid(base_cookies)

    cookie_jars_to_test: List[Tuple[CurlCookies, str]] = []
    tried_psidts = set()
    cache_file = (_get_cookie_cache_dir() / f".cached_cookies_{base_psid}.json") if base_psid else None

    if use_cache and cache_file and cache_file.is_file():
        try:
            cache_mtime = cache_file.stat().st_mtime
            if cookies_updated_at <= 0 or cache_mtime > cookies_updated_at:
                raw_cache = cache_file.read_text(encoding="utf-8").strip()
                if raw_cache:
                    cached_list = json.loads(raw_cache)
                    if isinstance(cached_list, list):
                        now_ts = time.time()
                        cache_jar = _copy_valid_cookies(base_cookies)
                        for entry in cached_list:
                            if not isinstance(entry, dict):
                                continue
                            exp = entry.get("expires")
                            if isinstance(exp, (int, float)) and 0 < exp < now_ts:
                                continue
                            c_name = str(entry.get("name") or "").strip()
                            c_val = str(entry.get("value") or "")
                            if not c_name or not c_val:
                                continue
                            cache_jar.set(
                                c_name,
                                c_val,
                                domain=entry.get("domain", ".google.com"),
                                path=entry.get("path", "/"),
                            )
                        c_psidts = _extract_cookie_value(cache_jar, "__Secure-1PSIDTS") or ""
                        if c_psidts != base_psidts:
                            cookie_jars_to_test.append((cache_jar, "Cache"))
                            tried_psidts.add(c_psidts)
        except Exception as e:
            print(f"[!] Failed reading cookie cache for init: {e}")

    base_jar = _copy_valid_cookies(base_cookies)
    if base_psidts not in tried_psidts or not cookie_jars_to_test:
        cookie_jars_to_test.append((base_jar, "Base Cookies"))

    req_timeout = (connect_timeout, total_timeout)
    session = CurlAsyncSession(
        impersonate="chrome",
        proxy=proxy,
        allow_redirects=True,
        verify=verify,
        timeout=req_timeout,
    )

    try:
        # Only run www.google.com preflight for minimal cookie sets; full Playwright cookies already include NID/AEC/OSID.
        extra_cookies = CurlCookies()
        if not has_osid and len(list(base_jar.jar)) <= 2:
            try:
                pre_resp = await session.get(Endpoint.GOOGLE, timeout=(4.0, 8.0))
                if pre_resp.status_code == 200:
                    extra_cookies = CurlCookies(session.cookies)
            except Exception:
                extra_cookies = CurlCookies()

        last_auth_err: Optional[AuthError] = None
        for jar, group_name in cookie_jars_to_test:
            if extra_cookies.jar:
                jar.update(extra_cookies)
            session.cookies.clear()
            session.cookies.update(jar)

            response = await session.get(
                Endpoint.INIT,
                headers=Headers.GEMINI.value,
                timeout=req_timeout,
            )
            status_code = int(getattr(response, "status_code", 0) or 0)
            if status_code == 401:
                last_auth_err = AuthError(f"HTTP 401 Unauthorized from Gemini ({group_name}).")
                continue
            if status_code in (408, 429) or status_code >= 500:
                raise GeminiError(f"Transient HTTP {status_code} from Gemini ({group_name}).")
            response.raise_for_status()

            final_url = str(getattr(response, "url", "") or "").lower()
            text = response.text or ""
            if "sorry/index" in final_url or ("unusual traffic" in text[:2500].lower()):
                raise TemporarilyBlocked(f"Google temporarily challenged request ({group_name}).")

            access_token = re.search(r'"SNlM0e":\s*"(.*?)"', text)
            build_label = re.search(r'"cfb2h":\s*"(.*?)"', text)
            session_id = re.search(r'"FdrFJe":\s*"(.*?)"', text)
            language = re.search(r'"TuX5cc":\s*"(.*?)"', text)
            push_id = re.search(r'"qKIAYe":\s*"(.*?)"', text)

            build_val = build_label.group(1) if build_label else None
            if (
                "accounts.google.com" in final_url
                or "identityfrontend" in (build_val or "").lower()
                or not access_token
            ):
                last_auth_err = AuthError(
                    f"Redirected to Google Sign-In or missing SNlM0e ({group_name})."
                )
                continue

            if group_name == "Base Cookies" and cache_file and cache_file.is_file() and len(cookie_jars_to_test) > 1:
                try:
                    cache_file.unlink()
                except Exception:
                    pass

            return (
                access_token.group(1),
                build_val,
                session_id.group(1) if session_id else None,
                language.group(1) if language else None,
                push_id.group(1) if push_id else None,
                session,
            )

        raise last_auth_err or AuthError("Redirected to Google Sign-In (missing valid Gemini session).")
    except Exception:
        try:
            await session.close()
        except Exception:
            pass
        raise


async def safe_page_evaluate(page, expr: str, default: Any = None) -> Any:
    try:
        return await page.evaluate(expr)
    except Exception as err:
        if is_transient_playwright_nav_error(err):
            return default
        raise


def serialize_playwright_cookies(raw_cookies: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    now_ts = time.time()
    result: List[Dict[str, Any]] = []
    for c in raw_cookies:
        name = c.get("name")
        value = c.get("value")
        domain = c.get("domain", ".google.com")
        if not name or not value or "google.com" not in domain:
            continue
        item: Dict[str, Any] = {
            "name": name,
            "value": value,
            "domain": domain,
            "path": c.get("path", "/"),
        }
        exp = c.get("expires")
        if isinstance(exp, (int, float)) and exp > now_ts:
            item["expires"] = float(exp)
        if "httpOnly" in c:
            item["httpOnly"] = bool(c["httpOnly"])
        if "secure" in c:
            item["secure"] = bool(c["secure"])
        if c.get("sameSite"):
            item["sameSite"] = str(c["sameSite"])
        result.append(item)
    return result


class ChatMessage(BaseModel):
    role: str
    content: Union[str, List[Dict[str, Any]]]


class ChatCompletionRequest(BaseModel):
    model: str = "gemini-3-flash"
    messages: List[ChatMessage]
    stream: Optional[bool] = False
    temperature: Optional[float] = 0.7


class AddAccountRequest(BaseModel):
    email: str
    psid: str
    psidts: Optional[str] = ""


class RemoveAccountRequest(BaseModel):
    email: str


class InitAccountRequest(BaseModel):
    email: str


class RefreshQuotaRequest(BaseModel):
    email: Optional[str] = ""


class ClearErrorsRequest(BaseModel):
    email: Optional[str] = ""


class ImageTranslateRequest(BaseModel):
    image_path: Optional[str] = ""
    image_data_url: Optional[str] = ""
    output_dir: Optional[str] = ""
    output_filename: Optional[str] = ""
    custom_khmer_text: Optional[str] = ""
    model: str = "gemini-3-pro"
    output_size: str = "fb_reels_1080x1920"
    auto_ocr_title: bool = True


class SafeGeminiClient(GeminiClient):
    """GeminiClient hardened against Python 3.10/gemini-webapi 2.0.0 init deadlocks, false AuthErrors on timeouts, and Sign-In redirects."""

    __slots__ = ("_initializing_rpc", "_on_cookies_updated", "_on_auth_expired", "_cookies_updated_at")

    def __init__(self, *args, on_cookies_updated=None, on_auth_expired=None, cookies_updated_at: float = 0.0, **kwargs):
        super().__init__(*args, **kwargs)
        self._initializing_rpc = False
        self._on_cookies_updated = on_cookies_updated
        self._on_auth_expired = on_auth_expired
        self._cookies_updated_at = float(cookies_updated_at or 0.0)

    async def init(
        self,
        timeout: float = 450,
        auto_close: bool = False,
        close_delay: float = 450,
        auto_refresh: bool = True,
        refresh_interval: float = 600,
        watchdog_timeout: float = 120,
        verbose: bool = False,
        use_cache: bool = True,
        connect_timeout: float = 6.0,
        init_total_timeout: float = 14.0,
    ) -> None:
        async with self._lock:
            if self._running:
                return
            try:
                self.verbose = verbose
                self.watchdog_timeout = watchdog_timeout
                (
                    access_token,
                    build_label,
                    session_id,
                    language,
                    push_id,
                    session,
                ) = await _fetch_gemini_init_session(
                    base_cookies=self.cookies,
                    proxy=self.proxy,
                    verify=self.kwargs.get("verify", True),
                    connect_timeout=connect_timeout,
                    total_timeout=init_total_timeout,
                    use_cache=use_cache,
                    cookies_updated_at=self._cookies_updated_at,
                )
                session.timeout = 12
                self.client = session
                self._cookies.update(self.client.cookies)
                self.access_token = access_token
                self.build_label = build_label
                self.session_id = session_id
                self.language = language or "en"
                self.push_id = push_id or "feeds/mcudyrk2a4khkz"
                self._running = True
                self._reqid = random.randint(10000, 99999)

                await self._init_rpc()
                session.timeout = timeout

                self.timeout = timeout
                self.auto_close = auto_close
                self.close_delay = close_delay
                if self.auto_close:
                    await self.reset_close_task()

                self.auto_refresh = auto_refresh
                self.refresh_interval = refresh_interval
                if self.refresh_task:
                    self.refresh_task.cancel()
                    self.refresh_task = None
                if self.auto_refresh:
                    self.refresh_task = asyncio.create_task(self.start_auto_refresh())
            except Exception:
                await self.close()
                raise

    async def close(self, delay: float = 0) -> None:
        if delay:
            await asyncio.sleep(delay)
        self._running = False
        if self.close_task:
            self.close_task.cancel()
            self.close_task = None
        if self.refresh_task:
            self.refresh_task.cancel()
            self.refresh_task = None
        had_auth = bool(self.access_token)
        if self.client:
            if had_auth:
                self._cookies.update(self.client.cookies)
            try:
                await self.client.close()
            except Exception:
                pass
            self.client = None
        if had_auth:
            try:
                save_cookies(self._cookies, self.verbose)
            except OSError:
                pass

    async def _batch_execute(self, payloads, *args, **kwargs):
        if getattr(self, "_initializing_rpc", False):
            kwargs.setdefault("current_retry", 0)
        return await super()._batch_execute(payloads, *args, **kwargs)

    async def _init_rpc(self) -> None:
        if not self.access_token or "identityfrontend" in (self.build_label or "").lower():
            raise AuthError(
                "Redirected to Google Sign-In (missing Gemini OSID session). Click '+ Login Google Account' to re-login."
            )
        self._initializing_rpc = True
        try:
            # Only fetch account status & dynamic model registry; skip settings/activity/recent-chats warmup calls
            # that are unused for temporary=True requests and caused frequent init timeouts across 30+ accounts.
            await asyncio.wait_for(self._fetch_user_status(), timeout=15)
        except asyncio.TimeoutError as exc:
            raise GeminiTimeoutError("Gemini RPC init timed out (network latency).") from exc
        finally:
            self._initializing_rpc = False

    async def start_auto_refresh(self) -> None:
        if self.refresh_interval < 60:
            self.refresh_interval = 60
        while self._running:
            sleep_for = max(60.0, self.refresh_interval + random.uniform(-45.0, 90.0))
            await asyncio.sleep(sleep_for)
            if not self._running:
                break
            auth_expired = False
            try:
                async with self._lock:
                    if not self.client:
                        continue
                    new_psidts = await asyncio.wait_for(
                        rotate_1psidts(self.client, verbose=self.verbose),
                        timeout=20.0,
                    )
                    self._cookies.update(self.client.cookies)
                    if new_psidts and self._on_cookies_updated:
                        self._on_cookies_updated()
            except asyncio.CancelledError:
                raise
            except AuthError:
                auth_expired = True
            except Exception as e:
                print(f"[!] Auto-refresh cookie warning: {e}")

            if auth_expired and self._on_auth_expired:
                try:
                    asyncio.create_task(self._on_auth_expired())
                except Exception as e:
                    print(f"[!] Failed scheduling auto-recovery: {e}")


class AccountNode:
    def __init__(
        self,
        email: str,
        psid: str,
        psidts: str,
        cookies: Optional[List[Dict[str, Any]]] = None,
        profile_dir: Optional[str] = None,
        user_agent: Optional[str] = None,
        updated_at: float = 0.0,
    ):
        self.email = email
        self.psid = psid
        self.psidts = psidts
        self.cookies: List[Dict[str, Any]] = cookies or []
        self.profile_dir: str = (profile_dir or "").strip()
        self.user_agent: str = (user_agent or "").strip()
        self.updated_at: float = float(updated_at or 0.0)
        self.client: Optional[SafeGeminiClient] = None
        self.ready: bool = False
        self.initializing: bool = False
        self.in_flight: int = 0
        self.served: int = 0
        self.last_error: str = ""
        self.last_error_at: float = 0.0
        self.last_used_at: float = 0.0
        self.cooldown_until: float = 0.0
        self.consecutive_errors: int = 0
        self.error_count: int = 0
        self.is_trusted: bool = True
        self.account_status_name: str = "AVAILABLE"
        self.served_today: int = 0
        self.errors_today: int = 0
        self.tokens_today: int = 0
        self.stats_date: str = _local_date_key()
        self.plan_label: str = ""
        self.max_capacity: int = 1
        self.quota: Optional[Dict[str, Any]] = None
        self.quota_fetched_at: float = 0.0
        self.quota_error: str = ""
        self._known_pool_totals: Dict[str, int] = {}
        self._quota_refresh_task: Optional[asyncio.Task] = None
        self.lock = asyncio.Lock()
        self._recovering: bool = False
        self._last_init_transient: bool = False

    def _roll_daily_stats_if_needed(self):
        today = _local_date_key()
        if self.stats_date != today:
            self.stats_date = today
            self.served_today = 0
            self.errors_today = 0
            self.tokens_today = 0

    def apply_persisted_stats(self, stats: Optional[Dict[str, Any]]) -> None:
        if not isinstance(stats, dict):
            return
        today = _local_date_key()
        if stats.get("stats_date") == today:
            self.stats_date = today
            self.served_today = max(self.served_today, int(stats.get("served_today") or 0))
            self.errors_today = max(self.errors_today, int(stats.get("errors_today") or 0))
            self.tokens_today = max(self.tokens_today, int(stats.get("tokens_today") or 0))
        if isinstance(stats.get("last_used_at"), (int, float)) and stats["last_used_at"] > self.last_used_at:
            self.last_used_at = float(stats["last_used_at"])
        if isinstance(stats.get("known_pool_totals"), dict):
            for k, v in stats["known_pool_totals"].items():
                if isinstance(v, (int, float)) and v > 0:
                    self._known_pool_totals[str(k)] = int(v)
        if stats.get("plan_label") and not self.plan_label:
            self.plan_label = str(stats["plan_label"])
        if self.quota is None and isinstance(stats.get("quota"), dict):
            self.quota = stats["quota"]
            self.quota_fetched_at = float(self.quota.get("fetched_at") or 0.0)

    def export_persisted_stats(self) -> Dict[str, Any]:
        self._roll_daily_stats_if_needed()
        return {
            "stats_date": self.stats_date,
            "served_today": self.served_today,
            "errors_today": self.errors_today,
            "tokens_today": self.tokens_today,
            "last_used_at": self.last_used_at,
            "plan_label": self.plan_label,
            "known_pool_totals": dict(self._known_pool_totals),
            "quota": self.quota,
            "updated_at": time.time(),
        }

    def is_quota_depleted(self, now: Optional[float] = None) -> bool:
        if not isinstance(self.quota, dict):
            return False
        ts = now if now is not None else time.time()
        for key in ("five_hourly", "weekly"):
            p = self.quota.get(key)
            if not isinstance(p, dict):
                continue
            rem = p.get("remaining_credits")
            rst_ts = float(p.get("refreshes_at_ts") or 0.0)
            if isinstance(rem, (int, float)) and rem <= 0 and (rst_ts <= 0 or ts < rst_ts):
                return True
        return False

    def is_low_quota(self, now: Optional[float] = None, threshold_pct: float = LOW_QUOTA_PAUSE_PCT) -> bool:
        if not isinstance(self.quota, dict):
            return False
        ts = now if now is not None else time.time()
        for key in ("five_hourly", "weekly"):
            p = self.quota.get(key)
            if not isinstance(p, dict):
                continue
            pct = p.get("remaining_pct")
            rst_ts = float(p.get("refreshes_at_ts") or 0.0)
            if isinstance(pct, (int, float)) and pct <= threshold_pct and (rst_ts <= 0 or ts < rst_ts):
                return True
        return False

    def has_active_error(self) -> bool:
        if self.consecutive_errors >= 2:
            return True
        return bool(self.last_error and not is_transient_network_error(self.last_error))

    def has_any_error(self) -> bool:
        self._roll_daily_stats_if_needed()
        return bool(self.has_active_error() or self.errors_today > 0)

    def pause_reason(self, now: Optional[float] = None) -> str:
        ts = now if now is not None else time.time()
        if self.is_quota_depleted(ts):
            return "quota_depleted"
        low = self.is_low_quota(ts)
        if low and self.has_any_error():
            return "low_quota_error"
        if low:
            return "low_quota"
        if self.has_active_error():
            return "error"
        return ""

    def is_paused(self, now: Optional[float] = None) -> bool:
        return bool(self.pause_reason(now))

    def routing_rank(self, now: Optional[float] = None, prefer_trusted: bool = False) -> Tuple[Any, ...]:
        ts = now if now is not None else time.time()
        self._roll_daily_stats_if_needed()
        fh = self.quota.get("five_hourly") if isinstance(self.quota, dict) else None
        fh_rem_pct = (
            float(fh.get("remaining_pct"))
            if isinstance(fh, dict) and isinstance(fh.get("remaining_pct"), (int, float))
            else 100.0
        )
        fh_rem_credits = (
            float(fh.get("remaining_credits"))
            if isinstance(fh, dict) and isinstance(fh.get("remaining_credits"), (int, float))
            else 600.0
        )
        depleted = self.is_quota_depleted(ts)
        low_quota = self.is_low_quota(ts)
        active_err = self.has_active_error()
        any_err = self.has_any_error()
        if self.consecutive_errors <= 0:
            active_err_penalty = 0
        elif self.consecutive_errors == 1:
            active_err_penalty = 1
        else:
            active_err_penalty = min(5, self.consecutive_errors) * 4
        # Gently steer away from accounts whose 5-hour quota already dropped noticeably lower than peers
        low_quota_bias = max(0, int((75.0 - fh_rem_pct) // 15.0))
        effective_load = self.served_today + active_err_penalty + low_quota_bias
        return (
            1 if depleted else 0,
            1 if (low_quota and any_err) else 0,
            1 if low_quota else 0,
            1 if active_err else 0,
            0 if (not prefer_trusted or self.is_trusted) else 1,
            # Spread concurrent load across ALL healthy >30% accounts FIRST so no single account gets hammered (prevents x58 pile-up & session expiry)
            self.in_flight,
            1 if self.errors_today > 0 else 0,
            effective_load,
            -round(fh_rem_pct, 1),
            -int(fh_rem_credits),
            self.last_used_at,
        )

    def to_status_dict(self, now: Optional[float] = None) -> Dict[str, Any]:
        ts = now if now is not None else time.time()
        self._roll_daily_stats_if_needed()
        p_reason = self.pause_reason(ts)
        return {
            "email": self.email,
            "ready": self.ready,
            "initializing": self.initializing,
            "in_flight": self.in_flight,
            "served": self.served,
            "served_today": self.served_today,
            "errors_today": self.errors_today,
            "tokens_today": self.tokens_today,
            "last_used_at": self.last_used_at,
            "is_trusted": self.is_trusted,
            "account_status": self.account_status_name,
            "plan_label": self.plan_label,
            "subscription_tier": (self.quota or {}).get("subscription_tier", "") if isinstance(self.quota, dict) else "",
            "quota": self.quota,
            "quota_error": self.quota_error,
            "quota_depleted": self.is_quota_depleted(ts),
            "low_quota": self.is_low_quota(ts),
            "paused": bool(p_reason),
            "pause_reason": p_reason,
            "low_quota_threshold": LOW_QUOTA_PAUSE_PCT,
            "last_error": self.last_error,
            "last_error_at": self.last_error_at,
            "error_count": self.error_count,
            "consecutive_errors": self.consecutive_errors,
            "cooldown_remaining": max(0, int(self.cooldown_until - ts)) if self.cooldown_until > ts else 0,
        }

    def emit_meta(self) -> None:
        try:
            payload = self.to_status_dict()
            print(f"[GEMINI_ROUTER_META] {json.dumps(payload, ensure_ascii=False)}", flush=True)
        except Exception:
            pass

    async def refresh_quota(self, force: bool = False, save_stats_cb=None, emit: bool = False) -> bool:
        if not self.ready or not self.client or not self.client.client:
            return False
        now = time.time()
        if not force and self.quota and (now - self.quota_fetched_at) < 8.0:
            return True
        sess = self.client.client
        try:
            resp = await asyncio.wait_for(sess.get("https://gemini.google.com/usage"), timeout=12.0)
            if getattr(resp, "status_code", 0) != 200:
                self.quota_error = f"HTTP {getattr(resp, 'status_code', '?')}"
                return False
            raw_info = extract_get_usage_info(getattr(resp, "text", "") or "")
            if not raw_info:
                self.quota_error = "Usage info unavailable"
                return False

            pools_by_type: Dict[str, Dict[str, Any]] = {}
            extra_pools: List[Dict[str, Any]] = []
            for p_entry in raw_info.get("pools") or []:
                if not isinstance(p_entry, dict):
                    continue
                norm = _normalize_pool_quota(p_entry, self._known_pool_totals)
                pt = norm["pool_type"]
                if pt in ("GXU_FIVE_HOURLY", "GXU_WEEKLY", "BOUNDED_CAP_DAILY"):
                    pools_by_type[pt] = norm
                elif pt:
                    extra_pools.append(norm)

            five_h = pools_by_type.get("GXU_FIVE_HOURLY")
            weekly = pools_by_type.get("GXU_WEEKLY")
            daily = pools_by_type.get("BOUNDED_CAP_DAILY")
            tier_str = str(raw_info.get("subscriptionTier") or "").strip()
            self.plan_label = _derive_plan_label(
                tier_str,
                capacity=self.max_capacity,
                hourly_total=(five_h or {}).get("total_credits"),
            )
            self.quota = {
                "available": True,
                "subscription_tier": tier_str,
                "plan_label": self.plan_label,
                "fetched_at": time.time(),
                "use_overage_ai_credits": bool(raw_info.get("useOverageAiCredits", False)),
                "five_hourly": five_h,
                "weekly": weekly,
                "daily_bounded": daily,
                "extra_pools": extra_pools,
            }
            self.quota_fetched_at = self.quota["fetched_at"]
            self.quota_error = ""
            if save_stats_cb:
                save_stats_cb(self)
            if emit:
                self.emit_meta()
            return True
        except Exception as exc:
            self.quota_error = str(exc)[:140]
            return False

    def _resolved_profile_path(self) -> Optional[Path]:
        if self.profile_dir:
            p = resolve_profile_dir(self.email, self.profile_dir)
            if p.is_dir():
                return p
        default_p = resolve_profile_dir(self.email)
        if default_p.is_dir():
            self.profile_dir = to_stored_profile_dir(default_p)
            return default_p
        return None

    def has_persistent_profile(self) -> bool:
        return self._resolved_profile_path() is not None

    def _build_cookie_jar(self) -> CurlCookies:
        jar = CurlCookies()
        now = time.time()
        has_root_psid = False
        has_root_psidts = False
        for c in self.cookies:
            name = str(c.get("name") or "").strip()
            value = str(c.get("value") or "")
            domain = str(c.get("domain") or ".google.com").strip()
            path = str(c.get("path") or "/").strip()
            expires = c.get("expires")
            if not name or not value:
                continue
            if isinstance(expires, (int, float)) and expires > 0 and expires < now:
                continue
            if name == "__Secure-1PSID" and domain == ".google.com":
                value = self.psid or value
                has_root_psid = True
            elif name == "__Secure-1PSIDTS" and domain == ".google.com" and self.psidts:
                value = self.psidts
                has_root_psidts = True
            jar.set(name, value, domain=domain, path=path)

        if not has_root_psid and self.psid:
            jar.set("__Secure-1PSID", self.psid, domain=".google.com", path="/")
        if self.psidts and not has_root_psidts:
            jar.set("__Secure-1PSIDTS", self.psidts, domain=".google.com", path="/")
        return jar

    async def close(self):
        if self.client is not None:
            try:
                await self.client.close()
            except Exception:
                pass
            self.client = None
        self.ready = False

    def _merge_jar_cookies_into_list(self, jar: CurlCookies) -> bool:
        changed = False
        tracked_names = {
            "__Secure-1PSID",
            "__Secure-1PSIDTS",
            "__Secure-3PSID",
            "__Secure-3PSIDTS",
            "__Secure-1PSIDCC",
            "__Secure-3PSIDCC",
            "SIDCC",
            "OSID",
            "__Secure-OSID",
            "SID",
        }
        existing_map: Dict[tuple, int] = {}
        for idx, c in enumerate(self.cookies):
            key = (c.get("name", ""), c.get("domain", ".google.com"), c.get("path", "/"))
            existing_map[key] = idx

        now = time.time()
        for cookie in jar.jar:
            name = str(cookie.name or "").strip()
            value = str(cookie.value or "")
            if not name or not value or name not in tracked_names:
                continue
            domain = str(cookie.domain or ".google.com").strip()
            path = str(cookie.path or "/").strip()
            key = (name, domain, path)
            exp = cookie.expires if isinstance(cookie.expires, (int, float)) and cookie.expires > now else None

            if key in existing_map:
                target = self.cookies[existing_map[key]]
                if target.get("value") != value:
                    target["value"] = value
                    if exp:
                        target["expires"] = float(exp)
                    changed = True
            elif domain:
                entry: Dict[str, Any] = {"name": name, "value": value, "domain": domain, "path": path}
                if exp:
                    entry["expires"] = float(exp)
                existing_map[key] = len(self.cookies)
                self.cookies.append(entry)
                changed = True
        return changed

    def sync_cookies_if_rotated(self, save_cb) -> None:
        if not self.client or not save_cb:
            return
        try:
            latest_psid = _extract_cookie_value(self.client.cookies, "__Secure-1PSID")
            latest_psidts = _extract_cookie_value(self.client.cookies, "__Secure-1PSIDTS")
            changed = False
            if latest_psid and latest_psid != self.psid:
                self.psid = latest_psid
                changed = True
            if latest_psidts and latest_psidts != self.psidts:
                self.psidts = latest_psidts
                changed = True
            if self._merge_jar_cookies_into_list(self.client.cookies):
                changed = True

            if changed:
                self.updated_at = time.time()
                save_cb(
                    self.email,
                    self.psid,
                    self.psidts,
                    self.cookies,
                    profile_dir=self.profile_dir,
                    user_agent=self.user_agent,
                    updated_at=self.updated_at,
                )
        except Exception as e:
            print(f"[!] Failed syncing rotated cookies for {self.email}: {e}")

    async def refresh_cookies_from_profile(self, save_cb=None) -> bool:
        profile_path = self._resolved_profile_path()
        if not profile_path:
            return False

        lock = get_profile_lock(profile_path)
        async with lock:
            async with _PROFILE_REFRESH_SEMAPHORE:
                print(f"[*] Refreshing Gemini session from saved Chromium profile for {self.email}...")
                try:
                    async with async_playwright() as p:
                        launch_kwargs: Dict[str, Any] = {
                            "user_data_dir": str(profile_path),
                            "headless": True,
                            "args": [
                                "--disable-blink-features=AutomationControlled",
                                "--no-sandbox",
                                "--disable-infobars",
                            ],
                            "ignore_default_args": ["--enable-automation"],
                            "viewport": {"width": 1280, "height": 820},
                        }
                        if self.user_agent and "HeadlessChrome" not in self.user_agent:
                            launch_kwargs["user_agent"] = self.user_agent

                        context = await p.chromium.launch_persistent_context(**launch_kwargs)
                        try:
                            await context.add_init_script(
                                "Object.defineProperty(navigator, 'webdriver', {get: () => undefined})"
                            )
                            page = context.pages[0] if context.pages else await context.new_page()
                            for nav_attempt in range(2):
                                try:
                                    await page.goto("https://gemini.google.com/app", wait_until="domcontentloaded", timeout=25000)
                                    break
                                except Exception:
                                    if nav_attempt == 1:
                                        raise
                                    await asyncio.sleep(1.0)

                            # Wait briefly for WIZ_global_data.SNlM0e or detect if passive sign-in link exists
                            logged_in = False
                            passive_retried = False
                            for tick in range(18):
                                current_url = page.url or ""
                                if current_url.startswith("https://gemini.google.com"):
                                    has_snlm0e = bool(
                                        await safe_page_evaluate(
                                            page,
                                            "() => Boolean(window.WIZ_global_data && window.WIZ_global_data.SNlM0e)",
                                            False,
                                        )
                                    )
                                    if has_snlm0e:
                                        logged_in = True
                                        break
                                    if not passive_retried and tick >= 2:
                                        sign_in_href = await safe_page_evaluate(
                                            page,
                                            """() => {
                                                const link = Array.from(document.querySelectorAll('a')).find(
                                                    (a) => a.href && a.href.includes('accounts.google.com/ServiceLogin')
                                                );
                                                return link ? link.href : null;
                                            }""",
                                            None,
                                        )
                                        if sign_in_href:
                                            passive_retried = True
                                            await page.goto(sign_in_href, wait_until="domcontentloaded", timeout=25000)
                                            continue
                                elif "accounts.google.com" in current_url and tick >= 5:
                                    # Check if stuck on interactive sign-in / chooser
                                    body_text = str(
                                        await safe_page_evaluate(
                                            page,
                                            "() => (document.body?.innerText || '').slice(0, 600)",
                                            "",
                                        )
                                        or ""
                                    )
                                    if "Signed out" in body_text or "Enter your password" in body_text or "Couldn’t sign you in" in body_text:
                                        break
                                await asyncio.sleep(0.8)

                            if not logged_in:
                                print(f"[-] Saved Chromium profile for {self.email} is no longer signed in.")
                                return False

                            # Give page JS a moment to finish any background RotateCookies / OSID writes
                            await asyncio.sleep(1.5)
                            all_cookies = await context.cookies()
                            refreshed_cookies = serialize_playwright_cookies(all_cookies)
                            cookie_map = {c["name"]: c["value"] for c in refreshed_cookies}
                            cand_psid = cookie_map.get("__Secure-1PSID", "")
                            cand_psidts = cookie_map.get("__Secure-1PSIDTS", "")
                            if len(cand_psid) <= 20:
                                return False

                            if not self.user_agent:
                                ua = await page.evaluate("() => navigator.userAgent")
                                if ua and "HeadlessChrome" not in ua:
                                    self.user_agent = ua

                            old_psid = self.psid
                            self.psid = cand_psid
                            self.psidts = cand_psidts
                            self.cookies = refreshed_cookies
                            self.updated_at = time.time()

                            for psid_key in {old_psid, self.psid}:
                                if psid_key:
                                    stale_cache = _get_cookie_cache_dir() / f".cached_cookies_{psid_key}.json"
                                    if stale_cache.is_file():
                                        try:
                                            stale_cache.unlink()
                                        except Exception:
                                            pass

                            if save_cb:
                                save_cb(
                                    self.email,
                                    self.psid,
                                    self.psidts,
                                    self.cookies,
                                    profile_dir=self.profile_dir,
                                    user_agent=self.user_agent,
                                    updated_at=self.updated_at,
                                )
                            print(f"[+] Refreshed cookies from persistent profile for {self.email} (count={len(self.cookies)})")
                            return True
                        finally:
                            try:
                                await context.close()
                            except Exception:
                                pass
                except Exception as e:
                    print(f"[-] Profile refresh failed for {self.email}: {e}")
                    return False

    async def _handle_background_auth_expired(self, save_cb=None) -> None:
        if self._recovering:
            return
        if not self.has_persistent_profile():
            self.ready = False
            self._last_init_transient = False
            self.last_error = "Google session expired. Click '+ Login Google Account' to re-login."
            self.last_error_at = time.time()
            self.error_count += 1
            self.emit_meta()
            return
        self._recovering = True
        try:
            async with self.lock:
                refreshed = await self.refresh_cookies_from_profile(save_cb=save_cb)
                if refreshed:
                    ok = await self.initialize(save_cb=save_cb, allow_profile_refresh=False)
                    if ok:
                        self.emit_meta()
                else:
                    await self.close()
                    self._last_init_transient = False
                    self.last_error = "Google session expired. Click '+ Login Google Account' to re-login."
                    self.last_error_at = time.time()
                    self.error_count += 1
                    self.emit_meta()
        finally:
            self._recovering = False

    async def initialize(
        self,
        save_cb=None,
        stagger_delay: float = 0.0,
        allow_profile_refresh: bool = True,
        init_semaphore: Optional[asyncio.Semaphore] = None,
    ) -> bool:
        self.initializing = True
        self._last_init_transient = False
        try:
            await self.close()
            if stagger_delay > 0:
                await asyncio.sleep(stagger_delay)

            async def _attempt_client_init(use_cache: bool) -> AccountStatus:
                self.client = SafeGeminiClient(
                    self.psid,
                    self.psidts or None,
                    proxy=None,
                    on_cookies_updated=lambda: self.sync_cookies_if_rotated(save_cb),
                    on_auth_expired=lambda: self._handle_background_auth_expired(save_cb),
                    cookies_updated_at=self.updated_at,
                )
                self.client.cookies = self._build_cookie_jar()
                await asyncio.wait_for(
                    self.client.init(
                        timeout=45,
                        auto_close=False,
                        close_delay=450,
                        auto_refresh=True,
                        refresh_interval=480,
                        use_cache=use_cache,
                        connect_timeout=5.0,
                        init_total_timeout=10.0,
                    ),
                    timeout=45,
                )
                return getattr(self.client, "account_status", AccountStatus.AVAILABLE)

            profile_refreshed_already = False
            max_attempts = 5
            attempt = 0
            while attempt < max_attempts:
                try:
                    use_cache = (attempt == 0)
                    if init_semaphore is not None:
                        async with init_semaphore:
                            status = await _attempt_client_init(use_cache=use_cache)
                    else:
                        status = await _attempt_client_init(use_cache=use_cache)
                    if status in UNAVAILABLE_ACCOUNT_STATUSES:
                        self.ready = False
                        self._last_init_transient = False
                        self.account_status_name = status.name
                        self.last_error = getattr(status, "description", str(status))
                        self.last_error_at = time.time()
                        self.error_count += 1
                        print(f"[-] Account {self.email} unavailable ({status.name}): {self.last_error}")
                        await self.close()
                        return False

                    self.ready = True
                    self._last_init_transient = False
                    self.account_status_name = status.name
                    self.is_trusted = (status == AccountStatus.AVAILABLE)
                    try:
                        models_list = self.client.list_models() or []
                        caps = [int(getattr(m, "capacity", 1) or 1) for m in models_list]
                        self.max_capacity = max(caps) if caps else 1
                    except Exception:
                        self.max_capacity = 1
                    if not self.plan_label:
                        self.plan_label = _derive_plan_label(
                            (self.quota or {}).get("subscription_tier", "") if isinstance(self.quota, dict) else "",
                            capacity=self.max_capacity,
                        )
                    self.last_error = ""
                    self.last_error_at = 0.0
                    self.cooldown_until = 0.0
                    self.consecutive_errors = 0
                    if save_cb:
                        self.sync_cookies_if_rotated(save_cb)
                    print(f"[+] Account Ready: {self.email}")
                    return True
                except Exception as e:
                    await self.close()
                    err_msg = str(e)
                    lower_err = err_msg.lower()
                    is_transient = is_transient_network_error(e) or isinstance(e, TemporarilyBlocked)
                    is_auth = (not is_transient) and (
                        isinstance(e, AuthError)
                        or "redirected to google sign-in" in lower_err
                        or "missing snlm0e" in lower_err
                        or "401" in lower_err
                        or "osid" in lower_err
                    )
                    if is_transient and attempt < max_attempts - 1:
                        attempt += 1
                        backoff = min(4.0, (0.65 * attempt)) + random.uniform(0.15, 0.55)
                        print(
                            f"[!] Transient network error initializing {self.email} "
                            f"(attempt {attempt}/{max_attempts}, retrying in {backoff:.1f}s): {e}"
                        )
                        await asyncio.sleep(backoff)
                        continue
                    if is_auth and allow_profile_refresh and not profile_refreshed_already and self.has_persistent_profile():
                        profile_refreshed_already = True
                        if await self.refresh_cookies_from_profile(save_cb=save_cb):
                            attempt = max(0, max_attempts - 3)
                            continue
                    self.ready = False
                    self._last_init_transient = is_transient
                    self.last_error = err_msg
                    self.last_error_at = time.time()
                    self.error_count += 1
                    print(f"[-] Failed to init {self.email}: {e}")
                    return False
            return False
        finally:
            self.initializing = False


class GeminiRouterPool:
    def __init__(self):
        self.accounts: List[AccountNode] = []
        self.current_index: int = -1
        self.router_lock = asyncio.Lock()
        self._dispatch_lock = asyncio.Lock()
        self._last_dispatch_ts: float = 0.0
        self._file_lock = threading.Lock()
        self._stats_lock = threading.Lock()
        self._stats_cache: Optional[Dict[str, Dict[str, Any]]] = None
        self.initializing: bool = False
        self.init_task: Optional[asyncio.Task] = None
        self._bg_retry_task: Optional[asyncio.Task] = None
        self.last_duplicates_found: List[Dict[str, Any]] = []
        self._pro_fallback_until: float = 0.0
        self._pro_fail_streak: int = 0

    def _read_usage_stats_unlocked(self) -> Dict[str, Dict[str, Any]]:
        stats_file = get_usage_stats_file()
        if not stats_file.exists():
            return {}
        try:
            raw = json.loads(stats_file.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                return raw
        except Exception:
            pass
        return {}

    def _write_usage_stats_unlocked(self, data: Dict[str, Dict[str, Any]]) -> None:
        stats_file = get_usage_stats_file()
        stats_file.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = stats_file.with_suffix(".json.tmp")
        tmp_path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp_path, stats_file)

    def load_usage_stats(self) -> Dict[str, Dict[str, Any]]:
        with self._stats_lock:
            if self._stats_cache is None:
                self._stats_cache = self._read_usage_stats_unlocked()
            return dict(self._stats_cache)

    def save_node_stats(self, node: AccountNode) -> None:
        key = canonicalize_email(node.email)
        if not key:
            return
        snapshot = node.export_persisted_stats()
        with self._stats_lock:
            if self._stats_cache is None:
                self._stats_cache = self._read_usage_stats_unlocked()
            self._stats_cache[key] = snapshot
            self._write_usage_stats_unlocked(self._stats_cache)

    def remove_node_stats(self, email: str) -> None:
        key = canonicalize_email(email)
        if not key:
            return
        with self._stats_lock:
            if self._stats_cache is None:
                self._stats_cache = self._read_usage_stats_unlocked()
            if key in self._stats_cache:
                del self._stats_cache[key]
                self._write_usage_stats_unlocked(self._stats_cache)

    def schedule_quota_refresh(self, node: AccountNode, delay: float = 2.5, force: bool = False) -> None:
        prev = node._quota_refresh_task
        if prev and not prev.done():
            if not force:
                return
            prev.cancel()

        async def _runner():
            try:
                if delay > 0:
                    await asyncio.sleep(delay)
                if node.ready and node.client:
                    await node.refresh_quota(force=force, save_stats_cb=self.save_node_stats, emit=True)
            except asyncio.CancelledError:
                pass
            except Exception:
                pass

        try:
            node._quota_refresh_task = asyncio.create_task(_runner())
        except Exception:
            pass

    async def refresh_all_quotas(self, force: bool = True, email_filter: str = "") -> int:
        target_c = canonicalize_email(email_filter) if email_filter else ""
        targets = [
            a
            for a in self.accounts
            if a.ready and a.client and (not target_c or canonicalize_email(a.email) == target_c)
        ]
        if not targets:
            return 0
        sem = asyncio.Semaphore(8)

        async def _run_one(node: AccountNode) -> bool:
            async with sem:
                return await node.refresh_quota(force=force, save_stats_cb=self.save_node_stats, emit=False)

        results = await asyncio.gather(*(_run_one(n) for n in targets), return_exceptions=True)
        return sum(1 for r in results if r is True)

    def resolve_effective_model(self, requested_model: str) -> str:
        if requested_model == "gemini-3-pro" and time.time() < self._pro_fallback_until:
            return "gemini-3-flash"
        return requested_model

    def note_pro_result(self, ok: bool, reason: str = ""):
        if ok:
            self._pro_fail_streak = 0
            return
        self._pro_fail_streak += 1
        if self._pro_fail_streak >= 2 and time.time() >= self._pro_fallback_until:
            self._pro_fallback_until = time.time() + 300.0
            print(
                f"[!] Google Web 'gemini-3-pro' is returning errors ({reason[:80]}). "
                "Auto-switching pool to 'gemini-3-flash' for 5 minutes."
            )

    async def pace_dispatch(self, min_interval: float = 0.28):
        async with self._dispatch_lock:
            now = time.monotonic()
            wait = self._last_dispatch_ts + min_interval - now
            if wait > 0:
                await asyncio.sleep(wait)
            self._last_dispatch_ts = time.monotonic()

    def _migrate_legacy_accounts_if_needed(self):
        if ACCOUNTS_FILE == DEFAULT_ACCOUNTS_FILE and not ACCOUNTS_FILE.exists() and LEGACY_ACCOUNTS_FILE.exists():
            try:
                legacy_data = json.loads(LEGACY_ACCOUNTS_FILE.read_text(encoding="utf-8"))
                if isinstance(legacy_data, list) and legacy_data:
                    self._write_saved_accounts_unlocked(legacy_data)
                    print(f"[*] Migrated {len(legacy_data)} account(s) to {ACCOUNTS_FILE}")
            except Exception:
                pass

    def _read_saved_accounts_unlocked(self) -> List[Dict[str, Any]]:
        self._migrate_legacy_accounts_if_needed()
        if not ACCOUNTS_FILE.exists():
            return []
        try:
            data = json.loads(ACCOUNTS_FILE.read_text(encoding="utf-8"))
            if not isinstance(data, list):
                return []
            result = []
            for acc in data:
                if not isinstance(acc, dict) or not acc.get("email") or not acc.get("psid"):
                    continue
                entry: Dict[str, Any] = {
                    "email": str(acc.get("email", "")).strip(),
                    "psid": str(acc.get("psid", "")).strip(),
                    "psidts": str(acc.get("psidts", "")).strip(),
                }
                if acc.get("google_email"):
                    entry["google_email"] = str(acc["google_email"]).strip().lower()
                if isinstance(acc.get("cookies"), list):
                    entry["cookies"] = acc["cookies"]
                if acc.get("profile_dir"):
                    entry["profile_dir"] = str(acc["profile_dir"]).strip()
                if acc.get("user_agent"):
                    entry["user_agent"] = str(acc["user_agent"]).strip()
                if isinstance(acc.get("updated_at"), (int, float)):
                    entry["updated_at"] = float(acc["updated_at"])
                result.append(entry)
            return result
        except Exception:
            return []

    def load_saved_accounts(self) -> List[Dict[str, Any]]:
        with self._file_lock:
            return self._read_saved_accounts_unlocked()

    def _write_saved_accounts_unlocked(self, data: List[Dict[str, Any]]):
        ACCOUNTS_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = ACCOUNTS_FILE.with_suffix(".json.tmp")
        tmp_path.write_text(
            json.dumps(data, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
        os.replace(tmp_path, ACCOUNTS_FILE)

    def save_account(
        self,
        email: str,
        psid: str,
        psidts: str,
        cookies: Optional[List[Dict[str, Any]]] = None,
        profile_dir: Optional[str] = None,
        user_agent: Optional[str] = None,
        updated_at: Optional[float] = None,
        google_email: Optional[str] = None,
    ):
        with self._file_lock:
            data = self._read_saved_accounts_unlocked()
            target_c = canonicalize_email(email)
            google_c = canonicalize_email(google_email or "")
            existing = next(
                (acc for acc in data if canonicalize_email(acc.get("email", "")) == target_c),
                None,
            )
            cleaned_data = []
            for acc in data:
                acc_email_c = canonicalize_email(acc.get("email", ""))
                acc_google_c = canonicalize_email(acc.get("google_email", ""))
                acc_psid = str(acc.get("psid") or "").strip()
                if acc_email_c == target_c:
                    continue
                if google_c and (acc_email_c == google_c or (acc_google_c and acc_google_c == google_c)):
                    continue
                if psid and acc_psid == psid:
                    continue
                cleaned_data.append(acc)
            data = cleaned_data
            entry: Dict[str, Any] = {"email": email, "psid": psid, "psidts": psidts}
            effective_google_email = (
                str(google_email).strip().lower()
                if google_email is not None and str(google_email).strip()
                else (existing.get("google_email") if existing else None)
            )
            if effective_google_email:
                entry["google_email"] = effective_google_email
            effective_cookies = cookies if cookies is not None else (existing.get("cookies") if existing else None)
            if effective_cookies:
                entry["cookies"] = effective_cookies
            effective_profile = (
                profile_dir
                if profile_dir is not None and profile_dir != ""
                else (existing.get("profile_dir") if existing else None)
            )
            if effective_profile:
                entry["profile_dir"] = effective_profile
            effective_ua = (
                user_agent
                if user_agent is not None and user_agent != ""
                else (existing.get("user_agent") if existing else None)
            )
            if effective_ua:
                entry["user_agent"] = effective_ua
            entry["updated_at"] = float(updated_at if updated_at is not None else time.time())
            data.append(entry)
            self._write_saved_accounts_unlocked(data)

    def remove_saved_account(self, email: str) -> Optional[str]:
        removed_profile = None
        target_c = canonicalize_email(email)
        with self._file_lock:
            data = self._read_saved_accounts_unlocked()
            kept = []
            for acc in data:
                acc_email = str(acc.get("email") or "")
                if acc_email == email or (target_c and canonicalize_email(acc_email) == target_c):
                    removed_profile = acc.get("profile_dir")
                else:
                    kept.append(acc)
            self._write_saved_accounts_unlocked(kept)
        return removed_profile

    def _cleanup_profile_dir(self, email: str, profile_dir: Optional[str] = None):
        candidates = []
        if profile_dir:
            candidates.append(resolve_profile_dir(email, profile_dir))
        candidates.append(resolve_profile_dir(email))
        profiles_root = get_profiles_root().resolve()
        for cand in candidates:
            try:
                resolved = cand.resolve()
                if resolved.parent == profiles_root and resolved.is_dir():
                    shutil.rmtree(resolved, ignore_errors=True)
            except Exception:
                pass

    def flush_all(self):
        for node in self.accounts:
            node.sync_cookies_if_rotated(self.save_account)

    async def close_all(self):
        if self._bg_retry_task and not self._bg_retry_task.done():
            self._bg_retry_task.cancel()
            try:
                await self._bg_retry_task
            except (asyncio.CancelledError, Exception):
                pass
        self._bg_retry_task = None
        self.flush_all()
        for node in self.accounts:
            await node.close()
        self.accounts = []

    def _schedule_transient_recovery(self):
        if self._bg_retry_task and not self._bg_retry_task.done():
            return
        pending = [a for a in self.accounts if not a.ready and a._last_init_transient]
        if not pending:
            return

        async def _runner():
            for delay in (15.0, 45.0, 120.0):
                await asyncio.sleep(delay)
                targets = [a for a in list(self.accounts) if not a.ready and a._last_init_transient]
                if not targets:
                    return
                for node in targets:
                    if node.ready or node.initializing:
                        continue
                    ok = await node.initialize(self.save_account)
                    if ok:
                        print(f"[+] Account Recovered: {node.email}")
                        node.emit_meta()
                        await node.refresh_quota(force=True, save_stats_cb=self.save_node_stats, emit=True)
                    await asyncio.sleep(1.0)

        try:
            self._bg_retry_task = asyncio.create_task(_runner())
        except Exception:
            pass

    async def init_all(self):
        self.initializing = True
        try:
            await self.close_all()
            with self._file_lock:
                raw_saved = self._read_saved_accounts_unlocked()
                saved, duplicates = dedupe_accounts_list(raw_saved)
                self.last_duplicates_found = duplicates
                if duplicates:
                    self._write_saved_accounts_unlocked(saved)
                    for dup in duplicates:
                        print(
                            f"[!] Duplicate Gmail detected during verification: "
                            f"'{dup['duplicate_email']}' matched '{dup['kept_email']}' ({dup['reason']}) — removed duplicate."
                        )
            if not saved:
                print("[!] No accounts in pool. Use '--login' or OD Dub Studio Pro Settings to add Google accounts.")
                return
            init_sem = asyncio.Semaphore(5)
            stats_map = self.load_usage_stats()
            tasks = []
            for idx, item in enumerate(saved):
                node = AccountNode(
                    item["email"],
                    item["psid"],
                    item.get("psidts", ""),
                    item.get("cookies"),
                    profile_dir=item.get("profile_dir"),
                    user_agent=item.get("user_agent"),
                    updated_at=item.get("updated_at", 0.0),
                )
                node.apply_persisted_stats(stats_map.get(canonicalize_email(item["email"])))
                node.initializing = True
                self.accounts.append(node)
                tasks.append(
                    node.initialize(
                        self.save_account,
                        stagger_delay=min(idx * 0.10, 0.8),
                        init_semaphore=init_sem,
                    )
                )
            await asyncio.gather(*tasks, return_exceptions=True)
            self._schedule_transient_recovery()
            try:
                await asyncio.wait_for(self.refresh_all_quotas(force=True), timeout=12.0)
            except Exception:
                pass
        finally:
            self.initializing = False

    async def init_single_account(self, email: str) -> Dict[str, Any]:
        saved = self.load_saved_accounts()
        stats_map = self.load_usage_stats()
        target_c = canonicalize_email(email)
        item = next(
            (acc for acc in saved if acc.get("email") == email or (target_c and canonicalize_email(acc.get("email", "")) == target_c)),
            None,
        )
        if not item:
            return {"success": False, "error": f"Account {email} not found in saved pool."}

        for a in self.accounts:
            if a.email == item["email"] or (target_c and canonicalize_email(a.email) == target_c):
                a.email = item["email"]
                a.psid = item["psid"]
                a.psidts = item.get("psidts", "")
                a.cookies = item.get("cookies") or []
                a.profile_dir = item.get("profile_dir") or a.profile_dir
                a.user_agent = item.get("user_agent") or a.user_agent
                a.updated_at = item.get("updated_at", 0.0)
                a.apply_persisted_stats(stats_map.get(canonicalize_email(a.email)))
                ok = await a.initialize(self.save_account)
                if ok:
                    await a.refresh_quota(force=True, save_stats_cb=self.save_node_stats, emit=True)
                return {"success": ok, "error": a.last_error}

        node = AccountNode(
            item["email"],
            item["psid"],
            item.get("psidts", ""),
            item.get("cookies"),
            profile_dir=item.get("profile_dir"),
            user_agent=item.get("user_agent"),
            updated_at=item.get("updated_at", 0.0),
        )
        node.apply_persisted_stats(stats_map.get(canonicalize_email(node.email)))
        self.accounts.append(node)
        ok = await node.initialize(self.save_account)
        if ok:
            await node.refresh_quota(force=True, save_stats_cb=self.save_node_stats, emit=True)
        return {"success": ok, "error": node.last_error}

    async def add_and_init_account(
        self,
        email: str,
        psid: str,
        psidts: str,
        cookies: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        saved = self.load_saved_accounts()
        dup = find_duplicate_account(saved, email=email, psid=psid)
        if dup:
            matched, reason = dup
            return {
                "success": False,
                "duplicate": True,
                "existing_email": matched.get("email", ""),
                "reason": reason,
                "error": f"Duplicate account ({reason}) already exists in pool as {matched.get('email', '')}.",
            }
        self.save_account(email, psid, psidts, cookies=cookies)
        return await self.init_single_account(email)

    async def remove_account(self, email: str):
        removed_profile = self.remove_saved_account(email)
        self.remove_node_stats(email)
        target_c = canonicalize_email(email)
        kept = []
        for a in self.accounts:
            if a.email == email or (target_c and canonicalize_email(a.email) == target_c):
                removed_profile = removed_profile or a.profile_dir
                await a.close()
            else:
                kept.append(a)
        self.accounts = kept
        self._cleanup_profile_dir(email, removed_profile)

    async def get_next_account(self, exclude_emails: Optional[set] = None, prefer_trusted: bool = False) -> AccountNode:
        excluded = exclude_emails or set()
        now = time.time()
        async with self.router_lock:
            ready_accounts = [
                acc for acc in self.accounts
                if acc.ready and acc.email not in excluded and now >= acc.cooldown_until
            ]
            if not ready_accounts:
                cooling = [
                    acc for acc in self.accounts
                    if acc.ready and acc.email not in excluded and acc.cooldown_until > now
                ]
                if cooling:
                    min_wait = max(1, int(min(a.cooldown_until for a in cooling) - now))
                    raise HTTPException(
                        status_code=429,
                        detail=f"All pooled Gemini accounts are temporarily cooling down (retry in ~{min_wait}s).",
                    )
                raise HTTPException(
                    status_code=503,
                    detail="No active Gemini accounts in the pool. Please log in to a Google account in Gemini Router.",
                )

            selected = min(
                ready_accounts,
                key=lambda acc: acc.routing_rank(now=now, prefer_trusted=prefer_trusted),
            )
            selected.in_flight += 1
            selected.last_used_at = now
            selected.emit_meta()
            return selected


pool = GeminiRouterPool()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    pool.init_task = asyncio.create_task(pool.init_all())
    try:
        yield
    finally:
        if pool.init_task and not pool.init_task.done():
            pool.init_task.cancel()
        await pool.close_all()


app = FastAPI(title="Gemini Local Gateway / Router", lifespan=lifespan)

# Allow local Electron renderer / localhost tools without wildcard+credentials issue
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$|^app://.*$|^file://.*$",
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


def map_model_name(requested_model: Optional[str]) -> str:
    if not requested_model:
        return "gemini-3-flash"
    raw = requested_model.strip()
    m = raw.lower()
    if m in VALID_MODEL_NAMES:
        return m
    if "thinking" in m:
        return "gemini-3-flash-thinking"
    if "pro" in m:
        return "gemini-3-pro"
    if "flash" in m or "lite" in m:
        return "gemini-3-flash"
    return "unspecified"


DATA_IMAGE_RE = re.compile(r"^data:image/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$", re.IGNORECASE)
MAX_INLINE_IMAGE_BYTES = 10 * 1024 * 1024


def extract_images_from_messages(messages: List[ChatMessage], temp_dir: str) -> List[str]:
    image_paths: List[str] = []
    for msg in messages:
        if not isinstance(msg.content, list):
            continue
        for part in msg.content:
            if not isinstance(part, dict) or part.get("type") != "image_url":
                continue
            img_obj = part.get("image_url")
            raw_url = img_obj.get("url", "") if isinstance(img_obj, dict) else str(img_obj or "")
            match = DATA_IMAGE_RE.match(raw_url.strip())
            if not match:
                continue
            ext = match.group(1).lower()
            if ext == "jpeg":
                ext = "jpg"
            try:
                raw_bytes = base64.b64decode(match.group(2), validate=True)
            except Exception:
                continue
            if not raw_bytes or len(raw_bytes) > MAX_INLINE_IMAGE_BYTES:
                continue
            out_path = os.path.join(temp_dir, f"vision_{len(image_paths)}.{ext}")
            Path(out_path).write_bytes(raw_bytes)
            image_paths.append(out_path)
    return image_paths


def build_prompt_from_messages(messages: List[ChatMessage]) -> str:
    sys_parts = []
    other_parts = []
    for msg in messages:
        text_content = ""
        if isinstance(msg.content, str):
            text_content = msg.content
        elif isinstance(msg.content, list):
            for part in msg.content:
                if isinstance(part, dict) and part.get("type") == "text":
                    text_content += part.get("text", "")
        text_content = text_content.strip()
        if not text_content:
            continue
        if msg.role == "system":
            sys_parts.append(text_content)
        elif msg.role == "user":
            other_parts.append(text_content)
        elif msg.role == "assistant":
            other_parts.append(f"Assistant reply:\n{text_content}")
    if sys_parts and len(other_parts) == 1:
        return f"{chr(10).join(sys_parts)}\n\nInput JSON:\n{other_parts[0]}".strip()
    return "\n\n".join(sys_parts + other_parts).strip()


@app.get("/")
async def root():
    return {
        "service": "Gemini Web Gateway",
        "status": "online",
        "accounts_ready": sum(1 for a in pool.accounts if a.ready),
        "total_accounts": len(pool.accounts),
        "accounts_file": str(ACCOUNTS_FILE),
    }


@app.get("/v1/models")
async def list_models():
    now_ts = int(time.time())
    return {
        "object": "list",
        "data": [
            {"id": "gemini-3-flash", "object": "model", "created": now_ts, "owned_by": "google-web-pool"},
            {"id": "gemini-3-pro", "object": "model", "created": now_ts, "owned_by": "google-web-pool"},
            {"id": "gemini-3-flash-thinking", "object": "model", "created": now_ts, "owned_by": "google-web-pool"},
            {"id": "unspecified", "object": "model", "created": now_ts, "owned_by": "google-web-pool"},
        ],
    }


@app.get("/pool/status")
async def pool_status():
    now = time.time()
    saved = pool.load_saved_accounts()
    for a in pool.accounts:
        a._roll_daily_stats_if_needed()
    return {
        "initializing": pool.initializing,
        "total_in_pool": len(pool.accounts),
        "saved_in_file": len(saved),
        "ready": sum(1 for a in pool.accounts if a.ready),
        "in_flight": sum(a.in_flight for a in pool.accounts),
        "served": sum(a.served for a in pool.accounts),
        "served_today": sum(a.served_today for a in pool.accounts),
        "accounts_file": str(ACCOUNTS_FILE),
        "duplicate_warnings": pool.last_duplicates_found,
        "accounts": [a.to_status_dict(now) for a in pool.accounts],
    }


@app.post("/pool/refresh_quota")
async def refresh_quota_api(req: Optional[RefreshQuotaRequest] = None):
    target_email = (req.email or "").strip() if req else ""
    refreshed = await pool.refresh_all_quotas(force=True, email_filter=target_email)
    status_payload = await pool_status()
    status_payload["refreshed"] = refreshed
    status_payload["success"] = True
    return status_payload


@app.post("/pool/add_account")
async def add_account_api(req: AddAccountRequest):
    res = await pool.add_and_init_account(req.email.strip(), req.psid.strip(), (req.psidts or "").strip())
    return {
        "success": res["success"],
        "duplicate": bool(res.get("duplicate")),
        "existing_email": res.get("existing_email", ""),
        "reason": res.get("reason", ""),
        "error": res.get("error", ""),
        "email": req.email.strip(),
        "ready": res["success"],
        "total_accounts": len(pool.accounts),
    }


@app.post("/pool/remove_account")
async def remove_account_api(req: RemoveAccountRequest):
    await pool.remove_account(req.email.strip())
    return {
        "success": True,
        "email": req.email.strip(),
        "total_accounts": len(pool.accounts),
    }


@app.post("/pool/reload")
async def reload_pool_api():
    await pool.init_all()
    return {
        "success": True,
        "total_in_pool": len(pool.accounts),
        "ready": sum(1 for a in pool.accounts if a.ready),
    }


@app.post("/pool/init_account")
async def init_account_api(req: InitAccountRequest):
    res = await pool.init_single_account(req.email.strip())
    return {
        "success": res["success"],
        "error": res.get("error", ""),
        "email": req.email.strip(),
        "ready": res["success"],
        "total_in_pool": len(pool.accounts),
    }


@app.post("/pool/flush")
async def flush_pool_api():
    pool.flush_all()
    return {"success": True, "total_in_pool": len(pool.accounts)}


@app.post("/pool/clear_errors")
async def clear_errors_api(req: ClearErrorsRequest):
    target = (req.email or "").strip()
    target_c = canonicalize_email(target) if target else ""
    cleared = 0
    for node in pool.accounts:
        if target and node.email != target and canonicalize_email(node.email) != target_c:
            continue
        node.last_error = ""
        node.last_error_at = 0.0
        node.consecutive_errors = 0
        node.error_count = 0
        node.cooldown_until = 0.0
        cleared += 1
    return {"success": True, "cleared": cleared, "total_in_pool": len(pool.accounts)}


CANNED_GEMINI_WEB_ERROR_PHRASES = (
    "i encountered an error doing what you asked",
    "i'm having a hard time fulfilling your request",
    "i seem to be encountering an error",
    "try something else for you",
    "can i help you with something else instead",
    "something went wrong and no response",
    "couldn't complete your request",
    "我只是一个语言模型",
    "超出了我的程序逻辑",
    "我遇到了错误",
    "无法完成你的请求",
)


def is_gemini_web_canned_error(text: str) -> bool:
    s = str(text or "").strip().lower()
    if not s or len(s) > 320:
        return False
    return any(phrase in s for phrase in CANNED_GEMINI_WEB_ERROR_PHRASES)


async def _reconnect_if_closed(node: AccountNode) -> None:
    if node.initializing or node._recovering:
        return
    node._recovering = True
    try:
        print(f"[*] Reconnecting closed session for {node.email}...")
        await node.initialize(pool.save_account)
    except Exception as rec_err:
        print(f"[!] Reconnect failed for {node.email}: {rec_err}")
    finally:
        node._recovering = False


def _sanitize_windows_filename(name: str, fallback: str = "translated_image") -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\r\n\t]+', " ", str(name or ""))
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip(" .")
    if len(cleaned) > 110:
        cleaned = cleaned[:110].rstrip(" .")
    return cleaned or fallback


def _sanitize_prompt_phrase(text: str) -> str:
    return re.sub(r'["\'`\r\n\t]+', " ", str(text or "")).strip()


def _make_ocr_thumbnail(image_path: Path, out_path: Path, max_dim: int = 768) -> Path:
    try:
        from PIL import Image as PILImage

        with PILImage.open(image_path) as im:
            im_rgb = im.convert("RGB")
            im_rgb.thumbnail((max_dim, max_dim))
            im_rgb.save(out_path, format="JPEG", quality=88)
            return out_path
    except Exception:
        return image_path


def _parse_json_object_safe(raw_text: str) -> Dict[str, Any]:
    cleaned = re.sub(r"```(?:json)?", "", str(raw_text or ""), flags=re.I).strip()
    m = re.search(r"\{[\s\S]*\}", cleaned)
    if not m:
        return {}
    try:
        parsed = json.loads(m.group(0))
        return parsed if isinstance(parsed, dict) else {}
    except Exception:
        return {}


def _build_clean_image_edit_prompt(regions: List[Dict[str, Any]], custom_khmer_text: str = "") -> str:
    custom_clean = _sanitize_prompt_phrase(custom_khmer_text)
    if custom_clean:
        return (
            f"Edit this poster image: replace all main Chinese and English text on the poster with the Khmer text {custom_clean} "
            "and remove any leftover foreign subtitle or watermark text. "
            "Render the Khmer script accurately with proper Khmer characters and subscripts in the exact same typography style, "
            "colors, glow effect, size hierarchy, and position while keeping every character, face, and background artwork identical."
        )

    replace_clauses: List[str] = []
    remove_clauses: List[str] = []
    for reg in regions or []:
        if not isinstance(reg, dict):
            continue
        act = str(reg.get("action") or "replace").strip().lower()
        kh = _sanitize_prompt_phrase(reg.get("khmer") or "")
        pos = _sanitize_prompt_phrase(reg.get("position") or "text area")
        role = _sanitize_prompt_phrase(reg.get("role") or "text")
        # Keep only Khmer script and positional/role descriptions (avoid Chinese/quotes that trigger Web glitches)
        if act == "remove" or not re.search(r"[\u1780-\u17b3]", kh):
            remove_clauses.append(f"the {role} at {pos}")
        else:
            replace_clauses.append(f"replace the {role} at {pos} with the Khmer text {kh}")

    if not replace_clauses:
        return (
            "Edit this poster image: translate every single Chinese character and English subtitle into natural Khmer script "
            "so zero Chinese or Latin letters remain anywhere on the image. Render the Khmer script accurately in the exact same "
            "3D typography style, colors, glow effect, and position while keeping every character, face, and background identical."
        )

    prompt_body = ", ".join(replace_clauses)
    if remove_clauses:
        prompt_body += ", and cleanly remove " + ", ".join(remove_clauses)
    return (
        f"Edit this poster image: {prompt_body}. "
        "Remove every single Chinese character and Latin letter so only Khmer script appears on the poster. "
        "Render the Khmer script accurately in the exact same 3D typography style, colors, glow effect, "
        "character portrait, lighting, and background artwork."
    )


async def _call_with_hard_timeout(coro, timeout_sec: float, grace_sec: float = 3.0):
    task = asyncio.create_task(coro)
    done, _ = await asyncio.wait({task}, timeout=timeout_sec)
    if task in done:
        return task.result()
    task.cancel()
    done_cancel, _ = await asyncio.wait({task}, timeout=grace_sec)
    if task in done_cancel:
        try:
            task.result()
        except BaseException:
            pass
    else:
        task.add_done_callback(lambda t: None if t.cancelled() else t.exception())
    raise GeminiTimeoutError(f"Gemini request timed out after {timeout_sec:.0f}s")


async def _run_vision_json_step(
    prompt: str,
    image_file: Path,
    exclude_emails: Optional[set] = None,
    timeout_sec: float = 28.0,
    max_tries: int = 2,
) -> Tuple[Dict[str, Any], str]:
    ready_count = sum(1 for a in pool.accounts if a.ready)
    attempts = max(1, min(max_tries, ready_count))
    tried = set(exclude_emails or set())
    for _ in range(attempts):
        node = await pool.get_next_account(exclude_emails=tried, prefer_trusted=True)
        tried.add(node.email)
        try:
            async with node.lock:
                if not node.ready or time.time() < node.cooldown_until:
                    continue
                has_client_timeout = hasattr(node.client, "timeout")
                has_watchdog = hasattr(node.client, "watchdog_timeout")
                prev_client_timeout = getattr(node.client, "timeout", 450)
                prev_watchdog = getattr(node.client, "watchdog_timeout", 120)
                prev_timeout = getattr(node.client.client, "timeout", 45) if node.client and node.client.client else 45
                try:
                    if has_client_timeout:
                        node.client.timeout = float(timeout_sec)
                    if has_watchdog:
                        node.client.watchdog_timeout = min(25.0, float(timeout_sec))
                    if node.client and node.client.client:
                        node.client.client.timeout = int(max(10, timeout_sec + 5))
                    await pool.pace_dispatch(0.05)
                    resp = await _call_with_hard_timeout(
                        node.client.generate_content(
                            prompt,
                            files=[str(image_file)],
                            model="gemini-3-flash",
                            temporary=True,
                        ),
                        timeout_sec=timeout_sec,
                    )
                    parsed = _parse_json_object_safe(resp.text or "")
                    node._roll_daily_stats_if_needed()
                    node.served += 1
                    node.served_today += 1
                    node.sync_cookies_if_rotated(pool.save_account)
                    pool.save_node_stats(node)
                    return parsed, node.email
                finally:
                    if has_client_timeout:
                        node.client.timeout = prev_client_timeout
                    if has_watchdog:
                        node.client.watchdog_timeout = prev_watchdog
                    if node.client and node.client.client:
                        node.client.client.timeout = prev_timeout
        except Exception:
            node.cooldown_until = time.time() + 25
        finally:
            node.in_flight = max(0, node.in_flight - 1)
            node.emit_meta()
    return {}, ""


def _resolve_unique_image_dest(out_dir: Path, stem: str, ext: str, src_path: Optional[Path] = None) -> Path:
    safe_stem = _sanitize_windows_filename(stem, "translated_image")
    safe_ext = ext if ext.startswith(".") else f".{ext}"
    cand = out_dir / f"{safe_stem}{safe_ext}"
    src_resolved = src_path.resolve() if src_path else None
    if src_resolved and cand.resolve() == src_resolved:
        safe_stem = f"{safe_stem}_kh"
        cand = out_dir / f"{safe_stem}{safe_ext}"
    idx = 2
    while cand.exists():
        cand = out_dir / f"{safe_stem} ({idx}){safe_ext}"
        idx += 1
    return cand


@app.post("/v1/images/translate")
async def translate_image_api(req: ImageTranslateRequest):
    src_path_str = str(req.image_path or "").strip()
    src_path: Optional[Path] = Path(src_path_str) if src_path_str else None
    if src_path is not None and not src_path.is_file():
        raise HTTPException(status_code=400, detail=f"Source image file not found: {src_path}")

    if not src_path and not str(req.image_data_url or "").strip():
        raise HTTPException(status_code=400, detail="Either image_path or image_data_url is required.")

    target_model = map_model_name(req.model or "gemini-3-pro")
    ready_count = sum(1 for a in pool.accounts if a.ready)
    max_attempts = max(1, min(3, ready_count))
    overall_deadline = time.monotonic() + 210.0

    with ExitStack() as tmp_stack:
        tmp_dir = Path(tmp_stack.enter_context(tempfile.TemporaryDirectory(prefix="gemini_img_tr_")))
        input_file_path: Path
        if src_path is not None:
            input_file_path = src_path
            src_ext = src_path.suffix.lower() if src_path.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp") else ".jpg"
            src_stem = src_path.stem
            default_out_dir = src_path.parent
        else:
            match = DATA_IMAGE_RE.match(str(req.image_data_url or "").strip())
            if not match:
                raise HTTPException(status_code=400, detail="Invalid image_data_url format.")
            ext_raw = match.group(1).lower()
            src_ext = ".jpg" if ext_raw == "jpeg" else f".{ext_raw}"
            src_stem = "translated_image"
            input_file_path = tmp_dir / f"source_input{src_ext}"
            input_file_path.write_bytes(base64.b64decode(match.group(2)))
            default_out_dir = APP_ROOT / "builds"

        out_dir = Path(req.output_dir.strip()) if str(req.output_dir or "").strip() else default_out_dir
        out_dir.mkdir(parents=True, exist_ok=True)

        custom_kh = str(req.custom_khmer_text or "").strip()
        ocr_thumb = _make_ocr_thumbnail(input_file_path, tmp_dir / "src_ocr.jpg", max_dim=512)

        # Stage 1: Fast Vision OCR + Khmer translation on lightweight thumbnail so EVERY calligraphy/vertical/pinyin region is identified
        stage1_regions: List[Dict[str, Any]] = []
        stage1_title = ""
        stage1_account = ""
        stage1_already_khmer_only = False
        if not custom_kh:
            ocr_prompt = (
                "Carefully inspect ALL text on this poster image—including large stylized brush calligraphy, "
                "vertical season labels (like 第一季/第二季/第三季/第四季), small badges, red seal stamps, and Romanized/English subtitles.\n"
                "Translate the main title and season label into natural, idiomatic Khmer script (អក្សរខ្មែរ ONLY — NEVER Romanized Khmer!).\n"
                "Mark any Romanized/pinyin subtitle (like WOWANGUDIYI) or tiny studio stamp as action='remove' so no Chinese or English text remains.\n"
                "Set has_foreign_text=false ONLY if ALL visible text on the image is already pure Khmer script with zero Chinese characters or English/Romanized words.\n"
                'Return ONLY valid JSON: {"has_foreign_text": true|false, "regions": [{"original": "...", "khmer": "...", "action": "replace|remove", "role": "main title|vertical season text|English subtitle|red stamp", "position": "bottom center|middle right|bottom"}], "full_khmer_title": "..."}'
            )
            parsed_ocr, stage1_account = await _run_vision_json_step(
                ocr_prompt, ocr_thumb, timeout_sec=28.0, max_tries=2
            )
            stage1_regions = parsed_ocr.get("regions") if isinstance(parsed_ocr.get("regions"), list) else []
            stage1_title = str(parsed_ocr.get("full_khmer_title") or "").strip()
            has_foreign_flag = parsed_ocr.get("has_foreign_text")
            any_foreign_orig = any(
                re.search(r"[\u4e00-\u9fff]|[A-Za-z]{3,}", str(reg.get("original") or ""))
                for reg in stage1_regions
                if isinstance(reg, dict)
            )
            stage1_already_khmer_only = bool(
                parsed_ocr
                and has_foreign_flag is False
                and not any_foreign_orig
                and re.search(r"[\u1780-\u17b3]", stage1_title)
            )
            print(f"[ImageTranslate Stage1 OCR] title={stage1_title!r} regions={len(stage1_regions)} khmer_only={stage1_already_khmer_only}")

        if stage1_already_khmer_only:
            best_raw_path = input_file_path
            used_account = stage1_account or "local"
            used_model = "resize-only-khmer"
            khmer_title = stage1_title
            detected_lines = [stage1_title]
            max_attempts = 0
        else:
            max_attempts = max(1, min(3, ready_count))

        edit_prompt = _build_clean_image_edit_prompt(stage1_regions, custom_khmer_text=custom_kh)

        tried_emails = set()
        if stage1_account and ready_count > 1:
            # Prefer a fresh account for Stage 2 image editing so consecutive file-upload glitches don't hit the same session
            tried_emails.add(stage1_account)

        last_error: Optional[Exception] = None
        if not stage1_already_khmer_only:
            best_raw_path = None
            used_account = ""
            used_model = target_model
            khmer_title = re.sub(r"\s+", " ", custom_kh).strip() if custom_kh else stage1_title
            detected_lines = [ln.strip() for ln in custom_kh.splitlines() if ln.strip()] if custom_kh else []
        leftover_retries = 0

        for attempt_idx in range(max_attempts):
            remaining_budget = overall_deadline - time.monotonic()
            if best_raw_path and best_raw_path.is_file() and remaining_budget < 95.0:
                break
            if remaining_budget <= 15.0:
                break
            if len(tried_emails) >= ready_count:
                tried_emails.clear()
            node = await pool.get_next_account(exclude_emails=tried_emails, prefer_trusted=True)
            tried_emails.add(node.email)
            attempt_raw_path: Optional[Path] = None
            try:
                async with node.lock:
                    if not node.ready or time.time() < node.cooldown_until:
                        continue
                    primary_model = target_model if (attempt_idx < 2 or target_model != "gemini-3-pro") else "gemini-3-flash"
                    candidates = [primary_model]
                    for fallback_m in ("gemini-3-pro", "gemini-3-flash", "unspecified"):
                        if fallback_m not in candidates:
                            candidates.append(fallback_m)

                    resp = None
                    chosen_model = primary_model
                    has_client_timeout = hasattr(node.client, "timeout")
                    has_watchdog = hasattr(node.client, "watchdog_timeout")
                    prev_client_timeout = getattr(node.client, "timeout", 450)
                    prev_watchdog = getattr(node.client, "watchdog_timeout", 120)
                    prev_timeout = getattr(node.client.client, "timeout", 45) if node.client and node.client.client else 45
                    try:
                        for c_idx, cand_m in enumerate(candidates):
                            rem_for_call = overall_deadline - time.monotonic()
                            if rem_for_call <= 15.0:
                                raise GeminiTimeoutError("Overall image translation time budget exceeded")
                            step_cap = 105.0
                            step_timeout = min(step_cap, max(20.0, rem_for_call - 5.0))
                            if has_client_timeout:
                                node.client.timeout = float(step_timeout)
                            if has_watchdog:
                                node.client.watchdog_timeout = min(45.0, float(step_timeout))
                            if node.client and node.client.client:
                                node.client.client.timeout = int(min(120, max(20, step_timeout + 8)))
                            try:
                                await pool.pace_dispatch(0.08)
                                print(f"[ImageTranslate Stage2] Attempt {attempt_idx + 1}/{max_attempts} -> {node.email} | Model: {cand_m} | Timeout: {step_timeout:.0f}s | File: {input_file_path.name}")
                                resp = await _call_with_hard_timeout(
                                    node.client.generate_content(
                                        edit_prompt,
                                        files=[str(input_file_path)],
                                        model=cand_m,
                                        temporary=True,
                                    ),
                                    timeout_sec=step_timeout,
                                )
                                chosen_model = cand_m
                                if not getattr(resp, "images", None):
                                    txt_preview = (resp.text or "").strip()
                                    if is_gemini_web_canned_error(txt_preview):
                                        raise GeminiError(f"Gemini Web glitch ({cand_m}): {txt_preview[:100]}")
                                    raise GeminiError(f"No edited image returned by {cand_m} on {node.email}")
                                break
                            except ModelInvalid:
                                if c_idx + 1 < len(candidates):
                                    continue
                                raise

                        gen_img = resp.images[0]
                        save_timeout = min(35.0, max(12.0, overall_deadline - time.monotonic() + 5.0))
                        raw_saved = await _call_with_hard_timeout(
                            gen_img.save(
                                path=str(tmp_dir),
                                filename=f"edited_raw_{attempt_idx}",
                                full_size=True,
                                client=node.client.client,
                            ),
                            timeout_sec=save_timeout,
                        )
                        attempt_raw_path = Path(raw_saved)
                        used_account = node.email
                        used_model = chosen_model
                    finally:
                        if has_client_timeout:
                            node.client.timeout = prev_client_timeout
                        if has_watchdog:
                            node.client.watchdog_timeout = prev_watchdog
                        if node.client and node.client.client:
                            node.client.client.timeout = prev_timeout

                    node._roll_daily_stats_if_needed()
                    node.served += 1
                    node.served_today += 1
                    node.consecutive_errors = 0
                    node.last_error = ""
                    node.last_error_at = 0.0
                    node.sync_cookies_if_rotated(pool.save_account)
                    pool.save_node_stats(node)
                    pool.schedule_quota_refresh(node, delay=2.5, force=False)
            except (UsageLimitExceeded, TemporarilyBlocked) as e:
                node._roll_daily_stats_if_needed()
                node.cooldown_until = time.time() + 180
                node.consecutive_errors += 1
                node.error_count += 1
                node.errors_today += 1
                node.last_error = str(e)
                node.last_error_at = time.time()
                pool.save_node_stats(node)
                last_error = e
                continue
            except AuthError as e:
                node._roll_daily_stats_if_needed()
                node.ready = False
                node.error_count += 1
                node.errors_today += 1
                node.last_error = str(e)
                node.last_error_at = time.time()
                pool.save_node_stats(node)
                last_error = e
                if node.has_persistent_profile():
                    asyncio.create_task(node._handle_background_auth_expired(pool.save_account))
                continue
            except (GeminiError, APIError, GeminiTimeoutError, Exception) as e:
                node._roll_daily_stats_if_needed()
                err_msg = str(e).strip() or type(e).__name__
                is_transient_net = is_transient_network_error(e)
                is_web_glitch = is_gemini_web_canned_error(err_msg) or "No edited image" in err_msg
                node.consecutive_errors += 1
                node.error_count += 1
                node.errors_today += 1
                cooldown_sec = (
                    30
                    if isinstance(e, (GeminiTimeoutError, asyncio.TimeoutError))
                    else (10 if (is_transient_net or is_web_glitch) and node.consecutive_errors == 1 else 25)
                )
                node.cooldown_until = time.time() + cooldown_sec
                last_error = e
                # Do not poison healthy accounts into red Error state on single transient curl/network drops or web glitches
                if not is_transient_net and not is_web_glitch and node.consecutive_errors >= 4:
                    node.last_error = err_msg
                    node.last_error_at = time.time()
                    print(f"[ImageTranslate Stage2 Err] {node.email} -> {type(e).__name__}: {err_msg}")
                elif (is_transient_net or is_web_glitch) and node.consecutive_errors >= 6:
                    node.last_error = err_msg
                    node.last_error_at = time.time()
                    print(f"[ImageTranslate Stage2 Err] {node.email} -> {type(e).__name__}: {err_msg}")
                else:
                    print(f"[!] Transient image fail on {node.email} (cooling {cooldown_sec}s, failing over): {err_msg}")
                if is_transient_net and (node.client is None or not getattr(node.client, "_running", True)):
                    asyncio.create_task(_reconnect_if_closed(node))
                pool.save_node_stats(node)
                continue
            finally:
                node.in_flight = max(0, node.in_flight - 1)
                node.emit_meta()

            if attempt_raw_path and attempt_raw_path.is_file():
                best_raw_path = attempt_raw_path
                # Skip slow Stage 3 re-scan when Stage 1 already yielded a valid Khmer title (saves ~12-90s per poster)
                need_stage3 = bool(req.auto_ocr_title) and not custom_kh and not re.search(r"[\u1780-\u17b3]", khmer_title)
                rem_after_save = overall_deadline - time.monotonic()
                if need_stage3 and rem_after_save >= 28.0:
                    ver_thumb = _make_ocr_thumbnail(attempt_raw_path, tmp_dir / f"ver_{attempt_idx}.jpg", max_dim=640)
                    ver_prompt = (
                        "Inspect this edited poster image carefully. Read all Khmer text rendered on it, "
                        "and check if ANY untranslated Chinese characters or Romanized/English title text still remain visible.\n"
                        'Return ONLY valid JSON: {"khmer_title": "...", "lines": ["..."], "remaining_non_khmer": ["..."], "has_untranslated_text": true|false}'
                    )
                    ver_json, _ = await _run_vision_json_step(
                        ver_prompt,
                        ver_thumb,
                        exclude_emails={used_account},
                        timeout_sec=min(25.0, max(12.0, rem_after_save - 3.0)),
                        max_tries=1,
                    )
                    ver_title = str(ver_json.get("khmer_title") or "").strip()
                    ver_lines = [str(x).strip() for x in (ver_json.get("lines") or []) if str(x).strip()]
                    rem_non_kh = [str(x).strip() for x in (ver_json.get("remaining_non_khmer") or []) if str(x).strip()]
                    has_leftover = any(
                        re.search(r"[\u4e00-\u9fff]|[A-Za-z]{4,}", item) for item in rem_non_kh
                    ) or (bool(ver_json.get("has_untranslated_text")) and bool(rem_non_kh))
                    if ver_title and re.search(r"[\u1780-\u17b3]", ver_title):
                        khmer_title = ver_title
                    if ver_lines:
                        detected_lines = ver_lines
                    print(f"[ImageTranslate Stage3 Verify] title={khmer_title!r} leftover={rem_non_kh} has_leftover={has_leftover}")
                    if (
                        has_leftover
                        and leftover_retries < 1
                        and attempt_idx + 1 < max_attempts
                        and (overall_deadline - time.monotonic()) >= 95.0
                    ):
                        leftover_retries += 1
                        last_error = GeminiError(f"Generated image still had untranslated text: {rem_non_kh}")
                        continue
                last_error = None
                break

        if not best_raw_path or not best_raw_path.is_file():
            raise HTTPException(
                status_code=502,
                detail=f"Image translation failed across pooled account(s): {last_error or 'No image produced'}",
            )

        explicit_name = str(req.output_filename or "").strip()
        if explicit_name:
            out_stem = Path(explicit_name).stem
            target_ext = Path(explicit_name).suffix.lower() or src_ext
        elif khmer_title and re.search(r"[\u1780-\u17b3]", khmer_title):
            out_stem = khmer_title
            target_ext = src_ext
        elif stage1_title and re.search(r"[\u1780-\u17b3]", stage1_title):
            out_stem = stage1_title
            target_ext = src_ext
        else:
            out_stem = f"{src_stem}_kh"
            target_ext = src_ext

        if target_ext not in (".jpg", ".jpeg", ".png", ".webp"):
            target_ext = ".jpg"

        final_path = _resolve_unique_image_dest(out_dir, out_stem, target_ext, src_path=src_path)
        out_width = 0
        out_height = 0
        out_preset = str(req.output_size or "fb_reels_1080x1920").strip().lower()
        try:
            scripts_dir = str(APP_ROOT / "scripts")
            if scripts_dir not in sys.path:
                sys.path.insert(0, scripts_dir)
            from resize_thumbnail import resize_image_to_preset

            resized_info = resize_image_to_preset(
                best_raw_path,
                final_path,
                preset=out_preset,
                target_ext=target_ext,
            )
            out_width = int(resized_info.get("width") or 0)
            out_height = int(resized_info.get("height") or 0)
            out_preset = str(resized_info.get("preset") or out_preset)
        except Exception as resize_err:
            print(f"[!] Thumbnail resize fallback ({resize_err})")
            try:
                if best_raw_path.suffix.lower() != target_ext:
                    from PIL import Image as PILImage

                    with PILImage.open(best_raw_path) as im:
                        out_width, out_height = im.size
                        if target_ext in (".jpg", ".jpeg"):
                            im.convert("RGB").save(final_path, format="JPEG", quality=95)
                        elif target_ext == ".webp":
                            im.save(final_path, format="WEBP", quality=95)
                        else:
                            im.save(final_path, format="PNG")
                else:
                    shutil.copy2(str(best_raw_path), str(final_path))
            except Exception:
                fallback_dest = _resolve_unique_image_dest(out_dir, out_stem, best_raw_path.suffix or ".png", src_path=src_path)
                shutil.copy2(str(best_raw_path), str(fallback_dest))
                final_path = fallback_dest

        print(f"[+] Image Translated -> {final_path} ({out_width}x{out_height}, preset={out_preset})")
        return JSONResponse(
            {
                "ok": True,
                "output_path": str(final_path),
                "filename": final_path.name,
                "khmer_title": khmer_title or stage1_title,
                "detected_lines": detected_lines,
                "width": out_width,
                "height": out_height,
                "output_size": out_preset,
                "account": used_account,
                "model": used_model,
            }
        )


@app.post("/v1/chat/completions")
async def chat_completions(req: ChatCompletionRequest):
    prompt = build_prompt_from_messages(req.messages)
    if not prompt:
        raise HTTPException(status_code=400, detail="Messages produced an empty prompt.")

    target_model = map_model_name(req.model)
    completion_id = f"chatcmpl-{uuid.uuid4().hex[:12]}"
    created_ts = int(time.time())

    tried_emails = set()
    ready_count = sum(1 for a in pool.accounts if a.ready)
    max_attempts = max(1, min(3, ready_count))
    last_error = None
    output_text = ""

    with ExitStack() as tmp_stack:
        has_image_parts = any(
            isinstance(msg.content, list)
            and any(isinstance(part, dict) and part.get("type") == "image_url" for part in msg.content)
            for msg in req.messages
        )
        image_files: List[str] = []
        if has_image_parts:
            vis_dir = tmp_stack.enter_context(tempfile.TemporaryDirectory(prefix="gemini_router_vis_"))
            image_files = extract_images_from_messages(req.messages, vis_dir)
        req_timeout = 50.0 if image_files else 38.0
        expects_json = ("valid JSON" in prompt or "JSON" in prompt) and ('"km"' in prompt or "km" in prompt)

        async def _generate_with_model_fallback(node: AccountNode, requested: str) -> str:
            effective = pool.resolve_effective_model(requested)
            candidates: List[str] = [effective]
            if effective == "gemini-3-pro":
                candidates.extend(["gemini-3-flash", "unspecified"])
            elif effective != "unspecified":
                candidates.append("unspecified")

            last_model_err: Optional[Exception] = None
            for cand_idx, cand_model in enumerate(candidates):
                try:
                    ready_cnt = sum(1 for a in pool.accounts if a.ready)
                    await pool.pace_dispatch(0.08 if ready_cnt >= 15 else 0.16)
                    vis_tag = f" | Vision={len(image_files)} img" if image_files else ""
                    print(f"[Router] Routing request -> {node.email} | Model: {req.model} -> {cand_model}{vis_tag}")
                    try:
                        resp = await asyncio.wait_for(
                            node.client.generate_content(
                                prompt,
                                files=image_files or None,
                                model=cand_model,
                                temporary=True,
                            ),
                            timeout=req_timeout,
                        )
                    except asyncio.TimeoutError as exc:
                        raise GeminiTimeoutError(f"Gemini Web response timed out after {int(req_timeout)}s on {node.email}") from exc

                    text = (resp.text or "").strip()
                    if not text:
                        raise GeminiError(f"Empty response from Gemini account {node.email}")
                    if is_gemini_web_canned_error(text):
                        raise GeminiError(f"Gemini Web model '{cand_model}' glitch on {node.email}: {text[:100]}")
                    if expects_json and ("{" not in text and "[" not in text):
                        raise GeminiError(f"Non-JSON response from Gemini account {node.email}: {text[:100]}")

                    if cand_model == "gemini-3-pro":
                        pool.note_pro_result(True)
                    return text
                except (ModelInvalid, GeminiError, GeminiTimeoutError) as m_err:
                    last_model_err = m_err
                    if cand_model == "gemini-3-pro":
                        pool.note_pro_result(False, str(m_err))
                    if cand_idx + 1 < len(candidates):
                        next_m = candidates[cand_idx + 1]
                        print(f"[!] Model '{cand_model}' failed on {node.email}, falling back to '{next_m}': {m_err}")
                        continue
                    raise
            if last_model_err is not None:
                raise last_model_err
            raise GeminiError(f"Empty response from Gemini account {node.email}")

        for attempt_idx in range(max_attempts):
            node = await pool.get_next_account(exclude_emails=tried_emails, prefer_trusted=bool(image_files))
            tried_emails.add(node.email)
            try:
                async with node.lock:
                    if not node.ready or time.time() < node.cooldown_until:
                        continue
                    output_text = await _generate_with_model_fallback(node, target_model)
                    had_error = bool(node.last_error or node.consecutive_errors > 0)
                    node._roll_daily_stats_if_needed()
                    node.served += 1
                    node.served_today += 1
                    node.tokens_today += max(1, (len(prompt) + len(output_text)) // 4)
                    node.consecutive_errors = 0
                    node.last_error = ""
                    node.last_error_at = 0.0
                    if had_error:
                        print(f"[+] Account Recovered: {node.email}")
                    node.sync_cookies_if_rotated(pool.save_account)
                    pool.save_node_stats(node)
                    pool.schedule_quota_refresh(node, delay=2.5, force=False)
                    last_error = None
                    break
            except (UsageLimitExceeded, TemporarilyBlocked) as e:
                node._roll_daily_stats_if_needed()
                node.cooldown_until = time.time() + 180
                node.consecutive_errors += 1
                node.error_count += 1
                node.errors_today += 1
                node.last_error = str(e)
                node.last_error_at = time.time()
                pool.save_node_stats(node)
                pool.schedule_quota_refresh(node, delay=0.5, force=True)
                last_error = e
                print(f"[!] Rate/usage limit on {node.email} (cooling 180s): {e}")
            except AuthError as e:
                node._roll_daily_stats_if_needed()
                node.ready = False
                node.error_count += 1
                node.errors_today += 1
                node.last_error = str(e)
                node.last_error_at = time.time()
                pool.save_node_stats(node)
                last_error = e
                print(f"[-] Auth expired on {node.email}: {e}")
                if node.has_persistent_profile():
                    asyncio.create_task(node._handle_background_auth_expired(pool.save_account))
            except (GeminiError, APIError, GeminiTimeoutError, Exception) as e:
                node._roll_daily_stats_if_needed()
                err_txt = str(e)
                is_response_glitch = (
                    "Non-JSON response" in err_txt
                    or "Empty response" in err_txt
                    or "Gemini Web model" in err_txt
                )
                is_transient_net = is_transient_network_error(e)
                node.consecutive_errors += 1
                node.error_count += 1
                node.errors_today += 1
                cooldown_sec = (
                    8
                    if (is_response_glitch or is_transient_net)
                    else (18 if node.consecutive_errors == 1 else 45)
                )
                node.cooldown_until = time.time() + cooldown_sec
                last_error = e
                # Do not poison healthy accounts into red UI alert panel on transient glitches or brief network drops
                if not is_response_glitch and not is_transient_net and node.consecutive_errors >= 4:
                    node.last_error = err_txt
                    node.last_error_at = time.time()
                    print(f"[-] Error on account {node.email}: {e}")
                elif (is_response_glitch or is_transient_net) and node.consecutive_errors >= 6:
                    node.last_error = err_txt
                    node.last_error_at = time.time()
                    print(f"[-] Error on account {node.email}: {e}")
                else:
                    print(f"[!] Transient fail on {node.email} (cooling {cooldown_sec}s, failing over): {e}")
                if is_transient_net and (node.client is None or not getattr(node.client, "_running", True)):
                    asyncio.create_task(_reconnect_if_closed(node))
                pool.save_node_stats(node)
            finally:
                node.in_flight = max(0, node.in_flight - 1)
                node.emit_meta()

    if last_error is not None:
        raise HTTPException(
            status_code=502,
            detail=f"Gemini Web Error across pooled account(s): {last_error}",
        )

    if req.stream:
        async def event_generator():
            chunk = {
                "id": completion_id,
                "object": "chat.completion.chunk",
                "created": created_ts,
                "model": req.model,
                "choices": [{
                    "index": 0,
                    "delta": {"role": "assistant", "content": output_text},
                    "finish_reason": None,
                }],
            }
            yield f"data: {json.dumps(chunk, ensure_ascii=False)}\n\n"
            end_chunk = {
                "id": completion_id,
                "object": "chat.completion.chunk",
                "created": created_ts,
                "model": req.model,
                "choices": [{
                    "index": 0,
                    "delta": {},
                    "finish_reason": "stop",
                }],
            }
            yield f"data: {json.dumps(end_chunk, ensure_ascii=False)}\n\n"
            yield "data: [DONE]\n\n"

        return StreamingResponse(event_generator(), media_type="text/event-stream")

    return JSONResponse({
        "id": completion_id,
        "object": "chat.completion",
        "created": created_ts,
        "model": req.model,
        "choices": [{
            "index": 0,
            "message": {
                "role": "assistant",
                "content": output_text,
            },
            "finish_reason": "stop",
        }],
        "usage": {
            "prompt_tokens": len(prompt) // 4,
            "completion_tokens": len(output_text) // 4,
            "total_tokens": (len(prompt) + len(output_text)) // 4,
        },
    })


async def _detect_google_email_from_page(page) -> Optional[str]:
    try:
        raw_texts = await page.evaluate(
            """() => {
                const items = [];
                try {
                    const wiz = window.WIZ_global_data;
                    if (wiz && typeof wiz === 'object') {
                        if (typeof wiz.oPEP7c === 'string' && wiz.oPEP7c.includes('@')) items.push(wiz.oPEP7c);
                        for (const val of Object.values(wiz)) {
                            if (typeof val === 'string' && val.includes('@') && val.length < 160) {
                                items.push(val);
                            }
                        }
                    }
                } catch {}
                document.querySelectorAll('a[aria-label], button[aria-label], [data-email], [data-identifier], img[alt]').forEach((el) => {
                    for (const attr of ['aria-label', 'data-email', 'data-identifier', 'alt']) {
                        const val = el.getAttribute(attr) || '';
                        if (val.includes('@')) items.push(val);
                    }
                });
                return items.slice(0, 20);
            }"""
        )
        for text in raw_texts or []:
            match = re.search(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", str(text))
            if match:
                return match.group(0).lower()
    except Exception:
        pass
    return None


async def manual_account_login(email_arg: Optional[str] = None, mode: str = "add") -> int:
    mode_clean = "relogin" if str(mode or "").strip().lower() == "relogin" else "add"
    custom_label = email_arg.strip() if email_arg and email_arg.strip() else ""
    if not custom_label and mode_clean == "add":
        try:
            if sys.stdin.isatty():
                custom_label = input("បញ្ចូលឈ្មោះសម្គាល់គណនី (ទទេបាន = Auto-detect email): ").strip()
        except Exception:
            custom_label = ""

    saved_accounts = pool.load_saved_accounts()
    if mode_clean == "add" and custom_label:
        dup = find_duplicate_account(saved_accounts, email=custom_label)
        if dup:
            matched, reason = dup
            print(f"[!] Duplicate Gmail blocked before login: '{custom_label}' already exists as '{matched.get('email')}' ({reason})")
            print(
                f"[GEMINI_ROUTER_LOGIN_DUPLICATE] "
                f"{json.dumps({'email': custom_label, 'existing_email': matched.get('email', ''), 'detected_email': '', 'reason': reason}, ensure_ascii=False)}"
            )
            return 0

    print(f"[*] កំពុងបើក Browser សម្រាប់ Log in គណនី Google ({custom_label or 'auto-detect'}) [mode={mode_clean}]...")
    print("[*] សូម Log in ចូលគណនី Google នៅលើផ្ទាំង gemini.google.com ដែលបានបើកឡើង...")

    profiles_root = get_profiles_root()
    profiles_root.mkdir(parents=True, exist_ok=True)
    custom_c = canonicalize_email(custom_label) if custom_label else ""
    existing_acc = (
        next((a for a in saved_accounts if canonicalize_email(a.get("email", "")) == custom_c), None)
        if custom_label
        else None
    )
    using_staging = not bool(custom_label)
    active_profile_dir = (
        profiles_root / f"_staging_{uuid.uuid4().hex[:8]}"
        if using_staging
        else resolve_profile_dir(custom_label, existing_acc.get("profile_dir") if existing_acc else None)
    )
    active_profile_dir.mkdir(parents=True, exist_ok=True)

    psid = None
    psidts = ""
    detected_email = None
    captured_user_agent = ""
    captured_cookies: List[Dict[str, Any]] = []

    async with async_playwright() as p:
        context = await p.chromium.launch_persistent_context(
            user_data_dir=str(active_profile_dir),
            headless=False,
            args=[
                "--disable-blink-features=AutomationControlled",
                "--no-sandbox",
                "--disable-infobars",
            ],
            ignore_default_args=["--enable-automation"],
            viewport={"width": 1280, "height": 820},
        )
        await context.add_init_script(
            "Object.defineProperty(navigator, 'webdriver', {get: () => undefined})"
        )
        page = context.pages[0] if context.pages else await context.new_page()
        await page.goto("https://gemini.google.com/app", wait_until="domcontentloaded")

        print("[*] រង់ចាំការ Log in (កម្មវិធីនឹងចាប់យក Cookie ដោយស្វ័យប្រវត្តិពេលអ្នកចូលដល់ផ្ទាំង Gemini)...")
        psid_seen_ticks = 0
        for _ in range(300):
            try:
                open_pages = list(context.pages)
            except Exception:
                print("[!] Browser window was closed before login completed.")
                break
            if not open_pages:
                print("[!] Browser tab was closed before login completed.")
                break
            if page.is_closed() or page not in open_pages:
                page = open_pages[-1]

            try:
                current_url = page.url or ""
                if current_url.startswith("https://gemini.google.com"):
                    all_cookies = await context.cookies()
                    cookies = [c for c in all_cookies if "google.com" in c.get("domain", "")]
                    cookie_map = {c["name"]: c["value"] for c in cookies}
                    cand_psid = cookie_map.get("__Secure-1PSID", "")
                    cand_psidts = cookie_map.get("__Secure-1PSIDTS", "")
                    has_osid = any(
                        c.get("name") in ("OSID", "__Secure-OSID") and "gemini.google.com" in c.get("domain", "")
                        for c in cookies
                    )
                    has_snlm0e = bool(
                        await safe_page_evaluate(
                            page,
                            "() => Boolean(window.WIZ_global_data && window.WIZ_global_data.SNlM0e)",
                            False,
                        )
                    )
                    if len(cand_psid) > 20 and (has_snlm0e or has_osid):
                        if has_snlm0e:
                            psid_seen_ticks += 1
                        psid = cand_psid
                        psidts = cand_psidts
                        if not detected_email:
                            detected_email = await _detect_google_email_from_page(page)
                        if has_snlm0e and has_osid and (cand_psidts or psid_seen_ticks >= 5):
                            await asyncio.sleep(2.0)
                            all_cookies = await context.cookies()
                            captured_cookies = serialize_playwright_cookies(all_cookies)
                            cookie_map = {c["name"]: c["value"] for c in captured_cookies}
                            psid = cookie_map.get("__Secure-1PSID", psid)
                            psidts = cookie_map.get("__Secure-1PSIDTS", psidts)
                            if not detected_email:
                                detected_email = await _detect_google_email_from_page(page)
                            captured_user_agent = str(
                                await safe_page_evaluate(page, "() => navigator.userAgent", "") or ""
                            )
                            print(
                                f"[+] បានចាប់យក Cookies & Profile ដោយជោគជ័យ! "
                                f"(OSID={has_osid}, SNlM0e={has_snlm0e}, count={len(captured_cookies)})"
                            )
                            break
            except Exception as e:
                if is_transient_playwright_nav_error(e):
                    await asyncio.sleep(0.5)
                    continue
                try:
                    remaining_pages = list(context.pages)
                except Exception:
                    remaining_pages = []
                if remaining_pages:
                    page = remaining_pages[-1]
                    await asyncio.sleep(0.5)
                    continue
                print(f"[!] Browser closed or session ended: {e}")
                break
            await asyncio.sleep(1)

        try:
            await context.close()
        except Exception:
            pass

    if not psid or not captured_cookies:
        if using_staging:
            shutil.rmtree(active_profile_dir, ignore_errors=True)
        print("[-] ចាប់យក Cookie មិនបានសម្រេចទេ។ សូមព្យាយាមម្តងទៀត។")
        return 1

    final_label = custom_label or detected_email or f"google_{int(time.time())}@gmail.com"
    latest_saved = pool.load_saved_accounts()
    dup = (
        find_duplicate_account(latest_saved, email=final_label, google_email=detected_email or "", psid=psid)
        if mode_clean == "add"
        else find_duplicate_account(
            latest_saved,
            google_email=detected_email or "",
            psid=psid,
            exclude_email=custom_label,
        )
    )
    if dup:
        matched, reason = dup
        if using_staging or not existing_acc:
            shutil.rmtree(active_profile_dir, ignore_errors=True)
        print(
            f"[!] Duplicate Gmail detected ({reason}): '{detected_email or final_label}' already exists in pool as '{matched.get('email')}'!"
        )
        print(
            f"[GEMINI_ROUTER_LOGIN_DUPLICATE] "
            f"{json.dumps({'email': final_label, 'existing_email': matched.get('email', ''), 'detected_email': detected_email or '', 'reason': reason}, ensure_ascii=False)}"
        )
        return 0

    final_profile_dir = active_profile_dir
    if using_staging:
        target_dir = resolve_profile_dir(final_label)
        for _attempt in range(5):
            try:
                if target_dir.exists():
                    shutil.rmtree(target_dir, ignore_errors=True)
                shutil.move(str(active_profile_dir), str(target_dir))
                final_profile_dir = target_dir
                break
            except Exception:
                await asyncio.sleep(0.35)

    stored_profile = to_stored_profile_dir(final_profile_dir)
    pool.save_account(
        final_label,
        psid,
        psidts,
        cookies=captured_cookies,
        profile_dir=stored_profile,
        user_agent=captured_user_agent,
        updated_at=time.time(),
        google_email=detected_email,
    )
    stale_cache = _get_cookie_cache_dir() / f".cached_cookies_{psid}.json"
    if stale_cache.is_file():
        try:
            stale_cache.unlink()
        except Exception:
            pass
    print(f"[+] បានរក្សាទុកគណនី '{final_label}' (Profile: {stored_profile}) ចូលទៅក្នុង {ACCOUNTS_FILE} រួចរាល់!")
    print(
        f"[GEMINI_ROUTER_LOGIN_OK] "
        f"{json.dumps({'email': final_label, 'hasPsidts': bool(psidts), 'cookieCount': len(captured_cookies), 'profileDir': stored_profile}, ensure_ascii=False)}"
    )
    return 0


def main():
    global ACCOUNTS_FILE
    parser = argparse.ArgumentParser(description="Gemini Web Gateway / OpenAI-Compatible Router")
    parser.add_argument("--login", nargs="?", const="", default=None, help="Open Chromium to log in to gemini.google.com")
    parser.add_argument("--mode", choices=["add", "relogin"], default="add", help="Login mode: add new account or relogin existing")
    parser.add_argument("--port", type=int, default=int(os.environ.get("PORT", 8000)), help="Gateway listen port")
    parser.add_argument("--accounts-file", dest="accounts_file", default=None, help="Path to accounts pool JSON")
    args, _unknown = parser.parse_known_args()

    ACCOUNTS_FILE = resolve_accounts_file(args.accounts_file)

    if args.login is not None:
        exit_code = asyncio.run(manual_account_login(args.login, mode=args.mode))
        sys.exit(exit_code)

    print(f"[*] Gemini Web Gateway Starting on http://127.0.0.1:{args.port} (pool: {ACCOUNTS_FILE})...")
    uvicorn.run(app, host="127.0.0.1", port=args.port)


if __name__ == "__main__":
    main()
