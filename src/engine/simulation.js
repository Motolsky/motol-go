/**
 * Motol GPS — Living City Simulation (V0.5.0)
 * GTA-style dynamic traffic & residents across the real Prague-Motol road & footpath network:
 *  - Right-hand Czech traffic graph (Plzeňská, Kudrnova, Weberova, Brdlíkova, Hennerova, U Hrušky, etc.)
 *  - ~44 dynamic vehicles: Czech sedans/combis, white delivery vans, red-white Prague MHD city buses
 *    (pausing at real bus stops!), yellow taxis, ambulance, and vintage Trabants
 *  - Realistic curb parking / unparking cycle on residential streets + car-following spacing + night lights
 *  - ~115 true 1:1 scale animated residents: sidewalk walkers, dog walkers with animated dogs on leashes,
 *    park joggers, respectful Hřbitov Košíře visitors, Sokolovna sports players with ball, and Koupaliště beachgoers
 */

import { pointInPolygon, mulberry32, worldToIso } from "./iso-math.js";

const ROAD_SPEEDS = {
  primary: 13.5,
  secondary: 9.5,
  tertiary: 8.0,
  residential: 5.2,
};

const LANE_OFFSETS = {
  primary: 2.3,
  secondary: 1.55,
  tertiary: 1.3,
  residential: 0.95,
};

const CAR_COLORS = [
  { body: "#d4d8dc", roof: "#e6eaee" }, // silver Škoda
  { body: "#3c4652", roof: "#4e5a68" }, // graphite
  { body: "#2c4c78", roof: "#3a5e90" }, // navy blue
  { body: "#a8342c", roof: "#c2443a" }, // burgundy red
  { body: "#eceae2", roof: "#f6f5f0" }, // pearl white
  { body: "#546858", roof: "#687c6c" }, // dark sage
  { body: "#b89a64", roof: "#cca874" }, // champagne
  { body: "#262c32", roof: "#384048" }, // black
  { body: "#3c7288", roof: "#4c869c" }, // petrol blue
  { body: "#8c4a38", roof: "#a45c48" }, // copper
];

const PED_OUTFITS = [
  { coat: "#324c6e", pants: "#242c36", hair: "#4a3624" }, // navy jacket
  { coat: "#5a6e4c", pants: "#2e3238", hair: "#2a221c" }, // olive parka
  { coat: "#c4a882", pants: "#384454", hair: "#785432" }, // beige trench
  { coat: "#9c3834", pants: "#242830", hair: "#32261e" }, // burgundy coat
  { coat: "#386e7c", pants: "#2a3038", hair: "#c49a52" }, // teal jacket
  { coat: "#484c54", pants: "#22262c", hair: "#8c8880" }, // charcoal + grey hair
  { coat: "#d4843a", pants: "#2c3848", hair: "#3c2a1e" }, // ochre/amber hoodie
  { coat: "#7c5274", pants: "#282c36", hair: "#5a3c28" }, // plum coat
  { coat: "#d8dce0", pants: "#34445c", hair: "#28221e" }, // white shirt + jeans
];

const JOGGER_OUTFITS = [
  { coat: "#e85c34", pants: "#1e242c", hair: "#38281c" },
  { coat: "#2ca89a", pants: "#20262e", hair: "#6c4c2c" },
  { coat: "#d8c436", pants: "#1c2228", hair: "#26201a" },
  { coat: "#3e78d4", pants: "#222830", hair: "#4e3824" },
];

const CEMETERY_OUTFITS = [
  { coat: "#2c3036", pants: "#1c2024", hair: "#68645e" },
  { coat: "#3e3a38", pants: "#242428", hair: "#3c322a" },
  { coat: "#303a48", pants: "#20242c", hair: "#88847e" },
  { coat: "#4a4642", pants: "#28282c", hair: "#4a3a2c" },
];

const DOG_COLORS = ["#b8844c", "#423428", "#d8ccb6", "#7a5234", "#282624"];

