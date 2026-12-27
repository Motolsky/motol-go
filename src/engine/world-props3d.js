/**
 * Motol GPS — 3D Dense Forests, Hyper-Detailed Architecture & Micro-World Builder (V0.6.0)
 * Constructs GPU-instanced realistic botanical canopies (~15,000+ trees, conifers, poplars,
 * cypresses, undergrowth shrubs & shoreline reeds), 419+ hyper-detailed 3D buildings with
 * automatic hillside quarry-stone plinths, pitched terracotta tile roofs (dormers & chimneys),
 * flat panelák roofs (parapets, elevator rooms & antennas), 700+ sculpted 3D Hřbitov Košíře
 * gravestones, and all Mapy.cz Panorama / Street View urban props.
 */

import * as THREE from "../../vendor/three.module.min.js";
import { pointInPolygon, hashString, mulberry32 } from "./iso-math.js";

const BUILDING_PALETTES = {
  panelak: [
    { wall: "#ded4c2", roof: "#62666a", accent: "#c29a6c", pitched: false },
    { wall: "#dad0c6", roof: "#5c6066", accent: "#b88070", pitched: false },
    { wall: "#ced6cc", roof: "#606668", accent: "#86a286", pitched: false },
    { wall: "#e0d4b6", roof: "#646668", accent: "#c8a862", pitched: false },
    { wall: "#ccd4da", roof: "#586068", accent: "#8298ae", pitched: false },
    { wall: "#dec6ba", roof: "#606064", accent: "#ba7c6a", pitched: false },
  ],
  apartments: [
    { wall: "#e4dac4", roof: "#b84e30", accent: "#cab696", pitched: true },
    { wall: "#e0ccb8", roof: "#a4422c", accent: "#c6aa90", pitched: true },
    { wall: "#d8d6d0", roof: "#5a6066", accent: "#b2b4b0", pitched: false },
  ],
  residential: [
    { wall: "#e6dcc6", roof: "#c44e2e", accent: "#ccb89c", pitched: true },
    { wall: "#e0ceb4", roof: "#ad462c", accent: "#c6ac8c", pitched: true },
    { wall: "#e2d4c8", roof: "#b84a32", accent: "#c8b0a2", pitched: true },
    { wall: "#dadcd4", roof: "#484e54", accent: "#b6bcb0", pitched: true },
  ],
  house: [
    { wall: "#eae0cc", roof: "#c84c2c", accent: "#d4c4ac", pitched: true },
    { wall: "#e4d2b6", roof: "#ae442a", accent: "#ccb698", pitched: true },
    { wall: "#eae6dc", roof: "#484c52", accent: "#c6c0b6", pitched: true },
    { wall: "#e2d8c4", roof: "#be5634", accent: "#cabca6", pitched: true },
  ],
  civic: [
    { wall: "#e8dac0", roof: "#b64a2e", accent: "#ceb894", pitched: true },
    { wall: "#e0d8c8", roof: "#4a605c", accent: "#bcb6a4", pitched: true },
  ],
  school: [{ wall: "#e6dab8", roof: "#6a6864", accent: "#c6b084", pitched: false }],
  industrial: [
    { wall: "#c2c6c4", roof: "#60666c", accent: "#a0a6a8", pitched: false },
    { wall: "#beb8b0", roof: "#6c6660", accent: "#9e9890", pitched: false },
  ],
  warehouse: [{ wall: "#bcc0c4", roof: "#5a626a", accent: "#98a0a6", pitched: false }],
  office: [{ wall: "#d0d8de", roof: "#545e68", accent: "#8ea4b2", pitched: false }],
  retail: [{ wall: "#e2d6c0", roof: "#6e6c68", accent: "#be8c58", pitched: false }],
  commercial: [{ wall: "#d8d2c6", roof: "#646a6e", accent: "#b0987c", pitched: false }],
  garage: [{ wall: "#c2c2bc", roof: "#6a6e6c", accent: "#a4a6a2", pitched: false }],
  hospital: [{ wall: "#e4e6e4", roof: "#687076", accent: "#aec2ca", pitched: false }],
  service: [{ wall: "#c6c6be", roof: "#6a6c6a", accent: "#a6a8a2", pitched: false }],
};

/**
 * Merge multiple non-indexed BufferGeometries (matching attributes: position, normal, uv, optional color).
 */
export function mergeGeometriesSimple(geos) {
  const clean = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  let totalVerts = 0;
  let hasColor = clean.some((g) => g.attributes.color);
  for (const g of clean) totalVerts += g.attributes.position.count;

  const pos = new Float32Array(totalVerts * 3);
  const norm = new Float32Array(totalVerts * 3);
  const uv = new Float32Array(totalVerts * 2);
  const col = hasColor ? new Float32Array(totalVerts * 3) : null;

  let offset = 0;
  for (const g of clean) {
    const p = g.attributes.position;
    const n = g.attributes.normal;
    const u = g.attributes.uv;
    const c = g.attributes.color;
    pos.set(p.array, offset * 3);
    if (n) norm.set(n.array, offset * 3);
    if (u) uv.set(u.array, offset * 2);
    if (col) {
      if (c) {
        col.set(c.array, offset * 3);
      } else {
        col.fill(1.0, offset * 3, (offset + p.count) * 3);
      }
    }
    offset += p.count;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(norm, 3));
  out.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  if (col) out.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return out;
}

/**
 * Organic bumpy multi-lobed cauliflower deciduous tree canopy geometry (base radius ~1, height ~1.5).
 * Vertex colors bake rich natural crown ambient occlusion (bright warm top-left leaves, cool dark crevices).
 */
function createCauliflowerCanopyGeometry(seed = 1) {
  const rand = mulberry32(seed * 9187);
  const lobes = [
    // Central tall dome
    { x: 0, y: 1.05, z: 0, rx: 0.84, ry: 0.68, rz: 0.84 },
    // Ring of 3 wide organic side/upper foliage puffs (80 tris total -> ultra-fast + fluffy!)
    ...Array.from({ length: 3 }, (_, i) => {
      const a = (i / 3) * Math.PI * 2 + rand() * 0.65;
      const dist = 0.44 + rand() * 0.14;
      return {
        x: Math.cos(a) * dist,
        y: 0.78 + (i === 0 ? 0.36 : (rand() - 0.3) * 0.18),
        z: Math.sin(a) * dist,
        rx: 0.60 + rand() * 0.12,
        ry: 0.50 + rand() * 0.12,
        rz: 0.60 + rand() * 0.12,
      };
    }),
  ];

  const parts = [];
  for (const l of lobes) {
    const g = new THREE.IcosahedronGeometry(1, 0);
    const nonIdx = g.toNonIndexed();
    const np = nonIdx.attributes.position;
    const nn = nonIdx.attributes.normal;
    const cols = new Float32Array(np.count * 3);
    for (let i = 0; i < np.count; i++) {
      const vx = np.getX(i);
      const vy = np.getY(i);
      const vz = np.getZ(i);
      const bump = 1.0 + 0.12 * Math.sin(vx * 5.0 + seed) * Math.cos(vy * 4.5 - vz * 4.8);
      const px = vx * l.rx * bump + l.x;
      const py = vy * l.ry * bump + l.y;
      const pz = vz * l.rz * bump + l.z;
      np.setXYZ(i, px, py, pz);
      // Smooth outward radial normal (eliminates sharp low-poly facets -> lush organic foliage!)
      const nl = Math.hypot(vx, vy, vz) || 1;
      const nx = vx / nl;
      const ny = vy / nl;
      const nz = vz / nl;
      nn.setXYZ(i, nx, ny, nz);

      const heightAO = Math.max(0.52, Math.min(1.22, 0.52 + (py / 1.62) * 0.70));
      const sunBias = Math.max(0.80, Math.min(1.18, 0.96 + (-nx * 0.16 + ny * 0.18 - nz * 0.12)));
      const shade = heightAO * sunBias;
      cols[i * 3] = Math.min(1.28, shade * (py > 1.02 ? 1.06 : 0.95));
      cols[i * 3 + 1] = Math.min(1.28, shade * 1.03);
      cols[i * 3 + 2] = Math.min(1.28, shade * (py < 0.75 ? 1.02 : 0.90));
    }
    nonIdx.setAttribute("color", new THREE.BufferAttribute(cols, 3));
    parts.push(nonIdx);
  }
  return mergeGeometriesSimple(parts);
}

/**
 * Tiered conifer / Prague spruce tree geometry (lean 3 tiers, 5-sided = 30 tris).
 */
function createConiferGeometry() {
  const tiers = [
    { y: 0.72, r: 0.80, h: 0.92 },
    { y: 1.38, r: 0.58, h: 0.86 },
    { y: 1.98, r: 0.34, h: 0.76 },
  ];
  const parts = tiers.map((t, idx) => {
    const g = new THREE.ConeGeometry(t.r, t.h, 5, 1);
    g.rotateY(idx * 0.62);
    g.translate(0, t.y, 0);
    const nonIdx = g.toNonIndexed();
    const np = nonIdx.attributes.position;
    const cols = new Float32Array(np.count * 3);
    for (let i = 0; i < np.count; i++) {
      const py = np.getY(i);
      const s = 0.56 + Math.min(0.62, (py / 2.4) * 0.64);
      cols[i * 3] = s * 0.92;
      cols[i * 3 + 1] = s * 1.04;
      cols[i * 3 + 2] = s * 0.98;
    }
    nonIdx.setAttribute("color", new THREE.BufferAttribute(cols, 3));
    return nonIdx;
  });
  return mergeGeometriesSimple(parts);
}

/**
 * Columnar poplar / Hřbitov Košíře cypress spire geometry with smooth organic normals.
 */
function createColumnarTreeGeometry() {
  const puffs = [
    { y: 0.85, rx: 0.38, ry: 0.64 },
    { y: 1.58, rx: 0.32, ry: 0.62 },
    { y: 2.26, rx: 0.21, ry: 0.52 },
  ];
  const parts = puffs.map((pf) => {
    const nonIdx = new THREE.IcosahedronGeometry(1, 0).toNonIndexed();
    const np = nonIdx.attributes.position;
    const nn = nonIdx.attributes.normal;
    const cols = new Float32Array(np.count * 3);
    for (let i = 0; i < np.count; i++) {
      const vx = np.getX(i), vy = np.getY(i), vz = np.getZ(i);
      const nl = Math.hypot(vx, vy, vz) || 1;
      nn.setXYZ(i, vx / nl, vy / nl, vz / nl);
      const py = vy * pf.ry + pf.y;
      np.setXYZ(i, vx * pf.rx, py, vz * pf.rx);
      const s = 0.60 + Math.min(0.56, (py / 2.7) * 0.58);
      cols[i * 3] = s * 0.95;
      cols[i * 3 + 1] = s * 1.03;
      cols[i * 3 + 2] = s * 0.95;
    }
    nonIdx.setAttribute("color", new THREE.BufferAttribute(cols, 3));
    return nonIdx;
  });
  return mergeGeometriesSimple(parts);
}

