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
import time
import urllib.error
import urllib.request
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


def parse_iso_utc(ts: str) -> datetime.datetime | None:
    s = (ts or "").strip()
    if not s:
        return None
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        return datetime.datetime.fromisoformat(s)
    except ValueError:
        return None


def _float_or_none(val: str | None) -> float | None:
    if not val or val.lower() == "null":
        return None
    try:
        return float(val)
    except ValueError:
        return None


def fetch_dem_elevations(coords: list[tuple[float, float]]) -> list[float] | None:
    """Enrich track points lacking altitude using Open-Meteo Copernicus DEM (90m/30m)."""
    out: list[float] = []
    batch = 95
    for i in range(0, len(coords), batch):
        chunk = coords[i : i + batch]
        lats = ",".join(f"{lat:.5f}" for lat, _ in chunk)
        lngs = ",".join(f"{lng:.5f}" for _, lng in chunk)
        url = f"https://api.open-meteo.com/v1/elevation?latitude={lats}&longitude={lngs}"
        req = urllib.request.Request(url, headers={"User-Agent": "70asunflower-gallery/1.0"})
        eles = None
        for attempt in range(4):
            try:
                with urllib.request.urlopen(req, timeout=15) as r:
                    data = json.loads(r.read().decode("utf-8"))
                eles = data.get("elevation")
                break
            except urllib.error.HTTPError as err:
                if err.code == 429 and attempt < 3:
                    wait = 4 * (attempt + 1)
                    time.sleep(wait)
                    continue
                print(f"Warning: DEM elevation lookup failed ({err}); continuing without elevation", file=sys.stderr)
                return None
            except Exception as err:
                print(f"Warning: DEM elevation lookup failed ({err}); continuing without elevation", file=sys.stderr)
                return None
        if not isinstance(eles, list) or len(eles) != len(chunk):
            return None
        out.extend(float(v) for v in eles)
        if i + batch < len(coords):
            time.sleep(0.8)
    return out


def compute_climb_loss(eles: list[float], threshold: float = 3.0) -> tuple[int, int]:
    """Compute cumulative climb and descent with hysteresis to filter DEM micro-jitter."""
    if len(eles) < 2:
        return 0, 0
    # Light 3-point moving average to remove single-sample DEM spikes
    smooth = [eles[0]]
    for i in range(1, len(eles) - 1):
        smooth.append((eles[i - 1] + 2.0 * eles[i] + eles[i + 1]) / 4.0)
    smooth.append(eles[-1])
    gain = 0.0
    loss = 0.0
    ref = smooth[0]
    for v in smooth[1:]:
        diff = v - ref
        if diff >= threshold:
            gain += diff
            ref = v
        elif diff <= -threshold:
            loss += -diff
            ref = v
    return int(round(gain)), int(round(loss))


