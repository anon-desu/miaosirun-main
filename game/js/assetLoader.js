/**
 * assetLoader.js
 * 统一管理图片资源加载（手机与电脑统一使用 16:9 横屏背景，支持多背景切换与角色自动探测）
 */

const AssetLoader = (() => {
  const _cache = {};
  const _isReal = {};
  // 当前 assets/images/player/ 内置 player1 ~ player6（如新增角色立绘可调大此数值）
  const PLAYER_SLOT_COUNT = 6;

  function load(manifest) {
    const fullManifest = { ...manifest };

    for (let i = 1; i <= PLAYER_SLOT_COUNT; i++) {
      if (!fullManifest[`player${i}`]) {
        fullManifest[`player${i}`] = `assets/images/player/player${i}.png`;
      }
    }

    const promises = Object.entries(fullManifest).map(([key, url]) => {
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          _cache[key] = img;
          _isReal[key] = true;
          resolve();
        };
        img.onerror = () => {
          const isBg = key.startsWith('bg') || key === 'background';
          _cache[key] = _makePlaceholder(key, isBg ? 1280 : 120, isBg ? 720 : 120);
          _isReal[key] = false;
          resolve();
        };
        img.src = url;
      });
    });

    return Promise.all(promises).then(() => {
      // 确保默认 player 指向首个真实存在的角色贴图，避免回退到占位块
      const valid = getValidPlayers();
      if (!_isReal['player'] && valid.length > 0) {
        _cache['player'] = _cache[valid[0]];
      }
      if (typeof window.initCharSelectUI === 'function') {
        window.initCharSelectUI();
      }
    });
  }

  function get(key) {
    return _cache[key] || _makePlaceholder(key, 120, 120);
  }

  function has(key) {
    return !!_cache[key];
  }

  function isReal(key) {
    return !!_isReal[key];
  }

  function getValidPlayers() {
    const players = [];
    if (_isReal['player']) players.push('player');
    for (let i = 1; i <= 20; i++) {
      if (_isReal[`player${i}`]) players.push(`player${i}`);
    }
    return players;
  }

  function getValidBackgrounds() {
    const bgs = [];
    for (let i = 1; i <= 4; i++) {
      if (_isReal[`bg${i}`]) bgs.push(`bg${i}`);
    }
    return bgs;
  }

  function getRandomBackgroundKey(excludeKey = null) {
    const bgs = getValidBackgrounds();
    if (bgs.length === 0) return 'bg1';
    if (bgs.length === 1) return bgs[0];
    const pool = excludeKey ? bgs.filter(k => k !== excludeKey) : bgs;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function _makePlaceholder(label, w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    const hue = (label.charCodeAt(0) * 37) % 360;
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, `hsl(${hue}, 65%, 22%)`);
    grad.addColorStop(1, `hsl(${(hue + 50) % 360}, 70%, 14%)`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = `hsl(${hue}, 90%, 62%)`;
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.fillStyle = '#fff';
    ctx.font = `bold ${Math.max(12, Math.floor(Math.min(w, h) / 6))}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label.slice(0, 8), w / 2, h / 2);
    return c;
  }

  return { load, get, has, isReal, getValidPlayers, getValidBackgrounds, getRandomBackgroundKey };
})();

// 手机与电脑统一使用 16:9 横屏高清背景图
const ASSET_MANIFEST = {
  bg1:            'assets/images/backgrounds/pc_bg1.jpg',
  bg2:            'assets/images/backgrounds/pc_bg2.jpg',
  bg3:            'assets/images/backgrounds/pc_bg3.jpg',
  bg4:            'assets/images/backgrounds/pc_bg4.jpg',
  monster_normal: 'assets/images/monsters/normal.png',
  monster_cloud:  'assets/images/monsters/cloud.png',
  monster_boss:   'assets/images/monsters/boss.png',
};
