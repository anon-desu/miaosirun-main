/**
 * game.js
 * 喵斯快跑风格核心引擎（后期高帧率 & 零输入延迟深度优化版）：
 * 1. Web Audio API 预解码内存音效引擎（带固定对象池降级与同帧防叠音节流），彻底根除 cloneNode() 音频泄漏与点击卡顿
 * 2. 离屏双拼无缝镜像背景预烘焙 + { alpha: false } 硬件不透明画布直通，消除每帧大图缩放翻转与全屏渐变透明混合
 * 3. 缓存 Canvas 包围盒实现 O(1) 零回流触控响应 + 原地数组压缩零 GC 热路径 + 智能像素预算 DPR 动态稳帧
 */

const AudioSys = (() => {
  const bgm = new Audio('assets/audio/bgm.mp3');
  bgm.preload = 'auto';

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  let _actx = null;
  const _buffers = { hit: null, miss: null };

  // 固定大小复用池（仅在 file:// 等无法 fetch 解码 Web Audio 的环境下作为零分配降级方案）
  const POOL_SIZE = 5;
  const _hitPool = [];
  const _missPool = [];
  let _hitIdx = 0;
  let _missIdx = 0;

  let _lastHitAt = 0;
  let _lastMissAt = 0;
  let _initialized = false;

  function _initPoolsAndBuffers() {
    if (_initialized) return;
    _initialized = true;

    for (let i = 0; i < POOL_SIZE; i++) {
      const h = new Audio('assets/audio/hit.mp3');
      h.preload = 'auto';
      h.volume = 0.72;
      _hitPool.push(h);

      if (i < 3) {
        const m = new Audio('assets/audio/miss.mp3');
        m.preload = 'auto';
        m.volume = 0.82;
        _missPool.push(m);
      }
    }

    if (!AudioCtx) return;
    try {
      _actx = new AudioCtx();
      _loadBuffer('hit', 'assets/audio/hit.mp3');
      _loadBuffer('miss', 'assets/audio/miss.mp3');
    } catch (_) {
      _actx = null;
    }
  }

  function _loadBuffer(key, url) {
    if (!_actx || typeof fetch !== 'function') return;
    fetch(url)
      .then(r => (r.ok ? r.arrayBuffer() : Promise.reject()))
      .then(ab => _actx.decodeAudioData(ab))
      .then(buf => { _buffers[key] = buf; })
      .catch(() => {});
  }

  function _unlockContext() {
    _initPoolsAndBuffers();
    if (_actx && _actx.state === 'suspended') {
      _actx.resume().catch(() => {});
    }
  }

  function _playWebBuffer(buf, gainVal) {
    if (!_actx || !buf) return false;
    try {
      if (_actx.state === 'suspended') _actx.resume().catch(() => {});
      const src = _actx.createBufferSource();
      const gain = _actx.createGain();
      src.buffer = buf;
      gain.gain.value = gainVal;
      src.connect(gain);
      gain.connect(_actx.destination);
      src.start(0);
      return true;
    } catch (_) {
      return false;
    }
  }

  return {
    muted: false,
    playBgm() {
      _unlockContext();
      if (this.muted) return;
      bgm.loop = true;
      bgm.volume = 0.65;
      bgm.currentTime = 0;
      bgm.play().catch(e => console.warn('BGM无法自动播放:', e));
    },
    pauseBgm() {
      bgm.pause();
    },
    resumeBgm() {
      _unlockContext();
      if (this.muted) return;
      bgm.play().catch(() => {});
    },
    stopBgm() {
      bgm.pause();
      bgm.currentTime = 0;
    },
    playHit() {
      if (this.muted) return;
      const now = performance.now();
      // 26ms 微节流：同帧双轨共鸣/闪电链同时命中多怪时合并为 1 声清脆打击音，杜绝破音与通道拥塞
      if (now - _lastHitAt < 26) return;
      _lastHitAt = now;

      _initPoolsAndBuffers();
      if (_playWebBuffer(_buffers.hit, 0.72)) return;

      const s = _hitPool[_hitIdx];
      _hitIdx = (_hitIdx + 1) % _hitPool.length;
      if (s) {
        try { s.currentTime = 0; } catch (_) {}
        s.play().catch(() => {});
      }
    },
    playMiss() {
      if (this.muted) return;
      const now = performance.now();
      if (now - _lastMissAt < 45) return;
      _lastMissAt = now;

      _initPoolsAndBuffers();
      if (_playWebBuffer(_buffers.miss, 0.82)) return;

      const s = _missPool[_missIdx];
      _missIdx = (_missIdx + 1) % _missPool.length;
      if (s) {
        try { s.currentTime = 0; } catch (_) {}
        s.play().catch(() => {});
      }
    }
  };
})();

