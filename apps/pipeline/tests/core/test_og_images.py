"""Tests for pre-rendered social preview images."""

import io

from PIL import Image

from pipeline.og_images import og_image_key, og_pages, render_og_image


def test_key_matches_site():
    # Same vectors as apps/web/tests/lib/og-image-key.test.ts.
    assert (
        og_image_key("meeting", "Regular Council Meeting", "2024-05-14")
        == "og/v1/5ce3cc84da7ba8abf5ff5bd4a4b3d917.png"
    )
    assert og_image_key(None, None, None) == "og/v1/96772b1d240825b826a67ba96cae15db.png"
    assert og_image_key("bylaw", "Bylaws & Policies", "") == "og/v1/f71c0103f5ddd34bfb574cf9ceec6d95.png"


def test_key_normalizes_whitespace_and_empty_subtitle():
    assert og_image_key("matter", "  Tax   Rates\nBylaw ", None) == og_image_key("matter", "Tax Rates Bylaw", "")


def test_render_is_a_1200x630_png():
    png = render_og_image("matter", "A " * 120, "Adopted")
    img = Image.open(io.BytesIO(png))
    assert img.format == "PNG"
    assert img.size == (1200, 630)
    assert len(png) < 100_000


class _Query:
    def __init__(self, rows):
        self._rows = rows
        self._range = (0, len(rows))

    def select(self, *_):
        return self

    def order(self, *_):
        return self

    def range(self, start, end):
        self._range = (start, end + 1)
        return self

    def execute(self):
        class R:
            pass

        r = R()
        r.data = self._rows[self._range[0] : self._range[1]]
        return r


class _FakeSupabase:
    def __init__(self, tables):
        self.tables = tables

    def table(self, name):
        return _Query(self.tables.get(name, []))


def test_og_pages_mirrors_route_titles():
    sb = _FakeSupabase(
        {
            "meetings": [{"id": 1, "title": "Regular Council", "meeting_date": "2024-05-14"}],
            "matters": [{"id": 1, "title": "Tax Rates Bylaw", "status": None}],
            "people": [
                {
                    "id": 1,
                    "name": "Pat Lee",
                    "image_url": None,
                    "memberships": [
                        {"role": "Councillor", "end_date": "2020-01-01"},
                        {"role": "Mayor", "end_date": None},
                    ],
                }
            ],
            "bylaws": [{"id": 1, "title": "Zoning", "bylaw_number": "900", "status": "Active"}],
        }
    )
    pages = set(og_pages(sb, today="2026-12-19"))
    assert ("meeting", "Regular Council", "2024-05-14") in pages
    assert ("meeting", "Documents — Regular Council", "") in pages
    assert ("meeting", "2024 Council Meetings", "") in pages
    assert ("matter", "Tax Rates Bylaw", "") in pages
    assert ("person", "Pat Lee", "Mayor") in pages
    assert ("person", "Pat Lee — Voting Record", "") in pages
    assert ("bylaw", "Bylaw 900", "Active") in pages
    assert ("default", "Council Meeting Intelligence", "") in pages
