"""
Pre-rendered social preview images (og:image) for ViewRoyal.ai.

Drawing a 1200x630 PNG takes far more CPU than the Cloudflare Workers free
plan allows per request (10 ms), so the site no longer draws them. Instead
the pipeline draws one image per page here and uploads it to R2. The site's
/api/og-image route only looks the image up and streams it.

The site finds an image by a key made from the same (type, title, subtitle)
that a page passes to ogImageUrl() in apps/web/app/lib/og.ts. The key must
match apps/web/app/lib/og-image-key.ts exactly:

    sha256("<type>\\n<title>\\n<subtitle>") as hex, first 32 characters,
    after collapsing whitespace runs to one space and trimming each part;
    type defaults to "default", title to "ViewRoyal.ai", subtitle to "".

og_pages() mirrors the titles each route uses. When a route's og:image
title changes, update it here too; until then that page falls back to the
site's static preview image (never a broken one).

Usage:
    uv run python main.py --og-images          # draw and upload missing images
    uv run python main.py --og-images --force  # redraw everything
"""

from __future__ import annotations

import hashlib
import io
import logging
import os
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date
from typing import Iterable, Iterator

logger = logging.getLogger(__name__)

# Bump when the design changes, so every image is drawn again under a new prefix.
KEY_VERSION = "v1"
KEY_PREFIX = f"og/{KEY_VERSION}/"

WIDTH, HEIGHT = 1200, 630
PADDING = 60
MAX_TITLE_LENGTH = 140
MAX_SUBTITLE_LENGTH = 120

FONT_PATH = os.path.join(os.path.dirname(__file__), "assets", "fonts", "Bitter-SemiBold.ttf")

BG_FROM = (0x18, 0x18, 0x1B)
BG_TO = (0x27, 0x27, 0x2A)
BADGE_BG = (0x25, 0x63, 0xEB)
WHITE = (0xFF, 0xFF, 0xFF)
SUBTITLE_COLOR = (0xA1, 0xA1, 0xAA)
BRAND_COLOR = (0x3B, 0x82, 0xF6)
TAGLINE_COLOR = (0x52, 0x52, 0x5B)

TYPE_LABELS = {
    "meeting": "Council Meeting",
    "person": "Council Member",
    "search": "Search Result",
    "bylaw": "Bylaw",
    "matter": "Council Matter",
    "election": "Election",
}

_WS = re.compile(r"\s+")


# ── Key (must match apps/web/app/lib/og-image-key.ts) ─────────────────


def _norm(text: str | None) -> str:
    return _WS.sub(" ", text or "").strip()


def normalize_page(type_: str | None, title: str | None, subtitle: str | None) -> tuple[str, str, str]:
    return (_norm(type_) or "default", _norm(title) or "ViewRoyal.ai", _norm(subtitle))


def og_image_key(type_: str | None, title: str | None, subtitle: str | None = None) -> str:
    """R2 object key for a page's preview image."""
    t, ti, st = normalize_page(type_, title, subtitle)
    digest = hashlib.sha256(f"{t}\n{ti}\n{st}".encode("utf-8")).hexdigest()[:32]
    return f"{KEY_PREFIX}{digest}.png"


# ── Drawing ───────────────────────────────────────────────────────────


def type_label(type_: str) -> str:
    return TYPE_LABELS.get(type_, "ViewRoyal.ai")


def _clip(text: str, max_len: int) -> str:
    text = _norm(text)
    return f"{text[: max_len - 1].rstrip()}…" if len(text) > max_len else text


_font_cache: dict[int, object] = {}


def _font(size: int):
    from PIL import ImageFont

    if size not in _font_cache:
        _font_cache[size] = ImageFont.truetype(FONT_PATH, size)
    return _font_cache[size]


def _text_width(draw, text: str, font) -> float:
    return draw.textlength(text, font=font)


def _wrap(draw, text: str, font, max_width: int, max_lines: int) -> list[str]:
    """Word-wrap text to max_width, cutting with an ellipsis after max_lines."""
    words = text.split(" ")
    lines: list[str] = []
    current = ""
    for word in words:
        candidate = f"{current} {word}".strip()
        if _text_width(draw, candidate, font) <= max_width or not current:
            current = candidate
        else:
            lines.append(current)
            current = word
    if current:
        lines.append(current)

    # A single word wider than the box: break it by characters.
    fixed: list[str] = []
    for line in lines:
        while _text_width(draw, line, font) > max_width and len(line) > 1:
            cut = len(line)
            while cut > 1 and _text_width(draw, line[:cut], font) > max_width:
                cut -= 1
            fixed.append(line[:cut])
            line = line[cut:]
        fixed.append(line)

    if len(fixed) > max_lines:
        fixed = fixed[:max_lines]
        last = fixed[-1]
        while last and _text_width(draw, f"{last}…", font) > max_width:
            last = last[:-1]
        fixed[-1] = f"{last.rstrip()}…"
    return fixed


