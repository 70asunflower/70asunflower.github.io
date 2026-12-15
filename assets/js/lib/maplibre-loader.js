/* On-demand MapLibre GL JS v5 loader + Watermark-free Esri Satellite & Dark Basemaps for Hiking Routes */

const MAPLIBRE_CSS = 'https://cdn.jsdelivr.net/npm/maplibre-gl@5/dist/maplibre-gl.css';
const MAPLIBRE_JS = 'https://cdn.jsdelivr.net/npm/maplibre-gl@5/dist/maplibre-gl.js';

let loaderPromise = null;

export function loadMapLibre() {
  if (window.maplibregl) return Promise.resolve(window.maplibregl);
  if (loaderPromise) return loaderPromise;

  loaderPromise = new Promise((resolve, reject) => {
    if (!document.querySelector(`link[href="${MAPLIBRE_CSS}"]`)) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = MAPLIBRE_CSS;
      document.head.appendChild(link);
    }

    const script = document.createElement('script');
    script.src = MAPLIBRE_JS;
    script.async = true;
    script.onload = () => {
      if (window.maplibregl) resolve(window.maplibregl);
      else reject(new Error('maplibregl global missing'));
    };
    script.onerror = () => reject(new Error('Failed to load MapLibre GL'));
    document.head.appendChild(script);
  });

  return loaderPromise;
}

export function buildMapStyle(mode = 'satellite') {
  const isSat = mode === 'satellite';
  return {
    version: 8,
    sources: {
      esriDark: {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 16,
        attribution: '&copy; Esri',
      },
      esriDarkRef: {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 16,
      },
      esriSat: {
        type: 'raster',
        tiles: [
          'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        ],
        tileSize: 256,
        maxzoom: 18,
        attribution: '&copy; Esri',
      },
    },
    layers: [
      {
        id: 'bg-space',
        type: 'background',
        paint: { 'background-color': '#09090b' },
      },
      {
        id: 'base-dark',
        type: 'raster',
        source: 'esriDark',
        layout: { visibility: isSat ? 'none' : 'visible' },
        paint: {
          'raster-brightness-min': 0.0,
          'raster-brightness-max': 0.88,
          'raster-contrast': 0.14,
        },
      },
      {
        id: 'base-dark-ref',
        type: 'raster',
        source: 'esriDarkRef',
        layout: { visibility: isSat ? 'none' : 'visible' },
        paint: { 'raster-opacity': 0.78 },
      },
      {
        id: 'base-sat',
        type: 'raster',
        source: 'esriSat',
        layout: { visibility: isSat ? 'visible' : 'none' },
        paint: {
          'raster-brightness-max': 0.94,
          'raster-saturation': -0.04,
          'raster-contrast': 0.08,
        },
      },
    ],
  };
}

export function setBasemapVisibility(map, mode) {
  const isSat = mode === 'satellite';
  if (map.getLayer('base-dark')) {
    map.setLayoutProperty('base-dark', 'visibility', isSat ? 'none' : 'visible');
  }
  if (map.getLayer('base-dark-ref')) {
    map.setLayoutProperty('base-dark-ref', 'visibility', isSat ? 'none' : 'visible');
  }
  if (map.getLayer('base-sat')) {
    map.setLayoutProperty('base-sat', 'visibility', isSat ? 'visible' : 'none');
  }
}
