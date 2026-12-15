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
import shutil
import struct
import subprocess
import sys
import tempfile
from fractions import Fraction
from pathlib import Path

from PIL import Image, ImageOps
import yaml

try:
    import pillow_heif
    pillow_heif.register_heif_opener()
    HEIF_ENABLED = True
except ImportError:
    HEIF_ENABLED = False

ROOT = Path(__file__).resolve().parent.parent
DATA_FILE = ROOT / "_data" / "gallery.yml"
GALLERY_DIR = ROOT / "assets" / "img" / "gallery"
THUMB_DIR = GALLERY_DIR / "thumbs"
LIVE_DIR = GALLERY_DIR / "live"

SUPPORTED_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff", ".heic", ".heif"}
VIDEO_EXTS = {".mov", ".mp4", ".m4v"}
EXIF_IFD_TAG = 0x8769

# Built-in city lookup: slug -> (Chinese name, English name, [lat, lng])
CITY_PRESETS = {
    "shenzhen": ("深圳", "Shenzhen", [22.5431, 114.0579]),
    "shanghai": ("上海", "Shanghai", [31.2304, 121.4737]),
    "beijing": ("北京", "Beijing", [39.9042, 116.4074]),
    "hefei": ("合肥", "Hefei", [31.8206, 117.2272]),
    "guangzhou": ("广州", "Guangzhou", [23.1291, 113.2644]),
    "hangzhou": ("杭州", "Hangzhou", [30.2741, 120.1551]),
    "nanjing": ("南京", "Nanjing", [32.0603, 118.7969]),
    "suzhou": ("苏州", "Suzhou", [31.2989, 120.5853]),
    "chengdu": ("成都", "Chengdu", [30.5728, 104.0668]),
    "chongqing": ("重庆", "Chongqing", [29.5630, 106.5516]),
    "xian": ("西安", "Xi'an", [34.3416, 108.9398]),
    "xiamen": ("厦门", "Xiamen", [24.4798, 118.0894]),
    "qingdao": ("青岛", "Qingdao", [36.0671, 120.3826]),
    "wuhan": ("武汉", "Wuhan", [30.5928, 114.3055]),
    "changsha": ("长沙", "Changsha", [28.2282, 112.9388]),
    "dali": ("大理", "Dali", [25.6065, 100.2676]),
    "lijiang": ("丽江", "Lijiang", [26.8550, 100.2277]),
    "hongkong": ("香港", "Hong Kong", [22.3193, 114.1694]),
    "macau": ("澳门", "Macau", [22.1987, 113.5439]),
    "taipei": ("台北", "Taipei", [25.0330, 121.5654]),
    "tokyo": ("东京", "Tokyo", [35.6762, 139.6503]),
    "yokohama": ("横滨", "Yokohama", [35.4437, 139.6380]),
    "osaka": ("大阪", "Osaka", [34.6937, 135.5023]),
    "kyoto": ("京都", "Kyoto", [35.0116, 135.7681]),
    "kobe": ("神户", "Kobe", [34.6901, 135.1955]),
    "sapporo": ("札幌", "Sapporo", [43.0618, 141.3545]),
    "seoul": ("首尔", "Seoul", [37.5665, 126.9780]),
    "singapore": ("新加坡", "Singapore", [1.3521, 103.8198]),
    "melbourne": ("墨尔本", "Melbourne", [-37.8136, 144.9631]),
    "sydney": ("悉尼", "Sydney", [-33.8688, 151.2093]),
    "brisbane": ("布里斯班", "Brisbane", [-27.4698, 153.0251]),
    "goldcoast": ("黄金海岸", "Gold Coast", [-28.0167, 153.4000]),
    "london": ("伦敦", "London", [51.5074, -0.1278]),
    "paris": ("巴黎", "Paris", [48.8566, 2.3522]),
    "newyork": ("纽约", "New York", [40.7128, -74.0060]),
    "sanfrancisco": ("旧金山", "San Francisco", [37.7749, -122.4194]),
}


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


