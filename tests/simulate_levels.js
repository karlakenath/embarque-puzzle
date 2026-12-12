/**
 * Simulação automatizada das Fases 1 a 50 usando APENAS as 4 vagas padrão
 * (zero power-ups, zero vaga VIP, zero vagas extras +).
 */
require('../src/constants.js');
require('../src/levelGenerator.js');

const { LevelGenerator, doesVehicleBlock, isGarageSpawnClear } = globalThis.LastCall;

function degToRad(d) {
  return (d * Math.PI) / 180;
}

function getCorners(cx, cy, hl, hw, rad) {
  const fx = Math.cos(rad), fy = Math.sin(rad);
  const rx = -fy, ry = fx;
  return [
    { x: cx + fx * hl + rx * hw, y: cy + fy * hl + ry * hw },
    { x: cx + fx * hl - rx * hw, y: cy + fy * hl - ry * hw },
    { x: cx - fx * hl - rx * hw, y: cy - fy * hl - ry * hw },
    { x: cx - fx * hl + rx * hw, y: cy - fy * hl + ry * hw },
  ];
}

function project(corners, ax, ay) {
  let min = Infinity, max = -Infinity;
  for (const c of corners) {
    const p = c.x * ax + c.y * ay;
    if (p < min) min = p;
    if (p > max) max = p;
  }
  return [min, max];
}

function visualObbOverlap(a, b) {
  const radA = degToRad(a.angle || 0);
  const radB = degToRad(b.angle || 0);
  const cA = getCorners(a.x, a.y, (a.length || a.size) * 0.5, (a.width || a.size) * 0.5, radA);
  const cB = getCorners(b.x, b.y, (b.length || b.size) * 0.5, (b.width || b.size) * 0.5, radB);
  const axes = [
    [Math.cos(radA), Math.sin(radA)],
    [-Math.sin(radA), Math.cos(radA)],
    [Math.cos(radB), Math.sin(radB)],
    [-Math.sin(radB), Math.cos(radB)],
  ];
  for (const [ax, ay] of axes) {
    const [minA, maxA] = project(cA, ax, ay);
    const [minB, maxB] = project(cB, ax, ay);
    if (maxA <= minB + 1e-4 || maxB <= minA + 1e-4) return false;
  }
  return true;
}

function simulateLevel4SlotsOnly(level) {
  const { vehicles, garages = [], passengerQueue, solutionOrder } = level;

  // 1. Checagem rigorosa de 0 sobreposições visuais entre veículos iniciais e garagens
  let overlaps = 0;
  for (let i = 0; i < vehicles.length; i++) {
    for (let j = i + 1; j < vehicles.length; j++) {
      if (visualObbOverlap(vehicles[i], vehicles[j])) overlaps++;
    }
    for (const g of garages) {
      if (visualObbOverlap(vehicles[i], g)) overlaps++;
    }
  }

  // 2. Simulação estrita usando APENAS 4 vagas padrão (0 power-ups, 0 VIP, 0 vagas +)
  const activeMap = new Map(vehicles.map((v) => [v.id, v]));
  const gQueues = garages.map((g) => ({ garage: g, queue: [...g.hiddenVehicles] }));

  const spawnReady = () => {
    const arr = Array.from(activeMap.values());
    for (const gq of gQueues) {
      if (gq.queue.length > 0 && isGarageSpawnClear(gq.garage, arr)) {
        const nextV = gq.queue.shift();
        activeMap.set(nextV.id, nextV);
        arr.push(nextV);
      }
    }
  };

  const dock = [];
  let maxDockUsed = 0;
  let moves = 0;
  let qIdx = 0;

  const drainDock = () => {
    let progressed = true;
    while (progressed && qIdx < passengerQueue.length) {
      progressed = false;
      const nextColor = passengerQueue[qIdx];
      const match = dock.find((d) => d.color === nextColor && d.remaining > 0);
      if (match) {
        match.remaining--;
        qIdx++;
        progressed = true;
        if (match.remaining === 0) {
          dock.splice(dock.indexOf(match), 1);
        }
      }
    }
  };

  spawnReady();

  for (const vId of solutionOrder) {
    spawnReady();
    drainDock();
    if (dock.length >= 4) {
      return { ok: false, overlaps, moves, maxDockUsed, reason: 'Doca excedeu 4 vagas' };
    }
    const v = activeMap.get(vId);
    if (!v) {
      return { ok: false, overlaps, moves, maxDockUsed, reason: `Veículo ${vId} indisponível` };
    }
    for (const other of activeMap.values()) {
      if (other.id !== vId && doesVehicleBlock(v, other)) {
        return { ok: false, overlaps, moves, maxDockUsed, reason: `Bloqueado por ${other.id}` };
      }
    }
    for (const g of garages) {
      if (doesVehicleBlock(v, g)) {
        return { ok: false, overlaps, moves, maxDockUsed, reason: `Bloqueado por garagem ${g.id}` };
      }
    }
    activeMap.delete(vId);
    moves++;
    dock.push({ id: v.id, color: v.color, remaining: v.capacity });
    if (dock.length > maxDockUsed) maxDockUsed = dock.length;
    drainDock();
    spawnReady();
  }

  drainDock();

  const hiddenLeft = gQueues.some((gq) => gq.queue.length > 0);
  const solved = qIdx === passengerQueue.length && dock.length === 0 && activeMap.size === 0 && !hiddenLeft;

  return {
    ok: solved && overlaps === 0,
    overlaps,
    moves,
    maxDockUsed,
    reason: !solved ? 'Não esvaziou completamente' : overlaps > 0 ? `${overlaps} sobreposições` : 'OK',
  };
}

