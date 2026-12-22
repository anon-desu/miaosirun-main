/**
 * monsters/normalMonster.js
 * 普通音符怪：沿空中(AIR)或地面(GROUND)轨道律动袭来，带有霓虹轨色光环与律动弹跳
 */

class NormalMonster {
  constructor({ lane, canvasW, canvasH, airY, groundY, judgeX, travelTimeMs = 2150 }) {
    this.type = 'normal';
    this.lane = lane;

    this._animTimer = Math.random() * 500;
    this.alpha = 1;
    this.dead = false;
    this.scored = false;
    this.passed = false;

    this.syncLayout({ canvasW, canvasH, airY, groundY, judgeX, travelTimeMs }, true);
  }

  syncLayout({ canvasW, canvasH, airY, groundY, judgeX, travelTimeMs }, isInit = false) {
    const oldDist = this._trackDist || 1;
    const oldJudgeX = this._judgeX || 120;
    const progressRatio = isInit ? 1.0 : (this.x - oldJudgeX) / oldDist;

    const size = Math.max(56, Math.min(88, canvasH * 0.145));
    this.w = size;
    this.h = size;

    this.y = this.lane === 'top' ? (airY || canvasH * 0.36) : (groundY || canvasH * 0.72);
    this._judgeX = judgeX || 150;
    const spawnX = canvasW + this.w * 0.6;
    this._trackDist = Math.max(240, spawnX - this._judgeX);
    if (travelTimeMs) this._travelTimeMs = travelTimeMs;

    this.speed = this._trackDist / (this._travelTimeMs || 2150);
    this.x = isInit ? spawnX : (this._judgeX + progressRatio * this._trackDist);
  }

  hit(isPerfect = false) {
    this.dead = true;
    this.scored = true;
    const color = isPerfect ? '#ffd700' : (this.lane === 'top' ? '#00f0ff' : '#ff2a85');
    Effects.spawnHit(this.x, this.y, color, isPerfect ? 18 : 13);
  }

  update(dt, playerX) {
    if (this.dead) return;
    this._animTimer += dt;
    this.x -= this.speed * dt;

    if (this.x < playerX - this.w * 0.55 && !this.passed) {
      this.passed = true;
      this.dead = true;
    }
  }

  draw(ctx) {
    if (this.dead) return;

    const bob = Math.sin(this._animTimer * 0.012) * 5;
    const drawY = this.y + bob;
    const laneColor = this.lane === 'top' ? '#00f0ff' : '#ff2a85';

    ctx.save();

    // 喵斯风格音符底光环
    ctx.strokeStyle = laneColor;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(this.x, drawY, this.w * 0.52, 0, Math.PI * 2);
    ctx.stroke();

    ctx.globalAlpha = 1;
    ctx.shadowColor = laneColor;
    ctx.shadowBlur = 12;
    const img = AssetLoader.get('monster_normal');
    ctx.drawImage(img, this.x - this.w / 2, drawY - this.h / 2, this.w, this.h);

    ctx.restore();
  }
}
