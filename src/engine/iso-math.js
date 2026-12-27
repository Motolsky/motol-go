/**
 * Exact coordinate transforms between WGS84 GPS (lat, lon), local meter plane (x, y),
 * and fixed SimCity 3000/4 2:1 isometric projection (ix, iy).
 */

export const ISO_ROTATION_DEG = 24;
const RAD = (ISO_ROTATION_DEG * Math.PI) / 180;
const COS_R = Math.cos(RAD);
const SIN_R = Math.sin(RAD);
const ISO_Y_SCALE = 0.52; // Classic SimCity 2:1 isometric foreshortening

export function gpsToMeters(lat, lon, meta) {
  return {
    x: (lon - meta.originLon) * meta.kx,
    y: (lat - meta.originLat) * meta.ky,
  };
}

export function metersToGps(x, y, meta) {
  return {
    lat: meta.originLat + y / meta.ky,
    lon: meta.originLon + x / meta.kx,
  };
}

/**
 * Convert local meters (x=East, y=North, z=Up) to isometric world units (ix, iy).
 * Positive ix = right, positive iy = down (screen space direction).
 */
export function worldToIso(x, y, z = 0) {
  const rx = x * COS_R - y * SIN_R;
  const ry = x * SIN_R + y * COS_R;
  return {
    ix: rx,
    iy: -ry * ISO_Y_SCALE - z * 0.92,
  };
}

/**
 * Exact inverse of worldToIso for ground plane (z = 0).
 */
export function isoToWorld(ix, iy) {
  const rx = ix;
  const ry = -iy / ISO_Y_SCALE;
  return {
    x: rx * COS_R + ry * SIN_R,
    y: -rx * SIN_R + ry * COS_R,
  };
}

export const ELEV_VISUAL_SCALE = 0.68;

/**
 * Fast bilinear sampler over the ČÚZK DMR 5G LiDAR elevation grid stored in osm-map.json.
 * Returns both true sea-level altitude (m n. m.) and visual Z offset for 2:1 isometric relief.
 */
export class ElevationField {
  constructor(grid) {
    this.enabled = Boolean(grid && grid.vals && grid.cols && grid.rows);
    if (!this.enabled) {
      this.minElev = 260;
      this.maxElev = 260;
      this.refElev = 260;
      return;
    }
    this.minX = grid.minX;
    this.maxX = grid.maxX;
    this.minY = grid.minY;
    this.maxY = grid.maxY;
    this.cols = grid.cols;
    this.rows = grid.rows;
    this.baseElev = grid.baseElev;
    this.minElev = grid.minElev;
    this.maxElev = grid.maxElev;
    this.refElev = grid.minElev;
    this.vals = grid.vals;
    this.invSpanX = (this.cols - 1) / (this.maxX - this.minX);
    this.invSpanY = (this.rows - 1) / (this.maxY - this.minY);
  }

  /** True altitude in meters above sea level (m n. m.) at local meter coords (x, y). */
  sampleMeters(x, y) {
    if (!this.enabled) return 260;
    const fx = (x - this.minX) * this.invSpanX;
    const fy = (y - this.minY) * this.invSpanY;
    const cx = Math.max(0, Math.min(this.cols - 1.001, fx));
    const cy = Math.max(0, Math.min(this.rows - 1.001, fy));
    const x0 = cx | 0;
    const y0 = cy | 0;
    const x1 = x0 + 1 < this.cols ? x0 + 1 : x0;
    const y1 = y0 + 1 < this.rows ? y0 + 1 : y0;
    const tx = cx - x0;
    const ty = cy - y0;
    const row0 = y0 * this.cols;
    const row1 = y1 * this.cols;
    const v00 = this.vals[row0 + x0];
    const v10 = this.vals[row0 + x1];
    const v01 = this.vals[row1 + x0];
    const v11 = this.vals[row1 + x1];
    const a = v00 + (v10 - v00) * tx;
    const b = v01 + (v11 - v01) * tx;
    return this.baseElev + (a + (b - a) * ty) * 0.1;
  }

  /** Visual Z lift in world meters for worldToIso(x, y, z). */
  sampleZ(x, y) {
    if (!this.enabled) return 0;
    return (this.sampleMeters(x, y) - this.refElev) * ELEV_VISUAL_SCALE;
  }

  /** Approximate surface gradient (dz/dx, dz/dy) in real meters per meter for hillshading. */
  sampleSlope(x, y) {
    if (!this.enabled) return { dx: 0, dy: 0 };
    const step = 12;
    const dx = (this.sampleMeters(x + step, y) - this.sampleMeters(x - step, y)) / (2 * step);
    const dy = (this.sampleMeters(x, y + step) - this.sampleMeters(x, y - step)) / (2 * step);
    return { dx, dy };
  }

  /** Project world (x, y) onto the 3D terrain surface (+ optional height offset extraZ). */
  worldToIso(x, y, extraZ = 0) {
    return worldToIso(x, y, this.sampleZ(x, y) + extraZ);
  }

  /** Iterative inverse projection from screen iso (ix, iy) back onto the 3D sloped terrain (x, y). */
  isoToWorld(ix, iy) {
    let w = isoToWorld(ix, iy);
    if (!this.enabled) return w;
    for (let i = 0; i < 4; i++) {
      const z = this.sampleZ(w.x, w.y);
      w = isoToWorld(ix, iy + z * 0.92);
    }
    return w;
  }
}

/**
 * Compute camera-facing depth scalar (larger = closer to viewer = drawn later).
 */
export function worldDepth(x, y) {
  const ry = x * SIN_R + y * COS_R;
  return -ry;
}

export function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const intersect =
      yi > y !== yj > y &&
      x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  if (dx === 0 && dy === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(
    0,
    Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))
  );
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Deterministic fast hash for repeatable building palettes & tree placement.
 */
export function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
