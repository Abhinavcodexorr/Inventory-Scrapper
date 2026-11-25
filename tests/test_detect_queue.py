"""Detection goes to its own queue only when that queue has a live worker.

    DATABASE_URL="sqlite:///./detect_test.db" API_KEY=test-key python -m tests.test_detect_queue
"""
from __future__ import annotations

from unittest.mock import MagicMock, patch

from dealer_scraper.config import settings
from worker import celery_app as ca
from worker import dispatch


def _fresh_probe(result):
    probe = MagicMock()
    probe.get.return_value = result
    return probe


def test_off_by_default_uses_normal_queue():
    with patch.object(settings, "detect_queue_enabled", False):
        assert ca.detect_queue() is None


def test_enabled_with_worker_uses_detect_queue():
    with patch.object(settings, "detect_queue_enabled", True), \
         patch.object(ca, "_detect_probe", _fresh_probe(True)):
        assert ca.detect_queue() == settings.detect_queue_name


def test_enabled_without_worker_falls_back():
    """A task sent to a queue nobody reads would hang, so fall back."""
    with patch.object(settings, "detect_queue_enabled", True), \
         patch.object(ca, "_detect_probe", _fresh_probe(False)):
        assert ca.detect_queue() is None


def test_probe_finds_consumer_on_detect_queue():
    inspect = MagicMock()
    inspect.active_queues.return_value = {
        "detect@host": [{"name": settings.detect_queue_name}],
        "celery@host": [{"name": "celery"}],
    }
    with patch.object(ca.celery_app.control, "inspect", return_value=inspect):
        assert ca._probe_detect_workers(1.0) is True
    inspect.active_queues.return_value = {"celery@host": [{"name": "celery"}]}
    with patch.object(ca.celery_app.control, "inspect", return_value=inspect):
        assert ca._probe_detect_workers(1.0) is False


def test_dispatch_sends_to_chosen_queue():
    task = MagicMock()
    task.apply_async.return_value.id = "abc"
    with patch.object(dispatch, "choose_backend", return_value="celery"), \
         patch.object(dispatch, "clear_discovery_cancel"), \
         patch.object(dispatch, "detect_queue", return_value="detect"), \
         patch("worker.tasks.discover_site", task):
        out = dispatch.dispatch_discovery(5, "https://x.example")
    task.apply_async.assert_called_once_with(args=[5], queue="detect")
    assert out["mode"] == "celery" and out["status"] == "queued"


def main() -> None:
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print("ok", name)


if __name__ == "__main__":
    main()
