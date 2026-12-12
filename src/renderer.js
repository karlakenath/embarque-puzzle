(function (LC) {
  const { COLORS, DOCK_CONFIG, LAYOUT_ZONES, FLOW_CONFIG } = LC;

  function roundRectPath(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  function buildUTrackPolyline(width, height) {
    const topY = height * LAYOUT_ZONES.trackTop + 26;
    const botY = height * LAYOUT_ZONES.trackBottom - 18;
    const padX = Math.max(28, width * 0.095);
    const leftX = padX;
    const rightX = width - padX;
    const centerX = width * 0.5;
    const cornerR = Math.min(38, (botY - topY) * 0.32, (rightX - leftX) * 0.16);

    const rawPoints = [];

    const pushArc = (cx, cy, r, startAng, endAng, steps = 14) => {
      for (let i = 0; i <= steps; i++) {
        const a = startAng + ((endAng - startAng) * i) / steps;
        rawPoints.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
      }
    };

    rawPoints.push({ x: centerX, y: botY });
    rawPoints.push({ x: leftX + cornerR, y: botY });
    pushArc(leftX + cornerR, botY - cornerR, cornerR, Math.PI * 0.5, Math.PI, 12);
    rawPoints.push({ x: leftX, y: topY + cornerR });
    pushArc(leftX + cornerR, topY + cornerR, cornerR, Math.PI, Math.PI * 1.5, 12);
    rawPoints.push({ x: rightX - cornerR, y: topY });
    pushArc(rightX - cornerR, topY + cornerR, cornerR, Math.PI * 1.5, Math.PI * 2, 12);
    rawPoints.push({ x: rightX, y: botY - cornerR });
    pushArc(rightX - cornerR, botY - cornerR, cornerR, 0, Math.PI * 0.5, 12);
    rawPoints.push({ x: centerX + 34, y: botY });

    const cumLen = [0];
    let totalLen = 0;
    for (let i = 1; i < rawPoints.length; i++) {
      const dx = rawPoints[i].x - rawPoints[i - 1].x;
      const dy = rawPoints[i].y - rawPoints[i - 1].y;
      const d = Math.hypot(dx, dy);
      totalLen += d;
      cumLen.push(totalLen);
    }

    return {
      points: rawPoints,
      cumLen,
      totalLen,
      centerX,
      centerY: (topY + botY) * 0.5,
      topY,
      botY,
      leftX,
      rightX,
    };
  }

  function sampleTrack(track, dist) {
    const d = Math.max(0, Math.min(track.totalLen, dist));
    const { points, cumLen } = track;
    let lo = 0;
    let hi = cumLen.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (cumLen[mid] <= d) lo = mid;
      else hi = mid;
    }
    const segLen = Math.max(1e-5, cumLen[hi] - cumLen[lo]);
    const t = (d - cumLen[lo]) / segLen;
    const p0 = points[lo];
    const p1 = points[hi];
    return {
      x: p0.x + (p1.x - p0.x) * t,
      y: p0.y + (p1.y - p0.y) * t,
      angle: Math.atan2(p1.y - p0.y, p1.x - p0.x),
    };
  }

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.width = 390;
      this.height = 693;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.track = null;
      this.dockRects = [];
      this.lotTransform = null;
    }

    resize(width, height) {
      if (width < 10 || height < 10) return;
      this.width = width;
      this.height = height;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.round(width * this.dpr);
      this.canvas.height = Math.round(height * this.dpr);
      this.track = buildUTrackPolyline(width, height);
      this.dockRects = this.computeDockRects();
    }

    computeDockRects() {
      const w = this.width;
      const h = this.height;
      const dockTop = h * LAYOUT_ZONES.dockTop;
      const dockH = h * (LAYOUT_ZONES.dockBottom - LAYOUT_ZONES.dockTop);
      const padX = Math.max(10, w * 0.03);
      const gap = Math.max(5, w * 0.014);
      const count = DOCK_CONFIG.totalSlots;
      const availW = w - padX * 2 - gap * (count - 1);
      const slotW = availW / count;
      const slotH = Math.min(dockH * 0.84, slotW * 1.62);
      const y = dockTop + (dockH - slotH) * 0.5;

      const rects = [];
      for (let i = 0; i < count; i++) {
        const x = padX + i * (slotW + gap);
        rects.push({
          index: i,
          x,
          y,
          w: slotW,
          h: slotH,
          cx: x + slotW * 0.5,
          cy: y + slotH * 0.5,
          isVip: i === DOCK_CONFIG.vipIndex,
        });
      }
      return rects;
    }

    computeLotTransform(level) {
      const w = this.width;
      const h = this.height;
      const padX = Math.max(12, w * 0.036);
      const lotTopPx = h * LAYOUT_ZONES.lotTop;
      const lotBotPx = h * LAYOUT_ZONES.lotBottom;
      const boxX = padX;
      const boxY = lotTopPx;
      const boxW = w - padX * 2;
      const boxH = lotBotPx - lotTopPx;

      // Margem reservada para a pista lateral de contorno ao redor do pátio
      const roadPad = Math.max(18, Math.min(24, w * 0.056));
      const scaleX = (boxW - roadPad * 2) / level.lotWidth;
      const scaleY = (boxH - roadPad * 2) / level.lotHeight;
      const scale = Math.min(scaleX, scaleY);

      const drawW = level.lotWidth * scale;
      const drawH = level.lotHeight * scale;
      const offsetX = boxX + (boxW - drawW) * 0.5;
      const offsetY = boxY + (boxH - drawH) * 0.5;

      this.lotTransform = {
        boxX,
        boxY,
        boxW,
        boxH,
        roadPad,
        laneLeft: boxX + roadPad * 0.48,
        laneRight: boxX + boxW - roadPad * 0.48,
        laneTop: boxY + roadPad * 0.48,
        laneBottom: boxY + boxH - roadPad * 0.48,
        scale,
        offsetX,
        offsetY,
      };
      return this.lotTransform;
    }

    /**
     * Retorna a posição exata (x, y) em pixels de um assento específico no teto de um veículo na doca
     */
    getDockedSeatPosition(slotIndex, vehicle, seatIndex) {
      const rect = this.dockRects[slotIndex];
      if (!rect) return { x: this.width * 0.5, y: this.height * 0.34 };
      const vw = rect.w * 0.78;
      const vh =
        rect.h * (vehicle.type === 'bus' ? 0.84 : vehicle.type === 'van' ? 0.74 : 0.64);
      const x = rect.cx - vw * 0.5;
      const y = rect.cy - vh * 0.5;
      const extrude = 5;

      const cols = 2;
      const rows = vehicle.capacity / 2;
      const areaTop = y - extrude * 0.5 + Math.min(12, vh * 0.26);
      const areaH = vh - Math.min(16, vh * 0.34);
      const cellW = (vw - 8) / cols;
      const cellH = areaH / rows;
      const clampedIdx = Math.max(0, Math.min(vehicle.capacity - 1, seatIndex));
      const r = Math.floor(clampedIdx / cols);
      const c = clampedIdx % cols;
      return {
        x: x + 4 + cellW * (c + 0.5),
        y: areaTop + cellH * (r + 0.5),
      };
    }

    getTrackSpacing() {
      const trackWidth = Math.max(24, Math.min(32, this.width * 0.072));
      return Math.max(15, trackWidth * 0.62);
    }

    getTrackPoint(dist) {
      if (!this.track) return { x: this.width * 0.5, y: this.height * 0.2 };
      return sampleTrack(this.track, dist);
    }

    worldToScreen(wx, wy) {
      const t = this.lotTransform;
      return {
        x: t.offsetX + wx * t.scale,
        y: t.offsetY + wy * t.scale,
      };
    }

    screenToWorld(sx, sy) {
      const t = this.lotTransform;
      return {
        x: (sx - t.offsetX) / t.scale,
        y: (sy - t.offsetY) / t.scale,
      };
    }

    render(state) {
      if (!state || !this.track) return;
      const ctx = this.ctx;
      ctx.save();
      ctx.scale(this.dpr, this.dpr);

      this.drawBackground(ctx);
      this.drawTrackZone(ctx, state);
      this.drawFlowBar(ctx, state);
      this.drawDockZone(ctx, state);
      this.drawParkingLotZone(ctx, state);
      this.drawMovingVehicles(ctx, state);
      this.drawVipDrone(ctx, state);
      this.drawBoardingPassengers(ctx, state);
      this.drawFlyingKeys(ctx, state);
      this.drawImpactRings(ctx, state);
      this.drawParticles(ctx, state);

      ctx.restore();
    }

    drawBackground(ctx) {
      const { width: w, height: h } = this;
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, '#191D25');
      grad.addColorStop(0.36, '#161A21');
      grad.addColorStop(1, '#13161C');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }

    drawTrackZone(ctx, state) {
      const track = this.track;
      if (!track) return;

      const { points, centerX, centerY } = track;
      const trackWidth = Math.max(24, Math.min(32, this.width * 0.072));

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y + 4);
      for (let i = 1; i < points.length; i++) {
        ctx.lineTo(points[i].x, points[i].y + 4);
      }
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.lineWidth = trackWidth + 4;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) {
        ctx.lineTo(points[i].x, points[i].y);
      }
      ctx.strokeStyle = '#282E3A';
      ctx.lineWidth = trackWidth + 4;
      ctx.stroke();

      ctx.strokeStyle = '#1E232D';
      ctx.lineWidth = trackWidth;
      ctx.stroke();

      ctx.setLineDash([4, 7]);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      const gate = points[0];
      ctx.save();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.beginPath();
      ctx.arc(gate.x, gate.y, trackWidth * 0.42, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.beginPath();
      ctx.moveTo(gate.x, gate.y + trackWidth * 0.56 + 5);
      ctx.lineTo(gate.x - 5, gate.y + trackWidth * 0.56 - 1);
      ctx.lineTo(gate.x + 5, gate.y + trackWidth * 0.56 - 1);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      ctx.save();
      const pillW = Math.min(148, (track.rightX - track.leftX) * 0.52);
      const pillH = 54;
      roundRectPath(ctx, centerX - pillW * 0.5, centerY - pillH * 0.5, pillW, pillH, 14);
      ctx.fillStyle = 'rgba(28, 33, 43, 0.72)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#F2F4F8';
      ctx.font = '700 18px Inter, system-ui, sans-serif';
      ctx.fillText(`Fase ${state.levelNumber}`, centerX, centerY - 7);

      const remaining = state.queue.length + state.boardingAnims.length;
      ctx.fillStyle = '#8C96A8';
      ctx.font = '500 11px Inter, system-ui, sans-serif';
      ctx.fillText(
        remaining === 1 ? '1 passageiro' : `${remaining} passageiros`,
        centerX,
        centerY + 12
      );
      ctx.restore();

      const spacing = this.getTrackSpacing();
      const maxVisible = Math.floor((track.totalLen - 8) / spacing) + 2;
      const count = Math.min(state.queue.length, maxVisible);
      const pRadius = Math.max(5.5, trackWidth * 0.25);

      for (let i = count - 1; i >= 0; i--) {
        const item = state.queue[i];
        const dist = item.dist;
        if (dist > track.totalLen) continue;
        const pos = sampleTrack(track, dist);
        this.drawPassenger25D(ctx, pos.x, pos.y, pRadius, item.color, i === 0);
      }
    }

    drawPassenger25D(ctx, x, y, r, colorKey, highlight = false) {
      const pal = COLORS[colorKey] || COLORS.azul;

      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
      ctx.beginPath();
      ctx.ellipse(x + 1.5, y + r * 0.72, r * 0.95, r * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();

      if (highlight) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(x, y + r * 0.5, r * 1.25, r * 0.75, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.fillStyle = pal.side;
      ctx.beginPath();
      ctx.ellipse(x, y + r * 0.22, r * 0.92, r * 0.66, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = pal.passenger;
      ctx.beginPath();
      ctx.ellipse(x, y - r * 0.05, r * 0.88, r * 0.6, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = pal.highlight;
      ctx.beginPath();
      ctx.arc(x, y - r * 0.52, r * 0.52, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.beginPath();
      ctx.arc(x - r * 0.16, y - r * 0.66, r * 0.18, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    /**
     * Desenha a barra discreta de "Fluxo / Combo" e Cargas Compartilhadas acima da doca
     */
    drawFlowBar(ctx, state) {
      const w = this.width;
      const top = this.height * LAYOUT_ZONES.flowTop;
      const h = this.height * (LAYOUT_ZONES.flowBottom - LAYOUT_ZONES.flowTop);
      const padX = Math.max(10, w * 0.03);
      const cy = top + h * 0.5;
      const steps = FLOW_CONFIG.stepsPerCharge; // 4 segmentos (25% cada)
      const maxCharges = FLOW_CONFIG.maxCharges; // 3 cargas máx
      const pulse = state.flowPulse || 0;

      ctx.save();
      // Rótulo discreto FLUXO à esquerda
      ctx.font = '700 9px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = pulse > 0 ? '#F3D266' : 'rgba(152, 162, 179, 0.72)';
      ctx.fillText('FLUXO', padX, cy + 0.5);

      // 8 segmentos de 12,5% cada
      const barStartX = padX + 40;
      const chargesWidth = 86;
      const barAvailW = Math.max(80, w - padX * 2 - 40 - chargesWidth - 10);
      const segGap = 3;
      const segW = (barAvailW - segGap * (steps - 1)) / steps;
      const segH = 6;
      const segY = cy - segH * 0.5;

      const isMaxed = state.tacticalCharges >= maxCharges;

      for (let i = 0; i < steps; i++) {
        const sx = barStartX + i * (segW + segGap);
        const filled = isMaxed || i < state.flowProgress;
        roundRectPath(ctx, sx, segY, segW, segH, 3);
        if (filled) {
          ctx.fillStyle = pulse > 0 ? '#FFE07A' : isMaxed ? '#7CCBA2' : '#D4AF37';
        } else {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
        }
        ctx.fill();
      }

      // Indicador discreto de Cargas Compartilhadas (3 losangos) à direita
      const rightEdge = w - padX;
      const pipGap = 11;
      for (let i = 0; i < maxCharges; i++) {
        const px = rightEdge - (maxCharges - 1 - i) * pipGap - 4;
        const active = i < state.tacticalCharges;
        ctx.save();
        ctx.translate(px, cy);
        ctx.rotate(Math.PI / 4);
        const r = active ? 3.8 : 3.2;
        ctx.fillStyle = active ? '#F3D266' : 'rgba(255, 255, 255, 0.12)';
        ctx.fillRect(-r, -r, r * 2, r * 2);
        ctx.restore();
      }

      ctx.font = '700 9px Inter, system-ui, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillStyle = state.tacticalCharges > 0 ? '#F3D266' : 'rgba(152, 162, 179, 0.5)';
      ctx.fillText(`CARGAS`, rightEdge - maxCharges * pipGap - 4, cy + 0.5);
      ctx.restore();
    }

    drawDockZone(ctx, state) {
      const w = this.width;
      const dockTop = this.height * LAYOUT_ZONES.dockTop;
      const dockH = this.height * (LAYOUT_ZONES.dockBottom - LAYOUT_ZONES.dockTop);
      const padX = Math.max(6, w * 0.018);

      ctx.save();
      roundRectPath(ctx, padX, dockTop, w - padX * 2, dockH, 14);
      ctx.fillStyle = '#1D222C';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();

      for (const rect of this.dockRects) {
        const slot = state.dockSlots[rect.index];
        this.drawDockSlot(ctx, rect, slot, state);
      }
    }

    drawDockSlot(ctx, rect, slot, state) {
      const { x, y, w, h, cx, cy } = rect;
      const isVip = slot.kind === 'vip';
      const isLocked = slot.locked;
      const isVipArmed = isVip && state.vipMode;

      ctx.save();
      roundRectPath(ctx, x, y, w, h, 8);

      if (isVip) {
        const grad = ctx.createLinearGradient(x, y, x, y + h);
        grad.addColorStop(0, isVipArmed ? 'rgba(212, 175, 55, 0.34)' : 'rgba(212, 175, 55, 0.16)');
        grad.addColorStop(1, 'rgba(155, 118, 25, 0.08)');
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.strokeStyle = isVipArmed ? '#F3D266' : 'rgba(212, 175, 55, 0.72)';
        ctx.lineWidth = isVipArmed ? 2 : 1.4;
        ctx.stroke();
      } else if (isLocked) {
        ctx.fillStyle = 'rgba(15, 18, 24, 0.55)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        ctx.fillStyle = '#151922';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.13)';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }

      if (!slot.vehicle) {
        if (isVip) {
          ctx.fillStyle = isVipArmed ? '#FFE07A' : '#D4AF37';
          this.drawStar4(ctx, cx, cy - 6, 6.5);
          ctx.font = '700 8px Inter, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('VIP', cx, cy + 9);
        } else if (isLocked) {
          // Vaga Extra (+) bloqueada — desbloqueável via Veículo-Chave
          this.drawLockedPlusSlot(ctx, cx, cy, Math.min(w * 0.32, 13));
        } else {
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
          ctx.lineWidth = 1.2;
          const m = 6;
          ctx.beginPath();
          ctx.moveTo(x + m, y + m + 4);
          ctx.lineTo(x + m, y + m);
          ctx.lineTo(x + m + 4, y + m);
          ctx.moveTo(x + w - m - 4, y + m);
          ctx.lineTo(x + w - m, y + m);
          ctx.lineTo(x + w - m, y + m + 4);
          ctx.stroke();
        }
      }
      ctx.restore();

      if (slot.vehicle && slot.vehicle.state === 'docked') {
        this.drawDockedVehicle(ctx, rect, slot.vehicle);
      }
    }

    drawStar4(ctx, cx, cy, r) {
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const rad = i % 2 === 0 ? r : r * 0.36;
        const a = (i * Math.PI) / 4 - Math.PI / 2;
        const px = cx + Math.cos(a) * rad;
        const py = cy + Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    }

    drawLockedPlusSlot(ctx, cx, cy, size) {
      ctx.save();
      // Ícone "+" minimalista no centro
      ctx.strokeStyle = 'rgba(212, 175, 55, 0.42)';
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      const arm = size * 0.52;
      ctx.beginPath();
      ctx.moveTo(cx - arm, cy - 5);
      ctx.lineTo(cx + arm, cy - 5);
      ctx.moveTo(cx, cy - 5 - arm);
      ctx.lineTo(cx, cy - 5 + arm);
      ctx.stroke();

      // Mini ícone de chave discreto abaixo do "+"
      this.drawMinimalKey(ctx, cx, cy + 10, 5.2, 'rgba(212, 175, 55, 0.45)');
      ctx.restore();
    }

    /**
     * Desenha um ícone minimalista de Chave dourada (usado em Veículos-Chave e animação voadora)
     */
    drawMinimalKey(ctx, cx, cy, scale, color = '#F3D266') {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = Math.max(1.4, scale * 0.28);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Anel da chave (esquerda)
      ctx.beginPath();
      ctx.arc(-scale * 0.65, 0, scale * 0.48, 0, Math.PI * 2);
      ctx.stroke();

      // Haste + dentes minimalistas (direita)
      ctx.beginPath();
      ctx.moveTo(-scale * 0.17, 0);
      ctx.lineTo(scale * 1.1, 0);
      ctx.moveTo(scale * 0.68, 0);
      ctx.lineTo(scale * 0.68, scale * 0.44);
      ctx.moveTo(scale * 1.05, 0);
      ctx.lineTo(scale * 1.05, scale * 0.36);
      ctx.stroke();
      ctx.restore();
    }

    drawPadlock(ctx, cx, cy, size) {
      ctx.save();
      ctx.strokeStyle = 'rgba(152, 162, 179, 0.55)';
      ctx.fillStyle = 'rgba(152, 162, 179, 0.25)';
      ctx.lineWidth = 1.5;

      const bw = size * 1.1;
      const bh = size * 0.85;
      ctx.beginPath();
      ctx.arc(cx, cy - bh * 0.25, bw * 0.32, Math.PI, 0);
      ctx.stroke();
      roundRectPath(ctx, cx - bw * 0.5, cy - bh * 0.22, bw, bh, 2.5);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    drawDockedVehicle(ctx, rect, vehicle) {
      const pal = COLORS[vehicle.color] || COLORS.azul;
      const scalePulse = 1 + (vehicle.boardPulse || 0) * 0.08;
      const vw = rect.w * 0.78 * scalePulse;
      const vh =
        rect.h *
        (vehicle.type === 'bus' ? 0.84 : vehicle.type === 'van' ? 0.74 : 0.64) *
        scalePulse;
      const x = rect.cx - vw * 0.5;
      const y = rect.cy - vh * 0.5;
      const extrude = 5;

      ctx.save();
      roundRectPath(ctx, x + 2, y + extrude + 2, vw, vh, 6);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
      ctx.fill();

      roundRectPath(ctx, x, y + extrude * 0.5, vw, vh, 6);
      ctx.fillStyle = pal.side;
      ctx.fill();

      roundRectPath(ctx, x, y - extrude * 0.5, vw, vh, 6);
      ctx.fillStyle = pal.top;
      ctx.fill();

      roundRectPath(
        ctx,
        x + vw * 0.14,
        y - extrude * 0.5 + 3,
        vw * 0.72,
        Math.min(7, vh * 0.16),
        2.5
      );
      ctx.fillStyle = pal.dark;
      ctx.fill();

      const cols = 2;
      const rows = vehicle.capacity / 2;
      const areaTop = y - extrude * 0.5 + Math.min(12, vh * 0.26);
      const areaH = vh - Math.min(16, vh * 0.34);
      const cellW = (vw - 8) / cols;
      const cellH = areaH / rows;
      const dotR = Math.min(cellW, cellH) * 0.31;

      for (let i = 0; i < vehicle.capacity; i++) {
        const r = Math.floor(i / cols);
        const c = i % cols;
        const dx = x + 4 + cellW * (c + 0.5);
        const dy = areaTop + cellH * (r + 0.5);
        const occupied = i < vehicle.boarded;

        ctx.beginPath();
        ctx.arc(dx, dy, dotR, 0, Math.PI * 2);
        ctx.fillStyle = occupied ? '#FFFFFF' : 'rgba(0, 0, 0, 0.28)';
        ctx.fill();
      }

      // Distintivo minimalista de Chave no veículo estacionado na doca
      if (vehicle.hasKey) {
        const kx = rect.cx;
        const ky = y - extrude * 0.5 - 2;
        ctx.fillStyle = '#181C24';
        ctx.beginPath();
        ctx.arc(kx, ky, 7.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#F3D266';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        this.drawMinimalKey(ctx, kx, ky, 3.8, '#F3D266');
      }
      ctx.restore();
    }

    drawParkingLotZone(ctx, state) {
      const t = this.computeLotTransform(state.level);

      ctx.save();
      roundRectPath(ctx, t.boxX, t.boxY, t.boxW, t.boxH, 16);
      ctx.fillStyle = '#1B1F28';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.save();
      roundRectPath(ctx, t.boxX + 1, t.boxY + 1, t.boxW - 2, t.boxH - 2, 15);
      ctx.clip();

      // Grade arquitetônica alinhada à largura real de 1 faixa (1.0 unidade do mundo)
      const gridPx = Math.max(14, t.scale * 1.0);
      const startGX = t.offsetX - Math.floor((t.offsetX - t.boxX) / gridPx) * gridPx;
      const startGY = t.offsetY - Math.floor((t.offsetY - t.boxY) / gridPx) * gridPx;

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.052)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = startGX; gx <= t.boxX + t.boxW; gx += gridPx) {
        if (gx < t.boxX) continue;
        ctx.moveTo(gx, t.boxY);
        ctx.lineTo(gx, t.boxY + t.boxH);
      }
      for (let gy = startGY; gy <= t.boxY + t.boxH; gy += gridPx) {
        if (gy < t.boxY) continue;
        ctx.moveTo(t.boxX, gy);
        ctx.lineTo(t.boxX + t.boxW, gy);
      }
      ctx.stroke();

      // Micro-cruzes sutis nas interseções da grade para referência espacial imediata
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.11)';
      ctx.lineWidth = 1;
      const tick = 2.5;
      ctx.beginPath();
      for (let gx = startGX; gx <= t.boxX + t.boxW; gx += gridPx) {
        if (gx < t.boxX + 4 || gx > t.boxX + t.boxW - 4) continue;
        for (let gy = startGY; gy <= t.boxY + t.boxH; gy += gridPx) {
          if (gy < t.boxY + 4 || gy > t.boxY + t.boxH - 4) continue;
          ctx.moveTo(gx - tick, gy);
          ctx.lineTo(gx + tick, gy);
          ctx.moveTo(gx, gy - tick);
          ctx.lineTo(gx, gy + tick);
        }
      }
      ctx.stroke();

      // Pista lateral de contorno arquitetônica ao redor do pátio
      ctx.save();
      roundRectPath(
        ctx,
        t.laneLeft,
        t.laneTop,
        t.laneRight - t.laneLeft,
        t.laneBottom - t.laneTop,
        10
      );
      ctx.setLineDash([5, 7]);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // Marcação discreta no piso em frente à saída de cada Garagem Spawner
      if (state.garages && state.garages.length > 0) {
        for (const g of state.garages) {
          this.drawGarageSpawnFloorMark(ctx, g, t);
        }
      }

      // Painter's algorithm: ordena veículos (parked/spawning) e garagens por Y
      const drawables = [];
      for (const v of state.vehicles) {
        if (v.state === 'parked' || v.state === 'spawning') {
          drawables.push({ kind: 'vehicle', y: v.y, item: v });
        }
      }
      if (state.garages) {
        for (const g of state.garages) {
          drawables.push({ kind: 'garage', y: g.y, item: g });
        }
      }
      drawables.sort((a, b) => a.y - b.y);

      for (const entry of drawables) {
        if (entry.kind === 'garage') {
          this.drawGarage25D(ctx, entry.item, t);
          continue;
        }
        const v = entry.item;
        const pos = this.worldToScreen(v.x, v.y);
        // Largura e comprimento visuais alinhados fielmente à hitbox física (0.92 / 0.88)
        const lenPx = v.length * t.scale * 0.92;
        const widPx = v.width * t.scale * 0.88;
        const extrudePx = Math.max(4, v.height * t.scale * 0.4);
        const rad = (v.angle * Math.PI) / 180;

        let sx = pos.x + (v.bumpOffsetX || 0) * t.scale;
        let sy = pos.y + (v.bumpOffsetY || 0) * t.scale;

        if (v.hitShake && v.hitShake.time > 0) {
          const decay = v.hitShake.time / 0.24;
          const wave = Math.sin(v.hitShake.time * 58) * 3.8 * decay;
          sx += v.hitShake.dx * wave;
          sy += v.hitShake.dy * wave;
        } else if (v.shakeTime > 0) {
          const mag = Math.sin(v.shakeTime * 48) * 3.0 * (v.shakeTime / 0.24);
          sx += Math.cos(rad) * mag;
          sy += Math.sin(rad) * mag;
        }

        ctx.save();
        if (v.state === 'spawning' && v.spawnOpacity !== undefined) {
          ctx.globalAlpha = v.spawnOpacity;
        }
        this.drawVehicle25D(ctx, sx, sy, lenPx, widPx, extrudePx, rad, v, state);
        ctx.restore();
      }

      ctx.restore();
      ctx.restore();
    }

    drawGarageSpawnFloorMark(ctx, garage, t) {
      const pos = this.worldToScreen(garage.spawnX, garage.spawnY);
      const lenPx = garage.spawnLen * t.scale;
      const widPx = garage.spawnWid * t.scale;
      const rad = (garage.angle * Math.PI) / 180;
      const active = garage.hiddenVehicles.length > 0;

      ctx.save();
      ctx.translate(pos.x, pos.y);
      ctx.rotate(rad);
      roundRectPath(ctx, -lenPx * 0.46, -widPx * 0.46, lenPx * 0.92, widPx * 0.92, 5);
      ctx.fillStyle = active ? 'rgba(212, 175, 55, 0.05)' : 'rgba(255, 255, 255, 0.015)';
      ctx.fill();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = active ? 'rgba(212, 175, 55, 0.22)' : 'rgba(255, 255, 255, 0.05)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    /**
     * Desenha um bloco 2.5D de Túnel / Garagem Spawner com contador estampado e seta de saída
     */
    drawGarage25D(ctx, garage, t) {
      const pos = this.worldToScreen(garage.x, garage.y);
      const pulse = 1 + (garage.spawnPulse || 0) * 0.06;
      const sizePx = garage.size * t.scale * pulse;
      const extrudePx = Math.max(7, t.scale * 0.34);
      const rad = (garage.angle * Math.PI) / 180;
      const cornerR = Math.max(4, sizePx * 0.16);
      const remaining = garage.hiddenVehicles.length;
      const isFlash = garage.blockerFlash > 0;

      // 1. Sombra suave no chão
      ctx.save();
      ctx.translate(pos.x + extrudePx * 0.42, pos.y + extrudePx * 0.85);
      ctx.rotate(rad);
      roundRectPath(ctx, -sizePx * 0.5, -sizePx * 0.5, sizePx, sizePx, cornerR);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.44)';
      ctx.fill();
      ctx.restore();

      // 2. Paredes extrudadas 2.5D (aço fosco escuro)
      const layers = Math.max(4, Math.round(extrudePx / 1.7));
      for (let i = 0; i < layers; i++) {
        const dy = extrudePx * 0.45 - (i / layers) * extrudePx;
        ctx.save();
        ctx.translate(pos.x, pos.y + dy);
        ctx.rotate(rad);
        roundRectPath(ctx, -sizePx * 0.5, -sizePx * 0.5, sizePx, sizePx, cornerR);
        ctx.fillStyle = '#252B36';
        ctx.fill();
        ctx.restore();
      }

      // 3. Teto principal da garagem
      const roofY = pos.y - extrudePx * 0.55;
      ctx.save();
      ctx.translate(pos.x, roofY);
      ctx.rotate(rad);

      roundRectPath(ctx, -sizePx * 0.5, -sizePx * 0.5, sizePx, sizePx, cornerR);
      ctx.fillStyle = remaining > 0 ? '#343D4D' : '#262C37';
      ctx.fill();

      ctx.strokeStyle = isFlash
        ? '#FFFFFF'
        : remaining > 0
        ? 'rgba(212, 175, 55, 0.55)'
        : 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = isFlash ? 2 : 1.4;
      ctx.stroke();

      // Boca escura do túnel na face de saída (+X)
      const mouthW = Math.max(4, sizePx * 0.18);
      const mouthH = sizePx * 0.68;
      roundRectPath(ctx, sizePx * 0.5 - mouthW + 0.5, -mouthH * 0.5, mouthW, mouthH, 2.5);
      ctx.fillStyle = '#11141B';
      ctx.fill();

      // Seta branca nítida apontando para a boca de saída (+X)
      const arrowLen = Math.min(sizePx * 0.3, 14);
      const arrowHead = arrowLen * 0.52;
      const arrowShaft = Math.max(2, sizePx * 0.09);
      ctx.save();
      ctx.translate(sizePx * 0.22, 0);
      this.traceArrowPath(ctx, arrowLen, arrowHead, arrowShaft);
      ctx.fillStyle = remaining > 0 ? '#FFFFFF' : 'rgba(255, 255, 255, 0.28)';
      ctx.fill();
      ctx.restore();

      ctx.restore();

      // 4. Número estampado sempre na vertical legível (deslocado levemente para trás da seta)
      const numOffset = -sizePx * 0.14;
      const numX = pos.x + Math.cos(rad) * numOffset;
      const numY = roofY + Math.sin(rad) * numOffset;

      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 ${Math.max(12, Math.round(sizePx * 0.42))}px Inter, system-ui, sans-serif`;
      ctx.fillStyle = remaining > 0 ? '#F4DF9A' : 'rgba(152, 162, 179, 0.42)';
      ctx.fillText(String(remaining), numX, numY + 0.5);
      ctx.restore();
    }

    drawVehicle25D(ctx, cx, cy, lenPx, widPx, extrudePx, rad, vehicle, state) {
      const pal = COLORS[vehicle.color] || COLORS.azul;
      const cornerR = Math.max(3.5, Math.min(8, widPx * 0.24));
      const isBlockerFlash = vehicle.blockerFlash > 0;
      const isVipHover = state.vipMode && vehicle.state === 'parked';

      // Sombra mais rente e limpa para não invadir corredores livres adjacentes
      ctx.save();
      ctx.translate(cx + extrudePx * 0.24, cy + extrudePx * 0.52);
      ctx.rotate(rad);
      roundRectPath(ctx, -lenPx * 0.5, -widPx * 0.5, lenPx, widPx, cornerR);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
      ctx.fill();
      ctx.restore();

      const layers = Math.max(3, Math.round(extrudePx / 1.8));
      for (let i = 0; i < layers; i++) {
        const dy = extrudePx * 0.45 - (i / layers) * extrudePx;
        ctx.save();
        ctx.translate(cx, cy + dy);
        ctx.rotate(rad);
        roundRectPath(ctx, -lenPx * 0.5, -widPx * 0.5, lenPx, widPx, cornerR);
        ctx.fillStyle = pal.side;
        ctx.fill();
        ctx.restore();
      }

      ctx.save();
      ctx.translate(cx, cy - extrudePx * 0.55);
      ctx.rotate(rad);

      roundRectPath(ctx, -lenPx * 0.5, -widPx * 0.5, lenPx, widPx, cornerR);
      ctx.fillStyle = pal.top;
      ctx.fill();

      ctx.strokeStyle = isBlockerFlash
        ? '#FFFFFF'
        : isVipHover
        ? 'rgba(243, 210, 102, 0.85)'
        : 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = isBlockerFlash ? 2 : 1;
      ctx.stroke();

      const wsW = Math.max(4, lenPx * (vehicle.type === 'bus' ? 0.11 : 0.17));
      const wsH = widPx * 0.72;
      const wsX = lenPx * 0.5 - wsW - lenPx * 0.08;
      roundRectPath(ctx, wsX, -wsH * 0.5, wsW, wsH, 2.2);
      ctx.fillStyle = pal.dark;
      ctx.fill();

      const rwW = Math.max(2.5, lenPx * 0.065);
      const rwH = widPx * 0.64;
      const rwX = -lenPx * 0.5 + lenPx * 0.07;
      roundRectPath(ctx, rwX, -rwH * 0.5, rwW, rwH, 1.8);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
      ctx.fill();

      const hlR = Math.max(1.3, widPx * 0.07);
      ctx.fillStyle = 'rgba(255, 248, 220, 0.82)';
      ctx.beginPath();
      ctx.arc(lenPx * 0.5 - hlR * 1.4, -widPx * 0.28, hlR, 0, Math.PI * 2);
      ctx.arc(lenPx * 0.5 - hlR * 1.4, widPx * 0.28, hlR, 0, Math.PI * 2);
      ctx.fill();

      const roofMarginX = lenPx * 0.24;
      const roofW = Math.max(6, lenPx - roofMarginX * 1.75);
      const roofH = widPx * 0.68;
      roundRectPath(ctx, -roofW * 0.5 - lenPx * 0.04, -roofH * 0.5, roofW, roofH, cornerR * 0.55);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fill();

      const arrowLen = Math.min(lenPx * 0.34, widPx * 0.68, 22);
      const arrowHead = arrowLen * 0.48;
      const arrowShaft = Math.max(2.2, widPx * 0.13);
      const axOffset = -lenPx * 0.03;

      ctx.save();
      ctx.translate(axOffset, 1.1);
      this.traceArrowPath(ctx, arrowLen, arrowHead, arrowShaft);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.translate(axOffset, 0);
      this.traceArrowPath(ctx, arrowLen, arrowHead, arrowShaft);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.restore();

      ctx.restore();

      // Ícone minimalista de Chave dourada em Veículos-Chave (sempre na vertical legível)
      if (vehicle.hasKey && vehicle.state === 'parked') {
        const keyOffset = -lenPx * 0.28;
        const kx = cx + Math.cos(rad) * keyOffset;
        const ky = cy - extrudePx * 0.55 + Math.sin(rad) * keyOffset;
        const badgeR = Math.max(6.5, Math.min(9, widPx * 0.3));

        ctx.save();
        ctx.fillStyle = 'rgba(20, 22, 28, 0.88)';
        ctx.beginPath();
        ctx.arc(kx, ky, badgeR, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#F3D266';
        ctx.lineWidth = 1.3;
        ctx.stroke();
        this.drawMinimalKey(ctx, kx, ky, badgeR * 0.52, '#F3D266');
        ctx.restore();
      }
    }

    traceArrowPath(ctx, len, head, shaft) {
      const halfL = len * 0.5;
      const halfS = shaft * 0.5;
      const tipX = halfL;
      const baseHeadX = halfL - head;
      const headHalfW = head * 0.72;

      ctx.beginPath();
      ctx.moveTo(-halfL, -halfS);
      ctx.lineTo(baseHeadX, -halfS);
      ctx.lineTo(baseHeadX, -headHalfW);
      ctx.lineTo(tipX, 0);
      ctx.lineTo(baseHeadX, headHalfW);
      ctx.lineTo(baseHeadX, halfS);
      ctx.lineTo(-halfL, halfS);
      ctx.closePath();
    }

    drawMovingVehicles(ctx, state) {
      const t = this.lotTransform;
      if (!t) return;

      for (const v of state.vehicles) {
        if (v.state !== 'exiting' && v.state !== 'departing') continue;
        const lenPx = v.length * t.scale * 0.92 * (v.animScale || 1);
        const widPx = v.width * t.scale * 0.88 * (v.animScale || 1);
        const extrudePx = Math.max(4, v.height * t.scale * 0.4);
        ctx.save();
        if (v.opacity !== undefined) ctx.globalAlpha = v.opacity;
        this.drawVehicle25D(ctx, v.animX, v.animY, lenPx, widPx, extrudePx, v.animRad, v, state);
        ctx.restore();
      }
    }

    /**
     * Renderiza o Drone / Helicóptero 2.5D minimalista do Power-up VIP
     */
    drawVipDrone(ctx, state) {
      const drone = state.drone;
      if (!drone) return;

      const { x, y, rotorAngle, carrying, lift } = drone;
      const bodyR = 14;

      ctx.save();
      // Sombra projetada distante no chão (sensação de altitude 2.5D)
      ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
      ctx.beginPath();
      ctx.ellipse(x + 14, y + 28 + lift * 16, bodyR * 1.15, bodyR * 0.62, 0, 0, Math.PI * 2);
      ctx.fill();

      // Braços do quadricóptero/drone
      ctx.save();
      ctx.translate(x, y - 16 - lift * 10);
      ctx.strokeStyle = '#3B4252';
      ctx.lineWidth = 3;
      for (let i = 0; i < 4; i++) {
        const a = (Math.PI / 4) + (i * Math.PI) / 2;
        const rx = Math.cos(a) * 18;
        const ry = Math.sin(a) * 18;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(rx, ry);
        ctx.stroke();

        // Disco de hélice girando (translúcido minimalista)
        ctx.save();
        ctx.translate(rx, ry);
        ctx.fillStyle = 'rgba(243, 210, 102, 0.14)';
        ctx.beginPath();
        ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.rotate(rotorAngle + i * 1.1);
        ctx.strokeStyle = 'rgba(243, 210, 102, 0.78)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-8.5, 0);
        ctx.lineTo(8.5, 0);
        ctx.stroke();
        ctx.restore();
      }

      // Chassi central dourado fosco
      ctx.fillStyle = '#252A34';
      ctx.beginPath();
      ctx.arc(0, 0, 9.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#E6C252';
      ctx.lineWidth = 2;
      ctx.stroke();

      // LED indicador de trava VIP
      ctx.fillStyle = carrying ? '#F3D266' : '#7CCBA2';
      ctx.beginPath();
      ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.restore();
    }

    drawBoardingPassengers(ctx, state) {
      const r = Math.max(5.5, this.width * 0.016);
      for (const anim of state.boardingAnims) {
        if (anim.delay && anim.delay > 0) continue;
        const p = anim.progress;
        const inv = 1 - p;
        const x = inv * inv * anim.sx + 2 * inv * p * anim.cx + p * p * anim.ex;
        const y = inv * inv * anim.sy + 2 * inv * p * anim.cy + p * p * anim.ey;
        this.drawPassenger25D(ctx, x, y, r * (1 - p * 0.22), anim.color, false);
      }
    }

    drawFlyingKeys(ctx, state) {
      if (!state.keyAnims || state.keyAnims.length === 0) return;
      for (const anim of state.keyAnims) {
        const p = anim.progress;
        const inv = 1 - p;
        const x = inv * inv * anim.sx + 2 * inv * p * anim.cx + p * p * anim.ex;
        const y = inv * inv * anim.sy + 2 * inv * p * anim.cy + p * p * anim.ey;
        const scale = 7.5 + Math.sin(p * Math.PI) * 4.5;

        ctx.save();
        // Halo dourado suave
        ctx.fillStyle = 'rgba(243, 210, 102, 0.22)';
        ctx.beginPath();
        ctx.arc(x, y, scale * 1.9, 0, Math.PI * 2);
        ctx.fill();

        // Medalhão da chave voadora
        ctx.fillStyle = '#1B1F28';
        ctx.beginPath();
        ctx.arc(x, y, scale * 1.35, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#F3D266';
        ctx.lineWidth = 1.8;
        ctx.stroke();

        this.drawMinimalKey(ctx, x, y, scale * 0.72, '#FFE07A');
        ctx.restore();
      }
    }

    drawImpactRings(ctx, state) {
      if (!state.impactRings) return;
      for (const ring of state.impactRings) {
        const p = 1 - ring.life / ring.maxLife;
        ctx.save();
        ctx.globalAlpha = Math.max(0, (1 - p) * 0.7);
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2 * (1 - p) + 0.5;
        ctx.beginPath();
        ctx.arc(ring.x, ring.y, 4 + p * 18, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }

    drawParticles(ctx, state) {
      for (const pt of state.particles) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  LC.Renderer = Renderer;
})(window.LastCall = window.LastCall || {});
