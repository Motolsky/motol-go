/**
 * Motol GPS — Realistic Procedural 3D Textures & Ultra-HD Draped Terrain Baker (V0.6.0)
 * Zero external assets / 100% deterministic canvas-generated PBR textures:
 *  - Curved Prague terracotta clay roof tiles (+ bump)
 *  - Dark slate / metal roof & panelák gravel flat roof (+ bump)
 *  - Hyper-detailed architectural facades: Panelák (panels, windows, loggias),
 *    Prague Villa stucco (mullioned windows, sills, cornices), Commercial glass,
 *    plus matching Night emissive window maps
 *  - Prague quarry-stone hillside retaining wall plinth texture
 *  - Organic bumpy leaf-cluster canopy texture (for lush realistic trees, zero plastic look)
 *  - Animated water ripple bump texture
 *  - 4096×2048 Ultra-HD draped terrain canvas mapped directly onto the 3D ČÚZK DMR 5G mesh
 */

import * as THREE from "../../vendor/three.module.min.js";
import { mulberry32 } from "./iso-math.js";

function makeCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function toRepeatTex(canvas, isColor = true, repeatX = 1, repeatY = 1, maxAniso = 8) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAniso;
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Curved terracotta roof tile albedo (white-neutral tintable) + bump map.
 */
function buildTerracottaRoofTextures(maxAniso) {
  const size = 256;
  const c = makeCanvas(size, size);
  const g = c.getContext("2d");
  const b = makeCanvas(size, size);
  const bg = b.getContext("2d");
  const rand = mulberry32(30199);

  g.fillStyle = "#d8d0c8";
  g.fillRect(0, 0, size, size);
  bg.fillStyle = "#707070";
  bg.fillRect(0, 0, size, size);

  const cols = 16;
  const rows = 16;
  const tw = size / cols;
  const th = size / rows;

  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (tw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const x = col * tw + off;
      const y = r * th;
      const v = 212 + Math.floor((rand() - 0.5) * 44);
      const warm = Math.floor((rand() - 0.3) * 18);
      // Slight per-tile tonal variation (multiplies with building roofColor!)
      const grad = g.createLinearGradient(x, y, x + tw, y + th);
      grad.addColorStop(0, `rgb(${Math.min(255, v + warm)}, ${Math.min(255, v - 4)}, ${Math.max(150, v - 14)})`);
      grad.addColorStop(0.75, `rgb(${Math.max(140, v - 18)}, ${Math.max(130, v - 22)}, ${Math.max(120, v - 28)})`);
      grad.addColorStop(1, `rgb(${Math.max(95, v - 62)}, ${Math.max(90, v - 66)}, ${Math.max(84, v - 70)})`);
      g.fillStyle = grad;
      g.fillRect(x, y, tw - 0.6, th - 0.8);

      // Horizontal overlap shadow line
      g.fillStyle = "rgba(38, 18, 10, 0.34)";
      g.fillRect(x, y + th - 2.2, tw, 2.2);
      // Subtle curved flute shadow
      g.fillStyle = "rgba(30, 14, 8, 0.18)";
      g.fillRect(x + tw - 1.5, y, 1.5, th);

      // Bump height
      const bGrad = bg.createLinearGradient(x, y, x, y + th);
      bGrad.addColorStop(0, "#d8d8d8");
      bGrad.addColorStop(0.8, "#909090");
      bGrad.addColorStop(1, "#262626");
      bg.fillStyle = bGrad;
      bg.fillRect(x + 1, y, tw - 2, th);
    }
  }

  return {
    map: toRepeatTex(c, true, 1, 1, maxAniso),
    bumpMap: toRepeatTex(b, false, 1, 1, maxAniso),
  };
}

/**
 * Gravel / tar-seam flat panelák roof texture + bump.
 */
function buildFlatRoofTextures(maxAniso) {
  const size = 256;
  const c = makeCanvas(size, size);
  const g = c.getContext("2d");
  const b = makeCanvas(size, size);
  const bg = b.getContext("2d");
  const rand = mulberry32(44192);

  g.fillStyle = "#c8ccd0";
  g.fillRect(0, 0, size, size);
  bg.fillStyle = "#808080";
  bg.fillRect(0, 0, size, size);

  // Subtle bituminous roll seams
  for (let y = 0; y < size; y += 32) {
    g.fillStyle = "rgba(30, 34, 40, 0.16)";
    g.fillRect(0, y, size, 2);
    g.fillStyle = "rgba(255, 255, 255, 0.08)";
    g.fillRect(0, y + 2, size, 1);
    bg.fillStyle = "#565656";
    bg.fillRect(0, y, size, 2);
  }

  // Fine gravel & weathering blotches
  for (let i = 0; i < 6500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const s = 1 + rand() * 2.2;
    const dark = rand() > 0.45;
    g.fillStyle = dark ? "rgba(26, 30, 36, 0.14)" : "rgba(248, 250, 252, 0.14)";
    g.fillRect(x, y, s, s);
    bg.fillStyle = dark ? "#646464" : "#a4a4a4";
    bg.fillRect(x, y, s, s);
  }

  return {
    map: toRepeatTex(c, true, 1, 1, maxAniso),
    bumpMap: toRepeatTex(b, false, 1, 1, maxAniso),
  };
}

/**
 * Architectural facade texture generator (tintable white/neutral stucco + detailed windows + night emissive).
 * 1 UV unit = 12 m horizontally × 12 m vertically (4 floors × 4 window bays).
 */
