/**
 * monsters/cloudMonster.js
 * 云雾幽灵怪（高性能离屏缓存版）：
 * 移除逐帧 createRadialGradient、大图缩放与 shadowBlur，复用预烘焙幽灵贴图与云雾光晕图章
 */

const _cloudMonsterSpriteCache = {};

function _getBakedCloudSprite(size) {
  const s = Math.round(size);
  if (_cloudMonsterSpriteCache[s]) return _cloudMonsterSpriteCache[s];

  const img = AssetLoader.get('monster_cloud');
  if (!img || !(img.naturalWidth || img.width)) return null;

  const pad = Math.round(s * 0.45);
  const total = s + pad * 2;
  const c = document.createElement('canvas');
  c.width = total;
  c.height = total;
  const bctx = c.getContext('2d');
  const cx = total / 2;
  const cy = total / 2;

  const grd = bctx.createRadialGradient(cx, cy, 6, cx, cy, s * 0.9);
  grd.addColorStop(0, 'rgba(196, 125, 255, 0.38)');
  grd.addColorStop(1, 'rgba(120, 100, 220, 0)');
  bctx.fillStyle = grd;
  bctx.beginPath();
  bctx.arc(cx, cy, s * 0.9, 0, Math.PI * 2);
  bctx.fill();

  bctx.drawImage(img, pad, pad, s, s);
  _cloudMonsterSpriteCache[s] = c;
  return c;
}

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
    this._cloudInterval = 220; // 适度拉宽喷射间隔，配合离屏图章零负担
    this._animTimer = Math.random() * 500;

    this.syncLayout({ canvasW, canvasH, airY, groundY, judgeX, travelTimeMs }, true);
  }

  syncLayout({ canvasW, canvasH, airY, groundY, judgeX, travelTimeMs }, isInit = false) {
    const oldDist = this._trackDist || 1;
    const oldJudgeX = this._judgeX || 120;
    const progressRatio = isInit ? 1.0 : (this.x - oldJudgeX) / oldDist;

    const size = Math.round(Math.max(56, Math.min(88, canvasH * 0.145)));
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
    Effects.spawnHit(this.x, this.y, isPerfect ? '#ffd700' : '#c47dff', isPerfect ? 13 : 10);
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
      this.alpha = hasTrueSight ? Math.max(0.55, rawAlpha) : rawAlpha;
    } else {
      this.alpha = 1;
    }

    if (this.alpha > 0.12) {
      this._cloudTimer += dt;
      if (this._cloudTimer >= this._cloudInterval) {
        this._cloudTimer = 0;
        Effects.spawnCloud(this.x, this.y, 2);
      }
    }

    if (this.x < playerX - this.w * 0.55 && !this.passed) {
      this.passed = true;
      this.dead = true;
    }
  }

  draw(ctx) {
    if (this.dead) return;

    const drawY = this.y + Math.sin(this._animTimer * 0.01) * 6;

    if (this.alpha <= 0.02) {
      ctx.save();
      ctx.globalAlpha = 0.16;
      ctx.strokeStyle = '#c47dff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(this.x, drawY, this.w * 0.34, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      return;
    }

    ctx.save();
    ctx.globalAlpha = this.alpha;

    const baked = _getBakedCloudSprite(this.w);
    if (baked) {
      ctx.drawImage(baked, this.x - baked.width / 2, drawY - baked.height / 2);
    } else {
      const img = AssetLoader.get('monster_cloud');
      ctx.drawImage(img, this.x - this.w / 2, drawY - this.h / 2, this.w, this.h);
    }

    if (this.revealed) {
      ctx.strokeStyle = '#ffd700';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(this.x, drawY, this.w * 0.55, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }
}
