/**
 * player.js
 * 高性能喵斯快跑风格角色控制 + 离屏立绘预缩放烘焙（零运行时 shadowBlur）
 */

class Player {
  constructor(canvas, charId = 'player1', layout = null) {
    this.canvas = canvas;
    this.charId = charId;

    this.hp = 3;
    this.maxHp = 3;

    this._hitFlash = 0;
    this._flashDuration = 600;
    this._runTimer = 0;

    this.currentLane = 'bottom';
    this._airHangTimer = 0;
    this._lungeX = 0;
    this._squashTimer = 0;
    this._afterimages = [];

    this._bakedCanvas = null;
    this._bakedSizeKey = '';

    this.syncLayout(canvas, layout);
    this.y = this.groundY;
  }

  syncLayout(canvas, layout = null) {
    this.canvas = canvas;
    const cw = (layout && layout.cw) || canvas.width || 960;
    const ch = (layout && layout.ch) || canvas.height || 540;

    const size = Math.round(Math.max(72, Math.min(124, ch * 0.21)));
    this.w = size;
    this.h = size;
    this.x = Math.max(68, Math.min(cw * 0.13, 148));

    this.airY = (layout && layout.airY) || ch * 0.36;
    this.groundY = (layout && layout.groundY) || ch * 0.72;

    if (this._airHangTimer <= 0 && this.currentLane === 'bottom') {
      this.y = this.groundY;
    }

    this._ensureBakedSprite();
  }

  _ensureBakedSprite() {
    const img = AssetLoader.get(this.charId);
    const iw = img.naturalWidth || img.width || 0;
    if (!iw) return;

    const pad = 16;
    const key = `${this.charId}_${this.w}`;
    if (this._bakedCanvas && this._bakedSizeKey === key) return;

    const ih = img.naturalHeight || img.height || this.h;
    const ratio = Math.min(this.w / iw, this.h / ih);
    const dw = Math.round(iw * ratio);
    const dh = Math.round(ih * ratio);

    const c = document.createElement('canvas');
    c.width = dw + pad * 2;
    c.height = dh + pad * 2;
    const bctx = c.getContext('2d');

    // 仅在初始化/缩放时做 1 次发光烘焙，后续每帧直接贴图（省去每帧 4~5 次大图高斯模糊）
    bctx.shadowColor = 'rgba(0, 240, 255, 0.65)';
    bctx.shadowBlur = 10;
    bctx.drawImage(img, pad, pad, dw, dh);
    bctx.shadowBlur = 0;
    bctx.drawImage(img, pad, pad, dw, dh);

    this._bakedCanvas = c;
    this._bakedW = c.width;
    this._bakedH = c.height;
    this._bakedSizeKey = key;
  }

  resize(canvas, layout = null) {
    this.syncLayout(canvas, layout);
  }

  attack(lane) {
    const targetY = lane === 'top' ? this.airY : this.groundY;

    if (this._afterimages.length >= 3) this._afterimages.shift();
    this._afterimages.push({
      x: this.x + this._lungeX,
      y: this.y,
      alpha: 0.42,
    });

    this.currentLane = lane;
    this.y = this.y + (targetY - this.y) * 0.72;
    this._targetY = targetY;
    this._airHangTimer = lane === 'top' ? 240 : 0;
    this._lungeX = this.w * 0.26;
    this._squashTimer = 140;

    Effects.spawnSlash(
      this.x + this.w * 0.55,
      targetY,
      lane === 'top' ? '#00f0ff' : '#ff2a85',
      lane === 'top'
    );
  }

  bossHit(lane) {
    this.attack(lane);
    this._lungeX = this.w * 0.34;
  }

  hit() {
    this.hp = Math.max(0, this.hp - 1);
    this._hitFlash = this._flashDuration;
    Effects.shake(9, 300);
  }

  isDead() {
    return this.hp <= 0;
  }

  getElfinPos() {
    const hoverX = this.x - this.w * 0.38 + Math.cos(this._runTimer * 0.005) * 6;
    const hoverY = this.y - this.h * 0.44 + Math.sin(this._runTimer * 0.008) * 7;
    return { x: hoverX, y: hoverY };
  }

  update(dt) {
    this._runTimer += dt;
    if (this._hitFlash > 0) this._hitFlash = Math.max(0, this._hitFlash - dt);
    if (this._squashTimer > 0) this._squashTimer = Math.max(0, this._squashTimer - dt);

    const step = dt / 16.667;

    this._lungeX *= Math.pow(0.80, step);
    if (Math.abs(this._lungeX) < 0.5) this._lungeX = 0;

    if (this._airHangTimer > 0) {
      this._airHangTimer -= dt;
      if (this._airHangTimer <= 0) {
        this.currentLane = 'bottom';
      }
    }

    const desiredY = this.currentLane === 'top' ? this.airY : this.groundY;
    const lerpSpeed = this.currentLane === 'top' ? 0.42 : 0.24;
    this.y += (desiredY - this.y) * Math.min(1, lerpSpeed * step);

    for (let i = this._afterimages.length - 1; i >= 0; i--) {
      this._afterimages[i].alpha -= 0.055 * step;
      this._afterimages[i].x -= 1.8 * step;
      if (this._afterimages[i].alpha <= 0) {
        this._afterimages.splice(i, 1);
      }
    }
  }

