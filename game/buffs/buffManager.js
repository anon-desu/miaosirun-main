/**
 * buffs/buffManager.js
 * 喵斯快跑风格肉鸽 Buff 系统（深度平衡重制版 · 17 项流派 Buff）：
 * 1. 修复旧版数值失衡问题：
 *    - 修复单次点伤暴涨 4 倍、50% 半血秒 Boss、80%×3.5倍暴击溢出、无限挂机叠护盾、无限减速锁死难度等不合理设计
 *    - 让原本“仅打 Boss 生效、平时 90% 时间白板”的 Buff 在常规音游打怪阶段也拥有联动收益
 * 2. 新增 6 项契合喵斯快跑音游核心机制的特色 Buff：
 *    - 【真视音镜】看破幽灵怪隐身 + 额外赏金
 *    - 【绝对音感】奖励 PERFECT 精准卡点 + 高准度增伤
 *    - 【双轨共鸣】上下双轨音波联动震碎另一轨怪物
 *    - 【节拍精灵】仿喵斯精灵伴飞自动攻击 Boss + 定期自动救场拦怪不断连
 *    - 【律动回响】达成连击里程碑自动回血，满血转化为溢彩高分与 Fever
 *    - 【终幕爆音】开启 Fever 或破盾时释放全屏音浪秒杀小怪并重创 Boss
 * 3. 保留并强化防误触机制 + 每轮赠送 1 次免费【换一批】重随机遇：
 *    - 弹窗 520ms 狂点缓冲锁 -> 点击一次发光选中 -> 再次点击同一张发光卡片确认
 */

