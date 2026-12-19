/* Interactive Real-Map GPS Trail (MapLibre GL) + Linked Elevation Profile */
import { loadMapLibre, buildMapStyle, setBasemapVisibility } from './maplibre-loader.js';

const english = document.documentElement.lang === 'en';
const label = (zh, en) => english ? en : zh;
const trackCache = new Map();
const activeCleanups = [];
const activeMapPool = [];
const MAX_ACTIVE_MAPS = 5;
let renderVersion = 0;
const SVG_NS = 'http://www.w3.org/2000/svg';

function registerActiveMap(entry) {
  const idx = activeMapPool.indexOf(entry);
  if (idx !== -1) activeMapPool.splice(idx, 1);
  activeMapPool.push(entry);
  while (activeMapPool.length > MAX_ACTIVE_MAPS) {
    // Prefer evicting an off-screen map first; otherwise oldest mounted.
    const offIdx = activeMapPool.findIndex((m) => !m.isVisible());
    const evict = activeMapPool.splice(offIdx !== -1 ? offIdx : 0, 1)[0];
    if (evict && evict !== entry) {
      try { evict.unmount(); } catch (err) { /* ignore */ }
    }
  }
}

function unregisterActiveMap(entry) {
  const idx = activeMapPool.indexOf(entry);
  if (idx !== -1) activeMapPool.splice(idx, 1);
}

function svgEl(tag, attrs, parent) {
  const node = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    Object.keys(attrs).forEach((k) => node.setAttribute(k, String(attrs[k])));
  }
  if (parent) parent.appendChild(node);
  return node;
}

async function fetchTrack(url) {
  if (trackCache.has(url)) return trackCache.get(url);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  trackCache.set(url, data);
  return data;
}

function makePinEl(cls, label) {
  const wrap = document.createElement('div');
  wrap.className = `tk-pin ${cls}`;
  wrap.innerHTML = `<span class="tk-pin-dot"></span>${label ? `<span class="tk-pin-tag"></span>` : ''}`;
  if (label) wrap.querySelector('.tk-pin-tag').textContent = label;
  return wrap;
}