function buildFacadeSet(style, maxAniso) {
  const size = 512;
  const c = makeCanvas(size, size);
  const g = c.getContext("2d");
  const e = makeCanvas(size, size);
  const eg = e.getContext("2d");
  const b = makeCanvas(size, size);
  const bg = b.getContext("2d");
  const rand = mulberry32(style === "panelak" ? 7711 : style === "villa" ? 8822 : 9933);

  // Base wall (neutral bright so material.color tints cleanly to exact building wallColor!)
  g.fillStyle = "#f2f0ec";
  g.fillRect(0, 0, size, size);
  eg.fillStyle = "#000000";
  eg.fillRect(0, 0, size, size);
  bg.fillStyle = "#c8c8c8";
  bg.fillRect(0, 0, size, size);

  // Subtle plaster / concrete micro-grain
  for (let i = 0; i < 9000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = rand() > 0.5 ? "rgba(255,255,255,0.08)" : "rgba(40,36,32,0.065)";
    g.fillStyle = v;
    g.fillRect(x, y, 2, 2);
  }

  const floors = 4;
  const bays = style === "commercial" ? 6 : 4;
  const fh = size / floors;
  const bw = size / bays;

  for (let f = 0; f < floors; f++) {
    const fy = f * fh;

    if (style === "panelak") {
      // Concrete slab horizontal & vertical panel seams
      g.fillStyle = "rgba(44, 48, 54, 0.22)";
      g.fillRect(0, fy, size, 2.5);
      bg.fillStyle = "#7c7c7c";
      bg.fillRect(0, fy, size, 3);
      // Subtle floor spandrel band
      g.fillStyle = "rgba(0, 0, 0, 0.045)";
      g.fillRect(0, fy + fh - 26, size, 24);
    } else if (style === "villa") {
      // Classical subtle cornice molding between floors
      g.fillStyle = "rgba(255, 255, 255, 0.28)";
      g.fillRect(0, fy + 2, size, 3);
      g.fillStyle = "rgba(50, 42, 34, 0.16)";
      g.fillRect(0, fy + 5, size, 2);
      bg.fillStyle = "#e6e6e6";
      bg.fillRect(0, fy + 2, size, 4);
    } else {
      // Commercial horizontal spandrel mullion
      g.fillStyle = "rgba(38, 46, 56, 0.24)";
      g.fillRect(0, fy, size, 6);
    }

    for (let col = 0; col < bays; col++) {
      const bx = col * bw;

      if (style === "panelak") {
        g.fillStyle = "rgba(44, 48, 54, 0.14)";
        g.fillRect(bx, fy, 2, fh);

        const isLoggia = col === 1 || col === 2;
        const wx = bx + (isLoggia ? 8 : 16);
        const ww = bw - (isLoggia ? 16 : 32);
        const wy = fy + 20;
        const wh = fh - (isLoggia ? 44 : 52);

        // Recessed window / loggia dark cavity
        const glassGrad = g.createLinearGradient(wx, wy, wx + ww, wy + wh);
        glassGrad.addColorStop(0, "#1c2c3c");
        glassGrad.addColorStop(0.45, "#2b4258");
        glassGrad.addColorStop(1, "#182430");
        g.fillStyle = glassGrad;
        g.fillRect(wx, wy, ww, wh);
        bg.fillStyle = "#343434";
        bg.fillRect(wx, wy, ww, wh);

        // Sky reflection diagonal glint
        g.fillStyle = "rgba(185, 218, 244, 0.18)";
        g.beginPath();
        g.moveTo(wx + 3, wy + 3);
        g.lineTo(wx + ww * 0.58, wy + 3);
        g.lineTo(wx + ww * 0.22, wy + wh - 3);
        g.lineTo(wx + 3, wy + wh - 3);
        g.closePath();
        g.fill();

        // Crisp white PVC window frames + vertical mullions
        g.strokeStyle = "#e8ecee";
        g.lineWidth = 3.2;
        g.strokeRect(wx + 1.5, wy + 1.5, ww - 3, wh - 3);
        g.fillStyle = "#e8ecee";
        g.fillRect(wx + ww * 0.5 - 1.5, wy, 3, wh);
        if (isLoggia) {
          g.fillRect(wx + ww * 0.25 - 1, wy, 2, wh);
          g.fillRect(wx + ww * 0.75 - 1, wy, 2, wh);
          // Balcony concrete parapet railing & shadow
          g.fillStyle = "rgba(25, 30, 36, 0.35)";
          g.fillRect(wx - 2, wy + wh + 2, ww + 4, 20);
          g.fillStyle = "#d8dad6";
          g.fillRect(wx - 2, wy + wh + 6, ww + 4, 15);
          g.fillStyle = "#5a626a";
          g.fillRect(wx - 2, wy + wh + 4, ww + 4, 3);
          bg.fillStyle = "#f2f2f2";
          bg.fillRect(wx - 2, wy + wh + 6, ww + 4, 15);
        } else {
          // Crisp metal sill
          g.fillStyle = "#cfd4d8";
          g.fillRect(wx - 3, wy + wh + 1, ww + 6, 4.5);
          g.fillStyle = "rgba(20, 24, 30, 0.28)";
          g.fillRect(wx - 2, wy + wh + 5.5, ww + 4, 3);
        }

        // Night lit window (deterministic varied rooms!)
        const litRoll = rand();
        if (litRoll < 0.52) {
          const warm = litRoll < 0.40;
          eg.fillStyle = warm ? "#ffcf74" : "#9ed2ff";
          eg.fillRect(wx + 4, wy + 4, ww - 8, wh - 8);
          // Keep mullions dark over lit glass
          eg.fillStyle = "#181818";
          eg.fillRect(wx + ww * 0.5 - 1.5, wy, 3, wh);
        }
      } else if (style === "villa") {
        // Tall classical Prague villa windows with stone trim, sills, and 4-pane mullions
        const wx = bx + 26;
        const ww = bw - 52;
        const wy = fy + 24;
        const wh = fh - 48;

        // Subtle plaster window surround
        g.fillStyle = "rgba(255, 253, 248, 0.45)";
        g.fillRect(wx - 5, wy - 5, ww + 10, wh + 10);
        bg.fillStyle = "#e8e8e8";
        bg.fillRect(wx - 5, wy - 5, ww + 10, wh + 10);

        const glassGrad = g.createLinearGradient(wx, wy, wx + ww, wy + wh);
        glassGrad.addColorStop(0, "#1c2836");
        glassGrad.addColorStop(0.5, "#2b3e52");
        glassGrad.addColorStop(1, "#16202a");
        g.fillStyle = glassGrad;
        g.fillRect(wx, wy, ww, wh);
        bg.fillStyle = "#2e2e2e";
        bg.fillRect(wx, wy, ww, wh);

        // Curtains / interior depth + sky reflection
        g.fillStyle = "rgba(235, 228, 212, 0.22)";
        g.fillRect(wx + 3, wy + 3, 10, wh - 6);
        g.fillRect(wx + ww - 13, wy + 3, 10, wh - 6);

        g.fillStyle = "rgba(190, 222, 248, 0.16)";
        g.beginPath();
        g.moveTo(wx + 4, wy + 4);
        g.lineTo(wx + ww * 0.65, wy + 4);
        g.lineTo(wx + ww * 0.25, wy + wh - 4);
        g.lineTo(wx + 4, wy + wh - 4);
        g.closePath();
        g.fill();

        // Crisp white wooden sash frame + T-mullion
        g.strokeStyle = "#f4f2ec";
        g.lineWidth = 3.5;
        g.strokeRect(wx + 1.5, wy + 1.5, ww - 3, wh - 3);
        g.fillStyle = "#f4f2ec";
        g.fillRect(wx + ww * 0.5 - 1.5, wy, 3, wh);
        g.fillRect(wx, wy + wh * 0.34, ww, 3);

        // Window sill + cast shadow
        g.fillStyle = "#dcd8ce";
        g.fillRect(wx - 6, wy + wh + 2, ww + 12, 5.5);
        g.fillStyle = "rgba(28, 22, 18, 0.28)";
        g.fillRect(wx - 5, wy + wh + 7.5, ww + 10, 4);

        const litRoll = rand();
        if (litRoll < 0.48) {
          eg.fillStyle = litRoll < 0.42 ? "#ffca6a" : "#ffe6a8";
          eg.fillRect(wx + 4, wy + 4, ww - 8, wh - 8);
          eg.fillStyle = "#201a14";
          eg.fillRect(wx + ww * 0.5 - 1.5, wy, 3, wh);
          eg.fillRect(wx, wy + wh * 0.34, ww, 3);
        }
      } else {
        // Commercial / modern glass ribbon windows
        const wx = bx + 6;
        const ww = bw - 12;
        const wy = fy + 16;
        const wh = fh - 34;

        const glassGrad = g.createLinearGradient(wx, wy, wx, wy + wh);
        glassGrad.addColorStop(0, "#243b4e");
        glassGrad.addColorStop(0.5, "#36546c");
        glassGrad.addColorStop(1, "#1e3040");
        g.fillStyle = glassGrad;
        g.fillRect(wx, wy, ww, wh);
        bg.fillStyle = "#484848";
        bg.fillRect(wx, wy, ww, wh);

        g.strokeStyle = "#424c56";
        g.lineWidth = 3;
        g.strokeRect(wx, wy, ww, wh);

        if (rand() < 0.44) {
          eg.fillStyle = "#ffd98a";
          eg.fillRect(wx + 3, wy + 3, ww - 6, wh - 6);
        }
      }
    }
  }

  return {
    map: toRepeatTex(c, true, 1, 1, maxAniso),
    bumpMap: toRepeatTex(b, false, 1, 1, maxAniso),
    emissiveMap: toRepeatTex(e, true, 1, 1, maxAniso),
  };
}

