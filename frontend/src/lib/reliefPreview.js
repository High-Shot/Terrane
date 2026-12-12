// reliefPreview.js
// Instant 3D preview of a Terrane plate for the studio.
// Usage:
//   const p = createReliefPreview(el, { background: null });  // null = transparent
//   p.update({ lat, lon, widthM });                             // re-render for a new frame
//
// Geometry is preview-grade, matched to the locked plate standard:
// 203.2mm outer, 190.5mm terrain window, 8mm pad. True scale by default.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  TERRARIUM_URL, bboxFor, pickZoom, tilesFor, decodeTerrarium,
  mosaic, sampleGrid, toHeightsMM,
} from './reliefCore';

export const PLATE = { outer: 203.2, window: 190.5, pad: 8 };
const GRID = 256;          // final mesh resolution (0.74mm cells at 190.5mm)
const COARSE_GRID = 96;    // first pass, usually from cached/low-zoom tiles
const PLA = 0xf1efea;      // matte white PLA read
const BG = 0xf5f3ef;       // Carrara warm white

// ---------- tile cache (shared across instances) ----------
const tileCache = new Map(); // "z/x/y" -> Promise<Float32Array>
let canvas = null;

function fetchTile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  if (tileCache.has(key)) return tileCache.get(key);
  if (!canvas) { canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 256; }
  const p = new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.clearRect(0, 0, 256, 256);
      ctx.drawImage(img, 0, 0);
      resolve(decodeTerrarium(ctx.getImageData(0, 0, 256, 256).data));
    };
    img.onerror = () => { tileCache.delete(key); resolve(null); };
    img.src = TERRARIUM_URL(z, x, y);
  });
  tileCache.set(key, p);
  return p;
}

async function elevationGrid(lat, lon, widthM, N) {
  const bbox = bboxFor(lat, lon, widthM);
  const z = pickZoom(lat, widthM, N);
  const layout = tilesFor(bbox, z);
  if (layout.tiles.length > 16) throw new Error('Area too large for preview');
  const data = new Map();
  await Promise.all(layout.tiles.map(async (t) => {
    const d = await fetchTile(t.z, t.x, t.y);
    if (d) data.set(`${t.x}/${t.y}`, d);
  }));
  // Terrarium covers the whole globe, so a missing tile is a failed fetch. Treating it as
  // sea level would silently dig a pit into the plate, so fail the frame instead.
  if (data.size < layout.tiles.length) throw new Error('Elevation data did not load');
  return sampleGrid(bbox, z, layout, mosaic(layout, data), N);
}

