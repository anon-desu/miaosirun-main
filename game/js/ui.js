/**
 * ui.js
 * 高性能喵斯快跑风格舞台与 HUD 渲染：
 * - 移除逐帧全部文字/心形/判定圈的 ctx.shadowBlur 高斯模糊开销
 * - 缓存轨道渐变、FEVER 渐变与判定圈离屏光环，飘字上限收敛并使用高反差描边保障清晰锐利与稳锁高帧率
 */

const UI = (() => {
  const MAX_POP_TEXTS = 11;
  const _popTexts = [];
  let _ringAngle = 0;

  // 渐变与离屏缓存（仅在屏幕尺寸变化时重建一次）
  let _cacheKey = '';
  let _airRailGrad = null;
  let _groundRailGrad = null;
  let _feverBorderGrad = null;
  let _feverFillGrad = null;
  const _ringGlowCache = {};

  function _getRingGlowStamp(color) {
    if (_ringGlowCache[color]) return _ringGlowCache[color];
    const size = 96;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const gctx = c.getContext('2d');
    const r = size / 2;
    const grad = gctx.createRadialGradient(r, r, r * 0.1, r, r, r);
    grad.addColorStop(0, color);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    gctx.fillStyle = grad;
    gctx.beginPath();
    gctx.arc(r, r, r, 0, Math.PI * 2);
    gctx.fill();
    _ringGlowCache[color] = c;
    return c;
  }

  function _ensureGradients(ctx, cw, ch, judgeX) {
    const key = `${cw}_${ch}_${Math.round(judgeX)}`;
    if (_cacheKey === key) return;
    _cacheKey = key;

    _airRailGrad = ctx.createLinearGradient(judgeX - 40, 0, cw, 0);
    _airRailGrad.addColorStop(0, '#00f0ff');
    _airRailGrad.addColorStop(0.35, '#00f0ff');
    _airRailGrad.addColorStop(1, 'rgba(255,255,255,0.05)');

    _groundRailGrad = ctx.createLinearGradient(judgeX - 40, 0, cw, 0);
    _groundRailGrad.addColorStop(0, '#ff2a85');
    _groundRailGrad.addColorStop(0.35, '#ff2a85');
    _groundRailGrad.addColorStop(1, 'rgba(255,255,255,0.05)');

    _feverBorderGrad = ctx.createLinearGradient(0, 0, cw, ch);
    _feverBorderGrad.addColorStop(0, 'rgba(0, 240, 255, 0.55)');
    _feverBorderGrad.addColorStop(0.5, 'rgba(255, 42, 133, 0.55)');
    _feverBorderGrad.addColorStop(1, 'rgba(255, 215, 0, 0.55)');

    const fw = Math.min(cw * 0.28, 260);
    const fx = (cw - fw) / 2;
    _feverFillGrad = ctx.createLinearGradient(fx, 0, fx + fw, 0);
    _feverFillGrad.addColorStop(0, '#00f0ff');
    _feverFillGrad.addColorStop(0.5, '#ff2a85');
    _feverFillGrad.addColorStop(1, '#ffd700');
  }

  function spawnComboAnim(x, y, text, color = '#00f0ff', scale = 1.0) {
    if (_popTexts.length >= MAX_POP_TEXTS) {
      _popTexts.shift();
    }
    _popTexts.push({
      x,
      y,
      text,
      color,
      baseScale: scale,
      vy: -1.4,
      life: 1.0,
      age: 0,
    });
  }

  function update(dt) {
    const step = dt / 16.667;
    _ringAngle += 0.028 * step;
    const drag = Math.pow(0.97, step);

    for (let i = _popTexts.length - 1; i >= 0; i--) {
      const a = _popTexts[i];
      a.age += dt;
      a.y += a.vy * step;
      a.vy *= drag;
      a.life -= 0.025 * step;
      if (a.life <= 0) _popTexts.splice(i, 1);
    }
  }

  function _roundRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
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

  function drawStageTracks(ctx, state) {
    const { cw, ch, airY, groundY, judgeX, tapFlashes, feverActive, scrollOffset, hitRangeBonus } = state;
    const splitY = (airY + groundY) / 2;
    _ensureGradients(ctx, cw, ch, judgeX);

    ctx.save();

    if (feverActive) {
      ctx.strokeStyle = _feverBorderGrad;
      ctx.lineWidth = 6;
      ctx.strokeRect(3, 3, cw - 6, ch - 6);
    }

    if (tapFlashes) {
      if (tapFlashes.top > 0) {
        ctx.fillStyle = `rgba(0, 240, 255, ${(tapFlashes.top / 180) * 0.09})`;
        ctx.fillRect(0, 0, cw, splitY);
      }
      if (tapFlashes.bottom > 0) {
        ctx.fillStyle = `rgba(255, 42, 133, ${(tapFlashes.bottom / 180) * 0.09})`;
        ctx.fillRect(0, splitY, cw, ch - splitY);
      }
    }

    const drawRail = (y, grad, color, label) => {
      ctx.strokeStyle = grad;
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(judgeX, y);
      ctx.lineTo(cw, y);
      ctx.stroke();

      const spacing = 140;
      const offset = (scrollOffset || 0) % spacing;
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.22;
      ctx.beginPath();
      for (let x = judgeX + spacing - offset; x < cw; x += spacing) {
        ctx.moveTo(x + 2.5, y);
        ctx.arc(x, y, 2.5, 0, Math.PI * 2);
      }
      ctx.fill();

      ctx.globalAlpha = 0.20;
      ctx.font = '900 12px Orbitron, "Noto Sans SC", sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(label, cw - 20, y - 10);
    };

    drawRail(airY, _airRailGrad, '#00f0ff', 'AIR ▲  [上区 / D·F·↑]');
    drawRail(groundY, _groundRailGrad, '#ff2a85', 'GROUND ▼  [下区 / J·K·↓]');
    ctx.globalAlpha = 1;

    // 中央分界线
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, splitY);
    ctx.lineTo(cw, splitY);
    ctx.stroke();

    // 零 shadowBlur 高性能判定圈（使用离屏光晕图章 + 双层霓虹环）
    const rangeScale = 1 + Math.min(0.32, (hitRangeBonus || 0) * 0.0024);
    const ringBaseR = Math.max(24, Math.min(36, ch * 0.062)) * rangeScale;

    const drawJudgeRing = (y, color, flashTimer, rotDir) => {
      const burst = flashTimer > 0 ? (flashTimer / 180) : 0;
      const r = ringBaseR * (1 + burst * 0.25);
      const glowStamp = _getRingGlowStamp(color);
      const gd = r * 2.9;

      ctx.save();
      ctx.translate(judgeX, y);

      ctx.globalAlpha = burst > 0 ? 0.34 : 0.14;
      ctx.drawImage(glowStamp, -gd / 2, -gd / 2, gd, gd);

      // 旋转虚线外环（双层描边模拟发光，零高斯模糊）
      ctx.save();
      ctx.rotate(_ringAngle * rotDir);
      ctx.strokeStyle = color;
      ctx.setLineDash([10, 7]);
      ctx.globalAlpha = 0.28;
      ctx.lineWidth = 6.5 + burst * 3;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.globalAlpha = 0.9;
      ctx.lineWidth = 2.5 + burst * 1.8;
      ctx.stroke();
      ctx.restore();

      // 内层白环 + 中心准星
      ctx.globalAlpha = 0.92;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.56, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(0, 0, 3.5 + burst * 2, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    };

    drawJudgeRing(airY, '#00f0ff', tapFlashes ? tapFlashes.top : 0, 1);
    drawJudgeRing(groundY, '#ff2a85', tapFlashes ? tapFlashes.bottom : 0, -1);

    ctx.restore();
  }

  function draw(ctx, state) {
    const {
      cw,
      ch,
      score,
      combo,
      hp,
      maxHp,
      shield,
      maxShield,
      feverRatio,
      feverActive,
      feverMult,
      speedMult,
      boss,
      activeBuffs,
    } = state;

    _ensureGradients(ctx, cw, ch || 540, 160);

    /* ── 1. 左上角：生命值 & 护盾胶囊背板 ── */
    ctx.save();
    const showCompactHp = maxHp > 5;
    const hpPillW = showCompactHp ? 132 : Math.max(122, 28 + maxHp * 26);
    ctx.fillStyle = 'rgba(14, 8, 30, 0.78)';
    ctx.strokeStyle = 'rgba(255, 42, 133, 0.55)';
    ctx.lineWidth = 1.5;
    _roundRect(ctx, 16, 14, hpPillW, 38, 19);
    ctx.fill();
    ctx.stroke();

    ctx.font = '20px sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    if (showCompactHp) {
      ctx.fillStyle = '#ff2a85';
      ctx.fillText('❤', 28, 33);
      ctx.font = '900 17px Orbitron, sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`${hp} / ${maxHp}`, 56, 34);
    } else {
      for (let i = 0; i < maxHp; i++) {
        const alive = i < hp;
        ctx.globalAlpha = alive ? 1 : 0.22;
        ctx.fillStyle = alive ? '#ff2a85' : '#887799';
        ctx.fillText('❤', 27 + i * 25, 33);
      }
    }
    ctx.restore();

    // 护盾胶囊
    if ((maxShield && maxShield > 0) || shield > 0) {
      ctx.save();
      const sx = 16 + hpPillW + 10;
      const hasLayer = shield > 0;
      ctx.fillStyle = 'rgba(8, 26, 44, 0.84)';
      ctx.strokeStyle = hasLayer ? '#00f0ff' : 'rgba(0, 240, 255, 0.35)';
      ctx.lineWidth = 1.5;
      _roundRect(ctx, sx, 14, 86, 38, 19);
      ctx.fill();
      ctx.stroke();

      ctx.font = '900 13px Orbitron, "Noto Sans SC", sans-serif';
      ctx.fillStyle = hasLayer ? '#00f0ff' : '#7aa2b8';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const capText = maxShield > 0 ? `${shield}/${maxShield}` : `×${shield}`;
      ctx.fillText(`🛡️ ${capText}`, sx + 43, 33);
      ctx.restore();
    }

    // 左上角下方：已激活 Buff 迷你徽章栏
    if (activeBuffs && activeBuffs.length > 0) {
      ctx.save();
      let bx = 18;
      const by = 58;
      ctx.font = 'bold 12px "Noto Sans SC", sans-serif';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      const count = Math.min(activeBuffs.length, 9);
      for (let i = 0; i < count; i++) {
        const b = activeBuffs[i];
        const bw = b.count > 1 ? 44 : 30;
        ctx.fillStyle = 'rgba(14, 8, 30, 0.74)';
        ctx.strokeStyle = b.color || '#00f0ff';
        ctx.lineWidth = 1.2;
        _roundRect(ctx, bx, by, bw, 24, 12);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.fillText(b.count > 1 ? `${b.icon}${b.count}` : b.icon, bx + bw / 2, by + 12.5);
        bx += bw + 6;
      }
      ctx.restore();
    }

    /* ── 2. 顶部居中：Boss 血条 或 FEVER 能量槽 ── */
    if (boss && !boss.dead && !boss._entering) {
      boss.drawHpBar(ctx, cw);
    } else {
      const fw = Math.min(cw * 0.28, 260);
      const fh = 12;
      const fx = (cw - fw) / 2;
      const fy = 24;
      const ratio = Math.max(0, Math.min(1, feverRatio || 0));
      const fMultDisp = (feverMult || 1.5).toFixed(1);

      ctx.save();
      ctx.fillStyle = 'rgba(14, 8, 30, 0.78)';
      ctx.strokeStyle = feverActive ? '#ffd700' : 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 1.5;
      _roundRect(ctx, fx - 12, fy - 10, fw + 24, fh + 24, 14);
      ctx.fill();
      ctx.stroke();

      ctx.font = '900 10px Orbitron, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = feverActive ? '#ffd700' : '#d8b4fe';
      ctx.fillText(feverActive ? `★ FEVER TIME! SCORE ×${fMultDisp} ★` : 'FEVER GAUGE', cw / 2, fy - 1);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
      _roundRect(ctx, fx, fy + 4, fw, fh, 6);
      ctx.fill();

      if (ratio > 0) {
        ctx.fillStyle = _feverFillGrad;
        _roundRect(ctx, fx, fy + 4, Math.max(8, fw * ratio), fh, 6);
        ctx.fill();
      }
      ctx.restore();
    }

    /* ── 3. 右上角：分数面板 ── */
    const rightMargin = 66;
    ctx.save();
    ctx.fillStyle = 'rgba(14, 8, 30, 0.78)';
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.50)';
    ctx.lineWidth = 1.5;
    _roundRect(ctx, cw - rightMargin - 172, 14, 172, 38, 19);
    ctx.fill();
    ctx.stroke();

    ctx.font = '900 20px Orbitron, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(Math.floor(score).toString().padStart(7, '0'), cw - rightMargin - 14, 33);

    if (speedMult && speedMult > 1.02) {
      ctx.font = 'bold 11px Orbitron, sans-serif';
      ctx.fillStyle = '#ffd700';
      ctx.fillText(`SPD ×${speedMult.toFixed(2)}`, cw - rightMargin - 8, 64);
    }
    ctx.restore();

    /* ── 4. 喵斯波普斜切 COMBO 连击徽章（双层描边模拟霓虹辉光，零高斯模糊） ── */
    if (combo >= 2) {
      ctx.save();
      const comboY = (boss && !boss.dead && !boss._entering) ? 94 : 84;
      const scale = 1 + Math.min(combo / 45, 0.42);
      ctx.translate(cw / 2, comboY);
      ctx.rotate(-0.045);

      const fontSize = Math.floor(24 * scale);
      ctx.font = `900 ${fontSize}px Orbitron, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const color = feverActive ? '#ffd700' : (combo >= 20 ? '#ff2a85' : '#00f0ff');
      const label = `${combo} COMBO!`;

      ctx.strokeStyle = 'rgba(10, 5, 24, 0.92)';
      ctx.lineWidth = 7;
      ctx.strokeText(label, 0, 0);

      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.strokeText(label, 0, 0);

      ctx.fillStyle = '#ffffff';
      ctx.fillText(label, 0, 0);
      ctx.restore();
    }

    /* ── 5. 弹跳飘字（零 shadowBlur，深底描边 + 亮彩字芯） ── */
    if (_popTexts.length > 0) {
      ctx.save();
      ctx.font = '900 20px Orbitron, "Noto Sans SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = 'rgba(10, 5, 24, 0.92)';
      ctx.lineWidth = 4.5;

      for (let i = 0; i < _popTexts.length; i++) {
        const a = _popTexts[i];
        const popScale = a.age < 90 ? (1.32 - (a.age / 90) * 0.32) : 1.0;
        const s = popScale * a.baseScale;

        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, a.life * 1.2));
        ctx.translate(a.x, a.y);
        if (s !== 1) ctx.scale(s, s);
        ctx.strokeText(a.text, 0, 0);
        ctx.fillStyle = a.color;
        ctx.fillText(a.text, 0, 0);
        ctx.restore();
      }
      ctx.restore();
    }
  }

  function clear() {
    _popTexts.length = 0;
  }

  return { spawnComboAnim, update, drawStageTracks, draw, clear };
})();