def extract_android_motion_video(img_path: Path) -> bytes | None:
    """Extract embedded MP4 clip from Android Motion Photo / 实况照片 JPEG."""
    if img_path.suffix.lower() not in (".jpg", ".jpeg"):
        return None
    raw = img_path.read_bytes()
    total = len(raw)
    if total < 4096:
        return None

    # 1. Check XMP MicroVideoOffset or MotionPhoto Container Item:Length
    head = raw[: min(total, 131072)]
    for pat in (
        rb'GCamera:MicroVideoOffset="(\d+)"',
        rb'Item:Semantic="MotionPhoto"[^>]{0,200}?Item:Length="(\d+)"',
        rb'Item:Length="(\d+)"[^>]{0,200}?Item:Semantic="MotionPhoto"',
    ):
        m = re.search(pat, head, re.S)
        if m:
            length = int(m.group(1))
            start = total - length
            if 1024 < start < total - 32 and raw[start + 4 : start + 8] == b"ftyp":
                return raw[start:]

    # 2. Fallback: scan for appended MP4 ftyp box after JPEG header
    pos = raw.find(b"ftyp", 1024)
    while pos != -1:
        start = pos - 4
        if start >= 1024 and start + 12 <= total:
            box_size = struct.unpack(">I", raw[start : start + 4])[0]
            brand = raw[pos + 4 : pos + 8]
            if 16 <= box_size <= 64 and brand in (b"mp42", b"isom", b"mp41", b"M4V ", b"qt  ", b"avc1", b"mp71"):
                tail = raw[start:]
                if b"moov" in tail or b"mdat" in tail:
                    return tail
        pos = raw.find(b"ftyp", pos + 4)
    return None


def find_paired_video(img_path: Path, explicit_live: str) -> Path | None:
    if explicit_live:
        p = Path(explicit_live)
        return p if p.is_file() else None
    for ext in (".mov", ".MOV", ".mp4", ".MP4", ".m4v", ".M4V"):
        cand = img_path.with_suffix(ext)
        if cand.is_file():
            return cand
    return None


def process_live_video(slug: str, paired_video: Path | None, embedded_mp4: bytes | None) -> tuple[str | None, str]:
    """Export web-ready MP4 into assets/img/gallery/live/<slug>.mp4."""
    if not paired_video and not embedded_mp4:
        return None, ""

    LIVE_DIR.mkdir(parents=True, exist_ok=True)
    dest = LIVE_DIR / f"{slug}.mp4"
    ffmpeg = shutil.which("ffmpeg")

    if ffmpeg:
        tmp_path = None
        try:
            if paired_video:
                in_path = str(paired_video)
            else:
                fd, tmp_name = tempfile.mkstemp(suffix=".mp4")
                os.close(fd)
                tmp_path = Path(tmp_name)
                tmp_path.write_bytes(embedded_mp4)
                in_path = str(tmp_path)

            cmd = [
                ffmpeg, "-y", "-loglevel", "error",
                "-i", in_path,
                "-vf", "scale='min(1280,iw)':'min(1280,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "25", "-preset", "medium",
                "-c:a", "aac", "-b:a", "96k",
                "-movflags", "+faststart",
                "-map_metadata", "-1",
                str(dest),
            ]
            r = subprocess.run(cmd, capture_output=True, text=True)
            if r.returncode == 0 and dest.is_file():
                kb = dest.stat().st_size / 1024.0
                return f"/assets/img/gallery/live/{slug}.mp4", f"live {kb:.0f} KB (ffmpeg)"
            print(f"[warn] ffmpeg failed for {slug}: {r.stderr.strip()}", file=sys.stderr)
        finally:
            if tmp_path and tmp_path.exists():
                tmp_path.unlink(missing_ok=True)

    # No ffmpeg fallback: keep MP4 directly; warn on MOV
    if embedded_mp4:
        dest.write_bytes(embedded_mp4)
        kb = dest.stat().st_size / 1024.0
        return f"/assets/img/gallery/live/{slug}.mp4", f"live {kb:.0f} KB (extracted mp4)"
    if paired_video and paired_video.suffix.lower() == ".mp4":
        shutil.copy2(paired_video, dest)
        kb = dest.stat().st_size / 1024.0
        return f"/assets/img/gallery/live/{slug}.mp4", f"live {kb:.0f} KB (copied mp4)"
    if paired_video:
        print(
            f"[warn] Found {paired_video.name}, but ffmpeg is not installed to transcode MOV -> MP4. "
            "Install ffmpeg (e.g. winget install Gyan.FFmpeg) and re-run.",
            file=sys.stderr,
        )
    return None, ""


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
        elif p.is_file() and p.suffix.lower() in VIDEO_EXTS:
            continue
        else:
            print(f"[skip] unsupported or missing: {p}", file=sys.stderr)
    return files