/**
 * Prague quarry-stone hillside retaining wall / building foundation plinth texture.
 */
function buildStonePlinthTextures(maxAniso) {
  const size = 256;
  const c = makeCanvas(size, size);
  const g = c.getContext("2d");
  const b = makeCanvas(size, size);
  const bg = b.getContext("2d");
  const rand = mulberry32(55123);

  g.fillStyle = "#6e6a62";
  g.fillRect(0, 0, size, size);
  bg.fillStyle = "#404040";
  bg.fillRect(0, 0, size, size);

  const rows = 10;
  const rh = size / rows;
  for (let r = 0; r < rows; r++) {
    let x = -(rand() * 18);
    while (x < size) {
      const w = 22 + rand() * 34;
      const v = 106 + Math.floor((rand() - 0.5) * 34);
      const warm = Math.floor((rand() - 0.5) * 14);
      g.fillStyle = `rgb(${v + warm}, ${v + Math.floor(warm * 0.5)}, ${v - 6})`;
      g.fillRect(x + 2, r * rh + 2, w - 3, rh - 3.5);
      // Stone highlight top edge
      g.fillStyle = "rgba(255, 250, 240, 0.14)";
      g.fillRect(x + 2, r * rh + 2, w - 3, 2);

      const bv = 155 + Math.floor((rand() - 0.5) * 50);
      bg.fillStyle = `rgb(${bv},${bv},${bv})`;
      bg.fillRect(x + 2, r * rh + 2, w - 3, rh - 3.5);
      x += w;
    }
  }

  return {
    map: toRepeatTex(c, true, 1, 1, maxAniso),
    bumpMap: toRepeatTex(b, false, 1, 1, maxAniso),
  };
}

