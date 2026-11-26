"""Failed dealers carry their newest run's error, in plain words.

Run:  python -m tests.test_error_summary
"""
from __future__ import annotations

import os

from fastapi.testclient import TestClient

from api.error_summary import summarize_error
from dealer_scraper.db import SessionLocal, engine
from dealer_scraper.models import Base, Dealer, ScrapeRun

from . import require_disposable_db


def test_known_errors_get_a_plain_label() -> None:
    cases = {
        "ProxyAuthError: proxy returned 407": ("proxy", "Proxy login failed (407)"),
        "ProxyError: 502 Bad Gateway or Proxy Error": ("proxy", "Proxy error (502)"),
        "Scraped 41 vehicles but this dealer already held 50 active — too large a drop to trust.":
            ("partial", "Found fewer cars than before"),
        "Scraped 135 rows but only 17 were distinct vehicles": ("config", "Same cars read again and again"),
        "Scraped 0 vehicles. The scraper reached the listing page but extracted nothing": ("empty", "Found 0 cars"),
        "Navigation to the listing failed: net::ERR_HTTP2_PROTOCOL_ERROR": ("network", "Website would not open"),
    }
    for raw, (kind, label) in cases.items():
        got = summarize_error(raw)
        assert got and (got["kind"], got["label"]) == (kind, label), (raw, got)
    assert summarize_error(None) is None and summarize_error("  ") is None
    odd = summarize_error("Something brand new went wrong. More detail.")
    assert odd["kind"] == "other" and odd["label"] == "Something brand new went wrong"


def test_list_shows_the_newest_error_only_for_failed_dealers() -> None:
    require_disposable_db()
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    with SessionLocal() as s:
        bad = Dealer(name="Bad", base_url="https://bad.example", adapter_mode="stub", scrape_config={},
                     last_sync_status="failed")
        healed = Dealer(name="Healed", base_url="https://healed.example", adapter_mode="stub",
                        scrape_config={}, last_sync_status="success")
        s.add_all([bad, healed]); s.flush()
        s.add(ScrapeRun(dealer_id=bad.id, status="failed", error="ProxyAuthError: 407"))
        s.add(ScrapeRun(dealer_id=bad.id, status="failed", error="ProxyError: 502 Bad Gateway"))
        s.add(ScrapeRun(dealer_id=healed.id, status="failed", error="ProxyAuthError: 407"))
        s.commit()
    c = TestClient(__import__("api.main", fromlist=["app"]).app,
                   headers={"X-API-Key": os.environ.get("API_KEY", "test-key")})
    rows = {d["name"]: d for d in c.get("/api/dealers").json()}
    assert rows["Bad"]["last_error_label"] == "Proxy error (502)", rows["Bad"]   # newest run wins
    assert rows["Bad"]["last_error"].startswith("ProxyError")
    assert rows["Healed"]["last_error"] is None and rows["Healed"]["last_error_label"] is None


def main() -> None:
    test_known_errors_get_a_plain_label()
    test_list_shows_the_newest_error_only_for_failed_dealers()
    print("ERROR SUMMARY TESTS PASSED")


if __name__ == "__main__":
    main()
