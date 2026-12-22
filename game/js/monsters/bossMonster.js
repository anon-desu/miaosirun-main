/**
 * monsters/bossMonster.js
 * 喵斯快跑连打 Boss 怪：
 * - 修复高伤害/斩杀时跳过死亡爆炸特效与负血量的 Bug（统一收口至 takeDamage）
 * - 支持窗口/方向变化时动态同步坐标与尺寸
 * - 带有喵斯快跑风格「MASH!! 狂点连打」视觉引导与动感血条
 */

class BossMonster {
  constructor({ lane, canvasW, canvasH, airY, groundY, maxHp = 30, timeLimit = 11000 }) {
    this.type = 'boss';
    this.lane = lane;
    this.maxHp = maxHp;
    this.hp = maxHp;
    this.timeLimit = timeLimit;
    this.timer = 0;

    this.dead = false;
    this.killed = false;
    this.failed = false;

    this._entering = true;
    this._hitFlash = 0;
    this._shakeX = 0;
    this._pulseTimer = 0;

    this.syncLayout({ canvasW, canvasH, airY, groundY }, true);
  }

  syncLayout({ canvasW, canvasH, airY, groundY }, isInit = false) {
    this.canvasW = canvasW;
    this.canvasH = canvasH;
    const size = Math.max(108, Math.min(168, canvasH * 0.28));
    this.w = size;
    this.h = size;

    this.targetX = canvasW * 0.68;
    this.y = this.lane === 'top' ? (airY || canvasH * 0.36) : (groundY || canvasH * 0.72);
    this._enterSpeed = Math.max(0.55, canvasW / 1100);

    if (isInit) {
      this.x = canvasW + this.w;
    } else if (!this._entering) {
      this.x = this.targetX;
    }
  }

  /**
   * 统一伤害与斩杀结算，彻底修复原本 click() 与额外伤害拆分导致无死亡爆炸特效的 Bug
   */
  takeDamage(amount = 1, executeThreshold = 0) {
    if (this.dead || this._entering) return false;

    this.hp = Math.max(0, this.hp - Math.max(1, amount));
    this._hitFlash = 90;
    Effects.shake(3.5, 90);

    // 弱点击破（斩杀线判定）
    if (this.hp > 0 && executeThreshold > 0 && (this.hp / this.maxHp) <= executeThreshold) {
      this.hp = 0;
      this.executed = true;
    }

    if (this.hp <= 0) {
      this.hp = 0;
      this.dead = true;
      this.killed = true;
      Effects.spawnHit(this.x, this.y, '#ffd700', 26);
      Effects.spawnHit(this.x, this.y, '#ff2a85', 20);
      Effects.shake(14, 480);
    }
    return true;
  }

  click() {
    return this.takeDamage(1, 0);
  }

  update(dt) {
    if (this.dead) return;
    this._pulseTimer += dt;

    if (this._entering) {
      this.x -= this._enterSpeed * dt;
      if (this.x <= this.targetX) {
        this.x = this.targetX;
        this._entering = false;
        Effects.spawnBossWarning(this.x, this.y);
      }
      return;
    }

    this.timer += dt;
    if (this.timer >= this.timeLimit && !this.dead) {
      this.dead = true;
      this.failed = true;
    }

    if (this._hitFlash > 0) this._hitFlash = Math.max(0, this._hitFlash - dt);
    this._shakeX = Math.sin(this._pulseTimer * 0.025) * (this._hitFlash > 0 ? 7 : 2.5);
  }