const BuffSystem = (() => {
  const RARITY_META = {
    rare:   { label: '稀有 RARE',   color: '#38bdf8' },
    epic:   { label: '史诗 EPIC',   color: '#d946ef' },
    legend: { label: '传说 LEGEND', color: '#ffd700' },
  };

  const allBuffs = [
    /* ═══════════ A. 核心输出与连击流（兼顾常规音符与 Boss 攻坚） ═══════════ */
    {
      id: 'dmg_up',
      icon: '⚙️',
      name: '强音重击',
      tag: '重拍攻坚',
      rarity: 'rare',
      color: '#ff4d8d',
      maxLv: 4,
      getDesc: (nextLv) => `Boss 每次点击伤害 +1（累计 +${nextLv}），且连打 Boss 每次命中额外 +${nextLv * 18} 得分`,
      apply: (game) => {
        game.stats.clickDamage += 1;
        game.stats.bossHitScoreBonus = (game.stats.bossHitScoreBonus || 0) + 18;
      }
    },
    {
      id: 'combo_blade',
      icon: '⚔️',
      name: '连击音刃',
      tag: '连击增幅',
      rarity: 'epic',
      color: '#00f0ff',
      maxLv: 3,
      getDesc: (nextLv) => `每 10 连击全场得分 +${6 * nextLv}%（上限 +${60 * nextLv}%），且每 15 连击对 Boss 附加 +${nextLv} 点伤`,
      apply: (game) => {
        game.stats.comboDamage = true;
        game.stats.comboBladeStacks = (game.stats.comboBladeStacks || 0) + 1;
      }
    },
    {
      id: 'critical_strike',
      icon: '🎲',
      name: '致命重音',
      tag: '暴击音符',
      rarity: 'epic',
      color: '#ff2a85',
      maxLv: 3,
      getDesc: (nextLv) => `暴击率升至 ${nextLv * 20}%：Boss 触发 2.2 倍暴击伤害，且 PERFECT 音符有同等概率暴击获双倍分！`,
      apply: (game) => {
        game.stats.critChance = Math.min(0.60, (game.stats.critChance || 0) + 0.20);
        game.stats.critMult = 2.2;
      }
    },
    {
      id: 'execute',
      icon: '☠️',
      name: '终曲处决',
      tag: '斩杀赏金',
      rarity: 'legend',
      color: '#ff4d6d',
      maxLv: 2,
      getDesc: (nextLv) => {
        const pct = nextLv === 1 ? 18 : 30;
        const bounty = nextLv === 1 ? 500 : 1000;
        return `Boss 血量低于 ${pct}% 时直接华丽处决，并额外爆出 +${bounty} 处决赏金！`;
      },
      apply: (game, nextLv) => {
        game.stats.execute = nextLv === 1 ? 0.18 : 0.30;
        game.stats.executeBounty = nextLv === 1 ? 500 : 1000;
      }
    },

    /* ═══════════ B. 音游精准判定与机制对策流 ═══════════ */
    {
      id: 'perfect_pitch',
      icon: '🎯',
      name: '绝对音感',
      tag: '精准流核心',
      rarity: 'epic',
      color: '#ffd700',
      maxLv: 3,
      getDesc: (nextLv) => `PERFECT 得分额外 +${45 * nextLv}%、Fever 充能 +${(2.5 * nextLv).toFixed(1)}；PERFECT 率 ≥55% 时 Boss 点伤 +${2 * nextLv}`,
      apply: (game) => {
        game.stats.perfectPitchLv = (game.stats.perfectPitchLv || 0) + 1;
      }
    },
    {
      id: 'true_sight',
      icon: '👁️',
      name: '真视音镜',
      tag: '幽灵克星',
      rarity: 'rare',
      color: '#c084fc',
      maxLv: 1,
      getDesc: () => '彻底看破云雾幽灵怪隐身（全程高亮金环显形），且击破幽灵怪得分 +60%、Fever 充能翻倍！',
      apply: (game) => {
        game.stats.trueSight = true;
      }
    },
    {
      id: 'magnetic_field',
      icon: '🌀',
      name: '全息判定圈',
      tag: '判定扩张',
      rarity: 'rare',
      color: '#38bdf8',
      maxLv: 3,
      getDesc: (nextLv) => `双轨判定圈攻击半径扩大 +${34 * nextLv}px，PERFECT 完美判定窗口同步放宽 +${22 * nextLv}px`,
      apply: (game) => {
        game.stats.hitRangeBonus += 34;
        game.stats.perfectWindowBonus = (game.stats.perfectWindowBonus || 0) + 22;
      }
    },
    {
      id: 'time_slow',
      icon: '⏳',
      name: '慢板律动',
      tag: '节奏从容',
      rarity: 'rare',
      color: '#7bf1a8',
      maxLv: 2,
      getDesc: (nextLv) => `当前音符移速降低 10%、后续提速放缓 20%，且 Boss 战倒计时延长 +${nextLv * 2}.0 秒`,
      apply: (game) => {
        game._speedMultiplier = Math.max(0.95, game._speedMultiplier * 0.90);
        game.stats.slowResist *= 0.80;
        game.stats.bossTimeBonus = (game.stats.bossTimeBonus || 0) + 2000;
        if (game.boss && !game.boss.dead) {
          game.boss.timeLimit += 2000;
        }
      }
    },

    /* ═══════════ C. 双轨联动清场与喵斯精灵助战 ═══════════ */
    {
      id: 'chain_lightning',
      icon: '⚡',
      name: '电音连锁',
      tag: '跨轨闪电',
      rarity: 'epic',
      color: '#c47dff',
      maxLv: 3,
      getDesc: (nextLv) => {
        const pct = [30, 55, 80][nextLv - 1] || 80;
        return `命中音符怪时有 ${pct}% 概率劈出跨轨闪电链，自动秒杀场上最近另一只怪并 +1 连击`;
      },
      apply: (game, nextLv) => {
        game.stats.chainLightning = [0.30, 0.55, 0.80][nextLv - 1] || 0.80;
      }
    },
    {
      id: 'dual_resonance',
      icon: '🎶',
      name: '双轨共鸣',
      tag: '双轨震波',
      rarity: 'epic',
      color: '#2dd4bf',
      maxLv: 3,
      getDesc: (nextLv) => {
        const pct = [35, 68, 100][nextLv - 1] || 100;
        return `攻击任意轨道或 Boss 时，${pct}% 概率同步震碎另一轨道判定圈内的音符怪（计为 PERFECT）`;
      },
      apply: (game, nextLv) => {
        game.stats.dualResonance = [0.35, 0.68, 1.0][nextLv - 1] || 1.0;
      }
    },
    {
      id: 'beat_elfin',
      icon: '🧚',
      name: '节拍精灵',
      tag: '精灵助战',
      rarity: 'legend',
      color: '#4ade80',
      maxLv: 3,
      getDesc: (nextLv) => {
        const cd = [10, 7, 5][nextLv - 1] || 5;
        return `精灵伴飞：每 0.45 秒自动射击 Boss 造成 ${nextLv * 2} 点伤害；每 ${cd} 秒自动拦截一次漏怪并保住连击！`;
      },
      apply: (game, nextLv) => {
        const cd = [10000, 7000, 5000][nextLv - 1] || 5000;
        game.stats.elfinLevel = nextLv;
        game.stats.elfinSaveCooldown = cd;
        game.stats.elfinSaveTimer = cd; // 选取后立即充能完毕就绪
      }
    },

    /* ═══════════ D. FEVER 狂热爆发与生存续航 ═══════════ */
    {
      id: 'score_bonus',
      icon: '💎',
      name: '偶像应援',
      tag: '人气倍增',
      rarity: 'rare',
      color: '#facc15',
      maxLv: 4,
      getDesc: (nextLv) => `基础得分乘数提升 +${Math.round(nextLv * 35)}%，且 FEVER 能量槽充能速度提升 +${nextLv * 30}%`,
      apply: (game) => {
        game.stats.scoreMultiplier += 0.35;
        game.stats.feverGainBonus = (game.stats.feverGainBonus || 0) + 0.30;
      }
    },
    {
      id: 'frenzy_state',
      icon: '🔥',
      name: '狂热安可',
      tag: 'FEVER强化',
      rarity: 'epic',
      color: '#fb923c',
      maxLv: 3,
      getDesc: (nextLv) => {
        const mult = (1.5 + nextLv * 0.5).toFixed(1);
        return `FEVER 延长 +${nextLv * 3} 秒、狂热得分升至 ${mult}×、狂热中 Boss 点伤 +${nextLv * 2}（选取立得 +35 能量）`;
      },
      apply: (game) => {
        game.stats.feverDurationBonus = (game.stats.feverDurationBonus || 0) + 3000;
        game.stats.feverMultBonus = (game.stats.feverMultBonus || 0) + 0.5;
        game.stats.feverBossDmg = (game.stats.feverBossDmg || 0) + 2;
        if (typeof game._addFever === 'function') game._addFever(35);
      }
    },
    {
      id: 'finale_shockwave',
      icon: '💥',
      name: '终幕爆音',
      tag: '全屏音浪',
      rarity: 'legend',
      color: '#f43f5e',
      maxLv: 2,
      getDesc: (nextLv) => {
        const bossPct = nextLv === 1 ? 18 : 30;
        return `开启 FEVER 或护盾抵伤时释放全屏音浪，以 PERFECT 秒杀全屏小怪并削减 Boss ${bossPct}% 最大生命！`;
      },
      apply: (game, nextLv) => {
        game.stats.finaleShockwaveLv = nextLv;
      }
    },
    {
      id: 'shield_gen',
      icon: '🛡️',
      name: '音律护盾',
      tag: '容错护连',
      rarity: 'rare',
      color: '#00f0ff',
      maxLv: 3,
      getDesc: (nextLv) => {
        const cd = [22, 18, 14][nextLv - 1] || 14;
        return `立得 1 层护盾，护盾上限升至 ${nextLv} 层；未满时每 ${cd} 秒自动充能 1 层，免伤且不断连击`;
      },
      apply: (game, nextLv) => {
        const cd = [22000, 18000, 14000][nextLv - 1] || 14000;
        game.stats.maxShield = nextLv;
        game.stats.shield = Math.min(game.stats.maxShield, (game.stats.shield || 0) + 1);
        game.stats.hasShieldRegen = true;
        game.stats.shieldCooldown = cd;
      }
    },
    {
      id: 'heal_max_hp',
      icon: '💖',
      name: '元气补给',
      tag: '生命恢复',
      rarity: 'rare',
      color: '#ff5ca8',
      maxLv: 4,
      extraCanPick: (game) => !(game.player.maxHp >= 7 && game.player.hp >= game.player.maxHp),
      getDesc: () => '最大生命上限 +1（上限 7 心），并立即恢复 2 点生命值',
      apply: (game) => {
        game.player.maxHp = Math.min(7, game.player.maxHp + 1);
        game.player.hp = Math.min(game.player.maxHp, game.player.hp + 2);
      }
    },
    {
      id: 'rhythm_sustain',
      icon: '🩹',
      name: '律动回响',
      tag: '连击续航',
      rarity: 'epic',
      color: '#fb7185',
      maxLv: 2,
      getDesc: (nextLv) => {
        const step = nextLv === 1 ? 35 : 25;
        const pts = nextLv === 1 ? 400 : 600;
        return `每连续达成 ${step} 连击自动回 1 滴血；若已满血则转化为 +${pts} 溢彩加分与 +20 Fever 能量！`;
      },
      apply: (game, nextLv) => {
        const step = nextLv === 1 ? 35 : 25;
        game.stats.rhythmSustainLv = nextLv;
        game.stats.sustainComboStep = step;
        game.stats.nextSustainCombo = (Math.floor(game.combo / step) + 1) * step;
      }
    },
  ];

  // 超长无尽局保底安可奖励（当后期大部分有上限 Buff 升满时自动补齐 3 张卡，确保任何时候打完 Boss 都必出完整 3 选 1）
  const fallbackBuffs = [
    {
      id: 'encore_star',
      icon: '🌟',
      name: '华丽安可',
      tag: '无尽赏金',
      rarity: 'legend',
      color: '#ffd700',
      isFallback: true,
      getDesc: () => '恢复 1 点生命值，并立即获得 +1200 演出赏金与 +45 FEVER 能量！',
      apply: (game) => {
        game.player.hp = Math.min(game.player.maxHp, game.player.hp + 1);
        game.score += 1200;
        if (typeof game._addFever === 'function') game._addFever(45);
      }
    },
    {
      id: 'encore_power',
      icon: '🎵',
      name: '超载音浪',
      tag: '无尽强化',
      rarity: 'epic',
      color: '#ff2a85',
      isFallback: true,
      getDesc: () => 'Boss 基础点击伤害再 +1，且全场基础得分乘数永久 +25%',
      apply: (game) => {
        game.stats.clickDamage += 1;
        game.stats.scoreMultiplier += 0.25;
      }
    },
    {
      id: 'encore_guard',
      icon: '💠',
      name: '星光壁垒',
      tag: '无尽守护',
      rarity: 'rare',
      color: '#00f0ff',
      isFallback: true,
      getDesc: () => '立即获得 1 层临时护盾（可突破常规上限 1 层），并获得 +800 得分',
      apply: (game) => {
        const cap = Math.max(1, (game.stats.maxShield || 0) + 1);
        game.stats.shield = Math.min(cap, (game.stats.shield || 0) + 1);
        game.score += 800;
      }
    }
  ];

  let buffCounts = {};
  let _modalEventsBound = false;
  let _closeTimerId = null;
  let _unlockTimerId = null;
  let _onModalMashDown = null;

  // 防误触参数：支持动态连点静默检测 + 首次发光与二次确认最小间隔保护
  const ENTRY_LOCK_MS = 620;      // 弹窗出现后的基础保护期
  const MASH_QUIET_GAP_MS = 280;  // 玩家停手至少 280ms 后才解锁选卡，彻底吸收残余狂点
  const MAX_TOTAL_LOCK_MS = 2000; // 最长保护上限，防止无限延长
  const SECOND_TAP_MIN_MS = 320;  // 第一次发光选中到第二次确认之间的最小间隔

  function _bindModalShield(modal) {
    if (_modalEventsBound || !modal) return;
    _modalEventsBound = true;
    ['pointerdown', 'mousedown', 'touchstart', 'click'].forEach(evtName => {
      modal.addEventListener(evtName, (e) => {
        if (evtName === 'pointerdown' && typeof _onModalMashDown === 'function') {
          _onModalMashDown();
        }
        e.stopPropagation();
      }, { passive: true });
    });
  }

  function _pickThreeBuffs(game, excludeIds = []) {
    const eligible = allBuffs.filter(b => {
      const lv = buffCounts[b.id] || 0;
      if (b.maxLv && lv >= b.maxLv) return false;
      if (b.extraCanPick && !b.extraCanPick(game)) return false;
      return true;
    });

    let pool = eligible.filter(b => !excludeIds.includes(b.id));
    if (pool.length < 3) pool = [...eligible];

    const weighted = pool.map(b => {
      const w = b.rarity === 'legend' ? 0.68 : (b.rarity === 'epic' ? 0.86 : 1.0);
      return { buff: b, sortKey: Math.pow(Math.random(), 1 / w) };
    });
    weighted.sort((a, b) => b.sortKey - a.sortKey);

    const picks = weighted.slice(0, 3).map(x => x.buff);
    // 保底补齐：即使打到超后期升满大量 Buff，也必定凑齐 3 张可选卡
    let fbIdx = 0;
    while (picks.length < 3 && fbIdx < fallbackBuffs.length) {
      picks.push(fallbackBuffs[fbIdx++]);
    }
    return picks;
  }

  function showRandomBuffs(game, onSelectCallback) {
    // 清理任何可能残留的旧关闭/解锁定时器，绝不允许旧定时器意外关掉新弹窗
    if (_closeTimerId) {
      clearTimeout(_closeTimerId);
      _closeTimerId = null;
    }
    if (_unlockTimerId) {
      clearTimeout(_unlockTimerId);
      _unlockTimerId = null;
    }

    const modal = document.getElementById('buff-modal');
    const cardsContainer = document.getElementById('buff-cards');
    const tipEl = document.getElementById('buff-tip');
    const rerollBtn = document.getElementById('btn-buff-reroll');
    if (!modal || !cardsContainer) {
      if (onSelectCallback) onSelectCallback();
      return;
    }

    _bindModalShield(modal);

    const openedAt = performance.now();
    let unlockAt = openedAt + ENTRY_LOCK_MS;
    let isUnlocked = false;
    let rerollsLeft = 1;
    let selectedBuffId = null;
    let selectedAt = 0;
    let confirmed = false;
    let currentChoices = [];

    // 若玩家在保护期内仍在惯性狂点屏幕，自动顺延解锁时间直到停手 280ms（上限 2.0s）
    _onModalMashDown = () => {
      if (isUnlocked || confirmed) return;
      const now = performance.now();
      if (now < unlockAt) {
        unlockAt = Math.min(openedAt + MAX_TOTAL_LOCK_MS, Math.max(unlockAt, now + MASH_QUIET_GAP_MS));
      }
    };

    if (tipEl) {
      tipEl.textContent = '🛡️ 防误触保护中（停手后即可选择）…';
      tipEl.classList.add('locked');
    }

    if (rerollBtn) {
      rerollBtn.disabled = true;
      rerollBtn.textContent = `🎲 换一批 (${rerollsLeft})`;
      rerollBtn.style.display = 'inline-flex';
    }

    function checkUnlockTick() {
      if (confirmed) return;
      const now = performance.now();
      if (now < unlockAt) {
        _unlockTimerId = setTimeout(checkUnlockTick, Math.max(40, unlockAt - now + 10));
        return;
      }
      isUnlocked = true;
      _onModalMashDown = null;
      if (tipEl) {
        tipEl.textContent = '💡 点击一次卡片发光选中，再次点击同一张卡片确认';
        tipEl.classList.remove('locked');
      }
      if (rerollBtn && rerollsLeft > 0) {
        rerollBtn.disabled = false;
      }
    }
    _unlockTimerId = setTimeout(checkUnlockTick, ENTRY_LOCK_MS);

    function renderCards(choices) {
      currentChoices = choices;
      selectedBuffId = null;
      selectedAt = 0;
      cardsContainer.innerHTML = '';

      const cardElements = [];

      choices.forEach((buff, idx) => {
        const currentLv = buffCounts[buff.id] || 0;
        const nextLv = currentLv + 1;
        const isMaxNext = buff.maxLv && nextLv >= buff.maxLv;
        const lvBadge = buff.isFallback
          ? 'ENCORE'
          : (currentLv === 0
              ? (buff.maxLv === 1 ? 'UNIQUE' : `NEW · Lv.1/${buff.maxLv}`)
              : `Lv.${currentLv} → ${isMaxNext ? 'MAX' : 'Lv.' + nextLv}`);

        const rarityInfo = RARITY_META[buff.rarity] || RARITY_META.rare;
        const descText = typeof buff.getDesc === 'function' ? buff.getDesc(nextLv, game) : buff.desc;

        const card = document.createElement('div');
        card.className = `buff-card rarity-${buff.rarity || 'rare'}`;
        card.style.setProperty('--card-accent', buff.color || rarityInfo.color);
        card.style.setProperty('--rarity-color', rarityInfo.color);
        card.style.animationDelay = `${idx * 65}ms`;

        card.innerHTML = `
          <div class="buff-card-top">
            <span class="buff-rarity-pill">${rarityInfo.label}</span>
            <span class="buff-lv">${lvBadge}</span>
          </div>
          <div class="buff-icon-wrap">
            <span class="buff-icon">${buff.icon}</span>
          </div>
          <div class="buff-title-row">
            <h3 class="buff-name">${buff.name}</h3>
            <span class="buff-tag">${buff.tag}</span>
          </div>
          <p class="buff-desc">${descText}</p>
          <div class="buff-action-pill">点击选中</div>
        `;

        // 要求必须在解锁之后完整按下并抬起（防止保护期内按下、解锁瞬间抬起误触）
        let armedPress = false;
        card.addEventListener('pointerdown', (e) => {
          const now = performance.now();
          if (!confirmed && now >= unlockAt) {
            isUnlocked = true;
            armedPress = true;
          } else {
            armedPress = false;
            if (_onModalMashDown) _onModalMashDown();
          }
          e.stopPropagation();
        });

        const handleCardTap = (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (confirmed) return;

          const now = performance.now();
          if (now < unlockAt || !armedPress) {
            armedPress = false;
            return;
          }
          armedPress = false;

          if (selectedBuffId === buff.id) {
            if (now - selectedAt < SECOND_TAP_MIN_MS) return;

            confirmed = true;
            _onModalMashDown = null;
            card.classList.add('confirmed');
            const pill = card.querySelector('.buff-action-pill');
            if (pill) pill.textContent = '✔ 已确认激活!';

            if (!buff.isFallback) {
              buffCounts[buff.id] = nextLv;
              _summaryDirty = true;
            }
            buff.apply(game, nextLv);

            if (typeof AudioSys !== 'undefined' && AudioSys.playHit) {
              AudioSys.playHit();
            }

            _closeTimerId = setTimeout(() => {
              _closeTimerId = null;
              modal.classList.remove('active');
              if (onSelectCallback) onSelectCallback(buff);
            }, 180);
            return;
          }

          selectedBuffId = buff.id;
          selectedAt = now;

          cardElements.forEach(el => {
            el.classList.remove('selected');
            const p = el.querySelector('.buff-action-pill');
            if (p) p.textContent = '点击选中';
          });

          card.classList.add('selected');
          const pill = card.querySelector('.buff-action-pill');
          if (pill) pill.textContent = '✨ 再次点击确认 ✨';

          if (tipEl) {
            tipEl.textContent = `已选中【${buff.name}】—— 再次点击发光卡片即可确认`;
          }
        };

        card.addEventListener('pointerup', handleCardTap);
        cardElements.push(card);
        cardsContainer.appendChild(card);
      });
    }

    renderCards(_pickThreeBuffs(game));

    if (rerollBtn) {
      rerollBtn.onpointerup = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (confirmed || rerollsLeft <= 0) return;
        if (performance.now() < unlockAt) return;

        rerollsLeft -= 1;
        rerollBtn.textContent = `🎲 已换一批 (0)`;
        rerollBtn.disabled = true;

        const prevIds = currentChoices.map(b => b.id);
        renderCards(_pickThreeBuffs(game, prevIds));
        if (tipEl) {
          tipEl.textContent = '✨ 已刷新加成卡池 —— 点击卡片发光选中，再次点击确认';
        }
      };
    }

    modal.classList.add('active');
  }

  let _summaryCache = [];
  let _summaryDirty = true;

  function getActiveSummary() {
    if (!_summaryDirty) return _summaryCache;
    const list = [];
    for (let i = 0; i < allBuffs.length; i++) {
      const b = allBuffs[i];
      if (buffCounts[b.id]) {
        list.push({ icon: b.icon, name: b.name, count: buffCounts[b.id], color: b.color });
      }
    }
    _summaryCache = list;
    _summaryDirty = false;
    return _summaryCache;
  }

  function reset() {
    buffCounts = {};
    _summaryCache = [];
    _summaryDirty = false;
  }

  return { showRandomBuffs, getActiveSummary, reset };
})();
