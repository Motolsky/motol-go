/**
 * Motol Go — Clean Player Mobile PWA Controller (V0.6.2)
 * - Pure player experience (zero editor/inspector controls)
 * - Check-in GPS model: display can be locked freely between spots;
 *   on-demand high-accuracy GPS verification confirms arrival & logs check-ins
 * - Full 3D multi-touch camera (1-finger pan, 2-finger pinch + twist + tilt)
 * - Automatic battery pause on screen lock (visibilitychange) + session restore via localStorage
 */

import {
  gpsToMeters,
  pointInPolygon,
  distToSegment,
  haversineMeters,
} from "../engine/iso-math.js";
import { Motol3DRenderer } from "../engine/renderer3d.js";
import { bind3DCameraControls } from "../engine/camera-controls.js";

const APP_VERSION = "V0.6.2";
const SESSION_KEY = "motol_go_session_v1";
const PREFS_KEY = "motol_go_prefs_v1";

const MIN_DIST = 34;
const MAX_DIST = 1950;
const DEFAULT_YAW = -0.34;
const DEFAULT_PITCH = 0.54;
const MIN_PITCH = 0.25;
const MAX_PITCH = 1.24;

function formatElapsed(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}

function formatDistance(m) {
  if (!isFinite(m)) return "—";
  return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`;
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  if (location.protocol === "https:") {
    navigator.serviceWorker.register("./sw.js").catch(() => {
      // ignore SW registration failure in restricted contexts
    });
  } else {
    // Keep local HTTP development always fresh (never stale-cache editors or dev edits)
    navigator.serviceWorker.getRegistrations().then((regs) => {
      for (const r of regs) r.unregister();
    }).catch(() => {});
  }
}

async function loadGameData() {
  const [mapRes, ovRes, storyRes] = await Promise.all([
    fetch("./data/osm-map.json"),
    fetch("./data/building-overrides.json").catch(() => null),
    fetch("./data/story.json", { cache: "no-store" }).catch(() => null),
  ]);
  if (!mapRes.ok) throw new Error(`Nepodařilo se načíst mapu Motola (${mapRes.status}).`);
  const mapData = await mapRes.json();
  const overrides = ovRes && ovRes.ok ? await ovRes.json() : {};
  const story = storyRes && storyRes.ok
    ? await storyRes.json()
    : { title: "Motol Go", subtitle: "3D výzva v ulicích a lesích Motola", locations: [] };
  return { mapData, overrides, story };
}

class MotolGoGame {
  constructor(mapData, overrides, story) {
    this.mapData = mapData;
    this.overrides = overrides || {};
    this.story = story || { title: "Motol Go", subtitle: "3D výzva v ulicích a lesích Motola", locations: [] };
    this.meta = mapData.meta;

    // Pre-project any story locations to local meters
    this.locations = (this.story.locations || []).map((loc, idx) => {
      const m = gpsToMeters(loc.lat, loc.lon, this.meta);
      return {
        ...loc,
        id: loc.id || `loc-${idx + 1}`,
        x: m.x,
        y: m.y,
        radiusM: Number(loc.radiusM) || Number(this.story.defaultRadiusM) || 20,
      };
    });

    this.prefs = this._loadPrefs();
    this.session = this._loadSession();

    this.canvas = document.getElementById("mapCanvas");
    this.renderer = new Motol3DRenderer(this.canvas, mapData, { buildings: [] }, this.overrides, {
      powerProfile: this.prefs.powerProfile,
      onContextLost: () => this._showToast("Obnovuji 3D mapu po návratu…", "info", 2600),
      onContextRestored: () => this._showToast("3D mapa obnovena.", "success", 1800),
    });

    // Player state (hidden until first GPS fix confirms position)
    this.player = {
      x: 0,
      y: 0,
      headingRad: 0,
      isMoving: false,
      visible: false,
      insideZone: null,
      gpsAccuracy: null,
      lastFixAt: null,
    };

    const b = this.meta.bounds;
    const cx = (b.minX + b.maxX) * 0.5;
    const cy = (b.minY + b.maxY) * 0.5;
    this.camera = {
      tx: cx,
      ty: cy,
      targetTx: cx,
      targetTy: cy,
      distance: 1380,
      targetDistance: 1380,
      yaw: DEFAULT_YAW,
      targetYaw: DEFAULT_YAW,
      pitch: DEFAULT_PITCH,
      targetPitch: DEFAULT_PITCH,
    };

    this._paused = false;
    this._rafId = null;
    this._timerHandle = null;
    this._activeGpsCancel = null;
    this._toastTimer = null;
    this._lastFrame = performance.now();
    this._lastRendered = 0;

    this._applyStoryMetadata();
    this._applyPrefsToUI();
    this._bindUI();
    this._bindCameraControls();
    this._bindLifecycle();
    this._resize();
    this._fitWholeZone(true);

    // Sync initial 3D markers from story & restored session
    this._sync3DMarkers();

    // Auto-resume active session after screen lock / reload, or show welcome screen
    if (this.session && this.session.startedAt && !this.session.finishedAt) {
      this._enterActiveHud(true);
      this._showToast(`Vítej zpět, ${this.session.playerName}! Tvůj pokus pokračuje.`, "info", 2600);
    } else if (this.session && this.session.finishedAt && this.locations.length > 0) {
      this._enterActiveHud(false);
      this._openFinishModal();
    } else {
      this._showWelcomeScreen();
    }

    this._startLoop();
  }

  _loadPrefs() {
    const fallback = {
      theme: "day",
      powerProfile: null, // null -> auto (saver on mobile, quality on desktop)
      reliefScale: 2,
      showLabels: true,
      lastPlayerName: "",
    };
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (raw) return { ...fallback, ...JSON.parse(raw) };
    } catch {
      // ignore storage errors
    }
    return fallback;
  }

  _savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(this.prefs));
    } catch {
      // ignore storage errors
    }
  }

  _loadSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.playerName && parsed.startedAt) {
          parsed.completedIds = Array.isArray(parsed.completedIds) ? parsed.completedIds : [];
          parsed.checkIns = Array.isArray(parsed.checkIns) ? parsed.checkIns : [];
          return parsed;
        }
      }
    } catch {
      // ignore
    }
    return null;
  }

  _saveSession() {
    try {
      if (this.session) localStorage.setItem(SESSION_KEY, JSON.stringify(this.session));
      else localStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
  }

  _applyStoryMetadata() {
    const title = this.story.title || "Motol Go";
    const subtitle = this.story.subtitle || "3D výzva v ulicích a lesích Motola.";
    document.getElementById("storyTitle").textContent = title;
    document.getElementById("storySubtitle").textContent = subtitle;
    if (this.story.introText) {
      document.getElementById("storyIntro").textContent = this.story.introText;
    }
    document.getElementById("welcomeVersion").textContent = APP_VERSION;
    document.getElementById("drawerVersion").textContent = `${title} • ${APP_VERSION}`;
    const nameInput = document.getElementById("playerNameInput");
    if (nameInput && this.prefs.lastPlayerName) {
      nameInput.value = this.prefs.lastPlayerName;
    }
  }

  _applyPrefsToUI() {
    // Theme
    if (this.prefs.theme && this.prefs.theme !== "day") {
      this.renderer.setTheme(this.prefs.theme);
      document.body.dataset.theme = this.prefs.theme;
    }
    document.querySelectorAll("[data-theme]").forEach((b) => {
      b.classList.toggle("active", b.dataset.theme === this.renderer.themeName);
    });

    // Power profile
    const activePower = this.renderer.powerProfile;
    document.querySelectorAll("[data-power]").forEach((b) => {
      b.classList.toggle("active", b.dataset.power === activePower);
    });

    // Relief scale
    if (this.prefs.reliefScale && this.prefs.reliefScale !== 2) {
      this.renderer.setReliefScale(this.prefs.reliefScale);
    }
    document.querySelectorAll("[data-relief]").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.relief) === Math.round(this.renderer.reliefScale));
    });

    // Street labels
    this.renderer.setOption("showLabels", this.prefs.showLabels !== false);
    const lblBtn = document.getElementById("btnToggleLabels");
    if (lblBtn) {
      const on = this.renderer.options.showLabels;
      lblBtn.classList.toggle("active", on);
      lblBtn.textContent = on ? "Zapnuto" : "Vypnuto";
    }
  }

  _resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.renderer.resize(rect.width, rect.height);
  }

  _fitWholeZone(instant = false) {
    const b = this.meta.bounds;
    const cx = (b.minX + b.maxX) * 0.5;
    const cy = (b.minY + b.maxY) * 0.5 - 10;
    const rect = this.canvas.getBoundingClientRect();
    const aspect = Math.max(0.45, rect.width / Math.max(1, rect.height));
    // Portrait phones need a slightly higher overview distance to show full East-West Motol valley
    const idealDist = Math.max(1080, Math.min(1920, 1780 / Math.min(1.55, aspect * 1.15)));

    this.camera.targetTx = cx;
    this.camera.targetTy = cy;
    this.camera.targetDistance = idealDist;
    this.camera.targetYaw = DEFAULT_YAW;
    this.camera.targetPitch = DEFAULT_PITCH;

    if (instant) {
      this.camera.tx = cx;
      this.camera.ty = cy;
      this.camera.distance = idealDist;
      this.camera.yaw = DEFAULT_YAW;
      this.camera.pitch = DEFAULT_PITCH;
    }
  }

  _focusOnPoint(x, y, dist = 165) {
    this.camera.targetTx = x;
    this.camera.targetTy = y;
    this.camera.targetDistance = Math.max(MIN_DIST, Math.min(MAX_DIST, dist));
  }

  _showWelcomeScreen() {
    document.getElementById("welcomeScreen").classList.remove("hidden");
    document.getElementById("gameHud").classList.add("hidden");
    document.getElementById("finishModal").classList.add("hidden");
  }

  _enterActiveHud(restoreLastPin = false) {
    document.getElementById("welcomeScreen").classList.add("hidden");
    document.getElementById("finishModal").classList.add("hidden");
    document.getElementById("gameHud").classList.remove("hidden");

    document.getElementById("drawerPlayerName").textContent = this.session?.playerName || "Hráč";
    this._syncProgressUI();
    this._renderCheckInList();
    this._startHudTimer();

    if (restoreLastPin && this.session?.lastPosition) {
      const lp = this.session.lastPosition;
      this.player.x = lp.x;
      this.player.y = lp.y;
      this.player.gpsAccuracy = lp.accuracy;
      this.player.insideZone = lp.insideZone;
      this.player.visible = true;
      this._updateZoneAndTelemetry(lp.lat, lp.lon, lp.accuracy, lp.insideZone);
    }
  }

  _startHudTimer() {
    clearInterval(this._timerHandle);
    const update = () => {
      if (!this.session || !this.session.startedAt) return;
      const end = this.session.finishedAt || Date.now();
      document.getElementById("hudTimer").textContent = formatElapsed(end - this.session.startedAt);
    };
    update();
    this._timerHandle = setInterval(update, 500);
  }

  _syncProgressUI() {
    const el = document.getElementById("hudProgressText");
    if (!el) return;
    if (this.locations.length > 0) {
      const done = this.session?.completedIds?.length || 0;
      el.textContent = `${done} / ${this.locations.length} bodů`;
    } else {
      const count = this.session?.checkIns?.length || 0;
      const word = count === 1 ? "check-in" : count >= 2 && count <= 4 ? "check-iny" : "check-inů";
      el.textContent = `${count} ${word}`;
    }
  }

  _sync3DMarkers() {
    this.renderer.setLocations(this.locations, this.session?.completedIds || []);
    this.renderer.setCheckInPins(this.session?.checkIns || []);
  }

  _bindCameraControls() {
    bind3DCameraControls({
      canvas: this.canvas,
      camera: this.camera,
      renderer: this.renderer,
      limits: {
        minDist: MIN_DIST,
        maxDist: MAX_DIST,
        minPitch: MIN_PITCH,
        maxPitch: MAX_PITCH,
      },
    });
  }

  _bindLifecycle() {
    window.addEventListener("resize", () => this._resize());
    window.addEventListener("orientationchange", () => setTimeout(() => this._resize(), 180));

    // Zero battery drain when phone screen locks or user switches apps
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        this._paused = true;
        if (this._activeGpsCancel) {
          this._activeGpsCancel();
          this._activeGpsCancel = null;
        }
        if (this._rafId !== null) {
          cancelAnimationFrame(this._rafId);
          this._rafId = null;
        }
      } else {
        this._paused = false;
        this._lastFrame = performance.now();
        this._resize();
        if (this.session && this.session.startedAt) {
          const end = this.session.finishedAt || Date.now();
          document.getElementById("hudTimer").textContent = formatElapsed(end - this.session.startedAt);
        }
        this._startLoop();
      }
    });
  }

  _bindUI() {
    // Start Form
    document.getElementById("startForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const input = document.getElementById("playerNameInput");
      const name = input.value.trim();
      if (!name) {
        input.focus();
        return;
      }
      this.prefs.lastPlayerName = name;
      this._savePrefs();

      this.session = {
        playerName: name,
        startedAt: Date.now(),
        finishedAt: null,
        completedIds: [],
        checkIns: [],
        lastPosition: null,
      };
      this._saveSession();
      this._sync3DMarkers();
      this._enterActiveHud(false);
      this._showToast("Výzva běží! Zjišťuji tvoji počáteční polohu…", "info", 2800);
      this._handleLocateMe(true);
    });

    // Compass & Fit Zone
    document.getElementById("btnResetCompass").addEventListener("click", () => {
      this.camera.targetYaw = DEFAULT_YAW;
      this.camera.targetPitch = DEFAULT_PITCH;
    });
    document.getElementById("btnFitZone").addEventListener("click", () => this._fitWholeZone(false));

    // Locate Me & Check-in GPS
    document.getElementById("btnLocateMe").addEventListener("click", () => this._handleLocateMe(false));
    document.getElementById("btnCheckIn").addEventListener("click", () => this._handleCheckIn());

    // Settings Drawer
    const openDrawer = () => {
      this._renderCheckInList();
      document.getElementById("settingsBackdrop").classList.remove("hidden");
      document.getElementById("settingsDrawer").classList.remove("hidden");
    };
    const closeDrawer = () => {
      document.getElementById("settingsBackdrop").classList.add("hidden");
      document.getElementById("settingsDrawer").classList.add("hidden");
    };
    document.getElementById("btnOpenSettings").addEventListener("click", openDrawer);
    document.getElementById("btnProgressPill").addEventListener("click", openDrawer);
    document.getElementById("btnCloseSettings").addEventListener("click", closeDrawer);
    document.getElementById("settingsBackdrop").addEventListener("click", closeDrawer);

    // Day / Dusk / Night
    document.querySelectorAll("[data-theme]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const t = btn.dataset.theme;
        this.renderer.setTheme(t);
        document.body.dataset.theme = t;
        this.prefs.theme = t;
        this._savePrefs();
        document.querySelectorAll("[data-theme]").forEach((b) => b.classList.toggle("active", b.dataset.theme === t));
      });
    });

    // Power Profile (Saver 30 FPS vs Quality)
    document.querySelectorAll("[data-power]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.power;
        this.renderer.setPowerProfile(mode);
        this.prefs.powerProfile = mode;
        this._savePrefs();
        document.querySelectorAll("[data-power]").forEach((b) => b.classList.toggle("active", b.dataset.power === mode));
      });
    });

    // Relief 1× / 2× / 3×
    document.querySelectorAll("[data-relief]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sc = Number(btn.dataset.relief);
        this.renderer.setReliefScale(sc);
        this.prefs.reliefScale = sc;
        this._savePrefs();
        document.querySelectorAll("[data-relief]").forEach((b) => b.classList.toggle("active", Number(b.dataset.relief) === sc));
      });
    });

    // Street Labels toggle
    document.getElementById("btnToggleLabels").addEventListener("click", (e) => {
      const next = !this.renderer.options.showLabels;
      this.renderer.setOption("showLabels", next);
      this.prefs.showLabels = next;
      this._savePrefs();
      e.currentTarget.classList.toggle("active", next);
      e.currentTarget.textContent = next ? "Zapnuto" : "Vypnuto";
    });

    // Reset session
    const resetRun = () => {
      if (!confirm("Opravdu chceš ukončit aktuální pokus a vynulovat časomíru?")) return;
      this.session = null;
      this._saveSession();
      this.player.visible = false;
      this.player.gpsAccuracy = null;
      this._sync3DMarkers();
      closeDrawer();
      this._showWelcomeScreen();
    };
    document.getElementById("btnResetSession").addEventListener("click", resetRun);
    document.getElementById("btnFinishNewRun").addEventListener("click", () => {
      this.session = null;
      this._saveSession();
      this._sync3DMarkers();
      this._showWelcomeScreen();
    });

    // Copy finish summary
    document.getElementById("btnCopyResult").addEventListener("click", () => {
      if (!this.session) return;
      const elapsed = formatElapsed((this.session.finishedAt || Date.now()) - this.session.startedAt);
      const text = `Motol Go — ${this.session.playerName}: ${elapsed} (${this.session.completedIds.length}/${this.locations.length} bodů)`;
      navigator.clipboard?.writeText(text).then(() => {
        this._showToast("Výsledek zkopírován do schránky ✓", "success", 2200);
      });
    });
  }

  /**
   * On-demand high-accuracy GPS acquisition (no continuous background tracking!).
   * Samples fresh positions briefly and resolves immediately once targetAccuracyM is reached.
   */
  _acquireGpsFix({ targetAccuracyM = 16, maxWaitMs = 4500, onProgress = null } = {}) {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error("Tento prohlížeč nepodporuje GPS (Geolocation API)."));
        return;
      }

      if (this._activeGpsCancel) {
        this._activeGpsCancel();
        this._activeGpsCancel = null;
      }

      let best = null;
      let done = false;
      let watchId = null;

      const finish = (ok, val) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (watchId !== null) navigator.geolocation.clearWatch(watchId);
        this._activeGpsCancel = null;
        if (ok) resolve(val);
        else reject(val);
      };

      this._activeGpsCancel = () => finish(false, new Error("GPS zaměřování přerušeno."));

      const timer = setTimeout(() => {
        if (best) finish(true, best);
        else finish(false, new Error("Nepodařilo se získat GPS signál. Zkus to venku s výhledem na oblohu."));
      }, maxWaitMs);

      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          const sample = {
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
            accuracy: pos.coords.accuracy || 50,
            heading: pos.coords.heading,
            timestamp: pos.timestamp || Date.now(),
          };
          if (!best || sample.accuracy <= best.accuracy) {
            best = sample;
          }
          if (onProgress) onProgress(best);
          if (best.accuracy <= targetAccuracyM) {
            finish(true, best);
          }
        },
        (err) => {
          if (best) {
            finish(true, best);
            return;
          }
          const reasons = {
            1: "Přístup k GPS byl zamítnut. Povol polohu v nastavení prohlížeče.",
            2: "GPS poloha je dočasně nedostupná.",
            3: "Vypršel čas čekání na GPS signál.",
          };
          finish(false, new Error(reasons[err.code] || `Chyba GPS (${err.message}).`));
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: maxWaitMs }
      );
    });
  }

  _applyGpsSampleToPlayer(sample) {
    const m = gpsToMeters(sample.lat, sample.lon, this.meta);
    const inside = pointInPolygon(m.x, m.y, this.mapData.zone);

    this.player.x = m.x;
    this.player.y = m.y;
    this.player.gpsAccuracy = sample.accuracy;
    this.player.insideZone = inside;
    this.player.visible = true;
    this.player.lastFixAt = Date.now();
    if (isFinite(sample.heading) && sample.heading !== null) {
      this.player.headingRad = (sample.heading * Math.PI) / 180;
    }

    if (this.session) {
      this.session.lastPosition = {
        x: m.x,
        y: m.y,
        lat: sample.lat,
        lon: sample.lon,
        accuracy: sample.accuracy,
        insideZone: inside,
      };
      this._saveSession();
    }

    this._updateZoneAndTelemetry(sample.lat, sample.lon, sample.accuracy, inside);
    return { x: m.x, y: m.y, inside };
  }

  async _handleLocateMe(silentStart = false) {
    const btn = document.getElementById("btnLocateMe");
    const lbl = document.getElementById("btnLocateLabel");
    btn.disabled = true;
    lbl.textContent = "Hledám…";

    try {
      const fix = await this._acquireGpsFix({
        targetAccuracyM: 22,
        maxWaitMs: 4200,
        onProgress: (s) => {
          lbl.textContent = `±${Math.round(s.accuracy)} m`;
        },
      });
      const { x, y, inside } = this._applyGpsSampleToPlayer(fix);
      if (inside) {
        this._focusOnPoint(x, y, 165);
        if (!silentStart) {
          this._showToast(`Poloha zaměřena (±${Math.round(fix.accuracy)} m).`, "success", 2400);
        }
      } else {
        const distM = haversineMeters(fix.lat, fix.lon, this.meta.originLat, this.meta.originLon);
        this._fitWholeZone(false);
        this._showToast(
          `Jsi mimo zónu Motola (${formatDistance(distM)} od středu, GPS ±${Math.round(fix.accuracy)} m).`,
          "warn",
          4200
        );
      }
    } catch (err) {
      if (!silentStart) this._showToast(err.message, "warn", 4200);
      else this._showToast("Mapa připravena — v Motole klepni na „Kde jsem“ nebo „Ověřit polohu“.", "info", 3800);
    } finally {
      btn.disabled = false;
      lbl.textContent = "Kde jsem";
    }
  }

  async _handleCheckIn() {
    if (!this.session) return;
    const btn = document.getElementById("btnCheckIn");
    const lbl = document.getElementById("btnCheckInLabel");
    btn.disabled = true;
    lbl.textContent = "Ověřuji GPS…";

    try {
      const fix = await this._acquireGpsFix({
        targetAccuracyM: 12,
        maxWaitMs: 5000,
        onProgress: (s) => {
          lbl.textContent = `GPS ±${Math.round(s.accuracy)} m`;
        },
      });

      const { x, y, inside } = this._applyGpsSampleToPlayer(fix);
      if (inside) this._focusOnPoint(x, y, 145);

      // Case A: Story scenario with defined locations
      if (this.locations.length > 0) {
        const remaining = this.locations.filter((loc) => !this.session.completedIds.includes(loc.id));
        if (remaining.length === 0) {
          this._openFinishModal();
          return;
        }

        let nearest = null;
        let nearestDist = Infinity;
        for (const loc of remaining) {
          const d = haversineMeters(fix.lat, fix.lon, loc.lat, loc.lon);
          if (d < nearestDist) {
            nearestDist = d;
            nearest = loc;
          }
        }

        const effectiveRadius = nearest.radiusM + Math.min(fix.accuracy * 0.45, 12);
        if (nearestDist <= effectiveRadius) {
          this.session.completedIds.push(nearest.id);
          this.session.checkIns.push({
            id: nearest.id,
            place: nearest.name,
            x,
            y,
            lat: fix.lat,
            lon: fix.lon,
            accuracy: Math.round(fix.accuracy),
            elevM: Math.round(this.renderer.elev.sampleMeters(x, y)),
            at: Date.now(),
          });
          if (this.session.completedIds.length >= this.locations.length) {
            this.session.finishedAt = Date.now();
          }
          this._saveSession();
          this._sync3DMarkers();
          this._syncProgressUI();
          this._renderCheckInList();
          navigator.vibrate?.([40, 50, 90]);

          if (this.session.finishedAt) {
            this._openFinishModal();
          } else {
            this._showToast(
              `✓ Potvrzeno: ${nearest.name} (odchylka ${Math.round(nearestDist)} m, GPS ±${Math.round(fix.accuracy)} m)`,
              "success",
              4200
            );
          }
        } else {
          navigator.vibrate?.(35);
          this._showToast(
            `K nejbližšímu místu (${nearest.name}) zbývá ${formatDistance(nearestDist)} (cíl ${nearest.radiusM} m, GPS ±${Math.round(fix.accuracy)} m).`,
            "warn",
            4500
          );
        }
        return;
      }

      // Case B: Field-test / Exploration mode (before Story Editor adds locations)
      if (!inside) {
        const distM = haversineMeters(fix.lat, fix.lon, this.meta.originLat, this.meta.originLon);
        navigator.vibrate?.(35);
        this._showToast(
          `Mimo zónu Motola (${formatDistance(distM)} od středu • GPS ±${Math.round(fix.accuracy)} m).`,
          "warn",
          4500
        );
        return;
      }

      const place = this._findNearestLocation(x, y);
      const elevM = Math.round(this.renderer.elev.sampleMeters(x, y));
      this.session.checkIns.push({
        place,
        x,
        y,
        lat: fix.lat,
        lon: fix.lon,
        accuracy: Math.round(fix.accuracy),
        elevM,
        at: Date.now(),
      });
      this._saveSession();
      this._sync3DMarkers();
      this._syncProgressUI();
      this._renderCheckInList();
      navigator.vibrate?.([35, 45, 70]);
      this._showToast(`✓ Poloha ověřena: ${place} (±${Math.round(fix.accuracy)} m • ${elevM} m n. m.)`, "success", 3800);
    } catch (err) {
      this._showToast(err.message, "warn", 4400);
    } finally {
      btn.disabled = false;
      lbl.textContent = "Ověřit polohu";
    }
  }

  _openFinishModal() {
    if (!this.session) return;
    const elapsed = formatElapsed((this.session.finishedAt || Date.now()) - this.session.startedAt);
    document.getElementById("finishTimeBadge").textContent = elapsed;
    document.getElementById("finishHeading").textContent = `Skvělá práce, ${this.session.playerName}!`;
    document.getElementById("finishSummary").textContent =
      `Všechna místa (${this.locations.length}/${this.locations.length}) byla potvrzena přes GPS za výsledný čas ${elapsed}.`;
    document.getElementById("finishModal").classList.remove("hidden");
  }

  _updateZoneAndTelemetry(lat, lon, accuracy, inside) {
    const dot = document.getElementById("zoneDot");
    dot.className = `zone-dot ${inside ? "inside" : "outside"}`;
    dot.title = inside ? "Uvnitř zóny Motol" : "Mimo zónu Motol";

    const placeEl = document.getElementById("telemetryPlace");
    const elevEl = document.getElementById("telemetryElev");
    const accEl = document.getElementById("telemetryAcc");

    if (inside) {
      placeEl.textContent = this._findNearestLocation(this.player.x, this.player.y);
      elevEl.textContent = `${Math.round(this.renderer.elev.sampleMeters(this.player.x, this.player.y))} m n. m.`;
    } else {
      const distM = haversineMeters(lat, lon, this.meta.originLat, this.meta.originLon);
      placeEl.textContent = `Mimo Motol (${formatDistance(distM)})`;
      elevEl.textContent = "—";
    }
    accEl.textContent = `GPS ±${Math.round(accuracy)} m`;
  }

  _renderCheckInList() {
    const list = document.getElementById("checkInList");
    const title = document.getElementById("logSectionTitle");
    if (!list) return;

    if (this.locations.length > 0) {
      title.textContent = `Místa ve výzvě (${this.session?.completedIds?.length || 0}/${this.locations.length})`;
      list.innerHTML = "";
      for (const loc of this.locations) {
        const done = this.session?.completedIds?.includes(loc.id);
        const item = document.createElement("div");
        item.className = `checkin-item${done ? " done" : ""}`;
        item.innerHTML = `
          <div>
            <strong>${escapeHtml(loc.name)}</strong>
            <span>Rádius ${loc.radiusM} m</span>
          </div>
          <span class="checkin-badge">${done ? "✓ Hotovo" : "Čeká"}</span>
        `;
        list.appendChild(item);
      }
      return;
    }

    const pins = this.session?.checkIns || [];
    title.textContent = `Ověřené GPS polohy (${pins.length})`;
    if (pins.length === 0) {
      list.innerHTML =
        '<div class="checkin-empty">Zatím žádný check-in. Až budeš v Motole, klepni na „Ověřit polohu“ a zapíše se přesnost GPS i nadmořská výška.</div>';
      return;
    }

    list.innerHTML = "";
    for (let i = pins.length - 1; i >= 0; i--) {
      const p = pins[i];
      const tStr = this.session?.startedAt ? formatElapsed(p.at - this.session.startedAt) : "";
      const item = document.createElement("div");
      item.className = "checkin-item done";
      item.innerHTML = `
        <div>
          <strong>#${i + 1} • ${escapeHtml(p.place)}</strong>
          <span>${p.lat.toFixed(5)}° N, ${p.lon.toFixed(5)}° E • ${p.elevM} m n. m.</span>
        </div>
        <span class="checkin-badge">±${p.accuracy} m<br/>${tStr}</span>
      `;
      list.appendChild(item);
    }
  }

  _showToast(message, tone = "info", durationMs = 3400) {
    const toast = document.getElementById("statusToast");
    const msg = document.getElementById("statusToastMsg");
    if (!toast || !msg) return;
    msg.textContent = message;
    toast.className = `status-toast ${tone}`;
    clearTimeout(this._toastTimer);
    if (durationMs > 0) {
      this._toastTimer = setTimeout(() => toast.classList.add("hidden"), durationMs);
    }
  }

  _findNearestLocation(x, y) {
    let bestName = "Území Motola";
    let bestDist = Infinity;

    for (const p of this.mapData.pois) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < 95 && d < bestDist) {
        bestDist = d;
        bestName = p.kind === "tram_stop" ? `Zastávka ${p.name}` : p.name;
      }
    }
    if (bestDist > 60) {
      for (const r of this.mapData.roads) {
        if (!r.name) continue;
        for (let i = 0; i < r.pts.length - 1; i++) {
          const d = distToSegment(x, y, r.pts[i][0], r.pts[i][1], r.pts[i + 1][0], r.pts[i + 1][1]);
          if (d < 45 && d < bestDist) {
            bestDist = d;
            bestName = `ul. ${r.name}`;
          }
        }
      }
    }
    return bestName;
  }

  _startLoop() {
    if (this._rafId !== null || this._paused) return;
    this._rafId = requestAnimationFrame((t) => this._loop(t));
  }

  _loop(now) {
    this._rafId = null;
    if (this._paused) return;

    // Respect battery saver frame budget (~30 FPS on mobile saver, ~60 FPS on quality)
    const minFrameMs = this.renderer.targetFrameMs || 0;
    if (minFrameMs > 0 && now - this._lastRendered < minFrameMs - 2) {
      this._rafId = requestAnimationFrame((t) => this._loop(t));
      return;
    }

    const dt = Math.min(0.06, Math.max(0.001, (now - this._lastFrame) / 1000));
    this._lastFrame = now;
    this._lastRendered = now;

    // Gentle showcase orbit while on welcome screen
    const welcomeVisible = !document.getElementById("welcomeScreen").classList.contains("hidden");
    if (welcomeVisible) {
      this.camera.targetYaw += dt * 0.045;
    }

    // Smooth camera interpolation
    const damp = Math.min(1, dt * 11);
    this.camera.tx += (this.camera.targetTx - this.camera.tx) * damp;
    this.camera.ty += (this.camera.targetTy - this.camera.ty) * damp;
    this.camera.distance += (this.camera.targetDistance - this.camera.distance) * damp;
    this.camera.yaw += (this.camera.targetYaw - this.camera.yaw) * damp;
    this.camera.pitch += (this.camera.targetPitch - this.camera.pitch) * damp;

    // Rotating 3D compass needle
    const compassNeedle = document.getElementById("compassNeedle");
    if (compassNeedle) {
      const deg = (this.camera.yaw * 180) / Math.PI;
      compassNeedle.style.transform = `rotate(${deg.toFixed(1)}deg)`;
    }

    this.renderer.render(this.camera, this.player, null, dt);
    this._rafId = requestAnimationFrame((t) => this._loop(t));
  }
}

async function boot() {
  registerServiceWorker();
  const loader = document.getElementById("loadingOverlay");
  try {
    const { mapData, overrides, story } = await loadGameData();
    window.motolGo = new MotolGoGame(mapData, overrides, story);
    loader.classList.add("fade-out");
    setTimeout(() => loader.remove(), 380);
  } catch (err) {
    console.error(err);
    loader.innerHTML = `<div class="loader-card"><div class="loader-badge">CHYBA</div><strong>Nepodařilo se načíst Motol Go</strong><p>${err.message}</p></div>`;
  }
}

boot();