/**
 * Low bumpy shrub / garden hedge cushion geometry with smooth organic normals.
 */
function createShrubGeometry() {
  const puffs = [
    { x: -0.14, y: 0.38, z: 0, rx: 0.72, ry: 0.46, rz: 0.66 },
    { x: 0.38, y: 0.34, z: 0.16, rx: 0.52, ry: 0.38, rz: 0.50 },
  ];
  const parts = puffs.map((pf) => {
    const nonIdx = new THREE.IcosahedronGeometry(1, 0).toNonIndexed();
    const np = nonIdx.attributes.position;
    const nn = nonIdx.attributes.normal;
    const cols = new Float32Array(np.count * 3);
    for (let i = 0; i < np.count; i++) {
      const vx = np.getX(i), vy = np.getY(i), vz = np.getZ(i);
      const nl = Math.hypot(vx, vy, vz) || 1;
      nn.setXYZ(i, vx / nl, vy / nl, vz / nl);
      const py = vy * pf.ry + pf.y;
      np.setXYZ(i, vx * pf.rx + pf.x, py, vz * pf.rz + pf.z);
      const s = 0.62 + Math.min(0.52, py * 0.65);
      cols[i * 3] = s;
      cols[i * 3 + 1] = s * 1.03;
      cols[i * 3 + 2] = s * 0.92;
    }
    nonIdx.setAttribute("color", new THREE.BufferAttribute(cols, 3));
    return nonIdx;
  });
  return mergeGeometriesSimple(parts);
}

/**
 * Clustered shoreline reed tuft geometry (2 fanned blades = 12 tris).
 */
function createReedTuftGeometry() {
  const blades = [
    { rx: 0.14, rz: 0.10, rotY: 0.0, h: 1.55 },
    { rx: -0.12, rz: -0.14, rotY: 1.55, h: 1.40 },
  ];
  const parts = blades.map((b) => {
    const g = new THREE.ConeGeometry(0.22, b.h, 3, 1);
    g.translate(0, b.h * 0.5, 0);
    g.rotateX(b.rx);
    g.rotateZ(b.rz);
    g.rotateY(b.rotY);
    const nonIdx = g.toNonIndexed();
    const np = nonIdx.attributes.position;
    const cols = new Float32Array(np.count * 3);
    for (let i = 0; i < np.count; i++) {
      const t = Math.min(1, np.getY(i) / b.h);
      cols[i * 3] = 0.60 + t * 0.45;
      cols[i * 3 + 1] = 0.68 + t * 0.30;
      cols[i * 3 + 2] = 0.38 + t * 0.24;
    }
    nonIdx.setAttribute("color", new THREE.BufferAttribute(cols, 3));
    return nonIdx;
  });
  return mergeGeometriesSimple(parts);
}

/**
 * Build HYPER-DENSE realistic Motol forests, villa gardens, cemetery cypresses, undergrowth & pond reeds!
 * Uses jittered spatial grid sampling across all forest, park, residential & allotment polygons —
 * zero artificial cap -> continuous interlocking canopy matching Tiny Prague's dense woodland realism!
 */
