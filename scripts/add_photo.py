#!/usr/bin/env python3
"""Import photography images into the Jekyll Gallery.

Features:
  - Reads EXIF metadata (camera, lens, focal length, aperture, shutter, ISO, date)
  - Auto-orients photos via EXIF Orientation tag
  - Compresses to dual WebP (full <= 2000px + thumb <= 720px) and strips GPS/EXIF for privacy
  - Appends/updates entries in _data/gallery.yml and registers new albums automatically

Usage:
  python scripts/add_photo.py photo.jpg --album shenzhen --album-name "深圳" --title "海岸山径" --location "深圳"
  python scripts/add_photo.py ./trip_photos/ --album shanghai --album-name "上海" --location "上海"
"""
import argparse
import os
import re
import sys
from fractions import Fraction
from pathlib import Path

from PIL import Image, ImageOps
import yaml

ROOT = Path(__file__).resolve().parent.parent
DATA_FILE = ROOT / "_data" / "gallery.yml"
GALLERY_DIR = ROOT / "assets" / "img" / "gallery"
THUMB_DIR = GALLERY_DIR / "thumbs"

SUPPORTED_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff"}
EXIF_IFD_TAG = 0x8769


def slugify(name: str) -> str:
    s = re.sub(r"[^\w\-]+", "-", name.strip().lower())
    s = re.sub(r"-{2,}", "-", s).strip("-_")
    return s or "photo"


def _to_float(val):
    if val is None:
        return None
    if isinstance(val, (int, float)):
        return float(val)
    try:
        return float(val)
    except (TypeError, ValueError):
        return None


def _fmt_shutter(val) -> str:
    f = _to_float(val)
    if not f or f <= 0:
        return ""
    if f >= 1.0:
        num = f"{f:.1f}".rstrip("0").rstrip(".")
        return f"{num}s"
    frac = Fraction(f).limit_denominator(8000)
    if frac.numerator == 1:
        return f"1/{frac.denominator}s"
    return f"1/{round(1.0 / f)}s"


def _fmt_focal(val) -> str:
    f = _to_float(val)
    if not f or f <= 0:
        return ""
    if abs(f - round(f)) < 0.05:
        return f"{int(round(f))}mm"
    return f"{f:.1f}mm"


def _fmt_aperture(val) -> str:
    f = _to_float(val)
    if not f or f <= 0:
        return ""
    return f"f/{f:.1f}".replace(".0", "")


def _clean_str(val) -> str:
    if val is None:
        return ""
    if isinstance(val, bytes):
        val = val.decode("utf-8", errors="ignore")
    return str(val).replace("\x00", "").strip()


def extract_exif(img: Image.Image) -> tuple[dict, str]:
    """Return (exif_dict, date_str YYYY-MM-DD)."""
    raw = img.getexif()
    if not raw:
        return {}, ""

    sub = {}
    try:
        sub = raw.get_ifd(EXIF_IFD_TAG) or {}
    except Exception:
        sub = {}

    make = _clean_str(raw.get(271))
    model = _clean_str(raw.get(272))
    camera = model
    if make and model and not model.lower().startswith(make.lower()):
        camera = f"{make} {model}"
    elif not camera:
        camera = make

    lens = _clean_str(sub.get(42036))
    focal = _fmt_focal(sub.get(37386))
    aperture = _fmt_aperture(sub.get(33437))
    shutter = _fmt_shutter(sub.get(33434))

    iso_raw = sub.get(34855) or sub.get(34867)
    if isinstance(iso_raw, (tuple, list)) and iso_raw:
        iso_raw = iso_raw[0]
    iso = f"ISO {int(iso_raw)}" if isinstance(iso_raw, (int, float)) and iso_raw > 0 else ""

    dt = _clean_str(sub.get(36867) or raw.get(306))
    date_str = ""
    m = re.match(r"^(\d{4})[:\-](\d{2})[:\-](\d{2})", dt)
    if m:
        date_str = f"{m.group(1)}-{m.group(2)}-{m.group(3)}"

    exif = {
        k: v
        for k, v in {
            "camera": camera,
            "lens": lens,
            "focal": focal,
            "aperture": aperture,
            "shutter": shutter,
            "iso": iso,
        }.items()
        if v
    }
    return exif, date_str


def save_webp(img: Image.Image, dest: Path, max_side: int, quality: int) -> tuple[int, int, int]:
    dest.parent.mkdir(parents=True, exist_ok=True)
    copy = img.copy()
    copy.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
    if copy.mode not in ("RGB", "RGBA"):
        copy = copy.convert("RGB")
    # Deliberately omit exif= so GPS & camera serial numbers are stripped
    copy.save(dest, format="WEBP", quality=quality, method=6)
    return copy.size[0], copy.size[1], dest.stat().st_size


def load_gallery() -> dict:
    if DATA_FILE.exists():
        data = yaml.safe_load(DATA_FILE.read_text(encoding="utf-8")) or {}
    else:
        data = {}
    data.setdefault("title", "Gallery")
    data.setdefault("subtitle", "业余快门，记录走过的山海与日常")
    data.setdefault("hero", {})
    data.setdefault("gear", [])
    data.setdefault("albums", [])
    data.setdefault("photos", [])
    return data