class Game {
  constructor(canvas) {
    this.canvas = canvas;
    // alpha: false 启用不透明帧缓冲硬件合成加速，省去浏览器每帧全屏透明通道混合
    this.ctx = canvas.getContext('2d', { alpha: false }) || canvas.getContext('2d');
    this.canvas.style.touchAction = 'none';

    this.cw = 960;
    this.ch = 540;
    this.dpr = 1;
    this._dprScaleCap = 2.0;
    this._cachedRect = { left: 0, top: 0, right: 960, bottom: 540, width: 960, height: 540 };

    // 帧耗时自适应监控：若低端设备后期持续掉帧，自动平滑微调 DPR 像素负载以保住 60fps 流畅手感
    this._slowFrameStreak = 0;

    this.airY = 195;
    this.groundY = 395;
    this.judgeX = 160;

    this.bgKey = 'bg1';
    this._bgScroll = 0;
    this._bgStripCanvas = null;
    this._bgStripKey = '';
    this._bgTileW = 960;

    // 复用布局与状态传输对象，消除每帧字面量对象分配
    this._trackStateObj = {
      cw: 960, ch: 540, airY: 195, groundY: 395, judgeX: 160,
      tapFlashes: null, feverActive: false, scrollOffset: 0, hitRangeBonus: 0,
    };
    this._hudStateObj = {
      cw: 960, ch: 540, score: 0, combo: 0, hp: 3, maxHp: 3,
      shield: 0, maxShield: 0, feverRatio: 0, feverActive: false,
      feverMult: 1.5, speedMult: 1.0, boss: null, activeBuffs: null,
    };

    this.player = new Player(canvas, 'player1');
    this.monsters = [];
    this.boss = null;

    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.perfectCount = 0;
    this.greatCount = 0;
    this.bossKillCount = 0;

    this._spawnTimer = 0;
    this._spawnInterval = 1060;
    this._patternQueue = [];
    this._lastSpawnLane = 'bottom';

    this._bossTimer = 0;
    this._bossInterval = 26000;
    this._diffTimer = 0;
    this._speedMultiplier = 1.0;

    this.fever = 0;
    this.feverActive = false;
    this._feverTimer = 0;
    this._feverCurrentMaxDuration = 8000;
    this._feverSparkTimer = 0;

    this._tapFlashes = { top: 0, bottom: 0 };
    this._inputCooldown = 0;

    this._running = false;
    this._paused = false;
    this._manualPaused = false;
    this._lastTime = 0;
    this._rafId = null;

    this.stats = this._getDefaultStats();
    this._resize();

    this.canvas.addEventListener('pointerdown', e => this._onPointerDown(e));
    this.canvas.addEventListener('contextmenu', e => e.preventDefault());
    window.addEventListener('keydown', e => this._onKeyDown(e));
    window.addEventListener('scroll', () => this._refreshCachedRect(), { passive: true });
  }

  _refreshCachedRect() {
    if (this.canvas && typeof this.canvas.getBoundingClientRect === 'function') {
      this._cachedRect = this.canvas.getBoundingClientRect();
    }
  }

  _getDefaultStats() {
    return {
      clickDamage: 1,
      bossHitScoreBonus: 0,
      comboDamage: false,
      comboBladeStacks: 0,
      critChance: 0,
      critMult: 2.2,
      execute: 0,
      executeBounty: 0,

      hitRangeBonus: 0,
      perfectWindowBonus: 0,
      perfectPitchLv: 0,
      trueSight: false,
      slowResist: 1.0,
      bossTimeBonus: 0,

      chainLightning: 0,
      dualResonance: 0,
      elfinLevel: 0,
      elfinShotTimer: 0,
      elfinSaveCooldown: 10000,
      elfinSaveTimer: 0,

      scoreMultiplier: 1.0,
      feverGainBonus: 0,
      feverDurationBonus: 0,
      feverMultBonus: 0,
      feverBossDmg: 0,
      finaleShockwaveLv: 0,

      shield: 0,
      maxShield: 0,
      hasShieldRegen: false,
      shieldCooldown: 22000,
      shieldTimer: 0,

      rhythmSustainLv: 0,
      sustainComboStep: 35,
      nextSustainCombo: 35,
    };
  }

  _getLayout() {
    return {
      cw: this.cw,
      ch: this.ch,
      airY: this.airY,
      groundY: this.groundY,
      judgeX: this.judgeX,
    };
  }

  _getActiveFeverScoreMult() {
    if (!this.feverActive) return 1.0;
    return 1.5 + (this.stats.feverMultBonus || 0);
  }

  _getComboScoreMult() {
    if (!this.stats.comboDamage || !this.stats.comboBladeStacks) return 1.0;
    const tiers = Math.min(10, Math.floor(this.combo / 10));
    return 1.0 + tiers * 0.06 * this.stats.comboBladeStacks;
  }

  _incrementCombo(add = 1) {
    this.combo += add;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;

    if (this.stats.rhythmSustainLv > 0 && this.combo >= this.stats.nextSustainCombo) {
      const step = this.stats.sustainComboStep || 35;
      this.stats.nextSustainCombo = (Math.floor(this.combo / step) + 1) * step;

      if (this.player.hp < this.player.maxHp) {
        this.player.hp = Math.min(this.player.maxHp, this.player.hp + 1);
        UI.spawnComboAnim(this.player.x + 30, this.player.y - 54, '🩹 律动回血 +1♥', '#ff5ca8', 1.15);
      } else {
        const overflowPts = this.stats.rhythmSustainLv >= 2 ? 600 : 400;
        this.score += overflowPts;
        this._addFever(20);
        UI.spawnComboAnim(this.player.x + 40, this.player.y - 54, `💖 满血溢彩 +${overflowPts}`, '#ffd700', 1.12);
      }
    }
  }

  _resetCombo() {
    this.combo = 0;
    if (this.stats.rhythmSustainLv > 0) {
      this.stats.nextSustainCombo = this.stats.sustainComboStep || 35;
    }
  }

