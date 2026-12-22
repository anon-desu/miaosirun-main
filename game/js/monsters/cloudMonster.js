/**
 * monsters/cloudMonster.js
 * 云雾幽灵怪（仿喵斯快跑幽灵音符）：
 * 全程云雾环绕，靠近判定圈前按屏幕比例渐隐；若玩家拥有【真视音镜】Buff，则保持显形并附带金色侦测环！
 */

class CloudMonster {
  constructor({ lane, canvasW, canvasH, airY, groundY, judgeX, travelTimeMs = 2300 }) {
    this.type = 'cloud';
    this.lane = lane;

    this.alpha = 1;
    this.revealed = false;
    this.dead = false;
    this.scored = false;
    this.passed = false;

    this._cloudTimer = 0;
    this._cloudInterval = 170;
    this._animTimer = Math.random() * 500;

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

    this.invisStartDist = this._trackDist * 0.46;
    this.invisFullDist = this._trackDist * 0.08;

    this.speed = this._trackDist / (this._travelTimeMs || 2300);
    this.x = isInit ? spawnX : (this._judgeX + progressRatio * this._trackDist);
  }

  hit(isPerfect = false) {
    this.dead = true;
    this.scored = true;
    Effects.spawnHit(this.x, this.y, isPerfect ? '#ffd700' : '#c47dff', isPerfect ? 20 : 15);
  }

  update(dt, playerX, hasTrueSight = false) {
    if (this.dead) return;

    this._animTimer += dt;
    this.x -= this.speed * dt;
    this.revealed = !!hasTrueSight;
    const distToJudge = this.x - this._judgeX;

    if (distToJudge < this.invisStartDist) {
      const span = Math.max(1, this.invisStartDist - this.invisFullDist);
      const rawAlpha = Math.max(0, Math.min(1, (distToJudge - this.invisFullDist) / span));
      // 真视音镜：最低保持 55% 清晰显形，不再彻底隐身
      this.alpha = hasTrueSight ? Math.max(0.55, rawAlpha) : rawAlpha;
    } else {
      this.alpha = 1;
    }

    if (this.alpha > 0.08) {
      this._cloudTimer += dt;
      if (this._cloudTimer >= this._cloudInterval) {
        this._cloudTimer = 0;
        Effects.spawnCloud(this.x, this.y, 4);
      }
    }

    if (this.x < playerX - this.w * 0.55 && !this.passed) {
      this.passed = true;
      this.dead = true;
    }
  }

  draw(ctx) {
    if (this.dead) return;

    const bob = Math.sin(this._animTimer * 0.01) * 6;
    const drawY = this.y + bob;

    if (this.alpha <= 0.02) {
      ctx.save();
      ctx.globalAlpha = 0.14;
      ctx.strokeStyle = '#c47dff';
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(this.x, drawY, this.w * 0.36, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      return;
    }

    ctx.save();
    ctx.globalAlpha = this.alpha;

    const grd = ctx.createRadialGradient(this.x, drawY, 8, this.x, drawY, this.w * 0.92);
    grd.addColorStop(0, `rgba(196, 125, 255, ${0.38 * this.alpha})`);
    grd.addColorStop(1, 'rgba(120, 100, 220, 0)');
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.arc(this.x, drawY, this.w * 0.92, 0, Math.PI * 2);
    ctx.fill();

    // 真视音镜激活时绘制显形锁定金环
    if (this.revealed) {
      ctx.save();
      ctx.strokeStyle = '#ffd700';
      ctx.shadowColor = '#ffd700';
      ctx.shadowBlur = 10;
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 5]);
      ctx.beginPath();
      ctx.arc(this.x, drawY, this.w * 0.56, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    const img = AssetLoader.get('monster_cloud');
    ctx.drawImage(img, this.x - this.w / 2, drawY - this.h / 2, this.w, this.h);

    ctx.restore();
  }
}
