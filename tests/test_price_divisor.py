"""price_divisor turns a feed's minor-unit prices into dollars (bossauto.ca / WooCommerce).

Run:  python -m tests.test_price_divisor
"""
from __future__ import annotations

from decimal import Decimal

from dealer_scraper.adapters.json_api import JsonApiAdapter

ITEM = {"id": 1, "prices": {"price": "1399800", "regular_price": "1599800"}}
CFG = {"endpoint": "https://d.example/p?page={page}", "field_map": {"external_id": "id", "price": "prices.price"}}


def test_default_leaves_prices_alone() -> None:
    assert JsonApiAdapter(dict(CFG))._map_item(ITEM).price == Decimal("1399800")


def test_divisor_100_gives_dollars() -> None:
    v = JsonApiAdapter({**CFG, "price_divisor": 100})._map_item(ITEM)
    assert v.price == Decimal("13998")


def test_missing_price_stays_missing() -> None:
    v = JsonApiAdapter({**CFG, "price_divisor": 100})._map_item({"id": 2, "prices": {}})
    assert v.price is None


def main() -> None:
    test_default_leaves_prices_alone()
    test_divisor_100_gives_dollars()
    test_missing_price_stays_missing()
    print("PRICE DIVISOR TESTS PASSED")


if __name__ == "__main__":
    main()