  _triggerStageShockwave(reasonLabel = '💥 终幕爆音!!') {
    if (!this.stats.finaleShockwaveLv || this.stats.finaleShockwaveLv <= 0) return;

    Effects.spawnShockwave(this.judgeX, this.ch / 2, Math.max(this.cw, this.ch) * 1.15, '#ffd700');
    Effects.shake(11, 320);
    UI.spawnComboAnim(this.cw / 2, this.ch * 0.36, reasonLabel, '#ffd700', 1.28);

    const feverMult = this._getActiveFeverScoreMult();
    const comboMult = this._getComboScoreMult();

    for (let i = 0; i < this.monsters.length; i++) {
      const m = this.monsters[i];
      if (!m.dead && m.x <= this.cw + 24) {
        m.hit(true);
        this.perfectCount++;
        this._incrementCombo(1);
        const basePts = m.type === 'cloud' ? 150 : 100;
        this.score += Math.round(basePts * 1.25 * this.stats.scoreMultiplier * comboMult * feverMult);
      }
    }

    if (this.boss && !this.boss.dead && !this.boss._entering) {
      const pct = this.stats.finaleShockwaveLv >= 2 ? 0.30 : 0.18;
      const sonicDmg = Math.max(3, Math.round(this.boss.maxHp * pct));
      this.boss.takeDamage(sonicDmg, this.stats.execute);
      UI.spawnComboAnim(this.boss.x, this.boss.y - 60, `💥 音爆 -${sonicDmg}!`, '#ff2a85', 1.2);
      this._resolveBossKilledIfNeeded();
    }
  }

  start() {
    if (this._rafId) cancelAnimationFrame(this._rafId);

    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.perfectCount = 0;
    this.greatCount = 0;
    this.bossKillCount = 0;

    this.monsters.length = 0;
    this.boss = null;
    this._patternQueue.length = 0;

    this._spawnTimer = 360;
    this._spawnInterval = 1060;
    this._bossTimer = 0;
    this._diffTimer = 0;
    this._speedMultiplier = 1.0;
    this._slowFrameStreak = 0;
    this._dprScaleCap = 2.0;
    this._playDurationMs = 0;

    this.fever = 0;
    this.feverActive = false;
    this._feverTimer = 0;
    this._feverCurrentMaxDuration = 8000;
    this._tapFlashes.top = 0;
    this._tapFlashes.bottom = 0;
    this._inputCooldown = 180;
    this._bgScroll = 0;

    this.bgKey = AssetLoader.getRandomBackgroundKey(this.bgKey);
    this._bgStripKey = '';

    this.stats = this._getDefaultStats();
    if (typeof BuffSystem !== 'undefined') BuffSystem.reset();

    const validPlayers = AssetLoader.getValidPlayers();
    const selectedCharId = window.selectedPlayerKey || validPlayers[0] || 'player1';
    this.player = new Player(this.canvas, selectedCharId, this._getLayout());
    this._resize();

    Effects.clear();
    UI.clear();

    this._running = true;
    this._paused = false;
    this._manualPaused = false;
    this._lastTime = performance.now();

    AudioSys.playBgm();
    this._loop(this._lastTime);
  }

  stop() {
    this._running = false;
    this._paused = false;
    this._manualPaused = false;
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    AudioSys.stopBgm();
  }

  setManualPause(paused) {
    if (!this._running) return;
    const buffModal = document.getElementById('buff-modal');
    if (buffModal && buffModal.classList.contains('active')) return;

    this._manualPaused = paused;
    this._paused = paused;
    if (paused) {
      AudioSys.pauseBgm();
    } else {
      this._inputCooldown = 220;
      this._lastTime = performance.now();
      this._refreshCachedRect();
      AudioSys.resumeBgm();
    }
    if (this.onPauseChange) this.onPauseChange(paused);
  }

  togglePause() {
    this.setManualPause(!this._manualPaused);
  }

  getResult() {
    let rank = 'C';
    if (this.score >= 14000 || (this.score >= 8000 && this.maxCombo >= 55)) rank = 'S';
    else if (this.score >= 6000 || this.maxCombo >= 32) rank = 'A';
    else if (this.score >= 2400 || this.maxCombo >= 15) rank = 'B';

    return {
      score: Math.floor(this.score),
      maxCombo: this.maxCombo,
      perfectCount: this.perfectCount,
      greatCount: this.greatCount,
      bossKillCount: this.bossKillCount,
      charId: (this.player && this.player.charId) || window.selectedPlayerKey || 'player1',
      durationSec: Math.max(0, Math.round((this._playDurationMs || 0) / 1000)),
      rank,
    };
  }

  _loop(now) {
    if (!this._running) return;
    const rawDt = now - this._lastTime;
    const dt = Math.min(Math.max(0, rawDt), 50);
    this._lastTime = now;

    if (!this._paused) {
      // 自适应分辨率守护：连续出现 >24ms 慢帧（低于 42fps）时自动降一档 DPR，确保后期高密战斗不卡手
      if (rawDt > 24 && rawDt < 150 && this.dpr > 1.05) {
        this._slowFrameStreak++;
        if (this._slowFrameStreak >= 22) {
          this._slowFrameStreak = 0;
          this._dprScaleCap = Math.max(1.0, this.dpr - 0.35);
          this._applyCanvasResolution();
        }
      } else if (this._slowFrameStreak > 0) {
        this._slowFrameStreak--;
      }

      this._update(dt);
    }

    this._draw();
    this._rafId = requestAnimationFrame(t => this._loop(t));
  }