/**
 * Rich organic bumpy leaf-cluster texture + bump map for lush realistic 3D tree canopies!
 * Neutral white/grey scale with leafy speckles so per-instance colors tint naturally without plastic sheen.
 */
function buildFoliageTextures(maxAniso) {
  const size = 256;
  const c = makeCanvas(size, size);
  const g = c.getContext("2d");
  const b = makeCanvas(size, size);
  const bg = b.getContext("2d");
  const rand = mulberry32(819201);

  g.fillStyle = "#dce2d2";
  g.fillRect(0, 0, size, size);
  bg.fillStyle = "#686868";
  bg.fillRect(0, 0, size, size);

  // Overlapping leafy puffs (dark gaps -> rich leaf tufts -> sunlit leaf tips)
  for (let i = 0; i < 1800; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 2.5 + rand() * 6.5;
    const shade = 175 + Math.floor(rand() * 80);
    const warm = Math.floor((rand() - 0.35) * 20);
    g.fillStyle = `rgba(${Math.min(255, shade + warm)}, ${Math.min(255, shade + 8)}, ${Math.max(120, shade - 14)}, 0.72)`;
    // Wrap around edges for seamless tiling
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        if (x + ox + rad < 0 || x + ox - rad > size || y + oy + rad < 0 || y + oy - rad > size) continue;
        g.beginPath();
        g.arc(x + ox, y + oy, rad, 0, Math.PI * 2);
        g.fill();
      }
    }

    const bval = 70 + Math.floor(rand() * 175);
    bg.fillStyle = `rgba(${bval},${bval},${bval},0.65)`;
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        if (x + ox + rad < 0 || x + ox - rad > size || y + oy + rad < 0 || y + oy - rad > size) continue;
        bg.beginPath();
        bg.arc(x + ox, y + oy, rad, 0, Math.PI * 2);
        bg.fill();
      }
    }
  }

  return {
    map: toRepeatTex(c, true, 2, 2, maxAniso),
    bumpMap: toRepeatTex(b, false, 2, 2, maxAniso),
  };
}

/**
 * Water ripple bump map for gentle animated shimmer on the 3 Motol ponds.
 */