def _background():
    from PIL import Image, ImageDraw

    img = Image.new("RGB", (WIDTH, HEIGHT), BG_FROM)
    draw = ImageDraw.Draw(img)
    # 135deg linear gradient: colour depends on x + y.
    span = WIDTH + HEIGHT
    for d in range(span):
        t = d / (span - 1)
        color = tuple(round(a + (b - a) * t) for a, b in zip(BG_FROM, BG_TO))
        draw.line([(d, 0), (d - HEIGHT, HEIGHT)], fill=color, width=2)
    return img


def render_og_image(type_: str, title: str, subtitle: str = "") -> bytes:
    """Draw a 1200x630 PNG matching the site's former satori template."""
    from PIL import ImageDraw

    t, title, subtitle = normalize_page(type_, title, subtitle)
    title = _clip(title, MAX_TITLE_LENGTH) or "ViewRoyal.ai"
    subtitle = _clip(subtitle, MAX_SUBTITLE_LENGTH)

    img = _background()
    draw = ImageDraw.Draw(img)

    x = PADDING
    y = PADDING

    # Badge: uppercase, letter-spaced, pill shaped.
    badge_font = _font(14)
    label = type_label(t).upper()
    spacing = 1.4  # 0.1em at 14px
    label_w = sum(_text_width(draw, ch, badge_font) for ch in label) + spacing * (len(label) - 1)
    ascent, descent = badge_font.getmetrics()
    badge_h = ascent + descent + 12
    badge_w = label_w + 32
    draw.rounded_rectangle([x, y, x + badge_w, y + badge_h], radius=badge_h / 2, fill=BADGE_BG)
    cx = x + 16
    for ch in label:
        draw.text((cx, y + 6), ch, font=badge_font, fill=WHITE)
        cx += _text_width(draw, ch, badge_font) + spacing
    y += badge_h + 16

    # Footer first, so the title knows how much room it has.
    brand_font = _font(28)
    tag_font = _font(18)
    b_asc, b_desc = brand_font.getmetrics()
    footer_h = b_asc + b_desc
    footer_y = HEIGHT - PADDING - footer_h
    draw.text((x, footer_y), "ViewRoyal.ai", font=brand_font, fill=BRAND_COLOR)
    brand_w = _text_width(draw, "ViewRoyal.ai", brand_font)
    t_asc, t_desc = tag_font.getmetrics()
    draw.text(
        (x + brand_w + 12, footer_y + (footer_h - (t_asc + t_desc)) / 2),
        "Council Meeting Intelligence",
        font=tag_font,
        fill=TAGLINE_COLOR,
    )

    # Title.
    size = 42 if len(title) > 60 else 56
    title_font = _font(size)
    line_h = round(size * 1.1)
    sub_block = (24 + 8 + 16) if subtitle else 0
    room = footer_y - 24 - y - sub_block
    max_lines = max(1, room // line_h)
    for line in _wrap(draw, title, title_font, 1000, max_lines):
        draw.text((x, y), line, font=title_font, fill=WHITE)
        y += line_h

    if subtitle:
        y += 16
        sub_font = _font(24)
        sub = _wrap(draw, subtitle, sub_font, WIDTH - 2 * PADDING, 1)[0]
        draw.text((x, y), sub, font=sub_font, fill=SUBTITLE_COLOR)

    out = io.BytesIO()
    # Few colours (flat background, anti-aliased text): a palette PNG is
    # a fraction of the size and looks the same.
    img.quantize(colors=128, dither=0).save(out, format="PNG", optimize=True)
    return out.getvalue()


# ── Pages ─────────────────────────────────────────────────────────────


def _fetch_all(supabase, table: str, columns: str, page_size: int = 1000) -> Iterator[dict]:
    start = 0
    while True:
        rows = (
            supabase.table(table)
            .select(columns)
            .order("id")
            .range(start, start + page_size - 1)
            .execute()
            .data
        ) or []
        yield from rows
        if len(rows) < page_size:
            return
        start += page_size


def _active_role(memberships: list[dict] | None, today: str) -> str:
    for m in memberships or []:
        if not m.get("end_date") or m["end_date"] >= today:
            return m.get("role") or "Council Member"
    return "Council Member"


def og_pages(supabase, today: str | None = None) -> list[tuple[str, str, str]]:
    """Every (type, title, subtitle) the site's routes pass to ogImageUrl().

    Not covered (they use the static fallback): search results for a typed
    query and two-person comparisons.
    """
    today = today or date.today().isoformat()
    pages: list[tuple[str | None, str | None, str | None]] = [
        # root.tsx, home.tsx
        ("default", "Council Meeting Intelligence", ""),
        ("default", "About ViewRoyal.ai", ""),
        ("matter", "Council Matters", ""),
        ("election", "Elections Archive", ""),
        ("person", "Council Members", ""),
        ("person", "Compare Councillors", ""),
        ("person", "Voting Alignment", ""),
        ("search", "Search", "AI-powered council search"),
        ("bylaw", "Bylaws & Policies", ""),
        ("meeting", "Council Meetings", ""),
    ]

    years: set[str] = set()
    for m in _fetch_all(supabase, "meetings", "id, title, meeting_date"):
        # meeting-detail.tsx, meeting-explorer.tsx, meeting-documents.tsx
        pages.append(("meeting", m.get("title"), m.get("meeting_date")))
        pages.append(("meeting", f"Documents — {m.get('title')}", ""))
        if m.get("meeting_date"):
            years.add(str(m["meeting_date"])[:4])
    for y in years:
        pages.append(("meeting", f"{y} Council Meetings", ""))  # meetings.tsx

    for m in _fetch_all(supabase, "matters", "id, title, status"):
        pages.append(("matter", m.get("title"), m.get("status")))  # matter-detail.tsx

    for e in _fetch_all(supabase, "elections", "id, name, election_date"):
        pages.append(("election", e.get("name"), e.get("election_date")))  # election-detail.tsx

    for p in _fetch_all(supabase, "people", "id, name, image_url, memberships(role, end_date)"):
        name = p.get("name")
        if not p.get("image_url"):  # person-profile.tsx uses the photo when there is one
            pages.append(("person", name, _active_role(p.get("memberships"), today)))
        pages.append(("person", f"{name} — Legislative Proposals", ""))  # person-proposals.tsx
        pages.append(("person", f"{name} — Voting Record", ""))  # person-votes.tsx

    for b in _fetch_all(supabase, "bylaws", "id, title, bylaw_number, status"):
        label = f"Bylaw {b['bylaw_number']}" if b.get("bylaw_number") else b.get("title")
        pages.append(("bylaw", label, b.get("status")))  # bylaw-detail.tsx

    for d in _fetch_all(supabase, "extracted_documents", "id, title"):
        pages.append(("default", d.get("title"), ""))  # document-viewer.tsx

    seen: set[str] = set()
    unique: list[tuple[str, str, str]] = []
    for page in pages:
        norm = normalize_page(*page)
        key = og_image_key(*norm)
        if key not in seen:
            seen.add(key)
            unique.append(norm)
    return unique


# ── Upload ────────────────────────────────────────────────────────────


def _existing_keys(client, bucket: str) -> set[str]:
    keys: set[str] = set()
    token = None
    while True:
        kwargs = {"Bucket": bucket, "Prefix": KEY_PREFIX, "MaxKeys": 1000}
        if token:
            kwargs["ContinuationToken"] = token
        resp = client.list_objects_v2(**kwargs)
        keys.update(obj["Key"] for obj in resp.get("Contents", []))
        if not resp.get("IsTruncated"):
            return keys
        token = resp.get("NextContinuationToken")


def sync_og_images(
    supabase=None,
    force: bool = False,
    limit: int | None = None,
    workers: int = 8,
    pages: Iterable[tuple[str, str, str]] | None = None,
) -> dict:
    """Draw and upload preview images for pages that don't have one yet."""
    from pipeline.ingestion.image_extractor import get_r2_client

    client = get_r2_client()
    if client is None:
        print("  [!] R2 not configured, skipping preview images.")
        return {"skipped": True}
    bucket = os.environ.get("R2_BUCKET_NAME", "viewroyal-document-images")

    if pages is None:
        if supabase is None:
            from supabase import create_client
            from pipeline import config

            key = config.SUPABASE_SECRET_KEY or config.SUPABASE_KEY
            supabase = create_client(config.SUPABASE_URL, key)
        pages = og_pages(supabase)
    pages = list(pages)

    existing = set() if force else _existing_keys(client, bucket)
    todo = [p for p in pages if og_image_key(*p) not in existing]
    already = len(pages) - len(todo)
    if limit:
        todo = todo[:limit]
    print(f"  Preview images: {len(pages)} pages, {already} already drawn, drawing {len(todo)}")

    def work(page):
        key = og_image_key(*page)
        client.put_object(
            Bucket=bucket,
            Key=key,
            Body=render_og_image(*page),
            ContentType="image/png",
            CacheControl="public, max-age=604800",
        )
        return key

    done = failed = 0
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(work, p): p for p in todo}
        for i, fut in enumerate(as_completed(futures), 1):
            try:
                fut.result()
                done += 1
            except Exception as e:  # keep going; the page uses the fallback image
                failed += 1
                logger.warning("Preview image failed for %r: %s", futures[fut], e)
            if i % 500 == 0:
                print(f"    {i}/{len(todo)}")
    print(f"  Preview images: {done} uploaded, {failed} failed")
    return {"pages": len(pages), "uploaded": done, "failed": failed}
