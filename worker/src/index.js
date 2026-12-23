/**
 * 阿祖喵斯快跑 Cloudflare Worker + D1 后端 API
 * 功能：唯一用户名 + 密码注册/登录（PBKDF2-SHA256 加盐哈希）、SHA-256 会话令牌、
 *       成绩上传与防并发覆盖最高分更新、实时全球排行榜与个人排名查询。
 */

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 天
const PBKDF2_ITERATIONS = 100000;
const SUBMIT_COOLDOWN_MS = 2500;
const MAX_SCORE = 50000000;
const MAX_COMBO = 100000;
const MAX_PERFECT = 100000;
const MAX_BOSS = 5000;
const ALLOWED_CHARS = new Set([
  'player',
  ...Array.from({ length: 20 }, (_, i) => `player${i + 1}`),
]);

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
    },
  });
}

function logEvent(level, event, details = {}) {
  const entry = {
    ts: new Date().toISOString(),
    level,
    service: 'miaosirun-api',
    event,
    ...details,
  };
  if (level === 'error') console.error(JSON.stringify(entry));
  else console.log(JSON.stringify(entry));
}

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex) {
  const len = Math.floor(hex.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  const ba = hexToBytes(a);
  const bb = hexToBytes(b);
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) {
    diff |= ba[i] ^ bb[i];
  }
  return diff === 0;
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

async function hashPassword(password, saltHex) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: hexToBytes(saltHex),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

function randomHex(byteLength) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function computeRank(score, maxCombo) {
  if (score >= 14000 || (score >= 8000 && maxCombo >= 55)) return 'S';
  if (score >= 6000 || maxCombo >= 32) return 'A';
  if (score >= 2400 || maxCombo >= 15) return 'B';
  return 'C';
}

function sanitizeUsername(raw) {
  if (typeof raw !== 'string') return { error: '请输入用户名' };
  const trimmed = raw.trim();
  const len = [...trimmed].length;
  if (len < 2 || len > 20) {
    return { error: '用户名长度需为 2～20 个字符' };
  }
  // 屏蔽控制字符与尖括号，防止注入异常显示
  if (/[\u0000-\u001F\u007F<>]/.test(trimmed)) {
    return { error: '用户名包含不支持的特殊字符' };
  }
  if (/^\s*$/.test(trimmed)) {
    return { error: '用户名不能为空白' };
  }
  return { username: trimmed, usernameNorm: trimmed.toLowerCase() };
}

function validatePassword(raw) {
  if (typeof raw !== 'string') return { error: '请输入密码' };
  if (raw.length < 6 || raw.length > 64) {
    return { error: '密码长度需为 6～64 位' };
  }
  return { password: raw };
}

function formatUserRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    bestScore: row.best_score,
    bestCombo: row.best_combo,
    bestPerfect: row.best_perfect,
    bestBossClear: row.best_boss_clear,
    bestRank: row.best_rank,
    bestChar: row.best_char,
    gamesPlayed: row.games_played,
    updatedAt: row.updated_at,
  };
}

async function readJsonBody(request) {
  try {
    const contentLength = Number(request.headers.get('content-length') || 0);
    if (contentLength > 16384) return { error: '请求体过大' };
    const text = await request.text();
    if (text.length > 16384) return { error: '请求体过大' };
    return { data: JSON.parse(text || '{}') };
  } catch {
    return { error: 'JSON 格式无效' };
  }
}

async function createSession(db, userId) {
  const token = randomHex(32);
  const tokenHash = await sha256Hex(token);
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;

  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
    db.prepare(
      'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
    ).bind(tokenHash, userId, expiresAt, now),
  ]);

  return { token, expiresAt };
}

function extractBearerToken(request) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const token = auth.slice(7).trim();
  return token.length >= 32 && token.length <= 128 ? token : null;
}

async function getAuthenticatedUser(db, request) {
  const token = extractBearerToken(request);
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const now = Date.now();

  const row = await db.prepare(`
    SELECT u.id, u.username, u.username_norm, u.best_score, u.best_combo,
           u.best_perfect, u.best_boss_clear, u.best_rank, u.best_char,
           u.games_played, u.created_at, u.updated_at, s.expires_at
    FROM sessions s
    INNER JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?
    LIMIT 1
  `).bind(tokenHash, now).first();

  if (!row) return null;
  return { user: row, tokenHash };
}

