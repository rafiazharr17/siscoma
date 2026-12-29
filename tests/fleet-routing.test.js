const test = require("node:test");
const assert = require("node:assert/strict");
const sim = require("../script.js");

function minActiveAgvDistance(fleet, engine) {
  let min = Infinity;
  const positions = fleet.map((a) => engine.sampleAgv(a, 0));
  for (let i = 0; i < fleet.length; i++) {
    for (let j = i + 1; j < fleet.length; j++) {
      const a = fleet[i];
      const b = fleet[j];
      const aActive = a.enabled || a.returning || a.phase === "service";
      const bActive = b.enabled || b.returning || b.phase === "service";
      if (!aActive || !bActive) continue;
      // Ignore AGVs parked at their private bays unless on the same spur
      if (a.currentNode === a.route.bayNode && !a.plan && b.currentNode === b.route.bayNode && !b.plan) {
        continue;
      }
      const d = Math.hypot(positions[i].x - positions[j].x, positions[i].y - positions[j].y);
      if (d < min) min = d;
    }
  }
  return min;
}

function runAndAssertHealthy(engine, seconds, label) {
  const dt = 0.05;
  const steps = Math.round(seconds / dt);
  let allWaitingDuration = 0;
  let maxAllWaitingDuration = 0;
  let minSep = Infinity;
  let maxWaitSingle = 0;

  for (let step = 0; step < steps; step++) {
    engine.step(dt);
    const fleet = engine.getFleet();
    const active = fleet.filter((a) => (a.enabled || a.returning) && a.phase !== "service");
    if (active.length > 0) {
      const allWaiting = active.every((a) => a.phase === "waiting");
      if (allWaiting) {
        allWaitingDuration += dt;
        if (allWaitingDuration > maxAllWaitingDuration) {
          maxAllWaitingDuration = allWaitingDuration;
        }
      } else {
        allWaitingDuration = 0;
      }
    }
    for (const a of active) {
      if (a.phase === "waiting" && a.waitElapsed > maxWaitSingle) {
        maxWaitSingle = a.waitElapsed;
      }
    }
    const d = minActiveAgvDistance(fleet, engine);
    if (d < minSep) minSep = d;
  }

  assert.ok(
    minSep >= 34,
    `${label}: AGV overlap detected (min separation = ${minSep.toFixed(1)}px < 34px)`,
  );
  assert.ok(
    maxAllWaitingDuration <= 2.5,
    `${label}: global deadlock detected (all active AGVs waited ${maxAllWaitingDuration.toFixed(2)}s > 2.5s)`,
  );
}

test("API exports simulation engine and multi-obstacle geometry helpers", () => {
  assert.equal(typeof sim.createSimulationEngine, "function");
  assert.equal(typeof sim.snapPointToTrack, "function");
  assert.ok(Array.isArray(sim.PLACEABLE_EDGES) && sim.PLACEABLE_EDGES.length >= 25);
});

test("snapPointToTrack projects onto any track, respects margins, and guards AGV bodies", () => {
  assert.equal(typeof sim.createSimulationEngine, "function");
  const engine = sim.createSimulationEngine();
  // Snap near Top Track (TC <-> TR)
  const top = engine.snapPoint(770, 62);
  assert.equal(top.valid, true);
  assert.equal(top.y, 56);
  assert.ok(top.x >= 674 && top.x <= 868);

  // Snap near Store 1-2 corridor (x=886)
  const storeSnap = engine.snapPoint(892, 155);
  assert.equal(storeSnap.valid, true);
  assert.equal(storeSnap.x, 886);

  // Reject click far away from any track
  const offTrack = engine.snapPoint(396, 216); // Center of Paint Store box
  assert.equal(offTrack.valid, false);

  // Reject placement overlapping AGV-1 parked at bay1 (75, 120)
  const onAgv = engine.snapPoint(85, 120);
  assert.equal(onAgv.overlapsAgv, true);
  const res = engine.addObstacleAt(85, 120);
  assert.equal(res.added, false);
});

test("Store 1-3 corridor supports Pass-2 reverse entry from South when North access is blocked", () => {
  assert.equal(typeof sim.createSimulationEngine, "function");
  const engine = sim.createSimulationEngine();
  assert.equal(engine.addObstacleAt(886, 86).added, true); // Block TR <-> stStore1
  const path = sim.findShortestPath("TC", "stStore2", {
    ownerIndex: 0,
    blockedEdgePairs: engine.getBlockedPairSet(),
  });
  assert.ok(path, "Store 2 must remain reachable via Pass-2 reverse from MR_DOCK");
  assert.equal(path.usedReverse, true);
});