  _drawBakedOrRaw(ctx, cx, cy) {
    if (!this._bakedCanvas) this._ensureBakedSprite();
    if (this._bakedCanvas) {
      ctx.drawImage(this._bakedCanvas, cx - this._bakedW / 2, cy - this._bakedH / 2);
      return;
    }
    const img = AssetLoader.get(this.charId);
    const iw = img.naturalWidth || img.width || this.w;
    const ih = img.naturalHeight || img.height || this.h;
    const ratio = Math.min(this.w / iw, this.h / ih);
    const dw = iw * ratio;
    const dh = ih * ratio;
    ctx.drawImage(img, cx - dw / 2, cy - dh / 2, dw, dh);
  }

  _drawElfin(ctx, elfinLevel, elfinReady) {
    if (!elfinLevel || elfinLevel <= 0) return;
    const pos = this.getElfinPos();
    const coreColor = elfinReady ? '#7bf1a8' : '#00f0ff';

    ctx.save();
    ctx.translate(pos.x, pos.y);

    // 柔和底光圈（替代运行时 shadowBlur）
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = coreColor;
    ctx.beginPath();
    ctx.arc(0, 0, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    if (elfinReady) {
      ctx.save();
      ctx.rotate(this._runTimer * 0.004);
      ctx.strokeStyle = '#ffd700';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.arc(0, 0, 17, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    const wingFlap = Math.sin(this._runTimer * 0.022) * 0.32;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';

    ctx.save();
    ctx.rotate(-0.35 + wingFlap);
    ctx.beginPath();
    ctx.ellipse(-10, -2, 7, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.rotate(0.35 - wingFlap);
    ctx.beginPath();
    ctx.ellipse(10, -2, 7, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = coreColor;
    ctx.beginPath();
    ctx.arc(0, 0, 7 + Math.min(3, elfinLevel), 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(-2, -2, 2.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  draw(ctx, extra = null) {
    const isGrounded = Math.abs(this.y - this.groundY) < 8;
    const bobY = isGrounded ? Math.abs(Math.sin(this._runTimer * 0.012)) * -7 : Math.sin(this._runTimer * 0.02) * 3;
    const drawX = this.x + this._lungeX;
    const drawY = this.y + bobY;

    ctx.save();

    // 1. 地面投影椭圆
    const heightRatio = Math.max(0.25, 1 - Math.abs(this.groundY - drawY) / Math.max(1, this.groundY - this.airY) * 0.6);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
    ctx.beginPath();
    ctx.ellipse(drawX, this.groundY + this.h * 0.44, this.w * 0.36 * heightRatio, this.h * 0.09 * heightRatio, 0, 0, Math.PI * 2);
    ctx.fill();

    // 2. 零模糊预烘焙残影直绘
    for (let i = 0; i < this._afterimages.length; i++) {
      const ghost = this._afterimages[i];
      ctx.globalAlpha = ghost.alpha * 0.52;
      this._drawBakedOrRaw(ctx, ghost.x, ghost.y);
    }
    ctx.globalAlpha = 1;

    // 3. 受击红光护圈闪烁
    if (this._hitFlash > 0) {
      const t = this._hitFlash / this._flashDuration;
      if (Math.floor(t * 10) % 2 === 0) {
        ctx.globalAlpha = 0.42;
        ctx.fillStyle = '#ff2a55';
        ctx.beginPath();
        ctx.arc(drawX, drawY, this.w * 0.54, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }

    // 4. 主角色立绘（零运行时 shadowBlur）
    ctx.save();
    ctx.translate(drawX, drawY);
    if (this._squashTimer > 0) {
      const p = this._squashTimer / 140;
      const sx = 1 + 0.18 * Math.sin(p * Math.PI);
      const sy = 1 - 0.11 * Math.sin(p * Math.PI);
      ctx.scale(sx, sy);
    } else if (isGrounded) {
      ctx.rotate(Math.sin(this._runTimer * 0.012) * 0.04);
    }
    this._drawBakedOrRaw(ctx, 0, 0);
    ctx.restore();

    // 5. 伴飞节拍精灵
    if (extra && extra.elfinLevel > 0) {
      this._drawElfin(ctx, extra.elfinLevel, extra.elfinReady);
    }

    ctx.restore();
  }
}