async function getUserRankAndTotal(db, userRow) {
  const totalRow = await db.prepare(
    'SELECT COUNT(*) AS total FROM users WHERE best_score > 0'
  ).first();
  const totalPlayers = Number(totalRow?.total || 0);

  if (!userRow || userRow.best_score <= 0) {
    return { rank: null, totalPlayers };
  }

  const rankRow = await db.prepare(`
    SELECT COUNT(*) + 1 AS rank
    FROM users
    WHERE best_score > 0 AND (
      best_score > ?
      OR (best_score = ? AND best_combo > ?)
      OR (best_score = ? AND best_combo = ? AND updated_at < ?)
    )
  `).bind(
    userRow.best_score,
    userRow.best_score, userRow.best_combo,
    userRow.best_score, userRow.best_combo, userRow.updated_at
  ).first();

  return {
    rank: Number(rankRow?.rank || 1),
    totalPlayers,
  };
}

async function handleRegister(request, env) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400);

  const uCheck = sanitizeUsername(parsed.data.username);
  if (uCheck.error) return jsonResponse({ error: uCheck.error }, 400);

  const pCheck = validatePassword(parsed.data.password);
  if (pCheck.error) return jsonResponse({ error: pCheck.error }, 400);

  const exists = await env.DB.prepare(
    'SELECT id FROM users WHERE username_norm = ? LIMIT 1'
  ).bind(uCheck.usernameNorm).first();
  if (exists) {
    return jsonResponse({ error: '该用户名已被注册，请换一个独特昵称' }, 409);
  }

  const saltHex = randomHex(16);
  const hashHex = await hashPassword(pCheck.password, saltHex);
  const now = Date.now();

  let userRow;
  try {
    userRow = await env.DB.prepare(`
      INSERT INTO users (username, username_norm, password_hash, password_salt, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      RETURNING id, username, best_score, best_combo, best_perfect, best_boss_clear,
                best_rank, best_char, games_played, updated_at
    `).bind(
      uCheck.username,
      uCheck.usernameNorm,
      hashHex,
      saltHex,
      now,
      now
    ).first();
  } catch (err) {
    const msg = String(err?.message || err);
    if (msg.includes('UNIQUE') || msg.includes('constraint')) {
      return jsonResponse({ error: '该用户名已被注册，请换一个独特昵称' }, 409);
    }
    throw err;
  }

  const session = await createSession(env.DB, userRow.id);
  const { rank, totalPlayers } = await getUserRankAndTotal(env.DB, userRow);

  logEvent('info', 'auth.register', { userId: userRow.id, username: userRow.username });
  return jsonResponse({
    token: session.token,
    expiresAt: session.expiresAt,
    user: formatUserRow(userRow),
    rank,
    totalPlayers,
  }, 201);
}

async function handleLogin(request, env) {
  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400);

  const uCheck = sanitizeUsername(parsed.data.username);
  if (uCheck.error) return jsonResponse({ error: '用户名或密码错误' }, 401);

  const pCheck = validatePassword(parsed.data.password);
  if (pCheck.error) return jsonResponse({ error: '用户名或密码错误' }, 401);

  const userRow = await env.DB.prepare(`
    SELECT id, username, username_norm, password_hash, password_salt,
           best_score, best_combo, best_perfect, best_boss_clear,
           best_rank, best_char, games_played, updated_at
    FROM users
    WHERE username_norm = ?
    LIMIT 1
  `).bind(uCheck.usernameNorm).first();

  if (!userRow) {
    return jsonResponse({ error: '用户名或密码错误' }, 401);
  }

  const computedHash = await hashPassword(pCheck.password, userRow.password_salt);
  if (!timingSafeEqualHex(computedHash, userRow.password_hash)) {
    logEvent('warn', 'auth.login_failed', { usernameNorm: uCheck.usernameNorm });
    return jsonResponse({ error: '用户名或密码错误' }, 401);
  }

  const session = await createSession(env.DB, userRow.id);
  const { rank, totalPlayers } = await getUserRankAndTotal(env.DB, userRow);

  logEvent('info', 'auth.login', { userId: userRow.id, username: userRow.username });
  return jsonResponse({
    token: session.token,
    expiresAt: session.expiresAt,
    user: formatUserRow(userRow),
    rank,
    totalPlayers,
  });
}

