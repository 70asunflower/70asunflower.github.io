(function () {
  'use strict';

  var dataEl = document.getElementById('gallery-data');
  if (!dataEl) return;

  var payload = { albums: [], photos: [] };
  try {
    payload = JSON.parse(dataEl.textContent || '{}');
  } catch (err) {
    return;
  }

  var albums = Array.isArray(payload.albums) ? payload.albums : [];
  var photos = Array.isArray(payload.photos) ? payload.photos : [];
  var albumMap = {};
  albums.forEach(function (a) {
    albumMap[a.id] = a;
  });

  var nav = document.getElementById('g-nav');
  var grid = document.getElementById('g-grid');
  var emptyEl = document.getElementById('g-empty');
  var statusEl = document.getElementById('g-status');
  var albumHeader = document.getElementById('g-album-header');
  var albumHeading = document.getElementById('g-album-heading');
  var albumDesc = document.getElementById('g-album-desc');
  var filterBtns = Array.prototype.slice.call(document.querySelectorAll('.g-filter'));
  var albumCards = Array.prototype.slice.call(document.querySelectorAll('.g-album-card'));
  var items = Array.prototype.slice.call(document.querySelectorAll('.g-item'));

  var lb = document.getElementById('g-lightbox');
  var lbBody = document.getElementById('lb-body');
  var lbStage = document.getElementById('lb-stage');
  var lbCounter = document.getElementById('lb-counter');
  var lbTitle = document.getElementById('lb-title');
  var lbPlace = document.getElementById('lb-place');
  var lbCaption = document.getElementById('lb-caption');
  var lbExif = document.getElementById('lb-exif');
  var lbPrev = document.getElementById('lb-prev');
  var lbNext = document.getElementById('lb-next');
  var lbClose = document.getElementById('lb-close');
  var lbInfoBtn = document.getElementById('lb-info-btn');

  var currentAlbum = 'all';
  var visiblePhotos = photos.slice();
  var currentIndex = -1;
  var lastTrigger = null;

  /* Sticky nav blur on scroll */
  function updateNav() {
    if (!nav) return;
    nav.classList.toggle('is-scrolled', window.scrollY > 36);
  }
  window.addEventListener('scroll', updateNav, { passive: true });
  updateNav();

  /* Album filtering */
  function applyAlbum(albumId, syncHash) {
    currentAlbum = albumId && (albumId === 'all' || albumMap[albumId]) ? albumId : 'all';

    filterBtns.forEach(function (btn) {
      var active = btn.getAttribute('data-album') === currentAlbum;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });

    albumCards.forEach(function (card) {
      card.classList.toggle('is-active', card.getAttribute('data-album-jump') === currentAlbum);
    });

    visiblePhotos = photos.filter(function (p) {
      return currentAlbum === 'all' || p.album === currentAlbum;
    });

    items.forEach(function (item) {
      var itemAlbum = item.getAttribute('data-album');
      item.hidden = currentAlbum !== 'all' && itemAlbum !== currentAlbum;
    });

    if (grid) {
      grid.classList.toggle('is-single', visiblePhotos.length === 1);
      grid.classList.toggle('is-double', visiblePhotos.length === 2);
    }

    if (emptyEl) {
      emptyEl.hidden = visiblePhotos.length > 0;
    }

    if (statusEl) {
      statusEl.textContent = visiblePhotos.length + ' 帧';
    }

    if (albumHeader && albumHeading && albumDesc) {
      var albumInfo = currentAlbum !== 'all' ? albumMap[currentAlbum] : null;
      if (albumInfo && (albumInfo.subtitle || albumInfo.year)) {
        albumHeading.textContent = albumInfo.name + (albumInfo.year ? ' · ' + albumInfo.year : '');
        albumDesc.textContent = albumInfo.subtitle || '';
        albumHeader.hidden = false;
      } else {
        albumHeader.hidden = true;
      }
    }

    if (syncHash) {
      var nextHash = currentAlbum === 'all' ? '' : '#album=' + encodeURIComponent(currentAlbum);
      if (window.location.hash !== nextHash) {
        history.replaceState(null, '', nextHash || window.location.pathname + window.location.search);
      }
    }
  }

  filterBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      applyAlbum(btn.getAttribute('data-album'), true);
    });
  });

  albumCards.forEach(function (card) {
    card.addEventListener('click', function () {
      var id = card.getAttribute('data-album-jump');
      applyAlbum(id === currentAlbum ? 'all' : id, true);
    });
  });

  /* Lightbox rendering */
  function buildExif(exif) {
    lbExif.innerHTML = '';
    if (!exif || typeof exif !== 'object') return;
    var order = ['camera', 'lens', 'focal', 'aperture', 'shutter', 'iso'];
    order.forEach(function (key) {
      var val = exif[key];
      if (!val) return;
      var chip = document.createElement('span');
      chip.className = 'lb-exif-chip';
      chip.textContent = String(val);
      lbExif.appendChild(chip);
    });
  }

  function preloadNeighbor(idx) {
    if (visiblePhotos.length < 2) return;
    var target = visiblePhotos[(idx + visiblePhotos.length) % visiblePhotos.length];
    if (target && target.src) {
      var pre = new Image();
      pre.src = target.src;
    }
  }

  function renderSlide(idx) {
    if (!visiblePhotos.length) return;
    currentIndex = (idx + visiblePhotos.length) % visiblePhotos.length;
    var photo = visiblePhotos[currentIndex];

    lbCounter.textContent = (currentIndex + 1) + ' / ' + visiblePhotos.length;
    lbPrev.hidden = visiblePhotos.length < 2;
    lbNext.hidden = visiblePhotos.length < 2;

    lbTitle.textContent = photo.title || photo.id || '';
    var placeParts = [];
    if (photo.location) placeParts.push(photo.location);
    if (photo.date) placeParts.push(photo.date);
    lbPlace.textContent = placeParts.join(' · ');
    lbCaption.textContent = photo.caption || '';
    buildExif(photo.exif);

    lbStage.innerHTML = '';
    var img = document.createElement('img');
    img.alt = photo.title || photo.caption || '摄影作品';
    img.decoding = 'async';
    img.addEventListener('load', function () {
      img.classList.add('is-loaded');
    });
    img.src = photo.src || photo.thumb;
    if (img.complete) {
      img.classList.add('is-loaded');
    }
    lbStage.appendChild(img);

    preloadNeighbor(currentIndex + 1);
    preloadNeighbor(currentIndex - 1);
  }

  function openLightbox(photoId, triggerEl) {
    var idx = visiblePhotos.findIndex(function (p) {
      return p.id === photoId;
    });
    if (idx === -1) {
      applyAlbum('all', false);
      idx = visiblePhotos.findIndex(function (p) {
        return p.id === photoId;
      });
    }
    if (idx === -1) return;

    lastTrigger = triggerEl || null;
    lb.hidden = false;
    document.body.classList.add('lb-open');
    renderSlide(idx);
    requestAnimationFrame(function () {
      lb.classList.add('is-visible');
    });
    lbClose.focus();
  }

  function closeLightbox() {
    if (lb.hidden) return;
    lb.classList.remove('is-visible', 'is-clean');
    document.body.classList.remove('lb-open');
    window.setTimeout(function () {
      lb.hidden = true;
      lbStage.innerHTML = '';
    }, 210);
    if (lastTrigger && typeof lastTrigger.focus === 'function') {
      lastTrigger.focus();
    }
  }

  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-open-photo]');
    if (!btn) return;
    openLightbox(btn.getAttribute('data-open-photo'), btn);
  });

  if (lbPrev) lbPrev.addEventListener('click', function () { renderSlide(currentIndex - 1); });
  if (lbNext) lbNext.addEventListener('click', function () { renderSlide(currentIndex + 1); });
  if (lbClose) lbClose.addEventListener('click', closeLightbox);
  if (lbInfoBtn) {
    lbInfoBtn.addEventListener('click', function () {
      lb.classList.toggle('is-clean');
    });
  }

  if (lbBody) {
    lbBody.addEventListener('click', function (e) {
      if (e.target === lbBody || e.target === lbStage) {
        closeLightbox();
      }
    });
  }

  /* Keyboard shortcuts */
  document.addEventListener('keydown', function (e) {
    if (lb.hidden) return;
    if (e.key === 'Escape') {
      closeLightbox();
    } else if (e.key === 'ArrowLeft' && visiblePhotos.length > 1) {
      renderSlide(currentIndex - 1);
    } else if (e.key === 'ArrowRight' && visiblePhotos.length > 1) {
      renderSlide(currentIndex + 1);
    } else if (e.key === 'i' || e.key === 'I') {
      lb.classList.toggle('is-clean');
    }
  });

  /* Touch swipe in lightbox */
  var touchStartX = 0;
  var touchStartY = 0;
  if (lbBody) {
    lbBody.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1) return;
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    }, { passive: true });

    lbBody.addEventListener('touchend', function (e) {
      if (visiblePhotos.length < 2 || !e.changedTouches.length) return;
      var dx = e.changedTouches[0].clientX - touchStartX;
      var dy = e.changedTouches[0].clientY - touchStartY;
      if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        renderSlide(dx < 0 ? currentIndex + 1 : currentIndex - 1);
      }
    }, { passive: true });
  }

  /* Initial hash state (#album=... or #photo=...) */
  var hash = window.location.hash || '';
  if (hash.indexOf('#album=') === 0) {
    applyAlbum(decodeURIComponent(hash.slice(7)), false);
  } else {
    applyAlbum('all', false);
    if (hash.indexOf('#photo=') === 0) {
      openLightbox(decodeURIComponent(hash.slice(7)), null);
    }
  }
})();
