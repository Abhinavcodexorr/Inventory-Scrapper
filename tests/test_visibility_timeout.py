"""Staggered daily-sync tasks must not be redelivered while they wait out their countdown.

Redis hands an un-acknowledged task to another worker after `visibility_timeout`
(default 1 hour). A fleet staggered over hours had every task redelivered each hour.

    DATABASE_URL="sqlite:///./vt_test.db" API_KEY=test-key python -m tests.test_visibility_timeout
"""
from __future__ import annotations

from dealer_scraper.config import settings
from worker.celery_app import celery_app

SCRAPE_TIME_LIMIT = 100 * 60  # scrape_dealer time_limit


def test_visibility_timeout_is_set():
    opts = celery_app.conf.broker_transport_options
    assert opts["visibility_timeout"] == settings.broker_visibility_timeout_seconds
    assert opts["visibility_timeout"] > 3600, "the 1h Redis default redelivers staggered tasks"


def test_covers_a_large_staggered_fleet():
    """A 1,500-dealer fleet at 30s apart queues for 12.5h, plus the last scrape."""
    longest_wait = 1500 * 30 + SCRAPE_TIME_LIMIT
    assert settings.broker_visibility_timeout_seconds >= longest_wait


def main() -> None:
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print("ok", name)


if __name__ == "__main__":
    main()
