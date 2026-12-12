(function (LC) {
  const {
    COLORS,
    DOCK_CONFIG,
    FLOW_CONFIG,
    Storage,
    LevelGenerator,
    findFirstBlocker,
    isGarageSpawnClear,
    Renderer,
    sound,
  } = LC;

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function easeOutQuad(t) {
    return 1 - (1 - t) * (1 - t);
  }

  function easeInOutQuad(t) {
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  }

  function lerpAngle(a, b, t) {
    let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  /**
   * Constrói uma polilinha suavizada (arredondamento de curvas) a partir de waypoints
   * e pré-calcula comprimentos acumulados para movimento em velocidade constante/suave.
   */
  function buildSmoothedPath(waypoints) {
    if (waypoints.length < 2) return null;

    // Remove pontos duplicados muito próximos
    const clean = [waypoints[0]];
    for (let i = 1; i < waypoints.length; i++) {
      const prev = clean[clean.length - 1];
      if (Math.hypot(waypoints[i].x - prev.x, waypoints[i].y - prev.y) > 4) {
        clean.push(waypoints[i]);
      }
    }
    if (clean.length < 2) clean.push(waypoints[waypoints.length - 1]);

    // Arredonda os cantos com curvas quadráticas (chaikin/corner fillet)
    const pts = [clean[0]];
    const cornerRadius = 18;

    for (let i = 1; i < clean.length - 1; i++) {
      const p0 = clean[i - 1];
      const p1 = clean[i];
      const p2 = clean[i + 1];

      const d1 = Math.hypot(p1.x - p0.x, p1.y - p0.y);
      const d2 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const r = Math.min(cornerRadius, d1 * 0.42, d2 * 0.42);

      const ax = p1.x - ((p1.x - p0.x) / Math.max(1e-4, d1)) * r;
      const ay = p1.y - ((p1.y - p0.y) / Math.max(1e-4, d1)) * r;
      const bx = p1.x + ((p2.x - p1.x) / Math.max(1e-4, d2)) * r;
      const by = p1.y + ((p2.y - p1.y) / Math.max(1e-4, d2)) * r;

      const steps = 6;
      for (let s = 0; s <= steps; s++) {
        const u = s / steps;
        const inv = 1 - u;
        pts.push({
          x: inv * inv * ax + 2 * inv * u * p1.x + u * u * bx,
          y: inv * inv * ay + 2 * inv * u * p1.y + u * u * by,
        });
      }
    }
    pts.push(clean[clean.length - 1]);

    const cumLen = [0];
    let totalLen = 0;
    for (let i = 1; i < pts.length; i++) {
      totalLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      cumLen.push(totalLen);
    }

    return { pts, cumLen, totalLen: Math.max(1, totalLen) };
  }

  function sampleSmoothedPath(path, dist) {
    const d = Math.max(0, Math.min(path.totalLen, dist));
    const { pts, cumLen } = path;
    let lo = 0;
    let hi = cumLen.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (cumLen[mid] <= d) lo = mid;
      else hi = mid;
    }
    const segLen = Math.max(1e-5, cumLen[hi] - cumLen[lo]);
    const t = (d - cumLen[lo]) / segLen;
    const p0 = pts[lo];
    const p1 = pts[hi];
    return {
      x: p0.x + (p1.x - p0.x) * t,
      y: p0.y + (p1.y - p0.y) * t,
      angle: Math.atan2(p1.y - p0.y, p1.x - p0.x),
    };
  }

  class Game {
    constructor(canvas, ui) {
      this.canvas = canvas;
      this.ui = ui;
      this.renderer = new Renderer(canvas);
      this.saveData = Storage.load();
      sound.setMuted(this.saveData.muted);

      this.levelNumber = this.saveData.currentLevel;
      this.state = null;
      this.rafId = null;
      this.lastTime = 0;
      this.toastTimer = null;

      this.bindEvents();
      this.syncAudioUi();
      this.syncPersistenceUi();
      this.handleResize();
      this.loadLevel(this.levelNumber, false, true);
      this.startLoop();

      requestAnimationFrame(() => this.handleResize());
    }

    persist() {
      Storage.save(this.saveData);
      this.syncPersistenceUi();
    }

    syncAudioUi() {
      const muted = sound.muted;
      if (this.ui.iconSoundOn) this.ui.iconSoundOn.classList.toggle('hidden', muted);
      if (this.ui.iconSoundOff) this.ui.iconSoundOff.classList.toggle('hidden', !muted);
      if (this.ui.muteLabel) {
        this.ui.muteLabel.textContent = muted ? 'Áudio: Mutado' : 'Áudio: Ligado';
      }
      if (this.ui.menuIconSoundOn) this.ui.menuIconSoundOn.classList.toggle('hidden', muted);
      if (this.ui.menuIconSoundOff) this.ui.menuIconSoundOff.classList.toggle('hidden', !muted);
      if (this.ui.menuMuteLabel) {
        this.ui.menuMuteLabel.textContent = muted ? 'Mutado' : 'Áudio';
      }
    }

    syncPersistenceUi() {
      const d = this.saveData;
      const bestFmt = d.bestScore.toLocaleString('pt-BR');
      if (this.ui.pauseBest) this.ui.pauseBest.textContent = bestFmt;
      if (this.ui.pauseCompleted) this.ui.pauseCompleted.textContent = String(d.completedLevels);
      if (this.ui.pauseLevel) this.ui.pauseLevel.textContent = String(this.levelNumber);

      if (this.ui.menuLevel) this.ui.menuLevel.textContent = String(d.currentLevel);
      if (this.ui.menuBest) this.ui.menuBest.textContent = bestFmt;
      if (this.ui.menuCompleted) this.ui.menuCompleted.textContent = String(d.completedLevels);
      if (this.ui.btnMenuPlay) {
        this.ui.btnMenuPlay.textContent =
          d.currentLevel > 1
            ? `Continuar — Fase ${d.currentLevel}`
            : 'Jogar — Fase 1';
      }
    }

    syncPowerupButtons() {
      const has = this.state && this.state.tacticalCharges > 0;
      const btns = [
        this.ui.btnPowerVip,
        this.ui.btnPowerOrganize,
        this.ui.btnPowerShuffle,
      ];
      for (const btn of btns) {
        if (btn) btn.classList.toggle('depleted', !has);
      }
    }

    canAffordPowerup() {
      return Boolean(this.state && this.state.tacticalCharges > 0);
    }

    consumePowerup() {
      if (this.state && this.state.tacticalCharges > 0) {
        this.state.tacticalCharges--;
        // Usar power-up interrompe o combo de Fluxo atual
        this.state.flowProgress = 0;
        this.syncPowerupButtons();
        return true;
      }
      this.showToast('Sem cargas — faça 8 embarques limpos seguidos para recarregar');
      sound.playBlocked();
      return false;
    }

    bindEvents() {
      window.addEventListener('resize', () => this.handleResize());

      if (typeof ResizeObserver !== 'undefined' && this.canvas.parentElement) {
        this.resizeObserver = new ResizeObserver(() => this.handleResize());
        this.resizeObserver.observe(this.canvas.parentElement);
      }

      this.canvas.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        this.handlePointerDown(sx, sy);
      });

      // Menu Principal & Guia Rápido
      this.ui.btnMenuPlay.addEventListener('click', () => this.startFromMenu());
      this.ui.btnMenuHowTo.addEventListener('click', () => {
        sound.playTapExit();
        this.ui.overlayHowTo.classList.remove('hidden');
      });
      this.ui.btnHowToClose.addEventListener('click', () => {
        sound.playTapExit();
        this.ui.overlayHowTo.classList.add('hidden');
      });
      this.ui.overlayHowTo.addEventListener('click', (e) => {
        if (e.target === this.ui.overlayHowTo) {
          this.ui.overlayHowTo.classList.add('hidden');
        }
      });
      this.ui.btnMenuMute.addEventListener('click', () => {
        const muted = sound.toggleMute();
        this.saveData.muted = muted;
        this.persist();
        this.syncAudioUi();
      });

      // Menu de Pausa
      this.ui.btnPause.addEventListener('click', () => this.setPaused(true));
      this.ui.btnPauseResume.addEventListener('click', () => this.setPaused(false));
      this.ui.btnPauseRestart.addEventListener('click', () => {
        this.setPaused(false);
        this.loadLevel(this.levelNumber);
      });
      this.ui.btnPauseMenu.addEventListener('click', () => this.openMainMenu());
      this.ui.btnPauseMute.addEventListener('click', () => {
        const muted = sound.toggleMute();
        this.saveData.muted = muted;
        this.persist();
        this.syncAudioUi();
      });
      this.ui.btnPauseReset.addEventListener('click', () => {
        this.saveData = Storage.reset();
        sound.setMuted(this.saveData.muted);
        this.syncAudioUi();
        this.syncPersistenceUi();
        this.setPaused(false);
        this.loadLevel(1, false, true);
        this.showToast('Progresso reiniciado');
      });

      // Barra Inferior de Power-ups
      this.ui.btnPowerVip.addEventListener('click', () => this.toggleVipPowerup());
      this.ui.btnPowerOrganize.addEventListener('click', () => this.activateOrganizePowerup());
      this.ui.btnPowerShuffle.addEventListener('click', () => this.activateShufflePowerup());

      this.ui.btnCancelVip.addEventListener('click', () => {
        this.setVipMode(false);
      });

      // Overlays de Vitória e Derrota
      this.ui.btnContinue.addEventListener('click', () => {
        this.loadLevel(this.levelNumber + 1);
      });
      this.ui.btnLoseRestart.addEventListener('click', () => {
        this.loadLevel(this.levelNumber);
      });
      this.ui.btnLoseOrganize.addEventListener('click', () => {
        this.ui.overlayLose.classList.add('hidden');
        this.state.status = 'playing';
        this.state.stuckTimer = 0;
        this.activateOrganizePowerup();
      });
      this.ui.btnLoseVip.addEventListener('click', () => {
        this.ui.overlayLose.classList.add('hidden');
        this.state.status = 'playing';
        this.state.stuckTimer = 0;
        this.toggleVipPowerup(true);
      });
    }

    openMainMenu() {
      if (!this.state) return;
      this.state.paused = true;
      this.setVipMode(false);
      this.ui.overlayPause.classList.add('hidden');
      this.ui.overlayHowTo.classList.add('hidden');
      this.syncPersistenceUi();
      this.ui.overlayMenu.classList.remove('hidden');
    }

    startFromMenu() {
      if (!this.state) return;
      this.ui.overlayMenu.classList.add('hidden');
      this.ui.overlayHowTo.classList.add('hidden');
      // Se a fase salva avançou ou estamos na fase atual, inicia o cronômetro limpo agora
      if (this.levelNumber !== this.saveData.currentLevel) {
        this.loadLevel(this.saveData.currentLevel, false, false);
      } else {
        this.state.paused = false;
        this.state.startTime = performance.now();
      }
      sound.playTapExit();
    }

    setPaused(paused) {
      if (!this.state || this.state.status !== 'playing') return;
      if (!this.ui.overlayMenu.classList.contains('hidden')) return;
      this.state.paused = paused;
      if (paused) {
        this.ui.pauseTitle.textContent = `Fase ${this.levelNumber}`;
        this.syncPersistenceUi();
      }
      this.ui.overlayPause.classList.toggle('hidden', !paused);
    }

    handleResize() {
      const parent = this.canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      this.renderer.resize(rect.width, rect.height);
      if (this.state && this.state.level) {
        this.renderer.computeLotTransform(this.state.level);
        const spacing = this.renderer.getTrackSpacing();
        for (let i = 0; i < this.state.queue.length; i++) {
          this.state.queue[i].dist = i * spacing;
        }
      }
    }

    loadLevel(levelNumber, saveProgress = true, showMenu = false) {
      this.levelNumber = Math.max(1, Math.floor(levelNumber));
      if (saveProgress) {
        this.saveData.currentLevel = this.levelNumber;
        this.persist();
      } else {
        this.syncPersistenceUi();
      }
      const level = LevelGenerator.generateLevel(this.levelNumber);

      const dockSlots = [];
      for (let i = 0; i < DOCK_CONFIG.totalSlots; i++) {
        const isVip = i === DOCK_CONFIG.vipIndex;
        const isLocked = DOCK_CONFIG.lockedIndices.includes(i);
        dockSlots.push({
          index: i,
          kind: isVip ? 'vip' : isLocked ? 'extra' : 'standard',
          locked: isLocked,
          vehicle: null,
        });
      }

      const vehicles = level.vehicles.map((v) => this.createRuntimeVehicle(v, 'parked'));

      const garages = (level.garages || []).map((g) => ({
        ...g,
        hiddenVehicles: g.hiddenVehicles.map((hv) => ({ ...hv })),
        spawnCooldown: 0.18,
        spawnPulse: 0,
        blockerFlash: 0,
      }));

      const spacing = this.renderer.getTrackSpacing();
      const queue = level.passengerQueue.map((color, idx) => ({
        color,
        dist: idx * spacing,
      }));

      this.state = {
        levelNumber: this.levelNumber,
        level,
        vehicles,
        garages,
        queue,
        dockSlots,
        boardingAnims: [],
        keyAnims: [],
        particles: [],
        impactRings: [],
        drone: null,
        vipMode: false,
        paused: Boolean(showMenu),
        boardCooldown: 0,
        boardCombo: 0,
        boardRoundRobin: 0,
        // Cargas Compartilhadas & Medidor de Fluxo
        tacticalCharges: FLOW_CONFIG.initialCharges,
        flowProgress: 0,
        flowPulse: 0,
        // Sistema de Combo e Eficiência
        moves: 0,
        streak: 0,
        maxStreak: 0,
        bumps: 0,
        powerupsUsed: 0,
        status: 'playing', // 'playing' | 'won' | 'lost'
        startTime: performance.now(),
        stuckTimer: 0,
      };

      this.renderer.computeLotTransform(level);
      this.setVipMode(false);
      this.updateMetricsHud();
      this.syncPowerupButtons();
      this.ui.overlayMenu.classList.toggle('hidden', !showMenu);
      this.ui.overlayHowTo.classList.add('hidden');
      this.ui.overlayPause.classList.add('hidden');
      this.ui.overlayWin.classList.add('hidden');
      this.ui.overlayLose.classList.add('hidden');
    }

    createRuntimeVehicle(v, initialState = 'parked') {
      return {
        ...v,
        state: initialState, // 'spawning' | 'parked' | 'exiting' | 'docked' | 'departing' | 'gone'
        boarded: 0,
        incoming: 0,
        dockSlotIndex: -1,
        bump: null,
        bumpOffsetX: 0,
        bumpOffsetY: 0,
        hitShake: null,
        shakeTime: 0,
        blockerFlash: 0,
        boardPulse: 0,
        spawnAnim: null,
        spawnOpacity: 1,
        animX: 0,
        animY: 0,
        animRad: (v.angle * Math.PI) / 180,
        animScale: 1,
        opacity: 1,
        exitRoute: null,
        exitDist: 0,
        exitSpeed: 0,
        isVipTransfer: false,
        vipProgress: 0,
        vipStart: null,
        vipEnd: null,
        departRoute: null,
        departDist: 0,
        departSpeed: 0,
      };
    }

    updateMetricsHud() {
      if (!this.state) return;
      if (this.ui.hudMoves) {
        this.ui.hudMoves.textContent = `MOV ${this.state.moves}`;
      }
      if (this.ui.hudStreak) {
        const show = this.state.streak >= 2;
        this.ui.hudStreak.classList.toggle('hidden', !show);
        if (show) {
          this.ui.hudStreak.textContent = `STREAK ×${this.state.streak}`;
        }
      }
    }

    setVipMode(active) {
      if (!this.state) return;
      this.state.vipMode = active;
      this.ui.vipBanner.classList.toggle('hidden', !active);
      if (this.ui.btnPowerVip) {
        this.ui.btnPowerVip.classList.toggle('active', active);
      }
    }

    /**
     * Power-up 1: Drone VIP
     */
    toggleVipPowerup(forceOn = false) {
      if (!this.state || this.state.status !== 'playing' || this.state.paused) return;
      const vipSlot = this.state.dockSlots[DOCK_CONFIG.vipIndex];
      if (vipSlot.vehicle) {
        this.showToast('Vaga VIP já está ocupada');
        sound.playBlocked();
        return;
      }
      if (!forceOn && this.state.vipMode) {
        this.setVipMode(false);
        return;
      }
      if (!this.canAffordPowerup()) {
        this.showToast('Sem cargas — faça 8 embarques limpos seguidos para recarregar');
        sound.playBlocked();
        return;
      }
      this.setVipMode(true);
      sound.playUnlock();
    }

    /**
     * Power-up 2: Organizar — puxa passageiros correspondentes de QUALQUER ponto da fila
     * diretamente para completar os veículos estacionados na doca!
     */
    activateOrganizePowerup() {
      if (!this.state || this.state.status !== 'playing' || this.state.paused) return;
      const s = this.state;

      const dockedNeeds = s.dockSlots
        .filter(
          (slot) =>
            slot.vehicle &&
            slot.vehicle.state === 'docked' &&
            slot.vehicle.boarded + slot.vehicle.incoming < slot.vehicle.capacity
        )
        .map((slot) => ({
          slot,
          vehicle: slot.vehicle,
          needed: slot.vehicle.capacity - (slot.vehicle.boarded + slot.vehicle.incoming),
        }));

      if (dockedNeeds.length === 0) {
        this.showToast('Estacione ao menos um veículo na doca primeiro');
        sound.playBlocked();
        return;
      }

      // Verifica se existem passageiros na fila para os veículos da doca
      const pullPlan = [];
      const usedQueueIndices = new Set();

      for (const entry of dockedNeeds) {
        let count = 0;
        for (let qi = 0; qi < s.queue.length && count < entry.needed; qi++) {
          if (usedQueueIndices.has(qi)) continue;
          if (s.queue[qi].color === entry.vehicle.color) {
            usedQueueIndices.add(qi);
            pullPlan.push({
              queueIndex: qi,
              item: s.queue[qi],
              slot: entry.slot,
              vehicle: entry.vehicle,
              seatIndex: entry.vehicle.boarded + entry.vehicle.incoming + count,
            });
            count++;
          }
        }
      }

      if (pullPlan.length === 0) {
        this.showToast('Nenhum passageiro compatível restante na fila');
        sound.playBlocked();
        return;
      }

      if (!this.consumePowerup('organize')) return;

      // Remove os passageiros puxados da fila (de trás para frente para preservar índices)
      const indicesDesc = Array.from(usedQueueIndices).sort((a, b) => b - a);
      for (const idx of indicesDesc) {
        s.queue.splice(idx, 1);
      }

      // Dispara os passageiros puxados direto de sua posição atual na pista em U até os assentos no teto
      pullPlan.forEach((p, idx) => {
        p.vehicle.incoming++;
        const startPos = this.renderer.getTrackPoint(p.item.dist);
        const seatPos = this.renderer.getDockedSeatPosition(
          p.slot.index,
          p.vehicle,
          p.seatIndex
        );
        s.boardingAnims.push({
          color: p.item.color,
          vehicle: p.vehicle,
          slot: p.slot,
          sx: startPos.x,
          sy: startPos.y,
          cx: (startPos.x + seatPos.x) * 0.5,
          cy: Math.min(startPos.y, seatPos.y) - 18,
          ex: seatPos.x,
          ey: seatPos.y,
          progress: 0,
          delay: idx * 0.045,
        });
      });

      s.powerupsUsed++;
      s.streak = 0;
      s.stuckTimer = 0;
      this.updateMetricsHud();
      sound.playPowerup('organize');
      this.showToast(`Organizar: ${pullPlan.length} passageiros embarcando!`);
    }

    /**
     * Power-up 3: Embaralhar — reorganiza as cores dos veículos no pátio
     * preservando posições, direções e a soma exata de assentos por cor (por grupo de capacidade).
     */
    activateShufflePowerup() {
      if (!this.state || this.state.status !== 'playing' || this.state.paused) return;
      const s = this.state;

      const parked = s.vehicles.filter((v) => v.state === 'parked');
      if (parked.length < 2) {
        this.showToast('Poucos veículos no pátio para embaralhar');
        sound.playBlocked();
        return;
      }

      // Agrupa veículos por capacidade (Carro=4, Van=6, Ônibus=10) para manter matemática 100% exata
      const byCapacity = new Map();
      for (const v of parked) {
        if (!byCapacity.has(v.capacity)) byCapacity.set(v.capacity, []);
        byCapacity.get(v.capacity).push(v);
      }

      let canShuffleAny = false;
      for (const group of byCapacity.values()) {
        const distinct = new Set(group.map((v) => v.color));
        if (distinct.size >= 2) {
          canShuffleAny = true;
          break;
        }
      }

      if (!canShuffleAny) {
        this.showToast('Todos os veículos disponíveis já têm cores idênticas');
        sound.playBlocked();
        return;
      }

      if (!this.consumePowerup('shuffle')) return;

      for (const group of byCapacity.values()) {
        const distinct = new Set(group.map((v) => v.color));
        if (distinct.size < 2) continue;

        const original = group.map((v) => v.color);
        let shuffled = [...original];

        // Garante ao menos uma troca real de cores
        for (let tries = 0; tries < 8; tries++) {
          for (let i = shuffled.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
          }
          if (shuffled.some((c, idx) => c !== original[idx])) break;
        }

        group.forEach((v, idx) => {
          v.color = shuffled[idx];
          v.blockerFlash = 0.34;
          const px = this.renderer.worldToScreen(v.x, v.y);
          const pal = COLORS[v.color] || COLORS.azul;
          this.spawnParticles(px.x, px.y, pal.highlight, 6);
        });
      }

      s.powerupsUsed++;
      s.streak = 0;
      s.stuckTimer = 0;
      this.updateMetricsHud();
      sound.playPowerup('shuffle');
      this.showToast('Cores do pátio embaralhadas!');
    }

    showToast(message) {
      this.ui.toast.textContent = message;
      this.ui.toast.classList.remove('hidden');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => {
        this.ui.toast.classList.add('hidden');
      }, 2200);
    }

    handlePointerDown(sx, sy) {
      if (!this.state || this.state.status !== 'playing' || this.state.paused) return;

      for (const rect of this.renderer.dockRects) {
        if (sx >= rect.x && sx <= rect.x + rect.w && sy >= rect.y && sy <= rect.y + rect.h) {
          this.handleDockClick(rect.index);
          return;
        }
      }

      const worldPt = this.renderer.screenToWorld(sx, sy);
      const hitVehicle = this.pickParkedVehicle(worldPt.x, worldPt.y);
      if (hitVehicle) {
        this.tryExtractVehicle(hitVehicle);
      }
    }

    handleDockClick(slotIndex) {
      const slot = this.state.dockSlots[slotIndex];
      if (!slot) return;

      if (slot.kind === 'vip') {
        this.toggleVipPowerup();
        return;
      }

      if (slot.locked) {
        sound.playBlocked();
        this.showToast('Libere e embarque um Veículo-Chave para desbloquear');
      }
    }

    pickParkedVehicle(wx, wy) {
      const parked = this.state.vehicles
        .filter((v) => v.state === 'parked')
        .sort((a, b) => b.y - a.y);

      const touchPad = 0.14;
      for (const v of parked) {
        const dx = wx - v.x;
        const dy = wy - v.y;
        const rad = -(v.angle * Math.PI) / 180;
        const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
        const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
        if (
          Math.abs(lx) <= v.length * 0.5 + touchPad &&
          Math.abs(ly) <= v.width * 0.5 + touchPad
        ) {
          return v;
        }
      }
      return null;
    }

    tryExtractVehicle(vehicle) {
      // Ignora toque se já está executando animação de tranco
      if (vehicle.bump) return;

      const usingVip = this.state.vipMode;

      // Modo VIP: Drone / Helicóptero retira qualquer veículo (mesmo bloqueado) direto para a vaga VIP dourada
      if (usingVip) {
        const vipSlot = this.state.dockSlots[DOCK_CONFIG.vipIndex];
        if (!vipSlot.vehicle) {
          this.setVipMode(false);
          if (!this.consumePowerup('vip')) return;
          this.state.powerupsUsed++;
          this.state.streak = 0;
          this.updateMetricsHud();
          this.dispatchVehicleToSlot(vehicle, vipSlot, true);
          return;
        }
        this.setVipMode(false);
      }

      // Raycast OBB exato até a borda do pátio (veículos + garagens estáticas)
      const firstHit = findFirstBlocker(vehicle, this.state.vehicles, this.state.garages);

      if (firstHit) {
        // Animação física de tranco: avança até tocar o obstáculo, bate e volta suavemente
        // Clicar em veículo bloqueado zera o combo/medidor de Fluxo atual!
        this.state.bumps++;
        this.state.streak = 0;
        this.state.flowProgress = 0;
        this.updateMetricsHud();

        const rad = (vehicle.angle * Math.PI) / 180;
        vehicle.bump = {
          time: 0,
          duration: 0.34,
          lungeDist: Math.min(firstHit.hitDist, 0.44),
          dx: Math.cos(rad),
          dy: Math.sin(rad),
          hitTriggered: false,
          blocker: firstHit.blocker,
          garageBlocker: firstHit.garageBlocker,
          contactX: firstHit.contactX,
          contactY: firstHit.contactY,
        };
        return;
      }

      // Procura a primeira vaga ativa livre (4 padrão + extras desbloqueadas)
      const freeSlot = this.state.dockSlots.find(
        (s) => s.kind !== 'vip' && !s.locked && !s.vehicle
      );

      if (!freeSlot) {
        vehicle.shakeTime = 0.24;
        sound.playBlocked();
        this.showToast('Sem vagas livres — use um power-up na doca');
        return;
      }

      this.dispatchVehicleToSlot(vehicle, freeSlot, false);
    }

    /**
     * Constrói o trajeto completo: saída retilínea na direção da seta -> contorno pela pista lateral -> vaga da doca
     */
    buildPerimeterExitRoute(startPx, rad, dockRect) {
      const t = this.renderer.lotTransform;
      const dirX = Math.cos(rad);
      const dirY = Math.sin(rad);

      // Interseção do raio frontal com o retângulo da pista lateral (laneLeft, laneRight, laneTop, laneBottom)
      let hitSide = 'top';
      let bestT = Infinity;

      if (dirX < -1e-4) {
        const tx = (t.laneLeft - startPx.x) / dirX;
        const y = startPx.y + dirY * tx;
        if (tx > 0 && tx < bestT && y >= t.laneTop - 4 && y <= t.laneBottom + 4) {
          bestT = tx;
          hitSide = 'left';
        }
      }
      if (dirX > 1e-4) {
        const tx = (t.laneRight - startPx.x) / dirX;
        const y = startPx.y + dirY * tx;
        if (tx > 0 && tx < bestT && y >= t.laneTop - 4 && y <= t.laneBottom + 4) {
          bestT = tx;
          hitSide = 'right';
        }
      }
      if (dirY < -1e-4) {
        const ty = (t.laneTop - startPx.y) / dirY;
        const x = startPx.x + dirX * ty;
        if (ty > 0 && ty < bestT && x >= t.laneLeft - 4 && x <= t.laneRight + 4) {
          bestT = ty;
          hitSide = 'top';
        }
      }
      if (dirY > 1e-4) {
        const ty = (t.laneBottom - startPx.y) / dirY;
        const x = startPx.x + dirX * ty;
        if (ty > 0 && ty < bestT && x >= t.laneLeft - 4 && x <= t.laneRight + 4) {
          bestT = ty;
          hitSide = 'bottom';
        }
      }

      if (!isFinite(bestT)) {
        bestT = 60;
        hitSide = 'top';
      }

      const edgePt = {
        x: Math.max(t.laneLeft, Math.min(t.laneRight, startPx.x + dirX * bestT)),
        y: Math.max(t.laneTop, Math.min(t.laneBottom, startPx.y + dirY * bestT)),
      };

      const waypoints = [startPx, edgePt];

      if (hitSide === 'left') {
        waypoints.push({ x: t.laneLeft, y: t.laneTop });
      } else if (hitSide === 'right') {
        waypoints.push({ x: t.laneRight, y: t.laneTop });
      } else if (hitSide === 'bottom') {
        // Escolhe o lado mais curto (esquerdo ou direito) para contornar até o topo
        const leftCost = (edgePt.x - t.laneLeft) + Math.abs(dockRect.cx - t.laneLeft);
        const rightCost = (t.laneRight - edgePt.x) + Math.abs(dockRect.cx - t.laneRight);
        if (leftCost <= rightCost) {
          waypoints.push({ x: t.laneLeft, y: t.laneBottom });
          waypoints.push({ x: t.laneLeft, y: t.laneTop });
        } else {
          waypoints.push({ x: t.laneRight, y: t.laneBottom });
          waypoints.push({ x: t.laneRight, y: t.laneTop });
        }
      }

      // Alinha horizontalmente na pista superior abaixo da vaga da doca e entra reto na vaga
      waypoints.push({ x: dockRect.cx, y: t.laneTop });
      waypoints.push({ x: dockRect.cx, y: dockRect.cy });

      return buildSmoothedPath(waypoints);
    }

    dispatchVehicleToSlot(vehicle, slot, isVipTransfer = false) {
      slot.vehicle = vehicle;
      vehicle.dockSlotIndex = slot.index;
      vehicle.state = 'exiting';
      vehicle.bump = null;
      vehicle.bumpOffsetX = 0;
      vehicle.bumpOffsetY = 0;
      this.state.stuckTimer = 0;
      this.state.moves++;
      this.updateMetricsHud();

      const startPx = this.renderer.worldToScreen(vehicle.x, vehicle.y);
      const rad = (vehicle.angle * Math.PI) / 180;
      const dockRect = this.renderer.dockRects[slot.index];

      vehicle.animX = startPx.x;
      vehicle.animY = startPx.y;
      vehicle.animRad = rad;
      vehicle.animScale = 1;
      vehicle.isVipTransfer = isVipTransfer;

      if (isVipTransfer) {
        vehicle.vipProgress = 0;
        vehicle.vipStart = { x: startPx.x, y: startPx.y, rad };
        vehicle.vipEnd = { x: dockRect.cx, y: dockRect.cy, rad: -Math.PI * 0.5 };
        this.state.drone = {
          phase: 'carry', // 'carry' -> 'exit'
          x: startPx.x,
          y: startPx.y,
          exitProgress: 0,
          exitStartX: dockRect.cx,
          exitStartY: dockRect.cy,
          rotorAngle: 0,
          carrying: true,
          lift: 0,
        };
        sound.playDrone();
      } else {
        vehicle.exitRoute = this.buildPerimeterExitRoute(startPx, rad, dockRect);
        vehicle.exitDist = 0;
        vehicle.exitSpeed = 240; // velocidade inicial que acelera suavemente
        sound.playTapExit();
      }
    }

    spawnParticles(x, y, color, count = 10) {
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count + Math.random() * 0.5;
        const spd = 28 + Math.random() * 58;
        this.state.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 14,
          size: 2.0 + Math.random() * 2.2,
          color,
          life: 0.38 + Math.random() * 0.22,
          maxLife: 0.6,
        });
      }
    }

    spawnImpactRing(x, y) {
      this.state.impactRings.push({
        x,
        y,
        life: 0.24,
        maxLife: 0.24,
      });
    }

    startLoop() {
      this.lastTime = performance.now();
      const tick = (now) => {
        const dt = Math.min(0.05, (now - this.lastTime) / 1000);
        this.lastTime = now;
        this.update(dt);
        this.renderer.render(this.state);
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }

    update(dt) {
      const s = this.state;
      if (!s || s.paused) return;

      if (s.flowPulse > 0) {
        s.flowPulse = Math.max(0, s.flowPulse - dt * 2.2);
      }

      // Atualiza Drone VIP (hélices girando e saída após entrega)
      if (s.drone) {
        s.drone.rotorAngle += dt * 28;
        if (s.drone.phase === 'exit') {
          s.drone.exitProgress = Math.min(1, s.drone.exitProgress + dt * 2.2);
          const u = easeInOutQuad(s.drone.exitProgress);
          s.drone.x = s.drone.exitStartX - u * 160;
          s.drone.y = s.drone.exitStartY - u * 180;
          s.drone.lift = 0.6 + u * 0.8;
          if (s.drone.exitProgress >= 1) {
            s.drone = null;
          }
        }
      }

      // 0. Atualiza Garagens Spawners (empurra novo veículo assim que a frente ficar livre)
      if (s.garages && s.garages.length > 0) {
        for (const g of s.garages) {
          if (g.spawnPulse > 0) g.spawnPulse = Math.max(0, g.spawnPulse - dt * 4.5);
          if (g.blockerFlash > 0) g.blockerFlash = Math.max(0, g.blockerFlash - dt);
          if (g.spawnCooldown > 0) {
            g.spawnCooldown = Math.max(0, g.spawnCooldown - dt);
            continue;
          }
          if (g.hiddenVehicles.length > 0 && isGarageSpawnClear(g, s.vehicles)) {
            const rawNext = g.hiddenVehicles.shift();
            const spawned = this.createRuntimeVehicle(rawNext, 'spawning');
            spawned.x = g.x;
            spawned.y = g.y;
            spawned.spawnOpacity = 0.2;
            spawned.spawnAnim = {
              sx: g.x,
              sy: g.y,
              ex: g.spawnX,
              ey: g.spawnY,
              progress: 0,
            };
            s.vehicles.push(spawned);
            g.spawnCooldown = 0.35;
            g.spawnPulse = 1;
            sound.playGarageSpawn();
            const mouthPx = this.renderer.worldToScreen(g.spawnX, g.spawnY);
            this.spawnParticles(mouthPx.x, mouthPx.y, '#F3D266', 6);
          }
        }
      }

      // 1. Atualiza veículos (spawn de garagem, tranco de colisão, saída pela pista lateral, partida)
      for (const v of s.vehicles) {
        if (v.shakeTime > 0) v.shakeTime = Math.max(0, v.shakeTime - dt);
        if (v.blockerFlash > 0) v.blockerFlash = Math.max(0, v.blockerFlash - dt);
        if (v.boardPulse > 0) v.boardPulse = Math.max(0, v.boardPulse - dt * 5.8);

        if (v.state === 'spawning' && v.spawnAnim) {
          v.spawnAnim.progress = Math.min(1, v.spawnAnim.progress + dt * 3.1);
          const u = easeOutCubic(v.spawnAnim.progress);
          v.x = v.spawnAnim.sx + (v.spawnAnim.ex - v.spawnAnim.sx) * u;
          v.y = v.spawnAnim.sy + (v.spawnAnim.ey - v.spawnAnim.sy) * u;
          v.spawnOpacity = Math.min(1, 0.25 + u * 0.9);
          if (v.spawnAnim.progress >= 1) {
            v.x = v.spawnAnim.ex;
            v.y = v.spawnAnim.ey;
            v.spawnOpacity = 1;
            v.spawnAnim = null;
            v.state = 'parked';
          }
        }

        if (v.hitShake) {
          v.hitShake.time -= dt;
          if (v.hitShake.time <= 0) v.hitShake = null;
        }

        // Animação física de tranco quando bloqueado
        if (v.bump) {
          const b = v.bump;
          b.time += dt;
          const p = Math.min(1, b.time / b.duration);
          const impactPeak = 0.36;

          if (p < impactPeak) {
            // Fase 1: avança rapidamente até tocar no obstáculo
            const u = easeOutQuad(p / impactPeak);
            v.bumpOffsetX = b.dx * b.lungeDist * u;
            v.bumpOffsetY = b.dy * b.lungeDist * u;
          } else {
            // Dispara impacto exato no pico do contato
            if (!b.hitTriggered) {
              b.hitTriggered = true;
              sound.playBlocked();
              if (b.blocker) {
                b.blocker.blockerFlash = 0.28;
                b.blocker.hitShake = { time: 0.24, dx: b.dx, dy: b.dy };
              }
              if (b.garageBlocker) {
                b.garageBlocker.blockerFlash = 0.28;
              }
              const hitPx = this.renderer.worldToScreen(b.contactX, b.contactY);
              this.spawnImpactRing(hitPx.x, hitPx.y);
              this.spawnParticles(hitPx.x, hitPx.y, '#FFFFFF', 5);
            }
            // Fase 2: retorna suavemente para a posição original com leve recuo elástico
            const u = (p - impactPeak) / (1 - impactPeak);
            const ret = 1 - easeOutCubic(u);
            v.bumpOffsetX = b.dx * b.lungeDist * ret;
            v.bumpOffsetY = b.dy * b.lungeDist * ret;
          }

          if (p >= 1) {
            v.bump = null;
            v.bumpOffsetX = 0;
            v.bumpOffsetY = 0;
          }
        }

        // Animação de saída do pátio -> pista lateral -> vaga da doca
        if (v.state === 'exiting') {
          if (v.isVipTransfer) {
            v.vipProgress = Math.min(1, v.vipProgress + dt * 1.75);
            const t = easeInOutQuad(v.vipProgress);
            const lift = Math.sin(v.vipProgress * Math.PI);
            v.animX = v.vipStart.x + (v.vipEnd.x - v.vipStart.x) * t;
            v.animY = v.vipStart.y + (v.vipEnd.y - v.vipStart.y) * t - lift * 32;
            v.animRad = lerpAngle(v.vipStart.rad, v.vipEnd.rad, t);
            v.animScale = 1 + lift * 0.16 - t * 0.12;
            if (s.drone && s.drone.phase === 'carry') {
              s.drone.x = v.animX;
              s.drone.y = v.animY;
              s.drone.lift = lift;
            }
            if (v.vipProgress >= 1) {
              v.state = 'docked';
              v.animScale = 1;
              v.isVipTransfer = false;
              if (s.drone) {
                s.drone.phase = 'exit';
                s.drone.carrying = false;
                s.drone.exitProgress = 0;
                s.drone.exitStartX = v.vipEnd.x;
                s.drone.exitStartY = v.vipEnd.y;
              }
            }
          } else if (v.exitRoute) {
            // Acelera suavemente na pista e desacelera ao entrar na vaga
            const remain = v.exitRoute.totalLen - v.exitDist;
            const targetSpeed = remain < 55 ? Math.max(220, remain * 8.5) : 760;
            v.exitSpeed += (targetSpeed - v.exitSpeed) * Math.min(1, dt * 10);
            v.exitDist = Math.min(v.exitRoute.totalLen, v.exitDist + v.exitSpeed * dt);

            const sample = sampleSmoothedPath(v.exitRoute, v.exitDist);
            v.animX = sample.x;
            v.animY = sample.y;
            v.animRad = lerpAngle(v.animRad, sample.angle, Math.min(1, dt * 18));

            const ratio = v.exitDist / v.exitRoute.totalLen;
            v.animScale = 1 - Math.max(0, (ratio - 0.72) / 0.28) * 0.14;

            if (v.exitDist >= v.exitRoute.totalLen) {
              v.state = 'docked';
              v.animScale = 1;
              v.exitRoute = null;
            }
          }
        }

        // Animação de partida do veículo lotado para fora da tela
        if (v.state === 'departing' && v.departRoute) {
          v.departSpeed = Math.min(880, v.departSpeed + dt * 1400);
          v.departDist += v.departSpeed * dt;
          const sample = sampleSmoothedPath(v.departRoute, v.departDist);
          v.animX = sample.x;
          v.animY = sample.y;
          v.animRad = lerpAngle(v.animRad, sample.angle, Math.min(1, dt * 16));
          const progress = v.departDist / v.departRoute.totalLen;
          v.opacity = progress > 0.78 ? Math.max(0, 1 - (progress - 0.78) / 0.22) : 1;

          if (v.departDist >= v.departRoute.totalLen) {
            v.state = 'gone';
            v.departRoute = null;
            this.checkWinCondition();
          }
        }
      }

      // 2. Avanço fluido contínuo de cada passageiro ao longo da pista curva em U
      const spacing = this.renderer.getTrackSpacing();
      const slideLerp = Math.min(1, dt * 14);
      for (let i = 0; i < s.queue.length; i++) {
        const targetDist = i * spacing;
        const item = s.queue[i];
        if (item.dist > targetDist) {
          item.dist += (targetDist - item.dist) * slideLerp;
          if (item.dist - targetDist < 0.25) item.dist = targetDist;
        } else {
          item.dist = targetDist;
        }
      }

      // 3. Embarque rápido e simultâneo para múltiplos veículos estacionados da mesma cor
      if (s.status === 'playing') {
        s.boardCooldown = Math.max(0, s.boardCooldown - dt);
        if (s.boardCooldown <= 0 && s.queue.length > 0) {
          const nextColor = s.queue[0].color;

          // Encontra todos os veículos estacionados da mesma cor com assentos livres
          const matchingSlots = s.dockSlots.filter(
            (slot) =>
              slot.vehicle &&
              slot.vehicle.state === 'docked' &&
              slot.vehicle.color === nextColor &&
              slot.vehicle.boarded + slot.vehicle.incoming < slot.vehicle.capacity
          );

          if (matchingSlots.length > 0) {
            // Distribui em round-robin para embarque simultâneo fluido em múltiplos veículos
            const targetSlot = matchingSlots[s.boardRoundRobin % matchingSlots.length];
            s.boardRoundRobin++;

            const vehicle = targetSlot.vehicle;
            const seatIndex = vehicle.boarded + vehicle.incoming;
            s.queue.shift();
            vehicle.incoming++;
            // Cadência ainda mais ágil quando há múltiplos veículos embarcando juntos
            s.boardCooldown = matchingSlots.length > 1 ? 0.058 : 0.078;
            s.stuckTimer = 0;

            const gate = this.renderer.track.points[0];
            const seatPos = this.renderer.getDockedSeatPosition(
              targetSlot.index,
              vehicle,
              seatIndex
            );
            s.boardingAnims.push({
              color: nextColor,
              vehicle,
              slot: targetSlot,
              sx: gate.x,
              sy: gate.y,
              cx: (gate.x + seatPos.x) * 0.5,
              cy: Math.min(gate.y, seatPos.y) - 8,
              ex: seatPos.x,
              ey: seatPos.y,
              progress: 0,
            });
          } else {
            s.boardCombo = 0;
          }
        }
      }

      // 4. Atualiza passageiros correndo para os assentos no teto
      for (let i = s.boardingAnims.length - 1; i >= 0; i--) {
        const anim = s.boardingAnims[i];
        if (anim.delay && anim.delay > 0) {
          anim.delay -= dt;
          continue;
        }
        anim.progress += dt * 5.4;
        if (anim.progress >= 1) {
          s.boardingAnims.splice(i, 1);
          const v = anim.vehicle;
          v.incoming = Math.max(0, v.incoming - 1);
          v.boarded++;
          v.boardPulse = 1;
          s.boardCombo++;
          sound.playBoard(s.boardCombo);

          if (v.boarded >= v.capacity) {
            this.departVehicle(v, anim.slot);
          }
        }
      }

      // 5. Atualiza chaves voadoras desbloqueando vagas extras (+)
      for (let i = s.keyAnims.length - 1; i >= 0; i--) {
        const anim = s.keyAnims[i];
        anim.progress = Math.min(1, anim.progress + dt * 1.9);
        if (anim.progress >= 1) {
          s.keyAnims.splice(i, 1);
          const targetSlot = anim.targetSlot;
          targetSlot.locked = false;
          targetSlot.unlockPending = false;
          const rect = this.renderer.dockRects[targetSlot.index];
          this.spawnImpactRing(rect.cx, rect.cy);
          this.spawnParticles(rect.cx, rect.cy, '#F3D266', 16);
          sound.playKeyUnlock();
          this.showToast('Vaga extra + desbloqueada!');
          s.stuckTimer = 0;
        }
      }

      // 6. Atualiza partículas e anéis de impacto
      for (let i = s.particles.length - 1; i >= 0; i--) {
        const pt = s.particles[i];
        pt.x += pt.vx * dt;
        pt.y += pt.vy * dt;
        pt.vy += 90 * dt;
        pt.life -= dt;
        if (pt.life <= 0) s.particles.splice(i, 1);
      }

      for (let i = s.impactRings.length - 1; i >= 0; i--) {
        const ring = s.impactRings[i];
        ring.life -= dt;
        if (ring.life <= 0) s.impactRings.splice(i, 1);
      }

      // 6. Verifica derrota (doca lotada sem correspondência)
      this.checkStuckCondition(dt);
    }

    departVehicle(vehicle, slot) {
      const rect = this.renderer.dockRects[slot.index];
      slot.vehicle = null;
      vehicle.state = 'departing';
      vehicle.animX = rect.cx;
      vehicle.animY = rect.cy;
      vehicle.animRad = -Math.PI * 0.5;
      vehicle.animScale = 0.86;
      vehicle.opacity = 1;

      // Sai para cima da vaga e acelera para fora da tela pela lateral mais próxima
      const goRight = rect.cx >= this.renderer.width * 0.5;
      const exitY = rect.y - 16;
      const offX = goRight ? this.renderer.width + 72 : -72;
      vehicle.departRoute = buildSmoothedPath([
        { x: rect.cx, y: rect.cy },
        { x: rect.cx, y: exitY },
        { x: offX, y: exitY },
      ]);
      vehicle.departDist = 0;
      vehicle.departSpeed = 240;

      const pal = COLORS[vehicle.color] || COLORS.azul;
      this.spawnParticles(rect.cx, rect.cy, pal.highlight, 14);
      sound.playDepart();

      // Se for um Veículo-Chave, lança a chave voadora para desbloquear uma vaga extra (+)
      if (vehicle.hasKey) {
        vehicle.hasKey = false;
        const nextLocked = this.state.dockSlots.find(
          (sl) => sl.locked && !sl.unlockPending
        );
        if (nextLocked) {
          nextLocked.unlockPending = true;
          const targetRect = this.renderer.dockRects[nextLocked.index];
          this.state.keyAnims.push({
            sx: rect.cx,
            sy: rect.cy,
            cx: (rect.cx + targetRect.cx) * 0.5,
            cy: Math.min(rect.cy, targetRect.cy) - 42,
            ex: targetRect.cx,
            ey: targetRect.cy,
            targetSlot: nextLocked,
            progress: 0,
          });
        }
      }

      // Medidor de Fluxo / Combo: cada veículo que parte lotado preenche 25% (4 = +1 carga, máx 3)
      if (this.state.tacticalCharges < FLOW_CONFIG.maxCharges) {
        this.state.flowProgress++;
        if (this.state.flowProgress >= FLOW_CONFIG.stepsPerCharge) {
          this.state.flowProgress = 0;
          this.state.tacticalCharges = Math.min(
            FLOW_CONFIG.maxCharges,
            this.state.tacticalCharges + 1
          );
          this.state.flowPulse = 1;
          this.syncPowerupButtons();
          sound.playFlowCharge();
          this.showToast('+1 Carga Tática (Fluxo 100%)');
        }
      }

      // Incrementa streak de eficiência se a doca não estava completamente lotada sem saída
      const occupiedStandard = this.state.dockSlots.filter(
        (sl) => sl.kind !== 'vip' && !sl.locked && sl.vehicle
      ).length;
      const totalActiveStandard = this.state.dockSlots.filter(
        (sl) => sl.kind !== 'vip' && !sl.locked
      ).length;
      if (occupiedStandard < totalActiveStandard) {
        this.state.streak++;
        if (this.state.streak > this.state.maxStreak) {
          this.state.maxStreak = this.state.streak;
        }
        this.updateMetricsHud();
      }
    }

    checkWinCondition() {
      const s = this.state;
      if (s.status !== 'playing') return;
      const anyLeft = s.vehicles.some((v) => v.state !== 'gone');
      const anyHidden = (s.garages || []).some((g) => g.hiddenVehicles.length > 0);
      if (!anyLeft && !anyHidden && s.queue.length === 0 && s.boardingAnims.length === 0) {
        s.status = 'won';
        const elapsedSec = Math.max(1, Math.round((performance.now() - s.startTime) / 1000));
        const mins = Math.floor(elapsedSec / 60);
        const secs = String(elapsedSec % 60).padStart(2, '0');

        // Cálculo da Pontuação Estratégica e Eficiência
        const baseScore = s.level.meta.totalPassengers * 12 + s.level.meta.vehicleCount * 35;
        const streakBonus = s.maxStreak * 85;
        const efficiencyBonus = Math.max(0, 350 - s.bumps * 45 - s.powerupsUsed * 150);
        const totalScore = baseScore + streakBonus + efficiencyBonus;

        let rank = 'B';
        if (s.powerupsUsed === 0 && s.bumps <= 2 && s.maxStreak >= 4) rank = 'S';
        else if (s.powerupsUsed <= 1 && s.maxStreak >= 2) rank = 'A';

        // Persistência automática premium (sem moedas): fase seguinte, concluídas e recorde
        const isNewRecord = totalScore > this.saveData.bestScore;
        if (isNewRecord) {
          this.saveData.bestScore = totalScore;
        }
        this.saveData.completedLevels++;
        this.saveData.currentLevel = Math.max(this.saveData.currentLevel, s.levelNumber + 1);
        this.persist();

        this.ui.winEyebrow.textContent = isNewRecord ? 'NOVO RECORDE!' : 'EMBARQUE CONCLUÍDO';
        this.ui.winTitle.textContent = `Fase ${s.levelNumber}`;
        this.ui.winRank.textContent = rank;
        this.ui.winScore.textContent = totalScore.toLocaleString('pt-BR');
        this.ui.winCaption.textContent = isNewRecord
          ? 'MELHOR PONTUAÇÃO ESTRATÉGICA'
          : `RECORDE: ${this.saveData.bestScore.toLocaleString('pt-BR')}`;
        this.ui.statStreak.textContent = `×${Math.max(1, s.maxStreak)}`;
        this.ui.statMoves.textContent = String(s.moves);
        this.ui.statPassengers.textContent = String(s.level.meta.totalPassengers);
        this.ui.statTime.textContent = `${mins}:${secs}`;
        this.ui.overlayWin.classList.remove('hidden');
        sound.playWin();
      }
    }

    checkStuckCondition(dt) {
      const s = this.state;
      if (s.status !== 'playing' || s.queue.length === 0 || s.vipMode) return;

      const busy =
        s.boardingAnims.length > 0 ||
        s.vehicles.some((v) => v.state === 'exiting' || v.state === 'departing');
      if (busy) {
        s.stuckTimer = 0;
        return;
      }

      const nextColor = s.queue[0].color;
      const hasMatchInDock = s.dockSlots.some(
        (slot) => slot.vehicle && slot.vehicle.state === 'docked' && slot.vehicle.color === nextColor
      );
      if (hasMatchInDock) {
        s.stuckTimer = 0;
        return;
      }

      const freeActiveSlot = s.dockSlots.some(
        (slot) => slot.kind !== 'vip' && !slot.locked && !slot.vehicle
      );
      if (freeActiveSlot) {
        s.stuckTimer = 0;
        return;
      }

      // Todas as vagas ativas da doca estão ocupadas e nenhuma combina com a ponta da fila -> Modal "Sem vagas"
      s.stuckTimer += dt;
      if (s.stuckTimer >= 0.55) {
        s.status = 'lost';
        s.streak = 0;
        this.updateMetricsHud();
        const organizeAvailable = this.canAffordPowerup();
        const vipAvailable =
          !s.dockSlots[DOCK_CONFIG.vipIndex].vehicle && this.canAffordPowerup();
        this.ui.btnLoseOrganize.classList.toggle('hidden', !organizeAvailable);
        this.ui.btnLoseVip.classList.toggle('hidden', !vipAvailable);
        this.ui.overlayLose.classList.remove('hidden');
      }
    }
  }

  LC.Game = Game;
})(window.LastCall = window.LastCall || {});
