/* Midnight-Blue Vector Dot-Matrix 3D Globe (MapLibre GL v5 + Natural Earth 50m) */
import { loadMapLibre, buildVectorGlobeStyle } from './maplibre-loader.js';

const WORLD_LAND_URL = '/assets/data/world-land-50m.json';
let worldLandPromise = null;

/* Minimal pure-JS TopoJSON -> GeoJSON decoder for world-atlas land-50m.json */
function decodeTopoLand(topo) {
  const { scale, translate } = topo.transform;
  const decodedArcs = topo.arcs.map((arc) => {
    let x = 0;
    let y = 0;
    return arc.map(([dx, dy]) => {
      x += dx;
      y += dy;
      return [x * scale[0] + translate[0], y * scale[1] + translate[1]];
    });
  });

  function ringCoords(arcIndices) {
    const out = [];
    arcIndices.forEach((idx, i) => {
      const pts = idx < 0 ? decodedArcs[~idx].slice().reverse() : decodedArcs[idx];
      for (let j = i === 0 ? 0 : 1; j < pts.length; j += 1) {
        out.push(pts[j]);
      }
    });
    return out;
  }

  function convertGeom(g) {
    if (g.type === 'Polygon') {
      return { type: 'Polygon', coordinates: g.arcs.map(ringCoords) };
    }
    if (g.type === 'MultiPolygon') {
      return {
        type: 'MultiPolygon',
        coordinates: g.arcs.map((poly) => poly.map(ringCoords)),
      };
    }
    if (g.type === 'GeometryCollection') {
      return {
        type: 'FeatureCollection',
        features: g.geometries.map((sub) => ({
          type: 'Feature',
          properties: {},
          geometry: convertGeom(sub),
        })),
      };
    }
    return null;
  }

  const obj = topo.objects.land;
  const res = convertGeom(obj);
  if (res && res.type === 'FeatureCollection') return res;
  return {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry: res }],
  };
}

function loadWorldLand() {
  if (!worldLandPromise) {
    worldLandPromise = fetch(WORLD_LAND_URL)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then(decodeTopoLand);
  }
  return worldLandPromise;
}

/* Full-sphere midnight ocean polygon & subtle 20-degree graticule */
function buildOceanGeoJSON() {
  const ring = [];
  for (let lng = -180; lng <= 180; lng += 10) ring.push([lng, 85]);
  for (let lat = 80; lat >= -85; lat -= 10) ring.push([180, lat]);
  for (let lng = 170; lng >= -180; lng -= 10) ring.push([lng, -85]);
  for (let lat = -80; lat <= 85; lat += 10) ring.push([-180, lat]);
  return {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } }],
  };
}

function buildGraticuleGeoJSON() {
  const features = [];
  for (let lat = -60; lat <= 60; lat += 20) {
    const line = [];
    for (let lng = -180; lng <= 180; lng += 6) line.push([lng, lat]);
    features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } });
  }
  for (let lng = -180; lng < 180; lng += 20) {
    const line = [];
    for (let lat = -80; lat <= 80; lat += 6) line.push([lng, lat]);
    features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } });
  }
  return { type: 'FeatureCollection', features };
}

/* Crisp procedural silver-blue dot matrix tile for landmass fill-pattern */
function makeDotPattern() {
  const size = 20;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = 'rgba(176, 208, 246, 0.34)';
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 1.55, 0, Math.PI * 2);
  ctx.fill();
  return ctx.getImageData(0, 0, size, size);
}

