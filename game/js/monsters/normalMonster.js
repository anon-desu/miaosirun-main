/**
 * monsters/normalMonster.js
 * 普通音符怪（离屏静态贴图共享缓存版）：
 * 所有同尺寸上下轨小怪共享两张预缩放 + 预烘焙霓虹光环的离屏贴图，每帧仅做 1 次极速 drawImage，零 shadowBlur
 */

const _normalSpriteCache = {};

function _getBakedNormalSprite(lane, size) {
  const s = Math.round(size);
  const key = `${lane}_${s}`;
  if (_normalSpriteCache[key]) return _normalSpriteCache[key];

  const img = AssetLoader.get('monster_normal');
  if (!img || !(img.naturalWidth || img.width)) return null;

  const pad = 12;
  const total = s + pad * 2;
  const c = document.createElement('canvas');
  c.width = total;
  c.height = total;
  const bctx = c.getContext('2d');
  const cx = total / 2;
  const cy = total / 2;
  const laneColor = lane === 'top' ? '#00f0ff' : '#ff2a85';

  // 音符底光环
  bctx.strokeStyle = laneColor;
  bctx.globalAlpha = 0.45;
  bctx.lineWidth = 2.5;
  bctx.beginPath();
  bctx.arc(cx, cy, s * 0.52, 0, Math.PI * 2);
  bctx.stroke();

  // 预烘焙发光贴图（仅首次生成 1 次）
  bctx.globalAlpha = 1;
  bctx.shadowColor = laneColor;
  bctx.shadowBlur = 9;
  bctx.drawImage(img, pad, pad, s, s);

  _normalSpriteCache[key] = c;
  return c;
}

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

    const size = Math.round(Math.max(56, Math.min(88, canvasH * 0.145)));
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
    Effects.spawnHit(this.x, this.y, color, isPerfect ? 12 : 9);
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
    const drawY = this.y + Math.sin(this._animTimer * 0.012) * 5;
    const baked = _getBakedNormalSprite(this.lane, this.w);
    if (baked) {
      ctx.drawImage(baked, this.x - baked.width / 2, drawY - baked.height / 2);
      return;
    }
    const img = AssetLoader.get('monster_normal');
    ctx.drawImage(img, this.x - this.w / 2, drawY - this.h / 2, this.w, this.h);
  }
}
