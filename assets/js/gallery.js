import { createGlobeView } from './lib/globe-view.js';
import { renderCityTracks } from './lib/track-card.js';

const english = document.documentElement.lang === 'en';
const languageLink = document.getElementById('gallery-language');
function syncLanguageLink() {
  if (languageLink) languageLink.hash = location.hash;
}
syncLanguageLink();
window.addEventListener('hashchange', syncLanguageLink);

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

  const activeAlbums = albums.filter((a) => a.tracks?.length || photos.some((p) => p.album === a.id));
  const allTracks = activeAlbums.flatMap((a) => a.tracks || []);

  /* DOM refs */
  const nav = document.getElementById('g-nav');
  const viewLanding = document.getElementById('view-landing');
  const viewIndex = document.getElementById('view-index');
  const viewAlbum = document.getElementById('view-album');
  const navBtns = Array.from(document.querySelectorAll('[data-nav]'));

  const globeMapEl = document.getElementById('globe-map');
  const globeFallback = document.getElementById('globe-fallback');
  const cityListEl = document.querySelector('.g-city-list');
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

  /* ===== High-Res 3D Globe Controller (MapLibre GL v5) ===== */
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const globeView = createGlobeView({
    container: globeMapEl,
    fallbackEl: globeFallback,
    albums: activeAlbums,
  });

  function focusCityOnGlobe(cityId) {
    cityRows.forEach((row) => {
      row.classList.toggle('is-focused', row.getAttribute('data-city') === cityId);
    });
    globeView.focusCity(cityId);
  }

  function startGlobe() {
    cityRows.forEach((row) => row.classList.remove('is-focused'));
    globeView.show();
  }

  function stopGlobe() {
    globeView.hide();
  }

  if (cityListEl) {
    const onCityListExit = () => {
      cityRows.forEach((row) => row.classList.remove('is-focused'));
      globeView.scheduleResume(1800);
    };
    cityListEl.addEventListener('mouseleave', onCityListExit);
    cityListEl.addEventListener('focusout', (e) => {
      if (!cityListEl.contains(e.relatedTarget)) onCityListExit();
    });
  }

  window.addEventListener('resize', () => {
    if (currentView === 'index') globeView.resize();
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
    syncLanguageLink();
  }

  function renderAlbum(cityId) {
    currentCity = cityId && cityId !== 'all' && albumMap[cityId] ? cityId : 'all';

    cityPills.forEach((pill) => {
      const active = pill.getAttribute('data-city-pill') === currentCity;
      pill.classList.toggle('is-active', active);
      pill.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    visiblePhotos = photos.filter((p) => currentCity === 'all' || p.album === currentCity);
    const tracks = currentCity === 'all' ? allTracks : albumMap[currentCity].tracks || [];
    const counts = [];
    if (visiblePhotos.length) counts.push(`${visiblePhotos.length} ${english ? (visiblePhotos.length === 1 ? 'photo' : 'photos') : '帧'}`);
    if (tracks.length) counts.push(`${tracks.length} ${english ? (tracks.length === 1 ? 'trail' : 'trails') : '条轨迹'}`);

    items.forEach((item) => {
      const a = item.getAttribute('data-album');
      item.hidden = currentCity !== 'all' && a !== currentCity;
    });

    if (grid) {
      grid.classList.toggle('is-single', visiblePhotos.length === 1);
      grid.classList.toggle('is-double', visiblePhotos.length === 2);
    }

    if (emptyEl) {
      emptyEl.hidden = counts.length > 0;
    }

    if (currentCity === 'all') {
      if (albumTitleEl) albumTitleEl.textContent = (english ? 'All works' : '全部作品');
      if (albumEnEl) albumEnEl.textContent = english ? '' : 'All Works';
      if (albumSubEl) albumSubEl.textContent = (english ? 'Photographs and hiking routes' : '摄影作品与徒步轨迹');
      if (albumStatsEl) {
        albumStatsEl.textContent = [`${activeAlbums.length} ${english ? 'cities' : '座城市'}`, ...counts].join(' · ');
      }
    } else {
      const info = albumMap[currentCity];
      if (albumTitleEl) albumTitleEl.textContent = info.name || currentCity;
      if (albumEnEl) albumEnEl.textContent = info.en || '';
      if (albumSubEl) albumSubEl.textContent = info.subtitle || '';
      if (albumStatsEl) {
        const parts = [];
        if (Array.isArray(info.coords)) parts.push(formatCoords(info.coords));
        if (info.year) parts.push(info.year);
        parts.push(...counts);
        albumStatsEl.textContent = parts.join(' · ');
      }
    }
    // Keep photos first in All Works, and show the route maps first in a city.
    if (grid && tracksEl) {
      if (currentCity === 'all') grid.after(tracksEl);
      else grid.before(tracksEl);
    }
    renderCityTracks(tracksEl, tracks);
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
    lbMuteBtn.setAttribute('aria-label', lbMuted ? (english ? 'Unmute' : '开启声音') : (english ? 'Mute' : '静音'));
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
    img.alt = photo.title || photo.caption || (english ? 'Photograph' : '摄影作品');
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
    if (lb.hidden) {
      if (
        currentView === 'landing' &&
        !e.metaKey && !e.ctrlKey && !e.altKey &&
        (e.key.length === 1 || e.key === 'Enter' || e.key === ' ') &&
        e.target === document.body
      ) {
        e.preventDefault();
        switchView('index', null, true);
      }
      return;
    }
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