async function handleLogout(request, env) {
  const token = extractBearerToken(request);
  if (token) {
    const tokenHash = await sha256Hex(token);
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
  }
  return jsonResponse({ ok: true });
}

async function handleMe(request, env) {
  const auth = await getAuthenticatedUser(env.DB, request);
  if (!auth) return jsonResponse({ error: '登录状态已失效，请重新登录' }, 401);

  const { rank, totalPlayers } = await getUserRankAndTotal(env.DB, auth.user);
  const historyRes = await env.DB.prepare(`
    SELECT score, max_combo, perfect_count, boss_kills, rank, char_id, created_at
    FROM score_history
    WHERE user_id = ?
    ORDER BY created_at DESC
    LIMIT 6
  `).bind(auth.user.id).all();

  return jsonResponse({
    user: formatUserRow(auth.user),
    rank,
    totalPlayers,
    recentScores: (historyRes.results || []).map(r => ({
      score: r.score,
      maxCombo: r.max_combo,
      perfectCount: r.perfect_count,
      bossKills: r.boss_kills,
      rank: r.rank,
      charId: r.char_id,
      createdAt: r.created_at,
    })),
  });
}

function clampNonNegInt(val, maxVal) {
  const n = Math.floor(Number(val));
  if (!Number.isFinite(n) || n < 0 || n > maxVal) return null;
  return n;
}

