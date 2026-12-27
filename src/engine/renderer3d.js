/**
 * Motol GPS — True 3D Realistic Hyper-Detail WebGL Miniature Engine (V0.6.0)
 * Powered by local vendored Three.js r170:
 *  - True 3D displaced ČÚZK DMR 5G LiDAR terrain mesh (180×90 grid clipped pixel-sharply to the
 *    15-vertex Motol polygon) with sculpted 3D stratified geological cutaway wall & live 1×/2×/3× relief!
 *  - 4096×2048 Ultra-HD draped realistic ground texture + micro-bump map
 *  - All 3 Motol ponds (Horní, Střední/Koupaliště, Dolní Motolský rybník) + DUN Motol + Homolka as
 *    terraced flat reflective animated 3D water basins with real cast forest shadows & 3D reeds
 *  - ~15,000+ GPU-instanced multi-lobed cauliflower trees, conifers, poplars, cypresses & shrubs
 *  - 419+ hyper-detailed 3D buildings with hillside quarry-stone plinths, terracotta tile roofs,
 *    dormers, chimneys, panelák parapets/antennas, night glowing windows & live Inspector raycasting
 *  - 700+ sculpted 3D Hřbitov Košíře gravestones + all Mapy.cz Panorama / Street View urban props
 *  - Living GTA-style 3D traffic (~44 vehicles + MHD buses + 6 Tatra T3 trams + ~135 parked cars)
 *    & ~125 animated 1:1 3D residents + 1:1 3D player runner
 *  - Full interactive 3D camera (pan, zoom, right-drag / Q-E orbit, R-F tilt) & dynamic follow-cam shadows
 */

import * as THREE from "../../vendor/three.module.min.js";
import { ElevationField, pointInPolygon, mulberry32 } from "./iso-math.js";
import { createProceduralTextureLibrary, bakeTerrainTexture } from "./textures3d.js";
import {
  buildDenseBotanicalWorld,
  BuildingMaterialManager,
  buildSingleBuilding3D,
  buildHyperDetailMicroWorld,
  mergeGeometriesSimple,
} from "./world-props3d.js";
import { MotolLivingWorld } from "./simulation.js";

const THEME_CONFIG = {
  day: {
    skyTop: "#4f89be",
    skyMid: "#89bcdf",
    skyHorizon: "#d2e5f0",
    fogColor: "#c9dfec",
    fogNear: 1550,
    fogFar: 4600,
    sunColor: "#fff4dc",
    sunIntensity: 2.25,
    sunPos: [-650, 780, 420],
    hemiSky: "#a6cef0",
    hemiGround: "#4b5e36",
    hemiIntensity: 0.92,
    fillColor: "#b8d6f4",
    fillIntensity: 0.36,
    waterColor: "#21516b",
    waterEmissive: "#0c2434",
    nightGlow: 0.0,
    exposure: 1.06,
  },
  dusk: {
    skyTop: "#24244a",
    skyMid: "#6a486e",
    skyHorizon: "#e29568",
    fogColor: "#9c666e",
    fogNear: 1300,
    fogFar: 4100,
    sunColor: "#ffad68",
    sunIntensity: 1.55,
    sunPos: [-820, 360, 480],
    hemiSky: "#86628c",
    hemiGround: "#3b352c",
    hemiIntensity: 0.68,
    fillColor: "#7884b8",
    fillIntensity: 0.28,
    waterColor: "#1f3e5a",
    waterEmissive: "#0d1a2c",
    nightGlow: 0.62,
    exposure: 0.98,
  },
  night: {
    skyTop: "#0a1226",
    skyMid: "#15284c",
    skyHorizon: "#243c64",
    fogColor: "#172a4c",
    fogNear: 1200,
    fogFar: 4000,
    sunColor: "#9cc4f4",
    sunIntensity: 0.96,
    sunPos: [-520, 640, 360],
    hemiSky: "#4a6ea8",
    hemiGround: "#223228",
    hemiIntensity: 0.82,
    fillColor: "#5074aa",
    fillIntensity: 0.42,
    waterColor: "#16344e",
    waterEmissive: "#0a1828",
    nightGlow: 1.32,
    exposure: 1.04,
  },
};

