/* Interactive Darkroom GPS Trail & Linked Elevation Profile Renderer */

const trackCache = new Map();
const SVG_NS = 'http://www.w3.org/2000/svg';

function el(tag, attrs, parent) {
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

function buildTrackCard(track) {
  const pts = Array.isArray(track.points) ? track.points : [];
  if (pts.length < 2) return null;

  const card = document.createElement('article');
  card.className = 'track-card';

  /* --- Left: Aspect-corrected GPS Trail SVG --- */
  const mapWrap = document.createElement('div');
  mapWrap.className = 'tk-map-wrap';

  const W = 560;
  const H = 310;
  const padX = 52;
  const padY = 42;

  const lats = pts.map((p) => p[0]);
  const lngs = pts.map((p) => p[1]);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const midLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const cosLat = Math.cos(midLatRad);

  const spanX = Math.max((maxLng - minLng) * cosLat, 1e-5);
  const spanY = Math.max(maxLat - minLat, 1e-5);
  const scale = Math.min((W - padX * 2) / spanX, (H - padY * 2) / spanY);
  const drawnW = spanX * scale;
  const drawnH = spanY * scale;
  const offX = (W - drawnW) / 2;
  const offY = (H - drawnH) / 2;

  const proj = pts.map((p) => [
    offX + (p[1] - minLng) * cosLat * scale,
    offY + (maxLat - p[0]) * scale,
  ]);

  const mapSvg = el('svg', {
    class: 'tk-map-svg',
    viewBox: `0 0 ${W} ${H}`,
    role: 'img',
    'aria-label': `${track.name} GPS 轨迹路线图`,
  });

  /* Subtle cartographic grid */
  const gridGroup = el('g', { stroke: 'rgba(255,255,255,0.045)', 'stroke-width': 1 }, mapSvg);
  for (let gx = 70; gx < W; gx += 70) {
    el('line', { x1: gx, y1: 14, x2: gx, y2: H - 14 }, gridGroup);
  }
  for (let gy = 52; gy < H; gy += 52) {
    el('line', { x1: 14, y1: gy, x2: W - 14, y2: gy }, gridGroup);
  }

  /* Minimal North indicator */
  const compass = el('g', { transform: 'translate(26, 28)', opacity: '0.62' }, mapSvg);
  el('path', { d: 'M0 10 L0 -8 M-3.5 -3.5 L0 -8 L3.5 -3.5', stroke: '#a6a49e', 'stroke-width': 1.2, fill: 'none' }, compass);
  const nLbl = el('text', { x: 0, y: 22, 'text-anchor': 'middle', fill: '#a6a49e', 'font-size': 11, 'font-family': 'var(--font-mono)' }, compass);
  nLbl.textContent = 'N';

  /* Scale bar (1 km or 500 m) */
  const pxPerKm = (scale / 111.32);
  const barKm = pxPerKm * 1.0 > 44 && pxPerKm * 1.0 < 150 ? 1 : (pxPerKm * 0.5 > 36 ? 0.5 : 2);
  const barPx = Math.max(28, Math.min(140, pxPerKm * barKm));
  const sb = el('g', { transform: `translate(${W - 22 - barPx}, ${H - 22})`, opacity: '0.68' }, mapSvg);
  el('path', { d: `M0 -4 L0 0 L${barPx.toFixed(1)} 0 L${barPx.toFixed(1)} -4`, stroke: '#a6a49e', 'stroke-width': 1.1, fill: 'none' }, sb);
  const sbTxt = el('text', { x: (barPx / 2).toFixed(1), y: -7, 'text-anchor': 'middle', fill: '#a6a49e', 'font-size': 11, 'font-family': 'var(--font-mono)' }, sb);
  sbTxt.textContent = barKm >= 1 ? `${barKm} km` : `${Math.round(barKm * 1000)} m`;

  /* Glow + Crisp route path */
  const pathD = proj.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt[0].toFixed(1)} ${pt[1].toFixed(1)}`).join(' ');
  el('path', { d: pathD, fill: 'none', stroke: 'rgba(214, 178, 94, 0.24)', 'stroke-width': 7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, mapSvg);
  el('path', { d: pathD, fill: 'none', stroke: '#d6b25e', 'stroke-width': 2.2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, mapSvg);

  /* Highest peak marker */
  let peakIdx = 0;
  for (let i = 1; i < pts.length; i += 1) {
    if (pts[i][2] > pts[peakIdx][2]) peakIdx = i;
  }
  const peakPt = proj[peakIdx];
  const peakYOffset = peakPt[1] > 42 ? -13 : 19;
  el('polygon', {
    points: `${peakPt[0].toFixed(1)},${(peakPt[1] - 5.5).toFixed(1)} ${(peakPt[0] - 4.5).toFixed(1)},${(peakPt[1] + 3).toFixed(1)} ${(peakPt[0] + 4.5).toFixed(1)},${(peakPt[1] + 3).toFixed(1)}`,
    fill: '#f3f1ec',
    stroke: '#09090b',
    'stroke-width': 1,
  }, mapSvg);
  const pkTxt = el('text', {
    x: (peakPt[0] - 8).toFixed(1),
    y: (peakPt[1] + peakYOffset).toFixed(1),
    'text-anchor': 'end',
    fill: '#d6b25e',
    'font-size': 11.5,
    'font-family': 'var(--font-mono)',
    'paint-order': 'stroke',
    stroke: '#111116',
    'stroke-width': 4,
    'stroke-linejoin': 'round',
  }, mapSvg);
  pkTxt.textContent = `${Math.round(pts[peakIdx][2])}m`;

  /* Start & End markers */
  const startPt = proj[0];
  const endPt = proj[proj.length - 1];
  el('circle', { cx: startPt[0].toFixed(1), cy: startPt[1].toFixed(1), r: 5, fill: '#09090b', stroke: '#f3f1ec', 'stroke-width': 2 }, mapSvg);
  el('circle', { cx: endPt[0].toFixed(1), cy: endPt[1].toFixed(1), r: 5, fill: '#d6b25e', stroke: '#09090b', 'stroke-width': 1.8 }, mapSvg);

  if (track.start) {
    const sLbl = el('text', {
      x: Math.min(W - 14, startPt[0] + 9).toFixed(1),
      y: Math.max(20, startPt[1] - 8).toFixed(1),
      'text-anchor': startPt[0] > W - 90 ? 'end' : 'start',
      fill: '#f3f1ec',
      'font-size': 12,
      'paint-order': 'stroke',
      stroke: '#111116',
      'stroke-width': 4,
      'stroke-linejoin': 'round',
    }, mapSvg);
    sLbl.textContent = track.start;
  }
  if (track.end) {
    const eLbl = el('text', {
      x: Math.max(14, endPt[0] - 9).toFixed(1),
      y: Math.max(20, endPt[1] - 8).toFixed(1),
      'text-anchor': endPt[0] < 95 ? 'start' : 'end',
      fill: '#f3f1ec',
      'font-size': 12,
      'paint-order': 'stroke',
      stroke: '#111116',
      'stroke-width': 4,
      'stroke-linejoin': 'round',
    }, mapSvg);
    eLbl.textContent = track.end;
  }

  /* Live hover cursor on map */
  const mapCursorHalo = el('circle', { cx: 0, cy: 0, r: 10, fill: 'rgba(214, 178, 94, 0.25)', opacity: 0 }, mapSvg);
  const mapCursor = el('circle', { cx: 0, cy: 0, r: 4.5, fill: '#fff', stroke: '#d6b25e', 'stroke-width': 2, opacity: 0 }, mapSvg);

  mapWrap.appendChild(mapSvg);

  /* --- Right: Route Info + Stats + Linked Elevation Profile --- */
  const infoWrap = document.createElement('div');
  infoWrap.className = 'tk-info';

  const routeMeta = [
    track.start && track.end ? `${track.start} → ${track.end}` : '',
    track.date || '',
  ].filter(Boolean).join(' · ');

  const head = document.createElement('div');
  head.className = 'tk-head';
  head.innerHTML = `<span class="tk-kicker">徒步轨迹</span><h3 class="tk-title"></h3><p class="tk-route-meta"></p>`;
  head.querySelector('.tk-title').textContent = track.name || '徒步路线';
  head.querySelector('.tk-route-meta').textContent = routeMeta;
  infoWrap.appendChild(head);

  const statsGrid = document.createElement('div');
  statsGrid.className = 'tk-stats';
  const statPairs = [
    [track.distance_km ? `${track.distance_km} km` : '—', '里程'],
    [track.elevation_gain_m != null ? `+${track.elevation_gain_m} m` : '—', '累计爬升'],
    [track.max_elevation_m != null ? `${track.max_elevation_m} m` : '—', '最高海拔'],
    [track.moving_duration || track.total_duration || '—', track.moving_duration ? '移动耗时' : '总耗时'],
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

  /* Elevation chart */
  const elevBox = document.createElement('div');
  elevBox.className = 'tk-elev-box';
  const elevHeader = document.createElement('div');
  elevHeader.className = 'tk-elev-head';
  const elevTitle = document.createElement('span');
  elevTitle.textContent = '海拔剖面';
  const elevReadout = document.createElement('span');
  elevReadout.className = 'tk-elev-readout';
  elevReadout.textContent = '悬停查看沿途海拔';
  elevHeader.append(elevTitle, elevReadout);
  elevBox.appendChild(elevHeader);

  const EW = 360;
  const EH = 96;
  const ePadL = 4;
  const ePadR = 4;
  const ePadT = 10;
  const ePadB = 18;
  const totalKm = Math.max(pts[pts.length - 1][3], 0.01);
  const eles = pts.map((p) => p[2]);
  const minE = Math.min(0, Math.min(...eles));
  const maxE = Math.max(Math.max(...eles) * 1.08, 10);

  const eProj = pts.map((p) => [
    ePadL + (p[3] / totalKm) * (EW - ePadL - ePadR),
    EH - ePadB - ((p[2] - minE) / (maxE - minE)) * (EH - ePadT - ePadB),
  ]);

  const elevSvg = el('svg', {
    class: 'tk-elev-svg',
    viewBox: `0 0 ${EW} ${EH}`,
    role: 'img',
    'aria-label': `${track.name} 海拔剖面图`,
  });

  const defs = el('defs', null, elevSvg);
  const gradId = `tk-grad-${track.id}`;
  const grad = el('linearGradient', { id: gradId, x1: '0', y1: '0', x2: '0', y2: '1' }, defs);
  el('stop', { offset: '0%', 'stop-color': '#d6b25e', 'stop-opacity': '0.32' }, grad);
  el('stop', { offset: '100%', 'stop-color': '#d6b25e', 'stop-opacity': '0.0' }, grad);

  const lineD = eProj.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt[0].toFixed(1)} ${pt[1].toFixed(1)}`).join(' ');
  const areaD = `${lineD} L${eProj[eProj.length - 1][0].toFixed(1)} ${EH - ePadB} L${eProj[0][0].toFixed(1)} ${EH - ePadB} Z`;
  el('path', { d: areaD, fill: `url(#${gradId})` }, elevSvg);
  el('path', { d: lineD, fill: 'none', stroke: '#d6b25e', 'stroke-width': 1.7, 'stroke-linejoin': 'round' }, elevSvg);

  el('line', { x1: ePadL, y1: EH - ePadB, x2: EW - ePadR, y2: EH - ePadB, stroke: 'rgba(255,255,255,0.1)', 'stroke-width': 1 }, elevSvg);
  const x0 = el('text', { x: ePadL, y: EH - 3, fill: '#8c8a84', 'font-size': 11, 'font-family': 'var(--font-mono)' }, elevSvg);
  x0.textContent = '0 km';
  const xEnd = el('text', { x: EW - ePadR, y: EH - 3, 'text-anchor': 'end', fill: '#8c8a84', 'font-size': 11, 'font-family': 'var(--font-mono)' }, elevSvg);
  xEnd.textContent = `${track.distance_km || totalKm.toFixed(1)} km`;

  const eGuide = el('line', { x1: 0, y1: ePadT, x2: 0, y2: EH - ePadB, stroke: 'rgba(243,241,236,0.35)', 'stroke-width': 1, 'stroke-dasharray': '2 2', opacity: 0 }, elevSvg);
  const eDot = el('circle', { cx: 0, cy: 0, r: 3.8, fill: '#fff', stroke: '#d6b25e', 'stroke-width': 1.8, opacity: 0 }, elevSvg);

  function showPoint(idx) {
    const pt = pts[idx];
    const mp = proj[idx];
    const ep = eProj[idx];
    mapCursorHalo.setAttribute('cx', mp[0].toFixed(1));
    mapCursorHalo.setAttribute('cy', mp[1].toFixed(1));
    mapCursorHalo.setAttribute('opacity', '1');
    mapCursor.setAttribute('cx', mp[0].toFixed(1));
    mapCursor.setAttribute('cy', mp[1].toFixed(1));
    mapCursor.setAttribute('opacity', '1');

    eGuide.setAttribute('x1', ep[0].toFixed(1));
    eGuide.setAttribute('x2', ep[0].toFixed(1));
    eGuide.setAttribute('opacity', '1');
    eDot.setAttribute('cx', ep[0].toFixed(1));
    eDot.setAttribute('cy', ep[1].toFixed(1));
    eDot.setAttribute('opacity', '1');

    elevReadout.textContent = `${pt[3].toFixed(2)} km · 海拔 ${Math.round(pt[2])} m`;
  }

  function clearPoint() {
    mapCursorHalo.setAttribute('opacity', '0');
    mapCursor.setAttribute('opacity', '0');
    eGuide.setAttribute('opacity', '0');
    eDot.setAttribute('opacity', '0');
    elevReadout.textContent = '悬停查看沿途海拔';
  }

  function handleElevPointer(e) {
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

  elevBox.appendChild(elevSvg);
  infoWrap.appendChild(elevBox);

  card.append(mapWrap, infoWrap);
  return card;
}

export async function renderCityTracks(container, trackRefs) {
  if (!container) return;
  container.innerHTML = '';
  if (!Array.isArray(trackRefs) || trackRefs.length === 0) {
    container.hidden = true;
    return;
  }

  container.hidden = false;
  for (const ref of trackRefs) {
    if (!ref || !ref.data) continue;
    try {
      const data = await fetchTrack(ref.data);
      const card = buildTrackCard(data);
      if (card) container.appendChild(card);
    } catch (err) {
      /* Ignore individual track load failure cleanly */
    }
  }
  if (!container.children.length) {
    container.hidden = true;
  }
}
