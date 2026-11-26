"""A card that says "Mileage: 82,523" with no km/mi unit (bestdealautosalesonline.com).

Run:  python -m tests.test_labeled_mileage
"""
from __future__ import annotations

from dealer_scraper.adapters.browser import parse_card_text


def test_labeled_mileage_without_a_unit_is_read() -> None:
    d = parse_card_text("2023 Ford Transit 350 Van Color: Black Mileage: 82,523 Stock #: FB11826 $27,995")
    assert d["mileage"] == "82523"


def test_a_unit_figure_still_wins() -> None:
    d = parse_card_text("2020 Honda Civic 45,000 km Mileage: 99999 $15,000")
    assert d["mileage"] == "45000"


def test_no_mileage_stays_empty() -> None:
    assert "mileage" not in parse_card_text("2020 Honda Civic $15,000")


def main() -> None:
    test_labeled_mileage_without_a_unit_is_read()
    test_a_unit_figure_still_wins()
    test_no_mileage_stays_empty()
    print("LABELED MILEAGE TESTS PASSED")


if __name__ == "__main__":
    main()