def main() -> int:
    parser = argparse.ArgumentParser(description="Import photos into _data/gallery.yml")
    parser.add_argument("inputs", nargs="+", help="Image file(s) or folder(s)")
    parser.add_argument("--album", required=True, help="Album/city slug id (e.g. shenzhen, shanghai, tokyo)")
    parser.add_argument("--album-name", default="", help="Chinese display name if creating a new city/album")
    parser.add_argument("--album-en", default="", help="English display name if creating a new city/album")
    parser.add_argument("--coords", default="", help="City coordinates 'lat,lng' for 3D globe (auto-filled for known cities)")
    parser.add_argument("--album-subtitle", default="", help="Subtitle if creating a new album")
    parser.add_argument("--id", dest="photo_id", default="", help="Custom slug id (single image only)")
    parser.add_argument("--title", default="", help="Photo title (single image or prefix)")
    parser.add_argument("--location", default="", help="Location label")
    parser.add_argument("--date", default="", help="Override date (YYYY-MM-DD or YYYY-MM)")
    parser.add_argument("--caption", default="", help="Photo caption/story")
    parser.add_argument("--live", default="", help="Optional paired Live Photo video (.mov/.mp4) for single image")
    parser.add_argument("--no-live", action="store_true", help="Disable auto-detecting Live/Motion Photo video")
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
        preset = CITY_PRESETS.get(album_id.replace("-", ""))
        new_album = {
            "id": album_id,
            "name": args.album_name or (preset[0] if preset else args.album),
        }
        en_name = args.album_en or (preset[1] if preset else "")
        if en_name:
            new_album["en"] = en_name
        coords = None
        if args.coords:
            parts = [p.strip() for p in args.coords.split(",")]
            if len(parts) == 2:
                coords = [round(float(parts[0]), 4), round(float(parts[1]), 4)]
        elif preset:
            coords = preset[2]
        if coords:
            new_album["coords"] = coords
        if args.album_subtitle:
            new_album["subtitle"] = args.album_subtitle
        data["albums"].append(new_album)

    existing_by_id = {p["id"]: i for i, p in enumerate(data["photos"]) if "id" in p}

    for idx, src_path in enumerate(files):
        if src_path.suffix.lower() in (".heic", ".heif") and not HEIF_ENABLED:
            print(
                f"[skip] {src_path.name} requires pillow-heif (run: pip install pillow-heif)",
                file=sys.stderr,
            )
            continue
        orig_kb = src_path.stat().st_size / 1024.0
        with Image.open(src_path) as im:
            exif, exif_date = extract_exif(im)
            im = ImageOps.exif_transpose(im)

            base_slug = slugify(args.photo_id if (args.photo_id and len(files) == 1) else src_path.stem)
            full_dest = GALLERY_DIR / f"{base_slug}.webp"
            thumb_dest = THUMB_DIR / f"{base_slug}.webp"

            fw, fh, fbytes = save_webp(im, full_dest, args.max_full, args.quality)
            _, _, tbytes = save_webp(im, thumb_dest, args.max_thumb, max(args.quality - 4, 72))

        live_url, live_note = None, ""
        if not args.no_live:
            paired = find_paired_video(src_path, args.live if len(files) == 1 else "")
            embedded = None if paired else extract_android_motion_video(src_path)
            live_url, live_note = process_live_video(base_slug, paired, embedded)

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
        if live_url:
            entry["live"] = live_url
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
        live_part = f" | {live_note}" if live_note else ""
        print(
            f"[{action}] {base_slug}: {fw}x{fh} | "
            f"{orig_kb:.1f} KB -> full {fbytes/1024:.1f} KB / thumb {tbytes/1024:.1f} KB{live_part} | "
            f"EXIF: {exif_summary}"
        )

    save_gallery(data)
    print(f"Saved {DATA_FILE.relative_to(ROOT)} ({len(data['photos'])} photos, {len(data['albums'])} albums)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