  _update(dt) {
    this._playDurationMs = (this._playDurationMs || 0) + dt;
    if (this._inputCooldown > 0) {
      this._inputCooldown = Math.max(0, this._inputCooldown - dt);
    }

    this._bgScroll += dt * 0.16 * this._speedMultiplier * (this.feverActive ? 1.35 : 1);

    this._diffTimer += dt;
    if (this._diffTimer >= 12000) {
      this._diffTimer = 0;
      this._speedMultiplier = Math.min(2.15, this._speedMultiplier + 0.085 * this.stats.slowResist);
      this._spawnInterval = Math.max(470, this._spawnInterval - 62 * this.stats.slowResist);
    }

    if (this.stats.hasShieldRegen && this.stats.maxShield > 0) {
      if (this.stats.shield < this.stats.maxShield) {
        this.stats.shieldTimer += dt;
        if (this.stats.shieldTimer >= this.stats.shieldCooldown) {
          this.stats.shieldTimer = 0;
          this.stats.shield += 1;
          UI.spawnComboAnim(this.player.x + 40, this.player.y - 50, `🛡️ 护盾 ${this.stats.shield}/${this.stats.maxShield}`, '#00f0ff');
        }
      } else {
        this.stats.shieldTimer = 0;
      }
    }

    if (this.stats.elfinLevel > 0) {
      if (this.stats.elfinSaveTimer < this.stats.elfinSaveCooldown) {
        this.stats.elfinSaveTimer = Math.min(this.stats.elfinSaveCooldown, this.stats.elfinSaveTimer + dt);
      }
      if (this.boss && !this.boss.dead && !this.boss._entering) {
        this.stats.elfinShotTimer += dt;
        if (this.stats.elfinShotTimer >= 450) {
          this.stats.elfinShotTimer = 0;
          const elfinPos = this.player.getElfinPos();
          const autoDmg = this.stats.elfinLevel * 2;
          Effects.spawnLightning(elfinPos.x, elfinPos.y, this.boss.x, this.boss.y, '#4ade80');
          this.boss.takeDamage(autoDmg, this.stats.execute);
          this.score += 12 * this.stats.elfinLevel;
          this._resolveBossKilledIfNeeded();
          if (this._paused) return;
        }
      }
    }

    if (this.feverActive) {
      this._feverTimer -= dt;
      this._feverSparkTimer += dt;
      if (this._feverSparkTimer >= 135) {
        this._feverSparkTimer = 0;
        Effects.spawnFeverSpark(this.cw, this.ch);
      }
      this.fever = Math.max(0, (this._feverTimer / Math.max(1, this._feverCurrentMaxDuration)) * 100);
      if (this._feverTimer <= 0) {
        this.feverActive = false;
        this.fever = 0;
      }
    }

    if (this._tapFlashes.top > 0) this._tapFlashes.top = Math.max(0, this._tapFlashes.top - dt);
    if (this._tapFlashes.bottom > 0) this._tapFlashes.bottom = Math.max(0, this._tapFlashes.bottom - dt);

    this.player.update(dt);
    Effects.update(dt);
    UI.update(dt);

    if (!this.boss) {
      this._bossTimer += dt;
      if (this._bossTimer >= this._bossInterval && this._spawnBoss()) {
        this._bossTimer = 0;
      }
    }

    if (!this.boss) {
      if (this._patternQueue.length > 0) {
        this._patternQueue[0].delay -= dt;
        if (this._patternQueue[0].delay <= 0) {
          const note = this._patternQueue.shift();
          this._spawnSingleMonster(note.lane, note.forceType);
        }
      } else {
        this._spawnTimer += dt;
        if (this._spawnTimer >= this._spawnInterval) {
          this._spawnTimer = 0;
          this._enqueueBeatPattern();
        }
      }
    }

    for (let i = 0; i < this.monsters.length; i++) {
      const m = this.monsters[i];
      m.update(dt, this.player.x, this.stats.trueSight);
      if (m.passed && !m._damageDone) {
        m._damageDone = true;

        const elfinReady = this.stats.elfinLevel > 0 && this.stats.elfinSaveTimer >= this.stats.elfinSaveCooldown;
        if (elfinReady) {
          this.stats.elfinSaveTimer = 0;
          const elfinPos = this.player.getElfinPos();
          Effects.spawnLightning(elfinPos.x, elfinPos.y, Math.max(30, m.x), m.y, '#ffd700');
          Effects.spawnHit(Math.max(30, m.x), m.y, '#4ade80', 10);
          this._incrementCombo(1);
          this.score += Math.round(100 * this.stats.scoreMultiplier);
          UI.spawnComboAnim(this.judgeX, m.y - 28, '🧚 精灵拦截!', '#4ade80', 1.1);
          AudioSys.playHit();
        } else if (this.stats.shield > 0) {
          this.stats.shield -= 1;
          UI.spawnComboAnim(this.judgeX, m.y - 24, '🛡️ 护盾免伤!', '#00f0ff');
          this._triggerStageShockwave('💥 破盾音浪!!');
          if (this._paused) return;
        } else {
          this.player.hit();
          this._resetCombo();
          UI.spawnComboAnim(this.judgeX, m.y - 24, 'MISS', '#ff3a5e');
          AudioSys.playMiss();
        }
      }
    }

    if (this.boss) {
      this.boss.update(dt);
      if (this.boss.killed) {
        this._resolveBossKilledIfNeeded();
        if (this._paused) return;
      } else if (this.boss.failed) {
        const bossY = this.boss.y;
        this.boss = null;
        AudioSys.playMiss();
        if (this.stats.shield > 0) {
          this.stats.shield -= 1;
          UI.spawnComboAnim(this.cw / 2, bossY, '⏱️ BOSS超时逃脱 (护盾抵伤)', '#ff9f43', 1.12);
          this._triggerStageShockwave('💥 破盾音浪!!');
        } else {
          this.player.hit();
          this._resetCombo();
          UI.spawnComboAnim(this.cw / 2, bossY, '⏱️ BOSS超时逃脱!', '#ff3a5e', 1.15);
        }
      }
    }

    // 原地压缩清理已死亡小怪，零新数组 GC 分配
    let writeIdx = 0;
    for (let i = 0; i < this.monsters.length; i++) {
      const m = this.monsters[i];
      if (!m.dead) {
        this.monsters[writeIdx++] = m;
      }
    }
    this.monsters.length = writeIdx;

    if (this.player.isDead()) this._gameOver();
  }