def save_gallery(data: dict) -> None:
    text = yaml.safe_dump(
        data,
        allow_unicode=True,
        sort_keys=False,
        default_flow_style=False,
        width=120,
    )
    DATA_FILE.write_text(text, encoding="utf-8")


def collect_inputs(paths: list[str]) -> list[Path]:
    files = []
    for raw in paths:
        p = Path(raw)
        if p.is_dir():
            for child in sorted(p.iterdir()):
                if child.is_file() and child.suffix.lower() in SUPPORTED_EXTS:
                    files.append(child)
        elif p.is_file() and p.suffix.lower() in SUPPORTED_EXTS:
            files.append(p)
        else:
            print(f"[skip] unsupported or missing: {p}", file=sys.stderr)
    return files


def main() -> int:
    parser = argparse.ArgumentParser(description="Import photos into _data/gallery.yml")
    parser.add_argument("inputs", nargs="+", help="Image file(s) or folder(s)")
    parser.add_argument("--album", required=True, help="Album slug id (e.g. shenzhen, street, coast)")
    parser.add_argument("--album-name", default="", help="Display name if creating a new album")
    parser.add_argument("--album-subtitle", default="", help="Subtitle if creating a new album")
    parser.add_argument("--id", dest="photo_id", default="", help="Custom slug id (single image only)")
    parser.add_argument("--title", default="", help="Photo title (single image or prefix)")
    parser.add_argument("--location", default="", help="Location label")
    parser.add_argument("--date", default="", help="Override date (YYYY-MM-DD or YYYY-MM)")
    parser.add_argument("--caption", default="", help="Photo caption/story")
    parser.add_argument("--max-full", type=int, default=2000, help="Max long edge for full WebP")
    parser.add_argument("--max-thumb", type=int, default=720, help="Max long edge for thumb WebP")
    parser.add_argument("--quality", type=int, default=84, help="WebP quality (default 84)")
    parser.add_argument("--set-hero", action="store_true", help="Set the first imported photo as hero cover")
    parser.add_argument("--hero-pos", default="", help="Optional CSS object-position for hero (e.g. '50%% 62%%')")
    args = parser.parse_args()

    files = collect_inputs(args.inputs)
    if not files:
        print("No valid images found.", file=sys.stderr)
        return 1

    data = load_gallery()
    album_id = slugify(args.album)
    if not any(a.get("id") == album_id for a in data["albums"]):
        new_album = {
            "id": album_id,
            "name": args.album_name or args.album,
        }
        if args.album_subtitle:
            new_album["subtitle"] = args.album_subtitle
        data["albums"].append(new_album)

    existing_by_id = {p["id"]: i for i, p in enumerate(data["photos"]) if "id" in p}

    for idx, src_path in enumerate(files):
        orig_kb = src_path.stat().st_size / 1024.0
        with Image.open(src_path) as im:
            exif, exif_date = extract_exif(im)
            im = ImageOps.exif_transpose(im)

            base_slug = slugify(args.photo_id if (args.photo_id and len(files) == 1) else src_path.stem)
            full_dest = GALLERY_DIR / f"{base_slug}.webp"
            thumb_dest = THUMB_DIR / f"{base_slug}.webp"

            fw, fh, fbytes = save_webp(im, full_dest, args.max_full, args.quality)
            _, _, tbytes = save_webp(im, thumb_dest, args.max_thumb, max(args.quality - 4, 72))

        title = args.title if (args.title and len(files) == 1) else (
            f"{args.title} {idx + 1}" if args.title else src_path.stem
        )
        entry = {
            "id": base_slug,
            "title": title,
            "album": album_id,
            "src": f"/assets/img/gallery/{base_slug}.webp",
            "thumb": f"/assets/img/gallery/thumbs/{base_slug}.webp",
            "width": fw,
            "height": fh,
        }
        if args.location:
            entry["location"] = args.location
        date_val = args.date or exif_date
        if date_val:
            entry["date"] = date_val
        if args.caption and len(files) == 1:
            entry["caption"] = args.caption
        if exif:
            entry["exif"] = exif

        if base_slug in existing_by_id:
            data["photos"][existing_by_id[base_slug]] = entry
            action = "updated"
        else:
            data["photos"].append(entry)
            existing_by_id[base_slug] = len(data["photos"]) - 1
            action = "added"

        if args.set_hero and idx == 0:
            data["hero"]["src"] = entry["src"]
            data["hero"]["caption"] = title
            if args.hero_pos:
                data["hero"]["position"] = args.hero_pos

        exif_summary = " · ".join(exif.values()) if exif else "none"
        print(
            f"[{action}] {base_slug}: {fw}x{fh} | "
            f"{orig_kb:.1f} KB -> full {fbytes/1024:.1f} KB / thumb {tbytes/1024:.1f} KB | "
            f"EXIF: {exif_summary}"
        )

    save_gallery(data)
    print(f"Saved {DATA_FILE.relative_to(ROOT)} ({len(data['photos'])} photos, {len(data['albums'])} albums)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