test("Mid-segment obstacle placed right ahead of moving AGV forces immediate turnaround", () => {
  assert.equal(typeof sim.createSimulationEngine, "function");
  const engine = sim.createSimulationEngine();
  engine.startAll();
  // Advance until AGV-1 is on stPickUp1 -> TC or TC -> TR
  for (let i = 0; i < 240; i++) engine.step(0.05);
  const agv1 = engine.getFleet()[0];
  const pos = engine.sampleAgv(agv1, 0);
  // Place obstacle 60px ahead of AGV-1 along its heading
  const targetX = pos.x + pos.ux * 60;
  const targetY = pos.y + pos.uy * 60;
  const placed = engine.addObstacleAt(targetX, targetY);
  if (placed.added) {
    for (let i = 0; i < 120; i++) engine.step(0.05);
    const afterPos = engine.sampleAgv(agv1, 0);
    const obsDist = Math.hypot(afterPos.x - placed.obstacle.x, afterPos.y - placed.obstacle.y);
    assert.ok(obsDist >= 25, "AGV-1 must not pass through newly placed obstacle");
    assert.notEqual(agv1.phase, "waiting", "AGV-1 should have turned around or rerouted, not stuck waiting");
  }
});

test("Multi-obstacle matrix (up to 6 obstacles) runs 120s with zero overlaps and zero global stalls", () => {
  assert.equal(typeof sim.createSimulationEngine, "function");
  const scenarios = [
    { name: "Top + Center Spine + Middle", pts: [[796, 56], [656, 200], [450, 266]] },
    { name: "Store North + Pack + Bottom", pts: [[886, 86], [1134, 220], [500, 492]] },
    { name: "Heavy 5-Obstacle Maze", pts: [[796, 56], [886, 156], [656, 110], [500, 266], [300, 492]] },
    { name: "6-Obstacle Cross Block", pts: [[520, 56], [1000, 56], [656, 272], [886, 238], [500, 492], [1010, 338]] },
  ];

  for (const sc of scenarios) {
    const engine = sim.createSimulationEngine();
    for (const [x, y] of sc.pts) {
      engine.addObstacleAt(x, y);
    }
    engine.startAll();
    runAndAssertHealthy(engine, 120, sc.name);
    const stats = engine.getStats();
    assert.ok(stats.totalTrips >= 1, `${sc.name}: fleet should complete trips instead of stalling`);
  }
});

test("Isolated station triggers mission skip or safe patrol and recovers when obstacle removed", () => {
  assert.equal(typeof sim.createSimulationEngine, "function");
  const engine = sim.createSimulationEngine();
  // Seal both sides of stPickUp1 (TL<->stPickUp1 and stPickUp1<->TC)
  assert.equal(engine.addObstacleAt(274, 56).added, true);
  assert.equal(engine.addObstacleAt(526, 56).added, true);
  engine.startAll();
  runAndAssertHealthy(engine, 60, "Isolated Pick Up 1");

  const agv1 = engine.getFleet()[0];
  assert.notEqual(agv1.phase, "waiting", "AGV-1 must keep moving via alternate mission/patrol when Pick Up 1 is sealed");

  // Clear obstacles and verify Pick Up 1 becomes usable again
  engine.clearObstacles();
  runAndAssertHealthy(engine, 60, "Recovered after clearing obstacles");
});

test("Maintenance requests + battery return + multiple obstacles avoid 3-way deadlock", () => {
  assert.equal(typeof sim.createSimulationEngine, "function");
  const engine = sim.createSimulationEngine();
  engine.addObstacleAt(796, 56);
  engine.addObstacleAt(656, 270);
  engine.startAll();
  for (let i = 0; i < 100; i++) engine.step(0.05);
  engine.requestMaintenance(0);
  engine.requestMaintenance(1);
  runAndAssertHealthy(engine, 40, "Dual Maintenance with obstacles");
  // Complete service on both
  for (let i = 0; i < 400; i++) engine.step(0.05);
  if (engine.getFleet()[0].phase === "service") engine.requestMaintenance(0);
  if (engine.getFleet()[1].phase === "service") engine.requestMaintenance(1);
  runAndAssertHealthy(engine, 50, "Exit Maintenance with obstacles");
});