function buildUnderlaySvg(track, pts) {
  const W = 560;
  const H = 370;
  const padX = 56;
  const padY = 54;
  const lats = pts.map((p) => p[0]);
  const lngs = pts.map((p) => p[1]);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const cosLat = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const spanX = Math.max((maxLng - minLng) * cosLat, 1e-5);
  const spanY = Math.max(maxLat - minLat, 1e-5);
  const scale = Math.min((W - padX * 2) / spanX, (H - padY * 2) / spanY);
  const offX = (W - spanX * scale) / 2;
  const offY = (H - spanY * scale) / 2;
  const proj = pts.map((p) => [
    offX + (p[1] - minLng) * cosLat * scale,
    offY + (maxLat - p[0]) * scale,
  ]);
  const svg = svgEl('svg', { class: 'tk-map-underlay', viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' });
  const d = proj.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt[0].toFixed(1)} ${pt[1].toFixed(1)}`).join(' ');
  svgEl('path', { d, fill: 'none', stroke: 'rgba(214,178,94,0.28)', 'stroke-width': 7, 'stroke-linecap': 'round' }, svg);
  svgEl('path', { d, fill: 'none', stroke: '#e8c15a', 'stroke-width': 2.4, 'stroke-linecap': 'round' }, svg);
  svgEl('circle', { cx: proj[0][0].toFixed(1), cy: proj[0][1].toFixed(1), r: 5, fill: '#f8f6f0', stroke: '#09090b', 'stroke-width': 2 }, svg);
  const last = proj[proj.length - 1];
  svgEl('circle', { cx: last[0].toFixed(1), cy: last[1].toFixed(1), r: 5, fill: '#d6b25e', stroke: '#09090b', 'stroke-width': 2 }, svg);
  return svg;
}

function buildTrackCard(track) {
  const pts = Array.isArray(track.points) ? track.points : [];
  if (pts.length < 2) return null;

  const card = document.createElement('article');
  card.className = 'track-card';

  /* --- Left: Real Interactive MapLibre Map + Instant Vector Underlay --- */
  const mapWrap = document.createElement('div');
  mapWrap.className = 'tk-map-wrap';
  mapWrap.appendChild(buildUnderlaySvg(track, pts));

  const mapHost = document.createElement('div');
  mapHost.className = 'tk-map-host';
  mapHost.setAttribute('aria-label', `${track.name} ${label('交互式卫星徒步地图', 'interactive trail map')}`);
  mapWrap.appendChild(mapHost);

  const mapBar = document.createElement('div');
  mapBar.className = 'tk-map-controls';
  mapBar.innerHTML = `
    <div class="tk-seg" role="group" aria-label="${label('切换底图', 'Map style')}">
      <button type="button" class="tk-seg-btn is-active" data-tk-mode="satellite">${label('卫星', 'Satellite')}</button>
      <button type="button" class="tk-seg-btn" data-tk-mode="dark">${label('暗黑', 'Dark')}</button>
    </div>
    <button type="button" class="tk-ctrl-btn" data-tk-play>${label('▶ 回放', '▶ Play')}</button>
    <button type="button" class="tk-ctrl-btn" data-tk-reset>${label('全景', 'Fit')}</button>
  `;
  mapWrap.appendChild(mapBar);

  /* --- Right: Route Info + Stats + Linked Elevation Profile --- */
  const infoWrap = document.createElement('div');
  infoWrap.className = 'tk-info';

  const roundTrip = track.start && track.start === track.end;
  const routeMeta = [
    roundTrip ? `${track.start}${label('出发并返回', ' loop')}` : track.start && track.end ? `${track.start} → ${track.end}` : '',
    track.date || '',
  ].filter(Boolean).join(' · ');

  const head = document.createElement('div');
  head.className = 'tk-head';
  head.innerHTML = `<span class="tk-kicker">${label('徒步轨迹', 'Hiking route')}</span><h3 class="tk-title"></h3><p class="tk-route-meta"></p>`;
  head.querySelector('.tk-title').textContent = track.name || label('徒步路线', 'Hiking route');
  head.querySelector('.tk-route-meta').textContent = routeMeta;
  infoWrap.appendChild(head);

  const statsGrid = document.createElement('div');
  statsGrid.className = 'tk-stats';
  const statPairs = [
    [track.distance_km ? `${track.distance_km} km` : '—', label('里程', 'Distance')],
    [track.elevation_gain_m != null ? `+${track.elevation_gain_m} m` : '—', label('累计爬升', 'Ascent')],
    [track.max_elevation_m != null ? `${track.max_elevation_m} m` : '—', label('最高海拔', 'Max elevation')],
    [track.moving_duration || track.total_duration || '—', track.moving_duration ? label('移动耗时', 'Moving time') : label('总耗时', 'Duration')],
  ];
  statPairs.forEach(([val, label]) => {
    const cell = document.createElement('div');
    cell.className = 'tk-stat';
    const vEl = document.createElement('span');
    vEl.className = 'tk-stat-val';
    vEl.textContent = val;
    const lEl = document.createElement('span');
    lEl.className = 'tk-stat-lbl';
    lEl.textContent = label;
    cell.append(vEl, lEl);
    statsGrid.appendChild(cell);
  });
  infoWrap.appendChild(statsGrid);

  /* Elevation chart SVG */
  const elevBox = document.createElement('div');
  elevBox.className = 'tk-elev-box';
  const totalKm = Math.max(pts[pts.length - 1][3], 0.01);
  const eles = pts.map((p) => p[2]);
  const hasElevation = eles.some((v) => typeof v === 'number' && Math.abs(v) > 0.05)
    || (track.max_elevation_m != null && track.max_elevation_m > 0);
  const elevHeader = document.createElement('div');
  elevHeader.className = 'tk-elev-head';
  const elevTitle = document.createElement('span');
  elevTitle.textContent = label('海拔剖面', 'Elevation profile');
  const elevReadout = document.createElement('span');
  elevReadout.className = 'tk-elev-readout';
  elevReadout.textContent = label('悬停查看沿途位置', 'Hover to locate a point');
  elevHeader.append(elevTitle, elevReadout);
  elevBox.appendChild(elevHeader);

  const EW = 360;
  const EH = 98;
  const ePadL = 4;
  const ePadR = 4;
  const ePadT = 10;
  const ePadB = 18;
  const minE = Math.min(0, Math.min(...eles));
  const maxE = Math.max(Math.max(...eles) * 1.08, 60);

  const eProj = pts.map((p) => [
    ePadL + (p[3] / totalKm) * (EW - ePadL - ePadR),
    EH - ePadB - ((p[2] - minE) / (maxE - minE)) * (EH - ePadT - ePadB),
  ]);

  const elevSvg = svgEl('svg', {
    class: 'tk-elev-svg',
    viewBox: `0 0 ${EW} ${EH}`,
    role: 'img',
    'aria-label': `${track.name} ${label('海拔剖面图', 'elevation profile')}`,
  });

  const defs = svgEl('defs', null, elevSvg);
  const gradId = `tk-grad-${track.id}`;
  const grad = svgEl('linearGradient', { id: gradId, x1: '0', y1: '0', x2: '0', y2: '1' }, defs);
  svgEl('stop', { offset: '0%', 'stop-color': '#d6b25e', 'stop-opacity': '0.32' }, grad);
  svgEl('stop', { offset: '100%', 'stop-color': '#d6b25e', 'stop-opacity': '0.0' }, grad);

  const lineD = eProj.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt[0].toFixed(1)} ${pt[1].toFixed(1)}`).join(' ');
  const areaD = `${lineD} L${eProj[eProj.length - 1][0].toFixed(1)} ${EH - ePadB} L${eProj[0][0].toFixed(1)} ${EH - ePadB} Z`;
  svgEl('path', { d: areaD, fill: `url(#${gradId})` }, elevSvg);
  svgEl('path', { d: lineD, fill: 'none', stroke: '#d6b25e', 'stroke-width': 1.8, 'stroke-linejoin': 'round' }, elevSvg);
  svgEl('line', { x1: ePadL, y1: EH - ePadB, x2: EW - ePadR, y2: EH - ePadB, stroke: 'rgba(255,255,255,0.1)', 'stroke-width': 1 }, elevSvg);

  const x0 = svgEl('text', { x: ePadL, y: EH - 3, fill: '#8c8a84', 'font-size': 11, 'font-family': 'var(--font-mono)' }, elevSvg);
  x0.textContent = '0 km';
  const xEnd = svgEl('text', { x: EW - ePadR, y: EH - 3, 'text-anchor': 'end', fill: '#8c8a84', 'font-size': 11, 'font-family': 'var(--font-mono)' }, elevSvg);
  xEnd.textContent = `${track.distance_km || totalKm.toFixed(1)} km`;

  const eGuide = svgEl('line', { x1: 0, y1: ePadT, x2: 0, y2: EH - ePadB, stroke: 'rgba(243,241,236,0.4)', 'stroke-width': 1, 'stroke-dasharray': '2 2', opacity: 0 }, elevSvg);
  const eDot = svgEl('circle', { cx: 0, cy: 0, r: 4, fill: '#fff', stroke: '#d6b25e', 'stroke-width': 2, opacity: 0 }, elevSvg);

  elevBox.appendChild(elevSvg);
  if (hasElevation) {
    infoWrap.appendChild(elevBox);
  }
  card.append(mapWrap, infoWrap);

  /* --- Synced MapLibre Map + Trail Playback State (Lazy-Mounted with WebGL Pool) --- */
  let map = null;
  let mounting = false;
  let inView = false;
  let currentMode = 'satellite';
  let cursorMarker = null;
  let cursorEl = null;
  let playRaf = 0;
  let playing = false;
  let destroyed = false;
  let resizeObs = null;
  let io = null;

  const playBtn = mapBar.querySelector('[data-tk-play]');
  const resetBtn = mapBar.querySelector('[data-tk-reset]');
  const modeBtns = Array.from(mapBar.querySelectorAll('[data-tk-mode]'));

  let peakIdx = 0;
  for (let i = 1; i < pts.length; i += 1) {
    if (pts[i][2] > pts[peakIdx][2]) peakIdx = i;
  }

  const coordsGeo = pts.map((p) => [p[1], p[0]]);
  const lngs = pts.map((p) => p[1]);
  const lats = pts.map((p) => p[0]);
  const bounds = [
    [Math.min(...lngs), Math.min(...lats)],
    [Math.max(...lngs), Math.max(...lats)],
  ];

  function routeBoundsOptions() {
    // Keep the peak label below the controls, including when buttons wrap.
    const top = mapBar.offsetTop + mapBar.offsetHeight + 40;
    return { padding: { top, bottom: 38, left: 48, right: 48 }, maxZoom: 15.5 };
  }

  function fitRoute(animate = true) {
    if (!map) return;
    map.fitBounds(bounds, {
      ...routeBoundsOptions(),
      duration: animate ? 650 : 0,
    });
  }

  function showPoint(idx) {
    const pt = pts[idx];
    const ep = eProj[idx];
    eGuide.setAttribute('x1', ep[0].toFixed(1));
    eGuide.setAttribute('x2', ep[0].toFixed(1));
    eGuide.setAttribute('opacity', '1');
    eDot.setAttribute('cx', ep[0].toFixed(1));
    eDot.setAttribute('cy', ep[1].toFixed(1));
    eDot.setAttribute('opacity', '1');
    // The device's reported distance may differ from the sum of GPS segments.
    const km = (pt[3] / totalKm) * (track.distance_km || totalKm);
    elevReadout.textContent = `${km.toFixed(2)} km · ${label('海拔', 'Elevation')} ${Math.round(pt[2])} m`;

    if (cursorMarker && cursorEl) {
      cursorMarker.setLngLat([pt[1], pt[0]]);
      cursorEl.classList.add('is-visible');
    }
  }

  function clearPoint() {
    if (playing) return;
    eGuide.setAttribute('opacity', '0');
    eDot.setAttribute('opacity', '0');
    elevReadout.textContent = label('悬停查看沿途位置', 'Hover to locate a point');
    if (cursorEl) cursorEl.classList.remove('is-visible');
  }

  function stopPlayback() {
    playing = false;
    if (playRaf) {
      window.cancelAnimationFrame(playRaf);
      playRaf = 0;
    }
    if (playBtn) playBtn.textContent = label('▶ 回放', '▶ Play');
  }

  function startPlayback() {
    if (playing) {
      stopPlayback();
      return;
    }
    playing = true;
    if (playBtn) playBtn.textContent = label('⏸ 暂停', '⏸ Pause');
    const durationMs = 7500;
    const t0 = performance.now();

    function step(now) {
      if (!playing || destroyed) return;
      const frac = Math.min(1, (now - t0) / durationMs);
      const idx = Math.min(pts.length - 1, Math.round(frac * (pts.length - 1)));
      showPoint(idx);
      if (frac < 1) {
        playRaf = window.requestAnimationFrame(step);
      } else {
        stopPlayback();
      }
    }
    playRaf = window.requestAnimationFrame(step);
  }

  function handleElevPointer(e) {
    stopPlayback();
    const rect = elevSvg.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const targetKm = frac * totalKm;
    let best = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < pts.length; i += 1) {
      const diff = Math.abs(pts[i][3] - targetKm);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = i;
      }
    }
    showPoint(best);
  }

  elevSvg.addEventListener('pointermove', handleElevPointer);
  elevSvg.addEventListener('pointerdown', handleElevPointer);
  elevSvg.addEventListener('pointerleave', clearPoint);
  if (playBtn) playBtn.addEventListener('click', () => { ensureMapMounted(); startPlayback(); });
  if (resetBtn) resetBtn.addEventListener('click', () => { ensureMapMounted(); fitRoute(true); });

  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.getAttribute('data-tk-mode');
      currentMode = next;
      modeBtns.forEach((b) => b.classList.toggle('is-active', b === btn));
      if (map) {
        setBasemapVisibility(map, next);
      } else {
        ensureMapMounted();
      }
    });
  });

  function unmountMap() {
    unregisterActiveMap(poolEntry);
    if (resizeObs) {
      resizeObs.disconnect();
      resizeObs = null;
    }
    if (map) {
      map.remove();
      map = null;
    }
    cursorMarker = null;
    cursorEl = null;
    mounting = false;
    mapHost.classList.remove('is-ready', 'is-loading');
    mapHost.innerHTML = '';
  }

  const poolEntry = {
    isVisible: () => inView,
    unmount: unmountMap,
  };

  function ensureMapMounted() {
    if (destroyed || map || mounting) return;
    mounting = true;
    mapHost.classList.add('is-loading');
    registerActiveMap(poolEntry);

    loadMapLibre()
      .then((maplibregl) => {
        if (destroyed || !mounting) return;
        map = new maplibregl.Map({
          container: mapHost,
          style: buildMapStyle(currentMode, { globe: false }),
          bounds,
          fitBoundsOptions: routeBoundsOptions(),
          attributionControl: false,
          dragRotate: false,
          pitchWithRotate: false,
        });

        map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');

        let lastW = mapHost.clientWidth;
        let lastH = mapHost.clientHeight;
        if (typeof ResizeObserver !== 'undefined') {
          resizeObs = new ResizeObserver(() => {
            if (!map || destroyed) return;
            const w = mapHost.clientWidth;
            const h = mapHost.clientHeight;
            if (w > 40 && h > 40 && (w !== lastW || h !== lastH)) {
              lastW = w;
              lastH = h;
              map.resize();
              fitRoute(false);
            }
          });
          resizeObs.observe(mapHost);
        }

        map.on('load', () => {
          if (destroyed || !map) return;
          mounting = false;
          mapHost.classList.remove('is-loading');
          mapHost.classList.add('is-ready');
          map.resize();
          fitRoute(false);

          map.addSource('hike-route', {
            type: 'geojson',
            data: {
              type: 'Feature',
              geometry: { type: 'LineString', coordinates: coordsGeo },
            },
          });

          /* Dark casing + warm-gold glow + crisp trail line */
          map.addLayer({
            id: 'hike-route-casing',
            type: 'line',
            source: 'hike-route',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': 'rgba(9, 9, 11, 0.72)', 'line-width': 6.5 },
          });
          map.addLayer({
            id: 'hike-route-glow',
            type: 'line',
            source: 'hike-route',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': 'rgba(236, 201, 75, 0.34)', 'line-width': 10, 'line-blur': 4 },
          });
          map.addLayer({
            id: 'hike-route-line',
            type: 'line',
            source: 'hike-route',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': '#f0c85a', 'line-width': 3 },
          });

          /* Start, End, Peak, and Live Cursor Markers */
          new maplibregl.Marker({ element: makePinEl('is-start', track.start || label('起点', 'Start')), anchor: 'center' })
            .setLngLat(coordsGeo[0])
            .addTo(map);
          if (!roundTrip) {
            new maplibregl.Marker({ element: makePinEl('is-end', track.end || label('终点', 'Finish')), anchor: 'center' })
              .setLngLat(coordsGeo[coordsGeo.length - 1])
              .addTo(map);
          }
          if (hasElevation) {
            new maplibregl.Marker({ element: makePinEl('is-peak', `${Math.round(pts[peakIdx][2])}m`), anchor: 'center' })
              .setLngLat(coordsGeo[peakIdx])
              .addTo(map);
          }

          cursorEl = document.createElement('div');
          cursorEl.className = 'tk-live-cursor';
          cursorMarker = new maplibregl.Marker({ element: cursorEl, anchor: 'center' })
            .setLngLat(coordsGeo[0])
            .addTo(map);
        });
      })
      .catch(() => {
        mounting = false;
        unregisterActiveMap(poolEntry);
        mapHost.classList.remove('is-loading');
      });
  }

  /* Mount MapLibre lazily when card approaches viewport to stay within browser WebGL limits */
  if (typeof IntersectionObserver !== 'undefined') {
    io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          inView = entry.isIntersecting;
          if (inView) ensureMapMounted();
        });
      },
      { rootMargin: '280px 0px' },
    );
    io.observe(mapWrap);
  } else {
    inView = true;
    ensureMapMounted();
  }

  activeCleanups.push(() => {
    destroyed = true;
    stopPlayback();
    if (io) {
      io.disconnect();
      io = null;
    }
    unmountMap();
  });

  return card;
}

export async function renderCityTracks(container, trackRefs) {
  const version = ++renderVersion;
  while (activeCleanups.length) {
    const fn = activeCleanups.pop();
    try { fn(); } catch (err) { /* ignore */ }
  }
  if (!container) return;
  container.innerHTML = '';
  if (!Array.isArray(trackRefs) || trackRefs.length === 0) {
    container.hidden = true;
    return;
  }

  container.hidden = false;
  for (const ref of trackRefs) {
    if (version !== renderVersion) return;
    if (!ref || !ref.data) continue;
    try {
      const data = await fetchTrack(ref.data);
      if (version !== renderVersion) return;
      const card = buildTrackCard(english ? { ...data, ...ref } : data);
      if (card) container.appendChild(card);
    } catch (err) {
      /* Ignore individual track load failure */
    }
  }
  if (version === renderVersion && !container.children.length) {
    container.textContent = label('轨迹加载失败，请刷新重试。', 'Could not load the routes. Please refresh the page.');
  }
}
