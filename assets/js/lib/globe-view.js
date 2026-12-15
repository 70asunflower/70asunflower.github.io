/* Full-Left-Half Auto-Rotating 3D Satellite Globe (Non-Interactive Display) */
import { loadMapLibre, buildMapStyle } from './maplibre-loader.js';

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
  let focusedId = null;
  let isFocused = false;
  let spinRaf = 0;
  let resumeTimer = 0;
  let lastFrameTs = 0;
  const markersById = new Map();

  function baseZoom() {
    if (window.innerWidth <= 860) return 1.45;
    if (window.innerWidth <= 1180) return 2.0;
    return 2.3;
  }

  function focusZoom() {
    return window.innerWidth <= 860 ? 2.6 : 3.4;
  }

  function clearResumeTimer() {
    if (resumeTimer) {
      window.clearTimeout(resumeTimer);
      resumeTimer = 0;
    }
  }

  function updateMarkerHighlight(activeId) {
    focusedId = activeId;
    markersById.forEach((el, id) => {
      el.classList.toggle('is-active', activeId ? id === activeId : true);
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
      c.lng = ((c.lng + dt * 0.006 + 180) % 360) - 180;
      map.jumpTo({ center: c });
    }
    spinRaf = window.requestAnimationFrame(tickSpin);
  }

  function startSpin() {
    if (spinRaf || prefersReducedMotion || !visible || !map || isFocused) return;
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
        'line-color': 'rgba(214, 178, 94, 0.3)',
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
      const maplibregl = await loadMapLibre();
      map = new maplibregl.Map({
        container,
        style: buildMapStyle('satellite', { globe: true }),
        center: initialCenter,
        zoom: baseZoom(),
        pitch: 0,
        bearing: 0,
        interactive: false,
        attributionControl: false,
        maxTileCacheSize: 48,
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
        } catch (err) { /* projection already set */ }
        addArcsLayer();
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
        curve: 1.2,
        essential: true,
      });
    },
    scheduleResume(delayMs = 2200) {
      clearResumeTimer();
      resumeTimer = window.setTimeout(() => {
        resumeTimer = 0;
        if (!visible) return;
        isFocused = false;
        updateMarkerHighlight(null);
        if (map) {
          map.easeTo({
            zoom: baseZoom(),
            duration: 900,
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