  _enqueueBeatPattern() {
    if (this.boss) return;

    const roll = Math.random();
    const firstLane = Math.random() < 0.52
      ? (this._lastSpawnLane === 'top' ? 'bottom' : 'top')
      : this._lastSpawnLane;
    const altLane = firstLane === 'top' ? 'bottom' : 'top';
    const subBeat = Math.max(320, this._spawnInterval * 0.46);

    this._spawnSingleMonster(firstLane);

    if (this._speedMultiplier >= 1.15 && roll < 0.22) {
      this._patternQueue.push({ delay: subBeat, lane: altLane });
      this._patternQueue.push({ delay: subBeat, lane: firstLane });
    } else if (roll < 0.48) {
      this._patternQueue.push({ delay: subBeat, lane: altLane });
    }
  }

  _spawnSingleMonster(preferredLane, forceType = null) {
    let lane = preferredLane || (Math.random() < 0.5 ? 'top' : 'bottom');
    if (this.boss && this.boss.lane === lane) {
      lane = lane === 'top' ? 'bottom' : 'top';
    }

    const minSafeGap = Math.max(115, this.cw * 0.14);
    const laneBlocked = (l) => {
      for (let i = 0; i < this.monsters.length; i++) {
        const m = this.monsters[i];
        if (!m.dead && m.lane === l && m.x > this.cw - minSafeGap) return true;
      }
      return false;
    };

    if (laneBlocked(lane)) {
      const other = lane === 'top' ? 'bottom' : 'top';
      if ((!this.boss || this.boss.lane !== other) && !laneBlocked(other)) {
        lane = other;
      } else {
        return;
      }
    }

    this._lastSpawnLane = lane;

    const isCloud = forceType ? forceType === 'cloud' : (Math.random() < 0.38);
    const baseTravel = isCloud ? 2180 : 2020;
    const travelTimeMs = Math.max(920, baseTravel / this._speedMultiplier);

    const opts = {
      lane,
      canvasW: this.cw,
      canvasH: this.ch,
      airY: this.airY,
      groundY: this.groundY,
      judgeX: this.judgeX,
      travelTimeMs,
    };

    this.monsters.push(isCloud ? new CloudMonster(opts) : new NormalMonster(opts));
  }

  _spawnBoss() {
    if (this.boss) return false;
    const lane = Math.random() < 0.5 ? 'top' : 'bottom';
    this._patternQueue.length = 0;

    const stageHp = Math.floor(14 + 5 * this._speedMultiplier + this.bossKillCount * 7);
    const timeLimit = 15000 + (this.stats.bossTimeBonus || 0);

    this.boss = new BossMonster({
      lane,
      canvasW: this.cw,
      canvasH: this.ch,
      airY: this.airY,
      groundY: this.groundY,
      maxHp: stageHp,
      timeLimit,
    });
    return true;
  }

  _addFever(amount) {
    if (this.feverActive) return;
    const gain = amount * (1 + (this.stats.feverGainBonus || 0));
    this.fever = Math.min(100, this.fever + gain);
    if (this.fever >= 100) {
      this.feverActive = true;
      this._feverCurrentMaxDuration = 8000 + (this.stats.feverDurationBonus || 0);
      this._feverTimer = this._feverCurrentMaxDuration;
      Effects.shake(6, 200);
      UI.spawnComboAnim(this.cw / 2, this.ch * 0.24, '★ FEVER TIME!! ★', '#ffd700', 1.3);
      this._triggerStageShockwave('💥 狂热终幕音浪!!');
    }
  }

  _resolveBossKilledIfNeeded() {
    if (!this.boss || !this.boss.killed || this.boss._rewardHandled) return;
    const dyingBoss = this.boss;
    dyingBoss._rewardHandled = true;
    this.boss = null;
    this._bossTimer = 0;

    const wasExecuted = !!dyingBoss.executed;
    const bossX = dyingBoss.x || this.cw * 0.68;
    const bossY = dyingBoss.y || this.ch / 2;

    this.bossKillCount += 1;
    if (!Array.isArray(this._bossKillTimes)) this._bossKillTimes = [];
    this._bossKillTimes.push(Math.round((this._playDurationMs || 0) / 1000));
    const feverMult = this._getActiveFeverScoreMult();
    let bonus = Math.floor((600 + this.combo * 12) * feverMult);

    if (wasExecuted && this.stats.executeBounty > 0) {
      bonus += this.stats.executeBounty;
      UI.spawnComboAnim(bossX, bossY - 48, `☠️ 终曲处决 +${this.stats.executeBounty}!`, '#ff4d6d', 1.2);
    }

    for (let i = 0; i < this.monsters.length; i++) {
      const m = this.monsters[i];
      if (!m.dead) {
        Effects.spawnHit(m.x, m.y, '#ffd700', 6);
        m.dead = true;
      }
    }
    this.monsters.length = 0;
    this._patternQueue.length = 0;

    this.score += bonus;
    this._incrementCombo(5);
    this._addFever(35);

    UI.spawnComboAnim(this.cw / 2, this.ch / 2 - 30, `★ BOSS CLEAR +${bonus} ★`, '#ffd700', 1.25);

    this.bgKey = AssetLoader.getRandomBackgroundKey(this.bgKey);

    if (typeof BuffSystem !== 'undefined') {
      this._paused = true;
      this._manualPaused = false;
      const pauseModal = document.getElementById('pause-modal');
      if (pauseModal) pauseModal.classList.remove('active');

      BuffSystem.showRandomBuffs(this, (pickedBuff) => {
        this._paused = false;
        this._inputCooldown = 280;
        this._spawnTimer = 200;
        this._lastTime = performance.now();
        this._refreshCachedRect();
        if (pickedBuff) {
          UI.spawnComboAnim(this.cw / 2, this.ch * 0.32, `${pickedBuff.icon} ${pickedBuff.name} 激活!`, '#00f0ff', 1.15);
        }
      });
    }
  }

