(() => {
  const THEME_KEY = "siscoma-theme";
  const THEME_META = { light: "#071b3d", dark: "#0b182e" };
  const BASE_SPEED_PX = 76;
  const BASE_DWELL_SEC = 1.6;
  const LOOKAHEAD_STEPS = [26, 52, 74];
  const HARD_STOP_DIST = 64;
  const PROBE_CONFLICT_DIST = 56;
  const SVG_NS = "http://www.w3.org/2000/svg";

  const colorQuery = window.matchMedia
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;

  function readStoredTheme() {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      return saved === "light" || saved === "dark" ? saved : null;
    } catch (_) {
      return null;
    }
  }

  function writeStoredTheme(theme) {
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch (_) {
      // Ignore storage failures under restricted file:// contexts.
    }
  }

  function getSystemTheme() {
    return colorQuery && colorQuery.matches ? "dark" : "light";
  }

  function syncThemeControls(theme) {
    const toggle = document.getElementById("themeToggle");
    const label = document.getElementById("themeLabel");
    if (!toggle || !label) return;
    const isDark = theme === "dark";
    toggle.setAttribute("aria-pressed", String(isDark));
    toggle.setAttribute(
      "aria-label",
      isDark ? "Aktifkan mode terang" : "Aktifkan mode gelap",
    );
    label.textContent = isDark ? "Dark" : "Light";
  }

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", THEME_META[theme]);
    syncThemeControls(theme);
  }

  // Apply before body parses so initial paint never flashes the wrong theme.
  let currentTheme = readStoredTheme() || getSystemTheme();
  applyTheme(currentTheme);

  function formatClock(totalSeconds) {
    const whole = Math.floor(Math.max(0, totalSeconds));
    const mins = String(Math.floor(whole / 60)).padStart(2, "0");
    const secs = String(whole % 60).padStart(2, "0");
    return `${mins}:${secs}`;
  }

  function formatTimeOfDay(date = new Date()) {
    const h = String(date.getHours()).padStart(2, "0");
    const m = String(date.getMinutes()).padStart(2, "0");
    const s = String(date.getSeconds()).padStart(2, "0");
    return `${h}:${m}:${s}`;
  }

  function buildSegments(waypoints) {
    const segments = [];
    let total = 0;
    for (let i = 0; i < waypoints.length - 1; i++) {
      const a = waypoints[i];
      const b = waypoints[i + 1];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const length = Math.hypot(dx, dy);
      const rad = Math.atan2(dy, dx);
      segments.push({
        a,
        b,
        length,
        angle: (rad * 180) / Math.PI,
        ux: length > 0 ? dx / length : 1,
        uy: length > 0 ? dy / length : 0,
        track: waypoints[i][2] || "Track",
      });
      total += length;
    }
    return { segments, total };
  }

  function sampleRoute(routeInfo, distance) {
    let d = ((distance % routeInfo.total) + routeInfo.total) % routeInfo.total;
    for (let i = 0; i < routeInfo.segments.length; i++) {
      const seg = routeInfo.segments[i];
      if (d <= seg.length) {
        const f = seg.length > 0 ? d / seg.length : 0;
        return {
          x: seg.a[0] + (seg.b[0] - seg.a[0]) * f,
          y: seg.a[1] + (seg.b[1] - seg.a[1]) * f,
          angle: seg.angle,
          ux: seg.ux,
          uy: seg.uy,
          track: seg.track,
        };
      }
      d -= seg.length;
    }
    const first = routeInfo.segments[0];
    return {
      x: first.a[0],
      y: first.a[1],
      angle: first.angle,
      ux: first.ux,
      uy: first.uy,
      track: first.track,
    };
  }

  function sampleAgv(agv, offset = 0) {
    if (agv.inLoop) {
      return sampleRoute(agv.route.loop, agv.distance + offset);
    }
    const dist = Math.max(0, agv.distance + offset);
    if (dist < agv.route.entry.total) {
      return sampleRoute(agv.route.entry, dist);
    }
    return sampleRoute(agv.route.loop, dist - agv.route.entry.total);
  }

  function crossesCheckpoint(prevDist, nextDist, target) {
    if (nextDist >= prevDist) {
      return prevDist < target && nextDist >= target;
    }
    return prevDist < target || nextDist >= target;
  }

  function isClosingInOn(mePos, meProbes, otherPos) {
    const d0 = Math.hypot(otherPos.x - mePos.x, otherPos.y - mePos.y);
    if (d0 > 135) return false;
    let minProbe = Infinity;
    let firstStep = Infinity;
    for (let k = 0; k < meProbes.length; k++) {
      const d = Math.hypot(otherPos.x - meProbes[k].x, otherPos.y - meProbes[k].y);
      if (k === 0) firstStep = d;
      if (d < minProbe) minProbe = d;
    }
    return minProbe < PROBE_CONFLICT_DIST || (d0 < HARD_STOP_DIST && firstStep <= d0 + 1);
  }

  function shouldYield(i, j, fleet, positions, probeList) {
    const me = fleet[i];
    const other = fleet[j];
    const posI = positions[i];
    const posJ = positions[j];

    if (!isClosingInOn(posI, probeList[i], posJ)) return false;
    if (!other.enabled || other.phase === "loading" || other.phase === "unloading") {
      return true;
    }

    const otherClosing = isClosingInOn(posJ, probeList[j], posI);
    if (!otherClosing) return true;

    // Both converging on an intersection: yield whoever is farther back from crossing line.
    const myForwardProj = posI.ux * (posJ.x - posI.x) + posI.uy * (posJ.y - posI.y);
    const otherForwardProj = posJ.ux * (posI.x - posJ.x) + posJ.uy * (posI.y - posJ.y);
    if (Math.abs(myForwardProj - otherForwardProj) > 8) {
      return myForwardProj > otherForwardProj;
    }
    if (me.cargo !== other.cargo) return !me.cargo && other.cargo;
    return i > j;
  }

  function findBlockingVehicle(index, fleet, positions, probeList) {
    for (let j = 0; j < fleet.length; j++) {
      if (j !== index && shouldYield(index, j, fleet, positions, probeList)) {
        return fleet[j].route.name;
      }
    }
    return null;
  }

  function createCheckIcon() {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", "M3.5 8.5 6.5 11.5 12.5 5");
    svg.appendChild(path);
    return svg;
  }

  // Waypoint format: [x, y, segmentTrackLabel] aligned to 1380x540 SVG centerlines.
  const AGV_ROUTES = [
    {
      name: "AGV-1",
      initialCargo: false,
      entryWaypoints: [
        [75, 120, "Parkir AGV 1"],
        [152, 120, "Jalur Keluar 1"],
        [152, 56, "Top Track"],
      ],
      loopWaypoints: [
        [152, 56, "Top Track"],
        [886, 56, "Center Track"],
        [886, 338, "Center Track"],
        [1134, 338, "Right Track"],
        [1134, 56, "Top Track"],
        [886, 56, "Center Track"],
        [886, 492, "Bottom Track"],
        [656, 492, "Center Track"],
        [656, 166, "Middle Track"],
        [152, 166, "Left Track"],
        [152, 56, "Top Track"],
      ],
      pickup: {
        distance: 244,
        stationId: "stPickUp1",
        stationName: "Pick Up 1",
        dockSide: 1,
      },
      dropoff: {
        distance: 793,
        stationId: "stStore1",
        stationName: "Store 1",
        dockSide: -1,
      },
    },
    {
      name: "AGV-2",
      initialCargo: false,
      entryWaypoints: [
        [75, 220, "Parkir AGV 2"],
        [152, 220, "Jalur Keluar 2"],
        [152, 266, "Middle Track"],
      ],
      loopWaypoints: [
        [152, 266, "Middle Track"],
        [656, 266, "Center Track"],
        [656, 166, "Middle Track"],
        [152, 166, "Left Track"],
        [152, 266, "Middle Track"],
      ],
      pickup: {
        distance: 249,
        stationId: "stPaintStore",
        stationName: "Paint Store",
        dockSide: -1,
      },
      dropoff: {
        distance: 548,
        stationId: "stPartStore",
        stationName: "Line Assy (Part Store)",
        dockSide: 1,
      },
    },
    {
      name: "AGV-3",
      initialCargo: false,
      entryWaypoints: [
        [75, 320, "Parkir AGV 3"],
        [152, 320, "Jalur Keluar 3"],
        [152, 492, "Bottom Track"],
      ],
      loopWaypoints: [
        [152, 492, "Bottom Track"],
        [656, 492, "Center Track"],
        [656, 166, "Middle Track"],
        [152, 166, "Left Track"],
        [152, 492, "Bottom Track"],
      ],
      pickup: {
        distance: 249,
        stationId: "stPickUp3",
        stationName: "Pick Up 3",
        dockSide: -1,
      },
      dropoff: {
        distance: 674,
        stationId: "stLineAssy3",
        stationName: "Line Assy",
        dockSide: 1,
      },
    },
  ];

  function createInitialFleet(compiledRoutes) {
    return compiledRoutes.map((route) => ({
      route,
      inLoop: false,
      distance: 0,
      cargo: route.initialCargo,
      enabled: false,
      phase: "driving",
      dwellElapsed: 0,
      dwellDuration: BASE_DWELL_SEC,
      activeStationId: null,
      dockSide: 1,
      blockedBy: null,
      yieldLoggedFor: null,
    }));
  }

  function initApp() {
    const $ = (id) => document.getElementById(id);

    syncThemeControls(currentTheme);

    const toggleBtn = $("themeToggle");
    if (toggleBtn) {
      toggleBtn.addEventListener("click", () => {
        currentTheme = currentTheme === "dark" ? "light" : "dark";
        writeStoredTheme(currentTheme);
        applyTheme(currentTheme);
      });
    }

    if (colorQuery) {
      const handleSystemChange = (event) => {
        if (readStoredTheme()) return;
        currentTheme = event.matches ? "dark" : "light";
        applyTheme(currentTheme);
      };
      if (colorQuery.addEventListener) {
        colorQuery.addEventListener("change", handleSystemChange);
      } else if (colorQuery.addListener) {
        colorQuery.addListener(handleSystemChange);
      }
    }

    const compiledRoutes = AGV_ROUTES.map((cfg) => ({
      ...cfg,
      entry: buildSegments(cfg.entryWaypoints),
      loop: buildSegments(cfg.loopWaypoints),
    }));

    const stationIds = [
      "stPickUp1",
      "stPaintStore",
      "stPickUp2",
      "stPickUp3",
      "stLineAssy1",
      "stPartStore",
      "stLineAssy3",
      "stMaintenance",
      "stStore1",
      "stStore2",
      "stStore3",
      "stPack",
    ];

    let fleet = createInitialFleet(compiledRoutes);
    let last = 0;
    let elapsed = 0;
    let speed = 60;
    let raf = 0;
    let filter = "all";

    function isAnyActive() {
      return fleet.some((agv) => agv.enabled);
    }

    function isAllActive() {
      return fleet.every((agv) => agv.enabled);
    }

    function addLog(message) {
      const logs = $("logs");
      const li = document.createElement("li");

      const check = document.createElement("span");
      check.className = "log-check";
      check.setAttribute("aria-hidden", "true");
      check.appendChild(createCheckIcon());

      const time = document.createElement("span");
      time.className = "log-time";
      time.textContent = formatTimeOfDay();

      const msg = document.createElement("span");
      msg.className = "log-msg";
      msg.textContent = message;

      li.append(check, time, msg);
      logs.prepend(li);
      while (logs.children.length > 7) logs.lastElementChild.remove();
    }

    function getDwellDuration() {
      return Math.min(2.6, Math.max(1.0, (BASE_DWELL_SEC * 60) / speed));
    }

    function stepSimulation(dt) {
      const stepDist = ((BASE_SPEED_PX * speed) / 60) * dt;
      const positions = fleet.map((agv) => sampleAgv(agv, 0));
      const probeList = fleet.map((agv) =>
        LOOKAHEAD_STEPS.map((L) => sampleAgv(agv, L)),
      );

      for (let i = 0; i < fleet.length; i++) {
        const agv = fleet[i];
        const route = agv.route;

        if (!agv.enabled) continue;

        if (agv.phase === "loading" || agv.phase === "unloading") {
          agv.dwellElapsed += dt;
          if (agv.dwellElapsed >= agv.dwellDuration) {
            const wasLoading = agv.phase === "loading";
            agv.cargo = wasLoading;
            agv.phase = "driving";
            agv.dwellElapsed = 0;
            agv.activeStationId = null;
            agv.blockedBy = null;
            agv.yieldLoggedFor = null;
            const actionLabel = wasLoading
              ? `mengambil barang di ${route.pickup.stationName}`
              : `meletakkan barang di ${route.dropoff.stationName}`;
            addLog(`${route.name} ${actionLabel}`);
          }
          continue;
        }

        const blocker = findBlockingVehicle(i, fleet, positions, probeList);
        if (blocker) {
          agv.phase = "waiting";
          agv.blockedBy = blocker;
          if (agv.yieldLoggedFor !== blocker) {
            agv.yieldLoggedFor = blocker;
            addLog(`${route.name} berhenti memberi jalan ${blocker}`);
          }
          continue;
        }

        agv.phase = "driving";
        agv.blockedBy = null;
        agv.yieldLoggedFor = null;

        let prevDist = agv.distance;
        let wrappedNext;

        if (!agv.inLoop) {
          const nextEntry = prevDist + stepDist;
          if (nextEntry < route.entry.total) {
            agv.distance = nextEntry;
            continue;
          }
          agv.inLoop = true;
          prevDist = 0;
          wrappedNext = (nextEntry - route.entry.total) % route.loop.total;
        } else {
          wrappedNext = (prevDist + stepDist) % route.loop.total;
        }

        if (
          !agv.cargo &&
          crossesCheckpoint(prevDist, wrappedNext, route.pickup.distance)
        ) {
          agv.distance = route.pickup.distance;
          agv.phase = "loading";
          agv.dwellElapsed = 0;
          agv.dwellDuration = getDwellDuration();
          agv.activeStationId = route.pickup.stationId;
          agv.dockSide = route.pickup.dockSide;
          continue;
        }

        if (
          agv.cargo &&
          crossesCheckpoint(prevDist, wrappedNext, route.dropoff.distance)
        ) {
          agv.distance = route.dropoff.distance;
          agv.phase = "unloading";
          agv.dwellElapsed = 0;
          agv.dwellDuration = getDwellDuration();
          agv.activeStationId = route.dropoff.stationId;
          agv.dockSide = route.dropoff.dockSide;
          continue;
        }

        agv.distance = wrappedNext;
      }
    }

    function render() {
      const anyActive = isAnyActive();
      const allActive = isAllActive();
      let drivingCount = 0;
      let waitingCount = 0;
      const dockingStations = new Set();

      for (let i = 0; i < fleet.length; i++) {
        const agv = fleet[i];
        const idx = i + 1;
        const sample = sampleAgv(agv, 0);
        const isHidden = filter !== "all" && filter !== String(idx);
        const isEnabled = agv.enabled;
        const isParked = !isEnabled && !agv.inLoop && agv.distance === 0;
        const isManualStopped = anyActive && !isEnabled && !isParked;

        const vehicleEl = $("agv" + idx);
        vehicleEl.setAttribute("transform", `translate(${sample.x} ${sample.y})`);
        vehicleEl.classList.toggle("is-hidden", isHidden);
        vehicleEl.classList.toggle("has-cargo", agv.cargo);
        vehicleEl.setAttribute("aria-pressed", String(isEnabled));
        vehicleEl.setAttribute(
          "aria-label",
          `${isEnabled ? "Hentikan" : "Jalankan"} ${agv.route.name}`,
        );

        const isLoading = isEnabled && agv.phase === "loading";
        const isUnloading = isEnabled && agv.phase === "unloading";
        const isWaiting = isEnabled && agv.phase === "waiting";
        vehicleEl.classList.toggle("is-loading", isLoading);
        vehicleEl.classList.toggle("is-unloading", isUnloading);
        vehicleEl.classList.toggle("is-waiting", isWaiting);
        vehicleEl.classList.toggle("is-manual-stopped", isManualStopped);

        $("agvRot" + idx).setAttribute("transform", `rotate(${sample.angle})`);

        const cargoEl = $("agvCargo" + idx);
        const ringEl = $("dockRing" + idx);
        const actionEl = $("agvAction" + idx);

        if (isLoading || isUnloading) {
          const p = Math.min(1, agv.dwellElapsed / agv.dwellDuration);
          const side = agv.dockSide || -1;
          const lift = isLoading ? side * 14 * (1 - p) : side * 14 * p;
          const scale = isLoading ? 0.8 + 0.2 * p : 1 - 0.2 * p;
          const opacity = isLoading
            ? Math.min(1, 0.25 + p * 0.9)
            : Math.max(0, 1 - p * 1.15);
          cargoEl.setAttribute(
            "transform",
            `translate(0 ${lift.toFixed(2)}) scale(${scale.toFixed(2)})`,
          );
          cargoEl.setAttribute("opacity", opacity.toFixed(2));
          ringEl.setAttribute("stroke-dashoffset", (100 * (1 - p)).toFixed(1));
          actionEl.textContent = isLoading ? "ANGKAT" : "LETAK";
          if (agv.activeStationId) dockingStations.add(agv.activeStationId);
        } else {
          cargoEl.setAttribute("transform", "translate(0 0)");
          cargoEl.removeAttribute("opacity");
          ringEl.setAttribute("stroke-dashoffset", "100");
          if (isWaiting) {
            actionEl.textContent = "TUNGGU";
          } else if (isManualStopped) {
            actionEl.textContent = "STOP";
          } else {
            actionEl.textContent = "";
          }
        }

        const cardEl = $("card" + idx);
        cardEl.classList.toggle("has-cargo", agv.cargo);
        $("cargoText" + idx).textContent = agv.cargo ? "Isi" : "Kosong";
        $("xy" + idx).textContent = sample.track;
        $("dest" + idx).textContent = agv.cargo
          ? agv.route.dropoff.stationName
          : agv.route.pickup.stationName;

        const toggleEl = $("toggleAgv" + idx);
        toggleEl.setAttribute("aria-pressed", String(isEnabled));
        toggleEl.setAttribute(
          "aria-label",
          `${isEnabled ? "Hentikan" : "Jalankan"} ${agv.route.name}`,
        );
        $("toggleLabel" + idx).textContent = isEnabled ? "Hentikan" : "Jalankan";

        const stateEl = $("state" + idx);
        const posEl = $("pos" + idx);
        if (!anyActive || isParked) {
          stateEl.textContent = "Standby";
          stateEl.dataset.state = "standby";
          posEl.textContent = isParked && anyActive ? "(Di Parkir)" : "(Berhenti)";
        } else if (!isEnabled) {
          stateEl.textContent = "Berhenti (Manual)";
          stateEl.dataset.state = "manual-stop";
          posEl.textContent = "(Manual Stop)";
          waitingCount++;
        } else if (isLoading) {
          stateEl.textContent = "Angkat Barang";
          stateEl.dataset.state = "loading";
          posEl.textContent = "(Angkat)";
          waitingCount++;
        } else if (isUnloading) {
          stateEl.textContent = "Letak Barang";
          stateEl.dataset.state = "unloading";
          posEl.textContent = "(Letak)";
          waitingCount++;
        } else if (isWaiting) {
          stateEl.textContent = `Menunggu (${agv.blockedBy})`;
          stateEl.dataset.state = "waiting";
          posEl.textContent = `(Tunggu ${agv.blockedBy})`;
          waitingCount++;
        } else {
          stateEl.textContent = "Running";
          stateEl.dataset.state = "running";
          posEl.textContent = "(Berjalan)";
          drivingCount++;
        }
      }

      for (let s = 0; s < stationIds.length; s++) {
        const stEl = $(stationIds[s]);
        if (stEl) {
          stEl.classList.toggle("is-docking", dockingStations.has(stationIds[s]));
        }
      }

      $("runningCount").textContent = String(drivingCount);
      $("waitingCount").textContent = String(waitingCount);
      $("alarmCount").textContent = "0";

      const systemState = $("systemState");
      systemState.textContent = anyActive ? "SYSTEM RUNNING" : "STANDBY";
      systemState.dataset.state = anyActive ? "running" : "standby";

      $("clock").textContent = formatClock(elapsed);
      $("startBtn").disabled = allActive;
      $("pauseBtn").disabled = !anyActive;
    }

    function syncLoop() {
      if (isAnyActive()) {
        if (!raf) {
          last = 0;
          raf = requestAnimationFrame(frame);
        }
      } else if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
        last = 0;
      }
    }

    function toggleAgv(index) {
      const agv = fleet[index];
      if (!agv) return;
      agv.enabled = !agv.enabled;
      agv.yieldLoggedFor = null;
      if (!agv.enabled && agv.phase === "waiting") {
        agv.phase = "driving";
        agv.blockedBy = null;
      }
      addLog(
        `${agv.route.name} ${agv.enabled ? "dijalankan manual" : "diberhentikan manual"}`,
      );
      syncLoop();
      render();
    }

    function frame(ts) {
      if (!isAnyActive()) {
        raf = 0;
        return;
      }
      if (!last) last = ts;
      const dt = Math.min((ts - last) / 1000, 0.1);
      last = ts;
      elapsed += dt;
      stepSimulation(dt);
      render();
      if (isAnyActive()) {
        raf = requestAnimationFrame(frame);
      } else {
        raf = 0;
      }
    }

    $("startBtn").addEventListener("click", () => {
      if (isAllActive()) return;
      for (let i = 0; i < fleet.length; i++) {
        fleet[i].enabled = true;
        fleet[i].yieldLoggedFor = null;
      }
      addLog("Semua AGV mulai bergerak");
      syncLoop();
      render();
    });

    $("pauseBtn").addEventListener("click", () => {
      if (!isAnyActive()) return;
      for (let i = 0; i < fleet.length; i++) {
        fleet[i].enabled = false;
        if (fleet[i].phase === "waiting") {
          fleet[i].phase = "driving";
          fleet[i].blockedBy = null;
        }
      }
      addLog("Simulasi dijeda");
      syncLoop();
      render();
    });

    $("resetBtn").addEventListener("click", () => {
      cancelAnimationFrame(raf);
      raf = 0;
      elapsed = 0;
      last = 0;
      fleet = createInitialFleet(compiledRoutes);
      addLog("Simulasi di-reset ke posisi parkir awal");
      render();
    });

    for (let i = 0; i < fleet.length; i++) {
      const idx = i + 1;
      const toggleBtnEl = $("toggleAgv" + idx);
      if (toggleBtnEl) {
        toggleBtnEl.addEventListener("click", () => toggleAgv(i));
      }
      const vehicleEl = $("agv" + idx);
      if (vehicleEl) {
        vehicleEl.addEventListener("click", () => toggleAgv(i));
        vehicleEl.addEventListener("keydown", (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            toggleAgv(i);
          }
        });
      }
    }

    $("speed").addEventListener("input", (e) => {
      speed = Number(e.target.value);
      $("speedValue").textContent = `${speed}%`;
      for (let i = 0; i < fleet.length; i++) {
        fleet[i].dwellDuration = getDwellDuration();
      }
    });

    const filterBtns = document.querySelectorAll("[data-filter]");
    filterBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        filter = btn.dataset.filter;
        filterBtns.forEach((other) => {
          const active = other === btn;
          other.classList.toggle("active", active);
          other.setAttribute("aria-pressed", String(active));
        });
        render();
      });
    });

    render();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initApp);
  } else {
    initApp();
  }
})();