function buildWaterBumpTexture(maxAniso) {
  const size = 256;
  const c = makeCanvas(size, size);
  const g = c.getContext("2d");
  const img = g.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const ny = (y / size) * Math.PI * 2;
    for (let x = 0; x < size; x++) {
      const nx = (x / size) * Math.PI * 2;
      const w =
        Math.sin(nx * 3 + ny * 2) * 0.35 +
        Math.cos(nx * 5 - ny * 4) * 0.25 +
        Math.sin(nx * 9 + ny * 7) * 0.20 +
        Math.cos(nx * 13 - ny * 11) * 0.12;
      const v = Math.max(0, Math.min(255, Math.round(128 + w * 115)));
      const idx = (y * size + x) * 4;
      d[idx] = v;
      d[idx + 1] = v;
      d[idx + 2] = v;
      d[idx + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return toRepeatTex(c, false, 18, 18, maxAniso);
}

/**
 * Subtle high-frequency terrain detail bump map (grass blades / soil grain / asphalt texture)
 * so close-up terrain surfaces never look smooth or plastic.
 */
function buildGroundMicroBump(maxAniso) {
  const size = 256;
  const c = makeCanvas(size, size);
  const g = c.getContext("2d");
  const rand = mulberry32(60442);
  g.fillStyle = "#808080";
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 12000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = 90 + Math.floor(rand() * 84);
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(x, y, 1.5, 1.5);
  }
  return toRepeatTex(c, false, 70, 35, maxAniso);
}

export function createProceduralTextureLibrary(maxAniso = 8) {
  return {
    terracottaRoof: buildTerracottaRoofTextures(maxAniso),
    flatRoof: buildFlatRoofTextures(maxAniso),
    panelakWall: buildFacadeSet("panelak", maxAniso),
    villaWall: buildFacadeSet("villa", maxAniso),
    commercialWall: buildFacadeSet("commercial", maxAniso),
    stonePlinth: buildStonePlinthTextures(maxAniso),
    foliage: buildFoliageTextures(maxAniso),
    waterBump: buildWaterBumpTexture(maxAniso),
    groundMicroBump: buildGroundMicroBump(maxAniso),
  };
}

/**
 * Bake the 4096×2048 Ultra-HD draped terrain surface canvas covering the full Motol bounding box.
 * Uses crisp anti-aliased vector + painterly multi-tone shading (zero blocky pixelation!).
 * Coordinates map linearly: u = (x - minX) / spanX, v = (y - minY) / spanY (canvasY = (1 - v) * H).
 */
export function bakeTerrainTexture(mapData, elev, themeName = "day", maxAniso = 8, resolutionScale = 1.0) {
  const resScale = Math.max(0.25, Math.min(1.0, Number(resolutionScale) || 1.0));
  const W = 4096;
  const H = 2048;
  const c = makeCanvas(Math.round(W * resScale), Math.round(H * resScale));
  const g = c.getContext("2d");
  g.scale(resScale, resScale);
  g.imageSmoothingEnabled = true;

  const b = mapData.meta.bounds;
  const pad = 40;
  const minX = b.minX - pad;
  const maxX = b.maxX + pad;
  const minY = b.minY - pad;
  const maxY = b.maxY + pad;
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const sx = W / spanX; // ~2.27 px/m
  const sy = H / spanY; // ~2.55 px/m
  const pxPerM = (sx + sy) * 0.5;

  const toU = (x) => ((x - minX) / spanX) * W;
  const toV = (y) => (1 - (y - minY) / spanY) * H; // north (+y) at top of canvas (v=0)

  const tracePoly = (pts) => {
    if (!pts || pts.length < 3) return;
    g.beginPath();
    g.moveTo(toU(pts[0][0]), toV(pts[0][1]));
    for (let i = 1; i < pts.length; i++) g.lineTo(toU(pts[i][0]), toV(pts[i][1]));
    g.closePath();
  };

  const traceLine = (pts) => {
    if (!pts || pts.length < 2) return;
    g.beginPath();
    g.moveTo(toU(pts[0][0]), toV(pts[0][1]));
    for (let i = 1; i < pts.length; i++) g.lineTo(toU(pts[i][0]), toV(pts[i][1]));
  };

  const isNight = themeName === "night";
  const isDusk = themeName === "dusk";
  const tint = (r, gr, bl) => {
    if (isNight) return `rgb(${Math.round(r * 0.56)}, ${Math.round(gr * 0.60)}, ${Math.round(bl * 0.74)})`;
    if (isDusk) return `rgb(${Math.round(Math.min(255, r * 0.94 + 12))}, ${Math.round(gr * 0.84)}, ${Math.round(bl * 0.78)})`;
    return `rgb(${r}, ${gr}, ${bl})`;
  };

  // Clip cleanly to the exact 15-vertex Motol polygon (exterior stays alpha=0 for razor-sharp 3D terrain edge!)
  g.save();
  tracePoly(mapData.zone);
  g.clip();

  // 1. Base rich Prague valley grass meadow
  g.fillStyle = tint(104, 146, 62);
  g.fillRect(0, 0, W, H);

  // Rich multi-scale organic meadow & lawn texture variation (no flat plastic lawns!)
  const rand = mulberry32(20261224);
  const blotchCount = Math.round(4200 * (0.45 + 0.55 * resScale));
  for (let i = 0; i < blotchCount; i++) {
    const x = rand() * W;
    const y = rand() * H;
    const rad = 8 + rand() * 44;
    const roll = rand();
    g.fillStyle =
      roll < 0.42
        ? isNight
          ? "rgba(44, 68, 42, 0.16)"
          : "rgba(136, 178, 74, 0.18)"
        : roll < 0.78
        ? isNight
          ? "rgba(24, 42, 28, 0.18)"
          : "rgba(66, 108, 38, 0.17)"
        : isNight
        ? "rgba(52, 62, 34, 0.14)"
        : "rgba(156, 166, 78, 0.14)";
    g.beginPath();
    g.arc(x, y, rad, 0, Math.PI * 2);
    g.fill();
  }

  // 2. Landuses in strict layer order
  const luColors = {
    residential: tint(138, 152, 108),
    industrial: tint(150, 148, 142),
    construction: tint(166, 146, 114),
    grass: tint(112, 158, 66),
    golf: tint(92, 152, 60),
    park: tint(98, 148, 60),
    allotments: tint(118, 142, 74),
    forest: tint(50, 82, 36), // rich dark shaded woodland humus under dense canopy
    meadow: tint(126, 174, 62), // bright emerald Motolská louka
    dog_park: tint(122, 152, 76),
    cemetery: tint(116, 134, 88),
    parking: tint(136, 138, 140),
    playground: tint(204, 186, 148),
    beach: tint(196, 182, 142),
    sports: tint(174, 78, 56),
    water: tint(22, 48, 64),
  };

  for (const lu of mapData.landuses) {
    tracePoly(lu.pts);

    if (lu.kind === "meadow") {
      // Tiny Prague Motolská louka: bright mowed emerald grass + rougher yellowish-olive unmowed patches + mowing stripes!
      g.save();
      g.fillStyle = luColors.meadow;
      g.fill();
      g.clip();
      let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
      for (const [wx, wy] of lu.pts) {
        const u = toU(wx), v = toV(wy);
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
      // Subtle tractor mowing stripes
      g.strokeStyle = isNight ? "rgba(62, 86, 36, 0.16)" : "rgba(154, 198, 76, 0.28)";
      g.lineWidth = 10;
      for (let x = minU - 200; x < maxU + 200; x += 22) {
        g.beginPath();
        g.moveTo(x, minV);
        g.lineTo(x + 90, maxV);
        g.stroke();
      }
      // Rougher unmowed olive-yellow meadow patch on western wing (matches Tiny Prague step_8!)
      g.fillStyle = isNight ? "rgba(64, 68, 30, 0.30)" : "rgba(154, 156, 74, 0.42)";
      g.beginPath();
      g.ellipse(minU + (maxU - minU) * 0.28, minV + (maxV - minV) * 0.62, (maxU - minU) * 0.24, (maxV - minV) * 0.28, -0.35, 0, Math.PI * 2);
      g.fill();
      // Pale-tan desire-path footpaths cutting cleanly across Motolská louka
      g.strokeStyle = isNight ? "rgba(96, 88, 66, 0.65)" : "rgba(188, 174, 134, 0.85)";
      g.lineWidth = 3.2;
      g.beginPath();
      g.moveTo(minU + (maxU - minU) * 0.46, minV + 10);
      g.lineTo(minU + (maxU - minU) * 0.36, maxV - 12);
      g.moveTo(minU + (maxU - minU) * 0.46, minV + 10);
      g.lineTo(maxU - 28, maxV - 18);
      g.stroke();
      g.restore();
    } else if (lu.kind === "forest") {
      g.fillStyle = luColors.forest;
      g.fill();
      // Soft mossy forest edge blending
      g.strokeStyle = tint(64, 102, 42);
      g.lineWidth = 4;
      g.stroke();
    } else if (lu.kind === "sports") {
      g.save();
      if (lu.sport === "multi-green-red") {
        // Homolka two-tone green apron + red inner court
        g.fillStyle = tint(54, 114, 72);
        g.fill();
        g.clip();
        let cx = 0, cy = 0;
        for (const [wx, wy] of lu.pts) { cx += toU(wx); cy += toV(wy); }
        cx /= lu.pts.length; cy /= lu.pts.length;
        g.translate(cx, cy);
        g.scale(0.76, 0.76);
        g.translate(-cx, -cy);
        tracePoly(lu.pts);
        g.fillStyle = tint(180, 76, 56);
        g.fill();
        g.strokeStyle = "rgba(246, 246, 242, 0.9)";
        g.lineWidth = 2.2;
        g.stroke();
      } else if (lu.sport === "athletics") {
        g.fillStyle = tint(178, 82, 58);
        g.fill();
        g.strokeStyle = "rgba(244, 242, 236, 0.8)";
        g.lineWidth = 1.6;
        g.stroke();
      } else {
        // Sokolovna Motol red EPDM tartan court + crisp white markings & center circle
        g.fillStyle = tint(184, 78, 56);
        g.fill();
        g.clip();
        g.strokeStyle = "rgba(248, 248, 244, 0.92)";
        g.lineWidth = 2.4;
        g.stroke();
        if (lu.pts.length >= 4) {
          const p0 = [toU(lu.pts[0][0]), toV(lu.pts[0][1])];
          const p1 = [toU(lu.pts[1][0]), toV(lu.pts[1][1])];
          const p2 = [toU(lu.pts[2][0]), toV(lu.pts[2][1])];
          const p3 = [toU(lu.pts[3][0]), toV(lu.pts[3][1])];
          const m01 = [(p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5];
          const m23 = [(p2[0] + p3[0]) * 0.5, (p2[1] + p3[1]) * 0.5];
          const cX = (m01[0] + m23[0]) * 0.5;
          const cY = (m01[1] + m23[1]) * 0.5;
          g.beginPath();
          g.moveTo(m01[0], m01[1]);
          g.lineTo(m23[0], m23[1]);
          g.stroke();
          g.beginPath();
          g.arc(cX, cY, 4.5 * pxPerM, 0, Math.PI * 2);
          g.stroke();
        }
      }
      g.restore();
    } else if (lu.kind === "cemetery") {
      // Hřbitov Košíře: lush grass, NW scattering meadow, crisp gravel cross-paths & cream wall
      g.save();
      g.fillStyle = luColors.cemetery;
      g.fill();
      g.clip();
      let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
      for (const [wx, wy] of lu.pts) {
        const u = toU(wx), v = toV(wy);
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
      // Bright scattering meadow (rozptylová loučka) on NW side
      g.fillStyle = tint(118, 156, 72);
      g.fillRect(minU, minV, (maxU - minU) * 0.34, (maxV - minV) * 0.42);

      // Gravel cemetery paths grid
      g.strokeStyle = tint(184, 178, 166);
      g.lineWidth = 4.5;
      const cx = (minU + maxU) * 0.52;
      const cy = (minV + maxV) * 0.52;
      g.beginPath();
      g.moveTo(minU, cy); g.lineTo(maxU, cy);
      g.moveTo(cx, minV); g.lineTo(cx, maxV);
      g.stroke();
      g.lineWidth = 2.6;
      for (let t = 0.22; t <= 0.82; t += 0.20) {
        g.beginPath();
        g.moveTo(minU + (maxU - minU) * t, minV);
        g.lineTo(minU + (maxU - minU) * t, maxV);
        g.moveTo(minU, minV + (maxV - minV) * t);
        g.lineTo(maxU, minV + (maxV - minV) * t);
        g.stroke();
      }
      g.restore();
      // Cream stucco cemetery perimeter wall footprint
      tracePoly(lu.pts);
      g.strokeStyle = tint(222, 214, 194);
      g.lineWidth = 5;
      g.stroke();
    } else if (lu.kind === "parking") {
      g.save();
      g.fillStyle = tint(126, 128, 132);
      g.fill();
      g.clip();
      let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
      for (const [wx, wy] of lu.pts) {
        const u = toU(wx), v = toV(wy);
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }
      g.strokeStyle = "rgba(236, 236, 230, 0.42)";
      g.lineWidth = 1.2;
      for (let x = minU; x < maxU; x += 2.7 * pxPerM) {
        g.beginPath();
        g.moveTo(x, minV);
        g.lineTo(x, maxV);
        g.stroke();
      }
      g.restore();
      tracePoly(lu.pts);
      g.strokeStyle = tint(168, 166, 160);
      g.lineWidth = 2;
      g.stroke();
    } else if (lu.kind === "water") {
      // Draw deep recessed pond bed + natural muddy-green shoreline bank (real glossy 3D water sits above!)
      g.fillStyle = tint(24, 46, 56);
      g.fill();
      g.strokeStyle = tint(76, 94, 56);
      g.lineWidth = 5;
      g.stroke();
    } else if (lu.kind === "beach") {
      g.fillStyle = luColors.beach;
      g.fill();
      g.strokeStyle = tint(168, 156, 114);
      g.lineWidth = 3;
      g.stroke();
    } else {
      g.fillStyle = luColors[lu.kind] || tint(118, 152, 74);
      g.fill();
    }
  }

  // 3. Motolský potok stream (drawn under water ponds? Actually ponds already drew, so redraw water beds on top!)
  g.save();
  g.lineCap = "round";
  g.lineJoin = "round";
  for (const w of mapData.waterways || []) {
    traceLine(w.pts);
    g.strokeStyle = tint(64, 86, 50);
    g.lineWidth = 5.5 * pxPerM * 0.45;
    g.stroke();
    g.strokeStyle = tint(30, 68, 86);
    g.lineWidth = 3.2 * pxPerM * 0.45;
    g.stroke();
  }
  g.restore();

  // Re-stamp pond basins cleanly over Motolský potok so stream never stripes across R1/R2/R3
  for (const lu of mapData.landuses) {
    if (lu.kind !== "water") continue;
    tracePoly(lu.pts);
    g.fillStyle = tint(20, 44, 58);
    g.fill();
  }

  // 4. Shoreline manicured bright emerald grass strips around Střední Motolský rybník (Koupaliště) & golden-tan reed bases
  for (const rb of mapData.micro?.reedBeds || []) {
    g.save();
    g.translate(toU(rb.x), toV(rb.y));
    g.rotate((-rb.rotDeg * Math.PI) / 180);
    g.fillStyle = tint(146, 134, 78);
    g.beginPath();
    g.ellipse(0, 0, rb.rx * pxPerM * 0.55, rb.ry * pxPerM * 0.55, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }

  // 5. Roads: sidewalks/curbs -> realistic cool-grey asphalt -> crisp lane markings & crosswalks + 25 staircases!
  const roadOrder = { footway: 1, track: 2, steps: 2, service: 3, residential: 4, tertiary: 5, secondary: 6, primary: 7 };
  const sortedRoads = [...mapData.roads].sort((a, b) => (roadOrder[a.kind] || 3) - (roadOrder[b.kind] || 3));

  const roadWidthsM = {
    primary: 16.5,
    secondary: 11.0,
    tertiary: 8.6,
    residential: 6.4,
    service: 4.4,
    track: 3.0,
    steps: 2.6,
    footway: 2.0,
  };

  g.save();
  g.lineCap = "round";
  g.lineJoin = "round";

  // Pass A: Sidewalk / curb casing for paved roads
  for (const r of sortedRoads) {
    const wm = roadWidthsM[r.kind] || 4.0;
    traceLine(r.pts);
    if (r.kind === "primary" || r.kind === "secondary" || r.kind === "tertiary" || r.kind === "residential") {
      g.strokeStyle = tint(182, 180, 174); // pale Prague concrete sidewalk & curb
      g.lineWidth = (wm + 2.8) * pxPerM;
      g.stroke();
    } else if (r.kind === "steps") {
      g.strokeStyle = tint(148, 144, 138);
      g.lineWidth = (wm + 1.1) * pxPerM;
      g.stroke();
    }
  }

  // Pass B: Road asphalt / path surface
  for (const r of sortedRoads) {
    const wm = roadWidthsM[r.kind] || 4.0;
    traceLine(r.pts);
    if (r.kind === "footway" || r.kind === "track") {
      g.strokeStyle = r.kind === "track" ? tint(174, 160, 130) : tint(184, 178, 166);
      g.lineWidth = wm * pxPerM;
      g.stroke();
    } else if (r.kind === "steps") {
      g.strokeStyle = tint(194, 190, 182);
      g.lineWidth = wm * pxPerM;
      g.stroke();
      // Crisp individual staircase risers
      g.setLineDash([2.2, 2.6]);
      g.strokeStyle = tint(98, 96, 94);
      g.lineWidth = (wm - 0.3) * pxPerM;
      g.stroke();
      g.setLineDash([]);
    } else {
      g.strokeStyle = r.kind === "primary" ? tint(108, 114, 122) : r.kind === "secondary" ? tint(118, 122, 128) : tint(132, 136, 140);
      g.lineWidth = wm * pxPerM;
      g.stroke();
    }
  }

  // Pass C: Crisp white lane dividers on Plzeňská & secondary/tertiary streets
  for (const r of sortedRoads) {
    if (r.kind !== "primary" && r.kind !== "secondary" && r.kind !== "tertiary") continue;
    traceLine(r.pts);
    g.strokeStyle = isNight ? "rgba(195, 200, 206, 0.50)" : "rgba(244, 245, 242, 0.72)";
    g.lineWidth = r.kind === "primary" ? 1.8 : 1.2;
    g.setLineDash([9, 10]);
    g.stroke();
    g.setLineDash([]);
  }
  g.restore();

  // Pass D: Zebra crosswalks at the 4 Plzeňská signalized crossings
  for (const tl of mapData.micro?.trafficLights || []) {
    g.save();
    g.translate(toU(tl.x), toV(tl.y));
    g.rotate(-0.08);
    g.fillStyle = isNight ? "rgba(210, 214, 218, 0.60)" : "rgba(248, 248, 246, 0.88)";
    for (let s = -7; s <= 7; s += 2.2) {
      g.fillRect(-3.6 * pxPerM * 0.45, s * pxPerM * 0.9, 7.2 * pxPerM * 0.45, 1.15 * pxPerM);
    }
    g.restore();
  }

  // 6. Plzeňská Tramway crushed-stone ballast + ties + dual steel rails
  g.save();
  g.lineCap = "butt";
  g.lineJoin = "round";
  for (const rw of mapData.railways || []) {
    // Crushed gravel ballast bed
    traceLine(rw.pts);
    g.strokeStyle = tint(128, 114, 100);
    g.lineWidth = 4.4 * pxPerM;
    g.stroke();
    // Sleepers / ties
    traceLine(rw.pts);
    g.strokeStyle = tint(74, 62, 54);
    g.lineWidth = 3.2 * pxPerM;
    g.setLineDash([1.6, 2.8]);
    g.stroke();
    g.setLineDash([]);
    // Dual glinting steel rails
    traceLine(rw.pts);
    g.strokeStyle = tint(182, 188, 194);
    g.lineWidth = 1.9 * pxPerM;
    g.stroke();
    traceLine(rw.pts);
    g.strokeStyle = tint(118, 108, 98);
    g.lineWidth = 1.0 * pxPerM;
    g.stroke();
  }
  g.restore();

  // 7. Raised Tram Boarding Platforms (yellow tactile edge + red/white guardrail strip)
  for (const pl of mapData.micro?.platforms || []) {
    tracePoly(pl.pts);
    g.fillStyle = tint(196, 192, 184);
    g.fill();
    g.strokeStyle = tint(228, 188, 54);
    g.lineWidth = 2.4;
    g.stroke();
  }

  // 8. Kalvárie rocky cliff ledges & villa swimming pools
  for (const cl of mapData.micro?.cliffs || []) {
    traceLine(cl);
    g.strokeStyle = tint(98, 90, 80);
    g.lineWidth = 9;
    g.stroke();
    g.strokeStyle = tint(146, 138, 126);
    g.lineWidth = 3.5;
    g.setLineDash([8, 6]);
    g.stroke();
    g.setLineDash([]);
  }

  for (const pool of mapData.micro?.pools || []) {
    const ux = toU(pool.x);
    const vy = toV(pool.y);
    const pw = pool.w * pxPerM;
    const ph = pool.h * pxPerM;
    g.fillStyle = tint(228, 224, 214);
    g.fillRect(ux - pw * 0.5 - 2.5, vy - ph * 0.5 - 2.5, pw + 5, ph + 5);
    g.fillStyle = isNight ? "#1a687c" : "#38c6e8";
    g.fillRect(ux - pw * 0.5, vy - ph * 0.5, pw, ph);
  }

  // 9. Subtle organic fine surface grain so grass & asphalt feel rich up close
  const grainCount = Math.round(45000 * resScale * resScale);
  for (let i = 0; i < grainCount; i++) {
    const x = rand() * W;
    const y = rand() * H;
    g.fillStyle = rand() > 0.5 ? "rgba(255,255,255,0.045)" : "rgba(0,0,0,0.055)";
    g.fillRect(x, y, 2, 2);
  }

  // 10. Soft baked slope accent from ČÚZK DMR 5G (reinforces real GPU 3D lighting on hills!)
  if (elev && elev.enabled) {
    const step = resScale < 0.75 ? 24 : 16;
    for (let py = 0; py < H; py += step) {
      const wy = maxY - ((py + step * 0.5) / H) * spanY;
      for (let px = 0; px < W; px += step) {
        const wx = minX + ((px + step * 0.5) / W) * spanX;
        const sl = elev.sampleSlope(wx, wy);
        // Sun from WSW / upper-left (-x, -y) -> sun-facing slopes glow warm, shadow-facing slopes deepen
        const dot = sl.dx * 0.65 - sl.dy * 0.76;
        if (Math.abs(dot) > 0.02) {
          g.fillStyle =
            dot > 0
              ? `rgba(255, 248, 205, ${Math.min(0.14, dot * 0.45).toFixed(3)})`
              : `rgba(14, 24, 38, ${Math.min(0.20, -dot * 0.65).toFixed(3)})`;
          g.fillRect(px, py, step, step);
        }
      }
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = maxAniso;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;

  return { tex, minX, maxX, minY, maxY, spanX, spanY };
}
