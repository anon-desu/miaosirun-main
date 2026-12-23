/**
 * api.js
 * 阿祖喵斯快跑 Cloudflare Worker + D1 后端客户端
 * 支持：唯一用户名+密码注册/登录、会话持久化、成绩自动上传与全球排行榜查询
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
    _saveSession('', null, null, _totalPlayers);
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

  async function submitScore(result) {
    if (!_token) return null;
    const data = await _request('/api/scores', {
      method: 'POST',
      body: {
        score: result.score,
        maxCombo: result.maxCombo,
        perfectCount: result.perfectCount,
        bossKills: result.bossKillCount,
        charId: result.charId || window.selectedPlayerKey || 'player1',
        durationSec: result.durationSec || 0,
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
    get user() { return _user; },
    get rank() { return _rank; },
    get totalPlayers() { return _totalPlayers; },
    register,
    login,
    logout,
    fetchMe,
    submitScore,
    fetchLeaderboard,
  };
})();
