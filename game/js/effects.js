/**
 * effects.js
 * 喵斯快跑风格特效系统：
 * 帧率无关(dt归一化)粒子、斩击光弧、跨轨闪电链、全屏音浪冲击波、判定圈爆裂、Fever星尘与屏幕震动
 */

const Effects = (() => {
  const particles = [];
  let shakeTimer = 0;
  let shakeDuration = 1;
  let shakeIntensity = 0;

  /* ─── 屏幕震动 ─────────────────────────── */
  function shake(intensity = 8, duration = 260) {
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

  /* ─── 云雾粒子（CloudMonster 用）──────── */
  function spawnCloud(cx, cy, count = 4) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 0.45 + Math.random() * 0.7;
      particles.push({
        type: 'cloud',
        x: cx + (Math.random() - 0.5) * 34,
        y: cy + (Math.random() - 0.5) * 22,
        vx: Math.cos(angle) * speed - 0.4,
        vy: Math.sin(angle) * speed * 0.55,
        radius: 16 + Math.random() * 18,
        alpha: 0.55 + Math.random() * 0.25,
        life: 1.0,
        decay: 0.016 + Math.random() * 0.01,
      });
    }
  }

  /* ─── 命中爆炸粒子（星星 + 霓虹碎片）───── */
  function spawnHit(cx, cy, color = '#00f0ff', count = 14) {
    particles.push({
      type: 'ring',
      x: cx,
      y: cy,
      vx: 0,
      vy: 0,
      radius: 14,
      maxRadius: 68,
      lineW: 3.5,
      color,
      alpha: 1,
      life: 1.0,
      decay: 0.065,
    });

    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.35;
      const speed = 2.8 + Math.random() * 5.2;
      const isStar = i % 3 === 0;
      particles.push({
        type: isStar ? 'star' : 'hit',
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: isStar ? (5 + Math.random() * 5) : (3 + Math.random() * 4),
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 0.22,
        color,
        alpha: 1,
        life: 1.0,
        decay: 0.032 + Math.random() * 0.024,
      });
    }
  }

  /* ─── 喵斯风格斩击月牙弧光 ─────────────── */
  function spawnSlash(cx, cy, color = '#ff2a85', isUp = false) {
    particles.push({
      type: 'slash',
      x: cx,
      y: cy,
      vx: 2.2,
      vy: isUp ? -0.5 : 0.5,
      radius: 46,
      tilt: isUp ? -0.42 : 0.35,
      color,
      alpha: 1,
      life: 1.0,
      decay: 0.09,
    });
  }

  /* ─── 霓虹折线闪电链 / 精灵光束 ────────── */
  function spawnLightning(x1, y1, x2, y2, color = '#c47dff') {
    const segs = 6;
    const pts = [{ x: x1, y: y1 }];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;

    for (let i = 1; i < segs; i++) {
      const t = i / segs;
      const jitter = (Math.random() - 0.5) * Math.min(36, len * 0.18);
      pts.push({
        x: x1 + dx * t + nx * jitter,
        y: y1 + dy * t + ny * jitter,
      });
    }
    pts.push({ x: x2, y: y2 });

    particles.push({
      type: 'bolt',
      pts,
      vx: 0,
      vy: 0,
      color,
      alpha: 1,
      life: 1.0,
      decay: 0.085,
    });
  }

  /* ─── 全屏音浪冲击波（终幕爆音 Buff 专用）── */
  function spawnShockwave(cx, cy, maxRadius = 900, color = '#ffd700') {
    particles.push({
      type: 'ring',
      x: cx,
      y: cy,
      vx: 0,
      vy: 0,
      radius: 28,
      maxRadius,
      lineW: 9,
      color,
      alpha: 1,
      life: 1.0,
      decay: 0.032,
    });
    particles.push({
      type: 'ring',
      x: cx,
      y: cy,
      vx: 0,
      vy: 0,
      radius: 12,
      maxRadius: maxRadius * 0.78,
      lineW: 5,
      color: '#ff2a85',
      alpha: 1,
      life: 1.0,
      decay: 0.038,
    });
  }

  /* ─── Boss 警告闪光 ──────────────────── */
  function spawnBossWarning(cx, cy) {
    particles.push({
      type: 'ring',
      x: cx,
      y: cy,
      vx: 0,
      vy: 0,
      radius: 20,
      maxRadius: 130,
      lineW: 4,
      color: '#ff3a5e',
      alpha: 1,
      life: 1.0,
      decay: 0.04,
    });

    for (let i = 0; i < 20; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 1.8 + Math.random() * 4.2;
      particles.push({
        type: 'boss_warn',
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        radius: 6 + Math.random() * 8,
        alpha: 1,
        life: 1.0,
        decay: 0.024,
      });
    }
  }

  /* ─── Fever 背景流光星尘 ──────────────── */
  function spawnFeverSpark(cw, ch) {
    if (particles.length > 150) return;
    const colors = ['#00f0ff', '#ff2a85', '#ffd700', '#c06bff'];
    particles.push({
      type: 'star',
      x: cw + 15,
      y: Math.random() * ch,
      vx: -(6 + Math.random() * 6),
      vy: (Math.random() - 0.5) * 1.2,
      radius: 4 + Math.random() * 5,
      rot: Math.random() * Math.PI,
      vrot: 0.12,
      color: colors[Math.floor(Math.random() * colors.length)],
      alpha: 0.85,
      life: 1.0,
      decay: 0.012,
    });
  }

  /* ─── 更新（基于 dt 归一化至 60fps 基准）── */
  function update(dt) {
    if (shakeTimer > 0) shakeTimer = Math.max(0, shakeTimer - dt);
    const step = dt / 16.667;

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      if (p.vx) p.x += p.vx * step;
      if (p.vy) p.y += p.vy * step;
      if (p.type === 'hit' || p.type === 'star') {
        p.vx *= Math.pow(0.95, step);
        p.vy *= Math.pow(0.95, step);
      }
      if (p.vrot) p.rot += p.vrot * step;
      if (p.type === 'ring') {
        p.radius += (p.maxRadius - p.radius) * 0.16 * step;
      }
      p.life -= p.decay * step;
      p.alpha = Math.max(0, p.life);
      if (p.life <= 0) particles.splice(i, 1);
    }
  }

  function _drawStar(ctx, x, y, r, rot) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot || 0);
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      const aMid = a + Math.PI / 4;
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      ctx.lineTo(Math.cos(aMid) * (r * 0.36), Math.sin(aMid) * (r * 0.36));
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /* ─── 绘制 ───────────────────────────── */
  function draw(ctx) {
    for (const p of particles) {
      ctx.save();
      ctx.globalAlpha = p.alpha;

      if (p.type === 'cloud') {
        const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.radius);
        grad.addColorStop(0, 'rgba(220, 190, 255, 0.72)');
        grad.addColorStop(0.55, 'rgba(175, 130, 255, 0.32)');
        grad.addColorStop(1, 'rgba(120, 90, 220, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fill();

      } else if (p.type === 'hit') {
        ctx.fillStyle = p.color;
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fill();

      } else if (p.type === 'star') {
        ctx.fillStyle = p.color;
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 12;
        _drawStar(ctx, p.x, p.y, p.radius, p.rot);

      } else if (p.type === 'ring') {
        ctx.strokeStyle = p.color;
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 16;
        ctx.lineWidth = (p.lineW || 3.5) * p.life;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.stroke();

      } else if (p.type === 'bolt') {
        ctx.strokeStyle = p.color;
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 16;
        ctx.lineWidth = 4 * p.life;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        p.pts.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.stroke();

        // 白色高亮电流芯线
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6 * p.life;
        ctx.stroke();

      } else if (p.type === 'slash') {
        ctx.translate(p.x, p.y);
        ctx.rotate(p.tilt);
        ctx.strokeStyle = p.color;
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 16;
        ctx.lineWidth = 7 * p.life;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(0, 0, p.radius, -Math.PI * 0.42, Math.PI * 0.42);
        ctx.stroke();

      } else if (p.type === 'boss_warn') {
        const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.radius);
        grad.addColorStop(0, 'rgba(255, 80, 120, 0.95)');
        grad.addColorStop(1, 'rgba(255, 20, 60, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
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
    update,
    draw,
    clear,
  };
})();
