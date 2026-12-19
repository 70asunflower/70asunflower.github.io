/* 100% Self-Hosted 60fps Midnight-Blue Dot-Matrix 3D Orthographic Globe (Canvas 2D + d3-geo) */

const WORLD_LAND_URL = '/assets/data/world-land-50m.json';
let worldLandPromise = null;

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
      return { type: 'MultiPolygon', coordinates: g.arcs.map((p) => p.map(ringCoords)) };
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

  const res = convertGeom(topo.objects.land);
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

function loadScriptOnce(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === '1') { resolve(); return; }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error(src)), { once: true });
      return;
    }
    const s = document.createElement('script');
    s.src = src;
    s.async = false;
    s.onload = () => { s.dataset.loaded = '1'; resolve(); };
    s.onerror = () => reject(new Error(src));
    document.head.appendChild(s);
  });
}

async function ensureD3Geo() {
  if (window.d3 && window.d3.geoOrthographic) return window.d3;
  await loadScriptOnce('/assets/js/lib/d3-array.min.js');
  await loadScriptOnce('/assets/js/lib/d3-geo.min.js');
  if (!window.d3 || !window.d3.geoOrthographic) {
    throw new Error('d3-geo failed to load');
  }
  return window.d3;
}

function makeDotPattern(ctx) {
  const tile = document.createElement('canvas');
  tile.width = 11;
  tile.height = 11;
  const tctx = tile.getContext('2d');
  tctx.fillStyle = 'rgba(176, 210, 248, 0.38)';
  tctx.beginPath();
  tctx.arc(5.5, 5.5, 1.2, 0, Math.PI * 2);
  tctx.fill();
  return ctx.createPattern(tile, 'repeat');
}

function shortestLonDelta(from, to) {
  let d = ((to - from) % 360 + 360) % 360;
  if (d > 180) d -= 360;
  return d;
}

