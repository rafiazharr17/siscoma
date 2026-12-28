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
  const REROUTE_WAIT_SEC = 1.8;
  const PX_TO_METERS = 0.05;
  const LOOKAHEAD_STEPS = [24, 48, 72, 92];
  const HARD_STOP_DIST = 72;
  const PROBE_CONFLICT_DIST = 66;
  const OBSTACLE_POS = { x: 796, y: 56, name: "Halangan" };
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

  function isClosingInOn(mePos, meProbes, otherPos) {
    const d0 = Math.hypot(otherPos.x - mePos.x, otherPos.y - mePos.y);
    if (d0 > 165) return false;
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

    const myForwardProj = posI.ux * dx + posI.uy * dy;
    const otherForwardProj = posJ.ux * -dx + posJ.uy * -dy;
    const headingDot = posI.ux * posJ.ux + posI.uy * posJ.uy;
    const lateralDist = Math.abs(posI.ux * dy - posI.uy * dx);

    // Never drive into an oncoming vehicle in a single-lane corridor.
    if (headingDot < -0.45 && lateralDist < 34 && myForwardProj > 0 && d0 < HARD_STOP_DIST + 16) {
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

  function findBlockingVehicle(index, fleet, positions, probeList, hasObstacle) {
    const me = fleet[index];
    const posI = positions[index];
    const probesI = probeList[index];
    if (hasObstacle && me.plan && posI.x > 140) {
      const forwardProj =
        posI.ux * (OBSTACLE_POS.x - posI.x) + posI.uy * (OBSTACLE_POS.y - posI.y);
      if (forwardProj >= -8 && isClosingInOn(posI, probesI, OBSTACLE_POS)) {
        return OBSTACLE_POS.name;
      }
    }

    // Single-lane bridge gate on BC <-> BR <-> MR_MAINT <-> MR_DOCK for Pass-2 detours
    if (me.plan) {
      const revBridge = ["BC->BR", "BR->MR_MAINT", "MR_MAINT->MR_DOCK", "MR_DOCK->MF", "MF->stPack"];
      const fwdBridge = ["stPack->MF", "MF->MR_DOCK", "MR_DOCK->MR_MAINT", "MR_MAINT->BR", "BR->BC"];
      if (!isOnCorridor(me, revBridge) && getDistToEdge(me, "BC->BR") <= 96) {
        for (let j = 0; j < fleet.length; j++) {
          if (j === index) continue;
          const o = fleet[j];
          if (!o.plan || o.alignElapsed >= 0 || (!o.enabled && !o.returning && !o.paused)) continue;
          if (
            isOnCorridor(o, fwdBridge) ||
            getDistToEdge(o, "MR_DOCK->MR_MAINT", 260) <= 220 ||
            Boolean(o.sidestepTarget)
          ) {
            return o.route.name;
          }
        }
      }
      if (!isOnCorridor(me, fwdBridge) && getDistToEdge(me, "MR_DOCK->MR_MAINT", 180) <= 135) {
        for (let j = 0; j < fleet.length; j++) {
          if (j === index) continue;
          const o = fleet[j];
          if (!o.plan || o.alignElapsed >= 0 || (!o.enabled && !o.returning && !o.paused)) continue;
          if (
            !o.sidestepTarget &&
            (isOnCorridor(o, revBridge) || getDistToEdge(o, "BC->BR") <= 40)
          ) {
            return o.route.name;
          }
        }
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
      adj[from].push({
        from,
        to,
        length,
        track,
        reverse,
        ownerIndex,
        edgeKey: edgeKey || `${from}->${to}`,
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
    addCorridor("TC", "TR", "Center Track", { edgeKey: "OBS_TOP" });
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

    // Right-Center Spine (x=886, Down; Store bays strictly one-way Southbound)
    addDirected("TR", "stStore1", "Center Track", false);
    addDirected("stStore1", "stStore2", "Center Track", false);
    addDirected("stStore2", "stStore3", "Center Track", false);
    addDirected("stStore3", "MR_DOCK", "Center Track", false);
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

  function runDijkstra(startNode, targetNode, opts) {
    const {
      ownerIndex,
      blockedKeys,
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

  function findShortestPath(startNode, targetNode, opts) {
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

    let fleet = createInitialFleet(AGV_ROUTES);
    let last = 0;
    let elapsed = 0;
    let speed = 60;
    let raf = 0;
    let filter = "all";
    let hasObstacle = false;
    let estopActive = false;
    let alarmCount = 0;
    let totalTrips = 0;
    let cycleSumSec = 0;
    let savedMeters = 0;
    let rerouteCount = 0;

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
        // Discourage entering head-on against an active Pass-2 east corridor traversal
        if (hasObstacle && !other.serviceRequested && other.phase !== "service") {
          for (let s = state.segIndex; s < other.plan.segments.length; s++) {
            const pSeg = other.plan.segments[s];
            const pk = pSeg && pSeg.fromNode && pSeg.toNode ? `${pSeg.fromNode}->${pSeg.toNode}` : "";
            if (pk === "MR_DOCK->MF" || pk === "MF->stPack" || pk === "BC->BR" || pk === "BR->MR_MAINT" || pk === "MR_MAINT->MR_DOCK") {
              const opp = `${pSeg.toNode}->${pSeg.fromNode}`;
              map.set(opp, (map.get(opp) || 0) + CONGESTION_PENALTY * 3);
            }
          }
        }
      }
      return map;
    }

    function getBlockedKeySet() {
      return hasObstacle ? new Set(["OBS_TOP"]) : null;
    }

    function computeBaselineDist(agv, fromNode, toNode) {
      if (fromNode === toNode) return 0;
      const simple = runDijkstra(fromNode, toNode, {
        ownerIndex: agv.index,
        blockedKeys: null,
        congestionMap: null,
        allowReverse: false,
      });
      if (
        agv.index === 0 &&
        fromNode === "stStore1" &&
        toNode === "stPickUp1" &&
        simple
      ) {
        // Legacy AGV-1 loop forced empty Pack subloop (+1060px) before reaching BR
        return simple.dist + 1060;
      }
      if (agv.index >= 1 && agv.missionIndex === 1 && fromNode === "stPartStore") {
        return 2229;
      }
      return simple ? simple.dist : 0;
    }

    function assignPlan(agv, targetInfo, opts = {}) {
      const { recordSavings = true, logReroute = false } = opts;
      let targetNode = targetInfo.nodeId;
      const congestionMap = buildCongestionMap(agv.index);
      const blockedKeys = getBlockedKeySet();

      let startWaypoints = [];
      let searchStartNode = agv.currentNode;
      let prefixDist = 0;

      if (agv.plan && agv.plan.segments.length > 0 && agv.plan.dist < agv.plan.total - 0.5) {
        const curState = getPlanStateAt(agv.plan, agv.plan.dist);
        const curSeg = curState.seg;
        // Direct bay turnaround if still inside own parking spur returning to bay
        if (
          curSeg.edgeKey === "BAY_SPUR" &&
          curSeg.fromNode === agv.route.bayNode &&
          targetNode === agv.route.bayNode
        ) {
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
          return;
        }
        searchStartNode = curSeg.toNode || agv.currentNode;
        prefixDist = Math.hypot(
          curSeg.b[0] - curState.x,
          curSeg.b[1] - curState.y,
        );
        if (prefixDist > 0.5) {
          startWaypoints.push([
            curState.x,
            curState.y,
            curSeg.track,
            curSeg.fromNode,
            curSeg.toNode,
            curSeg.edgeKey,
          ]);
        }
      }

      if (targetInfo.kind === "service") {
        targetNode = resolveMaintenanceSlot(agv);
        agv.serviceSlot = targetNode;
        targetInfo = { ...targetInfo, nodeId: targetNode };
      }

      const allowMaint =
        targetInfo.kind === "service" ||
        MAINT_SLOTS.includes(searchStartNode) ||
        searchStartNode.startsWith("MAINT_J") ||
        isInsideMaintBay(sampleAgv(agv, 0));

      const result = findShortestPath(searchStartNode, targetNode, {
        ownerIndex: agv.index,
        blockedKeys,
        congestionMap,
        allowMaint,
      });
      if (!result) return;

      const wps = [...startWaypoints];
      const edgeKeys = [];
      if (startWaypoints.length > 0 && startWaypoints[0][5]) {
        edgeKeys.push(startWaypoints[0][5]);
      }

      if (result.edges.length === 0) {
        const endPt = GRAPH_NODES[searchStartNode];
        wps.push([endPt.x, endPt.y, endPt.label, searchStartNode, targetNode, null]);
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

      const built = buildSegments(wps);
      const congHit =
        !result.usedReverse &&
        result.edges.some((e) => (congestionMap.get(e.edgeKey) || 0) > 0);
      const noCongOpt = hasObstacle || congestionMap.size > 0
        ? runDijkstra(searchStartNode, targetNode, {
            ownerIndex: agv.index,
            blockedKeys: null,
            congestionMap: null,
            allowReverse: false,
            allowMaint,
          })
        : null;
      const avoidedTraffic =
        Boolean(noCongOpt) &&
        !congHit &&
        result.edges.map((e) => e.from).join(",") !== noCongOpt.edges.map((e) => e.from).join(",");

      const rerouted = result.usedReverse || avoidedTraffic;
      if (rerouted && (!agv.isRerouted || logReroute)) {
        rerouteCount++;
        addLog(
          `${agv.route.name} mengalihkan rute (Reroute) menghindari ${
            result.usedReverse ? "halangan" : "kepadatan"
          }`,
        );
      }

      if (recordSavings && !rerouted) {
        const baseline = computeBaselineDist(agv, searchStartNode, targetNode);
        const totalPlanDist = prefixDist + result.dist;
        if (baseline > totalPlanDist + 20) {
          savedMeters += (baseline - totalPlanDist) * PX_TO_METERS;
        }
      }

      agv.isRerouted = rerouted;
      agv.plan = {
        ...built,
        dist: 0,
        targetInfo,
        edgeKeys,
        usedReverse: result.usedReverse,
        planCost: prefixDist + result.cost,
      };
    }

    function planCurrentTarget(agv, opts = {}) {
      const targetInfo = getTargetInfo(agv);
      assignPlan(agv, targetInfo, opts);
    }

    function replanAffectedForObstacle() {
      for (let i = 0; i < fleet.length; i++) {
        const agv = fleet[i];
        if (!agv.plan || !isAgvMoving(agv) || agv.alignElapsed >= 0) continue;
        const st = getPlanStateAt(agv.plan, agv.plan.dist);
        const onBlockedEdgeNow = st.seg && st.seg.edgeKey === "OBS_TOP";
        if (onBlockedEdgeNow) continue;
        const remainingKeys = agv.plan.segments
          .slice(st.segIndex + 1)
          .map((s) => s.edgeKey);
        if (hasObstacle && remainingKeys.includes("OBS_TOP")) {
          planCurrentTarget(agv, { recordSavings: false, logReroute: true });
        } else if (!hasObstacle && agv.isRerouted) {
          planCurrentTarget(agv, { recordSavings: false, logReroute: false });
        }
      }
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
        !isAgvMoving(agv) ||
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
      return Math.min(3.4, Math.max(1.0, (BASE_DWELL_SEC * 60) / speed));
    }

    function stepSimulation(dt) {
      if (estopActive) return;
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
            addLog(`${route.name} baterai penuh (100%), kembali beroperasi`);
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
              addLog(`${route.name} mulai mengisi daya di Charging Bay`);
            } else {
              agv.returning = false;
              agv.enabled = false;
              agv.phase = "driving";
              addLog(`${route.name} tiba di bay parkir`);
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
              addLog(`${route.name} mengambil barang di ${mission.pickup.stationName}`);
              planCurrentTarget(agv, { recordSavings: true });
            } else {
              agv.cargo = false;
              totalTrips++;
              if (agv.missionStartedAt !== null) {
                cycleSumSec += Math.max(0.5, elapsed - agv.missionStartedAt);
              }
              agv.missionStartedAt = elapsed;
              addLog(`${route.name} meletakkan barang di ${mission.dropoff.stationName}`);
              agv.missionIndex = (agv.missionIndex + 1) % route.missions.length;
              if (agv.serviceRequested) {
                planCurrentTarget(agv, { recordSavings: true });
              } else if (agv.battery <= LOW_BATT_THRESHOLD) {
                agv.autoCharging = true;
                agv.returning = true;
                agv.enabled = false;
                planCurrentTarget(agv, { recordSavings: true });
                addLog(`${route.name} baterai rendah (${Math.round(agv.battery)}%), menuju Charging Bay`);
              } else {
                planCurrentTarget(agv, { recordSavings: true });
              }
            }
          }
          continue;
        }

        if (
          agv.sidestepTarget &&
          agv.currentNode === "MAINT_J1" &&
          agv.plan &&
          agv.plan.dist >= agv.plan.total - 0.5
        ) {
          const pIdx = fleet.findIndex((o) => o.route.name === agv.sidestepFor);
          const passer = pIdx !== -1 ? fleet[pIdx] : null;
          const pPos = pIdx !== -1 ? positions[pIdx] : null;
          const passerStillOnPinch =
            passer &&
            pPos &&
            isAgvMoving(passer) &&
            passer.phase !== "service" &&
            Math.abs(pPos.x - 886) <= 45 &&
            pPos.y >= 240 &&
            pPos.y <= 496;
          if (passerStillOnPinch) {
            agv.phase = "waiting";
            agv.blockedBy = agv.sidestepFor;
            continue;
          }
          const resumeTarget = agv.sidestepTarget;
          agv.sidestepTarget = null;
          agv.sidestepFor = null;
          agv.phase = "driving";
          agv.blockedBy = null;
          agv.waitElapsed = 0;
          assignPlan(agv, resumeTarget, { recordSavings: false });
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
          hasObstacle,
        );
        if (blocker) {
          agv.phase = "waiting";
          agv.blockedBy = blocker;
          agv.velocityScale = 0;
          if (agv.yieldLoggedFor !== blocker) {
            agv.yieldLoggedFor = blocker;
            addLog(`${route.name} berhenti memberi jalan ${blocker}`);
          }
          agv.waitElapsed += dt;
          if (blocker !== OBSTACLE_POS.name && agv.waitElapsed >= REROUTE_WAIT_SEC && agv.plan) {
            agv.waitElapsed = 0;
            const st = getPlanStateAt(agv.plan, agv.plan.dist);
            const blockerAgv = fleet.find((o) => o.route.name === blocker);
            const mutualBlock = blockerAgv && blockerAgv.blockedBy === route.name;
            if (mutualBlock && st.seg && st.seg.fromNode && st.seg.toNode) {
              const findBackoutEsc = (unit, uSt) => {
                if (!uSt || !uSt.seg || !uSt.seg.fromNode || !uSt.seg.toNode) return null;
                const escBlocked = new Set(getBlockedKeySet() || []);
                escBlocked.add(`${uSt.seg.fromNode}->${uSt.seg.toNode}`);
                escBlocked.add(`${uSt.seg.toNode}->${uSt.seg.fromNode}`);
                return findShortestPath(uSt.seg.fromNode, unit.plan.targetInfo.nodeId, {
                  ownerIndex: unit.index,
                  blockedKeys: escBlocked,
                  congestionMap: buildCongestionMap(unit.index),
                });
              };
              const leader = isMutualEscapeLeader(agv, blockerAgv);
              const blockerSt = blockerAgv.plan ? getPlanStateAt(blockerAgv.plan, blockerAgv.plan.dist) : null;
              const partnerHasNoEsc = blockerSt && !findBackoutEsc(blockerAgv, blockerSt);
              const esc = leader || partnerHasNoEsc ? findBackoutEsc(agv, st) : null;
              if (esc) {
                const backKey = `${st.seg.toNode}->${st.seg.fromNode}`;
                const wps = [[st.x, st.y, st.seg.track, st.seg.toNode, st.seg.fromNode, backKey]];
                const eKeys = [backKey];
                for (let e = 0; e < esc.edges.length; e++) {
                  const edge = esc.edges[e];
                  const a = GRAPH_NODES[edge.from];
                  wps.push([a.x, a.y, edge.track, edge.from, edge.to, edge.edgeKey]);
                  eKeys.push(edge.edgeKey);
                }
                const endNode = GRAPH_NODES[agv.plan.targetInfo.nodeId];
                wps.push([endNode.x, endNode.y, endNode.label, agv.plan.targetInfo.nodeId, null, null]);
                agv.plan = {
                  ...buildSegments(wps),
                  dist: 0,
                  targetInfo: agv.plan.targetInfo,
                  edgeKeys: eKeys,
                  usedReverse: esc.usedReverse,
                  planCost: esc.cost,
                };
                agv.isRerouted = true;
                rerouteCount++;
                addLog(`${route.name} mundur mengalihkan rute dari ${blocker}`);
                continue;
              }
              const eastPinch = ["MR_MAINT->MR_DOCK", "MR_DOCK->MR_MAINT", "BR->MR_MAINT", "MR_MAINT->BR"];
              const bIdx = fleet.indexOf(blockerAgv);
              const bPos = bIdx !== -1 ? positions[bIdx] : null;
              const aisleBusy = fleet.some(
                (o, idx) => idx !== i && o.phase !== "service" && isInsideMaintBay(positions[idx]) && positions[idx].y < 455,
              );
              const mr = GRAPH_NODES.MR_MAINT;
              const myApronDist = Math.hypot(st.x - mr.x, st.y - mr.y);
              const otherApronDist = bPos ? Math.hypot(bPos.x - mr.x, bPos.y - mr.y) : Infinity;
              const canClaimSidestep = myApronDist < otherApronDist - 2 || (Math.abs(myApronDist - otherApronDist) <= 2 && leader);
              if (
                eastPinch.includes(getSegKey(st.seg)) &&
                !agv.serviceRequested &&
                !agv.sidestepTarget &&
                !aisleBusy &&
                canClaimSidestep
              ) {
                const origTarget = agv.plan.targetInfo;
                const j1 = GRAPH_NODES.MAINT_J1;
                const wps = [[st.x, st.y, "Parkir Maintenance", "MR_MAINT", "MAINT_J1", "MAINT_BAY"]];
                if (myApronDist > 2) {
                  wps[0] = [st.x, st.y, st.seg.track, st.seg.fromNode, "MR_MAINT", null];
                  wps.push([mr.x, mr.y, "Parkir Maintenance", "MR_MAINT", "MAINT_J1", "MAINT_BAY"]);
                }
                wps.push([j1.x, j1.y, "Parkir Maintenance", "MAINT_J1", null, null]);
                agv.sidestepFor = blockerAgv.route.name;
                agv.sidestepTarget = origTarget;
                agv.plan = {
                  ...buildSegments(wps),
                  dist: 0,
                  targetInfo: { nodeId: "MAINT_J1", stationId: null, stationName: origTarget.stationName, dockSide: 1, kind: "sidestep" },
                  edgeKeys: ["MAINT_BAY"],
                  usedReverse: true,
                  planCost: 120,
                };
                agv.isRerouted = true;
                rerouteCount++;
                addLog(`${route.name} menepi ke apron Maintenance memberi jalan ${blocker}`);
                continue;
              }
            }
            const congestionMap = buildCongestionMap(agv.index);
            if (st.seg && st.seg.toNode && congestionMap.size > 0) {
              const alt = runDijkstra(st.seg.toNode, agv.plan.targetInfo.nodeId, {
                ownerIndex: agv.index,
                blockedKeys: getBlockedKeySet(),
                congestionMap,
                allowReverse: false,
              });
              const remCost = agv.plan.total - agv.plan.dist + (congestionMap.get(st.seg.edgeKey) || 0);
              if (alt && alt.cost + 180 < remCost) {
                planCurrentTarget(agv, { recordSavings: false, logReroute: true });
              }
            }
          }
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

        const turnInfo = computeTurnInfo(agv, positions[i]);
        agv.velocityScale +=
          (turnInfo.speedFactor - agv.velocityScale) * Math.min(1, dt * 6);
        const stepDist = baseStepDist * Math.max(0.25, agv.velocityScale);

        const drainRate = agv.cargo ? BATT_DRAIN_LOAD : BATT_DRAIN_IDLE;
        agv.battery = Math.max(5, agv.battery - drainRate * dt);
        if (
          !agv.returning &&
          !agv.serviceRequested &&
          !agv.cargo &&
          agv.currentNode !== route.bayNode &&
          agv.battery <= LOW_BATT_THRESHOLD
        ) {
          agv.autoCharging = true;
          agv.returning = true;
          agv.enabled = false;
          planCurrentTarget(agv, { recordSavings: true });
          addLog(`${route.name} baterai rendah (${Math.round(agv.battery)}%), menuju Charging Bay`);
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
          } else if (arrived.kind === "service") {
            agv.phase = "service";
            agv.serviceSlot = arrived.nodeId;
            agv.battery = 100;
            agv.dwellElapsed = 0;
            agv.activeStationId = arrived.stationId;
            agv.dockSide = arrived.dockSide;
            addLog(`${route.name} tiba di Bay Maintenance, menunggu Selesai Servis`);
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
    }

    function render() {
      const anyMoving = isAnyActive();
      const anyPaused = fleet.some((agv) => agv.paused);
      const allRunning = isAllRunning();
      let drivingCount = 0;
      let waitingCount = 0;
      const dockingStations = new Set();

      for (let i = 0; i < fleet.length; i++) {
        const agv = fleet[i];
        const idx = i + 1;
        const sample = sampleAgv(agv, 0);
        const mission = getCurrentMission(agv);
        const missionTag = `${agv.missionIndex + 1}/${agv.route.missions.length}`;
        const isHidden = filter !== "all" && filter !== String(idx);
        const movingUnit = isAgvMoving(agv);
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

      const obsEl = $("trackObstacle");
      if (obsEl) obsEl.classList.toggle("is-active", hasObstacle);
      const obsBtn = $("obstacleToggleBtn");
      if (obsBtn) {
        obsBtn.setAttribute("aria-pressed", String(hasObstacle));
        obsBtn.setAttribute(
          "aria-label",
          hasObstacle
            ? "Hapus halangan uji dari jalur"
            : "Pasang halangan uji di jalur atas",
        );
        $("obstacleLabel").textContent = hasObstacle
          ? "Hapus Halangan"
          : "Pasang Halangan";
      }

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
      $("alarmCount").textContent = String(alarmCount);
      $("tripCount").textContent = String(totalTrips);
      $("avgCycle").textContent =
        totalTrips > 0 ? `${Math.round(cycleSumSec / totalTrips)} dtk` : "--";
      $("savedDistCount").textContent = `${Math.round(savedMeters)} m`;
      $("rerouteCount").textContent = String(rerouteCount);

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

      $("clock").textContent = formatClock(elapsed);
      $("startBtn").disabled = estopActive || allRunning;
      $("pauseBtn").disabled = estopActive || !anyMoving;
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
        addLog(`${route.name} melanjutkan operasi`);
      } else if (agv.enabled) {
        agv.enabled = false;
        agv.returning = true;
        agv.autoCharging = false;
        agv.serviceRequested = false;
        agv.serviceReturnBay = false;
        agv.serviceSlot = null;
        agv.sidestepFor = null;
        agv.sidestepTarget = null;
        agv.phase = "driving";
        agv.dwellElapsed = 0;
        agv.activeStationId = null;
        planCurrentTarget(agv, { recordSavings: true });
        addLog(`${route.name} dihentikan, menuju bay parkir`);
      } else if (agv.returning || agv.phase === "charging") {
        agv.alignElapsed = -1;
        agv.returning = false;
        agv.autoCharging = false;
        agv.enabled = true;
        if (agv.phase === "waiting" || agv.phase === "charging") {
          agv.phase = "driving";
        }
        planCurrentTarget(agv, { recordSavings: true });
        addLog(`${route.name} melanjutkan operasi`);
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
        addLog(`${route.name} dijalankan manual`);
      }

      syncLoop();
      render();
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
        addLog(`${route.name} selesai servis di Maintenance (Baterai 100%)`);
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
        addLog(`Jadwal servis ${route.name} dibatalkan`);
      } else {
        const wasIdleOrReturning =
          (!agv.enabled && !agv.paused) || agv.returning || agv.phase === "charging";
        agv.serviceReturnBay = wasIdleOrReturning;
        agv.serviceRequested = true;
        agv.sidestepFor = null;
        agv.sidestepTarget = null;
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
        addLog(
          agv.cargo
            ? `${route.name} selesaikan antar, lalu menuju Maintenance`
            : `${route.name} dijadwalkan servis tercepat ke Maintenance`,
        );
      }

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
      if (estopActive || isAllRunning()) return;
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
      addLog("Semua AGV mulai bergerak");
      syncLoop();
      render();
    });

    $("pauseBtn").addEventListener("click", () => {
      if (estopActive || !isAnyActive()) return;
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
      addLog("Simulasi dijeda");
      syncLoop();
      render();
    });

    $("resetBtn").addEventListener("click", () => {
      cancelAnimationFrame(raf);
      raf = 0;
      elapsed = 0;
      last = 0;
      hasObstacle = false;
      estopActive = false;
      alarmCount = 0;
      totalTrips = 0;
      cycleSumSec = 0;
      savedMeters = 0;
      rerouteCount = 0;
      fleet = createInitialFleet(AGV_ROUTES);
      addLog("Simulasi di-reset ke posisi parkir awal");
      render();
    });

    for (let i = 0; i < fleet.length; i++) {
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
        vehicleEl.addEventListener("click", () => toggleAgv(i));
        vehicleEl.addEventListener("keydown", (e) => {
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
        hasObstacle = !hasObstacle;
        replanAffectedForObstacle();
        addLog(
          hasObstacle
            ? "Halangan uji dipasang di Top Track (796, 56)"
            : "Halangan uji dibersihkan dari jalur",
        );
        render();
      });
    }

    const estopBtnEl = $("estopBtn");
    if (estopBtnEl) {
      estopBtnEl.addEventListener("click", () => {
        estopActive = !estopActive;
        if (estopActive) {
          alarmCount++;
          addLog("E-STOP DARURAT AKTIF: Seluruh armada dihentikan");
        } else {
          addLog("E-STOP dilepas, simulasi siap dilanjutkan");
        }
        syncLoop();
        render();
      });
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
