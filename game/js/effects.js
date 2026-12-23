/**
 * effects.js
 * 高性能喵斯快跑风格特效系统（后期高负载稳帧优化版）：
 * 1. 彻底移除逐粒子 ctx.shadowBlur 高斯模糊与逐帧 createRadialGradient
 * 2. 采用离屏预烘焙发光图章（云雾、柔光球、四角霓虹星）+ 轻量双层描边模拟霓虹辉光
 * 3. O(1) Swap-Pop 粒子回收（替代 O(N) splice）+ 严格全局粒子上限（MAX_PARTICLES = 88），杜绝后期粒子暴涨掉帧
 */

const Effects = (() => {
  const MAX_PARTICLES = 88;
  const particles = [];
  let shakeTimer = 0;
  let shakeDuration = 1;
  let shakeIntensity = 0;

  // ─── 离屏预烘焙图章缓存（仅首次用到对应颜色时生成一次 64x64 贴图） ───
  const _glowDotCache = {};
  const _starStampCache = {};
  let _cloudStamp = null;

  function _getCloudStamp() {
    if (_cloudStamp) return _cloudStamp;
    const size = 64;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const gctx = c.getContext('2d');
    const r = size / 2;
    const grad = gctx.createRadialGradient(r, r, 0, r, r, r);
    grad.addColorStop(0, 'rgba(220, 190, 255, 0.72)');
    grad.addColorStop(0.55, 'rgba(175, 130, 255, 0.32)');
    grad.addColorStop(1, 'rgba(120, 90, 220, 0)');
    gctx.fillStyle = grad;
    gctx.beginPath();
    gctx.arc(r, r, r, 0, Math.PI * 2);
    gctx.fill();
    _cloudStamp = c;
    return c;
  }

  function _getGlowDotStamp(color) {
    if (_glowDotCache[color]) return _glowDotCache[color];
    const size = 36;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const gctx = c.getContext('2d');
    const r = size / 2;

    const grad = gctx.createRadialGradient(r, r, 0, r, r, r);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.28, color);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    gctx.fillStyle = grad;
    gctx.beginPath();
    gctx.arc(r, r, r, 0, Math.PI * 2);
    gctx.fill();

    _glowDotCache[color] = c;
    return c;
  }

  function _getStarStamp(color) {
    if (_starStampCache[color]) return _starStampCache[color];
    const size = 44;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const gctx = c.getContext('2d');
    const cx = size / 2;
    const cy = size / 2;
    const outerR = 13;

    // 外层柔和光晕（仅在离屏初始化时生成 1 次）
    const grad = gctx.createRadialGradient(cx, cy, 1, cx, cy, size / 2);
    grad.addColorStop(0, color);
    grad.addColorStop(0.45, color);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    gctx.globalAlpha = 0.42;
    gctx.fillStyle = grad;
    gctx.beginPath();
    gctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
    gctx.fill();

    // 锐利四角星实体
    gctx.globalAlpha = 1;
    gctx.fillStyle = color;
    gctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const aMid = a + Math.PI / 4;
      if (i === 0) gctx.moveTo(cx + Math.cos(a) * outerR, cy + Math.sin(a) * outerR);
      else gctx.lineTo(cx + Math.cos(a) * outerR, cy + Math.sin(a) * outerR);
      gctx.lineTo(cx + Math.cos(aMid) * (outerR * 0.38), cy + Math.sin(aMid) * (outerR * 0.38));
    }
    gctx.closePath();
    gctx.fill();

    // 中心高光点
    gctx.fillStyle = '#ffffff';
    gctx.beginPath();
    gctx.arc(cx, cy, 3, 0, Math.PI * 2);
    gctx.fill();

    _starStampCache[color] = c;
    return c;
  }

  function _pushParticle(p) {
    if (particles.length >= MAX_PARTICLES) {
      // 优先覆盖最旧的普通装饰粒子（cloud / hit / star），保留关键闪电链与冲击环
      let replaceIdx = 0;
      for (let i = 0; i < 12 && i < particles.length; i++) {
        const t = particles[i].type;
        if (t === 'cloud' || t === 'hit' || t === 'star') {
          replaceIdx = i;
          break;
        }
      }
      particles[replaceIdx] = p;
      return;
    }
    particles.push(p);
  }

  /* ─── 屏幕震动 ─────────────────────────── */
  function shake(intensity = 8, duration = 240) {
    if (shakeTimer > 0 && shakeIntensity > intensity) return;
    shakeIntensity = intensity;
    shakeDuration = Math.max(1, duration);
    shakeTimer = duration;
  }

  function getShakeOffset() {
    if (shakeTimer <= 0) return { x: 0, y: 0 };
    const decay = shakeTimer / shakeDuration;
    const amp = shakeIntensity * decay;
    return {
      x: (Math.random() - 0.5) * 2 * amp,
      y: (Math.random() - 0.5) * 2 * amp,
    };
  }

  /* ─── 云雾粒子（后期高负载自动降密）──────── */
  function spawnCloud(cx, cy, count = 3) {
    const actualCount = particles.length > 55 ? 1 : Math.min(count, 3);
    for (let i = 0; i < actualCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.45 + Math.random() * 0.65;
      _pushParticle({
        type: 'cloud',
        x: cx + (Math.random() - 0.5) * 32,
        y: cy + (Math.random() - 0.5) * 20,
        vx: Math.cos(angle) * speed - 0.4,
        vy: Math.sin(angle) * speed * 0.55,
        radius: 17 + Math.random() * 15,
        alpha: 0.6,
        life: 1.0,
        decay: 0.022 + Math.random() * 0.012,
      });
    }
  }

  /* ─── 命中爆炸粒子（自适应密度控制）───── */
  function spawnHit(cx, cy, color = '#00f0ff', count = 10) {
    _pushParticle({
      type: 'ring',
      x: cx,
      y: cy,
      vx: 0,
      vy: 0,
      radius: 14,
      maxRadius: 66,
      lineW: 3.2,
      color,
      alpha: 1,
      life: 1.0,
      decay: 0.072,
    });

    // 场上粒子较多时自动收敛单次碎片数量，保证满屏清怪时依然丝滑
    const capScale = particles.length > 60 ? 0.45 : (particles.length > 36 ? 0.7 : 1.0);
    const finalCount = Math.max(4, Math.round(Math.min(count, 14) * capScale));

    for (let i = 0; i < finalCount; i++) {
      const angle = (Math.PI * 2 * i) / finalCount + (Math.random() - 0.5) * 0.32;
      const speed = 3.0 + Math.random() * 4.8;
      const isStar = i % 3 === 0;
      _pushParticle({
        type: isStar ? 'star' : 'hit',
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: isStar ? (10 + Math.random() * 5) : (6 + Math.random() * 4),
        rot: Math.random() * Math.PI * 2,
        vrot: isStar ? (Math.random() - 0.5) * 0.2 : 0,
        color,
        alpha: 1,
        life: 1.0,
        decay: 0.042 + Math.random() * 0.025,
      });
    }
  }

  /* ─── 喵斯风格斩击月牙弧光 ─────────────── */
  function spawnSlash(cx, cy, color = '#ff2a85', isUp = false) {
    _pushParticle({
      type: 'slash',
      x: cx,
      y: cy,
      vx: 2.2,
      vy: isUp ? -0.5 : 0.5,
      radius: 44,
      tilt: isUp ? -0.42 : 0.35,
      color,
      alpha: 1,
      life: 1.0,
      decay: 0.095,
    });
  }

  /* ─── 霓虹折线闪电链 / 精灵光束 ────────── */
  function spawnLightning(x1, y1, x2, y2, color = '#c47dff') {
    const segs = 5;
    const pts = [{ x: x1, y: y1 }];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;

    for (let i = 1; i < segs; i++) {
      const t = i / segs;
      const jitter = (Math.random() - 0.5) * Math.min(32, len * 0.16);
      pts.push({
        x: x1 + dx * t + nx * jitter,
        y: y1 + dy * t + ny * jitter,
      });
    }
    pts.push({ x: x2, y: y2 });

    _pushParticle({
      type: 'bolt',
      pts,
      vx: 0,
      vy: 0,
      color,
      alpha: 1,
      life: 1.0,
      decay: 0.09,
    });
  }

  /* ─── 全屏音浪冲击波 ──────────────────── */
  function spawnShockwave(cx, cy, maxRadius = 900, color = '#ffd700') {
    _pushParticle({
      type: 'ring',
      x: cx,
      y: cy,
      vx: 0,
      vy: 0,
      radius: 28,
      maxRadius,
      lineW: 8,
      color,
      alpha: 1,
      life: 1.0,
      decay: 0.036,
    });
    _pushParticle({
      type: 'ring',
      x: cx,
      y: cy,
      vx: 0,
      vy: 0,
      radius: 12,
      maxRadius: maxRadius * 0.78,
      lineW: 4.5,
      color: '#ff2a85',
      alpha: 1,
      life: 1.0,
      decay: 0.042,
    });
  }

  /* ─── Boss 警告闪光 ──────────────────── */
  function spawnBossWarning(cx, cy) {
    _pushParticle({
      type: 'ring',
      x: cx,
      y: cy,
      vx: 0,
      vy: 0,
      radius: 20,
      maxRadius: 128,
      lineW: 4,
      color: '#ff3a5e',
      alpha: 1,
      life: 1.0,
      decay: 0.045,
    });

    for (let i = 0; i < 10; i++) {
      const angle = (Math.PI * 2 * i) / 10;
      const speed = 2.2 + Math.random() * 3.5;
      _pushParticle({
        type: 'hit',
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 9 + Math.random() * 5,
        color: '#ff3a5e',
        alpha: 1,
        life: 1.0,
        decay: 0.032,
      });
    }
  }

  /* ─── Fever 背景流光星尘 ──────────────── */
  function spawnFeverSpark(cw, ch) {
    if (particles.length > 52) return;
    const colors = ['#00f0ff', '#ff2a85', '#ffd700', '#c06bff'];
    _pushParticle({
      type: 'star',
      x: cw + 15,
      y: Math.random() * ch,
      vx: -(6 + Math.random() * 5),
      vy: (Math.random() - 0.5) * 1.1,
      radius: 10 + Math.random() * 4,
      rot: Math.random() * Math.PI,
      vrot: 0.1,
      color: colors[Math.floor(Math.random() * colors.length)],
      alpha: 0.85,
      life: 1.0,
      decay: 0.016,
    });
  }

  /* ─── 更新（O(1) Swap-Pop 删除，零数组位移开销）── */
  function update(dt) {
    if (shakeTimer > 0) shakeTimer = Math.max(0, shakeTimer - dt);
    const step = dt / 16.667;
    const drag = Math.pow(0.95, step);

    let i = particles.length - 1;
    while (i >= 0) {
      const p = particles[i];
      if (p.vx) p.x += p.vx * step;
      if (p.vy) p.y += p.vy * step;
      if (p.type === 'hit' || p.type === 'star') {
        p.vx *= drag;
        p.vy *= drag;
      }
      if (p.vrot) p.rot += p.vrot * step;
      if (p.type === 'ring') {
        p.radius += (p.maxRadius - p.radius) * 0.16 * step;
      }
      p.life -= p.decay * step;
      if (p.life <= 0) {
        const last = particles.pop();
        if (i < particles.length) particles[i] = last;
      } else {
        p.alpha = p.life;
      }
      i--;
    }
  }

  /* ─── 零 shadowBlur 极速渲染 ───────────── */
  function draw(ctx) {
    if (particles.length === 0) return;
    const cloudImg = _getCloudStamp();

    ctx.save();
    for (let i = 0, len = particles.length; i < len; i++) {
      const p = particles[i];
      ctx.globalAlpha = p.alpha;

      if (p.type === 'cloud') {
        const d = p.radius * 2;
        ctx.drawImage(cloudImg, p.x - p.radius, p.y - p.radius, d, d);

      } else if (p.type === 'hit') {
        const stamp = _getGlowDotStamp(p.color);
        const d = p.radius * 2;
        ctx.drawImage(stamp, p.x - p.radius, p.y - p.radius, d, d);

      } else if (p.type === 'star') {
        const stamp = _getStarStamp(p.color);
        const d = p.radius * 2.2;
        if (p.rot) {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.drawImage(stamp, -d / 2, -d / 2, d, d);
          ctx.restore();
        } else {
          ctx.drawImage(stamp, p.x - d / 2, p.y - d / 2, d, d);
        }

      } else if (p.type === 'ring') {
        // 双层描边代替昂贵的 shadowBlur：宽半透明外圈 + 亮芯内圈，速度提升 10 倍以上
        const lw = (p.lineW || 3.2) * p.life;
        ctx.strokeStyle = p.color;
        ctx.globalAlpha = p.alpha * 0.32;
        ctx.lineWidth = lw * 2.6;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.stroke();

        ctx.globalAlpha = p.alpha;
        ctx.lineWidth = lw;
        ctx.stroke();

      } else if (p.type === 'bolt') {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        for (let k = 0; k < p.pts.length; k++) {
          const pt = p.pts[k];
          if (k === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        // 外层电光晕线
        ctx.strokeStyle = p.color;
        ctx.globalAlpha = p.alpha * 0.38;
        ctx.lineWidth = 9 * p.life;
        ctx.stroke();

        // 中层主色电流
        ctx.globalAlpha = p.alpha;
        ctx.lineWidth = 3.8 * p.life;
        ctx.stroke();

        // 内层高亮白芯
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5 * p.life;
        ctx.stroke();

      } else if (p.type === 'slash') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.tilt);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(0, 0, p.radius, -Math.PI * 0.42, Math.PI * 0.42);

        ctx.strokeStyle = p.color;
        ctx.globalAlpha = p.alpha * 0.35;
        ctx.lineWidth = 14 * p.life;
        ctx.stroke();

        ctx.globalAlpha = p.alpha;
        ctx.lineWidth = 5.5 * p.life;
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2 * p.life;
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();
    return;
  }

  function getCloudStamp() {
    return _getCloudStamp();
  }

  function clear() {
    particles.length = 0;
    shakeTimer = 0;
  }

  return {
    shake,
    getShakeOffset,
    spawnCloud,
    spawnHit,
    spawnSlash,
    spawnLightning,
    spawnShockwave,
    spawnBossWarning,
    spawnFeverSpark,
    getCloudStamp,
    update,
    draw,
    clear,
  };
})();
