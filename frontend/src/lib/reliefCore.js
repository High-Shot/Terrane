// reliefCore.js
// Pure elevation math for the studio plate preview. No DOM, no three.js.
// Source: AWS Terrain Tiles (terrarium encoding), same DEM the studio map uses.

export const TERRARIUM_URL = (z, x, y) =>
  `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;

export const TILE = 256;
export const MAX_Z = 15;
const R = 6378137;
const M_PER_DEG_LAT = 111320;

// Square ground footprint centered on lat/lon, widthM on a side.
export function bboxFor(lat, lon, widthM) {
  const halfLat = widthM / 2 / M_PER_DEG_LAT;
  const halfLon = widthM / 2 / (M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180));
  return { west: lon - halfLon, east: lon + halfLon, south: lat - halfLat, north: lat + halfLat };
}

// Pick the zoom whose pixel size is at or just finer than widthM / grid.
export function pickZoom(lat, widthM, grid) {
  const target = widthM / grid;
  const z0 = (2 * Math.PI * R * Math.cos((lat * Math.PI) / 180)) / TILE;
  const z = Math.ceil(Math.log2(z0 / target));
  return Math.max(0, Math.min(MAX_Z, z));
}

// Fractional global pixel coords at zoom z (web mercator).
export function lonLatToPx(lon, lat, z) {
  const n = TILE * 2 ** z;
  const s = Math.sin((lat * Math.PI) / 180);
  return {
    x: ((lon + 180) / 360) * n,
    y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n,
  };
}

export function tilesFor(bbox, z) {
  const nw = lonLatToPx(bbox.west, bbox.north, z);
  const se = lonLatToPx(bbox.east, bbox.south, z);
  const x0 = Math.floor(nw.x / TILE), x1 = Math.floor(se.x / TILE);
  const y0 = Math.floor(nw.y / TILE), y1 = Math.floor(se.y / TILE);
  const tiles = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) tiles.push({ z, x, y });
  return { tiles, x0, y0, cols: x1 - x0 + 1, rows: y1 - y0 + 1 };
}

// Terrarium RGBA -> meters.
export function decodeTerrarium(rgba) {
  const out = new Float32Array(rgba.length / 4);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j++) {
    out[j] = rgba[i] * 256 + rgba[i + 1] + rgba[i + 2] / 256 - 32768;
  }
  return out;
}

// Stitch decoded tiles into one mosaic. tileData: Map "x/y" -> Float32Array(256*256).
export function mosaic(layout, tileData) {
  const w = layout.cols * TILE, h = layout.rows * TILE;
  const m = new Float32Array(w * h);
  for (const t of layout.tiles) {
    const d = tileData.get(`${t.x}/${t.y}`);
    if (!d) continue; // missing tile stays 0 (sea level)
    const ox = (t.x - layout.x0) * TILE, oy = (t.y - layout.y0) * TILE;
    for (let r = 0; r < TILE; r++) m.set(d.subarray(r * TILE, r * TILE + TILE), (oy + r) * w + ox);
  }
  return { data: m, w, h };
}

// Bilinear-sample an N x N grid across the bbox. Row 0 = north.
export function sampleGrid(bbox, z, layout, mos, N) {
  const out = new Float32Array(N * N);
  const ox = layout.x0 * TILE, oy = layout.y0 * TILE;
  for (let r = 0; r < N; r++) {
    const lat = bbox.north - ((bbox.north - bbox.south) * r) / (N - 1);
    for (let c = 0; c < N; c++) {
      const lon = bbox.west + ((bbox.east - bbox.west) * c) / (N - 1);
      const p = lonLatToPx(lon, lat, z);
      let x = p.x - ox - 0.5, y = p.y - oy - 0.5;
      x = Math.max(0, Math.min(mos.w - 1.001, x));
      y = Math.max(0, Math.min(mos.h - 1.001, y));
      const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
      const i = yi * mos.w + xi, d = mos.data;
      out[r * N + c] =
        d[i] * (1 - fx) * (1 - fy) + d[i + 1] * fx * (1 - fy) +
        d[i + mos.w] * (1 - fx) * fy + d[i + mos.w + 1] * fx * fy;
    }
  }
  return out;
}

// Elevation grid (m) -> height above pad plane (mm), true scale unless exag != 1.
// Water (<= 0 m) clamps to the lowest plane.
export function toHeightsMM(grid, widthM, windowMM, exag = 1) {
  const mmPerM = windowMM / widthM;
  let floor = Infinity, peak = -Infinity;
  for (const e of grid) { const v = Math.max(e, 0); if (v < floor) floor = v; if (v > peak) peak = v; }
  const h = new Float32Array(grid.length);
  for (let i = 0; i < grid.length; i++) h[i] = (Math.max(grid[i], 0) - floor) * mmPerM * exag;
  return { heights: h, reliefMM: (peak - floor) * mmPerM * exag, floorM: floor, peakM: peak };
}