// ---------- geometry ----------
// Top surface + side walls down to the pad plane. Pad/frame is a separate box.
function terrainGeometry(heights, N) {
  const W = PLATE.window, top = PLATE.pad, step = W / (N - 1), half = W / 2;
  const edge = 4 * (N - 1);
  const pos = new Float32Array((N * N + edge * 2) * 3);
  const idx = [];
  let v = 0;
  const put = (x, y, z) => { pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z; return v++; };

  for (let r = 0; r < N; r++)
    for (let c = 0; c < N; c++) put(-half + c * step, top + heights[r * N + c], -half + r * step);
  for (let r = 0; r < N - 1; r++)
    for (let c = 0; c < N - 1; c++) {
      const a = r * N + c, b = a + 1, d = a + N, e = d + 1;
      idx.push(a, d, b, b, d, e);
    }

  // Perimeter walls, walked clockwise from above so normals face out.
  const ring = [];
  for (let c = 0; c < N - 1; c++) ring.push(c);                     // north, west->east
  for (let r = 0; r < N - 1; r++) ring.push(r * N + N - 1);         // east, north->south
  for (let c = N - 1; c > 0; c--) ring.push((N - 1) * N + c);       // south, east->west
  for (let r = N - 1; r > 0; r--) ring.push(r * N);                 // west, south->north
  const tops = [], bots = [];
  for (const i of ring) {
    tops.push(put(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]));
    bots.push(put(pos[i * 3], top, pos[i * 3 + 2]));
  }
  for (let k = 0; k < ring.length; k++) {
    const k2 = (k + 1) % ring.length;
    idx.push(tops[k], tops[k2], bots[k], tops[k2], bots[k2], bots[k]);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------- scene ----------
export function createReliefPreview(container, opts = {}) {
  const transparent = opts.background === null;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: transparent, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  if (!transparent) scene.background = new THREE.Color(opts.background ?? BG);

  const camera = new THREE.PerspectiveCamera(30, 1, 1, 5000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.maxPolarAngle = Math.PI * 0.47;
  controls.minDistance = 120;
  controls.maxDistance = 700;

  // Low raking key light from the northwest (cartographic convention) + soft fill.
  scene.add(new THREE.HemisphereLight(0xffffff, 0xd8d4cc, 0.9));
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.position.set(-220, 140, -160);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -130, right: 130, top: 130, bottom: -130, near: 10, far: 700 });
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.4;
  scene.add(key);

  const material = new THREE.MeshStandardMaterial({ color: PLA, roughness: 0.92, metalness: 0 });
  const pad = new THREE.Mesh(new THREE.BoxGeometry(PLATE.outer, PLATE.pad, PLATE.outer), material);
  pad.position.y = PLATE.pad / 2;
  pad.castShadow = pad.receiveShadow = true;
  scene.add(pad);

  // Contact shadow on the "table".
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(2000, 2000), new THREE.ShadowMaterial({ opacity: opts.shadowOpacity ?? 0.12 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  let terrain = null;
  let reqId = 0;
  let exag = 1;
  let last = null;
  let disposed = false;
  let userMoved = false;
  controls.addEventListener('start', () => { userMoved = true; });

  function setTerrain(heights, N) {
    const g = terrainGeometry(heights, N);
    if (terrain) { terrain.geometry.dispose(); terrain.geometry = g; }
    else {
      terrain = new THREE.Mesh(g, material);
      terrain.castShadow = terrain.receiveShadow = true;
      scene.add(terrain);
    }
  }

  // Frame the whole plate at a 3/4 view, whatever the panel shape.
  function fitCamera() {
    const half = PLATE.outer * (camera.aspect < 1 ? 0.6 : 0.8);
    const vFov = (camera.fov * Math.PI) / 180;
    const fitH = half / Math.tan(vFov / 2);
    const fitW = half / (Math.tan(vFov / 2) * camera.aspect);
    const d = Math.max(fitH, fitW);
    const dir = new THREE.Vector3(0, 0.78, 0.9).normalize();
    camera.position.copy(dir.multiplyScalar(d));
    controls.target.set(0, 4, 0);
    controls.update();
  }

  function resize() {
    const w = container.clientWidth || 1, h = container.clientHeight || 1;
    renderer.setSize(w, h, false);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (!userMoved) fitCamera();
  }
  const ro = new ResizeObserver(() => resize());
  ro.observe(container);
  resize();

  let raf = 0;
  (function loop() { raf = requestAnimationFrame(loop); controls.update(); renderer.render(scene, camera); })();

  // Coarse pass first so the plate responds immediately, then full resolution.
  async function update({ lat, lon, widthM }) {
    const id = ++reqId;
    last = { lat, lon, widthM };
    opts.onStatus?.('loading');
    try {
      for (const N of [COARSE_GRID, GRID]) {
        const grid = await elevationGrid(lat, lon, widthM, N);
        if (disposed || id !== reqId) return null; // superseded or unmounted
        const res = toHeightsMM(grid, widthM, PLATE.window, exag);
        setTerrain(res.heights, N);
        if (N === GRID) {
          const info = { reliefMM: res.reliefMM, floorM: res.floorM, peakM: res.peakM, lat, lon, widthM, exag };
          opts.onStatus?.('ready', info);
          return info;
        }
      }
    } catch (err) {
      if (!disposed && id === reqId) opts.onStatus?.('error', { message: err.message });
      return null;
    }
    return null;
  }

  return {
    update,
    // Enhanced relief is off-standard. Only for explicit per-product requests; label it.
    setExaggeration(x) { exag = x; if (last) update(last); },
    snapshot: () => renderer.domElement.toDataURL('image/png'),
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf); ro.disconnect(); controls.dispose();
      terrain?.geometry.dispose(); pad.geometry.dispose(); material.dispose();
      renderer.dispose(); renderer.domElement.remove();
    },
  };
}