test("Adversarial random 20-seed multi-obstacle stress test (4-7 obstacles) never freezes or overlaps", () => {
  // Deterministic PRNG so test is 100% reproducible
  let seed = 133742;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const operationalEdges = sim.PLACEABLE_EDGES.filter(
    (e) => !e.maintOnly && e.ownerIndex === null,
  );

  for (let trial = 0; trial < 20; trial++) {
    const engine = sim.createSimulationEngine();
    const targetCount = 4 + (trial % 4); // 4..7 obstacles
    let placed = 0;
    let attempts = 0;
    while (placed < targetCount && attempts < 50) {
      attempts++;
      const edge = operationalEdges[Math.floor(rand() * operationalEdges.length)];
      const t = 0.25 + rand() * 0.5;
      const x = edge.ax + (edge.bx - edge.ax) * t;
      const y = edge.ay + (edge.by - edge.ay) * t;
      if (engine.addObstacleAt(x, y).added) placed++;
    }

    engine.startAll();
    runAndAssertHealthy(engine, 90, `Random trial #${trial} (${placed} obstacles)`);

    // Verify every non-service AGV actually moved meaningfully during the 90s run
    const fleet = engine.getFleet();
    let totalProgress = 0;
    for (const a of fleet) {
      if (a.plan) totalProgress += a.plan.dist;
    }
    assert.ok(
      engine.getStats().totalTrips > 0 || totalProgress > 50,
      `Random trial #${trial}: fleet made zero trip/movement progress`,
    );
  }
});

test("Active obstacle placement mid-run across 3-AGV peak congestion never stalls", () => {
  const engine = sim.createSimulationEngine();
  engine.startAll();
  const dynamicDrops = [
    [12, [796, 56]],
    [22, [656, 200]],
    [32, [886, 86]],
    [42, [450, 266]],
    [55, [500, 492]],
    [70, "clear"],
  ];

  let nextIdx = 0;
  const dt = 0.05;
  let allWaiting = 0;
  let maxAllWaiting = 0;
  let minSep = Infinity;

  for (let step = 0; step < 1800; step++) {
    const t = step * dt;
    while (nextIdx < dynamicDrops.length && t >= dynamicDrops[nextIdx][0]) {
      const action = dynamicDrops[nextIdx][1];
      if (action === "clear") engine.clearObstacles();
      else engine.addObstacleAt(action[0], action[1]);
      nextIdx++;
    }
    engine.step(dt);
    const fleet = engine.getFleet();
    const active = fleet.filter((a) => (a.enabled || a.returning) && a.phase !== "service");
    if (active.length > 0 && active.every((a) => a.phase === "waiting")) {
      allWaiting += dt;
      if (allWaiting > maxAllWaiting) maxAllWaiting = allWaiting;
    } else {
      allWaiting = 0;
    }
    const d = minActiveAgvDistance(fleet, engine);
    if (d < minSep) minSep = d;
  }

  assert.ok(minSep >= 34, `Dynamic obstacle drops caused overlap (${minSep.toFixed(1)}px)`);
  assert.ok(maxAllWaiting <= 2.5, `Dynamic obstacle drops caused stall (${maxAllWaiting.toFixed(2)}s)`);
  assert.ok(engine.getStats().totalTrips >= 3, "Fleet should complete multiple trips across dynamic drops");
});

test("Randomized 40-seed dynamic mid-run add/remove stress test never stalls or overlaps", () => {
  let seed = 424242;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  for (let trial = 0; trial < 40; trial++) {
    const engine = sim.createSimulationEngine();
    engine.startAll();
    let allWaiting = 0;
    let maxAllWaiting = 0;
    let minSep = Infinity;

    for (let s = 0; s < 1600; s++) {
      if (s > 40 && s % 160 === 0) {
        if (engine.getObstacles().length >= 6 || rand() < 0.3) {
          const obs = engine.getObstacles();
          if (obs.length > 0) engine.removeObstacle(obs[Math.floor(rand() * obs.length)].id);
        } else {
          const edge = sim.PLACEABLE_EDGES[Math.floor(rand() * sim.PLACEABLE_EDGES.length)];
          const t = 0.2 + rand() * 0.6;
          engine.addObstacleAt(edge.ax + (edge.bx - edge.ax) * t, edge.ay + (edge.by - edge.ay) * t);
        }
      }
      engine.step(0.05);
      const fl = engine.getFleet();
      const ps = fl.map((a) => engine.sampleAgv(a, 0));
      const act = fl.filter((a) => a.enabled || a.returning);
      if (act.length > 0 && act.every((a) => a.phase === "waiting")) {
        allWaiting += 0.05;
        if (allWaiting > maxAllWaiting) maxAllWaiting = allWaiting;
      } else {
        allWaiting = 0;
      }
      for (let i = 0; i < 3; i++) {
        for (let j = i + 1; j < 3; j++) {
          if (!fl[i].plan && !fl[j].plan) continue;
          const d = Math.hypot(ps[i].x - ps[j].x, ps[i].y - ps[j].y);
          if (d < minSep) minSep = d;
        }
      }
    }

    assert.ok(minSep >= 34, `Dynamic trial #${trial} overlap (${minSep.toFixed(1)}px)`);
    assert.ok(maxAllWaiting <= 2.5, `Dynamic trial #${trial} stall (${maxAllWaiting.toFixed(2)}s)`);
  }
});
