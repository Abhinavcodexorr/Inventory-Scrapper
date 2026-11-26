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


def test_developer_problems_group_every_failed_dealer() -> None:
    require_disposable_db()
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    cases = {                       # name: (status, cars held, error)
        "P": ("failed", 5, "ProxyAuthError: 407"),
        "S": ("failed", 0, "Navigation failed: net::ERR_HTTP2_PROTOCOL_ERROR"),
        "C": ("incomplete", 4, "Scraped 135 rows but only 17 were distinct vehicles"),
        "N": ("incomplete", 3, "Scraped 0 vehicles. The scraper reached the listing page but extracted nothing"),
        "I": ("incomplete", 50, "Scraped 41 vehicles but this dealer already held 50 active — too large a drop to trust."),
        "Z": ("failed", 0, "something strange"),
        "OK": ("success", 9, None),
    }
    with SessionLocal() as s:
        for name, (status, cars, err) in cases.items():
            d = Dealer(name=name, base_url=f"https://{name.lower()}.example", adapter_mode="stub",
                       scrape_config={}, last_sync_status=status, inventory_count=cars)
            s.add(d); s.flush()
            if err:
                s.add(ScrapeRun(dealer_id=d.id, status=status, error=err))
        s.add(Dealer(name="Off", base_url="https://off.example", adapter_mode="stub", scrape_config={},
                     last_sync_status="failed", active=False))
        s.commit()
    c = TestClient(__import__("api.main", fromlist=["app"]).app,
                   headers={"X-API-Key": os.environ.get("API_KEY", "test-key")})
    body = c.get("/api/dealers/problems").json()
    got = {i["name"]: i["group"] for i in body["items"]}
    assert got == {"P": "proxy", "S": "site", "C": "config", "N": "no_vehicles", "I": "incomplete",
                   "Z": "no_vehicles"}, got            # healthy and inactive dealers are left out
    assert body["counts"]["proxy"] == 1 and body["total"] == 6
    only = c.get("/api/dealers/problems", params={"group": "proxy"}).json()
    assert [i["name"] for i in only["items"]] == ["P"] and only["counts"]["site"] == 1   # counts stay whole
    assert only["items"][0]["last_error_label"] == "Proxy login failed (407)"
    assert c.get("/api/dealers/problems", params={"group": "bogus"}).status_code == 422
    one = c.get(f"/api/dealers/{only['items'][0]['id']}").json()      # the editor's single-dealer call
    assert one["last_error_label"] == "Proxy login failed (407)" and one["last_error"].startswith("ProxyAuthError")


def test_todays_failed_bucket_is_the_three_failures_together() -> None:
    from datetime import datetime, timezone
    require_disposable_db()
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    now = datetime.now(timezone.utc)
    with SessionLocal() as s:
        for name, status, cars in (("a", "failed", 0), ("b", "failed", 3), ("c", "incomplete", 3), ("d", "success", 3)):
            s.add(Dealer(name=name, base_url=f"https://{name}.example", adapter_mode="stub", scrape_config={},
                         last_sync_status=status, last_synced_at=now, inventory_count=cars))
        s.commit()
    c = TestClient(__import__("api.main", fromlist=["app"]).app,
                   headers={"X-API-Key": os.environ.get("API_KEY", "test-key")})
    counts = c.get("/api/dealers/sync-today").json()
    assert (counts["failed"], counts["failed_with_data"], counts["incomplete"], counts["failed_all"]) == (1, 1, 1, 3)
    names = [d["name"] for d in c.get("/api/dealers", params={"today_sync": "failed_all"}).json()]
    assert sorted(names) == ["a", "b", "c"]


def main() -> None:
    test_known_errors_get_a_plain_label()
    test_list_shows_the_newest_error_only_for_failed_dealers()
    test_developer_problems_group_every_failed_dealer()
    test_todays_failed_bucket_is_the_three_failures_together()
    print("ERROR SUMMARY TESTS PASSED")


if __name__ == "__main__":
    main()
