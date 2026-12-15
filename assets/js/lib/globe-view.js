/* High-resolution Interactive 3D Globe powered by MapLibre GL v5 */
import { loadMapLibre, buildMapStyle, setBasemapVisibility } from './maplibre-loader.js';

function formatCoords(coords) {
  if (!Array.isArray(coords) || coords.length !== 2) return '';
  const lat = Number(coords[0]);
  const lng = Number(coords[1]);
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(2)}° ${ns} · ${Math.abs(lng).toFixed(2)}° ${ew}`;
}

export function createGlobeView({
  container,
  fallbackEl,
  coordsEl,
  albums,
  onSelectCity,
  onHoverCity,
}) {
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
  let mode = 'satellite';
  let focusedId = geoAlbums[0] ? geoAlbums[0].id : null;
  let userInteracting = false;
  let isFocused = false;
  let spinRaf = 0;
  let lastFrameTs = 0;
  const markersById = new Map();

  function setReadout(album) {
    if (!coordsEl) return;
    if (album && Array.isArray(album.coords)) {
      coordsEl.textContent = `${formatCoords(album.coords)} — ${album.name}`;
    } else if (album) {
      coordsEl.textContent = album.name;
    } else {
      coordsEl.textContent = '';
    }
  }

  function updateMarkerHighlight(activeId) {
    focusedId = activeId;
    markersById.forEach((el, id) => {
      el.classList.toggle('is-active', id === activeId);
    });
  }

  function stopSpin() {
    if (spinRaf) {
      window.cancelAnimationFrame(spinRaf);
      spinRaf = 0;
    }
  }

  function tickSpin(ts) {
    if (!visible || !map || userInteracting || isFocused || prefersReducedMotion) {
      spinRaf = 0;
      return;
    }
    if (!lastFrameTs) lastFrameTs = ts;
    const dt = Math.min(ts - lastFrameTs, 60);
    lastFrameTs = ts;

    if (map.getZoom() < 3.4 && !map.isMoving()) {
      const c = map.getCenter();
      c.lng = ((c.lng + dt * 0.0045 + 180) % 360) - 180;
      map.jumpTo({ center: c });
    }
    spinRaf = window.requestAnimationFrame(tickSpin);
  }

  function startSpin() {
    if (spinRaf || prefersReducedMotion || !visible || !map || userInteracting || isFocused) return;
    lastFrameTs = 0;
    spinRaf = window.requestAnimationFrame(tickSpin);
  }

  function addArcsLayer() {
    if (!map || geoAlbums.length < 2) return;
    const features = [];
    for (let i = 0; i < geoAlbums.length - 1; i += 1) {
      const a = geoAlbums[i].coords;
      const b = geoAlbums[i + 1].coords;
      features.push({
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: [
            [a[1], a[0]],
            [b[1], b[0]],
          ],
        },
      });
    }
    map.addSource('city-arcs', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features },
    });
    map.addLayer({
      id: 'city-arcs-glow',
      type: 'line',
      source: 'city-arcs',
      paint: {
        'line-color': 'rgba(214, 178, 94, 0.32)',
        'line-width': 3.5,
      },
    });
    map.addLayer({
      id: 'city-arcs-line',
      type: 'line',
      source: 'city-arcs',
      paint: {
        'line-color': '#ecc94b',
        'line-width': 1.4,
        'line-dasharray': [2, 2],
      },
    });
  }

  function addCityMarkers(maplibregl) {
    geoAlbums.forEach((album) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'globe-pin';
      if (album.id === focusedId) el.classList.add('is-active');
      el.setAttribute('aria-label', `进入 ${album.name} 相册`);
      el.innerHTML = `<span class="globe-pin-ring"></span><span class="globe-pin-dot"></span><span class="globe-pin-label"></span>`;
      el.querySelector('.globe-pin-label').textContent = album.name;

      el.addEventListener('mouseenter', () => {
        updateMarkerHighlight(album.id);
        setReadout(album);
        if (onHoverCity) onHoverCity(album.id);
      });
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (onSelectCity) onSelectCity(album.id);
      });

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
      const maplibregl = await loadMapLibre();
      const isMobile = window.innerWidth <= 768;

      map = new maplibregl.Map({
        container,
        style: buildMapStyle(mode, { globe: true }),
        center: initialCenter,
        zoom: isMobile ? 1.35 : 1.78,
        minZoom: 1.0,
        maxZoom: 12,
        pitch: 0,
        bearing: 0,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        maxTileCacheSize: 48,
      });

      map.on('mousedown', () => {
        userInteracting = true;
        isFocused = true;
        stopSpin();
      });
      map.on('touchstart', () => {
        userInteracting = true;
        isFocused = true;
        stopSpin();
      });
      map.on('wheel', () => {
        isFocused = true;
        stopSpin();
      });
      map.on('mouseup', () => {
        userInteracting = false;
      });
      map.on('touchend', () => {
        userInteracting = false;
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
        } catch (err) { /* style already set globe */ }
        addArcsLayer();
        addCityMarkers(maplibregl);
        if (geoAlbums[0]) setReadout(geoAlbums[0]);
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
      if (!map) {
        mount();
      } else {
        window.requestAnimationFrame(() => {
          map.resize();
          startSpin();
        });
      }
      if (geoAlbums[0] && !coordsEl.textContent) setReadout(geoAlbums[0]);
    },
    hide() {
      visible = false;
      stopSpin();
    },
    focusCity(cityId) {
      const album = albumMap[cityId];
      updateMarkerHighlight(cityId);
      setReadout(album);
      if (!map || !album || !Array.isArray(album.coords)) return;
      isFocused = true;
      stopSpin();
      map.flyTo({
        center: [album.coords[1], album.coords[0]],
        zoom: Math.max(map.getZoom(), window.innerWidth <= 768 ? 3.2 : 4.2),
        speed: 0.95,
        curve: 1.25,
        essential: true,
      });
    },
    resetView() {
      isFocused = false;
      userInteracting = false;
      if (!map) return;
      map.flyTo({
        center: initialCenter,
        zoom: window.innerWidth <= 768 ? 1.35 : 1.78,
        speed: 1.0,
        curve: 1.2,
        essential: true,
      });
      map.once('moveend', () => {
        if (visible && !isFocused) startSpin();
      });
    },
    setMode(nextMode) {
      mode = nextMode === 'dark' ? 'dark' : 'satellite';
      if (map) setBasemapVisibility(map, mode, { globe: true });
    },
    resize() {
      if (map && visible) map.resize();
    },
  };
}
