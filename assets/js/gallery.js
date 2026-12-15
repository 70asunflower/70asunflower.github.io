import createGlobe from './lib/cobe.js';
import { renderCityTracks } from './lib/track-card.js';

const dataEl = document.getElementById('gallery-data');
if (dataEl) {
  let payload = { albums: [], photos: [] };
  try {
    payload = JSON.parse(dataEl.textContent || '{}');
  } catch (err) {
    payload = { albums: [], photos: [] };
  }

  const albums = Array.isArray(payload.albums) ? payload.albums : [];
  const photos = Array.isArray(payload.photos) ? payload.photos : [];
  const albumMap = Object.create(null);
  albums.forEach((a) => {
    albumMap[a.id] = a;
  });

  const activeAlbums = albums.filter((a) => photos.some((p) => p.album === a.id));

  /* DOM refs */
  const nav = document.getElementById('g-nav');
  const viewLanding = document.getElementById('view-landing');
  const viewIndex = document.getElementById('view-index');
  const viewAlbum = document.getElementById('view-album');
  const navBtns = Array.from(document.querySelectorAll('[data-nav]'));

  const globeCanvas = document.getElementById('globe-canvas');
  const globeFallback = document.getElementById('globe-fallback');
  const globeCoordsEl = document.getElementById('globe-coords');
  const cityRows = Array.from(document.querySelectorAll('.g-city-row'));

  const cityPills = Array.from(document.querySelectorAll('[data-city-pill]'));
  const albumTitleEl = document.getElementById('album-title');
  const albumEnEl = document.getElementById('album-en');
  const albumSubEl = document.getElementById('album-sub');
  const albumStatsEl = document.getElementById('album-stats');
  const tracksEl = document.getElementById('g-tracks');
  const grid = document.getElementById('g-grid');
  const emptyEl = document.getElementById('g-empty');
  const items = Array.from(document.querySelectorAll('.g-item'));

  const lb = document.getElementById('g-lightbox');
  const lbBody = document.getElementById('lb-body');
  const lbStage = document.getElementById('lb-stage');
  const lbCounter = document.getElementById('lb-counter');
  const lbTitle = document.getElementById('lb-title');
  const lbPlace = document.getElementById('lb-place');
  const lbCaption = document.getElementById('lb-caption');
  const lbExif = document.getElementById('lb-exif');
  const lbPrev = document.getElementById('lb-prev');
  const lbNext = document.getElementById('lb-next');
  const lbClose = document.getElementById('lb-close');
  const lbInfoBtn = document.getElementById('lb-info-btn');
  const lbLiveBtn = document.getElementById('lb-live-btn');
  const lbMuteBtn = document.getElementById('lb-mute-btn');

  let currentView = 'landing';
  let currentCity = 'all';
  let visiblePhotos = photos.slice();
  let currentIndex = -1;
  let lastTrigger = null;
  let activeLbVideo = null;
  let activeLbMediaBox = null;
  let lbMuted = true;

  /* Format [lat, lng] into clean telemetry string */
  function formatCoords(coords) {
    if (!Array.isArray(coords) || coords.length !== 2) return '';
    const lat = Number(coords[0]);
    const lng = Number(coords[1]);
    const ns = lat >= 0 ? 'N' : 'S';
    const ew = lng >= 0 ? 'E' : 'W';
    return `${Math.abs(lat).toFixed(2)}° ${ns} · ${Math.abs(lng).toFixed(2)}° ${ew}`;
  }

  function locationToAngles(lat, lng) {
    return [
      Math.PI * 1.5 - (lng * Math.PI) / 180,
      (lat * Math.PI) / 180,
    ];
  }

  function shortestAngleDelta(from, to) {
    const twoPi = Math.PI * 2;
    let d = ((to - from) % twoPi + twoPi) % twoPi;
    if (d > Math.PI) d -= twoPi;
    return d;
  }

  /* ===== 3D Globe Controller (COBE v2, self-hosted) ===== */
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const globeState = {
    instance: null,
    rafId: 0,
    running: false,
    failed: false,
    phi: 2.72,
    theta: 0.36,
    targetPhi: null,
    targetTheta: null,
    focusedCityId: activeAlbums[0] ? activeAlbums[0].id : null,
    dragging: false,
    dragStartX: 0,
    dragStartY: 0,
    dragBasePhi: 0,
    dragBaseTheta: 0,
    width: 0,
  };

  function setGlobeReadout(album) {
    if (!globeCoordsEl) return;
    if (album && Array.isArray(album.coords)) {
      globeCoordsEl.textContent = `${formatCoords(album.coords)} — ${album.name}`;
    } else if (album) {
      globeCoordsEl.textContent = album.name;
    } else {
      globeCoordsEl.textContent = '';
    }
  }

  function buildMarkers() {
    return activeAlbums
      .filter((a) => Array.isArray(a.coords) && a.coords.length === 2)
      .map((a) => {
        const focused = a.id === globeState.focusedCityId;
        return {
          location: a.coords,
          size: focused ? 0.085 : 0.05,
          color: focused ? [0.95, 0.80, 0.42] : [0.76, 0.66, 0.42],
        };
      });
  }

  function buildArcs() {
    const pts = activeAlbums.filter((a) => Array.isArray(a.coords) && a.coords.length === 2);
    const arcs = [];
    for (let i = 0; i < pts.length - 1; i += 1) {
      arcs.push({ from: pts[i].coords, to: pts[i + 1].coords });
    }
    return arcs;
  }

  function focusCityOnGlobe(cityId) {
    const album = albumMap[cityId];
    globeState.focusedCityId = cityId;
    cityRows.forEach((row) => {
      row.classList.toggle('is-focused', row.getAttribute('data-city') === cityId);
    });
    setGlobeReadout(album);
    if (album && Array.isArray(album.coords)) {
      const [phi, theta] = locationToAngles(album.coords[0], album.coords[1]);
      globeState.targetPhi = phi;
      globeState.targetTheta = Math.max(-0.85, Math.min(0.85, theta));
    }
  }

  function mountGlobe() {
    if (!globeCanvas || globeState.failed) return;
    const rect = globeCanvas.getBoundingClientRect();
    const size = Math.max(220, Math.round(rect.width || 440));
    if (globeState.instance && Math.abs(size - globeState.width) < 12) return;

    if (globeState.instance) {
      globeState.instance.destroy();
      globeState.instance = null;
    }

    const isMobile = window.innerWidth <= 768;
    const dpr = Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2);
    globeState.width = size;

    const first = activeAlbums.find((a) => Array.isArray(a.coords));
    if (first && globeState.targetPhi === null) {
      const [phi, theta] = locationToAngles(first.coords[0], first.coords[1]);
      globeState.phi = phi - 0.35;
      globeState.theta = Math.max(-0.85, Math.min(0.85, theta));
      globeState.targetPhi = phi;
      globeState.targetTheta = globeState.theta;
      setGlobeReadout(first);
    }

    try {
      globeState.instance = createGlobe(globeCanvas, {
        devicePixelRatio: dpr,
        width: size,
        height: size,
        phi: globeState.phi,
        theta: globeState.theta,
        dark: 1,
        diffuse: 1.4,
        mapSamples: isMobile ? 8000 : 16000,
        mapBrightness: 5.5,
        mapBaseBrightness: 0.04,
        baseColor: [0.24, 0.24, 0.27],
        markerColor: [0.88, 0.72, 0.36],
        glowColor: [0.16, 0.15, 0.13],
        arcColor: [0.84, 0.70, 0.37],
        arcWidth: 0.45,
        arcHeight: 0.22,
        scale: 1.02,
        markers: buildMarkers(),
        arcs: buildArcs(),
      });
    } catch (err) {
      globeState.failed = true;
      globeCanvas.hidden = true;
      if (globeFallback) globeFallback.hidden = false;
    }
  }

  function tickGlobe() {
    if (!globeState.running) return;
    if (globeState.instance) {
      if (!globeState.dragging) {
        if (globeState.targetPhi !== null) {
          const dPhi = shortestAngleDelta(globeState.phi, globeState.targetPhi);
          const dTheta = globeState.targetTheta - globeState.theta;
          globeState.phi += dPhi * 0.085;
          globeState.theta += dTheta * 0.085;
        } else if (!prefersReducedMotion) {
          globeState.phi += 0.0028;
        }
      }
      globeState.instance.update({
        phi: globeState.phi,
        theta: globeState.theta,
        markers: buildMarkers(),
      });
    }
    globeState.rafId = window.requestAnimationFrame(tickGlobe);
  }

  function startGlobe() {
    mountGlobe();
    if (globeState.running || globeState.failed) return;
    globeState.running = true;
    globeState.rafId = window.requestAnimationFrame(tickGlobe);
  }

  function stopGlobe() {
    globeState.running = false;
    if (globeState.rafId) {
      window.cancelAnimationFrame(globeState.rafId);
      globeState.rafId = 0;
    }
  }

  /* Globe pointer drag interaction */
  if (globeCanvas) {
    globeCanvas.addEventListener('pointerdown', (e) => {
      globeState.dragging = true;
      globeState.targetPhi = null;
      globeState.dragStartX = e.clientX;
      globeState.dragStartY = e.clientY;
      globeState.dragBasePhi = globeState.phi;
      globeState.dragBaseTheta = globeState.theta;
      globeCanvas.setPointerCapture(e.pointerId);
    });

    globeCanvas.addEventListener('pointermove', (e) => {
      if (!globeState.dragging) return;
      const dx = e.clientX - globeState.dragStartX;
      const dy = e.clientY - globeState.dragStartY;
      globeState.phi = globeState.dragBasePhi + dx * 0.008;
      globeState.theta = Math.max(-1.0, Math.min(1.0, globeState.dragBaseTheta + dy * 0.006));
    });

    const endDrag = () => {
      globeState.dragging = false;
    };
    globeCanvas.addEventListener('pointerup', endDrag);
    globeCanvas.addEventListener('pointercancel', endDrag);
  }

  window.addEventListener('resize', () => {
    if (currentView === 'index') mountGlobe();
  });

  /* Sticky nav blur on scroll */
  function updateNav() {
    if (!nav) return;
    nav.classList.toggle('is-scrolled', window.scrollY > 24);
  }
  window.addEventListener('scroll', updateNav, { passive: true });
  updateNav();

  /* ===== 4-Layer View Router ===== */
  function setActiveNav(key) {
    navBtns.forEach((btn) => {
      btn.classList.toggle('is-current', btn.getAttribute('data-nav') === key);
    });
  }

  function switchView(view, cityId, pushHash) {
    currentView = view;
    document.body.setAttribute('data-view', view);

    if (viewLanding) viewLanding.hidden = view !== 'landing';
    if (viewIndex) viewIndex.hidden = view !== 'index';
    if (viewAlbum) viewAlbum.hidden = view !== 'album';

    if (view === 'index') {
      setActiveNav('index');
      window.scrollTo({ top: 0, behavior: 'instant' });
      window.requestAnimationFrame(() => startGlobe());
      if (pushHash) updateHash('#index');
    } else {
      stopGlobe();
    }

    if (view === 'landing') {
      setActiveNav('');
      window.scrollTo({ top: 0, behavior: 'instant' });
      if (pushHash) updateHash('');
    }

    if (view === 'album') {
      renderAlbum(cityId || 'all');
      setActiveNav(currentCity === 'all' ? 'all' : 'index');
      window.scrollTo({ top: 0, behavior: 'instant' });
      if (pushHash) {
        updateHash(currentCity === 'all' ? '#all' : `#city/${encodeURIComponent(currentCity)}`);
      }
    }
  }

  function updateHash(nextHash) {
    const clean = nextHash || '';
    if (window.location.hash === clean) return;
    const url = clean || (window.location.pathname + window.location.search);
    history.pushState(null, '', url);
  }

  function renderAlbum(cityId) {
    currentCity = cityId && cityId !== 'all' && albumMap[cityId] ? cityId : 'all';

    cityPills.forEach((pill) => {
      const active = pill.getAttribute('data-city-pill') === currentCity;
      pill.classList.toggle('is-active', active);
      pill.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    visiblePhotos = photos.filter((p) => currentCity === 'all' || p.album === currentCity);

    items.forEach((item) => {
      const a = item.getAttribute('data-album');
      item.hidden = currentCity !== 'all' && a !== currentCity;
    });

    if (grid) {
      grid.classList.toggle('is-single', visiblePhotos.length === 1);
      grid.classList.toggle('is-double', visiblePhotos.length === 2);
    }

    if (emptyEl) {
      emptyEl.hidden = visiblePhotos.length > 0;
    }

    if (currentCity === 'all') {
      if (albumTitleEl) albumTitleEl.textContent = '全部作品';
      if (albumEnEl) albumEnEl.textContent = 'All Photographs';
      if (albumSubEl) albumSubEl.textContent = '按时间与脚步收录的所有画面';
      if (albumStatsEl) {
        albumStatsEl.textContent = `${activeAlbums.length} 座城市 · ${visiblePhotos.length} 帧`;
      }
      renderCityTracks(tracksEl, []);
    } else {
      const info = albumMap[currentCity];
      if (albumTitleEl) albumTitleEl.textContent = info.name || currentCity;
      if (albumEnEl) albumEnEl.textContent = info.en || '';
      if (albumSubEl) albumSubEl.textContent = info.subtitle || '';
      if (albumStatsEl) {
        const parts = [];
        if (Array.isArray(info.coords)) parts.push(formatCoords(info.coords));
        if (info.year) parts.push(info.year);
        parts.push(`${visiblePhotos.length} 帧`);
        albumStatsEl.textContent = parts.join(' · ');
      }
      renderCityTracks(tracksEl, info.tracks || []);
    }
  }

  /* Bind navigation buttons & city index */
  document.addEventListener('click', (e) => {
    const goBtn = e.target.closest('[data-go]');
    if (goBtn) {
      const target = goBtn.getAttribute('data-go');
      if (target === 'landing') switchView('landing', null, true);
      else if (target === 'index') switchView('index', null, true);
      else if (target === 'all') switchView('album', 'all', true);
      return;
    }

    const pill = e.target.closest('[data-city-pill]');
    if (pill) {
      switchView('album', pill.getAttribute('data-city-pill'), true);
      return;
    }

    const openBtn = e.target.closest('[data-open-photo]');
    if (openBtn) {
      openLightbox(openBtn.getAttribute('data-open-photo'), openBtn);
    }
  });

  cityRows.forEach((row) => {
    const cityId = row.getAttribute('data-city');
    row.addEventListener('mouseenter', () => focusCityOnGlobe(cityId));
    row.addEventListener('focus', () => focusCityOnGlobe(cityId));
    row.addEventListener('click', () => switchView('album', cityId, true));
  });

  /* ===== Grid Card Live Photo Hover Preview (Desktop Mouse Only) ===== */
  document.querySelectorAll('.g-card[data-live]').forEach((card) => {
    const liveUrl = card.getAttribute('data-live');
    const frame = card.querySelector('.g-frame');
    if (!liveUrl || !frame) return;
    let vid = null;
    let hovering = false;

    card.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse' || prefersReducedMotion) return;
      hovering = true;
      if (!vid) {
        vid = document.createElement('video');
        vid.className = 'g-live-video';
        vid.muted = true;
        vid.loop = true;
        vid.playsInline = true;
        vid.preload = 'none';
        vid.src = liveUrl;
        vid.addEventListener('playing', () => {
          if (hovering) card.classList.add('is-live-playing');
        });
        frame.appendChild(vid);
      }
      const p = vid.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    });

    card.addEventListener('pointerleave', () => {
      hovering = false;
      card.classList.remove('is-live-playing');
      if (vid) {
        vid.pause();
        try { vid.currentTime = 0; } catch (err) { /* ignore */ }
      }
    });
  });

  /* ===== Fullscreen Lightbox ===== */
  function syncMuteIcon() {
    if (!lbMuteBtn) return;
    const mIcon = lbMuteBtn.querySelector('.icon-muted');
    const uIcon = lbMuteBtn.querySelector('.icon-unmuted');
    if (mIcon) mIcon.hidden = !lbMuted;
    if (uIcon) uIcon.hidden = lbMuted;
    lbMuteBtn.setAttribute('aria-label', lbMuted ? '开启声音' : '静音');
  }

  function stopLightboxLive() {
    if (activeLbVideo) {
      activeLbVideo.pause();
      try { activeLbVideo.currentTime = 0; } catch (err) { /* ignore */ }
    }
    if (activeLbMediaBox) activeLbMediaBox.classList.remove('is-live-playing');
    if (lbLiveBtn) lbLiveBtn.classList.remove('is-playing');
  }

  function playLightboxLive() {
    if (!activeLbVideo) return;
    activeLbVideo.muted = lbMuted;
    try { activeLbVideo.currentTime = 0; } catch (err) { /* ignore */ }
    const p = activeLbVideo.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  }

  function buildExif(exif) {
    lbExif.innerHTML = '';
    if (!exif || typeof exif !== 'object') return;
    ['camera', 'lens', 'focal', 'aperture', 'shutter', 'iso'].forEach((key) => {
      const val = exif[key];
      if (!val) return;
      const chip = document.createElement('span');
      chip.className = 'lb-exif-chip';
      chip.textContent = String(val);
      lbExif.appendChild(chip);
    });
  }

  function preloadNeighbor(idx) {
    if (visiblePhotos.length < 2) return;
    const target = visiblePhotos[(idx + visiblePhotos.length) % visiblePhotos.length];
    if (target && target.src) {
      const pre = new Image();
      pre.src = target.src;
    }
  }

  function renderSlide(idx) {
    if (!visiblePhotos.length) return;
    stopLightboxLive();
    activeLbVideo = null;
    activeLbMediaBox = null;

    currentIndex = (idx + visiblePhotos.length) % visiblePhotos.length;
    const photo = visiblePhotos[currentIndex];

    lbCounter.textContent = `${currentIndex + 1} / ${visiblePhotos.length}`;
    lbPrev.hidden = visiblePhotos.length < 2;
    lbNext.hidden = visiblePhotos.length < 2;

    lbTitle.textContent = photo.title || photo.id || '';
    const placeParts = [];
    if (photo.location) placeParts.push(photo.location);
    if (photo.date) placeParts.push(photo.date);
    lbPlace.textContent = placeParts.join(' · ');
    lbCaption.textContent = photo.caption || '';
    buildExif(photo.exif);

    lbStage.innerHTML = '';
    const box = document.createElement('div');
    box.className = 'lb-media-box';

    const img = document.createElement('img');
    img.alt = photo.title || photo.caption || '摄影作品';
    img.decoding = 'async';
    img.addEventListener('load', () => img.classList.add('is-loaded'));
    img.src = photo.src || photo.thumb;
    if (img.complete) img.classList.add('is-loaded');
    box.appendChild(img);

    const hasLive = Boolean(photo.live);
    if (lbLiveBtn) lbLiveBtn.hidden = !hasLive;
    if (lbMuteBtn) lbMuteBtn.hidden = !hasLive;

    if (hasLive) {
      syncMuteIcon();
      const vid = document.createElement('video');
      vid.className = 'lb-live-video';
      vid.playsInline = true;
      vid.muted = lbMuted;
      vid.preload = 'auto';
      vid.src = photo.live;
      vid.addEventListener('playing', () => {
        box.classList.add('is-live-playing');
        if (lbLiveBtn) lbLiveBtn.classList.add('is-playing');
      });
      vid.addEventListener('ended', () => {
        box.classList.remove('is-live-playing');
        if (lbLiveBtn) lbLiveBtn.classList.remove('is-playing');
      });
      box.appendChild(vid);
      activeLbVideo = vid;
      activeLbMediaBox = box;

      /* Touch press-and-hold plays Live Photo like iOS Photos */
      let holdTimer = 0;
      box.addEventListener('touchstart', () => {
        holdTimer = window.setTimeout(() => playLightboxLive(), 220);
      }, { passive: true });
      box.addEventListener('touchend', () => {
        if (holdTimer) { window.clearTimeout(holdTimer); holdTimer = 0; }
      }, { passive: true });
      box.addEventListener('touchcancel', () => {
        if (holdTimer) { window.clearTimeout(holdTimer); holdTimer = 0; }
      }, { passive: true });

      if (!prefersReducedMotion) {
        playLightboxLive();
      }
    }

    lbStage.appendChild(box);
    preloadNeighbor(currentIndex + 1);
    preloadNeighbor(currentIndex - 1);
  }

  function openLightbox(photoId, triggerEl) {
    let idx = visiblePhotos.findIndex((p) => p.id === photoId);
    if (idx === -1) {
      renderAlbum('all');
      idx = visiblePhotos.findIndex((p) => p.id === photoId);
    }
    if (idx === -1) return;

    lastTrigger = triggerEl || null;
    lb.hidden = false;
    document.body.classList.add('lb-open');
    renderSlide(idx);
    window.requestAnimationFrame(() => lb.classList.add('is-visible'));
    lbClose.focus();
  }

  function closeLightbox() {
    if (lb.hidden) return;
    stopLightboxLive();
    activeLbVideo = null;
    activeLbMediaBox = null;
    lb.classList.remove('is-visible', 'is-clean');
    document.body.classList.remove('lb-open');
    window.setTimeout(() => {
      lb.hidden = true;
      lbStage.innerHTML = '';
    }, 210);
    if (lastTrigger && typeof lastTrigger.focus === 'function') {
      lastTrigger.focus();
    }
  }

  if (lbPrev) lbPrev.addEventListener('click', () => renderSlide(currentIndex - 1));
  if (lbNext) lbNext.addEventListener('click', () => renderSlide(currentIndex + 1));
  if (lbClose) lbClose.addEventListener('click', closeLightbox);
  if (lbInfoBtn) lbInfoBtn.addEventListener('click', () => lb.classList.toggle('is-clean'));
  if (lbLiveBtn) {
    lbLiveBtn.addEventListener('click', () => {
      if (!activeLbVideo) return;
      if (!activeLbVideo.paused) stopLightboxLive();
      else playLightboxLive();
    });
  }
  if (lbMuteBtn) {
    lbMuteBtn.addEventListener('click', () => {
      lbMuted = !lbMuted;
      syncMuteIcon();
      if (activeLbVideo) {
        activeLbVideo.muted = lbMuted;
        if (!lbMuted && activeLbVideo.paused) playLightboxLive();
      }
    });
  }

  if (lbBody) {
    lbBody.addEventListener('click', (e) => {
      if (e.target === lbBody || e.target === lbStage) closeLightbox();
    });
  }

  document.addEventListener('keydown', (e) => {
    if (lb.hidden) return;
    if (e.key === 'Escape') closeLightbox();
    else if (e.key === 'ArrowLeft' && visiblePhotos.length > 1) renderSlide(currentIndex - 1);
    else if (e.key === 'ArrowRight' && visiblePhotos.length > 1) renderSlide(currentIndex + 1);
    else if (e.key === 'i' || e.key === 'I') lb.classList.toggle('is-clean');
    else if ((e.key === 'l' || e.key === 'L') && activeLbVideo) {
      if (!activeLbVideo.paused) stopLightboxLive();
      else playLightboxLive();
    } else if ((e.key === 'm' || e.key === 'M') && activeLbVideo) {
      lbMuted = !lbMuted;
      syncMuteIcon();
      activeLbVideo.muted = lbMuted;
    }
  });

  let touchStartX = 0;
  let touchStartY = 0;
  if (lbBody) {
    lbBody.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    }, { passive: true });

    lbBody.addEventListener('touchend', (e) => {
      if (visiblePhotos.length < 2 || !e.changedTouches.length) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      const dy = e.changedTouches[0].clientY - touchStartY;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        renderSlide(dx < 0 ? currentIndex + 1 : currentIndex - 1);
      }
    }, { passive: true });
  }

  /* Sync route from URL hash */
  function routeFromHash() {
    const hash = window.location.hash || '';
    if (hash === '#index') {
      switchView('index', null, false);
    } else if (hash === '#all') {
      switchView('album', 'all', false);
    } else if (hash.startsWith('#city/')) {
      switchView('album', decodeURIComponent(hash.slice(6)), false);
    } else if (hash.startsWith('#album=')) {
      switchView('album', decodeURIComponent(hash.slice(7)), false);
    } else if (hash.startsWith('#photo=')) {
      switchView('album', 'all', false);
      openLightbox(decodeURIComponent(hash.slice(7)), null);
    } else {
      switchView('landing', null, false);
    }
  }

  window.addEventListener('hashchange', routeFromHash);
  window.addEventListener('popstate', routeFromHash);
  routeFromHash();
}
