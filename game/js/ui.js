/**
 * ui.js
 * 喵斯快跑风格舞台与 HUD 渲染：
 * - 双轨霓虹跑道（AIR 青蓝 / GROUND 洋红）与随【全息判定圈】动态缩放的发光判定环
 * - 触控/按键反馈光带、护盾容量显示（🛡️ 1/2）、精灵守护徽章、已拥有 Buff 图标栏、FEVER 能量槽与斜切连击数字
 */

const UI = (() => {
  const _popTexts = [];
  let _ringAngle = 0;

  function spawnComboAnim(x, y, text, color = '#00f0ff', scale = 1.0) {
    _popTexts.push({
      x,
      y,
      text,
      color,
      baseScale: scale,
      vy: -1.35,
      life: 1.0,
      age: 0,
    });
    if (_popTexts.length > 26) _popTexts.shift();
  }

  function update(dt) {
    const step = dt / 16.667;
    _ringAngle += 0.028 * step;

    for (let i = _popTexts.length - 1; i >= 0; i--) {
      const a = _popTexts[i];
      a.age += dt;
      a.y += a.vy * step;
      a.vy *= Math.pow(0.97, step);
      a.life -= 0.022 * step;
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

    ctx.save();

    if (feverActive) {
      ctx.save();
      const borderGrad = ctx.createLinearGradient(0, 0, cw, ch);
      borderGrad.addColorStop(0, 'rgba(0, 240, 255, 0.55)');
      borderGrad.addColorStop(0.5, 'rgba(255, 42, 133, 0.55)');
      borderGrad.addColorStop(1, 'rgba(255, 215, 0, 0.55)');
      ctx.strokeStyle = borderGrad;
      ctx.lineWidth = 6;
      ctx.strokeRect(3, 3, cw - 6, ch - 6);
      ctx.restore();
    }

    if (tapFlashes) {
      if (tapFlashes.top > 0) {
        const alpha = (tapFlashes.top / 180) * 0.16;
        const g = ctx.createLinearGradient(0, airY - 60, 0, airY + 60);
        g.addColorStop(0, 'rgba(0, 240, 255, 0)');
        g.addColorStop(0.5, `rgba(0, 240, 255, ${alpha})`);
        g.addColorStop(1, 'rgba(0, 240, 255, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, cw, splitY);
      }
      if (tapFlashes.bottom > 0) {
        const alpha = (tapFlashes.bottom / 180) * 0.16;
        const g = ctx.createLinearGradient(0, groundY - 60, 0, groundY + 60);
        g.addColorStop(0, 'rgba(255, 42, 133, 0)');
        g.addColorStop(0.5, `rgba(255, 42, 133, ${alpha})`);
        g.addColorStop(1, 'rgba(255, 42, 133, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, splitY, cw, ch - splitY);
      }
    }

    const drawRail = (y, color, label) => {
      ctx.save();
      const railGrad = ctx.createLinearGradient(judgeX - 40, y, cw, y);
      railGrad.addColorStop(0, color);
      railGrad.addColorStop(0.35, color);
      railGrad.addColorStop(1, 'rgba(255,255,255,0.05)');
      ctx.strokeStyle = railGrad;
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
      for (let x = judgeX + spacing - offset; x < cw; x += spacing) {
        ctx.beginPath();
        ctx.arc(x, y, 2.5, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.globalAlpha = 0.20;
      ctx.font = '900 12px Orbitron, "Noto Sans SC", sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(label, cw - 20, y - 10);
      ctx.restore();
    };

    drawRail(airY, '#00f0ff', 'AIR ▲  [上区 / D·F·↑]');
    drawRail(groundY, '#ff2a85', 'GROUND ▼  [下区 / J·K·↓]');

    ctx.save();
    ctx.setLineDash([10, 10]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, splitY);
    ctx.lineTo(cw, splitY);
    ctx.stroke();
    ctx.restore();

    // 判定圈半径随【全息判定圈】Buff 视觉同步微扩
    const rangeScale = 1 + Math.min(0.32, (hitRangeBonus || 0) * 0.0024);
    const ringBaseR = Math.max(24, Math.min(36, ch * 0.062)) * rangeScale;

    const drawJudgeRing = (y, color, flashTimer, rotDir) => {
      const burst = flashTimer > 0 ? (flashTimer / 180) : 0;
      const r = ringBaseR * (1 + burst * 0.26);

      ctx.save();
      ctx.translate(judgeX, y);

      const glow = ctx.createRadialGradient(0, 0, r * 0.1, 0, 0, r * 1.45);
      glow.addColorStop(0, burst > 0 ? color : 'rgba(255,255,255,0.08)');
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = burst > 0 ? 0.36 : 0.22;
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.45, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.rotate(_ringAngle * rotDir);
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 12;
      ctx.lineWidth = 2.5 + burst * 2;
      ctx.setLineDash([10, 7]);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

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

    /* ── 1. 左上角：生命值 & 护盾胶囊背板 ── */
    ctx.save();
    const showCompactHp = maxHp > 5;
    const hpPillW = showCompactHp ? 132 : Math.max(122, 28 + maxHp * 26);
    ctx.fillStyle = 'rgba(14, 8, 30, 0.76)';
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
      ctx.shadowColor = '#ff2a85';
      ctx.shadowBlur = 10;
      ctx.fillText('❤', 28, 33);
      ctx.shadowBlur = 0;
      ctx.font = '900 17px Orbitron, sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`${hp} / ${maxHp}`, 56, 34);
    } else {
      for (let i = 0; i < maxHp; i++) {
        const alive = i < hp;
        ctx.globalAlpha = alive ? 1 : 0.22;
        ctx.fillStyle = alive ? '#ff2a85' : '#887799';
        ctx.shadowColor = alive ? '#ff2a85' : 'transparent';
        ctx.shadowBlur = alive ? 10 : 0;
        ctx.fillText('❤', 27 + i * 25, 33);
      }
    }
    ctx.restore();

    // 护盾胶囊（显示当前层数 / 容量上限）
    if ((maxShield && maxShield > 0) || shield > 0) {
      ctx.save();
      const sx = 16 + hpPillW + 10;
      const hasLayer = shield > 0;
      ctx.fillStyle = 'rgba(8, 26, 44, 0.82)';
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
      for (let i = 0; i < Math.min(activeBuffs.length, 9); i++) {
        const b = activeBuffs[i];
        const bw = b.count > 1 ? 44 : 30;
        ctx.fillStyle = 'rgba(14, 8, 30, 0.72)';
        ctx.strokeStyle = b.color || '#00f0ff';
        ctx.lineWidth = 1.2;
        _roundRect(ctx, bx, by, bw, 24, 12);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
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
      ctx.fillStyle = 'rgba(14, 8, 30, 0.75)';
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
        const fg = ctx.createLinearGradient(fx, 0, fx + fw, 0);
        fg.addColorStop(0, '#00f0ff');
        fg.addColorStop(0.5, '#ff2a85');
        fg.addColorStop(1, '#ffd700');
        ctx.fillStyle = fg;
        if (feverActive) {
          ctx.shadowColor = '#ffd700';
          ctx.shadowBlur = 12;
        }
        _roundRect(ctx, fx, fy + 4, Math.max(8, fw * ratio), fh, 6);
        ctx.fill();
      }
      ctx.restore();
    }

    /* ── 3. 右上角：分数面板 ── */
    const rightMargin = 66;
    ctx.save();
    ctx.fillStyle = 'rgba(14, 8, 30, 0.76)';
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.50)';
    ctx.lineWidth = 1.5;
    _roundRect(ctx, cw - rightMargin - 172, 14, 172, 38, 19);
    ctx.fill();
    ctx.stroke();

    ctx.font = '900 20px Orbitron, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = '#00f0ff';
    ctx.shadowBlur = 10;
    ctx.fillText(Math.floor(score).toString().padStart(7, '0'), cw - rightMargin - 14, 33);

    if (speedMult && speedMult > 1.02) {
      ctx.shadowBlur = 0;
      ctx.font = 'bold 11px Orbitron, sans-serif';
      ctx.fillStyle = '#ffd700';
      ctx.fillText(`SPD ×${speedMult.toFixed(2)}`, cw - rightMargin - 8, 64);
    }
    ctx.restore();

    /* ── 4. 喵斯波普斜切 COMBO 连击徽章 ── */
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
      ctx.strokeStyle = 'rgba(10, 5, 24, 0.92)';
      ctx.lineWidth = 6;
      ctx.strokeText(`${combo} COMBO!`, 0, 0);

      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = color;
      ctx.shadowBlur = 16;
      ctx.fillText(`${combo} COMBO!`, 0, 0);
      ctx.restore();
    }

    /* ── 5. 弹跳飘字 ── */
    for (const a of _popTexts) {
      ctx.save();
      const popScale = a.age < 90 ? (1.35 - (a.age / 90) * 0.35) : 1.0;
      ctx.globalAlpha = Math.max(0, Math.min(1, a.life * 1.2));
      ctx.translate(a.x, a.y);
      ctx.scale(popScale * a.baseScale, popScale * a.baseScale);
      ctx.rotate(-0.05);

      ctx.font = '900 20px Orbitron, "Noto Sans SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeStyle = 'rgba(10, 5, 24, 0.92)';
      ctx.lineWidth = 5;
      ctx.strokeText(a.text, 0, 0);

      ctx.fillStyle = a.color;
      ctx.shadowColor = a.color;
      ctx.shadowBlur = 12;
      ctx.fillText(a.text, 0, 0);
      ctx.restore();
    }
  }

  function clear() {
    _popTexts.length = 0;
  }

  return { spawnComboAnim, update, drawStageTracks, draw, clear };
})();