async function handleSubmitScore(request, env) {
  const auth = await getAuthenticatedUser(env.DB, request);
  if (!auth) return jsonResponse({ error: '请先登录后再上传得分' }, 401);

  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400);

  const score = clampNonNegInt(parsed.data.score, MAX_SCORE);
  const maxCombo = clampNonNegInt(parsed.data.maxCombo ?? 0, MAX_COMBO);
  const perfectCount = clampNonNegInt(parsed.data.perfectCount ?? 0, MAX_PERFECT);
  const bossKills = clampNonNegInt(parsed.data.bossKills ?? 0, MAX_BOSS);
  const durationSec = clampNonNegInt(parsed.data.durationSec ?? 0, 86400) ?? 0;

  if (score === null || maxCombo === null || perfectCount === null || bossKills === null) {
    return jsonResponse({ error: '提交的成绩参数不合法' }, 400);
  }

  const rawChar = typeof parsed.data.charId === 'string' ? parsed.data.charId : 'player1';
  const charId = ALLOWED_CHARS.has(rawChar) ? rawChar : 'player1';
  const gradeRank = computeRank(score, maxCombo);
  const now = Date.now();

  // 轻微频控：避免脚本瞬间连刷接口
  const lastRow = await env.DB.prepare(
    'SELECT created_at FROM score_history WHERE user_id = ? ORDER BY created_at DESC LIMIT 1'
  ).bind(auth.user.id).first();
  if (lastRow && now - Number(lastRow.created_at) < SUBMIT_COOLDOWN_MS) {
    return jsonResponse({ error: '提交过于频繁，请稍候再试' }, 429);
  }

  const prevRankInfo = await getUserRankAndTotal(env.DB, auth.user);
  const isNewBest = score > auth.user.best_score
    || (score === auth.user.best_score && maxCombo > auth.user.best_combo);

  // 批量原子写入：始终记录对局历史与场次，仅在打破个人最高分时更新排行成绩
  await env.DB.batch([
    env.DB.prepare(`
      INSERT INTO score_history (user_id, score, max_combo, perfect_count, boss_kills, rank, char_id, duration_sec, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(auth.user.id, score, maxCombo, perfectCount, bossKills, gradeRank, charId, durationSec, now),

    env.DB.prepare(`
      UPDATE users
      SET games_played = games_played + 1
      WHERE id = ?
    `).bind(auth.user.id),

    env.DB.prepare(`
      UPDATE users
      SET best_score = ?,
          best_combo = ?,
          best_perfect = ?,
          best_boss_clear = ?,
          best_rank = ?,
          best_char = ?,
          updated_at = ?
      WHERE id = ?
        AND (? > best_score OR (? = best_score AND ? > best_combo))
    `).bind(
      score, maxCombo, perfectCount, bossKills, gradeRank, charId, now,
      auth.user.id,
      score, score, maxCombo
    ),
  ]);

  const updatedUser = await env.DB.prepare(`
    SELECT id, username, best_score, best_combo, best_perfect, best_boss_clear,
           best_rank, best_char, games_played, updated_at
    FROM users
    WHERE id = ?
    LIMIT 1
  `).bind(auth.user.id).first();

  const nextRankInfo = await getUserRankAndTotal(env.DB, updatedUser);

  logEvent('info', 'score.submit', {
    userId: auth.user.id,
    score,
    maxCombo,
    isNewBest,
    rank: nextRankInfo.rank,
  });

  return jsonResponse({
    ok: true,
    isNewBest,
    previousRank: prevRankInfo.rank,
    rank: nextRankInfo.rank,
    totalPlayers: nextRankInfo.totalPlayers,
    user: formatUserRow(updatedUser),
  });
}

async function handleLeaderboard(request, env, url) {
  const rawLimit = Number(url.searchParams.get('limit') || 50);
  const limit = Math.max(1, Math.min(100, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 50));

  const auth = await getAuthenticatedUser(env.DB, request);
  const myUserId = auth ? auth.user.id : null;

  const listRes = await env.DB.prepare(`
    SELECT id, username, best_score, best_combo, best_perfect, best_boss_clear,
           best_rank, best_char, games_played, updated_at
    FROM users
    WHERE best_score > 0
    ORDER BY best_score DESC, best_combo DESC, updated_at ASC
    LIMIT ?
  `).bind(limit).all();

  const totalRow = await env.DB.prepare(
    'SELECT COUNT(*) AS total FROM users WHERE best_score > 0'
  ).first();
  const totalPlayers = Number(totalRow?.total || 0);

  const items = (listRes.results || []).map((row, idx) => ({
    rank: idx + 1,
    username: row.username,
    bestScore: row.best_score,
    bestCombo: row.best_combo,
    bestPerfect: row.best_perfect,
    bestBossClear: row.best_boss_clear,
    bestRank: row.best_rank,
    bestChar: row.best_char,
    gamesPlayed: row.games_played,
    updatedAt: row.updated_at,
    isMe: myUserId !== null && row.id === myUserId,
  }));

  let myRank = null;
  let me = null;
  if (auth) {
    me = formatUserRow(auth.user);
    const rankInfo = await getUserRankAndTotal(env.DB, auth.user);
    myRank = rankInfo.rank;
  }

  return jsonResponse({
    items,
    totalPlayers,
    myRank,
    me,
    updatedAt: Date.now(),
  });
}

export default {
  async fetch(request, env) {
    const start = Date.now();
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    try {
      let res;
      if (method === 'GET' && (path === '/' || path === '/api/health')) {
        res = jsonResponse({ ok: true, service: 'miaosirun-api', db: 'd1', time: Date.now() });
      } else if (method === 'POST' && path === '/api/auth/register') {
        res = await handleRegister(request, env);
      } else if (method === 'POST' && path === '/api/auth/login') {
        res = await handleLogin(request, env);
      } else if (method === 'POST' && path === '/api/auth/logout') {
        res = await handleLogout(request, env);
      } else if (method === 'GET' && path === '/api/auth/me') {
        res = await handleMe(request, env);
      } else if (method === 'POST' && path === '/api/scores') {
        res = await handleSubmitScore(request, env);
      } else if (method === 'GET' && path === '/api/leaderboard') {
        res = await handleLeaderboard(request, env, url);
      } else {
        res = jsonResponse({ error: '接口不存在' }, 404);
      }

      logEvent('info', 'http.request', {
        method,
        path,
        status: res.status,
        durationMs: Date.now() - start,
      });
      return res;
    } catch (err) {
      logEvent('error', 'http.error', {
        method,
        path,
        durationMs: Date.now() - start,
        error: String(err?.message || err),
      });
      return jsonResponse({ error: '服务器开小差了，请稍后重试' }, 500);
    }
  },
};
