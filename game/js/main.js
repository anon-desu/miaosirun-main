/**
 * main.js
 * 入口：屏幕状态切换 + 资源预加载 + 全局 Game 实例绑定 + 暂停与全屏横屏控制
 */

(async () => {
  const screens = {
    start:    document.getElementById('screen-start'),
    howto:    document.getElementById('screen-howto'),
    game:     document.getElementById('screen-game'),
    gameover: document.getElementById('screen-gameover'),
  };

  const btnStart        = document.getElementById('btn-start');
  const btnHowto        = document.getElementById('btn-howto');
  const btnBack         = document.getElementById('btn-back');
  const btnRestart      = document.getElementById('btn-restart');
  const btnMenu         = document.getElementById('btn-menu');
  const btnFullscreen   = document.getElementById('btn-fullscreen');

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

  function showScreen(name) {
    Object.values(screens).forEach(s => s && s.classList.remove('active'));
    if (screens[name]) screens[name].classList.add('active');
    if (pauseModal) pauseModal.classList.remove('active');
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

  /* ── 初始化 Game 实例并挂载至 window.gameInstance（修复之前未挂载导致旋转自适应失效的 Bug）── */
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
  };

  /* ── 按钮绑定 ── */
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

  /* ── 游戏内暂停控制（阻断事件冒泡防止误触发画布攻击）── */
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

  if (btnResume) {
    btnResume.addEventListener('click', () => game.setManualPause(false));
  }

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

  /* ── 禁止移动端页面弹性拖拽滚动 ── */
  document.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
})();