export function createGlobeView({ container, fallbackEl, albums }) {
  const geoAlbums = albums.filter((a) => Array.isArray(a.coords) && a.coords.length === 2);
  const albumMap = Object.create(null);
  albums.forEach((a) => {
    albumMap[a.id] = a;
  });

  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const startLon = geoAlbums[0] ? geoAlbums[0].coords[1] : 114.06;
  const startLat = geoAlbums[0] ? geoAlbums[0].coords[0] : 22.54;

  let d3 = null;
  let land = null;
  let graticule = null;
  let arcsGeo = null;
  let canvas = null;
  let ctx = null;
  let dotPattern = null;

  let ready = false;
  let mounting = false;
  let failed = false;
  let visible = false;
  let rafId = 0;
  let resumeTimer = 0;
  let lastTs = 0;

  let width = 600;
  let height = 600;
  let dpr = 1;

  /* Smooth camera state: center [lon, lat] & zoom factor (1.0 = full sphere) */
  let lon = startLon;
  let lat = Math.max(-40, Math.min(45, startLat));
  let zoom = 1.0;
  let targetLon = null;
  let targetLat = null;
  let targetZoom = 1.0;
  let focusedId = null;

  function clearResumeTimer() {
    if (resumeTimer) {
      window.clearTimeout(resumeTimer);
      resumeTimer = 0;
    }
  }

  function sizeCanvas() {
    if (!container || !canvas) return;
    const rect = container.getBoundingClientRect();
    const w = Math.max(260, Math.round(rect.width || 620));
    const h = Math.max(260, Math.round(rect.height || 620));
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w === width && h === height && canvas.width === Math.round(w * dpr)) return;
    width = w;
    height = h;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
  }

  function draw(now) {
    if (!ready || !ctx) return;

    const dt = lastTs ? Math.min(now - lastTs, 60) : 16;
    lastTs = now;

    /* Smooth easing toward target city or gentle auto-rotation */
    if (targetLon !== null && targetLat !== null) {
      const k = 1 - Math.exp(-dt * 0.0065);
      lon += shortestLonDelta(lon, targetLon) * k;
      lat += (targetLat - lat) * k;
      zoom += (targetZoom - zoom) * k;
    } else {
      const k = 1 - Math.exp(-dt * 0.005);
      zoom += (1.0 - zoom) * k;
      if (!prefersReducedMotion) {
        lon = ((lon + dt * 0.0075 + 180) % 360) - 180;
      }
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const isMobile = width <= 860;
    const cx = isMobile ? width * 0.5 : width * 0.34;
    const cy = isMobile ? height * 0.31 : height * 0.52;
    const baseR = isMobile
      ? Math.min(width * 0.41, height * 0.23)
      : Math.min(width * 0.32, height * 0.40);
    const R = baseR * zoom;

    const proj = d3
      .geoOrthographic()
      .scale(R)
      .translate([cx, cy])
      .rotate([-lon, -lat, 0])
      .clipAngle(90);

    const path = d3.geoPath(proj, ctx);

    /* 1. Soft atmospheric blue outer halo (visible at planetary zoom) */
    const haloAlpha = Math.max(0, Math.min(1, 1.35 - zoom * 0.45));
    if (haloAlpha > 0.02) {
      const halo = ctx.createRadialGradient(cx, cy, R * 0.92, cx, cy, R * 1.15);
      halo.addColorStop(0, `rgba(72, 134, 218, ${(0.28 * haloAlpha).toFixed(3)})`);
      halo.addColorStop(0.55, `rgba(40, 84, 152, ${(0.11 * haloAlpha).toFixed(3)})`);
      halo.addColorStop(1, 'rgba(9, 9, 11, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.15, 0, Math.PI * 2);
      ctx.fill();
    }

    /* 2. Midnight-sapphire 3D ocean sphere */
    ctx.save();
    ctx.beginPath();
    path({ type: 'Sphere' });
    const ocean = ctx.createRadialGradient(
      cx - R * 0.28,
      cy - R * 0.28,
      R * 0.08,
      cx,
      cy,
      R * 1.06,
    );
    ocean.addColorStop(0, '#162846');
    ocean.addColorStop(0.52, '#0c172b');
    ocean.addColorStop(1, '#060c18');
    ctx.fillStyle = ocean;
    ctx.fill();
    ctx.clip();

    /* 3. Faint spherical graticule */
    ctx.beginPath();
    path(graticule);
    ctx.strokeStyle = 'rgba(148, 184, 232, 0.085)';
    ctx.lineWidth = 0.7;
    ctx.stroke();

    /* 4. Natural Earth 50m landmasses: slate fill + dot matrix + crisp silver-blue coast */
    ctx.beginPath();
    path(land);
    ctx.fillStyle = '#1b2a42';
    ctx.fill();

    if (dotPattern) {
      ctx.fillStyle = dotPattern;
      ctx.fill();
    }

    ctx.strokeStyle = 'rgba(166, 204, 246, 0.56)';
    ctx.lineWidth = Math.min(1.4, 0.85 + (zoom - 1) * 0.25);
    ctx.lineJoin = 'round';
    ctx.stroke();

    /* 5. Great-circle arcs between photographed cities */
    if (arcsGeo) {
      ctx.beginPath();
      path(arcsGeo);
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = 'rgba(236, 201, 75, 0.42)';
      ctx.lineWidth = 1.25;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.restore();

    /* 6. Crisp atmospheric rim highlight on the sphere edge */
    if (haloAlpha > 0.02) {
      ctx.beginPath();
      path({ type: 'Sphere' });
      ctx.strokeStyle = `rgba(134, 184, 246, ${(0.34 * haloAlpha).toFixed(3)})`;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    /* 7. Photographed city beacons (front hemisphere only, smooth limb fade) */
    const centerRad = [lon, lat];
    const pulse = (Math.sin(now * 0.0032) + 1) * 0.5;

    const orderedAlbums = focusedId
      ? geoAlbums.slice().sort((a, b) => (a.id === focusedId ? 1 : b.id === focusedId ? -1 : 0))
      : geoAlbums;

    orderedAlbums.forEach((album) => {
      const pt = [album.coords[1], album.coords[0]];
      const dist = d3.geoDistance(centerRad, pt);
      if (dist >= Math.PI * 0.5) return;

      const xy = proj(pt);
      if (!xy) return;
      const [px, py] = xy;
      const fade = dist > 1.32 ? Math.max(0, 1 - (dist - 1.32) / 0.25) : 1;
      const isHighlight = focusedId ? album.id === focusedId : true;

      ctx.save();
      ctx.globalAlpha = fade * (isHighlight ? 1 : 0.72);

      /* Breathing warm-gold outer ring */
      const ringR = 5 + pulse * 8.5;
      ctx.beginPath();
      ctx.arc(px, py, ringR, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(236, 201, 75, ${((1 - pulse) * 0.65).toFixed(3)})`;
      ctx.lineWidth = 1.3;
      ctx.stroke();

      /* Core golden dot */
      ctx.beginPath();
      ctx.arc(px, py, isHighlight ? 4.8 : 3.8, 0, Math.PI * 2);
      ctx.fillStyle = isHighlight ? '#fae29c' : '#d6b25e';
      ctx.fill();
      ctx.strokeStyle = '#09090b';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      /* Minimal dark pill city label */
      const label = album.name;
      ctx.font = '500 12px "Source Sans Pro", "PingFang SC", "Microsoft Yahei", sans-serif';
      const tw = ctx.measureText(label).width;
      const pw = tw + 16;
      const ph = 22;
      let lx = px + 11;
      let ly = py - ph / 2;
      if (album.label_side === 'left') {
        lx = px - 11 - pw;
      } else if (album.label_side === 'top') {
        lx = px - pw / 2;
        ly = py - 11 - ph;
      } else if (album.label_side === 'bottom') {
        lx = px - pw / 2;
        ly = py + 11;
      }
      const rad = ph / 2;

      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(lx, ly, pw, ph, rad);
      } else {
        ctx.moveTo(lx + rad, ly);
        ctx.arcTo(lx + pw, ly, lx + pw, ly + ph, rad);
        ctx.arcTo(lx + pw, ly + ph, lx, ly + ph, rad);
        ctx.arcTo(lx, ly + ph, lx, ly, rad);
        ctx.arcTo(lx, ly, lx + pw, ly, rad);
        ctx.closePath();
      }
      ctx.fillStyle = 'rgba(9, 13, 22, 0.84)';
      ctx.fill();
      ctx.strokeStyle = isHighlight ? 'rgba(236, 201, 75, 0.58)' : 'rgba(255, 255, 255, 0.2)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = isHighlight ? '#f5dca0' : '#f3f1ec';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, lx + 8, ly + ph / 2 + 0.5);

      ctx.restore();
    });

    /* No rectangular box or radial cage — zoomed globe flows freely across the full viewport behind the city list */

    if (visible) {
      rafId = window.requestAnimationFrame(draw);
    } else {
      rafId = 0;
    }
  }

  function startLoop() {
    if (rafId || !ready || !visible) return;
    lastTs = 0;
    rafId = window.requestAnimationFrame(draw);
  }

  function stopLoop() {
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  async function mount() {
    if (ready || mounting || failed || !container) return;
    mounting = true;
    try {
      const [d3Mod, landGeo] = await Promise.all([ensureD3Geo(), loadWorldLand()]);
      d3 = d3Mod;
      land = landGeo;
      graticule = d3.geoGraticule().step([20, 20])();

      if (geoAlbums.length >= 2) {
        const feats = [];
        for (let i = 0; i < geoAlbums.length - 1; i += 1) {
          const a = geoAlbums[i].coords;
          const b = geoAlbums[i + 1].coords;
          feats.push({
            type: 'Feature',
            geometry: { type: 'LineString', coordinates: [[a[1], a[0]], [b[1], b[0]]] },
          });
        }
        arcsGeo = { type: 'FeatureCollection', features: feats };
      }

      container.innerHTML = '';
      canvas = document.createElement('canvas');
      canvas.className = 'g-globe-canvas-2d';
      canvas.setAttribute('aria-label', document.documentElement.lang === 'en' ? 'Interactive globe' : '午夜蓝矢量 3D 地球');
      container.appendChild(canvas);
      ctx = canvas.getContext('2d');
      dotPattern = makeDotPattern(ctx);
      sizeCanvas();

      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(() => sizeCanvas());
        ro.observe(container);
      }

      ready = true;
      container.classList.remove('is-loading');
      container.dataset.globeReady = '1';
      if (visible) startLoop();
    } catch (err) {
      failed = true;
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
      focusedId = null;
      targetLon = null;
      targetLat = null;
      targetZoom = 1.0;
      if (!ready) {
        mount();
      } else {
        sizeCanvas();
        startLoop();
      }
    },
    hide() {
      visible = false;
      clearResumeTimer();
      stopLoop();
    },
    focusCity(cityId) {
      const album = albumMap[cityId];
      clearResumeTimer();
      focusedId = cityId;
      if (!album || !Array.isArray(album.coords)) return;
      targetLon = album.coords[1];
      targetLat = Math.max(-55, Math.min(55, album.coords[0]));
      targetZoom = window.innerWidth <= 860 ? 2.1 : 2.65;
    },
    scheduleResume(delayMs = 1800) {
      clearResumeTimer();
      resumeTimer = window.setTimeout(() => {
        resumeTimer = 0;
        if (!visible) return;
        focusedId = null;
        targetLon = null;
        targetLat = null;
        targetZoom = 1.0;
      }, delayMs);
    },
    resize() {
      sizeCanvas();
    },
  };
}
