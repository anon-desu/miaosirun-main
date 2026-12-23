/**
 * api.js
 * 阿祖喵斯快跑 Cloudflare Worker + D1 后端客户端（v2 防作弊签名版）
 * - 支持同源 /api 直连（miaosi.bocchi.us.kg / miaosi.53113007.xyz），APK/其他域名默认直连 https://miaosi.bocchi.us.kg
 * - 每局开局向服务端申请一次性对局凭证（runId + sigKey），密钥仅保存在闭包内存内，提交时计算 HMAC-SHA256 签名
 */

window.BackendAPI = (() => {
  const DEFAULT_API_BASE = 'https://miaosi.bocchi.us.kg';
  const SAME_ORIGIN_HOSTS = new Set([
    'miaosi.bocchi.us.kg',
    'miaosi.53113007.xyz',
  ]);
  const TOKEN_KEY = 'miaosirun_auth_token';
  const USER_KEY = 'miaosirun_auth_user';
  const RANK_KEY = 'miaosirun_auth_rank';

  let _token = '';
  let _user = null;
  let _rank = null;
  let _totalPlayers = 0;

  // 当前对局的一次性防作弊凭证（仅存闭包私有变量，不挂载到 window 或 localStorage）
  let _activeRun = null;
  let _runPromise = null;

  function _getBase() {
    const custom = (window.MIAOSIRUN_API_BASE || '').trim();
    if (custom) return custom.replace(/\/+$/, '');
    try {
      if (window.location && SAME_ORIGIN_HOSTS.has(window.location.hostname)) {
        return '';
      }
    } catch (_) {}
    return DEFAULT_API_BASE;
  }

  function _loadCache() {
    try {
      _token = localStorage.getItem(TOKEN_KEY) || '';
      const rawUser = localStorage.getItem(USER_KEY);
      _user = rawUser ? JSON.parse(rawUser) : null;
      const rawRank = localStorage.getItem(RANK_KEY);
      _rank = rawRank ? Number(rawRank) : null;
      if (!Number.isFinite(_rank) || _rank <= 0) _rank = null;
    } catch (_) {
      _token = '';
      _user = null;
      _rank = null;
    }
  }

  function _saveSession(token, user, rank, totalPlayers) {
    _token = token || '';
    _user = user || null;
    _rank = (typeof rank === 'number' && rank > 0) ? rank : null;
    if (typeof totalPlayers === 'number') _totalPlayers = totalPlayers;
    try {
      if (_token) localStorage.setItem(TOKEN_KEY, _token);
      else localStorage.removeItem(TOKEN_KEY);

      if (_user) localStorage.setItem(USER_KEY, JSON.stringify(_user));
      else localStorage.removeItem(USER_KEY);

      if (_rank) localStorage.setItem(RANK_KEY, String(_rank));
      else localStorage.removeItem(RANK_KEY);
    } catch (_) {}
  }

  function _clearSession() {
    _activeRun = null;
    _runPromise = null;
    _saveSession('', null, null, _totalPlayers);
  }

  function _hexToBytes(hex) {
    const len = Math.floor(hex.length / 2);
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }

  function _bytesToHex(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
      out += bytes[i].toString(16).padStart(2, '0');
    }
    return out;
  }

  async function _signPayload(sigKeyHex, message) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error('当前浏览器环境不支持 Web Crypto 签名，无法上传成绩');
    }
    const key = await window.crypto.subtle.importKey(
      'raw',
      _hexToBytes(sigKeyHex),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const sig = await window.crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
    return _bytesToHex(new Uint8Array(sig));
  }

  async function _request(path, options = {}) {
    const url = _getBase() + path;
    const headers = {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(_token ? { Authorization: `Bearer ${_token}` } : {}),
      ...(options.headers || {}),
    };

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 12000) : null;

    let res;
    try {
      res = await fetch(url, {
        method: options.method || 'GET',
        headers,
        body: options.body ? JSON.stringify(options.body) : undefined,
        signal: controller ? controller.signal : undefined,
      });
    } catch (err) {
      if (timer) clearTimeout(timer);
      const isAbort = err && err.name === 'AbortError';
      throw new Error(isAbort ? '网络请求超时，请检查网络连接' : '无法连接到排行榜服务器，请稍后重试');
    } finally {
      if (timer) clearTimeout(timer);
    }

    let payload = {};
    try {
      payload = await res.json();
    } catch (_) {
      payload = {};
    }

    if (!res.ok) {
      if (res.status === 401 && path !== '/api/auth/login' && path !== '/api/auth/register') {
        _clearSession();
      }
      const err = new Error(payload.error || `请求失败 (${res.status})`);
      err.status = res.status;
      throw err;
    }

    return payload;
  }

  _loadCache();

  async function register(username, password) {
    const data = await _request('/api/auth/register', {
      method: 'POST',
      body: { username, password },
    });
    _saveSession(data.token, data.user, data.rank, data.totalPlayers);
    return data;
  }

  async function login(username, password) {
    const data = await _request('/api/auth/login', {
      method: 'POST',
      body: { username, password },
    });
    _saveSession(data.token, data.user, data.rank, data.totalPlayers);
    return data;
  }

  async function logout() {
    try {
      if (_token) {
        await _request('/api/auth/logout', { method: 'POST' });
      }
    } catch (_) {}
    _clearSession();
  }

  async function fetchMe() {
    if (!_token) return null;
    const data = await _request('/api/auth/me');
    _saveSession(_token, data.user, data.rank, data.totalPlayers);
    return data;
  }

  /**
   * 开局申请一次性防作弊对局凭证（在 game.start() 时自动调用）
   */
  function startRun(charId) {
    _activeRun = null;
    if (!_token) {
      _runPromise = null;
      return Promise.resolve(false);
    }

    const p = _request('/api/runs/start', {
      method: 'POST',
      body: { charId: charId || window.selectedPlayerKey || 'player1' },
    }).then((data) => {
      if (_runPromise === p && data && data.runId && data.sigKey) {
        _activeRun = {
          runId: data.runId,
          sigKey: data.sigKey,
          startedAt: data.startedAt,
        };
        return true;
      }
      return false;
    }).catch((err) => {
      console.warn('对局防作弊凭证获取失败:', err.message);
      if (_runPromise === p) _activeRun = null;
      return false;
    });

    _runPromise = p;
    return p;
  }

  function clearRun() {
    _activeRun = null;
    _runPromise = null;
  }

  async function submitScore(result) {
    if (!_token) return null;

    if (!_activeRun && _runPromise) {
      try { await _runPromise; } catch (_) {}
    }
    const run = _activeRun;
    if (!run) {
      const err = new Error('本局未获取到防作弊凭证，请保持联网并重新开始一局');
      err.status = 403;
      throw err;
    }

    // 消耗本地凭证引用，避免重复提交
    _activeRun = null;
    _runPromise = null;

    const score = Math.max(0, Math.floor(Number(result.score) || 0));
    const maxCombo = Math.max(0, Math.floor(Number(result.maxCombo) || 0));
    const perfectCount = Math.max(0, Math.floor(Number(result.perfectCount) || 0));
    const greatCount = Math.max(0, Math.floor(Number(result.greatCount) || 0));
    const bossKills = Math.max(0, Math.floor(Number(result.bossKillCount) || 0));
    const charId = result.charId || window.selectedPlayerKey || 'player1';
    const durationSec = Math.max(0, Math.floor(Number(result.durationSec) || 0));
    const totalHits = Math.max(perfectCount + greatCount, Math.floor(Number(result.totalHits) || 0));
    const bossTimes = Array.isArray(result.bossKillTimes)
      ? result.bossKillTimes.slice(0, bossKills).map(v => Math.round(Number(v)))
      : [];
    const bossTimesKey = bossTimes.join(',');

    const canonical = [
      run.runId, score, maxCombo, perfectCount, greatCount,
      bossKills, charId, durationSec, totalHits, bossTimesKey,
    ].join('|');

    const signature = await _signPayload(run.sigKey, canonical);

    const data = await _request('/api/scores', {
      method: 'POST',
      headers: {
        'X-Run-Signature': signature,
      },
      body: {
        runId: run.runId,
        score,
        maxCombo,
        perfectCount,
        greatCount,
        bossKills,
        charId,
        durationSec,
        totalHits,
        bossTimes,
      },
    });
    _saveSession(_token, data.user, data.rank, data.totalPlayers);
    return data;
  }

  async function fetchLeaderboard(limit = 50) {
    const data = await _request(`/api/leaderboard?limit=${encodeURIComponent(limit)}`);
    if (typeof data.totalPlayers === 'number') _totalPlayers = data.totalPlayers;
    if (data.me) {
      _saveSession(_token, data.me, data.myRank, data.totalPlayers);
    }
    return data;
  }

  return {
    get isLoggedIn() { return !!(_token && _user); },
    get hasActiveRun() { return !!(_activeRun || _runPromise); },
    get user() { return _user; },
    get rank() { return _rank; },
    get totalPlayers() { return _totalPlayers; },
    register,
    login,
    logout,
    fetchMe,
    startRun,
    clearRun,
    submitScore,
    fetchLeaderboard,
  };
})();
