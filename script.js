(() => {
  const THEME_KEY = "siscoma-theme";
  const THEME_META = { light: "#071b3d", dark: "#0b182e" };
  const BASE_SPEED_PX = 76;
  const BASE_DWELL_SEC = 1.6;
  const PARK_ALIGN_SEC = 0.28;
  const LOW_BATT_THRESHOLD = 25;
  const CHARGE_TARGET = 95;
  const BATT_DRAIN_IDLE = 0.55;
  const BATT_DRAIN_LOAD = 0.78;
  const BATT_CHARGE_RATE = 15;
  const TURN_SLOW_FACTOR = 0.62;
  const REVERSE_PENALTY = 4.5;
  const CONGESTION_PENALTY = 340;
  const REROUTE_WAIT_SEC = 1.1;
  const PX_TO_METERS = 0.05;
  const LOOKAHEAD_STEPS = [22, 44, 66, 86];
  const HARD_STOP_DIST = 64;
  const PROBE_CONFLICT_DIST = 48;
  const CHASSIS_CLEAR_DIST = 40;
  const OBSTACLE_NAME = "Halangan";
  const OBSTACLE_HIT_RADIUS = 22;
  const OBSTACLE_MIN_SPACING = 28;
  const OBSTACLE_AGV_CLEAR = 40;
  const TRACK_SNAP_RADIUS = 36;
  const DEADLOCK_WAIT_SEC = 1.05;
  const CORRIDOR_GATE_DIST = 100;
  const MAINT_SLOTS = ["maintSlot1", "maintSlot2", "maintSlot3"];
  const MAINT_BAY_BOUNDS = { minX: 902, maxX: 1265, minY: 386, maxY: 515 };
  const STATION_CENTERS = {
    stPickUp1: { x: 396, y: 111 },
    stPaintStore: { x: 396, y: 216 },
    stPickUp2: { x: 401, y: 333 },
    stPickUp3: { x: 401, y: 427 },
    stLineAssy1: { x: 771, y: 122 },
    stPartStore: { x: 771, y: 222 },
    stLineAssy3: { x: 771, y: 322 },
    stStore1: { x: 1010, y: 115 },
    stStore2: { x: 1010, y: 197 },
    stStore3: { x: 1010, y: 279 },
    stPack: { x: 1270, y: 133 },
  };
  const SVG_NS = "http://www.w3.org/2000/svg";

  function isInsideMaintBay(pos) {
    return (
      pos.x >= MAINT_BAY_BOUNDS.minX &&
      pos.x <= MAINT_BAY_BOUNDS.maxX &&
      pos.y >= MAINT_BAY_BOUNDS.minY &&
      pos.y <= MAINT_BAY_BOUNDS.maxY
    );
  }

  function getDockSideForSample(stationId, sample, fallback = 1) {
    const center = STATION_CENTERS[stationId];
    if (!center || !sample) return fallback;
    const dot = -sample.uy * (center.x - sample.x) + sample.ux * (center.y - sample.y);
    if (Math.abs(dot) < 1) return fallback;
    return dot > 0 ? 1 : -1;
  }

  const hasDOM = typeof window !== "undefined" && typeof document !== "undefined";
  const colorQuery =
    hasDOM && window.matchMedia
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
  let currentTheme = hasDOM ? readStoredTheme() || getSystemTheme() : "light";
  if (hasDOM) applyTheme(currentTheme);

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
        track: a[2] || "Track",
        fromNode: a[3] || null,
        toNode: a[4] || null,
        edgeKey: a[5] || null,
      });
      total += length;
    }
    return { segments, total };
  }

  function getPlanStateAt(plan, distance) {
    let d = Math.max(0, Math.min(plan.total, distance));
    for (let i = 0; i < plan.segments.length; i++) {
      const seg = plan.segments[i];
      if (d <= seg.length || i === plan.segments.length - 1) {
        const clamped = Math.min(seg.length, Math.max(0, d));
        const f = seg.length > 0 ? clamped / seg.length : 0;
        return {
          segIndex: i,
          seg,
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
    const last = plan.segments[plan.segments.length - 1];
    return {
      segIndex: plan.segments.length - 1,
      seg: last,
      x: last.b[0],
      y: last.b[1],
      angle: last.angle,
      ux: last.ux,
      uy: last.uy,
      track: last.track,
    };
  }

  function sampleAgv(agv, offset = 0) {
    const bayNode = GRAPH_NODES[agv.route.bayNode];
    if (agv.alignElapsed >= 0) {
      const p = Math.min(1, agv.alignElapsed / PARK_ALIGN_SEC);
      const ease = 1 - Math.pow(1 - p, 3);
      return {
        x: bayNode.x,
        y: bayNode.y,
        angle: 180 * (1 - ease),
        ux: 1,
        uy: 0,
        track: bayNode.label,
      };
    }
    if (!agv.plan || agv.plan.segments.length === 0) {
      const nodePt = GRAPH_NODES[agv.currentNode] || bayNode;
      return {
        x: nodePt.x,
        y: nodePt.y,
        angle: 0,
        ux: 1,
        uy: 0,
        track: nodePt.label,
      };
    }
    return getPlanStateAt(agv.plan, agv.plan.dist + offset);
  }

  function isAgvStationary(agv) {
    return (
      agv.paused ||
      agv.alignElapsed >= 0 ||
      !agv.plan ||
      (!agv.enabled && !agv.returning) ||
      agv.phase === "loading" ||
      agv.phase === "unloading" ||
      agv.phase === "service" ||
      agv.phase === "charging"
    );
  }

  function getEdgePairKey(u, v) {
    if (!u || !v) return "";
    return u < v ? `${u}|${v}` : `${v}|${u}`;
  }

  function clamp01(val) {
    return Math.max(0, Math.min(1, val));
  }

  function getProgressAlongEdge(u, v, x, y) {
    const a = GRAPH_NODES[u];
    const b = GRAPH_NODES[v];
    if (!a || !b) return 0;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq <= 0) return 0;
    return clamp01(((x - a.x) * dx + (y - a.y) * dy) / lenSq);
  }

  function isSegmentRangeClear(u, v, tStart, tEnd, obstacles) {
    if (!obstacles || obstacles.length === 0 || !u || !v) return true;
    const pairKey = getEdgePairKey(u, v);
    const lo = Math.min(tStart, tEnd) - 0.002;
    const hi = Math.max(tStart, tEnd) + 0.002;
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      if (obs.edgePairKey !== pairKey) continue;
      const tDir = obs.u === u ? obs.t : 1 - obs.t;
      if (tDir >= lo && tDir <= hi) return false;
    }
    return true;
  }

  function isClosingInOn(mePos, meProbes, otherPos) {
    const d0 = Math.hypot(otherPos.x - mePos.x, otherPos.y - mePos.y);
    if (d0 > 155) return false;
    let minProbe = Infinity;
    let firstStep = Infinity;
    for (let k = 0; k < meProbes.length; k++) {
      const d = Math.hypot(otherPos.x - meProbes[k].x, otherPos.y - meProbes[k].y);
      if (k === 0) firstStep = d;
      if (d < minProbe) minProbe = d;
    }
    return minProbe < PROBE_CONFLICT_DIST || (d0 < HARD_STOP_DIST && firstStep <= d0 + 1);
  }

  function getSegKey(seg) {
    return seg && seg.fromNode && seg.toNode ? `${seg.fromNode}->${seg.toNode}` : "";
  }

  function getDistToEdge(agv, targetKey, maxScan = 180) {
    if (!agv.plan || !agv.plan.segments.length) return Infinity;
    const st = getPlanStateAt(agv.plan, agv.plan.dist);
    if (getSegKey(st.seg) === targetKey) return 0;
    let dist = Math.max(0, st.seg.length - (agv.plan.dist - agv.plan.segments.slice(0, st.segIndex).reduce((a, s) => a + s.length, 0)));
    for (let s = st.segIndex + 1; s < agv.plan.segments.length; s++) {
      const seg = agv.plan.segments[s];
      if (getSegKey(seg) === targetKey) return dist;
      dist += seg.length;
      if (dist > maxScan) break;
    }
    return Infinity;
  }

  function isMutualEscapeLeader(a, b) {
    if (a.isRerouted !== b.isRerouted) return a.isRerouted;
    if (a.cargo !== b.cargo) return !a.cargo;
    return a.index > b.index;
  }

  function isOnCorridor(agv, keys) {
    if (!agv.plan || !agv.plan.segments.length) return false;
    const st = getPlanStateAt(agv.plan, agv.plan.dist);
    return keys.includes(getSegKey(st.seg));
  }

  function shouldYield(i, j, fleet, positions, probeList) {
    const me = fleet[i];
    const other = fleet[j];
    const posI = positions[i];
    const posJ = positions[j];

    if (!isClosingInOn(posI, probeList[i], posJ)) return false;

    const dx = posJ.x - posI.x;
    const dy = posJ.y - posI.y;
    const d0 = Math.hypot(dx, dy);

    // Serviced units parked inside vertical stalls (y>=460) never block aisle or road traffic.
    if (other.phase === "service" && posJ.y >= 460 && isInsideMaintBay(posJ)) {
      const sameStall = isInsideMaintBay(posI) && posI.y >= 435 && Math.abs(posI.x - posJ.x) < 35;
      if (!sameStall && d0 >= 56) return false;
    }

    if (isAgvStationary(other)) {
      return true;
    }

    // Avoid false-positive triggers between separate parallel lanes (e.g. bay2 vs ML_MID at 46px).
    const headingDot = posI.ux * posJ.ux + posI.uy * posJ.uy;
    const lateralDist = Math.abs(posI.ux * dy - posI.uy * dx);
    const sameSegment =
      posI.seg &&
      posJ.seg &&
      posI.seg.fromNode &&
      posJ.seg.fromNode &&
      getEdgePairKey(posI.seg.fromNode, posI.seg.toNode) ===
        getEdgePairKey(posJ.seg.fromNode, posJ.seg.toNode);
    if (!sameSegment && Math.abs(headingDot) > 0.88 && lateralDist >= 34 && d0 >= CHASSIS_CLEAR_DIST) {
      return false;
    }

    const myForwardProj = posI.ux * dx + posI.uy * dy;
    const otherForwardProj = posJ.ux * -dx + posJ.uy * -dy;

    // Never drive into an oncoming vehicle in a single-lane corridor.
    if (headingDot < -0.45 && lateralDist < 32 && myForwardProj > 0 && d0 < HARD_STOP_DIST + 16) {
      return true;
    }

    // Hold before colliding with an already stopped/waiting blocker ahead in lane.
    if (
      other.phase === "waiting" &&
      d0 < HARD_STOP_DIST &&
      myForwardProj > 8 &&
      lateralDist < 36 &&
      otherForwardProj > -12
    ) {
      return true;
    }

    const otherClosing = isClosingInOn(posJ, probeList[j], posI);
    if (!otherClosing) return true;

    if (Math.abs(myForwardProj - otherForwardProj) > 8) {
      return myForwardProj > otherForwardProj;
    }
    if (me.cargo !== other.cargo) return !me.cargo && other.cargo;
    return i > j;
  }

  function findBlockingVehicle(index, fleet, positions, probeList, obstacles = [], corridorContext = null) {
    const me = fleet[index];
    const posI = positions[index];
    const probesI = probeList[index];
    const listObs = Array.isArray(obstacles) ? obstacles : [];

    if (me.plan && listObs.length > 0 && me.plan.segments.length > 0) {
      const curState = getPlanStateAt(me.plan, me.plan.dist);
      let traversed = 0;
      const startSegOffset =
        me.plan.dist -
        me.plan.segments
          .slice(0, curState.segIndex)
          .reduce((a, s) => a + s.length, 0);

      for (let sIdx = curState.segIndex; sIdx < me.plan.segments.length; sIdx++) {
        const seg = me.plan.segments[sIdx];
        const segPair =
          seg.fromNode && seg.toNode ? getEdgePairKey(seg.fromNode, seg.toNode) : "";
        const segStartDist = sIdx === curState.segIndex ? startSegOffset : 0;
        const segRemain = Math.max(0, seg.length - segStartDist);

        if (segPair) {
          for (let k = 0; k < listObs.length; k++) {
            const obs = listObs[k];
            if (obs.edgePairKey !== segPair) continue;
            // For current segment, verify obstacle lies ahead of current position along seg
            if (sIdx === curState.segIndex) {
              const segDx = seg.b[0] - seg.a[0];
              const segDy = seg.b[1] - seg.a[1];
              const segLenSq = segDx * segDx + segDy * segDy;
              const obsProj =
                segLenSq > 0
                  ? ((obs.x - seg.a[0]) * segDx + (obs.y - seg.a[1]) * segDy) / Math.sqrt(segLenSq)
                  : 0;
              const distAlong = obsProj - segStartDist;
              if (distAlong >= -6 && distAlong <= HARD_STOP_DIST) {
                return OBSTACLE_NAME;
              }
            } else {
              const distToObsOnSeg =
                traversed + Math.hypot(obs.x - seg.a[0], obs.y - seg.a[1]);
              if (distToObsOnSeg <= HARD_STOP_DIST + 12) {
                return OBSTACLE_NAME;
              }
            }
          }
        }
        traversed += segRemain;
        if (traversed > HARD_STOP_DIST + 20) break;
      }
    }

    // Dynamic single-lane corridor pre-entry reservation across the whole graph
    if (me.plan && corridorContext && me.phase !== "patrol") {
      const curState = getPlanStateAt(me.plan, me.plan.dist);
      const curSegKey = getSegKey(curState.seg);
      const curCorr = corridorContext.byDirectedEdge.get(curSegKey);
      let scanDist = Math.max(
        0,
        curState.seg.length -
          (me.plan.dist -
            me.plan.segments
              .slice(0, curState.segIndex)
              .reduce((a, s) => a + s.length, 0)),
      );
      for (let s = curState.segIndex + 1; s < me.plan.segments.length && scanDist <= CORRIDOR_GATE_DIST; s++) {
        const seg = me.plan.segments[s];
        const segKey = getSegKey(seg);
        const nextCorr = corridorContext.byDirectedEdge.get(segKey);
        if (nextCorr && (!curCorr || curCorr.id !== nextCorr.id)) {
          const isReverseInCorr = nextCorr.dirOfEdge.get(segKey) !== 1;
          for (let j = 0; j < fleet.length; j++) {
            if (j === index) continue;
            const o = fleet[j];
            if (!o.plan || o.alignElapsed >= 0 || (!o.enabled && !o.returning && !o.paused)) continue;
            if (o.phase === "service") continue;
            const oState = getPlanStateAt(o.plan, o.plan.dist);
            const oKey = getSegKey(oState.seg);
            const oCorr = corridorContext.byDirectedEdge.get(oKey);
            if (!oCorr || oCorr.id !== nextCorr.id) continue;
            const oDir = oCorr.dirOfEdge.get(oKey);
            const myDir = isReverseInCorr ? -1 : 1;
            // Yield outside the corridor if partner travels opposite OR corridor is a dead-end stub
            if (oDir !== myDir || nextCorr.isDeadEnd) {
              return o.route.name;
            }
          }
          break;
        }
        scanDist += seg.length;
      }
    }

    // One-way aisle gate for Maintenance parking yard (y=412)
    if (me.plan) {
      if (posI.x <= 892 && getDistToEdge(me, "MR_MAINT->MAINT_J1") <= 100) {
        for (let j = 0; j < fleet.length; j++) {
          if (j === index) continue;
          const o = fleet[j];
          if (o.phase === "service" || !o.plan || o.alignElapsed >= 0) continue;
          const posO = positions[j];
          if (isInsideMaintBay(posO) && (!o.serviceRequested || posO.y < 455)) {
            return o.route.name;
          }
        }
      }
      if (isInsideMaintBay(posI) && posI.y >= 452 && !me.serviceRequested && me.phase !== "service") {
        for (let j = 0; j < fleet.length; j++) {
          if (j === index) continue;
          const o = fleet[j];
          if (o.phase === "service" || !o.plan || o.alignElapsed >= 0) continue;
          const posO = positions[j];
          if (o.serviceRequested && isInsideMaintBay(posO) && posO.x <= posI.x + 70) {
            return o.route.name;
          }
        }
      }
    }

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

  // Factory Track Graph Nodes aligned 1:1 with 1380x540 SVG geometry
  const GRAPH_NODES = {
    bay1: { x: 75, y: 120, label: "Parkir AGV 1" },
    bay2: { x: 75, y: 220, label: "Parkir AGV 2" },
    bay3: { x: 75, y: 320, label: "Parkir AGV 3" },
    TL: { x: 152, y: 56, label: "Top Track" },
    J1: { x: 152, y: 120, label: "Left Track" },
    ML_TOP: { x: 152, y: 166, label: "Left Track" },
    J2: { x: 152, y: 220, label: "Left Track" },
    ML_MID: { x: 152, y: 266, label: "Middle Track" },
    J3: { x: 152, y: 320, label: "Left Track" },
    BL: { x: 152, y: 492, label: "Bottom Track" },
    stPickUp1: { x: 396, y: 56, label: "Top Track" },
    TC: { x: 656, y: 56, label: "Center Track" },
    TR: { x: 886, y: 56, label: "Top Track" },
    TF: { x: 1134, y: 56, label: "Top Track" },
    MC_TOP: { x: 656, y: 166, label: "Center Track" },
    MC_MID: { x: 656, y: 266, label: "Center Track" },
    BC: { x: 656, y: 492, label: "Bottom Track" },
    stMid: { x: 401, y: 266, label: "Middle Track" },
    stPickUp3: { x: 401, y: 492, label: "Bottom Track" },
    MR_MAINT: { x: 886, y: 412, label: "Center Track" },
    MAINT_J1: { x: 980, y: 412, label: "Parkir Maintenance" },
    MAINT_J2: { x: 1105, y: 412, label: "Parkir Maintenance" },
    MAINT_J3: { x: 1230, y: 412, label: "Parkir Maintenance" },
    maintSlot1: { x: 980, y: 482, label: "Maintenance M1" },
    maintSlot2: { x: 1105, y: 482, label: "Maintenance M2" },
    maintSlot3: { x: 1230, y: 482, label: "Maintenance M3" },
    stLineAssy3: { x: 656, y: 322, label: "Center Track" },
    stPartStore: { x: 656, y: 222, label: "Center Track" },
    stLineAssy1: { x: 656, y: 122, label: "Center Track" },
    stStore1: { x: 886, y: 115, label: "Center Track" },
    stStore2: { x: 886, y: 197, label: "Center Track" },
    stStore3: { x: 886, y: 279, label: "Center Track" },
    MR_DOCK: { x: 886, y: 338, label: "Center Track" },
    BR: { x: 886, y: 492, label: "Bottom Track" },
    MF: { x: 1134, y: 338, label: "Right Track" },
    stPack: { x: 1134, y: 133, label: "Right Track" },
  };

  function buildTrackGraph() {
    const adj = {};
    for (const id of Object.keys(GRAPH_NODES)) adj[id] = [];

    function addDirected(from, to, track, reverse, ownerIndex = null, edgeKey = null, maintOnly = false) {
      const a = GRAPH_NODES[from];
      const b = GRAPH_NODES[to];
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const pairKey = getEdgePairKey(from, to);
      adj[from].push({
        from,
        to,
        length,
        track,
        reverse,
        ownerIndex,
        edgeKey: edgeKey || `${from}->${to}`,
        pairKey,
        maintOnly,
      });
    }

    function addCorridor(from, to, track, opts = {}) {
      const { allowBack = false, ownerIndex = null, edgeKey = null, maintOnly = false } = opts;
      addDirected(from, to, track, false, ownerIndex, edgeKey, maintOnly);
      addDirected(to, from, track, !allowBack, ownerIndex, edgeKey, maintOnly);
    }

    // Parking spurs (strictly owned per AGV)
    addCorridor("bay1", "J1", "Jalur Keluar 1", { allowBack: true, ownerIndex: 0, edgeKey: "BAY_SPUR" });
    addCorridor("bay2", "J2", "Jalur Keluar 2", { allowBack: true, ownerIndex: 1, edgeKey: "BAY_SPUR" });
    addCorridor("bay3", "J3", "Jalur Keluar 3", { allowBack: true, ownerIndex: 2, edgeKey: "BAY_SPUR" });

    // Top Track (y=56, Right)
    addCorridor("TL", "stPickUp1", "Top Track");
    addCorridor("stPickUp1", "TC", "Top Track");
    addCorridor("TC", "TR", "Top Track");
    addCorridor("TR", "TF", "Top Track"); // Straight entry to Pack loop

    // Upper-Middle Track (y=166, Left)
    addCorridor("MC_TOP", "ML_TOP", "Middle Track");

    // Middle Track (y=266, Right)
    addCorridor("ML_MID", "stMid", "Middle Track");
    addCorridor("stMid", "MC_MID", "Middle Track");

    // Bottom Track (y=492)
    addCorridor("BL", "stPickUp3", "Bottom Track");
    addCorridor("stPickUp3", "BC", "Bottom Track");
    addCorridor("BR", "BC", "Bottom Track"); // Store return west; BC->BR is Pass-2 reroute

    // Left Spine (x=152)
    addCorridor("ML_TOP", "J1", "Left Track");
    addCorridor("J1", "TL", "Left Track");
    addCorridor("ML_TOP", "J2", "Left Track");
    addCorridor("J2", "ML_MID", "Left Track");
    addCorridor("ML_MID", "J3", "Left Track");
    addCorridor("J3", "BL", "Left Track");

    // Center Spine (x=656, Up)
    addCorridor("BC", "stLineAssy3", "Center Track");
    addCorridor("stLineAssy3", "MC_MID", "Center Track");
    addCorridor("MC_MID", "stPartStore", "Center Track");
    addCorridor("stPartStore", "MC_TOP", "Center Track");
    addCorridor("MC_TOP", "stLineAssy1", "Center Track");
    addCorridor("stLineAssy1", "TC", "Center Track");

    // Right-Center Spine (x=886, Down; Northbound allowed as Pass-2 emergency reroute)
    addCorridor("TR", "stStore1", "Center Track");
    addCorridor("stStore1", "stStore2", "Center Track");
    addCorridor("stStore2", "stStore3", "Center Track");
    addCorridor("stStore3", "MR_DOCK", "Center Track");
    addCorridor("MR_DOCK", "MR_MAINT", "Center Track");
    addCorridor("MR_MAINT", "BR", "Center Track");

    // Spacious 3-Bay Maintenance Parking Yard (x=980/1105/1230, independent vertical stalls)
    addCorridor("MR_MAINT", "MAINT_J1", "Parkir Maintenance", { allowBack: true, edgeKey: "MAINT_BAY", maintOnly: true });
    addCorridor("MAINT_J1", "MAINT_J2", "Parkir Maintenance", { allowBack: true, edgeKey: "MAINT_BAY", maintOnly: true });
    addCorridor("MAINT_J2", "MAINT_J3", "Parkir Maintenance", { allowBack: true, edgeKey: "MAINT_BAY", maintOnly: true });
    addCorridor("MAINT_J1", "maintSlot1", "Maintenance M1", { allowBack: true, edgeKey: "MAINT_BAY", maintOnly: true });
    addCorridor("MAINT_J2", "maintSlot2", "Maintenance M2", { allowBack: true, edgeKey: "MAINT_BAY", maintOnly: true });
    addCorridor("MAINT_J3", "maintSlot3", "Maintenance M3", { allowBack: true, edgeKey: "MAINT_BAY", maintOnly: true });

    // Far-Right Pack Loop (Clockwise: TR -> TF -> stPack -> MF -> MR_DOCK)
    addCorridor("TF", "stPack", "Right Track");
    addCorridor("stPack", "MF", "Right Track");
    addCorridor("MF", "MR_DOCK", "Right Track");

    return adj;
  }

  const TRACK_GRAPH = buildTrackGraph();

  const PLACEABLE_EDGES = (() => {
    const seen = new Set();
    const list = [];
    for (const u of Object.keys(TRACK_GRAPH)) {
      for (const edge of TRACK_GRAPH[u]) {
        if (edge.reverse || seen.has(edge.pairKey)) continue;
        seen.add(edge.pairKey);
        const a = GRAPH_NODES[edge.from];
        const b = GRAPH_NODES[edge.to];
        list.push({
          u: edge.from,
          v: edge.to,
          pairKey: edge.pairKey,
          ax: a.x,
          ay: a.y,
          bx: b.x,
          by: b.y,
          length: edge.length,
          track: edge.track,
          maintOnly: edge.maintOnly,
          ownerIndex: edge.ownerIndex,
        });
      }
    }
    return list;
  })();

  function snapPointToTrack(x, y, opts = {}) {
    const {
      obstacles = [],
      fleet = [],
      sampleFn = sampleAgv,
      maxDist = TRACK_SNAP_RADIUS,
      ignoreExistingHit = false,
    } = opts;

    if (!ignoreExistingHit && obstacles.length > 0) {
      let bestObs = null;
      let bestObsDist = OBSTACLE_HIT_RADIUS;
      for (let i = 0; i < obstacles.length; i++) {
        const d = Math.hypot(x - obstacles[i].x, y - obstacles[i].y);
        if (d <= bestObsDist) {
          bestObsDist = d;
          bestObs = obstacles[i];
        }
      }
      if (bestObs) {
        return {
          valid: true,
          existingObstacle: bestObs,
          x: bestObs.x,
          y: bestObs.y,
          u: bestObs.u,
          v: bestObs.v,
          pairKey: bestObs.edgePairKey,
          t: bestObs.t,
          track: bestObs.track,
          dist: bestObsDist,
        };
      }
    }

    let bestEdge = null;
    let bestT = 0.5;
    let bestPx = x;
    let bestPy = y;
    let bestDist = Infinity;

    for (let i = 0; i < PLACEABLE_EDGES.length; i++) {
      const e = PLACEABLE_EDGES[i];
      const dx = e.bx - e.ax;
      const dy = e.by - e.ay;
      const lenSq = dx * dx + dy * dy;
      if (lenSq <= 0) continue;
      const rawT = ((x - e.ax) * dx + (y - e.ay) * dy) / lenSq;
      const marginPx = Math.min(20, e.length * 0.25);
      const minT = marginPx / e.length;
      const t = Math.max(minT, Math.min(1 - minT, rawT));
      const px = e.ax + dx * t;
      const py = e.ay + dy * t;
      const dist = Math.hypot(x - px, y - py);
      if (dist < bestDist) {
        bestDist = dist;
        bestEdge = e;
        bestT = t;
        bestPx = px;
        bestPy = py;
      }
    }

    if (!bestEdge || bestDist > maxDist) {
      return { valid: false, reason: "Klik pada jalur rel untuk menaruh halangan" };
    }

    const sx = Math.round(bestPx);
    const sy = Math.round(bestPy);

    for (let i = 0; i < fleet.length; i++) {
      const agv = fleet[i];
      const pos = sampleFn(agv, 0);
      if (Math.hypot(sx - pos.x, sy - pos.y) < OBSTACLE_AGV_CLEAR) {
        return {
          valid: false,
          overlapsAgv: true,
          blockerName: agv.route.name,
          x: sx,
          y: sy,
          u: bestEdge.u,
          v: bestEdge.v,
          pairKey: bestEdge.pairKey,
          t: bestT,
          track: bestEdge.track,
          reason: `Tidak dapat menaruh halangan di atas bodi ${agv.route.name}`,
        };
      }
    }

    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      if (Math.hypot(sx - obs.x, sy - obs.y) < OBSTACLE_MIN_SPACING) {
        return {
          valid: false,
          tooClose: true,
          existingObstacle: obs,
          x: sx,
          y: sy,
          u: bestEdge.u,
          v: bestEdge.v,
          pairKey: bestEdge.pairKey,
          t: bestT,
          track: bestEdge.track,
          reason: "Terlalu dekat dengan halangan yang sudah ada",
        };
      }
    }

    return {
      valid: true,
      x: sx,
      y: sy,
      u: bestEdge.u,
      v: bestEdge.v,
      pairKey: bestEdge.pairKey,
      t: bestT,
      track: bestEdge.track,
      dist: bestDist,
    };
  }

  function buildDynamicCorridors(blockedEdgePairs) {
    const blocked = blockedEdgePairs || new Set();
    const undir = {};
    for (const id of Object.keys(GRAPH_NODES)) undir[id] = new Set();
    for (const e of PLACEABLE_EDGES) {
      if (e.maintOnly || e.ownerIndex !== null || blocked.has(e.pairKey)) continue;
      undir[e.u].add(e.v);
      undir[e.v].add(e.u);
    }

    const byDirectedEdge = new Map();
    const visitedPairs = new Set();
    let nextId = 1;

    for (const u of Object.keys(undir)) {
      if (undir[u].size === 2) continue;
      for (const v of undir[u]) {
        const startPair = getEdgePairKey(u, v);
        if (visitedPairs.has(startPair)) continue;
        const nodes = [u, v];
        visitedPairs.add(startPair);
        let prev = u;
        let curr = v;
        while (undir[curr].size === 2) {
          const neighbors = [...undir[curr]];
          const next = neighbors[0] === prev ? neighbors[1] : neighbors[0];
          if (!next) break;
          const pair = getEdgePairKey(curr, next);
          if (visitedPairs.has(pair)) break;
          visitedPairs.add(pair);
          nodes.push(next);
          prev = curr;
          curr = next;
        }
        const isDeadEnd = undir[u].size <= 1 || undir[curr].size <= 1;
        const dirOfEdge = new Map();
        for (let k = 0; k < nodes.length - 1; k++) {
          dirOfEdge.set(`${nodes[k]}->${nodes[k + 1]}`, 1);
          dirOfEdge.set(`${nodes[k + 1]}->${nodes[k]}`, -1);
        }
        const corr = {
          id: nextId++,
          nodes,
          isDeadEnd,
          dirOfEdge,
        };
        for (const edgeKey of dirOfEdge.keys()) {
          byDirectedEdge.set(edgeKey, corr);
        }
      }
    }
    return { byDirectedEdge };
  }

  function runDijkstra(startNode, targetNode, opts) {
    const {
      ownerIndex,
      blockedKeys,
      blockedEdgePairs,
      blockedNodes,
      congestionMap,
      allowReverse,
      allowMaint = false,
    } = opts;
    if (startNode === targetNode) {
      return {
        nodePath: [startNode],
        edges: [],
        dist: 0,
        cost: 0,
        usedReverse: false,
      };
    }
    const distMap = { [startNode]: 0 };
    const costMap = { [startNode]: 0 };
    const prevEdge = {};
    const visited = new Set();
    const queue = [startNode];

    while (queue.length > 0) {
      queue.sort((a, b) => costMap[a] - costMap[b]);
      const u = queue.shift();
      if (visited.has(u)) continue;
      visited.add(u);
      if (u === targetNode) break;

      const list = TRACK_GRAPH[u] || [];
      for (let i = 0; i < list.length; i++) {
        const edge = list[i];
        if (edge.ownerIndex !== null && edge.ownerIndex !== ownerIndex) continue;
        if (edge.maintOnly && !allowMaint) continue;
        if (blockedEdgePairs && blockedEdgePairs.has(edge.pairKey)) continue;
        if (blockedKeys && blockedKeys.has(edge.edgeKey)) continue;
        if (blockedNodes && blockedNodes.has(edge.to)) continue;
        if (edge.reverse && !allowReverse) continue;

        const baseWeight = edge.reverse ? edge.length * REVERSE_PENALTY : edge.length;
        const congPenalty = congestionMap ? congestionMap.get(edge.edgeKey) || 0 : 0;
        const nextCost = costMap[u] + baseWeight + congPenalty;
        const nextDist = distMap[u] + edge.length;

        if (costMap[edge.to] === undefined || nextCost < costMap[edge.to]) {
          costMap[edge.to] = nextCost;
          distMap[edge.to] = nextDist;
          prevEdge[edge.to] = edge;
          queue.push(edge.to);
        }
      }
    }

    if (costMap[targetNode] === undefined) return null;

    const nodePath = [];
    const edges = [];
    let cur = targetNode;
    let usedReverse = false;
    while (cur !== startNode) {
      const e = prevEdge[cur];
      edges.unshift(e);
      nodePath.unshift(cur);
      if (e.reverse) usedReverse = true;
      cur = e.from;
    }
    nodePath.unshift(startNode);
    return {
      nodePath,
      edges,
      dist: distMap[targetNode],
      cost: costMap[targetNode],
      usedReverse,
    };
  }

  function findShortestPath(startNode, targetNode, opts = {}) {
    const pass1 = runDijkstra(startNode, targetNode, { ...opts, allowReverse: false });
    if (pass1) return pass1;
    return runDijkstra(startNode, targetNode, { ...opts, allowReverse: true });
  }

  // Computes legacy full-outer-loop reference distance to measure real saved meters
  const AGV_ROUTES = [
    {
      name: "AGV-1",
      bayNode: "bay1",
      junctionNode: "J1",
      initialCargo: false,
      initialBattery: 96,
      legacyLoopNodes: ["TL", "stPickUp1", "TC", "TR", "stStore1", "stStore2", "stStore3", "MR_DOCK", "MF", "stPack", "TF", "TR", "stStore1", "stStore2", "stStore3", "MR_DOCK", "BR", "BC", "stLineAssy3", "MC_MID", "stPartStore", "MC_TOP", "stLineAssy1", "MC_TOP", "ML_TOP", "J1", "TL"],
      missions: [
        {
          label: "Material -> Store 1",
          pickup: { nodeId: "stPickUp1", stationId: "stPickUp1", stationName: "Pick Up 1", dockSide: 1 },
          dropoff: { nodeId: "stStore1", stationId: "stStore1", stationName: "Store 1", dockSide: -1 },
        },
        {
          label: "Material -> Pack",
          pickup: { nodeId: "stPickUp1", stationId: "stPickUp1", stationName: "Pick Up 1", dockSide: 1 },
          dropoff: { nodeId: "stPack", stationId: "stPack", stationName: "Pack", dockSide: -1 },
        },
      ],
    },
    {
      name: "AGV-2",
      bayNode: "bay2",
      junctionNode: "J2",
      initialCargo: false,
      initialBattery: 88,
      legacyLoopNodes: ["ML_MID", "stMid", "MC_MID", "stPartStore", "MC_TOP", "stLineAssy1", "TC", "TR", "stStore1", "stStore2", "stStore3", "MR_DOCK", "BR", "BC", "stLineAssy3", "MC_MID", "stPartStore", "MC_TOP", "ML_TOP", "J2", "ML_MID"],
      missions: [
        {
          label: "Paint -> Line Assy",
          pickup: { nodeId: "stMid", stationId: "stPaintStore", stationName: "Paint Store", dockSide: -1 },
          dropoff: { nodeId: "stPartStore", stationId: "stPartStore", stationName: "Line Assy (Part Store)", dockSide: 1 },
        },
        {
          label: "Pick Up 2 -> Store 2",
          pickup: { nodeId: "stMid", stationId: "stPickUp2", stationName: "Pick Up 2", dockSide: 1 },
          dropoff: { nodeId: "stStore2", stationId: "stStore2", stationName: "Store 2", dockSide: -1 },
        },
      ],
    },
    {
      name: "AGV-3",
      bayNode: "bay3",
      junctionNode: "J3",
      initialCargo: false,
      initialBattery: 80,
      legacyLoopNodes: ["BL", "stPickUp3", "BC", "stLineAssy3", "MC_MID", "stPartStore", "MC_TOP", "stLineAssy1", "TC", "TR", "stStore1", "stStore2", "stStore3", "MR_DOCK", "BR", "BC", "stLineAssy3", "MC_MID", "stPartStore", "MC_TOP", "ML_TOP", "J2", "ML_MID", "J3", "BL"],
      missions: [
        {
          label: "Pick Up 3 -> Line Assy",
          pickup: { nodeId: "stPickUp3", stationId: "stPickUp3", stationName: "Pick Up 3", dockSide: -1 },
          dropoff: { nodeId: "stLineAssy3", stationId: "stLineAssy3", stationName: "Line Assy", dockSide: 1 },
        },
        {
          label: "Line Assy -> Store 3",
          pickup: { nodeId: "stLineAssy1", stationId: "stLineAssy1", stationName: "Line Assy", dockSide: 1 },
          dropoff: { nodeId: "stStore3", stationId: "stStore3", stationName: "Store 3", dockSide: -1 },
        },
      ],
    },
  ];

  function createInitialFleet(compiledRoutes) {
    return compiledRoutes.map((route, idx) => ({
      route,
      index: idx,
      currentNode: route.bayNode,
      plan: null,
      missionIndex: 0,
      cargo: route.initialCargo,
      battery: route.initialBattery,
      autoCharging: false,
      serviceRequested: false,
      serviceReturnBay: false,
      serviceSlot: null,
      sidestepFor: null,
      sidestepTarget: null,
      sidestepWaitElapsed: 0,
      patrolActive: false,
      targetBlockedKey: null,
      isRerouted: false,
      velocityScale: 0,
      enabled: false,
      returning: false,
      paused: false,
      alignElapsed: -1,
      waitElapsed: 0,
      phase: "driving",
      dwellElapsed: 0,
      dwellDuration: BASE_DWELL_SEC,
      activeStationId: null,
      dockSide: 1,
      blockedBy: null,
      yieldLoggedFor: null,
      missionStartedAt: null,
    }));
  }

  const FALLBACK_STOPS = [
    { nodeId: "stPickUp1", stationId: "stPickUp1", stationName: "Pick Up 1", dockSide: 1 },
    { nodeId: "stMid", stationId: "stPaintStore", stationName: "Paint Store", dockSide: -1 },
    { nodeId: "stMid", stationId: "stPickUp2", stationName: "Pick Up 2", dockSide: 1 },
    { nodeId: "stPickUp3", stationId: "stPickUp3", stationName: "Pick Up 3", dockSide: -1 },
    { nodeId: "stLineAssy1", stationId: "stLineAssy1", stationName: "Line Assy", dockSide: 1 },
    { nodeId: "stPartStore", stationId: "stPartStore", stationName: "Line Assy (Part Store)", dockSide: 1 },
    { nodeId: "stLineAssy3", stationId: "stLineAssy3", stationName: "Line Assy", dockSide: 1 },
    { nodeId: "stStore1", stationId: "stStore1", stationName: "Store 1", dockSide: -1 },
    { nodeId: "stStore2", stationId: "stStore2", stationName: "Store 2", dockSide: -1 },
    { nodeId: "stStore3", stationId: "stStore3", stationName: "Store 3", dockSide: -1 },
    { nodeId: "stPack", stationId: "stPack", stationName: "Pack", dockSide: -1 },
  ];

  const DROPOFF_FALLBACKS = [
    { nodeId: "stStore1", stationId: "stStore1", stationName: "Store 1", dockSide: -1 },
    { nodeId: "stStore2", stationId: "stStore2", stationName: "Store 2", dockSide: -1 },
    { nodeId: "stStore3", stationId: "stStore3", stationName: "Store 3", dockSide: -1 },
    { nodeId: "stPack", stationId: "stPack", stationName: "Pack", dockSide: -1 },
    { nodeId: "stPartStore", stationId: "stPartStore", stationName: "Line Assy (Part Store)", dockSide: 1 },
    { nodeId: "stLineAssy1", stationId: "stLineAssy1", stationName: "Line Assy", dockSide: 1 },
    { nodeId: "stLineAssy3", stationId: "stLineAssy3", stationName: "Line Assy", dockSide: 1 },
  ];

  function createSimulationEngine(options = {}) {
    const emitLog = typeof options.onLog === "function" ? options.onLog : () => {};

    let fleet = createInitialFleet(AGV_ROUTES);
    let obstacles = [];
    let nextObstacleId = 1;
    let blockedPairSet = new Set();
    let corridorContext = buildDynamicCorridors(blockedPairSet);

    let elapsed = 0;
    let speed = 60;
    let estopActive = false;
    let alarmCount = 0;
    let totalTrips = 0;
    let cycleSumSec = 0;
    let savedMeters = 0;
    let rerouteCount = 0;

    function rebuildTopologyCache() {
      blockedPairSet = new Set(obstacles.map((o) => o.edgePairKey));
      corridorContext = buildDynamicCorridors(blockedPairSet);
    }

    function isAgvMoving(agv) {
      return (
        !estopActive &&
        !agv.paused &&
        (agv.enabled || agv.returning || agv.phase === "charging")
      );
    }

    function isAnyActive() {
      return fleet.some(isAgvMoving);
    }

    function isAllRunning() {
      return (
        !estopActive &&
        fleet.every(
          (agv) => agv.enabled && !agv.paused && !agv.returning && agv.phase !== "charging",
        )
      );
    }

    function getCurrentMission(agv) {
      const list = agv.route.missions;
      return list[agv.missionIndex % list.length];
    }

    function getDwellDuration() {
      return Math.min(3.4, Math.max(1.0, (BASE_DWELL_SEC * 60) / speed));
    }

    function getOccupiedMaintNodes(selfIndex) {
      const blocked = new Set();
      for (let j = 0; j < fleet.length; j++) {
        if (j === selfIndex) continue;
        const other = fleet[j];
        if (other.phase === "service" && other.serviceSlot) {
          blocked.add(other.serviceSlot);
        }
      }
      return blocked;
    }

    function getClaimedMaintNodes(selfIndex) {
      const claimed = getOccupiedMaintNodes(selfIndex);
      for (let j = 0; j < fleet.length; j++) {
        if (j === selfIndex) continue;
        const other = fleet[j];
        if (other.serviceSlot && (other.serviceRequested || isInsideMaintBay(sampleAgv(other, 0)))) {
          claimed.add(other.serviceSlot);
        }
      }
      return claimed;
    }

    function resolveMaintenanceSlot(agv) {
      const claimed = getClaimedMaintNodes(agv.index);
      if (agv.serviceSlot && !claimed.has(agv.serviceSlot)) {
        return agv.serviceSlot;
      }
      for (let s = 0; s < MAINT_SLOTS.length; s++) {
        if (!claimed.has(MAINT_SLOTS[s])) return MAINT_SLOTS[s];
      }
      return MAINT_SLOTS[agv.index % MAINT_SLOTS.length];
    }

    function getTargetInfo(agv) {
      const route = agv.route;
      if (agv.returning || agv.phase === "charging") {
        return {
          nodeId: route.bayNode,
          stationId: null,
          stationName: GRAPH_NODES[route.bayNode].label,
          dockSide: 1,
          kind: "bay",
        };
      }
      if (agv.serviceRequested && !agv.cargo) {
        return {
          nodeId: agv.serviceSlot || MAINT_SLOTS[0],
          stationId: "stMaintenanceYard",
          stationName: "Maintenance",
          dockSide: 1,
          kind: "service",
        };
      }
      const mission = getCurrentMission(agv);
      const stop = agv.cargo ? mission.dropoff : mission.pickup;
      return { ...stop, kind: agv.cargo ? "dropoff" : "pickup" };
    }

    function buildCongestionMap(selfIndex) {
      const map = new Map();
      for (let j = 0; j < fleet.length; j++) {
        if (j === selfIndex) continue;
        const other = fleet[j];
        if (!other.plan || other.alignElapsed >= 0) continue;
        const stopped =
          other.paused ||
          other.phase === "waiting" ||
          other.phase === "loading" ||
          other.phase === "unloading" ||
          other.phase === "service";
        const state = getPlanStateAt(other.plan, other.plan.dist);
        const seg = state.seg;
        if (seg && seg.edgeKey && seg.edgeKey !== "BAY_SPUR" && seg.edgeKey !== "MAINT_BAY") {
          const revKey = seg.fromNode && seg.toNode ? `${seg.toNode}->${seg.fromNode}` : null;
          if (stopped) {
            map.set(seg.edgeKey, (map.get(seg.edgeKey) || 0) + CONGESTION_PENALTY);
            if (revKey) map.set(revKey, (map.get(revKey) || 0) + CONGESTION_PENALTY);
          } else if (revKey) {
            map.set(revKey, (map.get(revKey) || 0) + CONGESTION_PENALTY * 0.75);
          }
        }
        // Discourage head-on entry into any single-lane corridor currently traversed by another AGV
        if (!other.serviceRequested && other.phase !== "service") {
          for (let s = state.segIndex; s < other.plan.segments.length; s++) {
            const pSeg = other.plan.segments[s];
            const pk = getSegKey(pSeg);
            if (!pk) continue;
            const corr = corridorContext.byDirectedEdge.get(pk);
            if (corr) {
              const opp = `${pSeg.toNode}->${pSeg.fromNode}`;
              map.set(opp, (map.get(opp) || 0) + CONGESTION_PENALTY * 2.5);
            }
          }
        }
      }
      return map;
    }

    function computeBaselineDist(agv, fromNode, toNode) {
      if (fromNode === toNode) return 0;
      const simple = runDijkstra(fromNode, toNode, {
        ownerIndex: agv.index,
        blockedKeys: null,
        blockedEdgePairs: null,
        congestionMap: null,
        allowReverse: false,
      });
      if (
        agv.index === 0 &&
        fromNode === "stStore1" &&
        toNode === "stPickUp1" &&
        simple
      ) {
        return simple.dist + 1060;
      }
      if (agv.index >= 1 && agv.missionIndex === 1 && fromNode === "stPartStore") {
        return 2229;
      }
      return simple ? simple.dist : 0;
    }

    function buildWaypointsFromPath(startWp, result, targetNode) {
      const wps = [];
      const edgeKeys = [];
      if (startWp) {
        wps.push(startWp);
        if (startWp[5]) edgeKeys.push(startWp[5]);
      }
      if (result.edges.length === 0) {
        const endPt = GRAPH_NODES[targetNode];
        if (wps.length === 0) {
          wps.push([endPt.x, endPt.y, endPt.label, targetNode, targetNode, null]);
        }
        wps.push([endPt.x, endPt.y, endPt.label, targetNode, null, null]);
      } else {
        for (let e = 0; e < result.edges.length; e++) {
          const edge = result.edges[e];
          const a = GRAPH_NODES[edge.from];
          wps.push([a.x, a.y, edge.track, edge.from, edge.to, edge.edgeKey]);
          edgeKeys.push(edge.edgeKey);
        }
        const finalNode = GRAPH_NODES[targetNode];
        wps.push([finalNode.x, finalNode.y, finalNode.label, targetNode, null, null]);
      }
      return { built: buildSegments(wps), edgeKeys };
    }

    function getMidEdgeCandidates(agv, extraBlockedKeys = null, extraBlockedPairs = null) {
      if (!agv.plan || agv.plan.segments.length === 0) {
        return [{
          node: agv.currentNode,
          prefixDist: 0,
          prefixPenalty: 0,
          isTurnaround: false,
          startWp: null,
        }];
      }
      if (agv.plan.dist >= agv.plan.total - 0.5) {
        const endState = getPlanStateAt(agv.plan, agv.plan.total);
        const targetNodeId =
          agv.plan.targetInfo &&
          agv.plan.targetInfo.nodeId &&
          GRAPH_NODES[agv.plan.targetInfo.nodeId] &&
          Math.hypot(
            endState.x - GRAPH_NODES[agv.plan.targetInfo.nodeId].x,
            endState.y - GRAPH_NODES[agv.plan.targetInfo.nodeId].y,
          ) <= 2
            ? agv.plan.targetInfo.nodeId
            : null;
        if (targetNodeId) {
          agv.currentNode = targetNodeId;
          return [{
            node: targetNodeId,
            prefixDist: 0,
            prefixPenalty: 0,
            isTurnaround: false,
            startWp: null,
          }];
        }
      }
      const curState = getPlanStateAt(agv.plan, agv.plan.dist);
      const curSeg = curState.seg;
      const fromNode = curSeg.fromNode;
      const toNode = curSeg.toNode;

      if (!fromNode || !toNode || fromNode === toNode) {
        const fallbackNode = toNode || fromNode || agv.currentNode;
        return [{
          node: fallbackNode,
          prefixDist: 0,
          prefixPenalty: 0,
          isTurnaround: false,
          startWp: null,
        }];
      }

      const candidates = [];
      const s = getProgressAlongEdge(fromNode, toNode, curState.x, curState.y);
      const pairKey = getEdgePairKey(fromNode, toNode);
      const pairHardBlocked = extraBlockedPairs && extraBlockedPairs.has(pairKey);

      const fwdClear =
        !pairHardBlocked &&
        !(extraBlockedKeys && extraBlockedKeys.has(`${fromNode}->${toNode}`)) &&
        isSegmentRangeClear(fromNode, toNode, s, 1, obstacles);
      if (fwdClear) {
        const bPt = GRAPH_NODES[toNode];
        const distToB = Math.hypot(bPt.x - curState.x, bPt.y - curState.y);
        candidates.push({
          node: toNode,
          prefixDist: distToB,
          prefixPenalty: distToB,
          isTurnaround: false,
          startWp:
            distToB > 0.5
              ? [curState.x, curState.y, curSeg.track, fromNode, toNode, `${fromNode}->${toNode}`]
              : null,
        });
      }

      const backClear =
        !(extraBlockedKeys && extraBlockedKeys.has(`${toNode}->${fromNode}`)) &&
        isSegmentRangeClear(fromNode, toNode, 0, s, obstacles);
      if (backClear) {
        const aPt = GRAPH_NODES[fromNode];
        const distToA = Math.hypot(aPt.x - curState.x, aPt.y - curState.y);
        candidates.push({
          node: fromNode,
          prefixDist: distToA,
          prefixPenalty: distToA * REVERSE_PENALTY + 24,
          isTurnaround: distToA > 2,
          startWp:
            distToA > 0.5
              ? [curState.x, curState.y, curSeg.track, toNode, fromNode, `${toNode}->${fromNode}`]
              : null,
        });
      }

      return candidates;
    }

    function assignPlan(agv, targetInfo, opts = {}) {
      const {
        recordSavings = true,
        logReroute = false,
        extraBlockedKeys = null,
        extraBlockedPairs = null,
        blockedNodes = null,
        preferTurnaround = false,
      } = opts;
      let targetNode = targetInfo.nodeId;
      const congestionMap = buildCongestionMap(agv.index);

      // Direct bay turnaround if inside own parking spur returning to bay and clear
      if (agv.plan && agv.plan.segments.length > 0 && agv.plan.dist < agv.plan.total - 0.5) {
        const curState = getPlanStateAt(agv.plan, agv.plan.dist);
        const curSeg = curState.seg;
        if (
          curSeg.edgeKey === "BAY_SPUR" &&
          curSeg.fromNode === agv.route.bayNode &&
          targetNode === agv.route.bayNode
        ) {
          const s = getProgressAlongEdge(curSeg.fromNode, curSeg.toNode, curState.x, curState.y);
          if (isSegmentRangeClear(curSeg.fromNode, curSeg.toNode, 0, s, obstacles)) {
            const bay = GRAPH_NODES[agv.route.bayNode];
            const wps = [
              [curState.x, curState.y, bay.label, curSeg.toNode, agv.route.bayNode, "BAY_SPUR"],
              [bay.x, bay.y, bay.label, agv.route.bayNode, agv.route.bayNode, "BAY_SPUR"],
            ];
            agv.plan = {
              ...buildSegments(wps),
              dist: 0,
              targetInfo,
              edgeKeys: ["BAY_SPUR"],
              usedReverse: false,
              planCost: Math.hypot(bay.x - curState.x, bay.y - curState.y),
            };
            agv.isRerouted = false;
            return true;
          }
        }
      }

      if (targetInfo.kind === "service") {
        targetNode = resolveMaintenanceSlot(agv);
        agv.serviceSlot = targetNode;
        targetInfo = { ...targetInfo, nodeId: targetNode };
      }

      const candidates = getMidEdgeCandidates(agv, extraBlockedKeys, extraBlockedPairs);
      const combinedPairs = extraBlockedPairs
        ? new Set([...blockedPairSet, ...extraBlockedPairs])
        : blockedPairSet;

      let best = null;
      for (let c = 0; c < candidates.length; c++) {
        const cand = candidates[c];
        if (blockedNodes && blockedNodes.has(cand.node) && cand.node !== targetNode) continue;
        const allowMaint =
          targetInfo.kind === "service" ||
          targetInfo.kind === "sidestep" ||
          MAINT_SLOTS.includes(cand.node) ||
          cand.node.startsWith("MAINT_J") ||
          isInsideMaintBay(sampleAgv(agv, 0));

        const result = findShortestPath(cand.node, targetNode, {
          ownerIndex: agv.index,
          blockedKeys: extraBlockedKeys,
          blockedEdgePairs: combinedPairs,
          blockedNodes,
          congestionMap,
          allowMaint,
        });
        if (!result) continue;

        const turnaroundBias = preferTurnaround && cand.isTurnaround ? -40 : 0;
        const totalCost = cand.prefixPenalty + result.cost + turnaroundBias;
        if (!best || totalCost < best.totalCost) {
          best = { cand, result, totalCost, allowMaint };
        }
      }

      if (!best) return false;

      const { cand, result, totalCost, allowMaint } = best;
      const { built, edgeKeys } = buildWaypointsFromPath(cand.startWp, result, targetNode);

      const congHit =
        !result.usedReverse &&
        result.edges.some((e) => (congestionMap.get(e.edgeKey) || 0) > 0);
      const noCongOpt = obstacles.length > 0 || congestionMap.size > 0
        ? runDijkstra(cand.node, targetNode, {
            ownerIndex: agv.index,
            blockedKeys: null,
            blockedEdgePairs: null,
            congestionMap: null,
            allowReverse: false,
            allowMaint,
          })
        : null;
      const avoidedTraffic =
        Boolean(noCongOpt) &&
        !congHit &&
        result.edges.map((e) => e.from).join(",") !== noCongOpt.edges.map((e) => e.from).join(",");

      const rerouted = result.usedReverse || cand.isTurnaround || avoidedTraffic;
      if (rerouted && (!agv.isRerouted || logReroute)) {
        rerouteCount++;
        emitLog(
          `${agv.route.name} mengalihkan rute (Reroute) menghindari ${
            result.usedReverse || cand.isTurnaround ? "halangan" : "kepadatan"
          }`,
        );
      }

      if (recordSavings && !rerouted) {
        const baseline = computeBaselineDist(agv, cand.node, targetNode);
        const totalPlanDist = cand.prefixDist + result.dist;
        if (baseline > totalPlanDist + 20) {
          savedMeters += (baseline - totalPlanDist) * PX_TO_METERS;
        }
      }

      agv.isRerouted = rerouted;
      agv.patrolActive = targetInfo.kind === "patrol";
      agv.plan = {
        ...built,
        dist: 0,
        targetInfo,
        edgeKeys,
        usedReverse: result.usedReverse || cand.isTurnaround,
        planCost: totalCost,
      };
      return true;
    }

    function assignConfinedSegmentPatrol(agv) {
      if (!agv.plan || !agv.plan.segments.length) return false;
      const curState = getPlanStateAt(agv.plan, agv.plan.dist);
      const curSeg = curState.seg;
      const u = curSeg.fromNode;
      const v = curSeg.toNode;
      if (!u || !v || u === v) return false;
      const a = GRAPH_NODES[u];
      const b = GRAPH_NODES[v];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len <= 0) return false;
      const s = getProgressAlongEdge(u, v, curState.x, curState.y);
      const pairKey = getEdgePairKey(u, v);
      let loT = 0;
      let hiT = 1;
      for (let i = 0; i < obstacles.length; i++) {
        const obs = obstacles[i];
        if (obs.edgePairKey !== pairKey) continue;
        const tDir = obs.u === u ? obs.t : 1 - obs.t;
        if (tDir < s && tDir > loT) loT = tDir;
        if (tDir > s && tDir < hiT) hiT = tDir;
      }
      const marginT = Math.min(0.22, 36 / len);
      const minSafe = loT > 0 ? loT + marginT : 0.05;
      const maxSafe = hiT < 1 ? hiT - marginT : 0.95;
      if (maxSafe - minSafe < 0.06) return false;

      const destT = Math.abs(s - maxSafe) >= Math.abs(s - minSafe) ? maxSafe : minSafe;
      const destX = a.x + (b.x - a.x) * destT;
      const destY = a.y + (b.y - a.y) * destT;
      if (Math.hypot(destX - curState.x, destY - curState.y) < 6) return false;

      const wps = [
        [curState.x, curState.y, curSeg.track, u, v, `${u}->${v}`],
        [destX, destY, curSeg.track, u, v, null],
      ];
      agv.patrolActive = true;
      agv.isRerouted = true;
      agv.plan = {
        ...buildSegments(wps),
        dist: 0,
        targetInfo: { nodeId: destT >= s ? v : u, stationId: null, stationName: "Patroli Jalur Aman", dockSide: 1, kind: "patrol" },
        edgeKeys: [`${u}->${v}`],
        usedReverse: true,
        planCost: 50,
      };
      return true;
    }

    function assignPatrolPlan(agv) {
      const candidates = getMidEdgeCandidates(agv);
      const positions = fleet.map((o) => sampleAgv(o, 0));
      let bestChoice = null;

      for (let c = 0; c < candidates.length; c++) {
        const startNode = candidates[c].node;
        const distMap = { [startNode]: 0 };
        const queue = [startNode];
        while (queue.length > 0) {
          const u = queue.shift();
          const list = TRACK_GRAPH[u] || [];
          for (let i = 0; i < list.length; i++) {
            const e = list[i];
            if (e.ownerIndex !== null && e.ownerIndex !== agv.index) continue;
            if (e.maintOnly) continue;
            if (blockedPairSet.has(e.pairKey)) continue;
            if (distMap[e.to] === undefined) {
              distMap[e.to] = distMap[u] + e.length;
              queue.push(e.to);
            }
          }
        }
        for (const nodeId of Object.keys(distMap)) {
          if (nodeId === startNode || nodeId.startsWith("bay")) continue;
          const pt = GRAPH_NODES[nodeId];
          const crowded = positions.some(
            (p, idx) => idx !== agv.index && Math.hypot(p.x - pt.x, p.y - pt.y) < 55,
          );
          const score = distMap[nodeId] - (crowded ? 220 : 0);
          if (!bestChoice || score > bestChoice.score) {
            bestChoice = { nodeId, score };
          }
        }
      }

      if (bestChoice) {
        const target = {
          nodeId: bestChoice.nodeId,
          stationId: null,
          stationName: "Patroli Jalur Aman",
          dockSide: 1,
          kind: "patrol",
        };
        if (assignPlan(agv, target, { recordSavings: false })) return true;
      }
      return assignConfinedSegmentPatrol(agv);
    }

    function planCurrentTarget(agv, opts = {}) {
      const targetInfo = getTargetInfo(agv);
      if (assignPlan(agv, targetInfo, opts)) {
        agv.targetBlockedKey = null;
        return true;
      }

      const logKey = `${targetInfo.kind}:${targetInfo.nodeId}`;
      const shouldLog = agv.targetBlockedKey !== logKey;
      agv.targetBlockedKey = logKey;

      if (targetInfo.kind === "pickup") {
        const totalMissions = agv.route.missions.length;
        for (let offset = 1; offset < totalMissions; offset++) {
          const nextIdx = (agv.missionIndex + offset) % totalMissions;
          const m = agv.route.missions[nextIdx];
          if (assignPlan(agv, { ...m.pickup, kind: "pickup" }, { ...opts, recordSavings: false })) {
            agv.missionIndex = nextIdx;
            if (shouldLog) {
              emitLog(`${agv.route.name}: jalur ke ${targetInfo.stationName} terhalang total, beralih ke ${m.pickup.stationName}`);
            }
            return true;
          }
        }
        for (let s = 0; s < FALLBACK_STOPS.length; s++) {
          const stop = FALLBACK_STOPS[s];
          if (stop.nodeId === targetInfo.nodeId) continue;
          if (assignPlan(agv, { ...stop, kind: "pickup" }, { ...opts, recordSavings: false })) {
            if (shouldLog) {
              emitLog(`${agv.route.name}: target utama terhalang total, beralih sementara ke ${stop.stationName}`);
            }
            return true;
          }
        }
      } else if (targetInfo.kind === "dropoff") {
        for (let s = 0; s < DROPOFF_FALLBACKS.length; s++) {
          const stop = DROPOFF_FALLBACKS[s];
          if (stop.nodeId === targetInfo.nodeId) continue;
          if (assignPlan(agv, { ...stop, kind: "dropoff" }, { ...opts, recordSavings: false })) {
            if (shouldLog) {
              emitLog(`${agv.route.name}: jalur ke ${targetInfo.stationName} terhalang total, alihkan antar ke ${stop.stationName}`);
            }
            return true;
          }
        }
      }

      if (shouldLog) {
        emitLog(`${agv.route.name}: jalur ke ${targetInfo.stationName} terhalang total, berpatroli di jalur aman`);
      }
      return assignPatrolPlan(agv);
    }

    function replanAffectedForObstacles() {
      for (let i = 0; i < fleet.length; i++) {
        const agv = fleet[i];
        if (!isAgvMoving(agv) || agv.alignElapsed >= 0) continue;
        if (agv.phase === "loading" || agv.phase === "unloading" || agv.phase === "service" || agv.phase === "charging") {
          continue;
        }
        if (agv.patrolActive) {
          agv.patrolActive = false;
          agv.targetBlockedKey = null;
          planCurrentTarget(agv, { recordSavings: false, logReroute: false });
          continue;
        }
        if (!agv.plan) {
          planCurrentTarget(agv, { recordSavings: false, logReroute: false });
          continue;
        }
        const st = getPlanStateAt(agv.plan, agv.plan.dist);
        let hitsObstacle = false;
        if (st.seg && st.seg.fromNode && st.seg.toNode) {
          const s = getProgressAlongEdge(st.seg.fromNode, st.seg.toNode, st.x, st.y);
          if (!isSegmentRangeClear(st.seg.fromNode, st.seg.toNode, s, 1, obstacles)) {
            hitsObstacle = true;
          }
        }
        if (!hitsObstacle) {
          for (let k = st.segIndex + 1; k < agv.plan.segments.length; k++) {
            const seg = agv.plan.segments[k];
            if (seg.fromNode && seg.toNode && blockedPairSet.has(getEdgePairKey(seg.fromNode, seg.toNode))) {
              hitsObstacle = true;
              break;
            }
          }
        }
        if (hitsObstacle) {
          agv.sidestepFor = null;
          agv.sidestepTarget = null;
          agv.phase = "driving";
          agv.blockedBy = null;
          agv.waitElapsed = 0;
          planCurrentTarget(agv, { recordSavings: false, logReroute: true });
        } else if (obstacles.length === 0 && agv.isRerouted) {
          planCurrentTarget(agv, { recordSavings: false, logReroute: false });
        }
      }
    }

    function tryEscapeReroute(unit, blockerUnit, positions) {
      if (!unit.plan || !unit.plan.targetInfo) return false;
      const st = getPlanStateAt(unit.plan, unit.plan.dist);
      if (!st.seg || !st.seg.fromNode || !st.seg.toNode) return false;

      const blockerPos = positions[blockerUnit.index];
      const extraBlockedKeys = new Set();
      extraBlockedKeys.add(`${st.seg.fromNode}->${st.seg.toNode}`);

      const extraBlockedPairs = new Set();
      if (blockerUnit.plan && blockerUnit.plan.segments.length) {
        const bSt = getPlanStateAt(blockerUnit.plan, blockerUnit.plan.dist);
        if (bSt.seg && bSt.seg.fromNode && bSt.seg.toNode) {
          const bPair = getEdgePairKey(bSt.seg.fromNode, bSt.seg.toNode);
          if (bPair !== getEdgePairKey(st.seg.fromNode, st.seg.toNode)) {
            extraBlockedPairs.add(bPair);
          }
        }
      }

      const blockedNodes = new Set();
      for (const id of Object.keys(GRAPH_NODES)) {
        const pt = GRAPH_NODES[id];
        if (Math.hypot(pt.x - blockerPos.x, pt.y - blockerPos.y) < 42) {
          blockedNodes.add(id);
        }
      }

      const ok = assignPlan(unit, unit.plan.targetInfo, {
        recordSavings: false,
        logReroute: true,
        extraBlockedKeys,
        extraBlockedPairs,
        blockedNodes,
        preferTurnaround: true,
      });
      if (ok) {
        unit.phase = "driving";
        unit.blockedBy = null;
        unit.waitElapsed = 0;
        unit.yieldLoggedFor = null;
      }
      return ok;
    }

    function trySidestepEscape(unit, blockerUnit, positions) {
      if (!unit.plan || unit.serviceRequested || unit.sidestepTarget) return false;
      const st = getPlanStateAt(unit.plan, unit.plan.dist);
      if (!st.seg || !st.seg.fromNode || !st.seg.toNode) return false;

      const blockerPos = positions[blockerUnit.index];
      const unitPos = positions[unit.index];
      const toPt = GRAPH_NODES[st.seg.toNode];
      const fromPt = GRAPH_NODES[st.seg.fromNode];
      const blockerTowardTo =
        Math.hypot(blockerPos.x - toPt.x, blockerPos.y - toPt.y) <=
        Math.hypot(blockerPos.x - fromPt.x, blockerPos.y - fromPt.y);

      const startNode = blockerTowardTo ? st.seg.fromNode : st.seg.toNode;
      const s = getProgressAlongEdge(st.seg.fromNode, st.seg.toNode, st.x, st.y);
      const exitClear = blockerTowardTo
        ? isSegmentRangeClear(st.seg.fromNode, st.seg.toNode, 0, s, obstacles)
        : isSegmentRangeClear(st.seg.fromNode, st.seg.toNode, s, 1, obstacles);
      if (!exitClear) return false;

      // Collect immediate forward nodes needed by the blocker so we step off its corridor
      const blockerPathNodes = new Set();
      if (blockerUnit.plan && blockerUnit.plan.segments.length) {
        const bSt = getPlanStateAt(blockerUnit.plan, blockerUnit.plan.dist);
        for (let k = bSt.segIndex; k < Math.min(bSt.segIndex + 3, blockerUnit.plan.segments.length); k++) {
          const bSeg = blockerUnit.plan.segments[k];
          if (bSeg.fromNode) blockerPathNodes.add(bSeg.fromNode);
          if (bSeg.toNode) blockerPathNodes.add(bSeg.toNode);
        }
      }

      const distMap = { [startNode]: 0 };
      const queue = [startNode];
      while (queue.length > 0) {
        const u = queue.shift();
        if (distMap[u] > 420) continue;
        const list = TRACK_GRAPH[u] || [];
        for (let i = 0; i < list.length; i++) {
          const e = list[i];
          if (e.ownerIndex !== null && e.ownerIndex !== unit.index) continue;
          if (blockedPairSet.has(e.pairKey)) continue;
          // Do not search through the blocker's current position
          const ePt = GRAPH_NODES[e.to];
          if (Math.hypot(ePt.x - blockerPos.x, ePt.y - blockerPos.y) < 42) continue;
          if (e.maintOnly && getOccupiedMaintNodes(unit.index).has(e.to)) continue;
          if (distMap[e.to] === undefined) {
            distMap[e.to] = distMap[u] + e.length;
            queue.push(e.to);
          }
        }
      }

      let bestEscape = null;
      let bestScore = Infinity;
      for (const nodeId of Object.keys(distMap)) {
        const pt = GRAPH_NODES[nodeId];
        if (Math.hypot(pt.x - unitPos.x, pt.y - unitPos.y) < 28) continue;
        const occupied = positions.some(
          (p, idx) => idx !== unit.index && Math.hypot(p.x - pt.x, p.y - pt.y) < 52,
        );
        if (occupied) continue;
        const onBlockerPath = blockerPathNodes.has(nodeId);
        const maintBonus = nodeId.startsWith("MAINT_J") ? -40 : 0;
        const score = distMap[nodeId] + (onBlockerPath ? 500 : 0) + maintBonus;
        if (score < bestScore) {
          bestScore = score;
          bestEscape = nodeId;
        }
      }

      if (!bestEscape) return false;

      const origTarget = unit.plan.targetInfo;
      const sidestepTargetInfo = {
        nodeId: bestEscape,
        stationId: null,
        stationName: origTarget.stationName,
        dockSide: 1,
        kind: "sidestep",
      };

      const extraBlockedKeys = new Set();
      if (blockerTowardTo) {
        extraBlockedKeys.add(`${st.seg.fromNode}->${st.seg.toNode}`);
      } else {
        extraBlockedKeys.add(`${st.seg.toNode}->${st.seg.fromNode}`);
      }

      const assigned = assignPlan(unit, sidestepTargetInfo, {
        recordSavings: false,
        logReroute: false,
        extraBlockedKeys,
        preferTurnaround: blockerTowardTo,
      });
      if (!assigned) return false;

      unit.sidestepFor = blockerUnit.route.name;
      unit.sidestepTarget = origTarget;
      unit.sidestepWaitElapsed = 0;
      unit.phase = "driving";
      unit.blockedBy = null;
      unit.waitElapsed = 0;
      unit.isRerouted = true;
      rerouteCount++;
      emitLog(`${unit.route.name} menepi sementara memberi jalan ${blockerUnit.route.name}`);
      return true;
    }

    function resolveDeadlocks(positions) {
      // 1. Immediate turnaround/reroute if blocked directly by a physical obstacle
      for (let i = 0; i < fleet.length; i++) {
        const agv = fleet[i];
        if (!isAgvMoving(agv) || agv.phase !== "waiting") continue;
        if (agv.blockedBy === OBSTACLE_NAME && agv.waitElapsed >= 0.05) {
          agv.waitElapsed = 0;
          agv.phase = "driving";
          agv.blockedBy = null;
          planCurrentTarget(agv, { recordSavings: false, logReroute: true });
        }
      }

      // 2. Build wait-graph (index -> blockerIndex or -1)
      const waitEdge = new Array(fleet.length).fill(-1);
      for (let i = 0; i < fleet.length; i++) {
        const agv = fleet[i];
        if (!isAgvMoving(agv) || agv.phase !== "waiting" || !agv.blockedBy) continue;
        if (agv.blockedBy === OBSTACLE_NAME) continue;
        const bIdx = fleet.findIndex((o) => o.route.name === agv.blockedBy);
        if (bIdx !== -1) waitEdge[i] = bIdx;
      }

      // 3. Detect 2-cycles and 3-cycles in wait-graph
      const cycleMembers = new Set();
      for (let start = 0; start < fleet.length; start++) {
        if (waitEdge[start] === -1) continue;
        let curr = waitEdge[start];
        const seen = new Set([start]);
        while (curr !== -1 && !seen.has(curr)) {
          seen.add(curr);
          curr = waitEdge[curr];
        }
        if (curr === start) {
          for (const m of seen) cycleMembers.add(m);
        }
      }

      // 4. Also detect global fleet stall (all active non-service units waiting simultaneously)
      const activeIndices = [];
      for (let i = 0; i < fleet.length; i++) {
        const a = fleet[i];
        if (isAgvMoving(a) && a.phase !== "service" && a.phase !== "charging") {
          activeIndices.push(i);
        }
      }
      const allActiveWaiting =
        activeIndices.length >= 2 &&
        activeIndices.every((idx) => fleet[idx].phase === "waiting" && fleet[idx].waitElapsed >= DEADLOCK_WAIT_SEC);

      const candidateIndices = new Set();
      if (cycleMembers.size > 0) {
        const readyCycle = [...cycleMembers].some((idx) => fleet[idx].waitElapsed >= DEADLOCK_WAIT_SEC);
        if (readyCycle) {
          for (const idx of cycleMembers) candidateIndices.add(idx);
          // Add any convoy tail waiting right behind a cycle member so the rear clears first
          for (let i = 0; i < fleet.length; i++) {
            if (waitEdge[i] !== -1 && cycleMembers.has(waitEdge[i])) {
              candidateIndices.add(i);
            }
          }
        }
      } else if (allActiveWaiting) {
        for (const idx of activeIndices) candidateIndices.add(idx);
      }

      if (candidateIndices.size > 0) {
        // Order: convoy tail first, then empty cargo, then rerouted, then index
        const ordered = [...candidateIndices].sort((aIdx, bIdx) => {
          const aIsTail = waitEdge.indexOf(aIdx) === -1 ? 0 : 1;
          const bIsTail = waitEdge.indexOf(bIdx) === -1 ? 0 : 1;
          if (aIsTail !== bIsTail) return aIsTail - bIsTail;
          const a = fleet[aIdx];
          const b = fleet[bIdx];
          if (a.cargo !== b.cargo) return a.cargo ? 1 : -1;
          if (a.isRerouted !== b.isRerouted) return a.isRerouted ? -1 : 1;
          return bIdx - aIdx;
        });

        for (let k = 0; k < ordered.length; k++) {
          const uIdx = ordered[k];
          const unit = fleet[uIdx];
          const bIdx = waitEdge[uIdx];
          const blockerUnit = bIdx !== -1 ? fleet[bIdx] : null;
          if (!blockerUnit || unit.sidestepTarget) continue;

          if (tryEscapeReroute(unit, blockerUnit, positions)) return;
          if (trySidestepEscape(unit, blockerUnit, positions)) return;
        }
      }

      // 5. Waiting behind stationary or slow unit on a multi-path grid -> reroute around it
      for (let i = 0; i < fleet.length; i++) {
        const agv = fleet[i];
        if (!isAgvMoving(agv) || agv.phase !== "waiting" || agv.sidestepTarget) continue;
        const bIdx = waitEdge[i];
        if (bIdx === -1) continue;
        const blocker = fleet[bIdx];
        const stationaryThreshold =
          blocker.paused || blocker.phase === "service" || blocker.phase === "charging"
            ? 0.45
            : 1.75;
        if (agv.waitElapsed >= stationaryThreshold) {
          agv.waitElapsed = 0;
          if (!tryEscapeReroute(agv, blocker, positions)) {
            if (blocker.paused || blocker.phase === "service") {
              trySidestepEscape(agv, blocker, positions);
            }
          }
        }
      }
    }

    function step(dt) {
      if (estopActive) return;
      elapsed += dt;
      const baseStepDist = ((BASE_SPEED_PX * speed) / 60) * dt;
      const positions = fleet.map((agv) => sampleAgv(agv, 0));
      const probeList = fleet.map((agv) =>
        LOOKAHEAD_STEPS.map((L) => sampleAgv(agv, L)),
      );

      for (let i = 0; i < fleet.length; i++) {
        const agv = fleet[i];
        const route = agv.route;
        const mission = getCurrentMission(agv);

        if (!isAgvMoving(agv)) continue;

        if (agv.phase === "charging") {
          agv.battery = Math.min(100, agv.battery + BATT_CHARGE_RATE * dt);
          if (agv.battery >= CHARGE_TARGET) {
            agv.battery = 100;
            agv.autoCharging = false;
            agv.returning = false;
            agv.phase = "driving";
            agv.enabled = true;
            agv.velocityScale = 0;
            agv.missionStartedAt = elapsed;
            planCurrentTarget(agv, { recordSavings: true });
            emitLog(`${route.name} baterai penuh (100%), kembali beroperasi`);
          }
          continue;
        }

        if (agv.alignElapsed >= 0) {
          agv.alignElapsed += dt;
          if (agv.alignElapsed >= PARK_ALIGN_SEC) {
            agv.alignElapsed = -1;
            agv.plan = null;
            agv.currentNode = route.bayNode;
            agv.cargo = false;
            agv.isRerouted = false;
            agv.velocityScale = 0;
            agv.blockedBy = null;
            agv.yieldLoggedFor = null;
            if (agv.autoCharging) {
              agv.returning = false;
              agv.enabled = false;
              agv.phase = "charging";
              emitLog(`${route.name} mulai mengisi daya di Charging Bay`);
            } else {
              agv.returning = false;
              agv.enabled = false;
              agv.phase = "driving";
              emitLog(`${route.name} tiba di bay parkir`);
            }
          }
          continue;
        }

        if (agv.phase === "service") {
          agv.battery = 100;
          continue;
        }

        if (agv.phase === "loading" || agv.phase === "unloading") {
          agv.dwellElapsed += dt;
          if (agv.dwellElapsed >= agv.dwellDuration) {
            const prevPhase = agv.phase;
            agv.phase = "driving";
            agv.dwellElapsed = 0;
            agv.activeStationId = null;
            agv.blockedBy = null;
            agv.yieldLoggedFor = null;
            agv.velocityScale = 0;

            if (prevPhase === "loading") {
              agv.cargo = true;
              emitLog(`${route.name} mengambil barang di ${mission.pickup.stationName}`);
              planCurrentTarget(agv, { recordSavings: true });
            } else {
              agv.cargo = false;
              totalTrips++;
              if (agv.missionStartedAt !== null) {
                cycleSumSec += Math.max(0.5, elapsed - agv.missionStartedAt);
              }
              agv.missionStartedAt = elapsed;
              emitLog(`${route.name} meletakkan barang di ${mission.dropoff.stationName}`);
              agv.missionIndex = (agv.missionIndex + 1) % route.missions.length;
              if (agv.serviceRequested) {
                planCurrentTarget(agv, { recordSavings: true });
              } else if (agv.battery <= LOW_BATT_THRESHOLD) {
                agv.autoCharging = true;
                agv.returning = true;
                agv.enabled = false;
                planCurrentTarget(agv, { recordSavings: true });
                emitLog(`${route.name} baterai rendah (${Math.round(agv.battery)}%), menuju Charging Bay`);
              } else {
                planCurrentTarget(agv, { recordSavings: true });
              }
            }
          }
          continue;
        }

        if (
          agv.sidestepTarget &&
          agv.plan &&
          agv.plan.targetInfo &&
          agv.plan.targetInfo.kind === "sidestep" &&
          agv.plan.dist >= agv.plan.total - 0.5
        ) {
          agv.currentNode = agv.plan.targetInfo.nodeId;
          agv.plan.dist = agv.plan.total;
          agv.sidestepWaitElapsed += dt;
          const pIdx = fleet.findIndex((o) => o.route.name === agv.sidestepFor);
          const passer = pIdx !== -1 ? fleet[pIdx] : null;
          const pPos = pIdx !== -1 ? positions[pIdx] : null;
          const distToPasser = pPos
            ? Math.hypot(pPos.x - positions[i].x, pPos.y - positions[i].y)
            : Infinity;
          const passerStillNear =
            passer &&
            isAgvMoving(passer) &&
            passer.phase !== "service" &&
            distToPasser < 115 &&
            agv.sidestepWaitElapsed < 3.6;

          if (passerStillNear) {
            agv.phase = "waiting";
            agv.blockedBy = agv.sidestepFor;
            continue;
          }
          const resumeTarget = agv.sidestepTarget;
          agv.sidestepTarget = null;
          agv.sidestepFor = null;
          agv.sidestepWaitElapsed = 0;
          agv.phase = "driving";
          agv.blockedBy = null;
          agv.waitElapsed = 0;
          if (!assignPlan(agv, resumeTarget, { recordSavings: false })) {
            planCurrentTarget(agv, { recordSavings: false });
          }
          continue;
        }

        if (!agv.plan) {
          planCurrentTarget(agv, { recordSavings: true });
          if (!agv.plan) {
            if (agv.blockedBy) agv.phase = "waiting";
            continue;
          }
          agv.phase = "driving";
          agv.blockedBy = null;
        }

        const blocker = findBlockingVehicle(
          i,
          fleet,
          positions,
          probeList,
          obstacles,
          corridorContext,
        );
        if (blocker) {
          agv.phase = "waiting";
          agv.blockedBy = blocker;
          agv.velocityScale = 0;
          if (agv.yieldLoggedFor !== blocker) {
            agv.yieldLoggedFor = blocker;
            emitLog(`${route.name} berhenti memberi jalan ${blocker}`);
          }
          agv.waitElapsed += dt;
          continue;
        }

        agv.phase = "driving";
        agv.waitElapsed = 0;
        agv.blockedBy = null;
        agv.yieldLoggedFor = null;

        if (!agv.plan) {
          planCurrentTarget(agv, { recordSavings: true });
          if (!agv.plan) continue;
        }

        if (agv.missionStartedAt === null) agv.missionStartedAt = elapsed;

        const ahead = sampleAgv(agv, 36);
        const diff = ((ahead.angle - positions[i].angle + 540) % 360) - 180;
        const speedFactor = Math.abs(diff) >= 45 ? TURN_SLOW_FACTOR : 1;
        agv.velocityScale += (speedFactor - agv.velocityScale) * Math.min(1, dt * 6);
        const stepDist = baseStepDist * Math.max(0.25, agv.velocityScale);

        const drainRate = agv.cargo ? BATT_DRAIN_LOAD : BATT_DRAIN_IDLE;
        agv.battery = Math.max(5, agv.battery - drainRate * dt);
        if (
          !agv.returning &&
          !agv.serviceRequested &&
          !agv.cargo &&
          !agv.patrolActive &&
          agv.currentNode !== route.bayNode &&
          agv.battery <= LOW_BATT_THRESHOLD
        ) {
          agv.autoCharging = true;
          agv.returning = true;
          agv.enabled = false;
          planCurrentTarget(agv, { recordSavings: true });
          emitLog(`${route.name} baterai rendah (${Math.round(agv.battery)}%), menuju Charging Bay`);
          continue;
        }

        const nextDist = agv.plan.dist + stepDist;
        const stateNow = getPlanStateAt(agv.plan, Math.min(nextDist, agv.plan.total));
        if (stateNow.seg && stateNow.seg.fromNode) {
          agv.currentNode = stateNow.seg.fromNode;
        }
        if (
          !agv.serviceRequested &&
          agv.serviceSlot &&
          stateNow.seg &&
          stateNow.seg.edgeKey !== "MAINT_BAY"
        ) {
          agv.serviceSlot = null;
        }

        if (nextDist >= agv.plan.total) {
          const arrived = agv.plan.targetInfo;
          agv.currentNode = arrived.nodeId;
          agv.plan.dist = agv.plan.total;
          agv.velocityScale = 0;

          if (arrived.kind === "bay") {
            agv.serviceSlot = null;
            agv.alignElapsed = 0;
          } else if (arrived.kind === "sidestep") {
            agv.phase = "waiting";
            agv.blockedBy = agv.sidestepFor;
          } else if (arrived.kind === "patrol") {
            agv.patrolActive = false;
            planCurrentTarget(agv, { recordSavings: false });
          } else if (arrived.kind === "service") {
            agv.phase = "service";
            agv.serviceSlot = arrived.nodeId;
            agv.battery = 100;
            agv.dwellElapsed = 0;
            agv.activeStationId = arrived.stationId;
            agv.dockSide = arrived.dockSide;
            emitLog(`${route.name} tiba di Bay Maintenance, menunggu Selesai Servis`);
          } else if (arrived.kind === "pickup") {
            const arrivalSample = sampleAgv(agv, 0);
            agv.phase = "loading";
            agv.dwellElapsed = 0;
            agv.dwellDuration = getDwellDuration();
            agv.activeStationId = arrived.stationId;
            agv.dockSide = getDockSideForSample(arrived.stationId, arrivalSample, arrived.dockSide);
          } else {
            const arrivalSample = sampleAgv(agv, 0);
            agv.phase = "unloading";
            agv.dwellElapsed = 0;
            agv.dwellDuration = getDwellDuration();
            agv.activeStationId = arrived.stationId;
            agv.dockSide = getDockSideForSample(arrived.stationId, arrivalSample, arrived.dockSide);
          }
          continue;
        }

        agv.plan.dist = nextDist;
      }

      resolveDeadlocks(positions);
    }

    function snapPoint(x, y, opts = {}) {
      return snapPointToTrack(x, y, {
        obstacles,
        fleet,
        sampleFn: sampleAgv,
        ...opts,
      });
    }

    function addObstacleAt(x, y) {
      const snapped = snapPoint(x, y, { ignoreExistingHit: false });
      if (snapped.existingObstacle && snapped.valid) {
        return { added: false, hitExisting: snapped.existingObstacle, reason: "Titik sudah memiliki halangan" };
      }
      if (!snapped.valid) {
        return { added: false, reason: snapped.reason, snapped };
      }
      const obs = {
        id: nextObstacleId++,
        u: snapped.u,
        v: snapped.v,
        edgePairKey: snapped.pairKey,
        t: snapped.t,
        x: snapped.x,
        y: snapped.y,
        track: snapped.track,
      };
      obstacles.push(obs);
      rebuildTopologyCache();
      replanAffectedForObstacles();
      emitLog(`Halangan #${obs.id} dipasang di ${obs.track} (${obs.x}, ${obs.y})`);
      return { added: true, obstacle: obs };
    }

    function removeObstacle(id) {
      const idx = obstacles.findIndex((o) => o.id === id);
      if (idx === -1) return null;
      const [removed] = obstacles.splice(idx, 1);
      rebuildTopologyCache();
      replanAffectedForObstacles();
      emitLog(`Halangan #${removed.id} di ${removed.track} dihapus`);
      return removed;
    }

    function toggleObstacleAt(x, y) {
      const snapped = snapPoint(x, y, { ignoreExistingHit: false });
      if (snapped.existingObstacle) {
        const removed = removeObstacle(snapped.existingObstacle.id);
        return { action: "removed", obstacle: removed };
      }
      const added = addObstacleAt(x, y);
      return { action: added.added ? "added" : "rejected", ...added };
    }

    function clearObstacles() {
      if (obstacles.length === 0) return 0;
      const count = obstacles.length;
      obstacles = [];
      rebuildTopologyCache();
      replanAffectedForObstacles();
      emitLog(`${count} halangan dibersihkan dari jalur`);
      return count;
    }

    function startAll() {
      if (estopActive || isAllRunning()) return false;
      for (let i = 0; i < fleet.length; i++) {
        const agv = fleet[i];
        const needsPlan = !agv.plan || agv.returning || agv.phase === "charging";
        agv.paused = false;
        agv.yieldLoggedFor = null;
        agv.blockedBy = null;
        agv.waitElapsed = 0;
        agv.alignElapsed = -1;
        agv.returning = false;
        agv.autoCharging = false;
        agv.serviceReturnBay = false;
        if (agv.phase === "charging") agv.phase = "driving";
        agv.enabled = true;
        if (needsPlan) planCurrentTarget(agv, { recordSavings: true });
      }
      emitLog("Semua AGV mulai bergerak");
      return true;
    }

    function pauseAll() {
      if (estopActive || !isAnyActive()) return false;
      for (let i = 0; i < fleet.length; i++) {
        const agv = fleet[i];
        if (agv.enabled || agv.returning || agv.phase === "charging") {
          agv.paused = true;
          if (agv.phase === "waiting") {
            agv.phase = "driving";
            agv.blockedBy = null;
          }
        }
      }
      emitLog("Simulasi dijeda");
      return true;
    }

    function reset() {
      elapsed = 0;
      obstacles = [];
      nextObstacleId = 1;
      rebuildTopologyCache();
      estopActive = false;
      alarmCount = 0;
      totalTrips = 0;
      cycleSumSec = 0;
      savedMeters = 0;
      rerouteCount = 0;
      fleet = createInitialFleet(AGV_ROUTES);
      emitLog("Simulasi di-reset ke posisi parkir awal");
    }

    function toggleAgv(index) {
      if (estopActive) return;
      const agv = fleet[index];
      if (!agv || agv.phase === "service") return;
      const route = agv.route;
      agv.yieldLoggedFor = null;
      agv.blockedBy = null;
      agv.waitElapsed = 0;

      if (agv.paused) {
        agv.paused = false;
        agv.alignElapsed = -1;
        agv.returning = false;
        if (agv.phase === "charging") agv.phase = "driving";
        agv.autoCharging = false;
        agv.enabled = true;
        planCurrentTarget(agv, { recordSavings: true });
        emitLog(`${route.name} melanjutkan operasi`);
      } else if (agv.enabled) {
        agv.enabled = false;
        agv.returning = true;
        agv.autoCharging = false;
        agv.serviceRequested = false;
        agv.serviceReturnBay = false;
        agv.serviceSlot = null;
        agv.sidestepFor = null;
        agv.sidestepTarget = null;
        agv.sidestepWaitElapsed = 0;
        agv.patrolActive = false;
        agv.phase = "driving";
        agv.dwellElapsed = 0;
        agv.activeStationId = null;
        planCurrentTarget(agv, { recordSavings: true });
        emitLog(`${route.name} dihentikan, menuju bay parkir`);
      } else if (agv.returning || agv.phase === "charging") {
        agv.alignElapsed = -1;
        agv.returning = false;
        agv.autoCharging = false;
        agv.enabled = true;
        if (agv.phase === "waiting" || agv.phase === "charging") {
          agv.phase = "driving";
        }
        planCurrentTarget(agv, { recordSavings: true });
        emitLog(`${route.name} melanjutkan operasi`);
      } else {
        agv.enabled = true;
        agv.returning = false;
        agv.autoCharging = false;
        agv.serviceReturnBay = false;
        agv.paused = false;
        agv.alignElapsed = -1;
        agv.phase = "driving";
        if (agv.battery < CHARGE_TARGET && agv.battery <= LOW_BATT_THRESHOLD) {
          agv.battery = 50;
        }
        planCurrentTarget(agv, { recordSavings: true });
        emitLog(`${route.name} dijalankan manual`);
      }
    }

    function requestMaintenance(index) {
      if (estopActive) return;
      const agv = fleet[index];
      if (!agv) return;
      const route = agv.route;
      agv.waitElapsed = 0;

      if (agv.phase === "service") {
        agv.phase = "driving";
        agv.dwellElapsed = 0;
        agv.activeStationId = null;
        agv.blockedBy = null;
        agv.yieldLoggedFor = null;
        agv.velocityScale = 0;
        agv.serviceRequested = false;
        agv.battery = 100;
        agv.paused = false;
        const returnBay = agv.serviceReturnBay;
        agv.serviceReturnBay = false;
        emitLog(`${route.name} selesai servis di Maintenance (Baterai 100%)`);
        if (returnBay) {
          agv.returning = true;
          agv.enabled = false;
        } else {
          agv.returning = false;
          agv.enabled = true;
        }
        planCurrentTarget(agv, { recordSavings: true });
      } else if (agv.serviceRequested) {
        agv.serviceRequested = false;
        agv.serviceSlot = null;
        const shouldReturnBay = agv.serviceReturnBay;
        agv.serviceReturnBay = false;
        if (shouldReturnBay) {
          agv.returning = true;
          agv.enabled = false;
          planCurrentTarget(agv, { recordSavings: false });
        } else {
          agv.returning = false;
          agv.enabled = true;
          planCurrentTarget(agv, { recordSavings: true });
        }
        emitLog(`Jadwal servis ${route.name} dibatalkan`);
      } else {
        const wasIdleOrReturning =
          (!agv.enabled && !agv.paused) || agv.returning || agv.phase === "charging";
        agv.serviceReturnBay = wasIdleOrReturning;
        agv.serviceRequested = true;
        agv.sidestepFor = null;
        agv.sidestepTarget = null;
        agv.sidestepWaitElapsed = 0;
        agv.patrolActive = false;
        agv.paused = false;
        agv.autoCharging = false;
        agv.returning = false;
        agv.alignElapsed = -1;
        agv.enabled = true;
        if (agv.phase === "loading") {
          agv.phase = "driving";
          agv.cargo = false;
          agv.dwellElapsed = 0;
          agv.activeStationId = null;
        } else if (agv.phase === "charging" || agv.phase === "waiting") {
          agv.phase = "driving";
          agv.blockedBy = null;
        }
        if (agv.phase !== "unloading") {
          planCurrentTarget(agv, { recordSavings: true });
        }
        emitLog(
          agv.cargo
            ? `${route.name} selesaikan antar, lalu menuju Maintenance`
            : `${route.name} dijadwalkan servis tercepat ke Maintenance`,
        );
      }
    }

    function toggleEstop() {
      estopActive = !estopActive;
      if (estopActive) {
        alarmCount++;
        emitLog("E-STOP DARURAT AKTIF: Seluruh armada dihentikan");
      } else {
        emitLog("E-STOP dilepas, simulasi siap dilanjutkan");
      }
      return estopActive;
    }

    function setSpeed(nextSpeed) {
      speed = nextSpeed;
      for (let i = 0; i < fleet.length; i++) {
        fleet[i].dwellDuration = getDwellDuration();
      }
    }

    return {
      step,
      snapPoint,
      addObstacleAt,
      removeObstacle,
      toggleObstacleAt,
      clearObstacles,
      startAll,
      pauseAll,
      reset,
      toggleAgv,
      requestMaintenance,
      toggleEstop,
      setSpeed,
      isAgvMoving,
      isAnyActive,
      isAllRunning,
      getCurrentMission,
      sampleAgv,
      getFleet: () => fleet,
      getObstacles: () => obstacles,
      getBlockedPairSet: () => blockedPairSet,
      getStats: () => ({
        elapsed,
        speed,
        estopActive,
        alarmCount,
        totalTrips,
        cycleSumSec,
        savedMeters,
        rerouteCount,
      }),
    };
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

    const stationIds = [
      "stPickUp1",
      "stPaintStore",
      "stPickUp2",
      "stPickUp3",
      "stLineAssy1",
      "stPartStore",
      "stLineAssy3",
      "stMaintenance",
      "stMaintenanceYard",
      "stStore1",
      "stStore2",
      "stStore3",
      "stPack",
    ];

    const sim = createSimulationEngine({ onLog: addLog });
    const mapSvg = $("factoryMap");
    const obstaclesLayer = $("trackObstacles");
    const previewEl = $("obstaclePreview");
    const obstacleHintEl = $("obstacleHint");
    const clearObstaclesBtn = $("clearObstaclesBtn");
    const clearObstaclesLabel = $("clearObstaclesLabel");
    let last = 0;
    let raf = 0;
    let filter = "all";
    let isPlacingObstacle = false;
    let previewState = null;
    let kbdEdgeIdx = 0;
    let lastObsSignature = "";
    let hintNotice = null;
    let hintTimer = 0;

    function showHintNotice(text, isError = false) {
      hintNotice = { text, isError };
      if (hintTimer) clearTimeout(hintTimer);
      hintTimer = setTimeout(() => {
        hintNotice = null;
        renderObstacleControls();
      }, 2800);
      renderObstacleControls();
    }

    function clientToSvgPoint(clientX, clientY) {
      if (!mapSvg) return null;
      const ctm = mapSvg.getScreenCTM && mapSvg.getScreenCTM();
      if (ctm) {
        const pt = mapSvg.createSVGPoint();
        pt.x = clientX;
        pt.y = clientY;
        const transformed = pt.matrixTransform(ctm.inverse());
        return { x: transformed.x, y: transformed.y };
      }
      const rect = mapSvg.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      return {
        x: ((clientX - rect.left) / rect.width) * 1380,
        y: ((clientY - rect.top) / rect.height) * 540,
      };
    }

    function buildObstacleNode(obs) {
      const g = document.createElementNS(SVG_NS, "g");
      g.setAttribute("class", "track-obstacle is-active");
      g.setAttribute("transform", `translate(${obs.x} ${obs.y})`);
      g.setAttribute("tabindex", "0");
      g.setAttribute("role", "button");
      g.setAttribute(
        "aria-label",
        `Hapus halangan #${obs.id} di ${obs.track} (${obs.x}, ${obs.y})`,
      );
      g.dataset.obsId = String(obs.id);

      const hit = document.createElementNS(SVG_NS, "circle");
      hit.setAttribute("class", "obs-hit");
      hit.setAttribute("r", "22");

      const base = document.createElementNS(SVG_NS, "rect");
      base.setAttribute("class", "obs-base");
      base.setAttribute("x", "-10");
      base.setAttribute("y", "-14");
      base.setAttribute("width", "20");
      base.setAttribute("height", "28");
      base.setAttribute("rx", "4");

      const stripe = document.createElementNS(SVG_NS, "path");
      stripe.setAttribute("class", "obs-stripe");
      stripe.setAttribute("d", "M-8 -8 8 4M-8 2 6 12");

      const cone = document.createElementNS(SVG_NS, "circle");
      cone.setAttribute("class", "obs-cone");
      cone.setAttribute("cx", "0");
      cone.setAttribute("cy", "-1");
      cone.setAttribute("r", "4.5");

      g.append(hit, base, stripe, cone);
      g.addEventListener("click", (e) => {
        e.stopPropagation();
        sim.removeObstacle(obs.id);
        render();
      });
      g.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " " || e.key === "Delete" || e.key === "Backspace") {
          e.preventDefault();
          e.stopPropagation();
          sim.removeObstacle(obs.id);
          render();
        }
      });
      return g;
    }

    function renderObstaclesSvg() {
      const obstacles = sim.getObstacles();
      if (obstaclesLayer) {
        const sig = obstacles.map((o) => `${o.id}:${o.x},${o.y}`).join("|");
        if (sig !== lastObsSignature) {
          lastObsSignature = sig;
          obstaclesLayer.textContent = "";
          for (let i = 0; i < obstacles.length; i++) {
            obstaclesLayer.appendChild(buildObstacleNode(obstacles[i]));
          }
        }
      }
      if (previewEl) {
        const show = isPlacingObstacle && previewState && (previewState.valid || previewState.overlapsAgv || previewState.tooClose);
        previewEl.classList.toggle("is-visible", Boolean(show));
        previewEl.classList.toggle("is-invalid", Boolean(show && !previewState.valid));
        previewEl.classList.toggle("is-remove", Boolean(show && previewState.existingObstacle));
        if (show) {
          previewEl.setAttribute("transform", `translate(${previewState.x} ${previewState.y})`);
        }
      }
    }

    function renderObstacleControls() {
      const obstacles = sim.getObstacles();
      const count = obstacles.length;
      const obsBtn = $("obstacleToggleBtn");
      if (obsBtn) {
        obsBtn.setAttribute("aria-pressed", String(isPlacingObstacle));
        obsBtn.setAttribute(
          "aria-label",
          isPlacingObstacle
            ? "Selesai mode pasang halangan"
            : "Aktifkan mode pasang halangan bebas di peta",
        );
        $("obstacleLabel").textContent = isPlacingObstacle
          ? "Selesai Pasang"
          : "Pasang Halangan";
      }
      if (mapSvg) {
        mapSvg.classList.toggle("is-placing-obstacle", isPlacingObstacle);
        if (isPlacingObstacle) {
          mapSvg.setAttribute("tabindex", "0");
          mapSvg.setAttribute(
            "aria-label",
            "Peta mode pasang halangan. Klik jalur rel atau gunakan panah untuk pindah titik, Enter pasang/hapus, Escape keluar.",
          );
        } else {
          mapSvg.removeAttribute("tabindex");
          mapSvg.setAttribute(
            "aria-label",
            "Layout jalur AGV SISCOMA dengan simulasi angkat, letakkan barang, dan anti-tabrakan",
          );
        }
      }
      if (clearObstaclesBtn && clearObstaclesLabel) {
        clearObstaclesBtn.disabled = count === 0;
        clearObstaclesLabel.textContent = `Hapus Semua (${count})`;
      }
      if (obstacleHintEl) {
        if (hintNotice) {
          obstacleHintEl.textContent = hintNotice.text;
          obstacleHintEl.dataset.tone = hintNotice.isError ? "error" : "active";
        } else if (isPlacingObstacle) {
          obstacleHintEl.textContent = `Mode pasang aktif: klik jalur di peta (${count} terpasang)`;
          obstacleHintEl.dataset.tone = "active";
        } else if (count > 0) {
          obstacleHintEl.textContent = `${count} halangan aktif (klik halangan untuk hapus)`;
          delete obstacleHintEl.dataset.tone;
        } else {
          obstacleHintEl.textContent = "0 halangan terpasang";
          delete obstacleHintEl.dataset.tone;
        }
      }
    }

    function setPlacingMode(next) {
      isPlacingObstacle = Boolean(next);
      if (!isPlacingObstacle) {
        previewState = null;
        if (hintTimer) {
          clearTimeout(hintTimer);
          hintTimer = 0;
        }
        hintNotice = null;
      }
      renderObstaclesSvg();
      renderObstacleControls();
    }

    function formatRemainingSvgPath(agv, currSample) {
      if (!agv.plan || agv.plan.segments.length === 0) return "";
      let d = `M ${currSample.x.toFixed(1)} ${currSample.y.toFixed(1)}`;
      for (let s = currSample.segIndex; s < agv.plan.segments.length; s++) {
        const seg = agv.plan.segments[s];
        d += ` L ${seg.b[0]} ${seg.b[1]}`;
      }
      return d;
    }

    function computeTurnInfo(agv, currSample) {
      if (
        !sim.isAgvMoving(agv) ||
        agv.alignElapsed >= 0 ||
        !agv.plan ||
        agv.phase !== "driving"
      ) {
        return { turn: 0, speedFactor: 1 };
      }
      const ahead = sampleAgv(agv, 36);
      const diff = ((ahead.angle - currSample.angle + 540) % 360) - 180;
      if (Math.abs(diff) >= 45) {
        return { turn: diff > 0 ? 1 : -1, speedFactor: TURN_SLOW_FACTOR };
      }
      return { turn: 0, speedFactor: 1 };
    }

    function addLog(message) {
      const logs = $("logs");
      if (!logs) return;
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

    function render() {
      const fleet = sim.getFleet();
      const stats = sim.getStats();
      const anyMoving = sim.isAnyActive();
      const anyPaused = fleet.some((agv) => agv.paused);
      const allRunning = sim.isAllRunning();
      const estopActive = stats.estopActive;
      let drivingCount = 0;
      let waitingCount = 0;
      const dockingStations = new Set();

      for (let i = 0; i < fleet.length; i++) {
        const agv = fleet[i];
        const idx = i + 1;
        const sample = sampleAgv(agv, 0);
        const mission = sim.getCurrentMission(agv);
        const missionTag = `${agv.missionIndex + 1}/${agv.route.missions.length}`;
        const isHidden = filter !== "all" && filter !== String(idx);
        const movingUnit = sim.isAgvMoving(agv);
        const isPaused = agv.paused && !estopActive;
        const isCharging = !estopActive && !agv.paused && agv.phase === "charging";
        const isService =
          movingUnit && agv.enabled && agv.phase === "service";
        const isReturning = !estopActive && !agv.paused && agv.returning;
        const isStoppedInBay =
          !estopActive &&
          !agv.enabled &&
          !agv.returning &&
          !agv.paused &&
          !isCharging;
        const isLoading = movingUnit && agv.enabled && agv.phase === "loading";
        const isUnloading = movingUnit && agv.enabled && agv.phase === "unloading";
        const isWaiting = movingUnit && agv.phase === "waiting";
        const isRerouted = movingUnit && agv.isRerouted && Boolean(agv.plan);
        const turnInfo = computeTurnInfo(agv, sample);
        const bayLabel = GRAPH_NODES[agv.route.bayNode].label;
        const battPct = Math.round(agv.battery);

        const vehicleEl = $("agv" + idx);
        vehicleEl.setAttribute("transform", `translate(${sample.x} ${sample.y})`);
        vehicleEl.classList.toggle("is-hidden", isHidden);
        vehicleEl.classList.toggle("has-cargo", agv.cargo);
        vehicleEl.classList.toggle(
          "is-moving",
          movingUnit && !isWaiting && !isCharging && !isLoading && !isUnloading && !isService,
        );
        vehicleEl.classList.toggle("is-loading", isLoading);
        vehicleEl.classList.toggle("is-unloading", isUnloading);
        vehicleEl.classList.toggle("is-waiting", isWaiting);
        vehicleEl.classList.toggle("is-returning", isReturning);
        vehicleEl.classList.toggle("is-charging", isCharging);
        vehicleEl.classList.toggle("is-service", isService);
        vehicleEl.classList.toggle("is-rerouted", isRerouted);
        vehicleEl.classList.toggle("is-estop", estopActive);
        vehicleEl.classList.toggle("is-manual-stopped", isPaused);
        vehicleEl.classList.toggle("is-turn-left", turnInfo.turn < 0);
        vehicleEl.classList.toggle("is-turn-right", turnInfo.turn > 0);

        const pathEl = $("routePath" + idx);
        if (pathEl) {
          const showPath = !isHidden && movingUnit && Boolean(agv.plan) && agv.alignElapsed < 0;
          pathEl.classList.toggle("is-hidden", !showPath);
          pathEl.classList.toggle("is-rerouted", isRerouted);
          pathEl.setAttribute("d", showPath ? formatRemainingSvgPath(agv, sample) : "");
        }

        const parkBayEl = $("parkBay" + idx);
        if (parkBayEl) {
          parkBayEl.classList.toggle("is-returning", isReturning);
          parkBayEl.classList.toggle("is-charging", isCharging);
        }

        $("agvRot" + idx).setAttribute("transform", `rotate(${sample.angle})`);

        const cargoEl = $("agvCargo" + idx);
        const ringEl = $("dockRing" + idx);
        const actionEl = $("agvAction" + idx);

        if (isLoading || isUnloading || isService) {
          const p = isService
            ? 1
            : Math.min(1, agv.dwellElapsed / agv.dwellDuration);
          if (isService) {
            cargoEl.setAttribute("transform", "translate(0 0)");
            cargoEl.removeAttribute("opacity");
          } else {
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
          }
          ringEl.setAttribute("stroke-dashoffset", (100 * (1 - p)).toFixed(1));
          actionEl.textContent = isService
            ? "SERVIS"
            : isLoading
              ? "ANGKAT"
              : "LETAK";
          if (agv.activeStationId) dockingStations.add(agv.activeStationId);
        } else {
          cargoEl.setAttribute("transform", "translate(0 0)");
          cargoEl.removeAttribute("opacity");
          ringEl.setAttribute("stroke-dashoffset", "100");
          if (estopActive) {
            actionEl.textContent = "E-STOP";
          } else if (isWaiting) {
            actionEl.textContent = "TUNGGU";
          } else if (isPaused) {
            actionEl.textContent = "JEDA";
          } else if (isCharging) {
            actionEl.textContent = "CHG";
          } else if (isReturning) {
            actionEl.textContent = "PARKIR";
          } else if (isRerouted) {
            actionEl.textContent = "REROUTE";
          } else {
            actionEl.textContent = "";
          }
        }

        const cardEl = $("card" + idx);
        cardEl.classList.toggle("has-cargo", agv.cargo);
        cardEl.classList.toggle(
          "is-batt-warn",
          battPct <= 45 && battPct > LOW_BATT_THRESHOLD,
        );
        cardEl.classList.toggle("is-batt-low", battPct <= LOW_BATT_THRESHOLD);
        $("battText" + idx).textContent = `${battPct}%`;
        $("battFill" + idx).setAttribute("width", String(battPct));

        const battBadgeEl = $("battBadge" + idx);
        battBadgeEl.classList.toggle("is-low", battPct <= LOW_BATT_THRESHOLD);
        battBadgeEl.classList.toggle("is-charging", isCharging);
        battBadgeEl.setAttribute("aria-label", `Baterai ${battPct} persen`);

        const remMeters = agv.plan
          ? Math.max(0, Math.round((agv.plan.total - agv.plan.dist) * PX_TO_METERS))
          : 0;
        const routeMetaEl = $("routeMeta" + idx);
        if (routeMetaEl) {
          routeMetaEl.classList.toggle("is-rerouted", isRerouted);
          if (isCharging) {
            routeMetaEl.textContent = `Charging ${battPct}%`;
          } else if (!agv.plan || isStoppedInBay) {
            routeMetaEl.textContent = "Siap \u00b7 0 m";
          } else {
            routeMetaEl.textContent = `${isRerouted ? "Reroute" : "Cepat"} \u00b7 ${remMeters} m`;
          }
        }

        $("cargoText" + idx).textContent = agv.cargo ? "Isi" : "Kosong";
        $("xy" + idx).textContent = sample.track;
        $("dest" + idx).textContent = isReturning || isCharging
          ? bayLabel
          : agv.serviceRequested
            ? agv.cargo
              ? "Antar -> Maintenance"
              : "Maintenance"
            : `[${missionTag}] ${
                agv.cargo
                  ? mission.dropoff.stationName
                  : mission.pickup.stationName
              }`;

        const ariaPressed =
          !isReturning && !isPaused && !isStoppedInBay && !isCharging;
        const btnLabel = isReturning || isCharging
          ? "Lanjutkan"
          : isPaused || isStoppedInBay
            ? "Jalankan"
            : "Hentikan";
        const actionDesc = isReturning || isCharging
          ? `Lanjutkan ${agv.route.name} kembali bekerja`
          : isPaused || isStoppedInBay
            ? `Jalankan ${agv.route.name}`
            : `Hentikan ${agv.route.name} dan kembalikan ke parkir`;

        vehicleEl.setAttribute("aria-pressed", String(ariaPressed));
        vehicleEl.setAttribute(
          "aria-label",
          isService
            ? `${agv.route.name} sedang diservis, tekan Selesai Servis untuk melanjutkan`
            : actionDesc,
        );
        if (isService) {
          vehicleEl.setAttribute("aria-disabled", "true");
        } else {
          vehicleEl.removeAttribute("aria-disabled");
        }

        const toggleEl = $("toggleAgv" + idx);
        toggleEl.disabled = estopActive || isService;
        toggleEl.setAttribute("aria-pressed", String(ariaPressed));
        toggleEl.setAttribute("aria-label", actionDesc);
        $("toggleLabel" + idx).textContent = btnLabel;
        if (isReturning || isCharging) {
          toggleEl.dataset.mode = "returning";
        } else {
          delete toggleEl.dataset.mode;
        }

        const maintEl = $("maintAgv" + idx);
        if (maintEl) {
          maintEl.disabled = estopActive;
          maintEl.setAttribute(
            "aria-pressed",
            String(agv.serviceRequested || isService),
          );
          if (isService) {
            maintEl.dataset.mode = "complete";
          } else {
            delete maintEl.dataset.mode;
          }
          maintEl.setAttribute(
            "aria-label",
            isService
              ? `Selesaikan servis ${agv.route.name}`
              : agv.serviceRequested
                ? `Batalkan servis ${agv.route.name}`
                : `Kirim ${agv.route.name} ke Maintenance`,
          );
          $("maintLabel" + idx).textContent = isService
            ? "Selesai Servis"
            : agv.serviceRequested
              ? "Batal Servis"
              : "Servis";
        }

        const stateEl = $("state" + idx);
        const posEl = $("pos" + idx);
        if (estopActive) {
          stateEl.textContent = "E-Stop";
          stateEl.dataset.state = "estop";
          posEl.textContent = "(E-Stop)";
          waitingCount++;
        } else if (isPaused) {
          stateEl.textContent = "Dijeda";
          stateEl.dataset.state = "paused";
          posEl.textContent = "(Dijeda)";
          waitingCount++;
        } else if (isCharging) {
          stateEl.textContent = `Charging (${battPct}%)`;
          stateEl.dataset.state = "charging";
          posEl.textContent = "(Charging)";
          waitingCount++;
        } else if (isStoppedInBay) {
          stateEl.textContent = "Standby";
          stateEl.dataset.state = "standby";
          posEl.textContent = anyMoving ? "(Di Parkir)" : "(Berhenti)";
        } else if (isService) {
          stateEl.textContent = "Servis Maintenance";
          stateEl.dataset.state = "service";
          posEl.textContent = "(Servis)";
          waitingCount++;
        } else if (isWaiting) {
          stateEl.textContent = `Menunggu (${agv.blockedBy})`;
          stateEl.dataset.state = "waiting";
          posEl.textContent = `(Tunggu ${agv.blockedBy})`;
          waitingCount++;
        } else if (isReturning) {
          stateEl.textContent = agv.autoCharging
            ? "Menuju Charger"
            : "Kembali ke Parkir";
          stateEl.dataset.state = "returning";
          posEl.textContent = agv.autoCharging ? "(Ke Charger)" : "(Ke Parkir)";
          drivingCount++;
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

      renderObstaclesSvg();
      renderObstacleControls();

      const estopBtnEl = $("estopBtn");
      if (estopBtnEl) {
        estopBtnEl.setAttribute("aria-pressed", String(estopActive));
        estopBtnEl.setAttribute(
          "aria-label",
          estopActive
            ? "Lepas Emergency Stop armada"
            : "Aktifkan Emergency Stop semua AGV",
        );
        $("estopLabel").textContent = estopActive ? "Lepas E-Stop" : "E-Stop";
      }

      $("runningCount").textContent = String(drivingCount);
      $("waitingCount").textContent = String(waitingCount);
      $("alarmCount").textContent = String(stats.alarmCount);
      $("tripCount").textContent = String(stats.totalTrips);
      $("avgCycle").textContent =
        stats.totalTrips > 0 ? `${Math.round(stats.cycleSumSec / stats.totalTrips)} dtk` : "--";
      $("savedDistCount").textContent = `${Math.round(stats.savedMeters)} m`;
      $("rerouteCount").textContent = String(stats.rerouteCount);

      const systemState = $("systemState");
      if (estopActive) {
        systemState.textContent = "E-STOP ACTIVE";
        systemState.dataset.state = "estop";
      } else if (anyMoving) {
        systemState.textContent = "SYSTEM RUNNING";
        systemState.dataset.state = "running";
      } else if (anyPaused) {
        systemState.textContent = "PAUSED";
        systemState.dataset.state = "paused";
      } else {
        systemState.textContent = "STANDBY";
        systemState.dataset.state = "standby";
      }

      $("clock").textContent = formatClock(stats.elapsed);
      $("startBtn").disabled = estopActive || allRunning;
      $("pauseBtn").disabled = estopActive || !anyMoving;
    }

    function syncLoop() {
      if (sim.isAnyActive()) {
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
      sim.toggleAgv(index);
      syncLoop();
      render();
    }

    function requestMaintenance(index) {
      sim.requestMaintenance(index);
      syncLoop();
      render();
    }

    function frame(ts) {
      if (!sim.isAnyActive()) {
        raf = 0;
        return;
      }
      if (!last) last = ts;
      const dt = Math.min((ts - last) / 1000, 0.1);
      last = ts;
      sim.step(dt);
      render();
      if (sim.isAnyActive()) {
        raf = requestAnimationFrame(frame);
      } else {
        raf = 0;
      }
    }

    $("startBtn").addEventListener("click", () => {
      if (!sim.startAll()) return;
      syncLoop();
      render();
    });

    $("pauseBtn").addEventListener("click", () => {
      if (!sim.pauseAll()) return;
      syncLoop();
      render();
    });

    $("resetBtn").addEventListener("click", () => {
      cancelAnimationFrame(raf);
      raf = 0;
      last = 0;
      if (hintTimer) {
        clearTimeout(hintTimer);
        hintTimer = 0;
      }
      isPlacingObstacle = false;
      previewState = null;
      hintNotice = null;
      sim.reset();
      render();
    });

    const fleetLen = sim.getFleet().length;
    for (let i = 0; i < fleetLen; i++) {
      const idx = i + 1;
      const toggleBtnEl = $("toggleAgv" + idx);
      if (toggleBtnEl) {
        toggleBtnEl.addEventListener("click", () => toggleAgv(i));
      }
      const maintBtnEl = $("maintAgv" + idx);
      if (maintBtnEl) {
        maintBtnEl.addEventListener("click", () => requestMaintenance(i));
      }
      const vehicleEl = $("agv" + idx);
      if (vehicleEl) {
        vehicleEl.addEventListener("click", (e) => {
          if (isPlacingObstacle) {
            e.stopPropagation();
            const pt = clientToSvgPoint(e.clientX, e.clientY);
            if (pt) {
              const res = sim.toggleObstacleAt(pt.x, pt.y);
              if (res.action === "rejected" && res.reason) {
                addLog(res.reason);
                showHintNotice(res.reason, true);
              }
              render();
            }
            return;
          }
          toggleAgv(i);
        });
        vehicleEl.addEventListener("keydown", (e) => {
          if (isPlacingObstacle) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            toggleAgv(i);
          }
        });
      }
    }

    const obstacleBtnEl = $("obstacleToggleBtn");
    if (obstacleBtnEl) {
      obstacleBtnEl.addEventListener("click", () => {
        setPlacingMode(!isPlacingObstacle);
        if (isPlacingObstacle && mapSvg) {
          addLog("Mode Pasang Halangan aktif: klik jalur mana saja pada peta");
        }
      });
    }

    if (clearObstaclesBtn) {
      clearObstaclesBtn.addEventListener("click", () => {
        sim.clearObstacles();
        previewState = null;
        render();
      });
    }

    if (mapSvg) {
      mapSvg.addEventListener("pointermove", (e) => {
        if (!isPlacingObstacle || e.pointerType === "touch") return;
        const pt = clientToSvgPoint(e.clientX, e.clientY);
        if (!pt) return;
        previewState = sim.snapPoint(pt.x, pt.y);
        renderObstaclesSvg();
      });

      mapSvg.addEventListener("pointerleave", () => {
        if (!isPlacingObstacle) return;
        previewState = null;
        renderObstaclesSvg();
      });

      mapSvg.addEventListener("click", (e) => {
        if (!isPlacingObstacle) return;
        const pt = clientToSvgPoint(e.clientX, e.clientY);
        if (!pt) return;
        const res = sim.toggleObstacleAt(pt.x, pt.y);
        if (res.action === "rejected" && res.reason) {
          addLog(res.reason);
          showHintNotice(res.reason, true);
        } else {
          previewState = sim.snapPoint(pt.x, pt.y);
        }
        render();
      });

      mapSvg.addEventListener("keydown", (e) => {
        if (!isPlacingObstacle) return;
        if (e.key === "Escape") {
          e.preventDefault();
          setPlacingMode(false);
          if (obstacleBtnEl) obstacleBtnEl.focus();
          return;
        }
        if (
          e.key === "ArrowRight" ||
          e.key === "ArrowDown" ||
          e.key === "ArrowLeft" ||
          e.key === "ArrowUp"
        ) {
          e.preventDefault();
          const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
          kbdEdgeIdx = (kbdEdgeIdx + step + PLACEABLE_EDGES.length) % PLACEABLE_EDGES.length;
          const edge = PLACEABLE_EDGES[kbdEdgeIdx];
          const midX = (edge.ax + edge.bx) / 2;
          const midY = (edge.ay + edge.by) / 2;
          previewState = sim.snapPoint(midX, midY);
          renderObstaclesSvg();
          if (previewState && previewState.track) {
            showHintNotice(
              `${edge.track} (${Math.round(midX)}, ${Math.round(midY)}) - Enter untuk pasang/hapus`,
              false,
            );
          }
          return;
        }
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          const edge = PLACEABLE_EDGES[kbdEdgeIdx];
          const pt = previewState && previewState.x !== undefined
            ? previewState
            : { x: (edge.ax + edge.bx) / 2, y: (edge.ay + edge.by) / 2 };
          const res = sim.toggleObstacleAt(pt.x, pt.y);
          if (res.action === "rejected" && res.reason) {
            addLog(res.reason);
            showHintNotice(res.reason, true);
          }
          previewState = sim.snapPoint(pt.x, pt.y);
          render();
        }
      });
    }

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && isPlacingObstacle) {
        setPlacingMode(false);
        if (obstacleBtnEl) obstacleBtnEl.focus();
      }
    });

    const estopBtnEl = $("estopBtn");
    if (estopBtnEl) {
      estopBtnEl.addEventListener("click", () => {
        sim.toggleEstop();
        syncLoop();
        render();
      });
    }

    $("speed").addEventListener("input", (e) => {
      const val = Number(e.target.value);
      $("speedValue").textContent = `${val}%`;
      sim.setSpeed(val);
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

  if (hasDOM) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", initApp);
    } else {
      initApp();
    }
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      GRAPH_NODES,
      TRACK_GRAPH,
      PLACEABLE_EDGES,
      AGV_ROUTES,
      buildTrackGraph,
      buildDynamicCorridors,
      runDijkstra,
      findShortestPath,
      snapPointToTrack,
      createInitialFleet,
      createSimulationEngine,
      sampleAgv,
      shouldYield,
      findBlockingVehicle,
    };
  }
})();