def parse_kml_bytes(raw: bytes) -> tuple[list[tuple[float, float, float | None]], dict]:
    text = raw.decode("utf-8", errors="replace")
    root = ET.fromstring(text)

    # Namespace-agnostic ExtendedData collection (works for KML 2.1 and KML 2.2)
    ext: dict[str, str] = {}
    for el in root.iter():
        if el.tag.split("}")[-1] == "Data":
            k = el.attrib.get("name", "")
            v = ""
            for ch in el:
                if ch.tag.split("}")[-1] == "value" and ch.text:
                    v = ch.text.strip()
                    break
            if k and v and k not in ext:
                ext[k] = v

    pts: list[tuple[float, float, float | None]] = []
    timestamps: list[datetime.datetime] = []

    for pm in root.iter():
        if pm.tag.split("}")[-1] != "Placemark":
            continue
        gx_coords = [el for el in pm.iter() if el.tag.split("}")[-1] == "coord" and el.text]
        if gx_coords:
            for c in gx_coords:
                parts = (c.text or "").strip().split()
                if len(parts) >= 2:
                    lng, lat = float(parts[0]), float(parts[1])
                    ele = float(parts[2]) if len(parts) >= 3 else None
                    pts.append((lat, lng, ele))
            continue

        ls_coords = None
        for el in pm.iter():
            if el.tag.split("}")[-1] == "LineString":
                for ch in el.iter():
                    if ch.tag.split("}")[-1] == "coordinates" and ch.text:
                        ls_coords = ch.text.strip()
                        break
                if ls_coords:
                    break
        if ls_coords:
            for tok in ls_coords.split():
                parts = tok.split(",")
                if len(parts) >= 2:
                    lng, lat = float(parts[0]), float(parts[1])
                    ele = float(parts[2]) if len(parts) >= 3 else None
                    pts.append((lat, lng, ele))
            continue

        # Watch/Health KML 2.1: one <Placemark><TimeStamp><when> + <Point><coordinates> per sample
        pt_coords = None
        when_str = None
        for el in pm.iter():
            tag = el.tag.split("}")[-1]
            if tag == "when" and el.text and when_str is None:
                when_str = el.text.strip()
            elif tag == "Point":
                for ch in el.iter():
                    if ch.tag.split("}")[-1] == "coordinates" and ch.text:
                        pt_coords = ch.text.strip()
                        break
        if pt_coords:
            parts = pt_coords.split(",")
            if len(parts) >= 2:
                lng, lat = float(parts[0]), float(parts[1])
                ele = float(parts[2]) if len(parts) >= 3 else None
                pts.append((lat, lng, ele))
                dt = parse_iso_utc(when_str or "")
                if dt is not None:
                    timestamps.append(dt)

    meta: dict = {}
    if "BeginTime" in ext:
        try:
            dt = datetime.datetime.fromtimestamp(
                int(ext["BeginTime"]) / 1000.0,
                tz=datetime.timezone(datetime.timedelta(hours=8)),
            )
            meta["date"] = dt.strftime("%Y-%m-%d")
        except Exception:
            pass
    elif timestamps:
        meta["date"] = timestamps[0].strftime("%Y-%m-%d")
        dur_ms = (timestamps[-1] - timestamps[0]).total_seconds() * 1000.0
        if dur_ms > 60000:
            meta["total_duration"] = fmt_duration(dur_ms)

    if "PosStartName" in ext:
        meta["start_name"] = ext["PosStartName"]
    if "PosEndName" in ext:
        meta["end_name"] = ext["PosEndName"]

    dist_val = _float_or_none(ext.get("Distance") or ext.get("totalDistance"))
    if dist_val and dist_val > 0:
        meta["distance_km"] = round(dist_val / 1000.0, 2)

    gain_val = _float_or_none(ext.get("ElevationGain") or ext.get("cumulativeClimb"))
    if gain_val and gain_val > 0:
        meta["elevation_gain_m"] = int(round(gain_val))

    loss_val = _float_or_none(ext.get("ElevationLoss") or ext.get("cumulativeDecrease"))
    if loss_val and loss_val > 0:
        meta["elevation_loss_m"] = int(round(loss_val))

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
    parser.add_argument(
        "--no-enrich-elevation",
        action="store_true",
        help="Disable Open-Meteo DEM elevation lookup when source track lacks altitude",
    )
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

    has_raw_alt = any(p[2] is not None for p in raw_pts)
    cum_km = 0.0
    enriched = [(raw_pts[0][0], raw_pts[0][1], raw_pts[0][2] or 0.0, 0.0)]
    raw_gain = 0.0
    for i in range(1, len(raw_pts)):
        cum_km += haversine_m(raw_pts[i - 1][:2], raw_pts[i][:2]) / 1000.0
        e_prev = raw_pts[i - 1][2] or 0.0
        e_curr = raw_pts[i][2] or 0.0
        if has_raw_alt and e_curr > e_prev:
            raw_gain += e_curr - e_prev
        enriched.append((raw_pts[i][0], raw_pts[i][1], e_curr, cum_km))

    lats = [p[0] for p in raw_pts]
    lngs = [p[1] for p in raw_pts]
    simplified = downsample(enriched, args.max_points)

    dem_enriched = False
    if not has_raw_alt and not args.no_enrich_elevation:
        dem = fetch_dem_elevations([(pt[0], pt[1]) for pt in simplified])
        if dem:
            for pt, ele in zip(simplified, dem):
                pt[2] = round(ele, 1)
            dem_gain, dem_loss = compute_climb_loss(dem, threshold=3.0)
            if "elevation_gain_m" not in meta:
                meta["elevation_gain_m"] = dem_gain
            if "elevation_loss_m" not in meta:
                meta["elevation_loss_m"] = dem_loss
            dem_enriched = True

    if has_raw_alt:
        eles = [p[2] for p in raw_pts if p[2] is not None]
    elif dem_enriched:
        eles = [pt[2] for pt in simplified]
    else:
        eles = []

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
        "elevation_gain_m": meta.get("elevation_gain_m") if "elevation_gain_m" in meta else (int(round(raw_gain)) if has_raw_alt else None),
        "elevation_loss_m": meta.get("elevation_loss_m"),
        "max_elevation_m": int(round(max(eles))) if eles else None,
        "min_elevation_m": int(round(min(eles))) if eles else None,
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