// Executa simulação completa das Fases 1 a 50
const results = [];
let solvedCount = 0;
let totalOverlaps = 0;

for (let lv = 1; lv <= 50; lv++) {
  const t0 = performance.now();
  const level = LevelGenerator.generateLevel(lv);
  const genMs = performance.now() - t0;
  const sim = simulateLevel4SlotsOnly(level);

  if (sim.ok) solvedCount++;
  totalOverlaps += sim.overlaps;

  results.push({
    level: lv,
    ok: sim.ok,
    reason: sim.reason,
    overlaps: sim.overlaps,
    moves: sim.moves,
    maxDockUsed: sim.maxDockUsed,
    colors: level.meta.colorCount,
    diagPct: Math.round(level.meta.diagonalRatio * 100),
    garages: level.meta.garageCount,
    keys: level.meta.keyVehicleCount,
    passengers: level.meta.totalPassengers,
    genMs,
  });

  if (!sim.ok) {
    console.error(`[FALHA] Fase ${lv}: ${sim.reason}`);
  }
}

console.log('========================================================================');
console.log('  SIMULAÇÃO AUTOMATIZADA — FASES 1 A 50 (APENAS 4 VAGAS PADRÃO)');
console.log('========================================================================');
console.log(`  Taxa de Solvência:   ${solvedCount}/50 (${((solvedCount / 50) * 100).toFixed(1)}%)`);
console.log(`  Sobreposições OBB:   ${totalOverlaps}`);
console.log('------------------------------------------------------------------------');
console.log('  Faixa      | Movs Médios | Cores | Diag 45° | Garagens | Chaves | Tempo');
console.log('------------------------------------------------------------------------');

const bands = [
  [1, 10],
  [11, 20],
  [21, 30],
  [31, 40],
  [41, 50],
];

for (const [start, end] of bands) {
  const slice = results.filter((r) => r.level >= start && r.level <= end);
  const avg = (fn) => slice.reduce((s, r) => s + fn(r), 0) / slice.length;
  const label = `Fases ${String(start).padStart(2)}-${String(end).padStart(2)}`;
  console.log(
    `  ${label} | ${avg((r) => r.moves).toFixed(1).padStart(11)} | ${avg((r) => r.colors).toFixed(1).padStart(5)} | ${(avg((r) => r.diagPct).toFixed(0) + '%').padStart(8)} | ${avg((r) => r.garages).toFixed(1).padStart(8)} | ${avg((r) => r.keys).toFixed(1).padStart(6)} | ${avg((r) => r.genMs).toFixed(1).padStart(4)}ms`
  );
}

console.log('------------------------------------------------------------------------');
const overallMoves = results.reduce((s, r) => s + r.moves, 0) / results.length;
const lv1 = results[0];
const lv10 = results[9];
const lv50 = results[49];
console.log(`  Média geral de movimentos (1–50): ${overallMoves.toFixed(1)} movimentos/fase`);
console.log(`  Progressão: Fase 1 (${lv1.moves} movs) -> Fase 10 (${lv10.moves} movs) -> Fase 50 (${lv50.moves} movs)`);
console.log('========================================================================');

if (solvedCount !== 50 || totalOverlaps > 0) {
  process.exit(1);
}