  draw(ctx) {
    if (this.dead) return;

    ctx.save();
    const drawX = this.x + this._shakeX;
    const laneColor = this.lane === 'top' ? '#00f0ff' : '#ff2a85';

    // 紧迫感脉冲光晕
    const urgency = this._entering ? 0 : Math.min(1, this.timer / this.timeLimit);
    const pulse = 1 + Math.sin(this._pulseTimer * 0.012) * 0.06;
    const glowR = (0.62 + urgency * 0.35) * pulse;
    const grd = ctx.createRadialGradient(drawX, this.y, 16, drawX, this.y, this.w * glowR);
    grd.addColorStop(0, `rgba(255, 42, 133, ${0.28 + urgency * 0.28})`);
    grd.addColorStop(0.6, `rgba(255, 120, 0, ${0.14 + urgency * 0.16})`);
    grd.addColorStop(1, 'rgba(255, 0, 80, 0)');
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.arc(drawX, this.y, this.w * glowR, 0, Math.PI * 2);
    ctx.fill();

    // 连打提示旋转虚线环
    if (!this._entering) {
      ctx.save();
      ctx.translate(drawX, this.y);
      ctx.rotate(this._pulseTimer * 0.003);
      ctx.strokeStyle = laneColor;
      ctx.lineWidth = 3;
      ctx.setLineDash([14, 10]);
      ctx.beginPath();
      ctx.arc(0, 0, this.w * 0.58, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 受击高亮闪白
    const scaleHit = this._hitFlash > 0 ? 1 + (this._hitFlash / 90) * 0.09 : 1;
    ctx.save();
    ctx.translate(drawX, this.y);
    ctx.scale(scaleHit, scaleHit);
    const img = AssetLoader.get('monster_boss');
    ctx.drawImage(img, -this.w / 2, -this.h / 2, this.w, this.h);

    if (this._hitFlash > 0) {
      ctx.globalAlpha = (this._hitFlash / 90) * 0.45;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, this.w * 0.48, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Boss 头顶轨道狂点提示标签
    if (!this._entering) {
      const label = this.lane === 'top' ? '▲ 狂点上方! MASH!!' : '▼ 狂点下方! MASH!!';
      ctx.font = '900 14px "Noto Sans SC", Orbitron, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffd700';
      ctx.strokeStyle = 'rgba(10, 6, 24, 0.9)';
      ctx.lineWidth = 4;
      const labelY = this.y - this.h * 0.58;
      ctx.strokeText(label, drawX, labelY);
      ctx.fillText(label, drawX, labelY);
    }

    ctx.restore();
  }

  /** 绘制屏幕顶部居中 Boss 血条与倒计时 */
  drawHpBar(ctx, cw) {
    if (this.dead || this._entering) return;

    const barW = Math.min(cw * 0.42, 420);
    const barH = 16;
    const barX = (cw - barW) / 2;
    const barY = 18;
    const ratio = Math.max(0, Math.min(1, this.hp / this.maxHp));
    const timeRatio = Math.max(0, Math.min(1, 1 - this.timer / this.timeLimit));
    const remainSec = Math.max(0, (this.timeLimit - this.timer) / 1000).toFixed(1);

    ctx.save();

    // 胶囊玻璃背板
    ctx.fillStyle = 'rgba(14, 8, 30, 0.82)';
    ctx.strokeStyle = 'rgba(255, 42, 133, 0.65)';
    ctx.lineWidth = 1.5;
    _bossRoundRect(ctx, barX - 14, barY - 8, barW + 28, barH + 34, 12);
    ctx.fill();
    ctx.stroke();

    // 标题 + 剩余血量 & 倒计时
    ctx.font = '900 12px Orbitron, "Noto Sans SC", sans-serif';
    ctx.fillStyle = '#ff5599';
    ctx.textAlign = 'left';
    ctx.fillText(`★ BOSS RUSH`, barX, barY + 5);

    ctx.textAlign = 'right';
    ctx.fillStyle = timeRatio < 0.3 ? '#ff4d4d' : '#00f0ff';
    ctx.fillText(`HP ${Math.ceil(this.hp)}/${this.maxHp}  ·  ${remainSec}s`, barX + barW, barY + 5);

    // 血条槽
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
    _bossRoundRect(ctx, barX, barY + 11, barW, barH, 8);
    ctx.fill();

    if (ratio > 0) {
      const hpGrad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
      hpGrad.addColorStop(0, '#ff2a85');
      hpGrad.addColorStop(0.6, '#ff6b00');
      hpGrad.addColorStop(1, '#ffd700');
      ctx.fillStyle = hpGrad;
      ctx.shadowColor = '#ff2a85';
      ctx.shadowBlur = 10;
      _bossRoundRect(ctx, barX, barY + 11, Math.max(8, barW * ratio), barH, 8);
      ctx.fill();
      ctx.shadowBlur = 0;
    }

    // 倒计时细条
    ctx.fillStyle = 'rgba(0, 240, 255, 0.15)';
    _bossRoundRect(ctx, barX, barY + 31, barW, 5, 2.5);
    ctx.fill();

    if (timeRatio > 0) {
      ctx.fillStyle = timeRatio > 0.3 ? '#00f0ff' : '#ff3a3a';
      _bossRoundRect(ctx, barX, barY + 31, Math.max(4, barW * timeRatio), 5, 2.5);
      ctx.fill();
    }

    ctx.restore();
  }

  isInLane(lane) {
    return this.lane === lane;
  }
}

function _bossRoundRect(ctx, x, y, w, h, r) {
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
