"""Cards with no per-car link: the id comes from the card text (houseofcars.ca posts a VIN).

Run:  python -m tests.test_text_id_cards
"""
from __future__ import annotations

from dealer_scraper.adapters.browser import BrowserAdapter

CFG = {"list_url": "https://d.example/inv", "base_url": "https://d.example", "card_anchor": ".g",
       "id_regex": "(.*)", "id_from_text": r"VIN#?\s*([A-HJ-NPR-Z0-9]{17})",
       "page_urls": ["https://d.example/a", "https://d.example/b"]}
TEXT = "2016 Chevrolet Silverado 1500 High Country - Price $26,995+HST 127,080km only VIN# 3GCUKTEJ3GG277293"


def test_vehicle_id_is_the_vin_in_the_text() -> None:
    a = BrowserAdapter(dict(CFG))
    v = a._to_vehicle({"href": "#2016 Chevrolet", "text": TEXT, "attrs": {}})
    assert v and v.external_id == "3GCUKTEJ3GG277293" and v.year == 2016 and v.price is not None


def test_a_card_without_a_vin_is_skipped() -> None:
    a = BrowserAdapter(dict(CFG))
    assert a._to_vehicle({"href": "#x", "text": "Our services and hours", "attrs": {}}) is None


def test_the_same_car_twice_is_emitted_once() -> None:
    a = BrowserAdapter(dict(CFG))
    rec = {"href": "#a", "text": TEXT, "attrs": {}}
    got = list(a._emit([rec, {**rec, "href": "#b"}], set()))
    assert [v.external_id for v in got] == ["3GCUKTEJ3GG277293"]


def test_page_urls_are_used_in_order() -> None:
    a = BrowserAdapter(dict(CFG))
    assert (a._page_url(1), a._page_url(2)) == ("https://d.example/a", "https://d.example/b")


def test_default_adapter_is_unchanged() -> None:
    a = BrowserAdapter({"list_url": "https://d.example/inv", "base_url": "https://d.example",
                        "card_anchor": "a", "id_regex": r"/v/(\d+)"})
    v = a._to_vehicle({"href": "/v/42", "text": "2020 Honda Civic $15,000 40,000 km", "attrs": {}})
    assert v and v.external_id == "42" and v.url == "https://d.example/v/42"


def main() -> None:
    test_vehicle_id_is_the_vin_in_the_text()
    test_a_card_without_a_vin_is_skipped()
    test_the_same_car_twice_is_emitted_once()
    test_page_urls_are_used_in_order()
    test_default_adapter_is_unchanged()
    print("TEXT ID CARD TESTS PASSED")


if __name__ == "__main__":
    main()
