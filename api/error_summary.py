"""Turn a scrape run's raw error text into something a person can act on.

Raw errors are long and technical ("ProxyAuthError: 407 ... Scraped 41 vehicles but
this dealer already held 50 active — too large a drop to trust..."). The dealers
table shows one short label plus a hint, and keeps the raw text for the tooltip.
"""
from __future__ import annotations

import re

# (pattern, kind, label, hint) — first match wins, most specific first.
_RULES: list[tuple[re.Pattern[str], str, str, str]] = [
    (re.compile(r"ProxyAuthError|\b407\b|proxy authentication", re.I), "proxy",
     "Proxy login failed (407)", "The proxy plan or password was rejected. Check the proxy account."),
    (re.compile(r"\b502\b|bad gateway|proxy ?error|tunnel connection failed|ERR_PROXY", re.I), "proxy",
     "Proxy error (502)", "The proxy could not reach this website. Retry, or turn the proxy off for this dealer."),
    (re.compile(r"too large a drop|below the .* threshold", re.I), "partial",
     "Found fewer cars than before", "Nothing was removed. Check whether the site really lists fewer cars."),
    (re.compile(r"distinct vehicles|same pages were read", re.I), "config",
     "Same cars read again and again", "The paging or id setting in this dealer's config is wrong."),
    (re.compile(r"Scraped 0 vehicles|extracted nothing", re.I), "empty",
     "Found 0 cars", "The page opened but no cars were read. The site may load slowly or the config does not match it."),
    (re.compile(r"ERR_HTTP2|ERR_EMPTY_RESPONSE|Navigation to the listing failed|net::ERR|never loaded|did not respond",
                re.I), "network",
     "Website would not open", "The site refused or dropped the connection. It may block our server."),
    (re.compile(r"timeout|timed out", re.I), "network",
     "Website too slow (timeout)", "The site took too long to answer. Retry later."),
    (re.compile(r"\b403\b|forbidden|cloudflare|captcha|access denied|bot", re.I), "blocked",
     "Blocked by the website", "The site blocks our server. It may need the Canadian proxy."),
    (re.compile(r"\b404\b|not found", re.I), "config",
     "Page not found (404)", "The listing address in this dealer's config no longer exists."),
    (re.compile(r"only \d+ described|no details", re.I), "empty",
     "Cars found but no details", "The cars were found but their details could not be read."),
]


def summarize_error(raw: str | None) -> dict[str, str] | None:
    """{kind, label, hint} for a raw run error, or None when there is none."""
    text = (raw or "").strip()
    if not text:
        return None
    for pattern, kind, label, hint in _RULES:
        if pattern.search(text):
            return {"kind": kind, "label": label, "hint": hint}
    first = re.split(r"[.\n|]", text, maxsplit=1)[0].strip()
    return {"kind": "other", "label": (first[:60] + "…") if len(first) > 60 else first or "Unknown error",
            "hint": "See the run history for the full message."}


#: Developer view: every failing dealer lands in exactly one of these groups.
PROBLEM_GROUPS: dict[str, str] = {
    "proxy": "Proxy failed",
    "site": "Site blocked / won't open",
    "config": "Config problem",
    "no_vehicles": "No vehicles",
    "incomplete": "Incomplete",
    "other": "Other",
}


def problem_group(last_sync_status: str | None, inventory_count: int | None, kind: str | None) -> str:
    """Which developer group a failed / untrusted dealer belongs to.

    The error's kind decides first (a proxy error is a proxy problem whatever the dealer
    holds). Then a run that found nothing, then a scrape the safety rule did not trust.
    """
    if kind == "proxy":
        return "proxy"
    if kind in ("network", "blocked"):
        return "site"
    if kind == "config":
        return "config"
    if kind == "empty" or (last_sync_status == "failed" and not inventory_count):
        return "no_vehicles"
    if kind == "partial" or last_sync_status == "incomplete":
        return "incomplete"
    return "other"
