/**
 * Motol Go — Unified 3D Desktop + Mobile Multi-Touch Camera Controller (V0.6.2)
 * Supports:
 *  - 1-finger / left mouse drag: smooth camera-relative ground pan
 *  - 2-finger simultaneous multi-touch:
 *      * Pinch distance -> smooth zoom
 *      * Two-finger twist -> 3D yaw rotation
 *      * Two-finger vertical drag -> 3D pitch tilt
 *      * Clean gesture transition when lifting one finger (zero map jump!)
 *  - Desktop right-drag or Shift+drag -> 3D orbit (yaw) + tilt (pitch)
 *  - Mouse wheel -> smooth zoom
 *  - Clean tap/click & desktop hover callbacks
 */

export function bind3DCameraControls({
  canvas,
  camera,
  renderer,
  limits = {},
  onUserMove = null,
  onTap = null,
  onHover = null,
}) {
  const minDist = limits.minDist ?? 28;
  const maxDist = limits.maxDist ?? 1950;
  const minPitch = limits.minPitch ?? 0.24;
  const maxPitch = limits.maxPitch ?? 1.24;

  const pointers = new Map();
  let dragMode = null; // "pan" | "orbit" | null
  let dragMoved = false;
  let hadMultiTouch = false;
  let dragStart = { x: 0, y: 0, tx: 0, ty: 0, yaw: 0, pitch: 0, button: 0, pointerType: "mouse" };

  // Two-finger state
  let twoStart = {
    dist: 0,
    angle: 0,
    midX: 0,
    midY: 0,
    camDist: 800,
    yaw: 0,
    pitch: 0.5,
  };

  function clientToNdc(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      y: -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
    };
  }

  function normalizeAngleDelta(d) {
    let a = d;
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function snapshotTwoFinger() {
    const pts = [...pointers.values()];
    if (pts.length < 2) return;
    const dx = pts[1].x - pts[0].x;
    const dy = pts[1].y - pts[0].y;
    twoStart = {
      dist: Math.max(12, Math.hypot(dx, dy)),
      angle: Math.atan2(dy, dx),
      midX: (pts[0].x + pts[1].x) * 0.5,
      midY: (pts[0].y + pts[1].y) * 0.5,
      camDist: camera.targetDistance,
      yaw: camera.targetYaw,
      pitch: camera.targetPitch,
    };
  }

  function startSinglePanFromPointer(pt, button = 0, pointerType = "touch", orbit = false) {
    dragMode = orbit ? "orbit" : "pan";
    dragStart = {
      x: pt.x,
      y: pt.y,
      tx: camera.targetTx,
      ty: camera.targetTy,
      yaw: camera.targetYaw,
      pitch: camera.targetPitch,
      button,
      pointerType,
    };
  }

  canvas.addEventListener("pointerdown", (e) => {
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });

    if (pointers.size === 1) {
      hadMultiTouch = false;
      dragMoved = false;
      const isOrbit = e.button === 2 || e.shiftKey;
      startSinglePanFromPointer({ x: e.clientX, y: e.clientY }, e.button, e.pointerType, isOrbit);
    } else if (pointers.size === 2) {
      hadMultiTouch = true;
      dragMoved = true;
      dragMode = null;
      snapshotTwoFinger();
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    if (pointers.has(e.pointerId)) {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });
    }

    // Two-finger pinch zoom + twist yaw + parallel vertical tilt
    if (pointers.size === 2) {
      const pts = [...pointers.values()];
      const dx = pts[1].x - pts[0].x;
      const dy = pts[1].y - pts[0].y;
      const dist = Math.max(12, Math.hypot(dx, dy));
      const angle = Math.atan2(dy, dx);
      const midY = (pts[0].y + pts[1].y) * 0.5;

      // 1. Pinch zoom
      if (twoStart.dist > 10) {
        const nextDist = twoStart.camDist * (twoStart.dist / dist);
        camera.targetDistance = Math.max(minDist, Math.min(maxDist, nextDist));
      }

      // 2. Two-finger twist rotation (yaw) with light deadzone so pure pinch feels stable
      const dAngle = normalizeAngleDelta(angle - twoStart.angle);
      if (Math.abs(dAngle) > 0.04) {
        const effAngle = dAngle > 0 ? dAngle - 0.04 : dAngle + 0.04;
        camera.targetYaw = twoStart.yaw - effAngle * 1.05;
      }

      // 3. Two-finger vertical swipe -> pitch tilt (only when vertical drift is clear)
      const dMidY = midY - twoStart.midY;
      if (Math.abs(dMidY) > 10) {
        const effY = dMidY > 0 ? dMidY - 10 : dMidY + 10;
        camera.targetPitch = Math.max(minPitch, Math.min(maxPitch, twoStart.pitch + effY * 0.0042));
      }

      if (onUserMove) onUserMove("multi");
      return;
    }

    // Single-pointer pan or mouse orbit
    if (dragMode && pointers.size === 1) {
      const dx = e.clientX - dragStart.x;
      const dy = e.clientY - dragStart.y;
      const tapThreshold = dragStart.pointerType === "touch" ? 9 : 5;
      if (Math.hypot(dx, dy) > tapThreshold) {
        dragMoved = true;
        if (dragMode === "pan" && onUserMove) onUserMove("pan");
      }
      if (dragMoved) {
        if (dragMode === "orbit") {
          camera.targetYaw = dragStart.yaw - dx * 0.0065;
          camera.targetPitch = Math.max(minPitch, Math.min(maxPitch, dragStart.pitch + dy * 0.005));
        } else {
          const rect = canvas.getBoundingClientRect();
          const pan = renderer.screenDeltaToWorldPan(dx, dy, camera, rect.height);
          camera.targetTx = dragStart.tx + pan.dx;
          camera.targetTy = dragStart.ty + pan.dy;
        }
      }
      return;
    }

    // Desktop hover
    if (e.pointerType === "mouse" && pointers.size === 0 && onHover) {
      onHover({ clientX: e.clientX, clientY: e.clientY, ndc: clientToNdc(e.clientX, e.clientY) });
    }
  });

  const onPointerEnd = (e) => {
    const wasTap = pointers.size === 1 && !dragMoved && !hadMultiTouch;
    const btn = dragStart.button;
    const pType = dragStart.pointerType;

    pointers.delete(e.pointerId);

    if (pointers.size === 0) {
      dragMode = null;
      hadMultiTouch = false;
    } else if (pointers.size === 1) {
      // Smoothly re-anchor single remaining finger so lifting 1 of 2 pinch fingers NEVER jumps!
      const [remaining] = pointers.values();
      startSinglePanFromPointer(remaining, 0, remaining.type || "touch", false);
      dragMoved = true;
    } else if (pointers.size === 2) {
      snapshotTwoFinger();
    }

    if (wasTap && onTap) {
      onTap({
        clientX: e.clientX,
        clientY: e.clientY,
        ndc: clientToNdc(e.clientX, e.clientY),
        button: btn,
        pointerType: pType,
      });
    }
  };

  canvas.addEventListener("pointerup", onPointerEnd);
  canvas.addEventListener("pointercancel", onPointerEnd);
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1 / 1.16 : 1.16;
      camera.targetDistance = Math.max(minDist, Math.min(maxDist, camera.targetDistance * factor));
      if (onUserMove) onUserMove("wheel");
    },
    { passive: false }
  );

  return { clientToNdc };
}