export function buildDenseBotanicalWorld(mapData, sampleTerrainY, textures) {
  const group = new THREE.Group();
  group.name = "botanicalWorld";
  const rand = mulberry32(50071434);
  const zonePoly = mapData.zone;

  const waterPolys = mapData.landuses.filter((l) => l.kind === "water");
  const openPolys = mapData.landuses.filter(
    (l) =>
      l.kind === "sports" ||
      l.kind === "playground" ||
      l.kind === "parking" ||
      l.kind === "meadow" ||
      l.kind === "beach" ||
      l.kind === "cemetery" ||
      l.kind === "dog_park"
  );
  const forestPolys = mapData.landuses.filter((l) => l.kind === "forest");
  const parkPolys = mapData.landuses.filter((l) => l.kind === "park" || l.kind === "allotments");
  const residentialPolys = mapData.landuses.filter((l) => l.kind === "residential");

  const bBoxes = mapData.buildings.map((b) => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of b.pts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    return { minX: minX - 2.6, maxX: maxX + 2.6, minY: minY - 2.6, maxY: maxY + 2.6, pts: b.pts };
  });

  const roadSegs = [];
  for (const r of mapData.roads) {
    const pad =
      r.kind === "primary"
        ? 12.0
        : r.kind === "secondary"
        ? 8.0
        : r.kind === "tertiary"
        ? 6.4
        : r.kind === "residential"
        ? 5.0
        : r.kind === "service"
        ? 3.8
        : r.kind === "steps"
        ? 2.6
        : 0;
    if (pad <= 0) continue;
    for (let i = 0; i < r.pts.length - 1; i++) {
      roadSegs.push([r.pts[i][0], r.pts[i][1], r.pts[i + 1][0], r.pts[i + 1][1], pad]);
    }
  }
  for (const rw of mapData.railways || []) {
    for (let i = 0; i < rw.pts.length - 1; i++) {
      roadSegs.push([rw.pts[i][0], rw.pts[i][1], rw.pts[i + 1][0], rw.pts[i + 1][1], 5.0]);
    }
  }

  // Spatial bucket for fast road & building rejection during 15k tree placement
  const CELL = 40;
  const bGrid = new Map();
  for (const bb of bBoxes) {
    const x0 = Math.floor(bb.minX / CELL), x1 = Math.floor(bb.maxX / CELL);
    const y0 = Math.floor(bb.minY / CELL), y1 = Math.floor(bb.maxY / CELL);
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const k = `${gx},${gy}`;
        if (!bGrid.has(k)) bGrid.set(k, []);
        bGrid.get(k).push(bb);
      }
    }
  }
  const rGrid = new Map();
  for (const s of roadSegs) {
    const x0 = Math.floor((Math.min(s[0], s[2]) - s[4]) / CELL);
    const x1 = Math.floor((Math.max(s[0], s[2]) + s[4]) / CELL);
    const y0 = Math.floor((Math.min(s[1], s[3]) - s[4]) / CELL);
    const y1 = Math.floor((Math.max(s[1], s[3]) + s[4]) / CELL);
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const k = `${gx},${gy}`;
        if (!rGrid.has(k)) rGrid.set(k, []);
        rGrid.get(k).push(s);
      }
    }
  }

  const polyBBox = (pts) => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of pts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    return { minX, maxX, minY, maxY };
  };

  const waterCheck = waterPolys.map((p) => ({ pts: p.pts, box: polyBBox(p.pts) }));
  const openCheck = openPolys.map((p) => ({ pts: p.pts, box: polyBBox(p.pts), kind: p.kind }));
  const forestCheck = forestPolys.map((p) => ({ pts: p.pts, box: polyBBox(p.pts) }));
  const parkCheck = parkPolys.map((p) => ({ pts: p.pts, box: polyBBox(p.pts) }));
  const resCheck = residentialPolys.map((p) => ({ pts: p.pts, box: polyBBox(p.pts) }));

  const inPolyList = (x, y, list) => {
    for (const item of list) {
      if (x < item.box.minX || x > item.box.maxX || y < item.box.minY || y > item.box.maxY) continue;
      if (pointInPolygon(x, y, item.pts)) return true;
    }
    return false;
  };

  const isBlocked = (x, y, skipCemetery = false) => {
    if (!pointInPolygon(x, y, zonePoly)) return true;
    if (inPolyList(x, y, waterCheck)) return true;
    for (const item of openCheck) {
      if (skipCemetery && item.kind === "cemetery") continue;
      if (x < item.box.minX || x > item.box.maxX || y < item.box.minY || y > item.box.maxY) continue;
      if (pointInPolygon(x, y, item.pts)) return true;
    }
    const k = `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
    const bbs = bGrid.get(k);
    if (bbs) {
      for (const bb of bbs) {
        if (x >= bb.minX && x <= bb.maxX && y >= bb.minY && y <= bb.maxY) return true;
      }
    }
    const rss = rGrid.get(k);
    if (rss) {
      for (const s of rss) {
        const dx = s[2] - s[0], dy = s[3] - s[1];
        const l2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - s[0]) * dx + (y - s[1]) * dy) / l2));
        if (Math.hypot(x - (s[0] + t * dx), y - (s[1] + t * dy)) < s[4]) return true;
      }
    }
    return false;
  };

  // Authentic Tiny Prague early-autumn / late-summer Prague woodland palette
  const DECIDUOUS_COLORS = [
    new THREE.Color("#2a5e26"), // deep oak emerald
    new THREE.Color("#366c2c"), // classic rich forest green
    new THREE.Color("#447c30"), // mid beech/linden green
    new THREE.Color("#5a8f34"), // bright sunlit chartreuse crown
    new THREE.Color("#709e38"), // warm sunlit lime leaf tip
    new THREE.Color("#4d6e2e"), // muted olive woodland
    new THREE.Color("#265224"), // shadowed deep forest green
    new THREE.Color("#637d34"), // mossy olive-green
    new THREE.Color("#9e8332"), // early-autumn golden-olive
    new THREE.Color("#bc8e30"), // warm golden-amber oak
    new THREE.Color("#9e622b"), // russet-copper maple accent
  ];
  const CONIFER_COLORS = [
    new THREE.Color("#1f4830"),
    new THREE.Color("#26563a"),
    new THREE.Color("#1b3f2b"),
    new THREE.Color("#2d5e3e"),
  ];
  const CYPRESS_COLORS = [
    new THREE.Color("#1d3e2b"),
    new THREE.Color("#244c34"),
    new THREE.Color("#1a3826"),
  ];
  const SHRUB_COLORS = [
    new THREE.Color("#3b6e2c"),
    new THREE.Color("#4e8232"),
    new THREE.Color("#2e5a26"),
    new THREE.Color("#688c36"),
    new THREE.Color("#8a7e36"),
  ];

  const decA = [];
  const decB = [];
  const conifers = [];
  const columnars = [];
  const trunks = [];
  const shrubs = [];

  const pickDeciduousColor = (wx, wy, isForest) => {
    // Organic patchy species groves using low-frequency spatial waves + randomness
    const grove = Math.sin(wx * 0.028 + wy * 0.019) * Math.cos(wx * 0.017 - wy * 0.031);
    const r = rand();
    let idx;
    if (grove > 0.45 && r < 0.24) {
      idx = r < 0.14 ? 8 : r < 0.20 ? 9 : 10; // organic golden/russet grove clusters!
    } else if (r < 0.16) {
      idx = 0;
    } else if (r < 0.34) {
      idx = 1;
    } else if (r < 0.52) {
      idx = 2;
    } else if (r < 0.67) {
      idx = 3;
    } else if (r < 0.77) {
      idx = 4;
    } else if (r < 0.87) {
      idx = 5;
    } else if (r < 0.94) {
      idx = isForest ? 6 : 7;
    } else {
      idx = r < 0.975 ? 9 : 10;
    }
    const col = DECIDUOUS_COLORS[idx].clone();
    col.offsetHSL((rand() - 0.5) * 0.025, (rand() - 0.5) * 0.07, (rand() - 0.5) * 0.07);
    return col;
  };

  // === 1. DENSE FOREST CANOPY SAMPLING (7.0m spacing + 5.6-8.8m crowns -> 100% continuous interlocking canopy!) ===
  const zb = mapData.meta.bounds;
  const fStep = 7.0;
  for (let wy = zb.minY; wy <= zb.maxY; wy += fStep) {
    const rowOff = (Math.floor(wy / fStep) % 2) * (fStep * 0.5);
    for (let wx = zb.minX; wx <= zb.maxX; wx += fStep) {
      const tx = wx + rowOff + (rand() - 0.5) * fStep * 0.72;
      const ty = wy + (rand() - 0.5) * fStep * 0.72;
      if (!inPolyList(tx, ty, forestCheck)) continue;
      if (isBlocked(tx, ty)) continue;

      const groundY = sampleTerrainY(tx, ty);
      const spRoll = rand();
      const rotY = rand() * Math.PI * 2;

      if (spRoll < 0.12) {
        // Dark conifer spruce embedded in forest
        const sc = 4.6 + rand() * 3.4;
        const col = CONIFER_COLORS[Math.floor(rand() * CONIFER_COLORS.length)].clone();
        col.offsetHSL(0, 0, (rand() - 0.5) * 0.06);
        conifers.push({ x: tx, y: groundY, z: -ty, sx: sc * 0.88, sy: sc * 1.15, sz: sc * 0.88, rotY, col });
        trunks.push({ x: tx, y: groundY, z: -ty, r: 0.36, h: sc * 0.75 });
      } else {
        // Lush broad multi-lobed deciduous canopy (big overlapping crowns -> zero bare ground gaps!)
        const rad = 5.6 + rand() * 3.2;
        const hScale = rad * (0.90 + rand() * 0.32);
        const col = pickDeciduousColor(tx, ty, true);
        const target = rand() > 0.5 ? decA : decB;
        target.push({ x: tx, y: groundY + 1.5, z: -ty, sx: rad, sy: hScale, sz: rad * (0.9 + rand() * 0.2), rotY, col });
        trunks.push({ x: tx, y: groundY, z: -ty, r: 0.40 + rand() * 0.16, h: hScale * 0.62 + 1.4 });
      }

      // Forest undergrowth shrubs filling ground gaps along edges
      if (rand() < 0.16) {
        const sx = tx + (rand() - 0.5) * 5.0;
        const sy = ty + (rand() - 0.5) * 5.0;
        if (!isBlocked(sx, sy)) {
          const col = SHRUB_COLORS[Math.floor(rand() * SHRUB_COLORS.length)].clone();
          const sc = 2.4 + rand() * 1.6;
          shrubs.push({ x: sx, y: sampleTerrainY(sx, sy), z: -sy, sx: sc, sy: sc * 0.85, sz: sc, rotY: rand() * 6.28, col });
        }
      }
    }
  }

  // === 2. LUSH RESIDENTIAL VILLA GARDENS, PARKS, ALLOTMENTS & GREEN VERGES ===
  const gStep = 9.4;
  for (let wy = zb.minY; wy <= zb.maxY; wy += gStep) {
    const rowOff = (Math.floor(wy / gStep) % 2) * (gStep * 0.5);
    for (let wx = zb.minX; wx <= zb.maxX; wx += gStep) {
      const tx = wx + rowOff + (rand() - 0.5) * gStep * 0.78;
      const ty = wy + (rand() - 0.5) * gStep * 0.78;
      if (inPolyList(tx, ty, forestCheck)) continue; // already densely packed!

      const inPark = inPolyList(tx, ty, parkCheck);
      const inRes = inPolyList(tx, ty, resCheck);
      const chance = inPark ? 0.68 : inRes ? 0.48 : 0.16;
      if (rand() > chance) continue;
      if (isBlocked(tx, ty)) continue;

      const groundY = sampleTerrainY(tx, ty);
      const spRoll = rand();
      const rotY = rand() * Math.PI * 2;

      if (spRoll < 0.26) {
        // Lush residential garden hedge / bush
        const col = SHRUB_COLORS[Math.floor(rand() * SHRUB_COLORS.length)].clone();
        const sc = 2.0 + rand() * 1.6;
        shrubs.push({ x: tx, y: groundY, z: -ty, sx: sc, sy: sc * 0.85, sz: sc, rotY, col });
      } else if (spRoll < 0.42) {
        // Ornamental backyard spruce/conifer (very visible in Tiny Prague Kotlářka villas!)
        const sc = 3.5 + rand() * 2.5;
        const col = CONIFER_COLORS[Math.floor(rand() * CONIFER_COLORS.length)].clone();
        conifers.push({ x: tx, y: groundY, z: -ty, sx: sc * 0.82, sy: sc * 1.1, sz: sc * 0.82, rotY, col });
        trunks.push({ x: tx, y: groundY, z: -ty, r: 0.28, h: sc * 0.65 });
      } else if (spRoll < 0.48) {
        // Tall slender columnar poplar
        const sc = 4.4 + rand() * 2.4;
        const col = new THREE.Color("#4e7c2e").offsetHSL((rand() - 0.5) * 0.04, 0, (rand() - 0.5) * 0.08);
        columnars.push({ x: tx, y: groundY, z: -ty, sx: sc * 0.74, sy: sc * 1.15, sz: sc * 0.74, rotY, col });
        trunks.push({ x: tx, y: groundY, z: -ty, r: 0.24, h: sc * 0.6 });
      } else {
        const rad = (inPark ? 4.5 : 3.6) + rand() * 2.4;
        const hScale = rad * (0.92 + rand() * 0.26);
        const col = pickDeciduousColor(tx, ty, false);
        const target = rand() > 0.5 ? decA : decB;
        target.push({ x: tx, y: groundY + 1.2, z: -ty, sx: rad, sy: hScale, sz: rad, rotY, col });
        trunks.push({ x: tx, y: groundY, z: -ty, r: 0.28, h: hScale * 0.6 + 1.1 });
      }
    }
  }

  // === 3. SIGNATURE FIELD-RESEARCH ACCENT TREES (NW Golden-Amber Oak Cluster at Dolní rybník!) ===
  for (const at of mapData.micro?.accentTrees || []) {
    const gy = sampleTerrainY(at.x, at.y);
    const col = at.species === "russet-oak" ? new THREE.Color("#a85d28") : new THREE.Color("#c8922c");
    const r = at.radius || 9.0;
    const h = at.height || 15.0;
    decA.push({ x: at.x, y: gy + 2.0, z: -at.y, sx: r * 0.92, sy: h * 0.72, sz: r * 0.88, rotY: 0.8, col });
    decB.push({ x: at.x + 2.4, y: gy + 1.5, z: -(at.y - 1.8), sx: r * 0.7, sy: h * 0.58, sz: r * 0.7, rotY: 2.4, col: col.clone().offsetHSL(0.015, 0, -0.05) });
    trunks.push({ x: at.x, y: gy, z: -at.y, r: 0.65, h: h * 0.5 });
  }

  // === 3B. DENSE OVERHANGING WOODLAND RING AROUND DOLNÍ MOTOLSKÝ RYBNÍK (R3 — Tiny Prague verified!) ===
  const dolniPond = mapData.landuses.find((l) => l.id === "way/55936409");
  if (dolniPond && dolniPond.pts.length >= 4) {
    let dcx = 0, dcy = 0;
    for (const [px, py] of dolniPond.pts) { dcx += px; dcy += py; }
    dcx /= dolniPond.pts.length;
    dcy /= dolniPond.pts.length;
    for (let i = 0; i < dolniPond.pts.length; i++) {
      const a = dolniPond.pts[i], b = dolniPond.pts[(i + 1) % dolniPond.pts.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const steps = Math.max(1, Math.round(len / 7.5));
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        const bx = a[0] + (b[0] - a[0]) * t;
        const by = a[1] + (b[1] - a[1]) * t;
        const odx = bx - dcx, ody = by - dcy;
        const ol = Math.hypot(odx, ody) || 1;
        // Place tree ~4.5m outside shoreline so lush crown overhangs water cleanly
        const tx = bx + (odx / ol) * (3.8 + rand() * 3.5);
        const ty = by + (ody / ol) * (3.8 + rand() * 3.5);
        if (!pointInPolygon(tx, ty, zonePoly)) continue;
        if (inPolyList(tx, ty, waterCheck)) continue;
        const gy = sampleTerrainY(tx, ty);
        const rad = 5.4 + rand() * 2.8;
        const hScale = rad * (0.95 + rand() * 0.25);
        const col = pickDeciduousColor(tx, ty, true);
        const target = rand() > 0.5 ? decA : decB;
        target.push({ x: tx, y: gy + 1.5, z: -ty, sx: rad, sy: hScale, sz: rad, rotY: rand() * 6.28, col });
        trunks.push({ x: tx, y: gy, z: -ty, r: 0.42, h: hScale * 0.6 + 1.2 });
      }
    }
  }

  // === 4. HŘBITOV KOŠÍŘE COLUMNAR CYPRESSES & PERIMETER OAKS ===
  for (const cem of mapData.landuses.filter((l) => l.kind === "cemetery")) {
    const cbox = polyBBox(cem.pts);
    for (let i = 0; i < 115; i++) {
      const cx = cbox.minX + rand() * (cbox.maxX - cbox.minX);
      const cy = cbox.minY + rand() * (cbox.maxY - cbox.minY);
      if (!pointInPolygon(cx, cy, cem.pts)) continue;
      if (isBlocked(cx, cy, true)) continue;
      const gy = sampleTerrainY(cx, cy);
      if (rand() < 0.78) {
        const sc = 3.2 + rand() * 2.2;
        const col = CYPRESS_COLORS[Math.floor(rand() * CYPRESS_COLORS.length)].clone();
        columnars.push({ x: cx, y: gy, z: -cy, sx: sc * 0.62, sy: sc * 1.15, sz: sc * 0.62, rotY: rand() * 6.28, col });
        trunks.push({ x: cx, y: gy, z: -cy, r: 0.2, h: sc * 0.45 });
      } else {
        const rad = 3.8 + rand() * 2.0;
        const col = pickDeciduousColor(cx, cy, true);
        decA.push({ x: cx, y: gy + 1.5, z: -cy, sx: rad, sy: rad * 1.05, sz: rad, rotY: rand() * 6.28, col });
        trunks.push({ x: cx, y: gy, z: -cy, r: 0.34, h: rad * 0.65 + 1.2 });
      }
    }
  }

  // === 5. SHORELINE GOLDEN-TAN REED BEDS (RÁKOSÍ) AROUND R1 & R2 ===
  const reeds = [];
  for (const rb of mapData.micro?.reedBeds || []) {
    const radRot = (rb.rotDeg * Math.PI) / 180;
    const cosR = Math.cos(radRot), sinR = Math.sin(radRot);
    const count = Math.round(rb.rx * rb.ry * 0.72);
    for (let i = 0; i < count; i++) {
      const a = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand());
      const lx = Math.cos(a) * rb.rx * 0.55 * rr;
      const ly = Math.sin(a) * rb.ry * 0.55 * rr;
      const wx = rb.x + lx * cosR - ly * sinR;
      const wy = rb.y + lx * sinR + ly * cosR;
      const gy = sampleTerrainY(wx, wy);
      const sc = 1.05 + rand() * 0.75;
      const col = new THREE.Color("#b8a862").offsetHSL((rand() - 0.5) * 0.04, (rand() - 0.5) * 0.08, (rand() - 0.5) * 0.12);
      reeds.push({ x: wx, y: gy + 0.1, z: -wy, sx: sc, sy: sc * (0.9 + rand() * 0.45), sz: sc, rotY: rand() * 6.28, col });
    }
  }

  // Build InstancedMeshes (only 7 draw calls total for ~15,000+ dense botanical objects!!)
  const foliageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.foliage.map,
    bumpMap: textures.foliage.bumpMap,
    bumpScale: 0.55,
    roughness: 0.90,
    metalness: 0.0,
    vertexColors: true,
  });

  const trunkMat = new THREE.MeshStandardMaterial({
    color: "#4a3828",
    roughness: 0.95,
    metalness: 0.0,
  });

  const reedMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.0,
    vertexColors: true,
  });

  const dummy = new THREE.Object3D();
  const buildInstanced = (items, geo, mat, castShadow = true, receiveShadow = true) => {
    if (!items.length) return null;
    const mesh = new THREE.InstancedMesh(geo, mat, items.length);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(0, it.rotY || 0, 0);
      dummy.scale.set(it.sx ?? it.r ?? 1, it.sy ?? it.h ?? 1, it.sz ?? it.r ?? 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (it.col) mesh.setColorAt(i, it.col);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    group.add(mesh);
    return mesh;
  };

  buildInstanced(decA, createCauliflowerCanopyGeometry(1), foliageMat, true, true);
  buildInstanced(decB, createCauliflowerCanopyGeometry(2), foliageMat, true, true);
  buildInstanced(conifers, createConiferGeometry(), foliageMat, true, true);
  buildInstanced(columnars, createColumnarTreeGeometry(), foliageMat, true, true);
  buildInstanced(shrubs, createShrubGeometry(), foliageMat, false, true);
  buildInstanced(reeds, createReedTuftGeometry(), reedMat, false, true);

  const trunkGeo = new THREE.CylinderGeometry(0.65, 1.0, 1.0, 5);
  trunkGeo.translate(0, 0.5, 0);
  buildInstanced(trunks, trunkGeo, trunkMat, false, false);

  const totalCount = decA.length + decB.length + conifers.length + columnars.length + shrubs.length + reeds.length;
  return { group, foliageMat, totalCount, treeCount: decA.length + decB.length + conifers.length + columnars.length };
}

/**
 * Helper to create an extruded vertical wall mesh along a polygon with crisp world-meter UVs
 * (1 UV unit = 12 m wide × 12 m tall -> matches our 4-floor 512×512 PBR facade textures!).
 */
function createExtrudedWallsGeometry(pts, yBottom, yTop) {
  const height = Math.max(0.2, yTop - yBottom);
  const n = pts.length;
  const positions = [];
  const normals = [];
  const uvs = [];

  // Ensure CCW winding in world (x, y) -> outward normals in Three.js (x, y_up, -y)
  let signed = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    signed += a[0] * b[1] - b[0] * a[1];
  }
  const ordered = signed < 0 ? [...pts].reverse() : pts;

  let accumU = 0;
  for (let i = 0; i < ordered.length; i++) {
    const a = ordered[i];
    const b = ordered[(i + 1) % ordered.length];
    const edgeLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (edgeLen < 0.15) continue;

    // In Three.js: A = (ax, y, -ay), B = (bx, y, -by)
    const ax = a[0], az = -a[1];
    const bx = b[0], bz = -b[1];
    // Outward normal for CCW in (x, y): (dy, 0, dx) in Three.js
    const nx = (b[1] - a[1]) / edgeLen;
    const nz = (b[0] - a[0]) / edgeLen;

    const u0 = accumU / 12.0;
    const u1 = (accumU + edgeLen) / 12.0;
    const v0 = 0;
    const v1 = height / 12.2;
    accumU += edgeLen;

    // Two CCW outward-facing triangles
    positions.push(
      ax, yBottom, az,
      bx, yBottom, bz,
      bx, yTop, bz,
      ax, yBottom, az,
      bx, yTop, bz,
      ax, yTop, az
    );
    for (let k = 0; k < 6; k++) normals.push(nx, 0, nz);
    uvs.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  return geo;
}

/**
 * Create a flat roof polygon geometry in XZ plane at yTop with meter-scaled UVs.
 */
function createFlatRoofCapGeometry(pts, yTop) {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
  shape.closePath();

  const geo = new THREE.ShapeGeometry(shape);
  // Rotate from XY (x, y) to XZ (x, 0, -y) so +y_world becomes -z_three!
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, yTop, 0);

  const pos = geo.attributes.position;
  const uvs = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uvs[i * 2] = pos.getX(i) / 14.0;
    uvs[i * 2 + 1] = pos.getZ(i) / 14.0;
  }
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  return geo;
}

/**
 * Create a realistic 3D pitched/hipped ridge roof over an arbitrary building polygon!
 * Computes the principal axis (longest wall edge) so rectangular Prague villas get authentic
 * elongated gabled/hipped ridges with eaves overhang instead of pointed tents.
 */
function createPitchedRoofGeometry(pts, yEave, ridgeHeight) {
  let signed = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    signed += a[0] * b[1] - b[0] * a[1];
  }
  const ordered = signed < 0 ? [...pts].reverse() : pts;

  let cx = 0, cy = 0;
  for (const [x, y] of ordered) { cx += x; cy += y; }
  cx /= ordered.length;
  cy /= ordered.length;

  // Principal axis from longest wall edge
  let bestLen = 0, ux = 1, uy = 0;
  for (let i = 0; i < ordered.length; i++) {
    const a = ordered[i], b = ordered[(i + 1) % ordered.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > bestLen) {
      bestLen = l;
      ux = (b[0] - a[0]) / l;
      uy = (b[1] - a[1]) / l;
    }
  }
  const vx = -uy, vy = ux;

  // Measure span along principal axis vs cross axis
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const [x, y] of ordered) {
    const du = (x - cx) * ux + (y - cy) * uy;
    const dv = (x - cx) * vx + (y - cy) * vy;
    if (du < minU) minU = du;
    if (du > maxU) maxU = du;
    if (dv < minV) minV = dv;
    if (dv > maxV) maxV = dv;
  }
  const spanU = maxU - minU;
  const spanV = maxV - minV;
  // Ridge endpoints inset by ~half the narrow width (classic Czech hipped roof!)
  const ridgeHalf = Math.max(0, (spanU - spanV * 0.72) * 0.5);
  const rMidU = (minU + maxU) * 0.5;
  const rMidV = (minV + maxV) * 0.5;
  const r1x = cx + (rMidU - ridgeHalf) * ux + rMidV * vx;
  const r1y = cy + (rMidU - ridgeHalf) * uy + rMidV * vy;
  const r2x = cx + (rMidU + ridgeHalf) * ux + rMidV * vx;
  const r2y = cy + (rMidU + ridgeHalf) * uy + rMidV * vy;

  // Slight eaves overhang (+0.42 m outward from center)
  const eaves = ordered.map(([x, y]) => {
    const dx = x - cx, dy = y - cy;
    const l = Math.hypot(dx, dy) || 1;
    return [x + (dx / l) * 0.42, y + (dy / l) * 0.42];
  });

  const positions = [];
  const uvs = [];
  const yRidge = yEave + ridgeHeight;

  const projectToRidge = (px, py) => {
    if (ridgeHalf < 0.5) return [cx, cy];
    const du = (px - cx) * ux + (py - cy) * uy;
    const clamped = Math.max(rMidU - ridgeHalf, Math.min(rMidU + ridgeHalf, du));
    return [cx + clamped * ux + rMidV * vx, cy + clamped * uy + rMidV * vy];
  };

  for (let i = 0; i < eaves.length; i++) {
    const a = eaves[i];
    const b = eaves[(i + 1) % eaves.length];
    const ra = projectToRidge(a[0], a[1]);
    const rb = projectToRidge(b[0], b[1]);

    const edgeLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const slopeA = Math.hypot(a[0] - ra[0], a[1] - ra[1], ridgeHeight);
    const slopeB = Math.hypot(b[0] - rb[0], b[1] - rb[1], ridgeHeight);

    const ax = a[0], az = -a[1];
    const bx = b[0], bz = -b[1];
    const rax = ra[0], raz = -ra[1];
    const rbx = rb[0], rbz = -rb[1];

    // First slope triangle: a -> b -> rb
    positions.push(ax, yEave, az, bx, yEave, bz, rbx, yRidge, rbz);
    uvs.push(0, 0, edgeLen / 5.5, 0, edgeLen / 5.5, slopeB / 5.5);

    // Second slope triangle if ridge segment has non-zero length: a -> rb -> ra
    if (Math.hypot(rb[0] - ra[0], rb[1] - ra[1]) > 0.1) {
      positions.push(ax, yEave, az, rbx, yRidge, rbz, rax, yRidge, raz);
      uvs.push(0, 0, edgeLen / 5.5, slopeB / 5.5, 0, slopeA / 5.5);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();

  return {
    geo,
    ridge: { x1: r1x, z1: -r1y, x2: r2x, z2: -r2y, y: yRidge, ux, uy, cx, cz: -cy },
  };
}

/**
 * Shared material cache for hyper-detailed buildings + live theme updates (night glowing windows!).
 */
export class BuildingMaterialManager {
  constructor(textures) {
    this.textures = textures;
    this.wallCache = new Map();
    this.roofCache = new Map();
    this.emissiveIntensity = 0;

    this.plinthMat = new THREE.MeshStandardMaterial({
      map: textures.stonePlinth.map,
      bumpMap: textures.stonePlinth.bumpMap,
      bumpScale: 0.45,
      roughness: 0.94,
      metalness: 0.0,
    });
    this.chimneyMat = new THREE.MeshStandardMaterial({ color: "#8c4636", roughness: 0.9 });
    this.parapetMat = new THREE.MeshStandardMaterial({ color: "#4e545c", roughness: 0.78 });
    this.metalMat = new THREE.MeshStandardMaterial({ color: "#68727c", roughness: 0.55, metalness: 0.35 });
    this.redTipMat = new THREE.MeshStandardMaterial({ color: "#d8382c", emissive: "#ff2a1a", emissiveIntensity: 0.3 });
    this.dormerWallMat = new THREE.MeshStandardMaterial({ color: "#eae4d6", roughness: 0.85 });
    this.glassMat = new THREE.MeshStandardMaterial({ color: "#22384c", roughness: 0.25, metalness: 0.4 });
  }

  getWallMaterial(style, wallHex) {
    const key = `${style}_${wallHex}`;
    if (this.wallCache.has(key)) return this.wallCache.get(key);
    const set =
      style === "panelak"
        ? this.textures.panelakWall
        : style === "commercial"
        ? this.textures.commercialWall
        : this.textures.villaWall;
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(wallHex),
      map: set.map,
      bumpMap: set.bumpMap,
      bumpScale: 0.24,
      emissive: new THREE.Color("#ffdca0"),
      emissiveMap: set.emissiveMap,
      emissiveIntensity: this.emissiveIntensity,
      roughness: 0.84,
      metalness: style === "commercial" ? 0.14 : 0.02,
    });
    this.wallCache.set(key, mat);
    return mat;
  }

  getRoofMaterial(pitched, roofHex) {
    const key = `${pitched ? "p" : "f"}_${roofHex}`;
    if (this.roofCache.has(key)) return this.roofCache.get(key);
    const set = pitched ? this.textures.terracottaRoof : this.textures.flatRoof;
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(roofHex),
      map: set.map,
      bumpMap: set.bumpMap,
      bumpScale: pitched ? 0.36 : 0.22,
      roughness: pitched ? 0.82 : 0.90,
      metalness: 0.04,
    });
    this.roofCache.set(key, mat);
    return mat;
  }

  setNightGlow(emissiveIntensity) {
    this.emissiveIntensity = emissiveIntensity;
    for (const mat of this.wallCache.values()) {
      mat.emissiveIntensity = emissiveIntensity;
    }
    this.redTipMat.emissiveIntensity = emissiveIntensity > 0.2 ? 1.4 : 0.3;
  }
}

/**
 * Resolve building metadata + construct its hyper-detailed 3D mesh group on the real sloped terrain!
 */
export function buildSingleBuilding3D(rawB, overrideObj, sampleTerrainY, matMgr) {
  const ov = overrideObj || {};
  const type = ov.type || rawB.type || "yes";
  const levels = ov.levels !== undefined ? Number(ov.levels) : Number(rawB.levels || 2);
  const customName = ov.name !== undefined ? ov.name : rawB.name || "";

  const floorH = type === "panelak" ? 3.05 : type === "school" || type === "civic" ? 3.35 : 3.1;
  const heightM = ov.levels !== undefined ? Math.max(3.0, levels * floorH) : Number(rawB.height || levels * floorH);
  const h = Math.min(54, Math.max(3.4, heightM));

  const hash = hashString(rawB.id);
  let palGroup = type;
  if (!BUILDING_PALETTES[palGroup]) {
    if (levels >= 4 || rawB.flats >= 10) palGroup = "panelak";
    else if (rawB.area < 240 && levels <= 2.5) palGroup = "house";
    else palGroup = "residential";
  }
  const list = BUILDING_PALETTES[palGroup] || BUILDING_PALETTES.residential;
  const baseStyle = list[hash % list.length];

  const wallHex = ov.wallColor || rawB.wallColor || baseStyle.wall;
  const roofHex = ov.roofColor || rawB.roofColor || baseStyle.roof;
  const accentHex = rawB.accentColor || baseStyle.accent;

  const roofMode =
    ov.roofShape ||
    (rawB.roofShape === "flat"
      ? "flat"
      : rawB.roofShape === "pitched" || rawB.roofShape === "gabled" || rawB.roofShape === "hipped"
      ? "pitched"
      : baseStyle.pitched && rawB.area < 750 && levels <= 3.5
      ? "pitched"
      : "flat");
  const pitched = roofMode === "pitched";

  const cornerYs = rawB.pts.map(([x, y]) => sampleTerrainY(x, y));
  const maxCornerY = Math.max(...cornerYs);
  const minCornerY = Math.min(...cornerYs);
  const avgCornerY = cornerYs.reduce((s, v) => s + v, 0) / (cornerYs.length || 1);
  // Realistic Czech hillside terracing: sit partway into the uphill slope rather than perched atop the highest corner
  const baseY = avgCornerY + (maxCornerY - avgCornerY) * 0.42;
  const eaveY = baseY + h;

  const group = new THREE.Group();
  group.userData = { buildingId: rawB.id };

  // 1. Automatic quarry-stone hillside foundation plinth (anchored naturally into slope!)
  const plinthBottom = minCornerY - 1.6;
  const plinthGeo = createExtrudedWallsGeometry(rawB.pts, plinthBottom, baseY + 0.35);
  const plinthMesh = new THREE.Mesh(plinthGeo, matMgr.plinthMat);
  plinthMesh.castShadow = true;
  plinthMesh.receiveShadow = true;
  plinthMesh.userData.buildingId = rawB.id;
  group.add(plinthMesh);

  // 2. Main Textured Facade Walls
  const wallStyle =
    type === "panelak" || levels >= 4
      ? "panelak"
      : type === "commercial" || type === "office" || type === "industrial" || type === "warehouse" || type === "retail"
      ? "commercial"
      : "villa";
  const wallGeo = createExtrudedWallsGeometry(rawB.pts, baseY + 0.3, eaveY);
  const wallMesh = new THREE.Mesh(wallGeo, matMgr.getWallMaterial(wallStyle, wallHex));
  wallMesh.castShadow = true;
  wallMesh.receiveShadow = true;
  wallMesh.userData.buildingId = rawB.id;
  group.add(wallMesh);

  // Accent ground-floor / sockel trim strip for iconic landmarks (Sokolovna, Věžák U Hrušky, Kudrnova 234, Lékárna)
  if (rawB.accentColor && levels >= 2) {
    const bandH = Math.min(3.2, h * 0.22);
    const bandGeo = createExtrudedWallsGeometry(
      rawB.pts.map(([x, y]) => [rawB.cx + (x - rawB.cx) * 1.012, rawB.cy + (y - rawB.cy) * 1.012]),
      baseY + 0.2,
      baseY + bandH
    );
    const bandMesh = new THREE.Mesh(
      bandGeo,
      new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.85 })
    );
    bandMesh.userData.buildingId = rawB.id;
    group.add(bandMesh);
  }

  // 3. Detailed 3D Roof (Pitched Terracotta with Ridge/Dormers/Chimneys OR Flat with Parapet/HVAC/Antennas)
  const roofMat = matMgr.getRoofMaterial(pitched, roofHex);
  const rand = mulberry32(hash ^ 0x51a3);

  if (pitched && rawB.pts.length <= 16) {
    const ridgeH = Math.min(5.2, Math.max(2.1, Math.sqrt(rawB.area) * 0.24));
    const { geo: roofGeo, ridge } = createPitchedRoofGeometry(rawB.pts, eaveY - 0.1, ridgeH);
    const roofMesh = new THREE.Mesh(roofGeo, roofMat);
    roofMesh.castShadow = true;
    roofMesh.receiveShadow = true;
    roofMesh.userData.buildingId = rawB.id;
    group.add(roofMesh);

    // 3D Brick Chimney on pitched residential roofs
    if (rawB.area >= 45) {
      const chim = new THREE.Mesh(new THREE.BoxGeometry(0.85, 2.2, 0.85), matMgr.chimneyMat);
      const t = 0.28 + rand() * 0.44;
      chim.position.set(
        ridge.x1 + (ridge.x2 - ridge.x1) * t + (rand() - 0.5) * 1.2,
        eaveY + ridgeH * 0.72,
        ridge.z1 + (ridge.z2 - ridge.z1) * t + (rand() - 0.5) * 1.2
      );
      chim.castShadow = true;
      group.add(chim);
    }

    // 3D Dormer window (vikýř) on larger Prague villas (adds huge hyper-detail realism up close!)
    if (rawB.area >= 95 && rawB.area < 480) {
      const dm = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.5, 1.6), matMgr.dormerWallMat);
      const side = rand() > 0.5 ? 1 : -1;
      const vx = -ridge.uy * side * 2.1;
      const vy = ridge.ux * side * 2.1;
      dm.position.set(ridge.cx + vx, eaveY + ridgeH * 0.42, ridge.cz - vy);
      dm.rotation.y = Math.atan2(ridge.uy, ridge.ux);
      dm.castShadow = true;
      group.add(dm);

      const dmRoof = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.28, 1.85), roofMat);
      dmRoof.position.set(dm.position.x, dm.position.y + 0.82, dm.position.z);
      dmRoof.rotation.y = dm.rotation.y;
      group.add(dmRoof);
    }
  } else {
    // Flat gravel/bitumen roof cap
    const roofGeo = createFlatRoofCapGeometry(rawB.pts, eaveY);
    const roofMesh = new THREE.Mesh(roofGeo, roofMat);
    roofMesh.castShadow = true;
    roofMesh.receiveShadow = true;
    roofMesh.userData.buildingId = rawB.id;
    group.add(roofMesh);

    // Raised parapet wall rim (atika)
    const rimGeo = createExtrudedWallsGeometry(rawB.pts, eaveY - 0.1, eaveY + 0.65);
    const rimMesh = new THREE.Mesh(rimGeo, matMgr.parapetMat);
    rimMesh.userData.buildingId = rawB.id;
    group.add(rimMesh);

    // Panelák / big building rooftop elevator machine room (strojovna výtahu) + HVAC + TV antenna
    if (levels >= 4 || rawB.area > 220) {
      const elevBox = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.6, 3.6), matMgr.parapetMat);
      elevBox.position.set(rawB.cx + (rand() - 0.5) * 3, eaveY + 1.3, -(rawB.cy + (rand() - 0.5) * 3));
      elevBox.castShadow = true;
      group.add(elevBox);

      const hvac = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.1, 1.8), matMgr.metalMat);
      hvac.position.set(elevBox.position.x + 3.6, eaveY + 0.55, elevBox.position.z - 1.2);
      group.add(hvac);

      if (levels >= 6) {
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 6.2, 4), matMgr.metalMat);
        mast.position.set(elevBox.position.x - 1.2, eaveY + 5.4, elevBox.position.z + 0.8);
        group.add(mast);
        const tip = new THREE.Mesh(new THREE.SphereGeometry(0.26, 6, 6), matMgr.redTipMat);
        tip.position.set(mast.position.x, eaveY + 8.5, mast.position.z);
        group.add(tip);
      }
    }
  }

  return {
    ...rawB,
    raw: rawB,
    displayName: customName,
    effectiveType: type,
    effectiveLevels: levels,
    effectiveHeight: Math.round(heightM * 10) / 10,
    effectiveRoofShape: roofMode,
    wallHex,
    roofHex,
    hasOverride: Object.keys(ov).length > 0,
    baseY,
    eaveY,
    meshGroup: group,
  };
}

/**
 * Build ALL Hyper-Detail 3D Micro-Props:
 *  - Hřbitov Košíře: 700+ instanced 3D gravestones (6 styles) + candles + 4 blue pumps + central cross + ornate brick gate + 3D perimeter wall
 *  - Hřiště u Sokolovny: 4m green fence + 4 tall floodlights + 2 basketball hoops
 *  - Koupaliště Motol: wooden L-pier & west jetty on pilings, 4 parasols, blue trampoline, wooden gazebo
 *  - Plzeňská: RoBiN OIL blue canopy & pylon, OMV canopy, PID glass shelters, 4 animated traffic lights, catenary poles, 3 vintage Trabants
 *  - Prague streetlamps, benches, AlzaBox/Z-Box lockers, colored recycling igloos, playground slides & wayside crosses
 */
export function buildHyperDetailMicroWorld(mapData, sampleTerrainY, pondSurfaceElev) {
  const group = new THREE.Group();
  group.name = "microWorld";
  const rand = mulberry32(99004411);
  const dummy = new THREE.Object3D();

  // Dynamic visual handles updated every frame (night lamp glows, candles, floodlights, traffic lights)
  const nightGlowMaterials = [];
  const trafficLightSets = [];

  // === 1. HŘBITOV KOŠÍŘE: 700+ SCULPTED 3D GRAVESTONES, WALL, GATE, PUMPS & CROSS ===
  const cemeteries = mapData.landuses.filter((l) => l.kind === "cemetery");
  const graveSlots = [[], [], [], [], [], []]; // 6 distinct 3D gravestone styles!
  const candlePositions = [];

  for (const cem of cemeteries) {
    // Extruded cream stucco cemetery perimeter wall with red tile coping
    const wallPts = cem.pts;
    for (let i = 0; i < wallPts.length; i++) {
      const a = wallPts[i], b = wallPts[(i + 1) % wallPts.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1) continue;
      // Leave clean entrance opening near the ornate gate on Weberova!
      const gate = mapData.micro?.cemeteryGate;
      const mx = (a[0] + b[0]) * 0.5, my = (a[1] + b[1]) * 0.5;
      if (gate && Math.hypot(mx - gate.x, my - gate.y) < 6.5) continue;

      const segs = Math.max(1, Math.ceil(len / 12));
      const wallMat = new THREE.MeshStandardMaterial({ color: "#e4dac2", roughness: 0.9 });
      for (let s = 0; s < segs; s++) {
        const t0 = s / segs, t1 = (s + 1) / segs;
        const x0 = a[0] + (b[0] - a[0]) * t0, y0 = a[1] + (b[1] - a[1]) * t0;
        const x1 = a[0] + (b[0] - a[0]) * t1, y1 = a[1] + (b[1] - a[1]) * t1;
        const slen = Math.hypot(x1 - x0, y1 - y0);
        const sy = Math.min(sampleTerrainY(x0, y0), sampleTerrainY(x1, y1));
        const seg = new THREE.Mesh(new THREE.BoxGeometry(slen + 0.15, 2.6, 0.55), wallMat);
        seg.position.set((x0 + x1) * 0.5, sy + 1.0, -((y0 + y1) * 0.5));
        seg.rotation.y = Math.atan2(y1 - y0, x1 - x0);
        seg.castShadow = true;
        seg.receiveShadow = true;
        group.add(seg);
      }
    }

    // Populate 700+ gravestones cleanly inside cemetery rows (excluding NW scattering meadow & paths!)
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of cem.pts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const spanX = maxX - minX, spanY = maxY - minY;
    const midX = minX + spanX * 0.52, midY = minY + spanY * 0.48;

    const shrink = (x, y) => {
      // Keep crisp 4.5m margin inside wall
      const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5;
      const sx = x + (cx - x) * 0.06, sy = y + (cy - y) * 0.06;
      return pointInPolygon(x, y, cem.pts) && pointInPolygon(sx, sy, cem.pts);
    };

    for (let gy = minY + 5; gy < maxY - 5; gy += 4.3) {
      for (let gx = minX + 5; gx < maxX - 5; gx += 3.5) {
        if (!shrink(gx, gy)) continue;
        // Skip NW scattering meadow
        if (gx < minX + spanX * 0.35 && gy > minY + spanY * 0.58) continue;
        // Skip main & secondary gravel cross-paths
        if (Math.abs(gx - midX) < 3.4 || Math.abs(gy - midY) < 3.4) continue;
        const tx = (gx - minX) / spanX;
        const ty = (gy - minY) / spanY;
        if (Math.abs((tx - 0.22) % 0.20) < 0.025 || Math.abs((ty - 0.22) % 0.20) < 0.025) continue;
        // Skip near chapel
        if (Math.hypot(gx - 310, gy - 140) < 12) continue;
        if (rand() < 0.16) continue;

        const jx = gx + (rand() - 0.5) * 0.55;
        const jy = gy + (rand() - 0.5) * 0.55;
        const elevY = sampleTerrainY(jx, jy);
        const typeIdx = Math.floor(rand() * 6);
        graveSlots[typeIdx].push({ x: jx, y: elevY, z: -jy, rotY: (rand() - 0.5) * 0.14 });
        if (rand() < 0.24) {
          candlePositions.push({ x: jx + 0.35, y: elevY + 0.35, z: -(jy - 0.45) });
        }
      }
    }

    // 4 Authentic Prague blue cast-iron cemetery water pumps + central stepped memorial cross
    const pumpMat = new THREE.MeshStandardMaterial({ color: "#2b6fa0", roughness: 0.45, metalness: 0.45 });
    const basinMat = new THREE.MeshStandardMaterial({ color: "#8c8a84", roughness: 0.9 });
    const pumpCoords = [
      [minX + spanX * 0.36, minY + spanY * 0.48],
      [minX + spanX * 0.68, minY + spanY * 0.48],
      [midX, minY + spanY * 0.26],
      [midX, minY + spanY * 0.72],
    ];
    for (const [px, py] of pumpCoords) {
      if (!pointInPolygon(px, py, cem.pts)) continue;
      const ey = sampleTerrainY(px, py);
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 1.35, 6), pumpMat);
      col.position.set(px, ey + 0.68, -py);
      col.castShadow = true;
      group.add(col);
      const basin = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.38, 0.75), basinMat);
      basin.position.set(px + 0.35, ey + 0.19, -py);
      group.add(basin);
    }

    // Central stepped stone memorial cross
    const crossY = sampleTerrainY(midX, midY);
    const stoneMat = new THREE.MeshStandardMaterial({ color: "#cfc8b8", roughness: 0.88 });
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.9, 2.2), stoneMat);
    plinth.position.set(midX, crossY + 0.45, -midY);
    plinth.castShadow = true;
    group.add(plinth);
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.42, 4.6, 0.42), stoneMat);
    shaft.position.set(midX, crossY + 3.0, -midY);
    shaft.castShadow = true;
    group.add(shaft);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.36, 0.36), stoneMat);
    arm.position.set(midX, crossY + 4.3, -midY);
    arm.castShadow = true;
    group.add(arm);
  }

  // Create 6 detailed 3D gravestone geometries + InstancedMeshes!
  const graveDefs = [
    // 0: Black polished granite headstone + horizontal ledger slab
    {
      geo: mergeGeometriesSimple([
        new THREE.BoxGeometry(1.3, 0.28, 2.0).translate(0, 0.14, 0),
        new THREE.BoxGeometry(1.05, 1.35, 0.22).translate(0, 0.85, -0.78),
      ]),
      mat: new THREE.MeshStandardMaterial({ color: "#22262c", roughness: 0.28, metalness: 0.25 }),
    },
    // 1: Grey granite upright cross monument
    {
      geo: mergeGeometriesSimple([
        new THREE.BoxGeometry(1.25, 0.24, 1.9).translate(0, 0.12, 0),
        new THREE.BoxGeometry(0.28, 1.55, 0.24).translate(0, 0.92, -0.7),
        new THREE.BoxGeometry(0.88, 0.24, 0.22).translate(0, 1.32, -0.7),
      ]),
      mat: new THREE.MeshStandardMaterial({ color: "#8e9296", roughness: 0.78 }),
    },
    // 2: Wide double family tomb with raised coping
    {
      geo: mergeGeometriesSimple([
        new THREE.BoxGeometry(2.2, 0.35, 2.2).translate(0, 0.18, 0),
        new THREE.BoxGeometry(1.85, 1.48, 0.28).translate(0, 1.0, -0.82),
      ]),
      mat: new THREE.MeshStandardMaterial({ color: "#52565c", roughness: 0.55 }),
    },
    // 3: Historic 19th-century sandstone obelisk
    {
      geo: mergeGeometriesSimple([
        new THREE.BoxGeometry(1.1, 0.45, 1.1).translate(0, 0.22, 0),
        new THREE.ConeGeometry(0.36, 1.85, 4).translate(0, 1.35, 0),
      ]),
      mat: new THREE.MeshStandardMaterial({ color: "#b6a688", roughness: 0.92 }),
    },
    // 4: Red granite urn plot
    {
      geo: mergeGeometriesSimple([
        new THREE.BoxGeometry(0.95, 0.24, 1.2).translate(0, 0.12, 0),
        new THREE.BoxGeometry(0.75, 0.85, 0.22).translate(0, 0.62, -0.42),
      ]),
      mat: new THREE.MeshStandardMaterial({ color: "#6c3632", roughness: 0.38, metalness: 0.18 }),
    },
    // 5: White marble arched memorial
    {
      geo: mergeGeometriesSimple([
        new THREE.BoxGeometry(1.2, 0.24, 1.85).translate(0, 0.12, 0),
        new THREE.BoxGeometry(0.95, 1.25, 0.22).translate(0, 0.82, -0.72),
      ]),
      mat: new THREE.MeshStandardMaterial({ color: "#e4e0d8", roughness: 0.58 }),
    },
  ];

  for (let i = 0; i < 6; i++) {
    const slots = graveSlots[i];
    if (!slots.length) continue;
    const im = new THREE.InstancedMesh(graveDefs[i].geo, graveDefs[i].mat, slots.length);
    im.castShadow = true;
    im.receiveShadow = true;
    for (let j = 0; j < slots.length; j++) {
      const s = slots[j];
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(0, s.rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      im.setMatrixAt(j, dummy.matrix);
    }
    im.instanceMatrix.needsUpdate = true;
    group.add(im);
  }

  // Flickering warm cemetery night candles
  if (candlePositions.length) {
    const candleMat = new THREE.MeshStandardMaterial({
      color: "#ffbe48",
      emissive: "#ff9e24",
      emissiveIntensity: 0,
    });
    nightGlowMaterials.push({ mat: candleMat, day: 0, dusk: 1.6, night: 2.6 });
    const cm = new THREE.InstancedMesh(new THREE.SphereGeometry(0.14, 5, 5), candleMat, candlePositions.length);
    for (let i = 0; i < candlePositions.length; i++) {
      const cp = candlePositions[i];
      dummy.position.set(cp.x, cp.y, cp.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1.2, 1);
      dummy.updateMatrix();
      cm.setMatrixAt(i, dummy.matrix);
    }
    cm.instanceMatrix.needsUpdate = true;
    group.add(cm);
  }

  // Ornate Wrought-Iron Entrance Gate of Hřbitov Košíře with Red-Brick Pillars
  const gate = mapData.micro?.cemeteryGate;
  if (gate) {
    const gy = sampleTerrainY(gate.x, gate.y);
    const brickMat = new THREE.MeshStandardMaterial({ color: "#8c3d2e", roughness: 0.9 });
    const capMat = new THREE.MeshStandardMaterial({ color: "#b6b4ac", roughness: 0.85 });
    const ironMat = new THREE.MeshStandardMaterial({ color: "#1e2226", roughness: 0.5, metalness: 0.7 });
    for (const sgn of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.85, 3.6, 0.85), brickMat);
      p.position.set(gate.x + sgn * 2.5, gy + 1.8, -gate.y);
      p.castShadow = true;
      group.add(p);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.3, 1.05), capMat);
      cap.position.set(p.position.x, gy + 3.7, p.position.z);
      group.add(cap);
    }
    const arch = new THREE.Mesh(new THREE.TorusGeometry(2.5, 0.1, 6, 16, Math.PI), ironMat);
    arch.position.set(gate.x, gy + 3.2, -gate.y);
    group.add(arch);
    for (let bx = -2.0; bx <= 2.0; bx += 0.45) {
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.9, 4), ironMat);
      bar.position.set(gate.x + bx, gy + 1.5, -gate.y);
      group.add(bar);
    }
  }

  // === 2. HŘIŠTĚ U SOKOLOVNY & HOMOLKA FENCE, 4 FLOODLIGHTS & BASKETBALL HOOPS ===
  const fenceMat = new THREE.MeshStandardMaterial({
    color: "#225838",
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
    roughness: 0.8,
  });
  const poleMat = new THREE.MeshStandardMaterial({ color: "#4e565e", roughness: 0.6, metalness: 0.5 });
  const floodLampMat = new THREE.MeshStandardMaterial({ color: "#eef6ff", emissive: "#fff2cc", emissiveIntensity: 0 });
  nightGlowMaterials.push({ mat: floodLampMat, day: 0, dusk: 2.2, night: 3.4 });

  for (const sp of mapData.landuses.filter((l) => l.kind === "sports" && l.fenced)) {
    const pts = sp.pts;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const segs = Math.max(2, Math.ceil(len / 8));
      const fPos = [];
      for (let s = 0; s < segs; s++) {
        const t0 = s / segs, t1 = (s + 1) / segs;
        const x0 = a[0] + (b[0] - a[0]) * t0, y0 = a[1] + (b[1] - a[1]) * t0;
        const x1 = a[0] + (b[0] - a[0]) * t1, y1 = a[1] + (b[1] - a[1]) * t1;
        const e0 = sampleTerrainY(x0, y0) + 0.15;
        const e1 = sampleTerrainY(x1, y1) + 0.15;
        fPos.push(
          x0, e0, -y0, x1, e1, -y1, x1, e1 + 3.8, -y1,
          x0, e0, -y0, x1, e1 + 3.8, -y1, x0, e0 + 3.8, -y0
        );
      }
      const fGeo = new THREE.BufferGeometry();
      fGeo.setAttribute("position", new THREE.Float32BufferAttribute(fPos, 3));
      fGeo.computeVertexNormals();
      const wall = new THREE.Mesh(fGeo, fenceMat);
      group.add(wall);

      if (sp.floodlights) {
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 9.5, 5), poleMat);
        const my = sampleTerrainY(a[0], a[1]);
        mast.position.set(a[0], my + 4.75, -a[1]);
        mast.castShadow = true;
        group.add(mast);
        const head = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.45, 0.45), floodLampMat);
        head.position.set(a[0], my + 9.6, -a[1]);
        group.add(head);
      }
    }
    // Two basketball hoops on Sokolovna pitch
    if (sp.floodlights && pts.length >= 4) {
      const boardMat = new THREE.MeshStandardMaterial({ color: "#f6f6f2", roughness: 0.4 });
      const rimMat = new THREE.MeshStandardMaterial({ color: "#e65224", roughness: 0.5 });
      const pairs = [
        [(pts[0][0] + pts[3][0]) * 0.5, (pts[0][1] + pts[3][1]) * 0.5],
        [(pts[1][0] + pts[2][0]) * 0.5, (pts[1][1] + pts[2][1]) * 0.5],
      ];
      for (const [hx, hy] of pairs) {
        const ey = sampleTerrainY(hx, hy);
        const p = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 3.4, 5), poleMat);
        p.position.set(hx, ey + 1.7, -hy);
        group.add(p);
        const bb = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.15, 1.75), boardMat);
        bb.position.set(hx, ey + 3.3, -hy);
        group.add(bb);
        const rim = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.04, 5, 10), rimMat);
        rim.rotation.x = Math.PI / 2;
        rim.position.set(hx, ey + 3.05, -hy);
        group.add(rim);
      }
    }
  }

  // === 3. KOUPALIŠTĚ MOTOL: WOODEN L-PIER, WEST JETTY, PARASOLS, BLUE TRAMPOLINE & GAZEBO ===
  const woodMat = new THREE.MeshStandardMaterial({ color: "#9c886c", roughness: 0.92 });
  const r2WaterY = pondSurfaceElev.get("way/55936410") ?? sampleTerrainY(-600, -250);
  for (const pr of mapData.micro?.piers || []) {
    const sgn = pr.dir === "e" ? 1 : -1;
    const len = pr.len;
    const deck = new THREE.Mesh(new THREE.BoxGeometry(len, 0.25, 2.3), woodMat);
    deck.position.set(pr.x + sgn * len * 0.5, r2WaterY + 0.45, -pr.y);
    deck.castShadow = true;
    deck.receiveShadow = true;
    group.add(deck);
    // L-shaped tip for east pier (verified Tiny Prague step_10!)
    if (pr.dir === "w") {
      const tip = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.25, 5.2), woodMat);
      tip.position.set(pr.x - len, r2WaterY + 0.45, -(pr.y + 1.8));
      tip.castShadow = true;
      group.add(tip);
    }
    // Pilings
    for (let px = 0; px <= len; px += 3.5) {
      for (const pz of [-0.9, 0.9]) {
        const pile = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 1.4, 5), woodMat);
        pile.position.set(pr.x + sgn * px, r2WaterY - 0.15, -(pr.y + pz));
        group.add(pile);
      }
    }
  }

  const kp = mapData.micro?.koupalisteProps || {};
  if (kp.trampoline) {
    const ty = sampleTerrainY(kp.trampoline.x, kp.trampoline.y);
    const frame = new THREE.Mesh(
      new THREE.CylinderGeometry(1.9, 1.9, 0.65, 14),
      new THREE.MeshStandardMaterial({ color: "#1c5ca8", roughness: 0.6 })
    );
    frame.position.set(kp.trampoline.x, ty + 0.35, -kp.trampoline.y);
    frame.castShadow = true;
    group.add(frame);
    const mat = new THREE.Mesh(
      new THREE.CylinderGeometry(1.55, 1.55, 0.72, 14),
      new THREE.MeshStandardMaterial({ color: "#1e2228", roughness: 0.9 })
    );
    mat.position.set(kp.trampoline.x, ty + 0.38, -kp.trampoline.y);
    group.add(mat);
  }
  if (kp.gazebo) {
    const gy = sampleTerrainY(kp.gazebo.x, kp.gazebo.y);
    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(3.2, 1.8, 6),
      new THREE.MeshStandardMaterial({ color: "#8e4a32", roughness: 0.85 })
    );
    roof.position.set(kp.gazebo.x, gy + 3.2, -kp.gazebo.y);
    roof.castShadow = true;
    group.add(roof);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 2.4, 5), woodMat);
      post.position.set(kp.gazebo.x + Math.cos(a) * 2.2, gy + 1.2, -(kp.gazebo.y + Math.sin(a) * 2.2));
      group.add(post);
    }
  }
  for (const ps of kp.parasols || []) {
    const py = sampleTerrainY(ps.x, ps.y);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.3, 4), poleMat);
    pole.position.set(ps.x, py + 1.15, -ps.y);
    group.add(pole);
    const top = new THREE.Mesh(
      new THREE.ConeGeometry(1.45, 0.55, 8),
      new THREE.MeshStandardMaterial({ color: ps.color, roughness: 0.75 })
    );
    top.position.set(ps.x, py + 2.35, -ps.y);
    top.castShadow = true;
    group.add(top);
  }

  // === 4. PLZEŇSKÁ FUEL CANOPIES (RoBiN OIL + OMV), PID SHELTERS, TRAFFIC LIGHTS & 3 TRABANTS ===
  for (const fs of mapData.micro?.fuelStations || []) {
    const fy = sampleTerrainY(fs.x, fs.y);
    const isRobin = fs.brand === "robin";
    const canopyMat = new THREE.MeshStandardMaterial({
      color: isRobin ? "#1a56b8" : "#188868",
      roughness: 0.45,
      metalness: 0.2,
    });
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(16, 1.0, 9.5), canopyMat);
    canopy.position.set(fs.x, fy + 5.2, -fs.y);
    canopy.castShadow = true;
    group.add(canopy);
    for (const dx of [-5.2, 5.2]) {
      for (const dz of [-2.8, 2.8]) {
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.55, 5.0, 0.55), new THREE.MeshStandardMaterial({ color: "#e6e8ec" }));
        col.position.set(fs.x + dx, fy + 2.5, -(fs.y + dz));
        col.castShadow = true;
        group.add(col);
      }
    }
    const totem = new THREE.Mesh(new THREE.BoxGeometry(1.4, 7.6, 0.55), canopyMat);
    totem.position.set(fs.x - 10.5, fy + 3.8, -(fs.y - 4.0));
    totem.castShadow = true;
    group.add(totem);
  }

  // PID glass tram & bus stop shelters
  const shelterFrame = new THREE.MeshStandardMaterial({ color: "#30363e", roughness: 0.5, metalness: 0.4 });
  const shelterGlass = new THREE.MeshStandardMaterial({ color: "#a4cde2", transparent: true, opacity: 0.42, roughness: 0.15 });
  const shelterRoofMat = new THREE.MeshStandardMaterial({ color: "#2a64a4", roughness: 0.5 });
  const stops = [
    ...(mapData.micro?.tramStops || []).map((s) => ({ ...s, shelter: true })),
    ...(mapData.micro?.busStops || []).filter((s) => s.shelter),
  ];
  for (const st of stops) {
    const sy = sampleTerrainY(st.x, st.y);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.18, 1.6), shelterRoofMat);
    roof.position.set(st.x, sy + 2.55, -st.y);
    roof.castShadow = true;
    group.add(roof);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(4.0, 2.2, 0.1), shelterGlass);
    glass.position.set(st.x, sy + 1.3, -(st.y + 0.7));
    group.add(glass);
    for (const dx of [-1.95, 1.95]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.5, 0.12), shelterFrame);
      post.position.set(st.x + dx, sy + 1.25, -(st.y + 0.7));
      group.add(post);
    }
  }

  // 4 Animated Traffic Lights on Plzeňská
  for (const tl of mapData.micro?.trafficLights || []) {
    const ty = sampleTerrainY(tl.x, tl.y);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 5.2, 5), poleMat);
    post.position.set(tl.x, ty + 2.6, -tl.y);
    post.castShadow = true;
    group.add(post);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.25, 0.45), shelterFrame);
    box.position.set(tl.x, ty + 4.7, -tl.y);
    group.add(box);
    const redMat = new THREE.MeshStandardMaterial({ color: "#ff2a22", emissive: "#ff2a22", emissiveIntensity: 1.5 });
    const greenMat = new THREE.MeshStandardMaterial({ color: "#22e064", emissive: "#22e064", emissiveIntensity: 0.1 });
    const rLamp = new THREE.Mesh(new THREE.SphereGeometry(0.15, 6, 6), redMat);
    rLamp.position.set(tl.x, ty + 5.02, -tl.y + 0.22);
    const gLamp = new THREE.Mesh(new THREE.SphereGeometry(0.15, 6, 6), greenMat);
    gLamp.position.set(tl.x, ty + 4.42, -tl.y + 0.22);
    group.add(rLamp, gLamp);
    trafficLightSets.push({ redMat, greenMat, phase: rand() * 12 });
  }

  // 3 Iconic Vintage Trabants outside Trabant muzeum Praha Motol
  for (const td of mapData.micro?.trabantDisplay || []) {
    const ty = sampleTerrainY(td.x, td.y);
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(3.5, 0.75, 1.5),
      new THREE.MeshStandardMaterial({ color: td.color, roughness: 0.45 })
    );
    body.position.set(td.x, ty + 0.52, -td.y);
    body.rotation.y = 0.14;
    body.castShadow = true;
    group.add(body);
    const cab = new THREE.Mesh(
      new THREE.BoxGeometry(1.9, 0.62, 1.32),
      new THREE.MeshStandardMaterial({ color: "#f6f4ec", roughness: 0.4 })
    );
    cab.position.set(td.x - 0.1, ty + 1.15, -td.y);
    cab.rotation.y = 0.14;
    group.add(cab);
  }

  // === 5. INSTANCED URBAN FURNITURE: STREETLAMPS, RECYCLING IGLOOS, PARCEL LOCKERS & BENCHES ===
  const lampPts = [];
  for (const r of mapData.roads) {
    if (r.kind !== "primary" && r.kind !== "secondary" && r.kind !== "tertiary" && r.kind !== "residential") continue;
    const step = r.kind === "primary" ? 36 : 46;
    let acc = 12;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i], b = r.pts[i + 1];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l < 1) continue;
      const nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l;
      const off = r.kind === "primary" ? 8.8 : r.kind === "secondary" ? 6.0 : 3.8;
      while (acc < l) {
        const t = acc / l;
        const lx = a[0] + (b[0] - a[0]) * t + nx * off;
        const ly = a[1] + (b[1] - a[1]) * t + ny * off;
        if (pointInPolygon(lx, ly, mapData.zone)) {
          lampPts.push({ x: lx, y: sampleTerrainY(lx, ly), z: -ly });
        }
        acc += step;
      }
      acc -= l;
    }
  }
  if (lampPts.length) {
    const lpGeo = new THREE.CylinderGeometry(0.08, 0.12, 6.2, 5).translate(0, 3.1, 0);
    const lpMesh = new THREE.InstancedMesh(lpGeo, poleMat, lampPts.length);
    const headMat = new THREE.MeshStandardMaterial({ color: "#ffebb8", emissive: "#ffd278", emissiveIntensity: 0 });
    nightGlowMaterials.push({ mat: headMat, day: 0, dusk: 1.8, night: 3.0 });
    const headMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(0.28, 6, 6), headMat, lampPts.length);
    for (let i = 0; i < lampPts.length; i++) {
      const p = lampPts[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      lpMesh.setMatrixAt(i, dummy.matrix);
      dummy.position.set(p.x, p.y + 6.2, p.z);
      dummy.updateMatrix();
      headMesh.setMatrixAt(i, dummy.matrix);
    }
    lpMesh.instanceMatrix.needsUpdate = true;
    headMesh.instanceMatrix.needsUpdate = true;
    group.add(lpMesh, headMesh);
  }

  // Colored Czech Recycling Igloos (blue paper, yellow plastic, green glass!)
  const recColors = [new THREE.Color("#2664b8"), new THREE.Color("#e2ba28"), new THREE.Color("#2a8a48")];
  const recPts = mapData.micro?.recycling || [];
  if (recPts.length) {
    const iglooGeo = new THREE.CylinderGeometry(0.55, 0.72, 1.5, 7).translate(0, 0.75, 0);
    const iglooMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45 });
    const im = new THREE.InstancedMesh(iglooGeo, iglooMat, recPts.length * 3);
    im.castShadow = true;
    let idx = 0;
    for (const rc of recPts) {
      const ey = sampleTerrainY(rc.x, rc.y);
      for (let b = 0; b < 3; b++) {
        dummy.position.set(rc.x + (b - 1) * 1.5, ey, -rc.y);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        im.setMatrixAt(idx, dummy.matrix);
        im.setColorAt(idx, recColors[b]);
        idx++;
      }
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    group.add(im);
  }

  // AlzaBox / Z-Box parcel lockers
  const lockerMat = new THREE.MeshStandardMaterial({ color: "#34a456", roughness: 0.5 });
  for (const lk of mapData.micro?.parcelLockers || []) {
    const ly = sampleTerrainY(lk.x, lk.y);
    const box = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.0, 0.9), lockerMat);
    box.position.set(lk.x, ly + 1.0, -lk.y);
    box.castShadow = true;
    group.add(box);
  }

  return { group, nightGlowMaterials, trafficLightSets, gravestoneCount: graveSlots.reduce((s, a) => s + a.length, 0) };
}