  _onBossKilled() {
    this._resolveBossKilledIfNeeded();
  }

  _findClosestInLane(lane, maxFront = Infinity, minBack = -Infinity, exclude = null) {
    let best = null;
    let bestX = Infinity;
    for (let i = 0; i < this.monsters.length; i++) {
      const m = this.monsters[i];
      if (!m.dead && m !== exclude && (!lane || m.lane === lane) && m.x <= maxFront && m.x >= minBack && m.x < bestX) {
        best = m;
        bestX = m.x;
      }
    }
    return best;
  }

  _tryDualResonance(sourceLane, outerFront, outerBack) {
    if (!this.stats.dualResonance || this.stats.dualResonance <= 0) return;
    const otherLane = sourceLane === 'top' ? 'bottom' : 'top';
    const otherTarget = this._findClosestInLane(otherLane, this.judgeX + outerFront, outerBack);

    if (otherTarget && Math.random() < this.stats.dualResonance) {
      const srcY = sourceLane === 'top' ? this.airY : this.groundY;
      Effects.spawnLightning(this.judgeX, srcY, otherTarget.x, otherTarget.y, '#2dd4bf');
      otherTarget.hit(true);
      this.perfectCount++;
      this._incrementCombo(1);

      const feverMult = this._getActiveFeverScoreMult();
      const comboMult = this._getComboScoreMult();
      const basePts = otherTarget.type === 'cloud' ? 150 : 100;
      this.score += Math.round(basePts * 1.25 * this.stats.scoreMultiplier * comboMult * feverMult);
      this._addFever(4.5);
      UI.spawnComboAnim(otherTarget.x, otherTarget.y - 34, '🎶 共鸣 PERFECT!', '#2dd4bf', 1.05);
    }
  }

  _triggerLaneAction(lane) {
    if (!this._running || this._paused || this._inputCooldown > 0) return;

    this._tapFlashes[lane] = 180;
    const laneY = lane === 'top' ? this.airY : this.groundY;

    const outerFront = Math.max(105, this.cw * 0.13) + this.stats.hitRangeBonus;
    const outerBack = this.player.x - 42;
    const perfectWindow = Math.max(54, this.cw * 0.062) + (this.stats.perfectWindowBonus || 0);

    // O(N) 零数组分配线性查找最靠前目标小怪
    const closestMonster = this._findClosestInLane(lane, this.judgeX + outerFront, outerBack);
    const canHitMonster = !!closestMonster;
    const isBossVulnerable = !!(this.boss && !this.boss.dead && !this.boss._entering && this.boss.isInLane(lane));

    const feverMult = this._getActiveFeverScoreMult();
    const comboMult = this._getComboScoreMult();

    if (canHitMonster) {
      this.player.attack(lane);

      const distToJudge = Math.abs(closestMonster.x - this.judgeX);
      const isPerfect = distToJudge <= perfectWindow;
      const isCloud = closestMonster.type === 'cloud';

      closestMonster.hit(isPerfect);
      this._incrementCombo(1);

      let basePts = isCloud ? 150 : 100;
      if (isCloud && this.stats.trueSight) {
        basePts = Math.round(basePts * 1.6);
      }

      let gradeMult = isPerfect ? 1.25 : 1.0;
      let feverGain = isPerfect ? 5.5 : 3.5;

      if (isCloud && this.stats.trueSight) {
        feverGain *= 2.0;
      }

      if (isPerfect && this.stats.perfectPitchLv > 0) {
        gradeMult += 0.45 * this.stats.perfectPitchLv;
        feverGain += 2.5 * this.stats.perfectPitchLv;
      }

      let isNoteCrit = false;
      if (isPerfect && this.stats.critChance > 0 && Math.random() < this.stats.critChance) {
        isNoteCrit = true;
        gradeMult *= 2.0;
      }

      if (isPerfect) {
        this.perfectCount++;
        const label = isNoteCrit ? '💥 暴击 PERFECT!!' : 'PERFECT!!';
        const color = isNoteCrit ? '#ff2a85' : '#ffd700';
        UI.spawnComboAnim(this.judgeX + 20, laneY - 36, label, color, isNoteCrit ? 1.2 : 1.12);
      } else {
        this.greatCount++;
        UI.spawnComboAnim(
          this.judgeX + 18,
          laneY - 34,
          'GREAT!',
          lane === 'top' ? '#00f0ff' : '#ff5ca8',
          0.96
        );
      }

      this.score += Math.round(basePts * gradeMult * this.stats.scoreMultiplier * comboMult * feverMult);
      this._addFever(feverGain);
      AudioSys.playHit();

      this._tryDualResonance(lane, outerFront, outerBack);

      if (this.stats.chainLightning > 0 && Math.random() < this.stats.chainLightning) {
        const m2 = this._findClosestInLane(null, this.cw - 16, -Infinity, closestMonster);
        if (m2) {
          Effects.spawnLightning(closestMonster.x, closestMonster.y, m2.x, m2.y, '#c47dff');
          m2.hit(true);
          this._incrementCombo(1);
          this.score += Math.round(125 * this.stats.scoreMultiplier * comboMult * feverMult);
          UI.spawnComboAnim(m2.x, m2.y - 30, '⚡ 电音连锁!', '#c47dff', 1.06);
        }
      }
    }

    if (!this._paused && this.boss && !this.boss.dead && !this.boss._entering && this.boss.isInLane(lane)) {
      this.player.bossHit(lane);

      let dmg = this.stats.clickDamage;

      if (this.stats.comboDamage && this.stats.comboBladeStacks > 0) {
        dmg += Math.min(4, Math.floor(this.combo / 15)) * this.stats.comboBladeStacks;
      }

      if (this.stats.perfectPitchLv > 0) {
        const totalJudged = this.perfectCount + this.greatCount;
        const pRate = totalJudged < 3 ? 1.0 : (this.perfectCount / totalJudged);
        if (pRate >= 0.55) {
          dmg += 2 * this.stats.perfectPitchLv;
        }
      }

      if (this.feverActive && this.stats.feverBossDmg > 0) {
        dmg += this.stats.feverBossDmg;
      }

      const isCrit = this.stats.critChance > 0 && Math.random() < this.stats.critChance;
      if (isCrit) {
        dmg = Math.max(2, Math.round(dmg * (this.stats.critMult || 2.2)));
      }

      const bossX = this.boss.x;
      const bossY = this.boss.y;
      this.boss.takeDamage(dmg, this.stats.execute);

      const hitPts = 15 + (this.stats.bossHitScoreBonus || 0);
      this.score += Math.round(hitPts * comboMult * feverMult);
      this._incrementCombo(1);
      AudioSys.playHit();

      if (!canHitMonster) {
        this._tryDualResonance(lane, outerFront, outerBack);
      }

      if (isCrit) {
        UI.spawnComboAnim(bossX + (Math.random() - 0.5) * 44, bossY - 56, `💥 暴击 -${dmg}!`, '#ff2a85', 1.15);
      } else if (dmg > 1) {
        UI.spawnComboAnim(bossX + (Math.random() - 0.5) * 36, bossY - 46, `-${dmg}`, '#00f0ff', 0.9);
      }

      if (this.boss && this.boss.killed) {
        this._resolveBossKilledIfNeeded();
        return;
      }

      this._addFever(1.4);
      this._resolveBossKilledIfNeeded();
    } else if (!canHitMonster && !isBossVulnerable) {
      this.player.attack(lane);
    }
  }

