(function (LC) {
  const {
    COLOR_KEYS,
    VEHICLE_TYPES,
    ORTHOGONAL_ANGLES,
    DIAGONAL_ANGLES,
  } = LC;

  const GARAGE_SIZE = 1.18;

  /**
   * PRNG determinístico (Mulberry32) para reprodutibilidade por número da fase
   */
  function createRng(seed) {
    let a = seed >>> 0;
    return function rng() {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function degToRad(deg) {
    return (deg * Math.PI) / 180;
  }

  function getOBBCorners(cx, cy, halfLen, halfWid, rad) {
    const fx = Math.cos(rad);
    const fy = Math.sin(rad);
    const rx = -fy;
    const ry = fx;

    const flx = fx * halfLen;
    const fly = fy * halfLen;
    const rwx = rx * halfWid;
    const rwy = ry * halfWid;

    return [
      { x: cx + flx + rwx, y: cy + fly + rwy },
      { x: cx + flx - rwx, y: cy + fly - rwy },
      { x: cx - flx - rwx, y: cy - fly - rwy },
      { x: cx - flx + rwx, y: cy - fly + rwy },
    ];
  }

  function projectPolygon(corners, ax, ay) {
    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < 4; i++) {
      const p = corners[i].x * ax + corners[i].y * ay;
      if (p < min) min = p;
      if (p > max) max = p;
    }
    return [min, max];
  }

  function obbIntersects(a, b) {
    const cA = getOBBCorners(a.x, a.y, a.hl, a.hw, a.rad);
    const cB = getOBBCorners(b.x, b.y, b.hl, b.hw, b.rad);

    const axes = [
      [Math.cos(a.rad), Math.sin(a.rad)],
      [-Math.sin(a.rad), Math.cos(a.rad)],
      [Math.cos(b.rad), Math.sin(b.rad)],
      [-Math.sin(b.rad), Math.cos(b.rad)],
    ];

    for (let i = 0; i < 4; i++) {
      const [ax, ay] = axes[i];
      const [minA, maxA] = projectPolygon(cA, ax, ay);
      const [minB, maxB] = projectPolygon(cB, ax, ay);
      if (maxA <= minB || maxB <= minA) {
        return false;
      }
    }
    return true;
  }

  function fitsInLot(x, y, hl, hw, rad, lotW, lotH, margin = 0.25) {
    const corners = getOBBCorners(x, y, hl, hw, rad);
    for (let i = 0; i < 4; i++) {
      const c = corners[i];
      if (c.x < margin || c.x > lotW - margin || c.y < margin || c.y > lotH - margin) {
        return false;
      }
    }
    return true;
  }

  // Tolerância física de colisão alinhada fielmente à largura visual (0.90) para evitar raspões injustos em 45°
  const HITBOX_LEN_FACTOR = 0.45; // corresponde ao corpo visual
  const HITBOX_WID_FACTOR = 0.44; // corresponde fielmente à largura visual
  const RAY_WID_FACTOR = 0.42;    // corredor de saída fiel à largura real do veículo

  /**
   * Verifica se o OBB estático ou veículo B bloqueia a trajetória retilínea de saída de A.
   * Funciona tanto para veículos quanto para blocos de garagem (com width/length/angle).
   */
  function doesVehicleBlock(vehicleA, obstacleB, sweepDist = 30) {
    const radA = degToRad(vehicleA.angle);
    const fx = Math.cos(radA);
    const fy = Math.sin(radA);

    const halfLenA = vehicleA.length * HITBOX_LEN_FACTOR;
    const halfWidA = vehicleA.width * RAY_WID_FACTOR;

    const rayOBB = {
      x: vehicleA.x + fx * (halfLenA + sweepDist * 0.5 + 0.05),
      y: vehicleA.y + fy * (halfLenA + sweepDist * 0.5 + 0.05),
      hl: sweepDist * 0.5,
      hw: halfWidA,
      rad: radA,
    };

    const obbB = {
      x: obstacleB.x,
      y: obstacleB.y,
      hl: (obstacleB.length || obstacleB.size || GARAGE_SIZE) * HITBOX_LEN_FACTOR,
      hw: (obstacleB.width || obstacleB.size || GARAGE_SIZE) * HITBOX_WID_FACTOR,
      rad: degToRad(obstacleB.angle || 0),
    };

    return obbIntersects(rayOBB, obbB);
  }

  /**
   * Verifica se a zona de spawn de uma garagem está livre de veículos presentes
   */
  function isGarageSpawnClear(garage, activeVehicles) {
    const spawnOBB = {
      x: garage.spawnX,
      y: garage.spawnY,
      hl: garage.spawnLen * 0.48,
      hw: garage.spawnWid * 0.48,
      rad: degToRad(garage.angle),
    };

    for (let i = 0; i < activeVehicles.length; i++) {
      const v = activeVehicles[i];
      if (v.state && v.state !== 'parked' && v.state !== 'spawning') continue;
      const vOBB = {
        x: v.x,
        y: v.y,
        hl: v.length * 0.48,
        hw: v.width * 0.48,
        rad: degToRad(v.angle),
      };
      if (obbIntersects(spawnOBB, vOBB)) {
        return false;
      }
    }
    return true;
  }

  /**
   * Raycast OBB exato até a borda do pátio:
   * Verifica tanto veículos estacionados quanto blocos estáticos de garagem.
   */
  function findFirstBlocker(vehicleA, parkedVehicles, garages = []) {
    const radA = degToRad(vehicleA.angle);
    const fx = Math.cos(radA);
    const fy = Math.sin(radA);
    const hlA = vehicleA.length * HITBOX_LEN_FACTOR;
    const hwA = vehicleA.width * RAY_WID_FACTOR;

    let closest = null;
    let bestDist = Infinity;

    const testObstacle = (obs, isGarage) => {
      if (!doesVehicleBlock(vehicleA, obs)) return;

      const obbB = {
        x: obs.x,
        y: obs.y,
        hl: (obs.length || obs.size || GARAGE_SIZE) * HITBOX_LEN_FACTOR,
        hw: (obs.width || obs.size || GARAGE_SIZE) * HITBOX_WID_FACTOR,
        rad: degToRad(obs.angle || 0),
      };

      const centerDist = Math.hypot(obs.x - vehicleA.x, obs.y - vehicleA.y);
      let lo = 0;
      let hi = Math.max(0.2, centerDist + 1.0);

      for (let iter = 0; iter < 11; iter++) {
        const mid = (lo + hi) * 0.5;
        const testA = {
          x: vehicleA.x + fx * mid,
          y: vehicleA.y + fy * mid,
          hl: hlA,
          hw: hwA,
          rad: radA,
        };
        if (obbIntersects(testA, obbB)) {
          hi = mid;
        } else {
          lo = mid;
        }
      }

      if (lo < bestDist) {
        bestDist = lo;
        closest = {
          blocker: isGarage ? null : obs,
          garageBlocker: isGarage ? obs : null,
          hitDist: Math.max(0.05, lo),
          contactX: vehicleA.x + fx * (lo + hlA),
          contactY: vehicleA.y + fy * (lo + hlA),
        };
      }
    };

    for (let i = 0; i < parkedVehicles.length; i++) {
      const other = parkedVehicles[i];
      if (other.id === vehicleA.id || (other.state !== 'parked' && other.state !== 'spawning')) continue;
      testObstacle(other, false);
    }

    for (let i = 0; i < garages.length; i++) {
      testObstacle(garages[i], true);
    }

    return closest;
  }

  function wouldCreateCycle(adj, blockedBy, blocks) {
    if (blockedBy.length === 0 || blocks.length === 0) return false;
    const targetSet = new Set(blockedBy);
    const visited = new Set();
    const stack = [...blocks];

    while (stack.length > 0) {
      const curr = stack.pop();
      if (targetSet.has(curr)) return true;
      if (visited.has(curr)) continue;
      visited.add(curr);
      const nexts = adj.get(curr);
      if (nexts) {
        for (let i = 0; i < nexts.length; i++) {
          if (!visited.has(nexts[i])) stack.push(nexts[i]);
        }
      }
    }
    return false;
  }

  function getDifficultyProfile(levelNumber) {
    const lv = Math.max(1, Math.floor(levelNumber));
    const t = Math.min(1, (lv - 1) / 22);

    const vehicleCount = Math.min(50, Math.round(14 + (lv - 1) * 1.65));

    let activeColorCount = 4;
    if (lv >= 15) activeColorCount = 8;
    else if (lv >= 10) activeColorCount = 7;
    else if (lv >= 6) activeColorCount = 6;
    else if (lv >= 3) activeColorCount = 5;

    const diagonalRatio = Math.min(0.56, 0.14 + t * 0.42);
    const fragmentation = Math.min(0.88, 0.22 + t * 0.66);
    const targetDockPressure = lv === 1 ? 2 : lv <= 3 ? 3 : 4;
    const busRatio = Math.min(0.24, 0.12 + t * 0.12);
    const vanRatio = Math.min(0.36, 0.26 + t * 0.10);

    // Garagens Spawners ativadas a partir da fase 5 para profundidade tática adulta
    let garageCount = 0;
    let garageCapacity = 0;
    if (lv >= 16) {
      garageCount = 3;
      garageCapacity = 3;
    } else if (lv >= 10) {
      garageCount = 2;
      garageCapacity = 3;
    } else if (lv >= 7) {
      garageCount = 2;
      garageCapacity = 2;
    } else if (lv >= 5) {
      garageCount = 1;
      garageCapacity = 2;
    }

    // Veículos-Chave a partir da fase 3 (1 a 3 veículos nas camadas mais bloqueadas)
    let keyVehicleCount = 0;
    if (lv >= 11) keyVehicleCount = 3;
    else if (lv >= 6) keyVehicleCount = 2;
    else if (lv >= 3) keyVehicleCount = 1;

    return {
      levelNumber: lv,
      vehicleCount,
      activeColorCount,
      diagonalRatio,
      fragmentation,
      targetDockPressure,
      busRatio,
      vanRatio,
      garageCount,
      garageCapacity,
      keyVehicleCount,
    };
  }

  /**
   * Simula a extração completa incluindo o spawn automático das garagens
   */
  function computeExtractionOrderWithGarages(initialVehicles, garages, rng) {
    const active = initialVehicles.map((v) => ({ ...v }));
    const garageQueues = garages.map((g) => ({
      garage: g,
      queue: g.hiddenVehicles.map((hv) => ({ ...hv })),
    }));
    const order = [];

    const totalExpected =
      initialVehicles.length +
      garages.reduce((sum, g) => sum + g.hiddenVehicles.length, 0);

    const trySpawnGarages = () => {
      for (const gq of garageQueues) {
        if (gq.queue.length === 0) continue;
        if (isGarageSpawnClear(gq.garage, active)) {
          const nextV = gq.queue.shift();
          active.push(nextV);
        }
      }
    };

    trySpawnGarages();

    let safety = 0;
    while (order.length < totalExpected && safety < totalExpected * 4) {
      safety++;
      trySpawnGarages();

      const unblocked = [];
      for (const v of active) {
        let blocked = false;
        for (const other of active) {
          if (other.id === v.id) continue;
          if (doesVehicleBlock(v, other)) {
            blocked = true;
            break;
          }
        }
        if (!blocked) {
          for (const g of garages) {
            if (doesVehicleBlock(v, g)) {
              blocked = true;
              break;
            }
          }
        }
        if (!blocked) unblocked.push(v);
      }

      if (unblocked.length === 0) {
        return null;
      }

      const chosen = unblocked[Math.floor(rng() * unblocked.length)];
      order.push(chosen);
      const idx = active.findIndex((a) => a.id === chosen.id);
      if (idx >= 0) active.splice(idx, 1);
    }

    return order.length === totalExpected ? order : null;
  }

  function buildSolvablePassengerQueue(extractionOrder, fragmentation, targetDockPressure, rng) {
    const MAX_STANDARD_SLOTS = 4;
    const desiredDockFill = Math.min(MAX_STANDARD_SLOTS, Math.max(2, targetDockPressure));

    const dock = [];
    const queue = [];
    let nextIdx = 0;
    let lastColor = null;

    while (nextIdx < extractionOrder.length || dock.length > 0) {
      while (dock.length < desiredDockFill && nextIdx < extractionOrder.length) {
        const v = extractionOrder[nextIdx++];
        dock.push({
          vehicleId: v.id,
          color: v.color,
          remaining: v.capacity,
        });
      }

      if (dock.length === 0) break;

      const colorsInDock = [...new Set(dock.map((d) => d.color))];

      let candidateColors = colorsInDock;
      if (colorsInDock.length > 1 && lastColor && rng() < 0.35 + fragmentation * 0.6) {
        candidateColors = colorsInDock.filter((c) => c !== lastColor);
      }

      const chosenColor = candidateColors[Math.floor(rng() * candidateColors.length)];
      const matchingSlots = dock.filter((d) => d.color === chosenColor);
      const totalAvail = matchingSlots.reduce((sum, s) => sum + s.remaining, 0);

      let burst;
      if (colorsInDock.length === 1 && nextIdx >= extractionOrder.length) {
        burst = totalAvail;
      } else {
        const minBurst = fragmentation > 0.65 ? 2 : 3;
        const maxBurst = Math.max(minBurst, Math.round(7 - fragmentation * 4.5));
        burst = Math.min(totalAvail, minBurst + Math.floor(rng() * (maxBurst - minBurst + 1)));

        if (totalAvail - burst === 1 && rng() > fragmentation) {
          burst = totalAvail;
        }
      }

      burst = Math.max(1, Math.min(totalAvail, burst));

      let toConsume = burst;
      for (let i = 0; i < matchingSlots.length && toConsume > 0; i++) {
        const slot = matchingSlots[i];
        const take = Math.min(slot.remaining, toConsume);
        slot.remaining -= take;
        toConsume -= take;
      }

      for (let i = 0; i < burst; i++) {
        queue.push(chosenColor);
      }
      lastColor = chosenColor;

      for (let i = dock.length - 1; i >= 0; i--) {
        if (dock[i].remaining <= 0) {
          dock.splice(i, 1);
        }
      }
    }

    return queue;
  }

  /**
   * Verificador independente de solucionabilidade (inclui veículos ocultos das garagens!)
   */
  function verifyLevelSolvable(level) {
    const { vehicles, garages = [], passengerQueue, solutionOrder } = level;

    // 1. Junta todos os veículos (iniciais + ocultos das garagens)
    const allVehicles = [...vehicles];
    for (const g of garages) {
      for (const hv of g.hiddenVehicles) {
        allVehicles.push(hv);
      }
    }

    // Verifica contagem exata de assentos por cor
    const seatCounts = {};
    for (const v of allVehicles) {
      seatCounts[v.color] = (seatCounts[v.color] || 0) + v.capacity;
    }
    const passCounts = {};
    for (const c of passengerQueue) {
      passCounts[c] = (passCounts[c] || 0) + 1;
    }
    for (const color of Object.keys(seatCounts)) {
      if (seatCounts[color] !== passCounts[color]) {
        return { ok: false, reason: `Descompasso de passageiros na cor ${color}` };
      }
    }
    if (Object.keys(seatCounts).length !== Object.keys(passCounts).length) {
      return { ok: false, reason: 'Conjunto de cores divergente' };
    }

    // 2. Replay completo simulando pátio + garagens spawners + doca de 4 vagas
    const activeMap = new Map(vehicles.map((v) => [v.id, v]));
    const gQueues = garages.map((g) => ({
      garage: g,
      queue: [...g.hiddenVehicles],
    }));

    const spawnReady = () => {
      const activeArr = Array.from(activeMap.values());
      for (const gq of gQueues) {
        if (gq.queue.length === 0) continue;
        if (isGarageSpawnClear(gq.garage, activeArr)) {
          const nextV = gq.queue.shift();
          activeMap.set(nextV.id, nextV);
          activeArr.push(nextV);
        }
      }
    };

    const dock = [];
    let qIdx = 0;
    let sIdx = 0;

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

    while (sIdx < solutionOrder.length) {
      spawnReady();
      drainDock();
      if (dock.length >= 4) {
        return { ok: false, reason: 'Doca excedeu 4 vagas durante replay' };
      }
      const vId = solutionOrder[sIdx++];
      const v = activeMap.get(vId);
      if (!v) {
        return { ok: false, reason: `Veículo ${vId} não está disponível no pátio` };
      }
      for (const other of activeMap.values()) {
        if (other.id === vId) continue;
        if (doesVehicleBlock(v, other)) {
          return { ok: false, reason: `Veículo ${vId} bloqueado por ${other.id}` };
        }
      }
      for (const g of garages) {
        if (doesVehicleBlock(v, g)) {
          return { ok: false, reason: `Veículo ${vId} bloqueado por garagem ${g.id}` };
        }
      }
      activeMap.delete(vId);
      dock.push({ id: v.id, color: v.color, remaining: v.capacity });
      drainDock();
      spawnReady();
    }

    drainDock();

    const anyHiddenLeft = gQueues.some((gq) => gq.queue.length > 0);
    if (qIdx !== passengerQueue.length || dock.length !== 0 || activeMap.size !== 0 || anyHiddenLeft) {
      return { ok: false, reason: 'Replay não esvaziou fila/doca/garagens completamente' };
    }

    return { ok: true };
  }

  function tryBuildLevel(profile, rng, attempt, spaciousFallback = false) {
    const {
      levelNumber,
      vehicleCount,
      activeColorCount,
      diagonalRatio,
      fragmentation,
      targetDockPressure,
      busRatio,
      vanRatio,
      garageCount,
      garageCapacity,
    } = profile;

    const totalHiddenTarget = garageCount * garageCapacity;
    const initialVehicleCount = Math.max(8, vehicleCount - totalHiddenTarget);

    const densityScale = spaciousFallback ? 1.32 : 1.06 + attempt * 0.045;
    const effectiveCount = initialVehicleCount + garageCount * 2.2;
    const lotW = Math.round((8.8 + Math.sqrt(effectiveCount) * 1.62) * densityScale * 10) / 10;
    const lotH = Math.round(lotW * 1.04 * 10) / 10;

    const placed = [];
    const garages = [];
    const adj = new Map(); // DAG nodes: numeric vehicle ids + string 'g_<idx>' para zonas de spawn
    const padding = 0.36; // margem de respiro ampliada para corredores visivelmente claros
    const step = 0.6;
    let nextVehicleId = 0;

    // 1. Posiciona as Garagens Spawners primeiro (em níveis >= 5)
    for (let gIdx = 0; gIdx < garageCount; gIdx++) {
      const hiddenType = rng() < 0.35 ? 'van' : 'car';
      const spawnSpec = VEHICLE_TYPES[hiddenType];
      let placedGarage = null;

      for (let t = 0; t < 120; t++) {
        const angle = ORTHOGONAL_ANGLES[Math.floor(rng() * ORTHOGONAL_ANGLES.length)];
        const rad = degToRad(angle);

        // Posiciona no interior do pátio (longe demais das bordas para caber o spawn na frente)
        const margin = 1.6;
        const gx = margin + rng() * Math.max(0.5, lotW - margin * 2);
        const gy = margin + rng() * Math.max(0.5, lotH - margin * 2);

        const spawnOffset = GARAGE_SIZE * 0.5 + spawnSpec.length * 0.5 + 0.18;
        const sx = gx + Math.cos(rad) * spawnOffset;
        const sy = gy + Math.sin(rad) * spawnOffset;

        if (!fitsInLot(gx, gy, GARAGE_SIZE * 0.5, GARAGE_SIZE * 0.5, rad, lotW, lotH, 0.55)) continue;
        if (!fitsInLot(sx, sy, spawnSpec.length * 0.5, spawnSpec.width * 0.5, rad, lotW, lotH, 0.45)) continue;

        const gOBB = { x: gx, y: gy, hl: GARAGE_SIZE * 0.5 + 0.16, hw: GARAGE_SIZE * 0.5 + 0.16, rad };
        const sOBB = { x: sx, y: sy, hl: spawnSpec.length * 0.5 + 0.16, hw: spawnSpec.width * 0.5 + 0.16, rad };
        const spawnProxy = {
          x: sx,
          y: sy,
          length: spawnSpec.length,
          width: spawnSpec.width,
          angle,
        };

        let conflict = false;
        for (const otherG of garages) {
          const ogOBB = {
            x: otherG.x,
            y: otherG.y,
            hl: GARAGE_SIZE * 0.5 + 0.16,
            hw: GARAGE_SIZE * 0.5 + 0.16,
            rad: degToRad(otherG.angle),
          };
          const osOBB = {
            x: otherG.spawnX,
            y: otherG.spawnY,
            hl: otherG.spawnLen * 0.5 + 0.16,
            hw: otherG.spawnWid * 0.5 + 0.16,
            rad: degToRad(otherG.angle),
          };
          const otherSpawnProxy = {
            x: otherG.spawnX,
            y: otherG.spawnY,
            length: otherG.spawnLen,
            width: otherG.spawnWid,
            angle: otherG.angle,
          };

          if (
            obbIntersects(gOBB, ogOBB) ||
            obbIntersects(gOBB, osOBB) ||
            obbIntersects(sOBB, ogOBB) ||
            obbIntersects(sOBB, osOBB) ||
            doesVehicleBlock(spawnProxy, otherG) ||
            doesVehicleBlock(otherSpawnProxy, { x: gx, y: gy, size: GARAGE_SIZE, angle })
          ) {
            conflict = true;
            break;
          }
        }
        if (conflict) continue;

        // Verifica ciclo entre zonas de spawn de múltiplas garagens
        const gNodeId = `g_${gIdx}`;
        const blockedBy = [];
        const blocks = [];
        for (const otherG of garages) {
          const otherSpawnProxy = {
            x: otherG.spawnX,
            y: otherG.spawnY,
            length: otherG.spawnLen,
            width: otherG.spawnWid,
            angle: otherG.angle,
          };
          if (doesVehicleBlock(spawnProxy, otherSpawnProxy)) blockedBy.push(otherG.nodeId);
          if (doesVehicleBlock(otherSpawnProxy, spawnProxy)) blocks.push(otherG.nodeId);
        }
        if (wouldCreateCycle(adj, blockedBy, blocks)) continue;

        // Cria a fila oculta de veículos dentro desta garagem
        const hiddenVehicles = [];
        for (let k = 0; k < garageCapacity; k++) {
          hiddenVehicles.push({
            id: nextVehicleId++,
            type: hiddenType,
            capacity: spawnSpec.capacity,
            width: spawnSpec.width,
            length: spawnSpec.length,
            height: spawnSpec.height,
            x: sx,
            y: sy,
            angle,
            fromGarageId: gIdx,
          });
        }

        placedGarage = {
          id: gIdx,
          nodeId: gNodeId,
          x: gx,
          y: gy,
          size: GARAGE_SIZE,
          width: GARAGE_SIZE,
          length: GARAGE_SIZE,
          angle,
          spawnX: sx,
          spawnY: sy,
          spawnLen: spawnSpec.length,
          spawnWid: spawnSpec.width,
          hiddenVehicles,
        };

        garages.push(placedGarage);
        adj.set(gNodeId, [...blocks]);
        for (const bId of blockedBy) {
          adj.get(bId).push(gNodeId);
        }
        break;
      }

      if (!placedGarage) return null;
    }

    // 2. Define tipos dos veículos iniciais do pátio
    const typesToPlace = [];
    const busCount = Math.max(1, Math.round(initialVehicleCount * busRatio));
    const vanCount = Math.max(2, Math.round(initialVehicleCount * vanRatio));
    const carCount = Math.max(1, initialVehicleCount - busCount - vanCount);

    for (let i = 0; i < busCount; i++) typesToPlace.push('bus');
    for (let i = 0; i < vanCount; i++) typesToPlace.push('van');
    for (let i = 0; i < carCount; i++) typesToPlace.push('car');

    const diagTarget = Math.round(typesToPlace.length * diagonalRatio);
    const diagFlags = typesToPlace.map((_, idx) => idx < diagTarget);
    for (let i = diagFlags.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [diagFlags[i], diagFlags[j]] = [diagFlags[j], diagFlags[i]];
    }

    // 3. Posiciona os veículos iniciais respeitando garagens e DAG acíclico
    for (let idx = 0; idx < typesToPlace.length; idx++) {
      const typeKey = typesToPlace[idx];
      const spec = VEHICLE_TYPES[typeKey];
      const isDiag = diagFlags[idx];
      const anglePool = isDiag ? DIAGONAL_ANGLES : ORTHOGONAL_ANGLES;

      // Para os primeiros carros quando há garagens, tenta colocar 1 veículo na boca de cada garagem
      // para que ela comece bloqueada e revele o veículo oculto assim que o jogador liberar a frente!
      const targetGarage =
        idx < garages.length && typeKey === 'car' ? garages[idx] : null;

      let bestCandidate = null;
      let bestScore = -Infinity;

      const maxTries = 140;
      for (let t = 0; t < maxTries; t++) {
        let angle, x, y;

        if (targetGarage && t < 6) {
          // Coloca bem na frente da saída da garagem (apontando para fora ou perpendicular)
          const perpAngles = [
            targetGarage.angle,
            (targetGarage.angle + 90) % 360,
            (targetGarage.angle + 270) % 360,
          ];
          angle = perpAngles[t % perpAngles.length];
          x = targetGarage.spawnX;
          y = targetGarage.spawnY;
        } else {
          angle = anglePool[Math.floor(rng() * anglePool.length)];
          if (t < 95) {
            const cols = Math.max(1, Math.floor((lotW - 1.2) / step));
            const rows = Math.max(1, Math.floor((lotH - 1.2) / step));
            x = 0.6 + Math.floor(rng() * cols) * step;
            y = 0.6 + Math.floor(rng() * rows) * step;
          } else {
            x = 0.6 + rng() * (lotW - 1.2);
            y = 0.6 + rng() * (lotH - 1.2);
          }
        }

        const rad = degToRad(angle);
        const hl = spec.length * 0.5;
        const hw = spec.width * 0.5;

        if (!fitsInLot(x, y, hl, hw, rad, lotW, lotH, 0.35)) continue;

        const candOBB = { x, y, hl: hl + padding * 0.5, hw: hw + padding * 0.5, rad };

        // Não pode sobrepor nenhum bloco físico de garagem
        let overlaps = false;
        for (let i = 0; i < garages.length; i++) {
          const g = garages[i];
          const gOBB = {
            x: g.x,
            y: g.y,
            hl: GARAGE_SIZE * 0.5 + padding * 0.5,
            hw: GARAGE_SIZE * 0.5 + padding * 0.5,
            rad: degToRad(g.angle),
          };
          if (obbIntersects(candOBB, gOBB)) {
            overlaps = true;
            break;
          }
        }
        if (overlaps) continue;

        // Não pode sobrepor veículos já colocados
        for (let i = 0; i < placed.length; i++) {
          const p = placed[i];
          const dx = x - p.x;
          const dy = y - p.y;
          const maxR = hl + p.length * 0.5 + padding + 0.5;
          if (dx * dx + dy * dy > maxR * maxR) continue;

          const pOBB = {
            x: p.x,
            y: p.y,
            hl: p.length * 0.5 + padding * 0.5,
            hw: p.width * 0.5 + padding * 0.5,
            rad: degToRad(p.angle),
          };
          if (obbIntersects(candOBB, pOBB)) {
            overlaps = true;
            break;
          }
        }
        if (overlaps) continue;

        const candVehicle = {
          id: nextVehicleId,
          type: typeKey,
          capacity: spec.capacity,
          width: spec.width,
          length: spec.length,
          height: spec.height,
          x,
          y,
          angle,
        };

        // Nenhum veículo pode ter sua saída bloqueada permanentemente por um bloco de garagem
        let hitStaticGarage = false;
        for (let i = 0; i < garages.length; i++) {
          if (doesVehicleBlock(candVehicle, garages[i])) {
            hitStaticGarage = true;
            break;
          }
        }
        if (hitStaticGarage) continue;

        // Calcula arestas no DAG de bloqueio (incluindo zonas de spawn das garagens)
        const blockedBy = [];
        const blocks = [];

        for (let i = 0; i < placed.length; i++) {
          const p = placed[i];
          if (doesVehicleBlock(candVehicle, p)) blockedBy.push(p.id);
          if (doesVehicleBlock(p, candVehicle)) blocks.push(p.id);
        }

        for (let i = 0; i < garages.length; i++) {
          const g = garages[i];
          const spawnProxy = {
            x: g.spawnX,
            y: g.spawnY,
            length: g.spawnLen,
            width: g.spawnWid,
            angle: g.angle,
          };
          const spawnOBB = {
            x: g.spawnX,
            y: g.spawnY,
            hl: g.spawnLen * 0.48,
            hw: g.spawnWid * 0.48,
            rad: degToRad(g.angle),
          };
          const overlapsSpawn = obbIntersects(candOBB, spawnOBB);
          if (overlapsSpawn || doesVehicleBlock(spawnProxy, candVehicle)) {
            // Candidato precisa sair antes da garagem conseguir liberar seus carros
            blocks.push(g.nodeId);
          } else if (doesVehicleBlock(candVehicle, spawnProxy)) {
            // Se o candidato aponta através da zona de spawn, garante ordem sem ciclo
            blockedBy.push(g.nodeId);
          }
        }

        if (wouldCreateCycle(adj, blockedBy, blocks)) continue;

        const cx = lotW * 0.5;
        const cy = lotH * 0.5;
        const distCenter = Math.hypot(x - cx, y - cy);
        const interaction = blockedBy.length + blocks.length;
        const garageFrontBonus = targetGarage && t < 6 ? 4.0 : 0;
        const interactionScore =
          interaction >= 1 && interaction <= 3 ? 2.2 : interaction === 0 ? 0.4 : 0.8;
        const score = interactionScore + garageFrontBonus - distCenter * 0.14 + rng() * 0.35;

        if (score > bestScore) {
          bestScore = score;
          bestCandidate = { vehicle: candVehicle, blockedBy, blocks };
          if (score > 3.5 || (score > 1.8 && t > 25)) break;
        }
      }

      if (!bestCandidate) return null;

      const { vehicle, blockedBy, blocks } = bestCandidate;
      nextVehicleId++;
      placed.push(vehicle);
      adj.set(vehicle.id, [...blocks]);
      for (const blockerId of blockedBy) {
        adj.get(blockerId).push(vehicle.id);
      }
    }

    // 4. Centraliza o conjunto (veículos + garagens + zonas de spawn) no pátio
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;

    const expandBounds = (cx, cy, hl, hw, rad) => {
      const corners = getOBBCorners(cx, cy, hl, hw, rad);
      for (const c of corners) {
        if (c.x < minX) minX = c.x;
        if (c.x > maxX) maxX = c.x;
        if (c.y < minY) minY = c.y;
        if (c.y > maxY) maxY = c.y;
      }
    };

    for (const v of placed) {
      expandBounds(v.x, v.y, v.length * 0.5, v.width * 0.5, degToRad(v.angle));
    }
    for (const g of garages) {
      expandBounds(g.x, g.y, GARAGE_SIZE * 0.5, GARAGE_SIZE * 0.5, degToRad(g.angle));
      expandBounds(g.spawnX, g.spawnY, g.spawnLen * 0.5, g.spawnWid * 0.5, degToRad(g.angle));
    }

    const usedW = maxX - minX;
    const usedH = maxY - minY;
    const padBounds = 0.65;
    const finalLotW = usedW + padBounds * 2;
    const finalLotH = usedH + padBounds * 2;
    const shiftX = padBounds - minX;
    const shiftY = padBounds - minY;

    for (const v of placed) {
      v.x += shiftX;
      v.y += shiftY;
    }
    for (const g of garages) {
      g.x += shiftX;
      g.y += shiftY;
      g.spawnX += shiftX;
      g.spawnY += shiftY;
      for (const hv of g.hiddenVehicles) {
        hv.x += shiftX;
        hv.y += shiftY;
      }
    }

    // 5. Seleciona cores ativas da fase
    const palettePool = [...COLOR_KEYS];
    if (levelNumber > 1) {
      for (let i = palettePool.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [palettePool[i], palettePool[j]] = [palettePool[j], palettePool[i]];
      }
    }
    const activeColors = palettePool.slice(0, activeColorCount);

    // 6. Calcula ordem válida de extração incluindo veículos ocultos das garagens
    const extractionOrder = computeExtractionOrderWithGarages(placed, garages, rng);
    if (!extractionOrder) return null;

    // 7. Atribui cores balanceadas para TODOS os veículos (iniciais + ocultos das garagens)
    const colorById = new Map();
    const colorAssignments = [];
    for (let i = 0; i < extractionOrder.length; i++) {
      colorAssignments.push(activeColors[i % activeColors.length]);
    }
    for (let i = colorAssignments.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [colorAssignments[i], colorAssignments[j]] = [colorAssignments[j], colorAssignments[i]];
    }
    for (let i = 0; i < extractionOrder.length; i++) {
      extractionOrder[i].color = colorAssignments[i];
      colorById.set(extractionOrder[i].id, colorAssignments[i]);
    }

    for (const v of placed) {
      v.color = colorById.get(v.id);
    }
    for (const g of garages) {
      for (const hv of g.hiddenVehicles) {
        hv.color = colorById.get(hv.id);
      }
    }

    // 7b. Marca de 1 a 3 Veículos-Chave nas camadas mais profundas/bloqueadas (a partir da fase 3)
    const keyVehicleCount = profile.keyVehicleCount || 0;
    if (keyVehicleCount > 0 && placed.length > 0) {
      const orderIndexById = new Map();
      for (let i = 0; i < extractionOrder.length; i++) {
        orderIndexById.set(extractionOrder[i].id, i);
      }

      // Calcula profundidade de bloqueio de cada veículo inicialmente visível no pátio
      const scoredInitial = placed.map((v) => {
        let directBlockers = 0;
        for (const other of placed) {
          if (other.id === v.id) continue;
          if (doesVehicleBlock(v, other)) directBlockers++;
        }
        const extIdx = orderIndexById.get(v.id) || 0;
        const normOrder = extIdx / Math.max(1, extractionOrder.length - 1);
        // Prioriza camadas profundas/bloqueadas (entre ~40% e ~88% da ordem para que a vaga + ainda ajude na fase)
        const depthPeak = 1 - Math.abs(normOrder - 0.68);
        const depthScore = directBlockers * 2.4 + depthPeak * 2.0 + (directBlockers > 0 ? 1.5 : 0);
        return { v, directBlockers, depthScore };
      });

      scoredInitial.sort((a, b) => b.depthScore - a.depthScore);
      const chosenKeys = scoredInitial.slice(0, Math.min(keyVehicleCount, scoredInitial.length));
      for (const entry of chosenKeys) {
        entry.v.hasKey = true;
      }
    }

    // 8. Gera fila de passageiros fragmentada englobando 100% dos veículos (pátio + garagens)
    const passengerQueue = buildSolvablePassengerQueue(
      extractionOrder,
      fragmentation,
      targetDockPressure,
      rng
    );

    const totalVehicles = extractionOrder.length;
    const diagonalCount = placed.filter((v) => v.angle % 90 !== 0).length;

    return {
      levelNumber,
      lotWidth: finalLotW,
      lotHeight: finalLotH,
      activeColors,
      vehicles: placed,
      garages,
      passengerQueue,
      solutionOrder: extractionOrder.map((v) => v.id),
      meta: {
        vehicleCount: totalVehicles,
        initialVehicleCount: placed.length,
        garageCount: garages.length,
        hiddenVehicleCount: totalVehicles - placed.length,
        keyVehicleCount: placed.filter((v) => v.hasKey).length,
        colorCount: activeColors.length,
        diagonalCount,
        diagonalRatio: placed.length ? diagonalCount / placed.length : 0,
        fragmentation,
        totalPassengers: passengerQueue.length,
      },
    };
  }

  function generateLevel(levelNumber) {
    const profile = getDifficultyProfile(levelNumber);

    for (let attempt = 0; attempt < 14; attempt++) {
      const rng = createRng(profile.levelNumber * 7919 + attempt * 104729 + 31337);
      const result = tryBuildLevel(profile, rng, attempt);
      if (result) {
        const check = verifyLevelSolvable(result);
        if (check.ok) return result;
      }
    }

    const fallbackRng = createRng(profile.levelNumber * 99991 + 7);
    return tryBuildLevel(profile, fallbackRng, 22, true);
  }

  LC.doesVehicleBlock = doesVehicleBlock;
  LC.findFirstBlocker = findFirstBlocker;
  LC.isGarageSpawnClear = isGarageSpawnClear;
  LC.LevelGenerator = {
    generateLevel,
    getDifficultyProfile,
    verifyLevelSolvable,
    doesVehicleBlock,
    findFirstBlocker,
    isGarageSpawnClear,
  };
})(typeof window !== 'undefined' ? (window.LastCall = window.LastCall || {}) : (globalThis.LastCall = globalThis.LastCall || {}));
