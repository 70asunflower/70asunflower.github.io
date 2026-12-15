#!/usr/bin/env python3
"""Import a 2bulu (.kmz / .kml) or .gpx hiking track into the Gallery.

Features:
  - Parses GPS points (lat, lng, ele) and route summary stats (distance, elevation gain/loss, moving time)
  - Strips personal creator/account metadata (CreaterId, OriginCreaterName, device info) for privacy
  - Simplifies track geometry cleanly for lightweight web rendering (~160-220 points, ~4 KB JSON)
  - Writes JSON to assets/data/tracks/<id>.json and attaches it to the target album in _data/gallery.yml

Usage:
  python scripts/add_track.py path/to/track.kmz --album shenzhen --id dongxichong --name "东西涌海岸线穿越"
"""
import argparse
import datetime
import json
import math
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parent.parent
DATA_FILE = ROOT / "_data" / "gallery.yml"
TRACK_DIR = ROOT / "assets" / "data" / "tracks"


def slugify(name: str) -> str:
    s = re.sub(r"[^\w\-]+", "-", name.strip().lower())
    s = re.sub(r"-{2,}", "-", s).strip("-_")
    return s or "track"


def haversine_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    r = 6371000.0
    la1, lo1 = math.radians(a[0]), math.radians(a[1])
    la2, lo2 = math.radians(b[0]), math.radians(b[1])
    dl, do = la2 - la1, lo2 - lo1
    h = math.sin(dl / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin(do / 2) ** 2
    return 2.0 * r * math.asin(min(1.0, math.sqrt(h)))


def fmt_duration(ms: float) -> str:
    total_min = int(round(ms / 60000.0))
    if total_min <= 0:
        return ""
    h, m = divmod(total_min, 60)
    return f"{h}h {m:02d}m" if h else f"{m}m"


def parse_kml_bytes(raw: bytes) -> tuple[list[tuple[float, float, float]], dict]:
    text = raw.decode("utf-8", errors="replace")
    ns = {"kml": "http://www.opengis.net/kml/2.2", "gx": "http://www.google.com/kml/ext/2.2"}
    root = ET.fromstring(text)
    doc = root.find("kml:Document", ns)

    ext = {}
    if doc is not None:
        ext_el = doc.find("kml:ExtendedData", ns)
        if ext_el is not None:
            for d in ext_el.findall("kml:Data", ns):
                k = d.attrib.get("name", "")
                v = (d.findtext("kml:value", default="", namespaces=ns) or "").strip()
                if k and v:
                    ext[k] = v

    pts = []
    for pm in root.findall(".//kml:Placemark", ns):
        gx_coords = pm.findall(".//gx:coord", ns)
        if gx_coords:
            for c in gx_coords:
                parts = (c.text or "").strip().split()
                if len(parts) >= 2:
                    lng, lat = float(parts[0]), float(parts[1])
                    ele = float(parts[2]) if len(parts) >= 3 else 0.0
                    pts.append((lat, lng, ele))
        else:
            ls = pm.find(".//kml:LineString/kml:coordinates", ns)
            if ls is not None and ls.text:
                for tok in ls.text.strip().split():
                    parts = tok.split(",")
                    if len(parts) >= 2:
                        lng, lat = float(parts[0]), float(parts[1])
                        ele = float(parts[2]) if len(parts) >= 3 else 0.0
                        pts.append((lat, lng, ele))

    meta = {}
    if "BeginTime" in ext:
        try:
            dt = datetime.datetime.fromtimestamp(
                int(ext["BeginTime"]) / 1000.0,
                tz=datetime.timezone(datetime.timedelta(hours=8)),
            )
            meta["date"] = dt.strftime("%Y-%m-%d")
        except Exception:
            pass
    if "PosStartName" in ext:
        meta["start_name"] = ext["PosStartName"]
    if "PosEndName" in ext:
        meta["end_name"] = ext["PosEndName"]
    if "Distance" in ext:
        try:
            meta["distance_km"] = round(float(ext["Distance"]) / 1000.0, 2)
        except ValueError:
            pass
    if "ElevationGain" in ext:
        try:
            meta["elevation_gain_m"] = int(round(float(ext["ElevationGain"])))
        except ValueError:
            pass
    if "ElevationLoss" in ext:
        try:
            meta["elevation_loss_m"] = int(round(float(ext["ElevationLoss"])))
        except ValueError:
            pass
    if "TimeUsed" in ext:
        try:
            used = float(ext["TimeUsed"])
            pause = float(ext.get("PauseTime", 0))
            meta["total_duration"] = fmt_duration(used)
            moving = max(0.0, used - pause)
            if moving > 60000:
                meta["moving_duration"] = fmt_duration(moving)
        except ValueError:
            pass

    return pts, meta


def parse_gpx_bytes(raw: bytes) -> tuple[list[tuple[float, float, float]], dict]:
    root = ET.fromstring(raw.decode("utf-8", errors="replace"))
    pts = []
    date_str = ""
    for el in root.iter():
        if el.tag.endswith("trkpt"):
            lat = float(el.attrib["lat"])
            lon = float(el.attrib["lon"])
            ele = 0.0
            for child in el:
                if child.tag.endswith("ele") and child.text:
                    ele = float(child.text.strip())
                elif child.tag.endswith("time") and child.text and not date_str:
                    m = re.match(r"^(\d{4}-\d{2}-\d{2})", child.text.strip())
                    if m:
                        date_str = m.group(1)
            pts.append((lat, lon, ele))
    meta = {"date": date_str} if date_str else {}
    return pts, meta


def downsample(pts_with_dist: list[tuple[float, float, float, float]], max_points: int) -> list[list[float]]:
    """Keep first, last, highest elevation peak, and uniformly sampled intermediate points."""
    n = len(pts_with_dist)
    if n <= max_points:
        indices = list(range(n))
    else:
        peak_i = max(range(n), key=lambda i: pts_with_dist[i][2])
        step = (n - 1) / (max_points - 1)
        idx_set = {int(round(i * step)) for i in range(max_points)}
        idx_set.add(0)
        idx_set.add(n - 1)
        idx_set.add(peak_i)
        indices = sorted(idx_set)
    return [
        [
            round(pts_with_dist[i][0], 5),
            round(pts_with_dist[i][1], 5),
            round(pts_with_dist[i][2], 1),
            round(pts_with_dist[i][3], 2),
        ]
        for i in indices
    ]


def main() -> int:
    parser = argparse.ArgumentParser(description="Import KMZ/KML/GPX hiking track into Gallery")
    parser.add_argument("input", help="Path to .kmz, .kml, or .gpx file")
    parser.add_argument("--album", required=True, help="Target city/album id in _data/gallery.yml")
    parser.add_argument("--id", dest="track_id", default="", help="Track slug id")
    parser.add_argument("--name", required=True, help="Route display name (e.g. 东西涌海岸线穿越)")
    parser.add_argument("--start", default="", help="Override start place label")
    parser.add_argument("--end", default="", help="Override end place label")
    parser.add_argument("--date", default="", help="Override date (YYYY-MM-DD)")
    parser.add_argument("--max-points", type=int, default=180, help="Target simplified point count")
    args = parser.parse_args()

    src = Path(args.input)
    if not src.is_file():
        print(f"File not found: {src}", file=sys.stderr)
        return 1

    ext = src.suffix.lower()
    if ext == ".kmz":
        with zipfile.ZipFile(src, "r") as z:
            kmls = [n for n in z.namelist() if n.lower().endswith(".kml")]
            if not kmls:
                print("No .kml inside .kmz archive", file=sys.stderr)
                return 1
            raw_pts, meta = parse_kml_bytes(z.read(kmls[0]))
    elif ext == ".kml":
        raw_pts, meta = parse_kml_bytes(src.read_bytes())
    elif ext == ".gpx":
        raw_pts, meta = parse_gpx_bytes(src.read_bytes())
    else:
        print(f"Unsupported format: {ext}", file=sys.stderr)
        return 1

    if len(raw_pts) < 2:
        print("Track has fewer than 2 points.", file=sys.stderr)
        return 1

    cum_km = 0.0
    enriched = [(raw_pts[0][0], raw_pts[0][1], raw_pts[0][2], 0.0)]
    raw_gain = 0.0
    for i in range(1, len(raw_pts)):
        cum_km += haversine_m(raw_pts[i - 1][:2], raw_pts[i][:2]) / 1000.0
        de = raw_pts[i][2] - raw_pts[i - 1][2]
        if de > 0:
            raw_gain += de
        enriched.append((raw_pts[i][0], raw_pts[i][1], raw_pts[i][2], cum_km))

    eles = [p[2] for p in raw_pts]
    lats = [p[0] for p in raw_pts]
    lngs = [p[1] for p in raw_pts]
    simplified = downsample(enriched, args.max_points)

    track_id = slugify(args.track_id or src.stem)
    TRACK_DIR.mkdir(parents=True, exist_ok=True)
    out_json = TRACK_DIR / f"{track_id}.json"

    payload = {
        "id": track_id,
        "name": args.name,
        "date": args.date or meta.get("date", ""),
        "start": args.start or meta.get("start_name", ""),
        "end": args.end or meta.get("end_name", ""),
        "distance_km": meta.get("distance_km") or round(cum_km, 2),
        "elevation_gain_m": meta.get("elevation_gain_m") or int(round(raw_gain)),
        "elevation_loss_m": meta.get("elevation_loss_m"),
        "max_elevation_m": int(round(max(eles))),
        "min_elevation_m": int(round(min(eles))),
        "moving_duration": meta.get("moving_duration", ""),
        "total_duration": meta.get("total_duration", ""),
        "center": [round((min(lats) + max(lats)) / 2, 5), round((min(lngs) + max(lngs)) / 2, 5)],
        "points": simplified,
    }
    out_json.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    # Attach track reference into _data/gallery.yml
    gallery = yaml.safe_load(DATA_FILE.read_text(encoding="utf-8")) or {}
    album_id = slugify(args.album)
    matched = None
    for a in gallery.get("albums", []):
        if a.get("id") == album_id:
            matched = a
            break
    if matched is None:
        print(f"Warning: album '{album_id}' not found in _data/gallery.yml", file=sys.stderr)
    else:
        tracks = matched.setdefault("tracks", [])
        ref = {
            "id": track_id,
            "name": args.name,
            "data": f"/assets/data/tracks/{track_id}.json",
        }
        replaced = False
        for i, t in enumerate(tracks):
            if t.get("id") == track_id:
                tracks[i] = ref
                replaced = True
                break
        if not replaced:
            tracks.append(ref)
        DATA_FILE.write_text(
            yaml.safe_dump(gallery, allow_unicode=True, sort_keys=False, default_flow_style=False, width=120),
            encoding="utf-8",
        )

    print(
        f"[ok] {track_id}: {len(raw_pts)} -> {len(simplified)} pts "
        f"({out_json.stat().st_size / 1024:.1f} KB) | "
        f"{payload['distance_km']} km, +{payload['elevation_gain_m']}m, max {payload['max_elevation_m']}m"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