  _handleTap(clientX, clientY) {
    if (!this._running || this._paused || this._inputCooldown > 0) return;

    // 直接使用缓存的包围盒，不在点击热路径调用 getBoundingClientRect()，消除同步布局回流输入延迟
    const rect = this._cachedRect;
    let ly;
    if (window.OrientationSys && typeof window.OrientationSys.clientToLandscape === 'function') {
      const pt = window.OrientationSys.clientToLandscape(clientX, clientY, rect);
      ly = pt.y;
    } else {
      ly = ((clientY - rect.top) / Math.max(1, rect.height)) * this.ch;
    }

    const splitY = (this.airY + this.groundY) / 2;
    const lane = ly < splitY ? 'top' : 'bottom';
    this._triggerLaneAction(lane);
  }

  /**
   * 离屏一次性烘焙【正图 + 水平镜像无缝拼接 + 暗紫舞台对比滤镜】长卷贴图
   * 每帧绘制时只需 1~2 次 1:1 极速拷贝，省去逐帧大图缩放、负向 scale(-1,1) 与全屏渐变透明叠加
   */
  _ensureBakedBackground(cw, ch) {
    const bg = AssetLoader.get(this.bgKey);
    const iw = bg.naturalWidth || bg.width || 0;
    const ih = bg.naturalHeight || bg.height || 0;
    if (!iw || !ih) return false;

    const stripKey = `${this.bgKey}_${cw}_${ch}`;
    if (this._bgStripCanvas && this._bgStripKey === stripKey) return true;

    const scale = Math.max(cw / iw, ch / ih);
    const dw = Math.ceil(iw * scale);
    const dh = Math.ceil(ih * scale);
    const dy = Math.round((ch - dh) / 2);

    const strip = document.createElement('canvas');
    strip.width = dw * 2;
    strip.height = ch;
    const sctx = strip.getContext('2d', { alpha: false }) || strip.getContext('2d');

    // 左半幅：正向绘制
    sctx.drawImage(bg, 0, dy, dw, dh);

    // 右半幅：镜像无缝拼接
    sctx.save();
    sctx.translate(dw * 2, 0);
    sctx.scale(-1, 1);
    sctx.drawImage(bg, 0, dy, dw, dh);
    sctx.restore();

    // 预烘焙舞台暗紫霓虹对比滤镜（避免每帧在主画布做全屏渐变 alpha overdraw）
    const overlay = sctx.createLinearGradient(0, 0, 0, ch);
    overlay.addColorStop(0, 'rgba(12, 6, 28, 0.52)');
    overlay.addColorStop(0.5, 'rgba(16, 8, 34, 0.30)');
    overlay.addColorStop(1, 'rgba(10, 5, 24, 0.56)');
    sctx.fillStyle = overlay;
    sctx.fillRect(0, 0, dw * 2, ch);

    this._bgStripCanvas = strip;
    this._bgStripKey = stripKey;
    this._bgTileW = dw * 2;
    return true;
  }