export function createGlobeView({ container, fallbackEl, albums }) {
  const geoAlbums = albums.filter((a) => Array.isArray(a.coords) && a.coords.length === 2);
  const albumMap = Object.create(null);
  albums.forEach((a) => {
    albumMap[a.id] = a;
  });

  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const initialCenter = geoAlbums[0] ? [geoAlbums[0].coords[1], geoAlbums[0].coords[0]] : [114.06, 22.54];

  let map = null;
  let mounting = false;
  let failed = false;
  let visible = false;
  let isFocused = false;
  let spinRaf = 0;
  let resumeTimer = 0;
  let lastFrameTs = 0;
  const markersById = new Map();

  function baseZoom() {
    if (window.innerWidth <= 860) return 1.45;
    if (window.innerWidth <= 1180) return 1.95;
    return 2.25;
  }

  function focusZoom() {
    return window.innerWidth <= 860 ? 3.2 : 4.2;
  }

  function clearResumeTimer() {
    if (resumeTimer) {
      window.clearTimeout(resumeTimer);
      resumeTimer = 0;
    }
  }

  function updateMarkerHighlight(activeId) {
    markersById.forEach((el, id) => {
      el.classList.toggle('is-active', activeId ? id === activeId : true);
      el.classList.toggle('is-focused-pin', Boolean(activeId && id === activeId));
    });
  }

  function stopSpin() {
    if (spinRaf) {
      window.cancelAnimationFrame(spinRaf);
      spinRaf = 0;
    }
  }

  function tickSpin(ts) {
    if (!visible || !map || isFocused || prefersReducedMotion) {
      spinRaf = 0;
      return;
    }
    if (!lastFrameTs) lastFrameTs = ts;
    const dt = Math.min(ts - lastFrameTs, 60);
    lastFrameTs = ts;

    if (!map.isMoving()) {
      const c = map.getCenter();
      c.lng = ((c.lng + dt * 0.0055 + 180) % 360) - 180;
      map.jumpTo({ center: c });
    }
    spinRaf = window.requestAnimationFrame(tickSpin);
  }

  function startSpin() {
    if (spinRaf || prefersReducedMotion || !visible || !map || isFocused) return;
    lastFrameTs = 0;
    spinRaf = window.requestAnimationFrame(tickSpin);
  }

  function addVectorEarthLayers(landGeoJSON) {
    if (!map) return;

    map.addImage('land-dots', makeDotPattern(), { pixelRatio: 2 });

    map.addSource('ocean-sphere', { type: 'geojson', data: buildOceanGeoJSON() });
    map.addLayer({
      id: 'ocean-fill',
      type: 'fill',
      source: 'ocean-sphere',
      paint: { 'fill-color': '#0b1528' },
    });

    map.addSource('graticule', { type: 'geojson', data: buildGraticuleGeoJSON() });
    map.addLayer({
      id: 'graticule-lines',
      type: 'line',
      source: 'graticule',
      paint: {
        'line-color': 'rgba(148, 184, 232, 0.085)',
        'line-width': 0.7,
      },
    });

    map.addSource('world-land', { type: 'geojson', data: landGeoJSON });
    map.addLayer({
      id: 'land-base',
      type: 'fill',
      source: 'world-land',
      paint: { 'fill-color': '#182438' },
    });
    map.addLayer({
      id: 'land-dots-layer',
      type: 'fill',
      source: 'world-land',
      paint: { 'fill-pattern': 'land-dots' },
    });
    map.addLayer({
      id: 'land-coast',
      type: 'line',
      source: 'world-land',
      paint: {
        'line-color': 'rgba(156, 194, 240, 0.56)',
        'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.85, 4, 1.25, 7, 1.6],
      },
    });

    if (geoAlbums.length >= 2) {
      const features = [];
      for (let i = 0; i < geoAlbums.length - 1; i += 1) {
        const a = geoAlbums[i].coords;
        const b = geoAlbums[i + 1].coords;
        features.push({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: [[a[1], a[0]], [b[1], b[0]]] },
        });
      }
      map.addSource('city-arcs', { type: 'geojson', data: { type: 'FeatureCollection', features } });
      map.addLayer({
        id: 'city-arcs-line',
        type: 'line',
        source: 'city-arcs',
        paint: {
          'line-color': 'rgba(236, 201, 75, 0.45)',
          'line-width': 1.25,
          'line-dasharray': [2, 2.5],
        },
      });
    }
  }

  function addCityMarkers(maplibregl) {
    geoAlbums.forEach((album) => {
      const el = document.createElement('div');
      el.className = 'globe-pin is-active';
      el.innerHTML = `<span class="globe-pin-ring"></span><span class="globe-pin-dot"></span><span class="globe-pin-label"></span>`;
      el.querySelector('.globe-pin-label').textContent = album.name;

      new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([album.coords[1], album.coords[0]])
        .addTo(map);
      markersById.set(album.id, el);
    });
  }

  async function mount() {
    if (map || mounting || failed || !container) return;
    mounting = true;
    container.classList.add('is-loading');

    try {
      const [maplibregl, landGeoJSON] = await Promise.all([loadMapLibre(), loadWorldLand()]);
      map = new maplibregl.Map({
        container,
        style: buildVectorGlobeStyle(),
        center: initialCenter,
        zoom: baseZoom(),
        pitch: 0,
        bearing: 0,
        interactive: false,
        attributionControl: false,
      });

      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(() => {
          if (map && visible) map.resize();
        });
        ro.observe(container);
      }

      map.on('load', () => {
        container.classList.remove('is-loading');
        try {
          map.setProjection({ type: 'globe' });
        } catch (err) { /* already globe */ }
        addVectorEarthLayers(landGeoJSON);
        addCityMarkers(maplibregl);
        if (visible) {
          map.resize();
          startSpin();
        }
      });

      map.on('error', () => {
        container.classList.remove('is-loading');
      });
    } catch (err) {
      failed = true;
      container.classList.remove('is-loading');
      container.hidden = true;
      if (fallbackEl) fallbackEl.hidden = false;
    } finally {
      mounting = false;
    }
  }

  return {
    show() {
      visible = true;
      clearResumeTimer();
      isFocused = false;
      updateMarkerHighlight(null);
      if (!map) {
        mount();
      } else {
        window.requestAnimationFrame(() => {
          map.resize();
          map.easeTo({ zoom: baseZoom(), duration: 500 });
          startSpin();
        });
      }
    },
    hide() {
      visible = false;
      clearResumeTimer();
      stopSpin();
    },
    focusCity(cityId) {
      const album = albumMap[cityId];
      clearResumeTimer();
      updateMarkerHighlight(cityId);
      if (!map || !album || !Array.isArray(album.coords)) return;
      isFocused = true;
      stopSpin();
      map.flyTo({
        center: [album.coords[1], album.coords[0]],
        zoom: focusZoom(),
        speed: 0.9,
        curve: 1.25,
        essential: true,
      });
    },
    scheduleResume(delayMs = 1800) {
      clearResumeTimer();
      resumeTimer = window.setTimeout(() => {
        resumeTimer = 0;
        if (!visible) return;
        isFocused = false;
        updateMarkerHighlight(null);
        if (map) {
          map.easeTo({
            zoom: baseZoom(),
            duration: 950,
          });
          map.once('moveend', () => {
            if (visible && !isFocused) startSpin();
          });
        }
      }, delayMs);
    },
    resize() {
      if (map && visible) map.resize();
    },
  };
}