function createSkyBackdropTexture(cfg) {
  const c = document.createElement("canvas");
  c.width = 16;
  c.height = 256;
  const g = c.getContext("2d");
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0.0, cfg.skyTop);
  grad.addColorStop(0.55, cfg.skyMid);
  grad.addColorStop(1.0, cfg.skyHorizon);
  g.fillStyle = grad;
  g.fillRect(0, 0, 16, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Motol3DRenderer {
  constructor(canvas, mapData, buildingsCatalog = { buildings: [] }, overrides = {}, config = {}) {
    this.canvas = canvas;
    this.mapData = mapData;
    this.heroCatalog = buildingsCatalog?.buildings || [];
    this.overrides = overrides || {};
    this.config = config || {};

    this.themeName = "day";
    this.reliefScale = 2.0; // Pronounced realistic hilly relief (tunable live: 1× / 2× / 3×!)
    this.options = {
      showLabels: true,
      showTrees: true,
      showBoundary: true,
      showHeroMarkers: true,
    };

    this.hoveredBuildingId = null;
    this.selectedBuildingId = null;
    this.time = 0;
    this.contextLost = false;

    // Mobile & power profile detection
    const coarsePointer = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)")?.matches;
    const narrowViewport = typeof window !== "undefined" && Math.min(window.innerWidth, window.innerHeight) < 820;
    const mobileUa = typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
    this.isMobile = config.mobile ?? Boolean(coarsePointer || mobileUa || narrowViewport);
    this.powerProfile = config.powerProfile || (this.isMobile ? "saver" : "quality");

    // Live FPS smoothing
    this.fps = 60;
    this._fpsFrames = 0;
    this._fpsAccum = 0;

    // Elevation sampler
    this.elev = new ElevationField(mapData.elevation);
    this.refElev = this._computeZoneMinElev();

    // WebGL Renderer
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: !this.isMobile,
      powerPreference: this.isMobile ? "default" : "high-performance",
      alpha: false,
    });

    // Detect software WebGL (SwiftShader / llvmpipe) & max texture size
    const gl = this.renderer.getContext();
    let gpuInfo = String(gl.getParameter(gl.RENDERER) || "");
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    if (dbg) gpuInfo += " " + String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "");
    this.isSoftwareWebGL = /swiftshader|llvmpipe|software|softpipe|angle.*warp/i.test(gpuInfo);
    const maxTexSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 2048;

    // Adaptive terrain canvas resolution: 4096×2048 on desktop, 2048×1024 on mobile / low-VRAM GPUs
    this.terrainResScale = this.isMobile || maxTexSize < 4096 ? 0.5 : 1.0;

    this._applyPowerProfileSettings();
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this._lastShadowState = { x: NaN, z: NaN, r: NaN, t: 0 };
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = THEME_CONFIG.day.exposure;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    // WebGL context loss / restore resilience (critical when phones lock or switch apps!)
    this.canvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this.contextLost = true;
      if (this.config.onContextLost) this.config.onContextLost();
    });
    this.canvas.addEventListener("webglcontextrestored", () => {
      this.contextLost = false;
      this._markShadowsDirty();
      if (this._terrainTexData?.tex) this._terrainTexData.tex.needsUpdate = true;
      if (this.config.onContextRestored) this.config.onContextRestored();
    });

    const maxAniso = this.isSoftwareWebGL || this.isMobile ? 2 : Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.maxAniso = maxAniso;

    // Scene & Telephoto Miniature 3D Camera (FOV 28° = zero ugly distortion, dramatic 3D hills!)
    this.scene = new THREE.Scene();
    this.threeCam = new THREE.PerspectiveCamera(28, 16 / 9, 2.0, 6800);
    this.raycaster = new THREE.Raycaster();

    // Lighting rig
    this._setupLights();

    // Shared procedural PBR textures & building materials
    this.textures = createProceduralTextureLibrary(maxAniso);
    this.bldgMatMgr = new BuildingMaterialManager(this.textures);

    // World root groups
    this.worldRoot = new THREE.Group();
    this.scene.add(this.worldRoot);

    this.terrainGroup = new THREE.Group();
    this.waterGroup = new THREE.Group();
    this.buildingsGroup = new THREE.Group();
    this.boundaryGroup = new THREE.Group();
    this.markersGroup = new THREE.Group();
    this.hoverPreviewGroup = new THREE.Group();
    this.dynamicGroup = new THREE.Group();
    this.worldRoot.add(
      this.terrainGroup,
      this.waterGroup,
      this.buildingsGroup,
      this.boundaryGroup,
      this.markersGroup,
      this.hoverPreviewGroup,
      this.dynamicGroup
    );

    this.buildings = [];
    this.buildingPickMeshes = [];
    this.pondSurfaceElev = new Map();
    this.terrainMesh = null;
    this.botanicalHandle = null;
    this.microHandle = null;
    this.selectionOutline = null;
    this.hoverOutline = null;

    // Story locations & verified GPS check-in pins
    this._storyLocations = [];
    this._completedLocationIds = new Set();
    this._selectedLocationId = null;
    this._showLocationRoute = false;
    this._locationPickMeshes = [];
    this._hoverPreviewState = null;
    this._checkInPins = [];
    this._animatedBeacons = [];

    // Bake initial draped terrain texture & build full 3D Motol world
    this._terrainTexData = bakeTerrainTexture(this.mapData, this.elev, this.themeName, this.maxAniso, this.terrainResScale);
    this._rebuildWorldForRelief();

    // Living GTA-style city simulation + trams + parked cars + player + street labels
    this.livingWorld = new MotolLivingWorld(this.mapData, this.elev);
    this._initDynamicActors();
    this._initStreetLabels();

    // Apply initial theme
    this._applyLightingTheme(this.themeName);
  }

  _applyPowerProfileSettings() {
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    if (this.isSoftwareWebGL) {
      this.renderer.setPixelRatio(1);
      this.renderer.shadowMap.type = THREE.BasicShadowMap;
      this.targetFrameMs = 140;
    } else if (this.powerProfile === "saver") {
      this.renderer.setPixelRatio(Math.min(dpr, 1.2));
      this.renderer.shadowMap.type = THREE.BasicShadowMap;
      this.targetFrameMs = 33; // ~30 FPS smooth & cool battery on phones
    } else {
      this.renderer.setPixelRatio(Math.min(dpr, 1.5));
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.targetFrameMs = 0; // native 60 FPS
    }
  }

  setPowerProfile(mode) {
    const next = mode === "saver" ? "saver" : "quality";
    if (next === this.powerProfile) return;
    this.powerProfile = next;
    this._applyPowerProfileSettings();
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) this.resize(rect.width, rect.height);
    this._markShadowsDirty();
  }

  _markShadowsDirty() {
    this.renderer.shadowMap.needsUpdate = true;
    this._lastShadowState.t = performance.now();
  }

  _computeZoneMinElev() {
    if (!this.elev.enabled) return 260;
    let minE = Infinity;
    const b = this.mapData.meta.bounds;
    for (let y = b.minY; y <= b.maxY; y += 20) {
      for (let x = b.minX; x <= b.maxX; x += 20) {
        if (pointInPolygon(x, y, this.mapData.zone)) {
          const e = this.elev.sampleMeters(x, y);
          if (e < minE) minE = e;
        }
      }
    }
    return isFinite(minE) ? minE : this.elev.minElev;
  }

  /**
   * True 3D Y height (Three.js +Y up) for world meter coords (x=East, y=North).
   */
  sampleTerrainY(x, y) {
    if (!this.elev.enabled) return 0;
    return (this.elev.sampleMeters(x, y) - this.refElev) * this.reliefScale;
  }

  _setupLights() {
    this.hemiLight = new THREE.HemisphereLight("#a6cef0", "#4b5e36", 0.92);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight("#fff4dc", 2.25);
    this.sunLight.castShadow = true;
    const smSize = this.isSoftwareWebGL || this.isMobile ? 1024 : 1536;
    this.sunLight.shadow.mapSize.set(smSize, smSize);
    this.sunLight.shadow.camera.near = 60;
    this.sunLight.shadow.camera.far = 3400;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.28;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.fillLight = new THREE.DirectionalLight("#b8d6f4", 0.36);
    this.fillLight.position.set(550, 380, -450);
    this.scene.add(this.fillLight);
  }

  _clearGroup(grp) {
    while (grp.children.length > 0) {
      const ch = grp.children[0];
      grp.remove(ch);
      ch.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
      });
    }
  }

  /**
   * Merge all 419 buildings' sub-meshes grouped by shared Material into ~35 batched draw calls!
   * Drops draw calls by ~45x while preserving exact 3D roof/wall picking and instant live edits.
   */
  _rebuildBatchedBuildings() {
    this._clearGroup(this.buildingsGroup);
    this.buildingPickMeshes = [];
    const buckets = new Map();

    for (const b of this.buildings) {
      b.meshGroup.updateMatrixWorld(true);
      b.meshGroup.traverse((obj) => {
        if (!obj.isMesh || !obj.geometry || !obj.material) return;
        const mat = obj.material;
        let list = buckets.get(mat);
        if (!list) {
          list = [];
          buckets.set(mat, list);
        }
        const clone = obj.geometry.clone();
        clone.applyMatrix4(obj.matrixWorld);
        list.push(clone);
      });
    }

    for (const [mat, geos] of buckets.entries()) {
      const merged = mergeGeometriesSimple(geos);
      for (const g of geos) g.dispose();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.buildingsGroup.add(mesh);
      this.buildingPickMeshes.push(mesh);
    }
    this._markShadowsDirty();
  }

  _rebuildWorldForRelief() {
    // 1. Compute terraced pond water elevations before building terrain mesh so ponds recess cleanly!
    this.pondSurfaceElev.clear();
    const waterPolys = this.mapData.landuses.filter((l) => l.kind === "water");
    for (const wp of waterPolys) {
      const vals = wp.pts.map(([x, y]) => this.elev.sampleMeters(x, y)).sort((a, b) => a - b);
      const med = vals[Math.floor(vals.length * 0.42)] || vals[0] || this.refElev;
      const surfY = (med - this.refElev) * this.reliefScale;
      this.pondSurfaceElev.set(wp.id, surfY);
    }

    // 2. Build 3D displaced terrain mesh + stratified geological cutaway skirt
    this._clearGroup(this.terrainGroup);
    this._buildTerrainAndCutaway(waterPolys);

    // 3. Build glossy reflective 3D water ponds (Horní R1, Střední R2, Dolní R3, DUN Motol, Homolka)
    this._clearGroup(this.waterGroup);
    this._buildWaterPonds(waterPolys);

    // 4. Build boundary gold rim line
    this._clearGroup(this.boundaryGroup);
    this._buildBoundaryOutline();

    // 5. Build & material-batch all 419 hyper-detailed 3D buildings (~35 draw calls!)
    for (const old of this.buildings) {
      old.meshGroup?.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    }
    this.buildings = [];
    const sampleY = (x, y) => this.sampleTerrainY(x, y);
    for (const rawB of this.mapData.buildings) {
      const model = buildSingleBuilding3D(rawB, this.overrides[rawB.id], sampleY, this.bldgMatMgr);
      this.buildings.push(model);
    }
    this._rebuildBatchedBuildings();

    // 6. Build HYPER-DENSE realistic 3D forests, villa gardens, cypresses & pond reeds
    if (this.botanicalHandle) {
      this.worldRoot.remove(this.botanicalHandle.group);
      this._clearGroup(this.botanicalHandle.group);
    }
    this.botanicalHandle = buildDenseBotanicalWorld(this.mapData, sampleY, this.textures);
    this.botanicalHandle.group.visible = this.options.showTrees;
    this.worldRoot.add(this.botanicalHandle.group);

    // 7. Build hyper-detail 3D micro-world (700+ gravestones, cemetery gate, piers, RoBiN OIL, OMV, lamps, etc.)
    if (this.microHandle) {
      this.worldRoot.remove(this.microHandle.group);
      this._clearGroup(this.microHandle.group);
    }
    this.microHandle = buildHyperDetailMicroWorld(this.mapData, sampleY, this.pondSurfaceElev);
    this.worldRoot.add(this.microHandle.group);

    // Re-apply theme glows & rebuild parked cars / markers / selection outlines if active
    this._applyMicroTheme(this.themeName);
    if (this.parkedCarsMesh) this._rebuildParkedCars();
    this._rebuildMarkers();
    this._syncSelectionHighlight();
  }

  _buildTerrainAndCutaway(waterPolys) {
    const td = this._terrainTexData;
    const cols = 184;
    const rows = 92;
    const dx = td.spanX / (cols - 1);
    const dy = td.spanY / (rows - 1);

    // Fast pond bbox lookup for clean hollowed pond beds
    const pondTests = waterPolys
      .filter((w) => w.area >= 400)
      .map((w) => {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const [x, y] of w.pts) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
        return { id: w.id, pts: w.pts, minX, maxX, minY, maxY, surfY: this.pondSurfaceElev.get(w.id) };
      });

    const numVerts = cols * rows;
    const positions = new Float32Array(numVerts * 3);
    const uvs = new Float32Array(numVerts * 2);
    const insideMask = new Uint8Array(numVerts);
    const zone = this.mapData.zone;

    for (let r = 0; r < rows; r++) {
      const wy = td.minY + r * dy;
      const v = r / (rows - 1);
      for (let c = 0; c < cols; c++) {
        const wx = td.minX + c * dx;
        const u = c / (cols - 1);
        const idx = r * cols + c;
        let ty = this.sampleTerrainY(wx, wy);

        // Hollow pond beds cleanly 1.4m below flat pond surface so zero Z-fighting ever occurs!
        for (const pt of pondTests) {
          if (wx >= pt.minX && wx <= pt.maxX && wy >= pt.minY && wy <= pt.maxY && pointInPolygon(wx, wy, pt.pts)) {
            ty = Math.min(ty, pt.surfY - 1.45);
            break;
          }
        }

        positions[idx * 3] = wx;
        positions[idx * 3 + 1] = ty;
        positions[idx * 3 + 2] = -wy;
        uvs[idx * 2] = u;
        uvs[idx * 2 + 1] = v;
        if (pointInPolygon(wx, wy, zone)) insideMask[idx] = 1;
      }
    }

    // Keep all grid quads touching or near the Motol polygon (alphaTest=0.5 clips exact razor-sharp rim!)
    const indices = [];
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const i00 = r * cols + c;
        const i10 = i00 + 1;
        const i01 = i00 + cols;
        const i11 = i01 + 1;
        // Include 1-ring border around polygon so alphaTest edge is completely covered
        let keep = insideMask[i00] || insideMask[i10] || insideMask[i01] || insideMask[i11];
        if (!keep) {
          const rMin = Math.max(0, r - 1), rMax = Math.min(rows - 1, r + 2);
          const cMin = Math.max(0, c - 1), cMax = Math.min(cols - 1, c + 2);
          outer: for (let rr = rMin; rr <= rMax; rr++) {
            for (let cc = cMin; cc <= cMax; cc++) {
              if (insideMask[rr * cols + cc]) {
                keep = true;
                break outer;
              }
            }
          }
        }
        if (!keep) continue;
        // CCW upward-facing triangles in Three.js (+X East, -Z North)
        indices.push(i00, i10, i11, i00, i11, i01);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    this.terrainMat = new THREE.MeshStandardMaterial({
      map: td.tex,
      bumpMap: this.textures.groundMicroBump,
      bumpScale: 0.35,
      roughness: 0.93,
      metalness: 0.0,
      alphaTest: 0.45,
      side: THREE.FrontSide,
    });

    this.terrainMesh = new THREE.Mesh(geo, this.terrainMat);
    this.terrainMesh.receiveShadow = true;
    this.terrainMesh.castShadow = false;
    this.terrainGroup.add(this.terrainMesh);

    // Sculpted 3D Stratified Geological Cutaway Skirt hugging the exact subdivided 15-vertex Motol rim!
    const rawZone = zone.slice(0, -1);
    const rim = [];
    for (let i = 0; i < rawZone.length; i++) {
      const a = rawZone[i], b = rawZone[(i + 1) % rawZone.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const segs = Math.max(1, Math.round(len / 7.5));
      for (let s = 0; s < segs; s++) {
        const t = s / segs;
        rim.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }

    const bottomY = -28;
    const sPos = [];
    const sCol = [];
    const cTopSoil = new THREE.Color("#4f402e");
    const cLoess = new THREE.Color("#8a6e4e");
    const cRock = new THREE.Color("#42474e");
    const cDeep = new THREE.Color("#2b2f36");

    for (let i = 0; i < rim.length; i++) {
      const a = rim[i], b = rim[(i + 1) % rim.length];
      const ya = this.sampleTerrainY(a[0], a[1]) + 0.15;
      const yb = this.sampleTerrainY(b[0], b[1]) + 0.15;
      const bands = [
        { t0: 0.0, t1: 0.10, c0: cTopSoil, c1: cLoess },
        { t0: 0.10, t1: 0.46, c0: cLoess, c1: cRock },
        { t0: 0.46, t1: 1.0, c0: cRock, c1: cDeep },
      ];
      for (const bd of bands) {
        const y0a = ya + (bottomY - ya) * bd.t0;
        const y1a = ya + (bottomY - ya) * bd.t1;
        const y0b = yb + (bottomY - yb) * bd.t0;
        const y1b = yb + (bottomY - yb) * bd.t1;

        sPos.push(
          a[0], y0a, -a[1],
          b[0], y0b, -b[1],
          b[0], y1b, -b[1],
          a[0], y0a, -a[1],
          b[0], y1b, -b[1],
          a[0], y1a, -a[1]
        );
        const pushC = (c) => sCol.push(c.r, c.g, c.b);
        pushC(bd.c0); pushC(bd.c0); pushC(bd.c1);
        pushC(bd.c0); pushC(bd.c1); pushC(bd.c1);
      }
    }

    const skirtGeo = new THREE.BufferGeometry();
    skirtGeo.setAttribute("position", new THREE.Float32BufferAttribute(sPos, 3));
    skirtGeo.setAttribute("color", new THREE.Float32BufferAttribute(sCol, 3));
    skirtGeo.computeVertexNormals();
    const skirtMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.95,
      metalness: 0.0,
      side: THREE.DoubleSide,
    });
    const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
    skirtMesh.receiveShadow = true;
    this.terrainGroup.add(skirtMesh);
  }

  _buildWaterPonds(waterPolys) {
    const cfg = THEME_CONFIG[this.themeName];
    this.waterMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(cfg.waterColor),
      emissive: new THREE.Color(cfg.waterEmissive || "#0a2030"),
      emissiveIntensity: 0.32,
      bumpMap: this.textures.waterBump,
      bumpScale: 0.24,
      roughness: 0.14,
      metalness: 0.34,
      transparent: true,
      opacity: 0.94,
    });

    for (const wp of waterPolys) {
      if (wp.pts.length < 3) continue;
      // Only create ponds that overlap the zone
      if (!wp.pts.some(([x, y]) => pointInPolygon(x, y, this.mapData.zone))) continue;

      const shape = new THREE.Shape();
      shape.moveTo(wp.pts[0][0], wp.pts[0][1]);
      for (let i = 1; i < wp.pts.length; i++) shape.lineTo(wp.pts[i][0], wp.pts[i][1]);
      shape.closePath();

      const geo = new THREE.ShapeGeometry(shape);
      geo.rotateX(-Math.PI / 2);
      const surfY = this.pondSurfaceElev.get(wp.id) ?? 0;
      geo.translate(0, surfY + 0.08, 0);

      // Scale UVs in world meters so water ripples match across Horní, Střední & Dolní Motolský rybník!
      const pos = geo.attributes.position;
      const uvs = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) {
        uvs[i * 2] = pos.getX(i) / 140.0;
        uvs[i * 2 + 1] = pos.getZ(i) / 140.0;
      }
      geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));

      const mesh = new THREE.Mesh(geo, this.waterMat);
      mesh.receiveShadow = true; // Trees & banks cast crisp real shadows right across the pond water!
      this.waterGroup.add(mesh);
    }
  }

  _buildBoundaryOutline() {
    const rawZone = this.mapData.zone.slice(0, -1);
    const pts = [];
    for (let i = 0; i < rawZone.length; i++) {
      const a = rawZone[i], b = rawZone[(i + 1) % rawZone.length];
      const segs = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 10));
      for (let s = 0; s < segs; s++) {
        const t = s / segs;
        const x = a[0] + (b[0] - a[0]) * t;
        const y = a[1] + (b[1] - a[1]) * t;
        pts.push(new THREE.Vector3(x, this.sampleTerrainY(x, y) + 0.65, -y));
      }
    }
    if (pts.length) pts.push(pts[0].clone());
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const mat = new THREE.LineBasicMaterial({ color: "#f6c952", transparent: true, opacity: 0.78 });
    const line = new THREE.Line(geo, mat);
    this.boundaryGroup.add(line);
    this.boundaryGroup.visible = this.options.showBoundary;
  }

  _initDynamicActors() {
    this._clearGroup(this.dynamicGroup);

    // 1. Parked 3D cars along residential streets & P+R Kotlářka
    this._rebuildParkedCars();

    // 2. Dynamic Living GTA Vehicles (~44 cars/vans/taxis/ambulance/Trabants/MHD buses)
    const maxV = Math.max(1, this.livingWorld.vehicles.length);
    const carBodyGeo = mergeGeometriesSimple([
      new THREE.BoxGeometry(4.1, 0.72, 1.8).translate(0, 0.50, 0),
      new THREE.BoxGeometry(2.1, 0.58, 1.56).translate(-0.15, 1.12, 0),
    ]);
    const carMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0.25 });
    this.dynVehiclesMesh = new THREE.InstancedMesh(carBodyGeo, carMat, maxV);
    this.dynVehiclesMesh.castShadow = true;
    this.dynVehiclesMesh.receiveShadow = true;
    this.dynamicGroup.add(this.dynVehiclesMesh);

    // Dynamic vehicle headlights glow
    this.headlightMat = new THREE.MeshStandardMaterial({ color: "#fff8d8", emissive: "#ffeaa0", emissiveIntensity: 0 });
    this.headlightsMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.18, 0.22, 1.35), this.headlightMat, maxV);
    this.dynamicGroup.add(this.headlightsMesh);

    // 3. 6 Articulated Red-and-Cream Prague Tatra T3 Trams gliding along Plzeňská!
    this.tramTracks = this._buildTramPaths();
    this.trams = [];
    const tramRedMat = new THREE.MeshStandardMaterial({ color: "#c82d26", roughness: 0.42, metalness: 0.15 });
    const tramCreamMat = new THREE.MeshStandardMaterial({ color: "#f2ead4", roughness: 0.45 });
    const tramGlassMat = new THREE.MeshStandardMaterial({
      color: "#203042",
      emissive: "#ffda88",
      emissiveIntensity: 0,
      roughness: 0.2,
    });
    this.tramGlassMat = tramGlassMat;
    const tramMetalMat = new THREE.MeshStandardMaterial({ color: "#50565e", roughness: 0.5, metalness: 0.5 });

    for (let i = 0; i < Math.min(6, this.tramTracks.length * 3); i++) {
      const tGroup = new THREE.Group();
      const lower = new THREE.Mesh(new THREE.BoxGeometry(14.5, 1.3, 2.45), tramRedMat);
      lower.position.y = 0.85;
      lower.castShadow = true;
      const upper = new THREE.Mesh(new THREE.BoxGeometry(14.3, 1.05, 2.38), tramGlassMat);
      upper.position.y = 2.02;
      const roof = new THREE.Mesh(new THREE.BoxGeometry(14.4, 0.35, 2.40), tramCreamMat);
      roof.position.y = 2.72;
      roof.castShadow = true;
      const panto = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.9, 1.3), tramMetalMat);
      panto.position.set(1.5, 3.3, 0);
      tGroup.add(lower, upper, roof, panto);
      this.dynamicGroup.add(tGroup);
      this.trams.push({
        mesh: tGroup,
        trackIdx: i % this.tramTracks.length,
        dir: i % 2 === 0 ? 1 : -1,
        progress: (i * 0.29) % 1,
        speed: 9.5 + (i % 3) * 1.4,
      });
    }

    // 4. ~125 Animated True 1:1 3D Residents + Leashed Dogs + Bouncing Court Balls!
    const maxP = Math.max(1, this.livingWorld.pedestrians.length);
    const pedGeo = mergeGeometriesSimple([
      new THREE.CylinderGeometry(0.18, 0.22, 1.15, 6).translate(0, 0.72, 0),
      new THREE.SphereGeometry(0.20, 6, 6).translate(0, 1.54, 0),
    ]);
    const pedMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
    this.pedsMesh = new THREE.InstancedMesh(pedGeo, pedMat, maxP);
    this.pedsMesh.castShadow = true;
    this.dynamicGroup.add(this.pedsMesh);

    // Leashed dogs
    const dogPeds = this.livingWorld.pedestrians.filter((p) => p.hasDog);
    if (dogPeds.length) {
      const dogGeo = new THREE.BoxGeometry(0.65, 0.38, 0.28).translate(0, 0.24, 0);
      this.dogsMesh = new THREE.InstancedMesh(dogGeo, pedMat, dogPeds.length);
      this.dogsMesh.castShadow = true;
      this.dynamicGroup.add(this.dogsMesh);
    }

    // Bouncing sports court balls (Sokolovna + Homolka)
    this.ballMeshes = [];
    const ballMat = new THREE.MeshStandardMaterial({ color: "#f06824", roughness: 0.55 });
    for (let i = 0; i < this.livingWorld.courtBalls.length; i++) {
      const bm = new THREE.Mesh(new THREE.SphereGeometry(0.26, 8, 8), ballMat);
      bm.castShadow = true;
      this.dynamicGroup.add(bm);
      this.ballMeshes.push(bm);
    }

    // 5. True 1:1 3D Player Runner (~1.85 m tall) + Subtle Overview Locator Beacon + Walk Target Ring
    this.playerGroup = new THREE.Group();
    const pLegs = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.18, 0.82, 7),
      new THREE.MeshStandardMaterial({ color: "#222c3c", roughness: 0.85 })
    );
    pLegs.position.y = 0.41;
    const pTorso = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.20, 0.68, 8),
      new THREE.MeshStandardMaterial({ color: "#f08826", emissive: "#b84e10", emissiveIntensity: 0.25, roughness: 0.6 })
    );
    pTorso.position.y = 1.12;
    pTorso.castShadow = true;
    const pHead = new THREE.Mesh(
      new THREE.SphereGeometry(0.21, 8, 8),
      new THREE.MeshStandardMaterial({ color: "#f2d2b4", roughness: 0.7 })
    );
    pHead.position.y = 1.66;
    pHead.castShadow = true;
    this.playerGroup.add(pLegs, pTorso, pHead);

    // Discreet ground ring visible when zoomed out so tiny 1:1 runner is easy to spot!
    this.playerRingMat = new THREE.MeshBasicMaterial({
      color: "#ffce48",
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
    });
    this.playerRing = new THREE.Mesh(new THREE.RingGeometry(1.1, 1.85, 24), this.playerRingMat);
    this.playerRing.rotation.x = -Math.PI / 2;
    this.playerRing.position.y = 0.25;
    this.playerGroup.add(this.playerRing);
    this.dynamicGroup.add(this.playerGroup);

    // Walk target pulse ring
    this.targetRingMat = new THREE.MeshBasicMaterial({
      color: "#52e09a",
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    this.targetRing = new THREE.Mesh(new THREE.RingGeometry(0.8, 1.45, 20), this.targetRingMat);
    this.targetRing.rotation.x = -Math.PI / 2;
    this.targetRing.visible = false;
    this.dynamicGroup.add(this.targetRing);

    // 3D GPS accuracy radius indicator (translucent cyan disc + crisp perimeter ring)
    this.gpsAccuracyGroup = new THREE.Group();
    const gpsFill = new THREE.Mesh(
      new THREE.CircleGeometry(1.0, 40),
      new THREE.MeshBasicMaterial({
        color: "#48c6ff",
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    gpsFill.rotation.x = -Math.PI / 2;
    const gpsRim = new THREE.Mesh(
      new THREE.RingGeometry(0.93, 1.0, 48),
      new THREE.MeshBasicMaterial({
        color: "#5fd3ff",
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    gpsRim.rotation.x = -Math.PI / 2;
    gpsRim.position.y = 0.05;
    this.gpsAccuracyGroup.add(gpsFill, gpsRim);
    this.gpsAccuracyGroup.visible = false;
    this.dynamicGroup.add(this.gpsAccuracyGroup);
  }

  _rebuildParkedCars() {
    if (this.parkedCarsMesh) {
      this.dynamicGroup.remove(this.parkedCarsMesh);
      this.parkedCarsMesh.geometry.dispose();
    }
    const rand = mulberry32(414141);
    const carCols = ["#cfd6dc", "#3e4854", "#b03a32", "#2e4e7c", "#eceae2", "#4e6454", "#b89c6a", "#262c34"];
    const parked = [];

    for (const r of this.mapData.roads) {
      if (r.kind !== "residential" && r.kind !== "tertiary") continue;
      for (let i = 0; i < r.pts.length - 1; i++) {
        const a = r.pts[i], b = r.pts[i + 1];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (l < 14) continue;
        const count = Math.min(4, Math.floor(l / 18));
        const ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l;
        const nx = -uy, ny = ux;
        for (let k = 0; k < count; k++) {
          if (rand() > 0.62) continue;
          const t = (k + 0.4 + rand() * 0.3) / count;
          const side = rand() > 0.5 ? 2.4 : -2.4;
          const cx = a[0] + (b[0] - a[0]) * t + nx * side;
          const cy = a[1] + (b[1] - a[1]) * t + ny * side;
          if (!pointInPolygon(cx, cy, this.mapData.zone)) continue;
          parked.push({
            x: cx,
            y: this.sampleTerrainY(cx, cy),
            z: -cy,
            rotY: Math.atan2(uy, ux),
            col: new THREE.Color(carCols[Math.floor(rand() * carCols.length)]),
          });
        }
      }
    }

    // Add rows of parked commuters in P+R Kotlářka & Cemetery parking
    for (const lu of this.mapData.landuses.filter((l) => l.kind === "parking")) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const [x, y] of lu.pts) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      for (let py = minY + 4; py < maxY - 4; py += 7.5) {
        for (let px = minX + 4; px < maxX - 4; px += 4.2) {
          if (rand() > 0.55 || !pointInPolygon(px, py, lu.pts)) continue;
          parked.push({
            x: px,
            y: this.sampleTerrainY(px, py),
            z: -py,
            rotY: 0.22,
            col: new THREE.Color(carCols[Math.floor(rand() * carCols.length)]),
          });
        }
      }
    }

    if (!parked.length) return;
    const geo = mergeGeometriesSimple([
      new THREE.BoxGeometry(4.0, 0.7, 1.75).translate(0, 0.46, 0),
      new THREE.BoxGeometry(2.0, 0.55, 1.52).translate(-0.1, 1.05, 0),
    ]);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0.22 });
    const im = new THREE.InstancedMesh(geo, mat, parked.length);
    im.castShadow = true;
    im.receiveShadow = true;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < parked.length; i++) {
      const p = parked[i];
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
      im.setColorAt(i, p.col);
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    this.parkedCarsMesh = im;
    this.dynamicGroup.add(im);
  }

  _buildTramPaths() {
    // Stitch Plzeňská tramway polyline segments into continuous west-to-east rails
    const segs = (this.mapData.railways || []).filter((r) => r.kind === "tram" && r.pts.length >= 2);
    if (!segs.length) return [];
    // Collect points ordered West -> East along Plzeňská
    const sorted = segs
      .map((s) => {
        const pts = s.pts[0][0] <= s.pts[s.pts.length - 1][0] ? s.pts : [...s.pts].reverse();
        return { pts, x0: pts[0][0] };
      })
      .sort((a, b) => a.x0 - b.x0);

    // Build two clean parallel tracks (northbound/eastbound & south/westbound)
    const chain = [];
    for (const s of sorted) {
      for (const p of s.pts) {
        if (!chain.length || Math.hypot(p[0] - chain[chain.length - 1][0], p[1] - chain[chain.length - 1][1]) > 8) {
          if (pointInPolygon(p[0], p[1], this.mapData.zone)) chain.push(p);
        }
      }
    }
    if (chain.length < 2) return [];

    // Compute cumulative arc length
    const buildTrack = (yOff) => {
      const pts = chain.map(([x, y]) => [x, y + yOff]);
      const cum = [0];
      for (let i = 1; i < pts.length; i++) {
        cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
      }
      return { pts, cum, total: cum[cum.length - 1] || 1 };
    };
    return [buildTrack(-1.4), buildTrack(1.4)];
  }

  _sampleTrack(track, t) {
    const targetD = Math.max(0, Math.min(1, t)) * track.total;
    const pts = track.pts;
    const cum = track.cum;
    for (let i = 0; i < pts.length - 1; i++) {
      if (targetD <= cum[i + 1] || i === pts.length - 2) {
        const segLen = cum[i + 1] - cum[i] || 1;
        const f = Math.max(0, Math.min(1, (targetD - cum[i]) / segLen));
        const x = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f;
        const y = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f;
        const angle = Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]);
        return { x, y, angle };
      }
    }
    return { x: pts[0][0], y: pts[0][1], angle: 0 };
  }

  _initStreetLabels() {
    this.labelLayer = document.getElementById("streetLabelsLayer");
    const byName = new Map();
    for (const r of this.mapData.roads) {
      if (!r.name) continue;
      if (r.kind === "footway" || r.kind === "service" || r.kind === "track" || r.kind === "steps") continue;
      const inside = r.pts.filter((p) => pointInPolygon(p[0], p[1], this.mapData.zone));
      if (inside.length < 2) continue;
      const list = byName.get(r.name) || [];
      list.push({ r, inside });
      byName.set(r.name, list);
    }

    const major = new Set([
      "Plzeňská", "Zahradníčkova", "V úvalu", "Kudrnova", "Hennerova", "Deylova",
      "Brdlíkova", "Weberova", "Na Homolce", "Podhorská", "Pod Homolkou", "U hrušky", "Ježovská", "Vstupní",
    ]);

    this.streetLabels = [];
    if (this.labelLayer) this.labelLayer.innerHTML = "";
    for (const [name, list] of byName.entries()) {
      list.sort((a, b) => b.inside.length - a.inside.length);
      const best = list[0];
      const mid = best.inside[Math.floor(best.inside.length / 2)];
      const isPrimary = best.r.kind === "primary" || best.r.kind === "secondary";
      const isMajor = isPrimary || major.has(name);
      const el = document.createElement("span");
      el.className = isPrimary ? "street-tag primary" : "street-tag";
      el.textContent = name;
      if (this.labelLayer) this.labelLayer.appendChild(el);
      this.streetLabels.push({
        name,
        x: mid[0],
        y: mid[1],
        maxDist: isPrimary ? 2100 : isMajor ? 1150 : 520,
        el,
      });
    }
  }

  _applyMicroTheme(name) {
    if (!this.microHandle) return;
    for (const item of this.microHandle.nightGlowMaterials) {
      item.mat.emissiveIntensity = item[name] ?? 0;
    }
  }

  _applyLightingTheme(name) {
    const cfg = THEME_CONFIG[name] || THEME_CONFIG.day;
    this.scene.background = createSkyBackdropTexture(cfg);
    this.scene.fog = new THREE.Fog(cfg.fogColor, cfg.fogNear, cfg.fogFar);
    this.renderer.toneMappingExposure = cfg.exposure;

    this.sunLight.color.set(cfg.sunColor);
    this.sunLight.intensity = cfg.sunIntensity;
    this._sunDirOffset = new THREE.Vector3(...cfg.sunPos);

    this.hemiLight.color.set(cfg.hemiSky);
    this.hemiLight.groundColor.set(cfg.hemiGround);
    this.hemiLight.intensity = cfg.hemiIntensity;

    this.fillLight.color.set(cfg.fillColor);
    this.fillLight.intensity = cfg.fillIntensity;

    if (this.waterMat) {
      this.waterMat.color.set(cfg.waterColor);
      if (cfg.waterEmissive) this.waterMat.emissive.set(cfg.waterEmissive);
    }
    this.bldgMatMgr.setNightGlow(cfg.nightGlow);
    if (this.tramGlassMat) this.tramGlassMat.emissiveIntensity = cfg.nightGlow * 0.9;
    if (this.headlightMat) this.headlightMat.emissiveIntensity = cfg.nightGlow > 0.2 ? 2.4 : 0.0;
    this._applyMicroTheme(name);
  }

  setTheme(name) {
    if (!THEME_CONFIG[name] || name === this.themeName) return;
    this.themeName = name;
    // Rebake draped terrain texture for Day / Dusk / Night palette (respecting adaptive mobile resolution)
    if (this._terrainTexData?.tex) this._terrainTexData.tex.dispose();
    this._terrainTexData = bakeTerrainTexture(this.mapData, this.elev, this.themeName, this.maxAniso, this.terrainResScale);
    if (this.terrainMat) {
      this.terrainMat.map = this._terrainTexData.tex;
      this.terrainMat.needsUpdate = true;
    }
    this._applyLightingTheme(name);
    this._markShadowsDirty();
  }

  _clearGroupWithMaterials(grp) {
    while (grp.children.length > 0) {
      const ch = grp.children[0];
      grp.remove(ch);
      ch.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
    }
  }

  /**
   * Build a terrain-conforming disc mesh centered at local world (cx, cy) so activation zones
   * hug Motol's real hills and valleys without floating or clipping underground.
   */
  _buildTerrainDiscGeometry(cx, cy, radius, segments = 40, yLift = 0.48) {
    const centerY = this.sampleTerrainY(cx, cy) + yLift;
    const positions = new Float32Array((segments + 1) * 3);
    positions[0] = cx;
    positions[1] = centerY;
    positions[2] = -cy;
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const wx = cx + Math.cos(a) * radius;
      const wy = cy + Math.sin(a) * radius;
      const wy3 = this.sampleTerrainY(wx, wy) + yLift;
      const idx = (i + 1) * 3;
      positions[idx] = wx;
      positions[idx + 1] = wy3;
      positions[idx + 2] = -wy;
    }
    const indices = [];
    for (let i = 0; i < segments; i++) {
      const next = i + 1 < segments ? i + 2 : 1;
      indices.push(0, i + 1, next);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setIndex(indices);
    return geo;
  }

  /**
   * Build a terrain-conforming flat ribbon ring (innerR..outerR) centered at local world (cx, cy).
   */
  _buildTerrainRingGeometry(cx, cy, innerR, outerR, segments = 48, yLift = 0.64) {
    const rIn = Math.max(0.4, innerR);
    const rOut = Math.max(rIn + 0.3, outerR);
    const positions = new Float32Array(segments * 2 * 3);
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const ix = cx + ca * rIn;
      const iy = cy + sa * rIn;
      const ox = cx + ca * rOut;
      const oy = cy + sa * rOut;
      const base = i * 6;
      positions[base] = ix;
      positions[base + 1] = this.sampleTerrainY(ix, iy) + yLift;
      positions[base + 2] = -iy;
      positions[base + 3] = ox;
      positions[base + 4] = this.sampleTerrainY(ox, oy) + yLift;
      positions[base + 5] = -oy;
    }
    const indices = [];
    for (let i = 0; i < segments; i++) {
      const n = (i + 1) % segments;
      const a = i * 2;
      const b = i * 2 + 1;
      const c = n * 2;
      const d = n * 2 + 1;
      indices.push(a, b, d, a, d, c);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setIndex(indices);
    return geo;
  }

  /**
   * Display story/quest checkpoint beacons & terrain-hugging activation radius circles in 3D space.
   * Each location: { id, x, y, radiusM, name, outsideZone? }
   * Backwards-compatible: options is optional ({ selectedId, showRoute }).
   */
  setLocations(locations = [], completedIds = [], options = null) {
    this._storyLocations = Array.isArray(locations) ? locations : [];
    this._completedLocationIds = new Set(completedIds || []);
    if (options && typeof options === "object") {
      if ("selectedId" in options) this._selectedLocationId = options.selectedId || null;
      if ("showRoute" in options) this._showLocationRoute = Boolean(options.showRoute);
    }
    this._rebuildMarkers();
  }

  /**
   * Live 3D cursor preview ring for Story Editor placement / move modes.
   */
  setHoverPreview(pos = null, radiusM = 20, valid = true) {
    if (!this.hoverPreviewGroup) return;
    if (!pos || !isFinite(pos.x) || !isFinite(pos.y)) {
      if (this._hoverPreviewState !== null) {
        this._clearGroupWithMaterials(this.hoverPreviewGroup);
        this._hoverPreviewState = null;
      }
      return;
    }
    const r = Math.max(6, Number(radiusM) || 20);
    const prev = this._hoverPreviewState;
    if (
      prev &&
      Math.hypot(prev.x - pos.x, prev.y - pos.y) < 0.45 &&
      Math.abs(prev.r - r) < 0.1 &&
      prev.valid === valid
    ) {
      return;
    }
    this._hoverPreviewState = { x: pos.x, y: pos.y, r, valid };
    this._clearGroupWithMaterials(this.hoverPreviewGroup);

    const col = valid ? "#42e3ff" : "#ff6b5b";
    const fill = new THREE.Mesh(
      this._buildTerrainDiscGeometry(pos.x, pos.y, r, 36, 0.52),
      new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: valid ? 0.16 : 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    const rim = new THREE.Mesh(
      this._buildTerrainRingGeometry(pos.x, pos.y, r - 1.15, r, 44, 0.72),
      new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    const y = this.sampleTerrainY(pos.x, pos.y);
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.85, 14, 10, 1, true),
      new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: 0.48,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    stem.position.set(pos.x, y + 7.2, -pos.y);

    const tip = new THREE.Mesh(
      new THREE.OctahedronGeometry(2.4, 0),
      new THREE.MeshBasicMaterial({ color: col })
    );
    tip.position.set(pos.x, y + 15.2, -pos.y);

    this.hoverPreviewGroup.add(fill, rim, stem, tip);
  }

  /**
   * Display verified GPS check-in pins dropped during exploration/field testing.
   * Each pin: { x, y, accuracy }
   */
  setCheckInPins(pins = []) {
    this._checkInPins = Array.isArray(pins) ? pins : [];
    this._rebuildMarkers();
  }

  _rebuildMarkers() {
    if (!this.markersGroup) return;
    this._clearGroupWithMaterials(this.markersGroup);
    this._animatedBeacons = [];
    this._locationPickMeshes = [];

    // 0. Optional terrain-following 3D route polyline between ordered checkpoints
    if (this._showLocationRoute && this._storyLocations.length >= 2) {
      const routePts = [];
      for (let i = 0; i < this._storyLocations.length - 1; i++) {
        const a = this._storyLocations[i];
        const b = this._storyLocations[i + 1];
        if (!isFinite(a.x) || !isFinite(a.y) || !isFinite(b.x) || !isFinite(b.y)) continue;
        const dist = Math.hypot(b.x - a.x, b.y - a.y);
        const steps = Math.max(2, Math.min(48, Math.ceil(dist / 12)));
        for (let s = 0; s <= steps; s++) {
          if (i > 0 && s === 0) continue;
          const t = s / steps;
          const wx = a.x + (b.x - a.x) * t;
          const wy = a.y + (b.y - a.y) * t;
          routePts.push(new THREE.Vector3(wx, this.sampleTerrainY(wx, wy) + 1.55, -wy));
        }
      }
      if (routePts.length >= 2) {
        const routeGeo = new THREE.BufferGeometry().setFromPoints(routePts);
        const routeMat = new THREE.LineBasicMaterial({
          color: "#42e3ff",
          transparent: true,
          opacity: 0.78,
        });
        const routeLine = new THREE.Line(routeGeo, routeMat);
        routeLine.renderOrder = 15;
        this.markersGroup.add(routeLine);
      }
    }

    // 1. Story / checkpoint beacons + terrain-hugging activation radius rings
    for (const loc of this._storyLocations) {
      if (!isFinite(loc.x) || !isFinite(loc.y)) continue;
      const done = this._completedLocationIds.has(loc.id);
      const selected = this._selectedLocationId && this._selectedLocationId === loc.id;
      const outside = Boolean(loc.outsideZone);
      const baseColor = selected
        ? "#42e3ff"
        : outside
          ? "#ff6b5b"
          : done
            ? "#4ee088"
            : "#ffbe3b";
      const crystalColor = selected ? "#ffd95e" : baseColor;
      const y = this.sampleTerrainY(loc.x, loc.y);
      const radius = Math.max(6, Number(loc.radiusM) || 20);

      // Terrain-hugging ground activation disc & perimeter rim (world coordinates)
      const fill = new THREE.Mesh(
        this._buildTerrainDiscGeometry(loc.x, loc.y, radius, 40, 0.46),
        new THREE.MeshBasicMaterial({
          color: baseColor,
          transparent: true,
          opacity: selected ? 0.22 : done ? 0.11 : 0.15,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      fill.renderOrder = 10;

      const rim = new THREE.Mesh(
        this._buildTerrainRingGeometry(loc.x, loc.y, Math.max(0.5, radius - (selected ? 1.45 : 1.1)), radius, 48, 0.64),
        new THREE.MeshBasicMaterial({
          color: baseColor,
          transparent: true,
          opacity: selected ? 0.98 : done ? 0.68 : 0.92,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      rim.renderOrder = 11;
      this.markersGroup.add(fill, rim);

      if (selected) {
        const halo = new THREE.Mesh(
          this._buildTerrainRingGeometry(loc.x, loc.y, radius + 1.6, radius + 2.5, 48, 0.7),
          new THREE.MeshBasicMaterial({
            color: "#ffd95e",
            transparent: true,
            opacity: 0.78,
            side: THREE.DoubleSide,
            depthWrite: false,
          })
        );
        halo.renderOrder = 12;
        this.markersGroup.add(halo);
      }

      const grp = new THREE.Group();
      grp.position.set(loc.x, y, -loc.y);

      // Center anchor dot
      const centerDot = new THREE.Mesh(
        new THREE.CircleGeometry(selected ? 2.1 : 1.5, 18),
        new THREE.MeshBasicMaterial({
          color: crystalColor,
          transparent: true,
          opacity: 0.95,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      centerDot.rotation.x = -Math.PI / 2;
      centerDot.position.y = 0.72;

      // Vertical beacon light beam + floating diamond crystal
      const beamHeight = selected ? 25 : done ? 11 : 18;
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(selected ? 0.62 : 0.45, selected ? 1.65 : 1.25, beamHeight, 10, 1, true),
        new THREE.MeshBasicMaterial({
          color: baseColor,
          transparent: true,
          opacity: selected ? 0.46 : done ? 0.22 : 0.34,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      beam.position.y = beamHeight * 0.5 + 0.2;

      const crystal = new THREE.Mesh(
        new THREE.OctahedronGeometry(selected ? 4.2 : done ? 2.4 : 3.4, 0),
        new THREE.MeshStandardMaterial({
          color: crystalColor,
          emissive: crystalColor,
          emissiveIntensity: selected ? 1.25 : done ? 0.45 : 0.95,
          roughness: 0.22,
          metalness: 0.3,
        })
      );
      crystal.position.y = selected ? 27.2 : done ? 12.2 : 20.5;

      // Invisible generous pick cylinder for crisp PC mouse selection
      const pickCyl = new THREE.Mesh(
        new THREE.CylinderGeometry(Math.max(4.5, Math.min(10, radius * 0.32)), Math.max(4.5, Math.min(10, radius * 0.32)), beamHeight + 10, 8),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      pickCyl.position.y = (beamHeight + 10) * 0.5;
      pickCyl.userData.locationId = loc.id;
      this._locationPickMeshes.push(pickCyl);

      grp.add(centerDot, beam, crystal, pickCyl);
      this.markersGroup.add(grp);
      this._animatedBeacons.push({ mesh: crystal, baseY: crystal.position.y, phase: (loc.x + loc.y) * 0.03 });
    }

    // 2. Verified GPS check-in pins (emerald flags/pins)
    for (const pin of this._checkInPins) {
      if (!isFinite(pin.x) || !isFinite(pin.y)) continue;
      const y = this.sampleTerrainY(pin.x, pin.y);
      const grp = new THREE.Group();
      grp.position.set(pin.x, y, -pin.y);

      const disc = new THREE.Mesh(
        new THREE.RingGeometry(1.6, 2.5, 24),
        new THREE.MeshBasicMaterial({
          color: "#52e09a",
          transparent: true,
          opacity: 0.9,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      );
      disc.rotation.x = -Math.PI / 2;
      disc.position.y = 0.45;

      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.24, 0.24, 7.5, 8),
        new THREE.MeshStandardMaterial({ color: "#eaf4f0", roughness: 0.4 })
      );
      stem.position.y = 3.9;

      const head = new THREE.Mesh(
        new THREE.SphereGeometry(1.65, 12, 10),
        new THREE.MeshStandardMaterial({
          color: "#44dd8a",
          emissive: "#28b86a",
          emissiveIntensity: 0.7,
          roughness: 0.3,
        })
      );
      head.position.y = 8.4;

      grp.add(disc, stem, head);
      this.markersGroup.add(grp);
    }
  }

  setReliefScale(scale) {
    const clamped = Math.max(0.5, Math.min(3.5, Number(scale) || 2.0));
    if (Math.abs(clamped - this.reliefScale) < 0.01) return;
    this.reliefScale = clamped;
    this._rebuildWorldForRelief();
  }

  setOption(key, val) {
    this.options[key] = val;
    if (key === "showTrees" && this.botanicalHandle) {
      this.botanicalHandle.group.visible = val;
      this._markShadowsDirty();
    }
    if (key === "showBoundary") {
      this.boundaryGroup.visible = val;
    }
    if (key === "showLabels" && this.labelLayer) {
      this.labelLayer.style.display = val ? "block" : "none";
    }
  }

  updateBuildingOverride(buildingId, overrideObj) {
    if (!overrideObj || Object.keys(overrideObj).length === 0) {
      delete this.overrides[buildingId];
    } else {
      this.overrides[buildingId] = overrideObj;
    }
    const idx = this.buildings.findIndex((b) => b.id === buildingId);
    if (idx === -1) return null;

    const old = this.buildings[idx];
    old.meshGroup?.traverse((o) => { if (o.geometry) o.geometry.dispose(); });

    const updated = buildSingleBuilding3D(
      old.raw,
      this.overrides[buildingId],
      (x, y) => this.sampleTerrainY(x, y),
      this.bldgMatMgr
    );
    this.buildings[idx] = updated;
    this._rebuildBatchedBuildings();
    this._syncSelectionHighlight();
    return updated;
  }

  _buildHighlightBox(b, colorHex) {
    if (!b) return null;
    const pts = b.raw.pts;
    const y0 = b.baseY + 0.5;
    const y1 = b.eaveY + 1.0;
    const verts = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], c = pts[(i + 1) % pts.length];
      verts.push(
        new THREE.Vector3(a[0], y1, -a[1]), new THREE.Vector3(c[0], y1, -c[1]),
        new THREE.Vector3(a[0], y0, -a[1]), new THREE.Vector3(c[0], y0, -c[1]),
        new THREE.Vector3(a[0], y0, -a[1]), new THREE.Vector3(a[0], y1, -a[1])
      );
    }
    const geo = new THREE.BufferGeometry().setFromPoints(verts);
    const mat = new THREE.LineBasicMaterial({ color: colorHex, depthTest: false });
    const segs = new THREE.LineSegments(geo, mat);
    segs.renderOrder = 99;
    return segs;
  }

  _syncSelectionHighlight() {
    if (this.selectionOutline) {
      this.worldRoot.remove(this.selectionOutline);
      this.selectionOutline.geometry.dispose();
      this.selectionOutline = null;
    }
    if (this.selectedBuildingId) {
      const b = this.buildings.find((x) => x.id === this.selectedBuildingId);
      if (b) {
        this.selectionOutline = this._buildHighlightBox(b, "#ffd248");
        this.worldRoot.add(this.selectionOutline);
      }
    }

    if (this.hoverOutline) {
      this.worldRoot.remove(this.hoverOutline);
      this.hoverOutline.geometry.dispose();
      this.hoverOutline = null;
    }
    if (this.hoveredBuildingId && this.hoveredBuildingId !== this.selectedBuildingId) {
      const b = this.buildings.find((x) => x.id === this.hoveredBuildingId);
      if (b) {
        this.hoverOutline = this._buildHighlightBox(b, "#72e8ff");
        this.worldRoot.add(this.hoverOutline);
      }
    }
  }

  setSelectedBuilding(id) {
    if (this.selectedBuildingId === id) return;
    this.selectedBuildingId = id;
    this._syncSelectionHighlight();
  }

  setHoveredBuilding(id) {
    if (this.hoveredBuildingId === id) return;
    this.hoveredBuildingId = id;
    this._syncSelectionHighlight();
  }

  resize(width, height) {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.renderer.setSize(w, h, false);
    this.threeCam.aspect = w / h;
    this.threeCam.updateProjectionMatrix();
  }

  /**
   * Position the 3D telephoto miniature camera from orbit target (tx, ty), distance, yaw, pitch.
   */
  syncCamera(cam) {
    const targetY = this.sampleTerrainY(cam.tx, cam.ty);
    const horiz = Math.cos(cam.pitch) * cam.distance;
    const vert = Math.sin(cam.pitch) * cam.distance;

    // yaw = 0 looks due North (-Z) from South (+Z); negative yaw looks NNE like Tiny Prague
    const cx = cam.tx + Math.sin(cam.yaw) * horiz;
    const cz = -cam.ty + Math.cos(cam.yaw) * horiz;
    const cy = targetY + vert;

    this.threeCam.position.set(cx, cy, cz);
    this.threeCam.lookAt(cam.tx, targetY, -cam.ty);
    this.threeCam.updateMatrixWorld();

    // On-demand follow-camera shadow frustum: ONLY re-bakes shadow map when camera moves/zooms!
    const radius = Math.max(90, Math.min(960, cam.distance * 0.62));
    const snap = (radius * 2) / 256;
    const sx = Math.round(cam.tx / snap) * snap;
    const sz = Math.round(-cam.ty / snap) * snap;
    const st = this._lastShadowState;
    const now = performance.now();
    const moved =
      !isFinite(st.x) ||
      Math.hypot(sx - st.x, sz - st.z) > Math.max(12, radius * 0.08) ||
      Math.abs(radius - st.r) > Math.max(14, radius * 0.10);

    if (moved && now - st.t > 140) {
      const dir = this._sunDirOffset || new THREE.Vector3(-650, 780, 420);
      this.sunLight.target.position.set(sx, targetY, sz);
      this.sunLight.position.set(sx + dir.x, targetY + dir.y, sz + dir.z);
      const sc = this.sunLight.shadow.camera;
      sc.left = -radius;
      sc.right = radius;
      sc.top = radius;
      sc.bottom = -radius;
      sc.updateProjectionMatrix();
      st.x = sx;
      st.z = sz;
      st.r = radius;
      st.t = now;
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  /**
   * Raycast NDC screen coordinates (-1..1) onto the real 3D sloped Motol terrain mesh.
   */
  raycastTerrain(ndcX, ndcY) {
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.threeCam);
    if (this.terrainMesh) {
      const hits = this.raycaster.intersectObject(this.terrainMesh, false);
      if (hits.length > 0) {
        const pt = hits[0].point;
        return { x: pt.x, y: -pt.z };
      }
    }
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.sampleTerrainY(0, 0));
    const pt = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(plane, pt)) {
      return { x: pt.x, y: -pt.z };
    }
    return { x: 0, y: 0 };
  }

  /**
   * Fast exact 3D building picking against the ~35 material-batched meshes!
   */
  hitTestBuildingNdc(ndcX, ndcY) {
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.threeCam);
    const hits = this.raycaster.intersectObjects(this.buildingPickMeshes, false);
    if (hits.length > 0) {
      const pt = hits[0].point;
      const wx = pt.x;
      const wy = -pt.z;
      // 1. Exact footprint match
      for (const b of this.buildings) {
        if (Math.hypot(b.cx - wx, b.cy - wy) > 85) continue;
        if (pointInPolygon(wx, wy, b.raw.pts)) return b;
      }
      // 2. Fallback for eaves overhang / outer wall faces (within 3.5m)
      let best = null;
      let bestD = 4.0;
      for (const b of this.buildings) {
        const d = Math.hypot(b.cx - wx, b.cy - wy);
        if (d > 85) continue;
        for (const [px, py] of b.raw.pts) {
          const pd = Math.hypot(px - wx, py - wy);
          if (pd < bestD) {
            bestD = pd;
            best = b;
          }
        }
      }
      return best;
    }
    return null;
  }

  /**
   * Raycast NDC screen coordinates against 3D story checkpoint beacons.
   * Returns matched location ID or null.
   */
  hitTestLocationNdc(ndcX, ndcY) {
    if (!this._locationPickMeshes || this._locationPickMeshes.length === 0) return null;
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.threeCam);
    const hits = this.raycaster.intersectObjects(this._locationPickMeshes, false);
    if (hits.length > 0) {
      return hits[0].object?.userData?.locationId || null;
    }
    return null;
  }

  /**
   * Project world meters (x, y) + height offset onto canvas CSS pixel coordinates.
   */
  projectWorldToScreen(x, y, extraY = 0) {
    const rect = this.canvas.getBoundingClientRect();
    const v = new THREE.Vector3(x, this.sampleTerrainY(x, y) + extraY, -y);
    v.project(this.threeCam);
    const visible = v.z <= 1 && v.x >= -1.05 && v.x <= 1.05 && v.y >= -1.05 && v.y <= 1.05;
    return {
      x: (v.x * 0.5 + 0.5) * rect.width,
      y: (-v.y * 0.5 + 0.5) * rect.height,
      visible,
    };
  }

  /**
   * Convert pointer drag delta (dx, dy in CSS pixels) into smooth ground-plane world pan matching current yaw!
   */
  screenDeltaToWorldPan(dxPx, dyPx, cam, viewportHeight) {
    const fovRad = (this.threeCam.fov * Math.PI) / 180;
    const worldPerPx = (2 * cam.distance * Math.tan(fovRad * 0.5)) / Math.max(1, viewportHeight);
    const rightScale = worldPerPx;
    const fwdScale = worldPerPx / Math.max(0.28, Math.sin(cam.pitch));

    const cosY = Math.cos(cam.yaw);
    const sinY = Math.sin(cam.yaw);
    // Camera right vector in world (x, y) is (cosY, sinY); camera forward vector is (-sinY, cosY)
    const moveRight = -dxPx * rightScale;
    const moveFwd = dyPx * fwdScale;
    return {
      dx: moveRight * cosY + moveFwd * -sinY,
      dy: moveRight * sinY + moveFwd * cosY,
    };
  }

  _updateLivingActors(dt, player, walkTarget, cam) {
    this.livingWorld.update(dt, this.themeName);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    // 1. Dynamic vehicles (cars, vans, taxis, ambulance, Trabants, MHD buses) hugging 3D slopes!
    const vehicles = this.livingWorld.vehicles;
    const showLights = this.themeName !== "day";
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      const vy = this.sampleTerrainY(v.x, v.y);
      const ux = Math.cos(v.angle), uy = Math.sin(v.angle);
      const slopeY = this.sampleTerrainY(v.x + ux * 2.2, v.y + uy * 2.2) - this.sampleTerrainY(v.x - ux * 2.2, v.y - uy * 2.2);
      const pitchSlope = Math.atan2(slopeY, 4.4);

      const isBus = v.kind === "bus";
      const isVan = v.kind === "van" || v.kind === "ambulance";
      const sx = isBus ? 2.55 : isVan ? 1.28 : v.kind === "trabant" ? 0.85 : 1.0;
      const sy = isBus ? 1.85 : isVan ? 1.32 : 1.0;
      const sz = isBus ? 1.35 : isVan ? 1.12 : 0.94;

      dummy.position.set(v.x, vy, -v.y);
      dummy.rotation.order = "YXZ";
      dummy.rotation.set(0, Math.atan2(uy, ux), pitchSlope);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      this.dynVehiclesMesh.setMatrixAt(i, dummy.matrix);

      // Ambulance flashing roof tint or vehicle body color
      if (v.kind === "ambulance" && Math.sin(this.time * 12) > 0.2) {
        color.set("#4ca8ff");
      } else {
        color.set(v.color || "#d0d4d8");
      }
      this.dynVehiclesMesh.setColorAt(i, color);

      // Night headlights on moving vehicles
      if (showLights && v.state !== "parked") {
        const frontOff = 2.08 * sx;
        dummy.position.set(v.x + ux * frontOff, vy + 0.55 * sy, -(v.y + uy * frontOff));
        dummy.scale.set(1, 1, sz);
        dummy.updateMatrix();
        this.headlightsMesh.setMatrixAt(i, dummy.matrix);
      } else {
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        this.headlightsMesh.setMatrixAt(i, dummy.matrix);
      }
    }
    this.dynVehiclesMesh.instanceMatrix.needsUpdate = true;
    if (this.dynVehiclesMesh.instanceColor) this.dynVehiclesMesh.instanceColor.needsUpdate = true;
    this.headlightsMesh.instanceMatrix.needsUpdate = true;

    // 2. Articulated Tatra T3 Trams gliding along Plzeňská
    for (const tr of this.trams) {
      const track = this.tramTracks[tr.trackIdx];
      if (!track) continue;
      tr.progress += (tr.dir * tr.speed * dt) / track.total;
      if (tr.progress > 1) tr.progress -= 1;
      if (tr.progress < 0) tr.progress += 1;
      const st = this._sampleTrack(track, tr.progress);
      const gy = this.sampleTerrainY(st.x, st.y);
      tr.mesh.position.set(st.x, gy + 0.15, -st.y);
      tr.mesh.rotation.y = st.angle + (tr.dir < 0 ? Math.PI : 0);
    }

    // 3. ~125 Animated 1:1 3D Residents + Leashed Dogs + Bouncing Balls
    const peds = this.livingWorld.pedestrians;
    let dogIdx = 0;
    for (let i = 0; i < peds.length; i++) {
      const p = peds[i];
      if (!p.visible) {
        dummy.scale.set(0, 0, 0);
        dummy.updateMatrix();
        this.pedsMesh.setMatrixAt(i, dummy.matrix);
        continue;
      }
      const py = this.sampleTerrainY(p.x, p.y);
      const bob = p.role === "beach" ? 0 : Math.abs(Math.sin(p.phase || 0)) * 0.14;
      dummy.position.set(p.x, py + bob, -p.y);
      dummy.rotation.set(p.role === "beach" ? Math.PI * 0.48 : 0, Math.atan2(p.uy || 0, p.ux || 1), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      this.pedsMesh.setMatrixAt(i, dummy.matrix);
      color.set(p.outfit?.coat || "#446282");
      this.pedsMesh.setColorAt(i, color);

      if (p.hasDog && this.dogsMesh && dogIdx < this.dogsMesh.count) {
        const dx = p.x + (p.ux || 1) * 1.15;
        const dy = p.y + (p.uy || 0) * 1.15;
        dummy.position.set(dx, this.sampleTerrainY(dx, dy) + Math.abs(Math.sin((p.phase || 0) * 1.6)) * 0.08, -dy);
        dummy.rotation.set(0, Math.atan2(p.uy || 0, p.ux || 1), 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        this.dogsMesh.setMatrixAt(dogIdx, dummy.matrix);
        color.set(p.dogColor || "#b4824c");
        this.dogsMesh.setColorAt(dogIdx, color);
        dogIdx++;
      }
    }
    this.pedsMesh.instanceMatrix.needsUpdate = true;
    if (this.pedsMesh.instanceColor) this.pedsMesh.instanceColor.needsUpdate = true;
    if (this.dogsMesh) {
      this.dogsMesh.instanceMatrix.needsUpdate = true;
      if (this.dogsMesh.instanceColor) this.dogsMesh.instanceColor.needsUpdate = true;
    }

    // Bouncing sports court balls
    for (let i = 0; i < this.livingWorld.courtBalls.length; i++) {
      const b = this.livingWorld.courtBalls[i];
      const bm = this.ballMeshes[i];
      if (!bm) continue;
      const bounce = Math.abs(Math.sin(b.phase || 0)) * 1.6;
      bm.position.set(b.x, this.sampleTerrainY(b.x, b.y) + 0.28 + bounce, -b.y);
    }

    // 4. Animated Traffic Lights on Plzeňská
    if (this.microHandle) {
      for (const tl of this.microHandle.trafficLightSets) {
        const isGreen = ((this.time + tl.phase) % 14) < 8;
        tl.greenMat.emissiveIntensity = isGreen ? 2.2 : 0.08;
        tl.redMat.emissiveIntensity = isGreen ? 0.08 : 2.2;
      }
    }

    // 5. True 1:1 3D Player Runner & 3D GPS Accuracy Circle
    const showPlayer = player && player.visible !== false && isFinite(player.x) && isFinite(player.y);
    this.playerGroup.visible = showPlayer;
    if (showPlayer) {
      const pY = this.sampleTerrainY(player.x, player.y);
      const pBob = player.isMoving ? Math.abs(Math.sin(this.time * 11)) * 0.16 : 0;
      this.playerGroup.position.set(player.x, pY + pBob, -player.y);
      this.playerGroup.rotation.y = player.headingRad || 0;

      // Gentle locator ring scales gently when zoomed out so tiny 1:1 runner stays easy to find
      const ringAlpha = Math.max(0.24, Math.min(0.92, (cam.distance - 70) / 480));
      const ringScale = Math.max(1.0, Math.min(8.5, cam.distance / 155));
      this.playerRingMat.opacity = ringAlpha;
      this.playerRing.scale.set(ringScale, ringScale, 1);

      // 3D GPS accuracy radius ring
      if (this.gpsAccuracyGroup && player.gpsAccuracy && player.gpsAccuracy > 0) {
        const r = Math.max(4, Math.min(85, player.gpsAccuracy));
        this.gpsAccuracyGroup.visible = true;
        this.gpsAccuracyGroup.position.set(player.x, pY + 0.42, -player.y);
        this.gpsAccuracyGroup.scale.set(r, 1, r);
      } else if (this.gpsAccuracyGroup) {
        this.gpsAccuracyGroup.visible = false;
      }
    } else if (this.gpsAccuracyGroup) {
      this.gpsAccuracyGroup.visible = false;
    }

    // 6. Gentle floating animation on 3D story/checkpoint beacon crystals
    for (const b of this._animatedBeacons) {
      b.mesh.position.y = b.baseY + Math.sin(this.time * 2.4 + b.phase) * 1.4;
      b.mesh.rotation.y = this.time * 1.1 + b.phase;
    }

    // Walk target pulse ring
    if (walkTarget) {
      this.targetRing.visible = true;
      const pulse = 1.0 + Math.sin(this.time * 6) * 0.22;
      this.targetRing.position.set(walkTarget.x, this.sampleTerrainY(walkTarget.x, walkTarget.y) + 0.35, -walkTarget.y);
      this.targetRing.scale.set(pulse, pulse, 1);
    } else {
      this.targetRing.visible = false;
    }
  }

  _updateStreetLabels(cam) {
    if (!this.labelLayer || !this.options.showLabels) return;
    const rect = this.canvas.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    const v = new THREE.Vector3();
    const placed = [];

    for (const lb of this.streetLabels) {
      if (cam.distance > lb.maxDist) {
        lb.el.style.display = "none";
        continue;
      }
      v.set(lb.x, this.sampleTerrainY(lb.x, lb.y) + 4.5, -lb.y);
      v.project(this.threeCam);
      if (v.z > 1 || v.x < -0.96 || v.x > 0.96 || v.y < -0.92 || v.y > 0.92) {
        lb.el.style.display = "none";
        continue;
      }
      const sx = (v.x * 0.5 + 0.5) * w;
      const sy = (-v.y * 0.5 + 0.5) * h;

      // Simple screen-space de-cluttering so street labels never pile on top of each other
      let overlap = false;
      for (const p of placed) {
        if (Math.abs(p.x - sx) < 92 && Math.abs(p.y - sy) < 22) {
          overlap = true;
          break;
        }
      }
      if (overlap) {
        lb.el.style.display = "none";
        continue;
      }
      placed.push({ x: sx, y: sy });
      lb.el.style.display = "block";
      lb.el.style.transform = `translate3d(${Math.round(sx)}px, ${Math.round(sy)}px, 0) translate(-50%, -50%)`;
    }
  }

  render(camera, player, walkTarget, dt) {
    if (this.contextLost) return;
    this.time += dt;

    // Smooth FPS readout
    this._fpsFrames++;
    this._fpsAccum += dt;
    if (this._fpsAccum >= 0.35) {
      const inst = this._fpsFrames / this._fpsAccum;
      this.fps = this.fps * 0.6 + inst * 0.4;
      this._fpsFrames = 0;
      this._fpsAccum = 0;
    }

    // Gentle water shimmer scroll
    if (this.textures.waterBump) {
      this.textures.waterBump.offset.x = (this.time * 0.014) % 1;
      this.textures.waterBump.offset.y = (this.time * 0.008) % 1;
    }

    this.syncCamera(camera);
    this._updateLivingActors(dt, player, walkTarget, camera);
    this.renderer.render(this.scene, this.threeCam);
    this._updateStreetLabels(camera);
  }
}
