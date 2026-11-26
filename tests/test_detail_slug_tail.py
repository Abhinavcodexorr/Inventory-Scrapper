"""{slug_tail} in detail.url: the last segment of an index entry's slug.

motorwayautogroup.ca lists "/cars/used/2017-audi-s6-643055" in its index, but the page data
for that car lives under /our-inventory/used/2017-audi-s6-643055.

Run:  python -m tests.test_detail_slug_tail
"""
from __future__ import annotations

from dealer_scraper.adapters.json_api import JsonApiAdapter

BASE = {"endpoint": "https://d.example/feed", "field_map": {"external_id": "id"}}
ENTRY = {"id": 643055, "slug": "/cars/used/2017-audi-s6-643055"}


def _adapter(url: str) -> JsonApiAdapter:
    return JsonApiAdapter({**BASE, "detail": {"index_path": "idx", "key": "id", "url": url}})


def test_slug_tail_is_the_last_segment() -> None:
    a = _adapter("https://d.example/our-inventory/used/{slug_tail}.json")
    assert a._detail_url(ENTRY) == "https://d.example/our-inventory/used/2017-audi-s6-643055.json"


def test_trailing_slash_is_ignored() -> None:
    a = _adapter("https://d.example/x/{slug_tail}.json")
    assert a._detail_url({"id": 1, "slug": "/cars/used/abc-1/"}) == "https://d.example/x/abc-1.json"


def test_full_slug_still_works() -> None:
    a = _adapter("https://d.example/_next{slug}.json")
    assert a._detail_url(ENTRY) == "https://d.example/_next/cars/used/2017-audi-s6-643055.json"


def main() -> None:
    test_slug_tail_is_the_last_segment()
    test_trailing_slash_is_ignored()
    test_full_slug_still_works()
    print("DETAIL SLUG TAIL TESTS PASSED")


if __name__ == "__main__":
    main()
