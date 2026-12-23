/**
 * main.js
 * 入口：屏幕状态切换 + 资源预加载 + 全局 Game 实例绑定 + 暂停/全屏横屏控制
 *      + Cloudflare D1 账号登录/注册、自动成绩上传与全球排行榜交互
 */

(async () => {
  const screens = {
    start:       document.getElementById('screen-start'),
    howto:       document.getElementById('screen-howto'),
    game:        document.getElementById('screen-game'),
    gameover:    document.getElementById('screen-gameover'),
    leaderboard: document.getElementById('screen-leaderboard'),
  };

  const btnStart        = document.getElementById('btn-start');
  const btnHowto        = document.getElementById('btn-howto');
  const btnBack         = document.getElementById('btn-back');
  const btnRestart      = document.getElementById('btn-restart');
  const btnMenu         = document.getElementById('btn-menu');
  const btnFullscreen   = document.getElementById('btn-fullscreen');
  const btnGameoverLb   = document.getElementById('btn-gameover-lb');
  const btnOpenLbTop    = document.getElementById('btn-open-leaderboard-top');

  const btnPause        = document.getElementById('btn-pause');
  const pauseModal      = document.getElementById('pause-modal');
  const btnResume       = document.getElementById('btn-resume');
  const btnPauseRestart = document.getElementById('btn-pause-restart');
  const btnPauseMenu    = document.getElementById('btn-pause-menu');

  const finalScore      = document.getElementById('final-score');
  const finalCombo      = document.getElementById('final-combo');
  const finalPerfect    = document.getElementById('final-perfect');
  const finalBoss       = document.getElementById('final-boss');
  const finalRank       = document.getElementById('final-rank');

  const scoreSyncBanner = document.getElementById('score-sync-banner');
  const scoreSyncText   = document.getElementById('score-sync-text');
  const btnSyncLogin    = document.getElementById('btn-sync-login');

  // 账号 & 弹窗元素
  const btnAccount      = document.getElementById('btn-account');
  const btnAccountLabel = document.getElementById('btn-account-label');

  const authModal       = document.getElementById('auth-modal');
  const btnAuthClose    = document.getElementById('btn-auth-close');
  const tabLogin        = document.getElementById('tab-login');
  const tabRegister     = document.getElementById('tab-register');
  const authForm        = document.getElementById('auth-form');
  const authUsername    = document.getElementById('auth-username');
  const authPassword    = document.getElementById('auth-password');
  const authConfirmWrap = document.getElementById('auth-confirm-wrap');
  const authConfirm     = document.getElementById('auth-password-confirm');
  const authError       = document.getElementById('auth-error');
  const authSuccess     = document.getElementById('auth-success');
  const btnAuthSubmit   = document.getElementById('btn-auth-submit');

  const accountModal    = document.getElementById('account-modal');
  const btnAccountClose = document.getElementById('btn-account-close');
  const acctAvatar      = document.getElementById('acct-avatar');
  const acctUsername    = document.getElementById('acct-username');
  const acctRankBadge   = document.getElementById('acct-rank-badge');
  const acctSummary     = document.getElementById('acct-summary');
  const acctHistoryList = document.getElementById('acct-history-list');
  const btnAcctLb       = document.getElementById('btn-acct-lb');
  const btnAcctLogout   = document.getElementById('btn-acct-logout');

  // 排行榜元素
  const lbTotalBadge    = document.getElementById('lb-total-badge');
  const btnLbRefresh    = document.getElementById('btn-lb-refresh');
  const btnLbBack       = document.getElementById('btn-lb-back');
  const lbMyInfo        = document.getElementById('lb-my-info');
  const btnLbLogin      = document.getElementById('btn-lb-login');
  const lbList          = document.getElementById('lb-list');

  let _currentScreen = 'start';
  let _lbReturnScreen = 'start';
  let _authMode = 'login';
  let _pendingScoreResult = null;
  let _authCallback = null;

  function showScreen(name) {
    _currentScreen = name;
    Object.values(screens).forEach(s => s && s.classList.remove('active'));
    if (screens[name]) screens[name].classList.add('active');
    if (pauseModal) pauseModal.classList.remove('active');
  }

  function escapeHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, ch => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));
  }

  function getCharImgUrl(charId) {
    const safe = /^player([1-9]|1[0-9]|20)?$/.test(charId || '') ? charId : 'player1';
    if (typeof AssetLoader !== 'undefined' && AssetLoader.has(safe)) {
      const asset = AssetLoader.get(safe);
      if (asset && asset.src) return asset.src;
    }
    return `assets/images/player/${safe === 'player' ? 'player1' : safe}.png`;
  }

  function updateAccountPill() {
    if (!btnAccount || !btnAccountLabel || typeof BackendAPI === 'undefined') return;
    if (BackendAPI.isLoggedIn && BackendAPI.user) {
      btnAccount.classList.add('logged-in');
      const rankStr = BackendAPI.rank ? ` · #${BackendAPI.rank}` : '';
      btnAccountLabel.textContent = `${BackendAPI.user.username}${rankStr}`;
    } else {
      btnAccount.classList.remove('logged-in');
      btnAccountLabel.textContent = '👤 登录 / 注册';
    }
  }

  function setAuthMode(mode) {
    _authMode = mode === 'register' ? 'register' : 'login';
    if (tabLogin) tabLogin.classList.toggle('active', _authMode === 'login');
    if (tabRegister) tabRegister.classList.toggle('active', _authMode === 'register');
    if (authConfirmWrap) authConfirmWrap.style.display = _authMode === 'register' ? 'flex' : 'none';
    if (authPassword) authPassword.autocomplete = _authMode === 'register' ? 'new-password' : 'current-password';
    if (btnAuthSubmit) btnAuthSubmit.textContent = _authMode === 'register' ? '注册并开始上榜' : '登录并同步排行';
    if (authError) authError.style.display = 'none';
    if (authSuccess) authSuccess.style.display = 'none';
  }

  function openAuthModal(mode = 'login', onSuccess = null) {
    _authCallback = onSuccess;
    setAuthMode(mode);
    if (authModal) authModal.classList.add('active');
    if (authUsername) {
      setTimeout(() => { try { authUsername.focus(); } catch (_) {} }, 120);
    }
  }

  function closeAuthModal() {
    if (authModal) authModal.classList.remove('active');
    _authCallback = null;
  }

  function setSyncBanner(type, text, showLoginBtn = false) {
    if (!scoreSyncBanner || !scoreSyncText) return;
    scoreSyncBanner.className = `score-sync-banner ${type || ''}`.trim();
    scoreSyncText.textContent = text;
    if (btnSyncLogin) btnSyncLogin.style.display = showLoginBtn ? 'inline-block' : 'none';
  }

  async function uploadScore(result) {
    if (!result || typeof BackendAPI === 'undefined') return;
    if (!BackendAPI.isLoggedIn) {
      _pendingScoreResult = result;
      setSyncBanner('guest', '💡 登录账号即可保存本局得分并参与全服排行', true);
      return;
    }

    _pendingScoreResult = null;
    setSyncBanner('syncing', '☁ 正在同步成绩至 Cloudflare D1…', false);

    try {
      const resp = await BackendAPI.submitScore(result);
      updateAccountPill();
      if (!resp) return;

      const rankText = resp.rank ? `#${resp.rank}` : '未上榜';
      if (resp.isNewBest && result.score > 0) {
        let upHint = '';
        if (resp.previousRank && resp.rank && resp.rank < resp.previousRank) {
          upHint = `（↑${resp.previousRank - resp.rank} 名）`;
        }
        setSyncBanner('best', `🎉 刷新个人纪录！全服排名 ${rankText}${upHint}`, false);
      } else {
        setSyncBanner('synced', `☁ 成绩已同步 · 当前全服排名 ${rankText} / ${resp.totalPlayers} 人`, false);
      }
    } catch (err) {
      _pendingScoreResult = result;
      const needLogin = err && err.status === 401;
      setSyncBanner(
        'error',
        needLogin ? '登录已过期，请重新登录以保存成绩' : `同步失败：${err.message}`,
        needLogin
      );
      updateAccountPill();
    }
  }

  async function openAccountModal() {
    if (!accountModal || typeof BackendAPI === 'undefined' || !BackendAPI.isLoggedIn) {
      openAuthModal('login');
      return;
    }

    const u = BackendAPI.user;
    if (acctAvatar) acctAvatar.src = getCharImgUrl(u.bestChar || window.selectedPlayerKey);
    if (acctUsername) acctUsername.textContent = u.username;
    if (acctRankBadge) acctRankBadge.textContent = BackendAPI.rank ? `全服 #${BackendAPI.rank}` : '暂未上榜';
    if (acctSummary) {
      acctSummary.textContent = `最高分 ${Number(u.bestScore || 0).toLocaleString()} · 最高连击 ${u.bestCombo || 0} · 共 ${u.gamesPlayed || 0} 场`;
    }
    if (acctHistoryList) acctHistoryList.innerHTML = '<div class="lb-empty">正在加载战绩…</div>';

    accountModal.classList.add('active');

    try {
      const data = await BackendAPI.fetchMe();
      updateAccountPill();
      if (!data || !data.user) return;
      const me = data.user;
      if (acctAvatar) acctAvatar.src = getCharImgUrl(me.bestChar || window.selectedPlayerKey);
      if (acctRankBadge) acctRankBadge.textContent = data.rank ? `全服 #${data.rank}` : '暂未上榜';
      if (acctSummary) {
        acctSummary.textContent = `最高分 ${Number(me.bestScore || 0).toLocaleString()} · 最高连击 ${me.bestCombo || 0} · 共 ${me.gamesPlayed || 0} 场`;
      }
      if (acctHistoryList) {
        const list = data.recentScores || [];
        if (list.length === 0) {
          acctHistoryList.innerHTML = '<div class="lb-empty">还没有对局记录，快去打一局吧！</div>';
        } else {
          acctHistoryList.innerHTML = list.map(item => {
            const dt = new Date(item.createdAt);
            const dateStr = `${dt.getMonth() + 1}/${dt.getDate()} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
            return `
              <div class="acct-history-row">
                <span class="hist-rank rank-${escapeHtml(item.rank)}">${escapeHtml(item.rank)}</span>
                <span class="hist-score">${Number(item.score).toLocaleString()}</span>
                <span class="hist-combo">${item.maxCombo} 连击</span>
                <span class="hist-boss">Boss ${item.bossKills}</span>
                <span class="hist-time">${dateStr}</span>
              </div>
            `;
          }).join('');
        }
      }
    } catch (err) {
      if (err && err.status === 401) {
        accountModal.classList.remove('active');
        updateAccountPill();
        openAuthModal('login');
      } else if (acctHistoryList) {
        acctHistoryList.innerHTML = `<div class="lb-empty">加载失败：${escapeHtml(err.message)}</div>`;
      }
    }
  }

  async function loadLeaderboard() {
    if (!lbList || typeof BackendAPI === 'undefined') return;
    lbList.innerHTML = '<div class="lb-empty">正在加载 Cloudflare D1 排行榜…</div>';
    if (btnLbRefresh) btnLbRefresh.disabled = true;

    try {
      const data = await BackendAPI.fetchLeaderboard(50);
      updateAccountPill();

      const items = data.items || [];
      if (lbTotalBadge) lbTotalBadge.textContent = `共 ${data.totalPlayers || 0} 位上榜玩家`;

      if (data.me && lbMyInfo) {
        const rankLabel = data.myRank ? `全服第 #${data.myRank} 名` : '尚未打分上榜';
        lbMyInfo.innerHTML = `<b>${escapeHtml(data.me.username)}</b> · ${rankLabel} · 最高分 <span class="gold-txt">${Number(data.me.bestScore || 0).toLocaleString()}</span>`;
        if (btnLbLogin) btnLbLogin.textContent = '个人战绩';
      } else if (lbMyInfo) {
        lbMyInfo.textContent = '未登录 · 登录后即可记录得分并冲击全球榜单';
        if (btnLbLogin) btnLbLogin.textContent = '登录 / 注册';
      }

      if (items.length === 0) {
        lbList.innerHTML = '<div class="lb-empty">榜单虚位以待，快来抢下全服第一吧！</div>';
        return;
      }

      lbList.innerHTML = items.map(item => {
        const medal = item.rank === 1 ? '🥇' : item.rank === 2 ? '🥈' : item.rank === 3 ? '🥉' : `#${item.rank}`;
        const rowCls = [
          'lb-row',
          item.rank <= 3 ? `top-${item.rank}` : '',
          item.isMe ? 'is-me' : '',
        ].filter(Boolean).join(' ');
        const avatarSrc = getCharImgUrl(item.bestChar);

        return `
          <div class="${rowCls}">
            <span class="col-rank">${medal}</span>
            <span class="col-player">
              <img class="lb-avatar" src="${escapeHtml(avatarSrc)}" alt="" loading="lazy" />
              <span class="lb-username">${escapeHtml(item.username)}</span>
              ${item.isMe ? '<span class="me-badge">我</span>' : ''}
            </span>
            <span class="col-grade"><span class="lb-grade-pill rank-${escapeHtml(item.bestRank)}">${escapeHtml(item.bestRank)}</span></span>
            <span class="col-score">${Number(item.bestScore).toLocaleString()}</span>
            <span class="col-combo">${item.bestCombo}</span>
            <span class="col-boss">${item.bestBossClear}</span>
            <span class="col-games">${item.gamesPlayed}</span>
          </div>
        `;
      }).join('');
    } catch (err) {
      lbList.innerHTML = `<div class="lb-empty">获取排行榜失败：${escapeHtml(err.message)}</div>`;
    } finally {
      if (btnLbRefresh) btnLbRefresh.disabled = false;
    }
  }

  function openLeaderboard(returnScreen = 'start') {
    _lbReturnScreen = returnScreen;
    if (accountModal) accountModal.classList.remove('active');
    showScreen('leaderboard');
    loadLeaderboard();
  }

  /* ── 资源加载 ── */
  btnStart.textContent = '舞台加载中…';
  btnStart.disabled = true;

  try {
    await AssetLoader.load(ASSET_MANIFEST);
  } catch (e) {
    console.warn('资源加载部分异常（自动回退至占位贴图）', e);
  }

  btnStart.textContent = '▶ 开始演出';
  btnStart.disabled = false;

  // 静默同步已保存的登录态
  updateAccountPill();
  if (typeof BackendAPI !== 'undefined' && BackendAPI.isLoggedIn) {
    BackendAPI.fetchMe().then(() => updateAccountPill()).catch(() => updateAccountPill());
  }

  /* ── 初始化 Game 实例 ── */
  const canvas = document.getElementById('gameCanvas');
  const game = new Game(canvas);
  window.gameInstance = game;
  if (window.OrientationSys) window.OrientationSys.sync();

  game.onPauseChange = (paused) => {
    if (pauseModal) {
      pauseModal.classList.toggle('active', paused);
    }
  };

  game.onGameOver = () => {
    const result = game.getResult();
    finalScore.textContent = result.score.toLocaleString();
    finalCombo.textContent = result.maxCombo;
    if (finalPerfect) finalPerfect.textContent = result.perfectCount;
    if (finalBoss) finalBoss.textContent = result.bossKillCount;
    if (finalRank) {
      finalRank.textContent = result.rank;
      finalRank.className = `rank-emblem rank-${result.rank}`;
    }
    showScreen('gameover');
    uploadScore(result);
  };

  /* ── 游戏主流程按钮绑定 ── */
  btnStart.addEventListener('click', () => {
    if (window.OrientationSys) window.OrientationSys.tryLockLandscape(false);
    showScreen('game');
    game.start();
  });

  btnHowto.addEventListener('click', () => showScreen('howto'));
  btnBack.addEventListener('click', () => showScreen('start'));

  btnRestart.addEventListener('click', () => {
    showScreen('game');
    game.start();
  });

  btnMenu.addEventListener('click', () => {
    game.stop();
    showScreen('start');
  });

  if (btnFullscreen) {
    btnFullscreen.addEventListener('click', async () => {
      if (document.fullscreenElement) {
        try { await document.exitFullscreen(); } catch (_) {}
      } else if (window.OrientationSys) {
        await window.OrientationSys.tryLockLandscape(true);
      }
    });
  }

  /* ── 排行榜与账号事件绑定 ── */
  if (btnOpenLbTop) btnOpenLbTop.addEventListener('click', () => openLeaderboard('start'));
  if (btnGameoverLb) btnGameoverLb.addEventListener('click', () => openLeaderboard('gameover'));
  if (btnLbBack) btnLbBack.addEventListener('click', () => showScreen(_lbReturnScreen || 'start'));
  if (btnLbRefresh) btnLbRefresh.addEventListener('click', () => loadLeaderboard());

  if (btnAccount) {
    btnAccount.addEventListener('click', () => {
      if (typeof BackendAPI !== 'undefined' && BackendAPI.isLoggedIn) openAccountModal();
      else openAuthModal('login');
    });
  }

  if (btnLbLogin) {
    btnLbLogin.addEventListener('click', () => {
      if (typeof BackendAPI !== 'undefined' && BackendAPI.isLoggedIn) {
        openAccountModal();
      } else {
        openAuthModal('login', () => loadLeaderboard());
      }
    });
  }

  if (btnSyncLogin) {
    btnSyncLogin.addEventListener('click', () => {
      openAuthModal('login', () => {
        if (_pendingScoreResult) uploadScore(_pendingScoreResult);
      });
    });
  }

  if (btnAuthClose) btnAuthClose.addEventListener('click', closeAuthModal);
  if (tabLogin) tabLogin.addEventListener('click', () => setAuthMode('login'));
  if (tabRegister) tabRegister.addEventListener('click', () => setAuthMode('register'));

  if (authForm) {
    authForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (typeof BackendAPI === 'undefined') return;
      if (authError) authError.style.display = 'none';
      if (authSuccess) authSuccess.style.display = 'none';

      const username = (authUsername.value || '').trim();
      const password = authPassword.value || '';

      if ([...username].length < 2 || [...username].length > 20) {
        if (authError) { authError.textContent = '用户名长度需为 2～20 个字符'; authError.style.display = 'block'; }
        return;
      }
      if (password.length < 6 || password.length > 64) {
        if (authError) { authError.textContent = '密码长度需为 6～64 位'; authError.style.display = 'block'; }
        return;
      }
      if (_authMode === 'register' && authConfirm && authConfirm.value !== password) {
        if (authError) { authError.textContent = '两次输入的密码不一致'; authError.style.display = 'block'; }
        return;
      }

      if (btnAuthSubmit) {
        btnAuthSubmit.disabled = true;
        btnAuthSubmit.textContent = _authMode === 'register' ? '注册中…' : '登录中…';
      }

      try {
        if (_authMode === 'register') {
          await BackendAPI.register(username, password);
          if (authSuccess) { authSuccess.textContent = '注册成功！欢迎加入舞台！'; authSuccess.style.display = 'block'; }
        } else {
          await BackendAPI.login(username, password);
          if (authSuccess) { authSuccess.textContent = '登录成功！'; authSuccess.style.display = 'block'; }
        }

        updateAccountPill();
        if (authPassword) authPassword.value = '';
        if (authConfirm) authConfirm.value = '';

        const cb = _authCallback;
        setTimeout(() => {
          closeAuthModal();
          if (cb) cb();
          else if (_currentScreen === 'gameover' && _pendingScoreResult) uploadScore(_pendingScoreResult);
          else if (_currentScreen === 'leaderboard') loadLeaderboard();
        }, 320);
      } catch (err) {
        if (authError) { authError.textContent = err.message || '操作失败，请重试'; authError.style.display = 'block'; }
      } finally {
        if (btnAuthSubmit) {
          btnAuthSubmit.disabled = false;
          btnAuthSubmit.textContent = _authMode === 'register' ? '注册并开始上榜' : '登录并同步排行';
        }
      }
    });
  }

  if (btnAccountClose) btnAccountClose.addEventListener('click', () => accountModal && accountModal.classList.remove('active'));
  if (btnAcctLb) btnAcctLb.addEventListener('click', () => openLeaderboard(_currentScreen === 'gameover' ? 'gameover' : 'start'));
  if (btnAcctLogout) {
    btnAcctLogout.addEventListener('click', async () => {
      if (typeof BackendAPI !== 'undefined') await BackendAPI.logout();
      if (accountModal) accountModal.classList.remove('active');
      updateAccountPill();
      if (_currentScreen === 'leaderboard') loadLeaderboard();
    });
  }

  // 点击弹窗背景遮罩关闭
  [authModal, accountModal].forEach(m => {
    if (!m) return;
    m.addEventListener('pointerdown', (e) => {
      if (e.target === m) m.classList.remove('active');
      e.stopPropagation();
    });
  });

  /* ── 游戏内暂停控制 ── */
  if (btnPause) {
    btnPause.addEventListener('pointerdown', e => e.stopPropagation());
    btnPause.addEventListener('click', (e) => {
      e.stopPropagation();
      game.togglePause();
    });
  }

  if (pauseModal) {
    pauseModal.addEventListener('pointerdown', e => e.stopPropagation());
  }

  if (btnResume) btnResume.addEventListener('click', () => game.setManualPause(false));

  if (btnPauseRestart) {
    btnPauseRestart.addEventListener('click', () => {
      pauseModal.classList.remove('active');
      game.start();
    });
  }

  if (btnPauseMenu) {
    btnPauseMenu.addEventListener('click', () => {
      pauseModal.classList.remove('active');
      game.stop();
      showScreen('start');
    });
  }

  /* ── 允许排行榜与战绩列表顺滑触控滚动，其余区域防止网页弹性拖拽 ── */
  document.addEventListener('touchmove', (e) => {
    if (e.target && e.target.closest && e.target.closest('.lb-scroll-area, .account-history-list')) {
      return;
    }
    e.preventDefault();
  }, { passive: false });
})();