export class MotolLivingWorld {
  constructor(mapData, elevField) {
    this.mapData = mapData;
    this.elev = elevField;
    this.rand = mulberry32(50071435);

    this.busStops = mapData.micro?.busStops || [];
    this.tramStops = mapData.micro?.tramStops || [];

    this.roadGraph = this._buildRoadGraph();
    this.walkGraph = this._buildWalkGraph();

    this.vehicles = this._spawnVehicles();
    this.pedestrians = this._spawnPedestrians();
    this.courtBalls = this._initCourtBalls();
    this.time = 0;
  }

  _buildRoadGraph() {
    const nodes = [];
    const nodeBuckets = new Map();
    const SNAP = 6.5;

    const getOrCreateNode = (x, y) => {
      const gx = Math.round(x / SNAP);
      const gy = Math.round(y / SNAP);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const arr = nodeBuckets.get(`${gx + dx},${gy + dy}`);
          if (!arr) continue;
          for (const idx of arr) {
            const n = nodes[idx];
            if (Math.hypot(n.x - x, n.y - y) <= SNAP) return idx;
          }
        }
      }
      const idx = nodes.length;
      nodes.push({ x, y, out: [] });
      const key = `${gx},${gy}`;
      if (!nodeBuckets.has(key)) nodeBuckets.set(key, []);
      nodeBuckets.get(key).push(idx);
      return idx;
    };

    const edges = [];
    const zone = this.mapData.zone;

    for (const r of this.mapData.roads) {
      if (!ROAD_SPEEDS[r.kind]) continue;
      if (r.pts.length < 2) continue;

      for (let i = 0; i < r.pts.length - 1; i++) {
        const p1 = r.pts[i];
        const p2 = r.pts[i + 1];
        const midX = (p1[0] + p2[0]) * 0.5;
        const midY = (p1[1] + p2[1]) * 0.5;
        if (!pointInPolygon(midX, midY, zone)) continue;
        const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
        if (len < 3.5) continue;

        const a = getOrCreateNode(p1[0], p1[1]);
        const b = getOrCreateNode(p2[0], p2[1]);
        if (a === b) continue;

        const addDir = (from, to) => {
          const na = nodes[from];
          const nb = nodes[to];
          const dx = nb.x - na.x;
          const dy = nb.y - na.y;
          const elen = Math.hypot(dx, dy);
          if (elen < 2.5) return;
          const edge = {
            id: edges.length,
            from,
            to,
            ax: na.x,
            ay: na.y,
            bx: nb.x,
            by: nb.y,
            ux: dx / elen,
            uy: dy / elen,
            // Right-hand lane normal in (East, North) coordinates
            rx: dy / elen,
            ry: -dx / elen,
            len: elen,
            kind: r.kind,
            speed: ROAD_SPEEDS[r.kind],
            laneOffset: LANE_OFFSETS[r.kind],
            canPark: (r.kind === "residential" || r.kind === "tertiary") && elen > 16,
            isBusRoute: r.kind === "primary" || r.kind === "secondary" || (r.kind === "tertiary" && r.name !== ""),
          };
          edges.push(edge);
          na.out.push(edge.id);
        };

        addDir(a, b);
        addDir(b, a);
      }
    }

    return { nodes, edges };
  }

  _buildWalkGraph() {
    const nodes = [];
    const buckets = new Map();
    const SNAP = 5.5;

    const getOrCreate = (x, y) => {
      const gx = Math.round(x / SNAP);
      const gy = Math.round(y / SNAP);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const arr = buckets.get(`${gx + dx},${gy + dy}`);
          if (!arr) continue;
          for (const idx of arr) {
            if (Math.hypot(nodes[idx].x - x, nodes[idx].y - y) <= SNAP) return idx;
          }
        }
      }
      const idx = nodes.length;
      nodes.push({ x, y, out: [] });
      const key = `${gx},${gy}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(idx);
      return idx;
    };

    const edges = [];
    const zone = this.mapData.zone;

    const addWalkPoly = (pts, zoneTag = "street", offset = 0) => {
      for (let i = 0; i < pts.length - 1; i++) {
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const dx = p2[0] - p1[0];
        const dy = p2[1] - p1[1];
        const len = Math.hypot(dx, dy);
        if (len < 3.0) continue;
        const ox = offset ? (dy / len) * offset : 0;
        const oy = offset ? (-dx / len) * offset : 0;
        const ax = p1[0] + ox;
        const ay = p1[1] + oy;
        const bx = p2[0] + ox;
        const by = p2[1] + oy;
        if (!pointInPolygon((ax + bx) * 0.5, (ay + by) * 0.5, zone)) continue;
        const a = getOrCreate(ax, ay);
        const b = getOrCreate(bx, by);
        if (a === b) continue;

        const addDir = (from, to) => {
          const na = nodes[from];
          const nb = nodes[to];
          const ddx = nb.x - na.x;
          const ddy = nb.y - na.y;
          const elen = Math.hypot(ddx, ddy);
          if (elen < 2.0) return;
          const e = {
            id: edges.length,
            from,
            to,
            ax: na.x,
            ay: na.y,
            bx: nb.x,
            by: nb.y,
            ux: ddx / elen,
            uy: ddy / elen,
            len: elen,
            zoneTag,
          };
          edges.push(e);
          na.out.push(e.id);
        };
        addDir(a, b);
        addDir(b, a);
      }
    };

    for (const r of this.mapData.roads) {
      if (r.pts.length < 2) continue;
      if (r.kind === "footway" || r.kind === "steps") {
        addWalkPoly(r.pts, "footway", 0);
      } else if (r.kind === "track") {
        addWalkPoly(r.pts, "park", 0);
      } else if (r.kind === "residential" || r.kind === "tertiary") {
        addWalkPoly(r.pts, "street", 3.4);
      } else if (r.kind === "secondary") {
        addWalkPoly(r.pts, "street", 4.4);
      } else if (r.kind === "primary") {
        addWalkPoly(r.pts, "street", 6.5);
      }
    }

    // Add Hřbitov Košíře internal cross-paths for respectful cemetery visitors!
    const cem = this.mapData.landuses.find((l) => l.kind === "cemetery");
    if (cem && cem.pts.length >= 4) {
      let minX = Infinity,
        maxX = -Infinity,
        minY = Infinity,
        maxY = -Infinity;
      for (const [x, y] of cem.pts) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      const midX = (minX + maxX) * 0.5;
      const midY = (minY + maxY) * 0.5;
      const pX2 = minX + 42;
      const pY2 = minY + 42;
      addWalkPoly([[minX + 12, midY], [pX2, midY], [midX, midY], [maxX - 12, midY]], "cemetery", 0);
      addWalkPoly([[midX, minY + 12], [midX, pY2], [midX, midY], [midX, maxY - 12]], "cemetery", 0);
      addWalkPoly([[pX2, minY + 14], [pX2, midY], [pX2, maxY - 18]], "cemetery", 0);
      addWalkPoly([[minX + 14, pY2], [pX2, pY2], [midX, pY2], [maxX - 14, pY2]], "cemetery", 0);
    }

    return { nodes, edges };
  }

  _spawnVehicles() {
    const { edges } = this.roadGraph;
    if (edges.length === 0) return [];
    const rand = this.rand;

    const busEdges = edges.filter((e) => e.isBusRoute && e.len > 12);
    const primaryEdges = edges.filter((e) => e.kind === "primary" || e.kind === "secondary");
    const resEdges = edges.filter((e) => e.kind === "residential" || e.kind === "tertiary");

    const vehicles = [];
    const spawnOne = (kind, pool) => {
      const list = pool.length ? pool : edges;
      const edge = list[Math.floor(rand() * list.length)];
      const dist = rand() * edge.len;
      let length = 4.4;
      let width = 1.9;
      let height = 1.45;
      let body = "#d4d8dc";
      let roof = "#e6eaee";
      let accent = null;

      if (kind === "bus") {
        length = 11.2;
        width = 2.55;
        height = 2.95;
        body = "#e8e6de"; // Prague PID red-and-white bus
        roof = "#d6d4cc";
        accent = "#c82d26";
      } else if (kind === "van") {
        length = 5.4;
        width = 2.1;
        height = 2.25;
        body = rand() < 0.7 ? "#eceef0" : "#d8c474";
        roof = "#f4f6f8";
      } else if (kind === "taxi") {
        length = 4.4;
        width = 1.9;
        height = 1.45;
        body = "#e6b828";
        roof = "#f2c842";
        accent = "#202428";
      } else if (kind === "ambulance") {
        length = 5.6;
        width = 2.15;
        height = 2.35;
        body = "#f2d63a"; // Czech ZZS yellow ambulance!
        roof = "#f6f4ec";
        accent = "#d4362c";
      } else if (kind === "trabant") {
        length = 3.6;
        width = 1.6;
        height = 1.38;
        const tc = rand() < 0.5 ? "#88cce2" : "#9ed8a4";
        body = tc;
        roof = "#f0ede4";
      } else {
        const pal = CAR_COLORS[Math.floor(rand() * CAR_COLORS.length)];
        body = pal.body;
        roof = pal.roof;
      }

      const v = {
        id: vehicles.length,
        kind,
        edgeId: edge.id,
        prevNode: edge.from,
        dist,
        speed: edge.speed * (0.82 + rand() * 0.28),
        curSpeed: edge.speed * 0.75,
        state: "DRIVING", // DRIVING | PARKING_IN | PARKED | PARKING_OUT | BUS_STOP
        stateTimer: 0,
        parkCooldown: 10 + rand() * 30,
        lateralExtra: 0, // shifts extra +1.05m toward curb when parking
        braking: false,
        length,
        width,
        height,
        body,
        roof,
        accent,
        x: edge.ax + edge.ux * dist + edge.rx * edge.laneOffset,
        y: edge.ay + edge.uy * dist + edge.ry * edge.laneOffset,
        ux: edge.ux,
        uy: edge.uy,
        ix: 0,
        iy: 0,
        depth: 0,
      };
      this._syncEntityIso(v);
      vehicles.push(v);
    };

    for (let i = 0; i < 4; i++) spawnOne("bus", busEdges);
    for (let i = 0; i < 5; i++) spawnOne("van", primaryEdges.length ? primaryEdges : edges);
    for (let i = 0; i < 2; i++) spawnOne("taxi", primaryEdges.length ? primaryEdges : edges);
    spawnOne("ambulance", primaryEdges.length ? primaryEdges : edges);
    for (let i = 0; i < 2; i++) spawnOne("trabant", primaryEdges.length ? primaryEdges : edges);
    for (let i = 0; i < 16; i++) spawnOne("car", primaryEdges.length ? primaryEdges : edges);
    for (let i = 0; i < 14; i++) spawnOne("car", resEdges.length ? resEdges : edges);

    // Start a few residential cars already parked so some pull out early!
    for (const v of vehicles) {
      if (v.kind === "car" && edges[v.edgeId].canPark && rand() < 0.25) {
        v.state = "PARKED";
        v.stateTimer = 4 + rand() * 14;
        v.lateralExtra = 1.05;
        v.curSpeed = 0;
      }
    }

    return vehicles;
  }

  _spawnPedestrians() {
    const { edges } = this.walkGraph;
    const rand = this.rand;
    const peds = [];

    const streetEdges = edges.filter((e) => e.zoneTag === "street" || e.zoneTag === "footway");
    const parkEdges = edges.filter((e) => e.zoneTag === "park" || e.zoneTag === "footway");
    const cemEdges = edges.filter((e) => e.zoneTag === "cemetery");

    const addWalker = (role, pool, outfits, speedMin, speedMax) => {
      if (!pool.length) return;
      const edge = pool[Math.floor(rand() * pool.length)];
      const dist = rand() * edge.len;
      const outfit = outfits[Math.floor(rand() * outfits.length)];
      const p = {
        id: peds.length,
        role, // walker | dogwalker | jogger | cemetery | sport | beach
        edgeId: edge.id,
        prevNode: edge.from,
        dist,
        speed: speedMin + rand() * (speedMax - speedMin),
        pauseTimer: rand() < 0.12 ? 1.5 + rand() * 3 : 0,
        phase: rand() * Math.PI * 2,
        coat: outfit.coat,
        pants: outfit.pants,
        hair: outfit.hair,
        hasDog: role === "dogwalker",
        dogColor: DOG_COLORS[Math.floor(rand() * DOG_COLORS.length)],
        x: edge.ax + edge.ux * dist,
        y: edge.ay + edge.uy * dist,
        ux: edge.ux,
        uy: edge.uy,
        ix: 0,
        iy: 0,
        depth: 0,
      };
      this._syncEntityIso(p);
      peds.push(p);
    };

    for (let i = 0; i < 66; i++) addWalker("walker", streetEdges, PED_OUTFITS, 1.15, 1.65);
    for (let i = 0; i < 14; i++) addWalker("dogwalker", parkEdges.length ? parkEdges : streetEdges, PED_OUTFITS, 1.05, 1.45);
    for (let i = 0; i < 12; i++) addWalker("jogger", parkEdges.length ? parkEdges : streetEdges, JOGGER_OUTFITS, 2.7, 3.5);
    for (let i = 0; i < 10; i++) addWalker("cemetery", cemEdges, CEMETERY_OUTFITS, 0.75, 1.15);

    // Sports players on Hřiště u Sokolovny Motol & Multifunkční hřiště Homolka!
    const courts = this.mapData.landuses.filter(
      (l) => l.id === "audit/sokolovna-pitch" || l.id === "audit/homolka-multisport"
    );
    for (const ct of courts) {
      let cx = 0,
        cy = 0;
      for (const pt of ct.pts) {
        cx += pt[0];
        cy += pt[1];
      }
      cx /= ct.pts.length;
      cy /= ct.pts.length;
      const count = ct.id === "audit/sokolovna-pitch" ? 6 : 4;
      for (let i = 0; i < count; i++) {
        const teamA = i % 2 === 0;
        const p = {
          id: peds.length,
          role: "sport",
          courtId: ct.id,
          courtCx: cx,
          courtCy: cy,
          courtRx: ct.id === "audit/sokolovna-pitch" ? 14 : 10,
          courtRy: ct.id === "audit/sokolovna-pitch" ? 10 : 7,
          tx: cx + (rand() - 0.5) * 18,
          ty: cy + (rand() - 0.5) * 12,
          x: cx + (rand() - 0.5) * 18,
          y: cy + (rand() - 0.5) * 12,
          ux: 1,
          uy: 0,
          speed: 2.5 + rand() * 1.4,
          pauseTimer: 0,
          phase: rand() * Math.PI * 2,
          coat: teamA ? "#e64a36" : "#2f7ad8",
          pants: "#1e242c",
          hair: "#3c2a1e",
          hasDog: false,
          ix: 0,
          iy: 0,
          depth: 0,
        };
        this._syncEntityIso(p);
        peds.push(p);
      }
    }

    // Beachgoers / sunbathers on Koupaliště Motol dry sandy beach (visible in Day mode!)
    const beach = this.mapData.landuses.find((l) => l.kind === "beach");
    const waters = this.mapData.landuses.filter((l) => l.kind === "water");
    if (beach) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const pt of beach.pts) {
        if (pt[0] < minX) minX = pt[0];
        if (pt[0] > maxX) maxX = pt[0];
        if (pt[1] < minY) minY = pt[1];
        if (pt[1] > maxY) maxY = pt[1];
      }
      const towelColors = ["#e85c48", "#3aa2d8", "#f0c846", "#58b868", "#c864b8", "#f08a38"];
      let placed = 0;
      for (let tries = 0; tries < 90 && placed < 8; tries++) {
        const bx = minX + 3 + rand() * Math.max(2, maxX - minX - 6);
        const by = minY + 3 + rand() * Math.max(2, maxY - minY - 6);
        if (!pointInPolygon(bx, by, beach.pts)) continue;
        if (waters.some((w) => pointInPolygon(bx, by, w.pts))) continue;
        const p = {
          id: peds.length,
          role: "beach",
          x: bx,
          y: by,
          ux: 1,
          uy: 0,
          speed: 0,
          pauseTimer: 999,
          phase: rand() * Math.PI * 2,
          coat: towelColors[placed % towelColors.length],
          pants: "#f2cfb0",
          hair: "#4a3624",
          towelColor: towelColors[placed % towelColors.length],
          hasDog: false,
          ix: 0,
          iy: 0,
          depth: 0,
        };
        this._syncEntityIso(p);
        peds.push(p);
        placed++;
      }
    }

    return peds;
  }

  _initCourtBalls() {
    const balls = [];
    const courts = this.mapData.landuses.filter(
      (l) => l.id === "audit/sokolovna-pitch" || l.id === "audit/homolka-multisport"
    );
    for (const ct of courts) {
      let cx = 0,
        cy = 0;
      for (const pt of ct.pts) {
        cx += pt[0];
        cy += pt[1];
      }
      cx /= ct.pts.length;
      cy /= ct.pts.length;
      balls.push({
        courtId: ct.id,
        cx,
        cy,
        x: cx,
        y: cy,
        tx: cx + 6,
        ty: cy + 3,
        phase: this.rand() * Math.PI * 2,
        ix: 0,
        iy: 0,
      });
    }
    return balls;
  }

  _syncEntityIso(ent) {
    const iso = this.elev.worldToIso(ent.x, ent.y, 0);
    const flat = worldToIso(ent.x, ent.y, 0);
    ent.ix = iso.ix;
    ent.iy = iso.iy;
    ent.depth = flat.iy + 0.65;
  }

  _pickNextEdge(graph, currentEdge, prevNode, filterFn = null) {
    const node = graph.nodes[currentEdge.to];
    if (!node || !node.out.length) return currentEdge.id;
    let candidates = node.out.filter((eid) => {
      const e = graph.edges[eid];
      if (filterFn && !filterFn(e)) return false;
      return e.to !== prevNode;
    });
    if (!candidates.length) {
      candidates = node.out.filter((eid) => !filterFn || filterFn(graph.edges[eid]));
    }
    if (!candidates.length) return currentEdge.id;

    // Weight forward-continuing edges higher so traffic & walkers flow naturally instead of zig-zagging
    let totalW = 0;
    const weights = candidates.map((eid) => {
      const e = graph.edges[eid];
      const dot = e.ux * currentEdge.ux + e.uy * currentEdge.uy;
      let w = dot > 0.5 ? 4.2 : dot > -0.1 ? 1.8 : 0.7;
      if (e.kind && e.kind === currentEdge.kind) w *= 1.6;
      totalW += w;
      return w;
    });
    let r = this.rand() * totalW;
    for (let i = 0; i < candidates.length; i++) {
      r -= weights[i];
      if (r <= 0) return candidates[i];
    }
    return candidates[candidates.length - 1];
  }

  update(dt, themeName = "day") {
    this.time += dt;
    this._updateVehicles(dt);
    this._updatePedestrians(dt, themeName);
  }

  _updateVehicles(dt) {
    const { edges } = this.roadGraph;
    if (!edges.length) return;

    // Build quick per-edge vehicle index for smooth car-following
    const byEdge = new Map();
    for (const v of this.vehicles) {
      if (v.state === "PARKED") continue;
      let arr = byEdge.get(v.edgeId);
      if (!arr) {
        arr = [];
        byEdge.set(v.edgeId, arr);
      }
      arr.push(v);
    }

    for (const v of this.vehicles) {
      const edge = edges[v.edgeId];
      if (!edge) continue;

      v.braking = false;
      v.parkCooldown -= dt;

      if (v.state === "PARKED") {
        v.stateTimer -= dt;
        v.curSpeed = 0;
        if (v.stateTimer <= 0) {
          v.state = "PARKING_OUT";
          v.stateTimer = 1.6;
        }
        continue;
      }

      if (v.state === "BUS_STOP") {
        v.stateTimer -= dt;
        v.curSpeed = 0;
        v.braking = true;
        if (v.stateTimer <= 0) {
          v.state = "DRIVING";
          v.parkCooldown = 14 + this.rand() * 14;
        }
        continue;
      }

      if (v.state === "PARKING_IN") {
        v.stateTimer -= dt;
        v.braking = true;
        v.lateralExtra = Math.min(1.05, v.lateralExtra + dt * 0.7);
        v.curSpeed = Math.max(0, v.curSpeed - dt * 5.0);
        v.dist = Math.min(edge.len - 2.5, v.dist + v.curSpeed * dt);
        if (v.stateTimer <= 0) {
          v.state = "PARKED";
          v.stateTimer = 12 + this.rand() * 20;
          v.curSpeed = 0;
        }
      } else if (v.state === "PARKING_OUT") {
        v.stateTimer -= dt;
        v.lateralExtra = Math.max(0, v.lateralExtra - dt * 0.75);
        v.curSpeed = Math.min(edge.speed * 0.5, v.curSpeed + dt * 3.0);
        v.dist += v.curSpeed * dt;
        if (v.stateTimer <= 0) {
          v.state = "DRIVING";
          v.lateralExtra = 0;
          v.parkCooldown = 20 + this.rand() * 30;
        }
      } else {
        // DRIVING
        let targetSpeed = edge.speed * (v.kind === "bus" ? 0.78 : v.kind === "trabant" ? 0.76 : 0.96);

        // Car-following gap check on same directed edge
        const same = byEdge.get(v.edgeId);
        if (same && same.length > 1) {
          for (const other of same) {
            if (other.id === v.id) continue;
            const gap = other.dist - v.dist;
            const minGap = (v.length + other.length) * 0.5 + 4.5;
            if (gap > 0 && gap < minGap + 6.0) {
              targetSpeed = Math.min(targetSpeed, gap < minGap ? 0.0 : other.curSpeed * 0.85);
              v.braking = true;
            }
          }
        }

        // Buses pause briefly at real Motol bus stops
        if (v.kind === "bus" && v.parkCooldown <= 0) {
          for (const bs of this.busStops) {
            if (Math.hypot(bs.x - v.x, bs.y - v.y) < 9.5) {
              v.state = "BUS_STOP";
              v.stateTimer = 3.5 + this.rand() * 2.5;
              v.curSpeed = 0;
              v.braking = true;
              break;
            }
          }
        }

        // Residential cars occasionally pull over to park along the curb!
        if (
          v.state === "DRIVING" &&
          v.kind === "car" &&
          edge.canPark &&
          v.parkCooldown <= 0 &&
          v.dist > 5 &&
          v.dist < edge.len - 9 &&
          this.rand() < dt * 0.22
        ) {
          v.state = "PARKING_IN";
          v.stateTimer = 1.6;
        }

        const accel = targetSpeed < v.curSpeed ? 9.5 : 5.2;
        v.curSpeed += Math.max(-accel * dt, Math.min(accel * dt, targetSpeed - v.curSpeed));
        v.dist += v.curSpeed * dt;
      }

      // Advance to next road edge at intersection
      if (v.dist >= edge.len) {
        const overflow = v.dist - edge.len;
        const filter = v.kind === "bus" ? (e) => e.isBusRoute : null;
        const nextId = this._pickNextEdge(this.roadGraph, edge, edge.from, filter);
        v.prevNode = edge.from;
        v.edgeId = nextId;
        v.dist = Math.min(overflow, edges[nextId].len * 0.5);
      }

      const curE = edges[v.edgeId];
      const latOff = curE.laneOffset + v.lateralExtra;
      v.x = curE.ax + curE.ux * v.dist + curE.rx * latOff;
      v.y = curE.ay + curE.uy * v.dist + curE.ry * latOff;
      v.ux = curE.ux;
      v.uy = curE.uy;
      this._syncEntityIso(v);
    }
  }

  _updatePedestrians(dt, themeName) {
    const { edges } = this.walkGraph;

    // Update bouncing court balls
    for (const ball of this.courtBalls) {
      ball.phase += dt * 7.5;
      const dx = ball.tx - ball.x;
      const dy = ball.ty - ball.y;
      const d = Math.hypot(dx, dy);
      if (d < 1.2) {
        ball.tx = ball.cx + (this.rand() - 0.5) * 22;
        ball.ty = ball.cy + (this.rand() - 0.5) * 14;
      } else {
        ball.x += (dx / d) * 6.8 * dt;
        ball.y += (dy / d) * 6.8 * dt;
      }
      const bounce = Math.abs(Math.sin(ball.phase)) * 1.4;
      const iso = this.elev.worldToIso(ball.x, ball.y, bounce);
      const flat = worldToIso(ball.x, ball.y, 0);
      ball.ix = iso.ix;
      ball.iy = iso.iy;
      ball.depth = flat.iy + 1.2;
    }

    for (const p of this.pedestrians) {
      if (p.role === "beach") {
        // Beachgoers only appear during daytime!
        p.visible = themeName === "day";
        continue;
      }
      p.visible = true;

      if (p.role === "sport") {
        const ball = this.courtBalls.find((b) => b.courtId === p.courtId);
        const dx = p.tx - p.x;
        const dy = p.ty - p.y;
        const d = Math.hypot(dx, dy);
        if (d < 1.3) {
          if (ball && this.rand() < 0.55) {
            p.tx = ball.x + (this.rand() - 0.5) * 6;
            p.ty = ball.y + (this.rand() - 0.5) * 5;
          } else {
            p.tx = p.courtCx + (this.rand() - 0.5) * p.courtRx * 1.6;
            p.ty = p.courtCy + (this.rand() - 0.5) * p.courtRy * 1.6;
          }
        } else {
          p.ux = dx / d;
          p.uy = dy / d;
          p.x += p.ux * p.speed * dt;
          p.y += p.uy * p.speed * dt;
          p.phase += dt * 11;
        }
        this._syncEntityIso(p);
        continue;
      }

      if (!edges.length) continue;
      if (p.pauseTimer > 0) {
        p.pauseTimer -= dt;
        continue;
      }

      const edge = edges[p.edgeId];
      if (!edge) continue;

      p.dist += p.speed * dt;
      p.phase += dt * (p.role === "jogger" ? 13 : 8.5);

      if (p.dist >= edge.len) {
        const filter =
          p.role === "cemetery"
            ? (e) => e.zoneTag === "cemetery"
            : p.role === "jogger"
              ? (e) => e.zoneTag !== "cemetery"
              : (e) => e.zoneTag !== "cemetery";
        const nextId = this._pickNextEdge(this.walkGraph, edge, edge.from, filter);
        p.prevNode = edge.from;
        p.edgeId = nextId;
        p.dist = 0;

        // Occasional brief natural pause at cemetery graves or corners
        if (p.role === "cemetery" && this.rand() < 0.45) {
          p.pauseTimer = 3.0 + this.rand() * 5.0;
        } else if (p.role === "walker" && this.rand() < 0.14) {
          p.pauseTimer = 1.5 + this.rand() * 3.0;
        }
      }

      const curE = edges[p.edgeId];
      p.x = curE.ax + curE.ux * p.dist;
      p.y = curE.ay + curE.uy * p.dist;
      p.ux = curE.ux;
      p.uy = curE.uy;
      this._syncEntityIso(p);
    }
  }
}
