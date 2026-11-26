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
    assert v.vin == "3GCUKTEJ3GG277293"                       # a VIN-shaped id is also the VIN
    assert v.url == "https://d.example/inv#3GCUKTEJ3GG277293"  # unique per car, never shared


def test_a_card_without_a_vin_is_skipped() -> None:
    a = BrowserAdapter(dict(CFG))
    assert a._to_vehicle({"href": "#x", "text": "Our services and hours", "attrs": {}}) is None


def test_the_same_car_twice_is_emitted_once() -> None:
    a = BrowserAdapter(dict(CFG))
    rec = {"href": "#a", "text": TEXT, "attrs": {}}
    got = list(a._emit([rec, {**rec, "href": "#b"}], set()))
    assert [v.external_id for v in got] == ["3GCUKTEJ3GG277293"]


def test_two_different_cars_never_share_a_url_or_vin() -> None:
    """The engine matches cars by VIN, then url: a shared url made 40 cars look like one."""
    a = BrowserAdapter(dict(CFG))
    other = TEXT.replace("3GCUKTEJ3GG277293", "4S3BNFL61F3038468")
    v1 = a._to_vehicle({"href": "#a", "text": TEXT, "attrs": {}})
    v2 = a._to_vehicle({"href": "#b", "text": other, "attrs": {}})
    assert v1.url != v2.url and v1.vin != v2.vin and v1.external_id != v2.external_id


def test_engine_stores_every_text_id_card_as_its_own_car() -> None:
    """The failure seen live: 40 cards, one shared url, "only 1 distinct vehicle"."""
    from dealer_scraper.db import SessionLocal, engine
    from dealer_scraper.engine import run_dealer
    from dealer_scraper.models import Base, Dealer
    from . import require_disposable_db

    require_disposable_db()
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    vins = [f"1HGCM82633A{n:06d}" for n in range(1, 13)]

    class FakeHouse(BrowserAdapter):
        def fetch_total_count(self):
            return None

        def iter_vehicles(self):
            for vin in vins:
                v = self._to_vehicle({"href": f"#{vin}", "attrs": {},
                                      "text": TEXT.replace("3GCUKTEJ3GG277293", vin)})
                if v:
                    yield v

    with SessionLocal() as s:
        d = Dealer(name="House", base_url="https://d.example", adapter_mode="browser", scrape_config={})
        s.add(d)
        s.commit()
        run = run_dealer(s, s.get(Dealer, d.id), adapter=FakeHouse(dict(CFG)))
    assert run.status == "completed", (run.status, run.error)
    assert run.new_count == 12 and run.scraped_count == 12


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
    test_two_different_cars_never_share_a_url_or_vin()
    test_engine_stores_every_text_id_card_as_its_own_car()
    test_page_urls_are_used_in_order()
    test_default_adapter_is_unchanged()
    print("TEXT ID CARD TESTS PASSED")


if __name__ == "__main__":
    main()