  _drawBackground(ctx, cw, ch) {
    if (this._ensureBakedBackground(cw, ch)) {
      const stripW = this._bgTileW;
      const offset = this._bgScroll % stripW;
      const firstX = -offset;
      ctx.drawImage(this._bgStripCanvas, firstX, 0);
      if (firstX + stripW < cw) {
        ctx.drawImage(this._bgStripCanvas, firstX + stripW, 0);
      }
      return;
    }

    ctx.fillStyle = '#0b0618';
    ctx.fillRect(0, 0, cw, ch);
  }

  _draw() {
    const ctx = this.ctx;
    const cw = this.cw;
    const ch = this.ch;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const shake = Effects.getShakeOffset();
    if (shake.x !== 0 || shake.y !== 0) {
      ctx.translate(shake.x, shake.y);
    }

    this._drawBackground(ctx, cw, ch);

    const ts = this._trackStateObj;
    ts.cw = cw;
    ts.ch = ch;
    ts.airY = this.airY;
    ts.groundY = this.groundY;
    ts.judgeX = this.judgeX;
    ts.tapFlashes = this._tapFlashes;
    ts.feverActive = this.feverActive;
    ts.scrollOffset = this._bgScroll;
    ts.hitRangeBonus = this.stats.hitRangeBonus;
    UI.drawStageTracks(ctx, ts);

    Effects.draw(ctx);
    for (let i = 0; i < this.monsters.length; i++) {
      this.monsters[i].draw(ctx);
    }
    if (this.boss) this.boss.draw(ctx);

    const elfinReady = this.stats.elfinLevel > 0 && this.stats.elfinSaveTimer >= this.stats.elfinSaveCooldown;
    this.player.draw(ctx, {
      elfinLevel: this.stats.elfinLevel,
      elfinReady,
    });

    const hs = this._hudStateObj;
    hs.cw = cw;
    hs.ch = ch;
    hs.score = this.score;
    hs.combo = this.combo;
    hs.hp = this.player.hp;
    hs.maxHp = this.player.maxHp;
    hs.shield = this.stats.shield;
    hs.maxShield = this.stats.maxShield;
    hs.feverRatio = this.fever / 100;
    hs.feverActive = this.feverActive;
    hs.feverMult = 1.5 + (this.stats.feverMultBonus || 0);
    hs.speedMult = this._speedMultiplier;
    hs.boss = this.boss;
    hs.activeBuffs = (typeof BuffSystem !== 'undefined' && BuffSystem.getActiveSummary)
      ? BuffSystem.getActiveSummary()
      : null;

    UI.draw(ctx, hs);

    ctx.restore();
  }

  _applyCanvasResolution() {
    const rawDpr = window.devicePixelRatio || 1;
    // 智能像素预算：将物理渲染像素总量控制在 ~210 万（约 1080p 原生满载）以内，避免 2K/3x 视网膜屏后期填充率过载
    const maxBudgetDpr = Math.sqrt(2100000 / Math.max(1, this.cw * this.ch));
    this.dpr = Math.max(1, Math.min(rawDpr, this._dprScaleCap, maxBudgetDpr, 2));

    this.canvas.width = Math.round(this.cw * this.dpr);
    this.canvas.height = Math.round(this.ch * this.dpr);
  }

  _resize() {
    const vw = window.OrientationSys ? window.OrientationSys.width : Math.max(window.innerWidth, window.innerHeight);
    const vh = window.OrientationSys ? window.OrientationSys.height : Math.min(window.innerWidth, window.innerHeight);

    this.cw = Math.max(320, vw);
    this.ch = Math.max(240, vh);
    this._applyCanvasResolution();
    this._refreshCachedRect();

    this.airY = this.ch * 0.37;
    this.groundY = this.ch * 0.73;

    if (this.player) {
      this.player.syncLayout(this.canvas, {
        cw: this.cw,
        ch: this.ch,
        airY: this.airY,
        groundY: this.groundY,
      });
      this.judgeX = this.player.x + this.player.w * 0.78;
    } else {
      this.judgeX = 160;
    }

    const layoutOpts = {
      canvasW: this.cw,
      canvasH: this.ch,
      airY: this.airY,
      groundY: this.groundY,
      judgeX: this.judgeX,
    };

    if (this.monsters) {
      for (let i = 0; i < this.monsters.length; i++) {
        const m = this.monsters[i];
        if (typeof m.syncLayout === 'function') m.syncLayout(layoutOpts, false);
      }
    }
    if (this.boss && typeof this.boss.syncLayout === 'function') {
      this.boss.syncLayout(layoutOpts, false);
    }
  }

  _gameOver() {
    this._running = false;
    AudioSys.stopBgm();
    if (this.onGameOver) this.onGameOver();
  }

  _onPointerDown(e) {
    if (!this._running || this._paused) return;
    e.preventDefault();
    if (e.pointerType === 'mouse' && e.button === 2) {
      this._triggerLaneAction('bottom');
      return;
    }
    this._handleTap(e.clientX, e.clientY);
  }

  _onKeyDown(e) {
    if (!this._running) return;
    if (e.repeat) return;

    if (e.code === 'Escape' || e.code === 'KeyP') {
      e.preventDefault();
      this.togglePause();
      return;
    }

    if (this._paused) return;

    if (e.code === 'ArrowUp' || e.code === 'KeyW' || e.code === 'KeyD' || e.code === 'KeyF') {
      e.preventDefault();
      this._triggerLaneAction('top');
    } else if (e.code === 'ArrowDown' || e.code === 'KeyS' || e.code === 'KeyJ' || e.code === 'KeyK') {
      e.preventDefault();
      this._triggerLaneAction('bottom');
    }
  }
}
