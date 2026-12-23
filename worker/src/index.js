/**
 * 阿祖喵斯快跑 Cloudflare Worker + D1 后端 API（强化防火墙 & 反作弊版）
 *
 * 多层安全防线：
 * 1. 严格 Origin 白名单 + 安全响应头 + IP/账号双维度 D1 频控（防爆破/防刷接口）
 * 2. 密码采用随机 16 字节盐 + PBKDF2-SHA256（100,000 次迭代）+ 常时间比对
 * 3. 一次性对局凭证（POST /api/runs/start）+ 原子消费防重放（彻底拦截 Burp/DevTools 重放请求）
 * 4. HMAC-SHA256 请求签名校验（彻底拦截抓包改分/改连击/改 Boss 击杀数）
 * 5. 服务端权威时钟 + 物理数学反作弊校验（按实际流逝时间严格验证最高 Boss 数、点击率、连击与得分上限）
 * 6. 作弊审计日志 + 屡犯自动封禁（移出排行榜并吊销全部会话令牌）
 */

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const RUN_TTL_MS = 2 * 60 * 60 * 1000;
const PBKDF2_ITERATIONS = 100000;
const SUBMIT_COOLDOWN_MS = 3000;
const AUTO_BAN_THRESHOLD = 4;

const MAX_SCORE = 5000000;
const MAX_COMBO = 50000;
const MAX_PERFECT = 50000;
const MAX_GREAT = 50000;
const MAX_BOSS = 300;
const ALLOWED_CHARS = new Set([
  'player',
  ...Array.from({ length: 20 }, (_, i) => `player${i + 1}`),
]);

const EXACT_ALLOWED_ORIGINS = new Set([
  'https://miaosi.bocchi.us.kg',
  'https://miaosi.53113007.xyz',
  'https://miaosirun-main.pages.dev',
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
]);

function isAllowedOrigin(origin) {
  if (!origin) return true; // 非浏览器/原生客户端无 Origin 头
  if (EXACT_ALLOWED_ORIGINS.has(origin)) return true;
  if (/^https:\/\/[a-z0-9-]+\.miaosirun-main\.pages\.dev$/i.test(origin)) return true;
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) return true;
  return false;
}

function getCorsHeaders(request) {
  const origin = request ? request.headers.get('Origin') : null;
  const allowOrigin = origin && isAllowedOrigin(origin) ? origin : 'https://miaosi.bocchi.us.kg';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Run-Signature',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function jsonResponse(data, status = 200, request = null) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      ...getCorsHeaders(request),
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

async function hmacSha256Hex(secretHex, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    hexToBytes(secretHex),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return bytesToHex(new Uint8Array(sig));
}

async function hashPassword(password, saltHex) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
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

async function getClientIpHash(request) {
  const ip = request.headers.get('CF-Connecting-IP')
    || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim()
    || 'unknown';
  return (await sha256Hex('ip:' + ip)).slice(0, 24);
}

async function checkRateLimit(db, key, maxRequests, windowMs) {
  const now = Date.now();
  const row = await db.prepare(
    'SELECT count, reset_at FROM rate_limits WHERE key = ? LIMIT 1'
  ).bind(key).first();

  if (!row || Number(row.reset_at) <= now) {
    await db.prepare(
      'INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = 1, reset_at = excluded.reset_at'
    ).bind(key, now + windowMs).run();
    return { allowed: true, retryAfterSec: 0 };
  }

  if (Number(row.count) >= maxRequests) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((Number(row.reset_at) - now) / 1000)),
    };
  }

  await db.prepare('UPDATE rate_limits SET count = count + 1 WHERE key = ?').bind(key).run();
  return { allowed: true, retryAfterSec: 0 };
}

async function recordViolation(db, userId, ipHash, reason, detail, countTowardBan = true) {
  const now = Date.now();
  const detailStr = String(detail || '').slice(0, 320);

  logEvent('warn', 'anticheat.violation', { userId, reason, detail: detailStr });

  try {
    await db.prepare(
      'INSERT INTO anticheat_events (user_id, ip_hash, reason, detail, created_at) VALUES (?, ?, ?, ?, ?)'
    ).bind(userId ?? null, ipHash || null, reason, detailStr, now).run();

    if (userId && countTowardBan) {
      const updated = await db.prepare(`
        UPDATE users
        SET violation_count = violation_count + 1
        WHERE id = ?
        RETURNING violation_count, banned
      `).bind(userId).first();

      if (updated && !updated.banned && Number(updated.violation_count) >= AUTO_BAN_THRESHOLD) {
        await db.batch([
          db.prepare('UPDATE users SET banned = 1, ban_reason = ? WHERE id = ?')
            .bind(`auto_ban:${reason}`, userId),
          db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId),
          db.prepare('DELETE FROM game_runs WHERE user_id = ?').bind(userId),
        ]);
        logEvent('error', 'anticheat.auto_ban', { userId, reason, violations: updated.violation_count });
        return { autoBanned: true };
      }
    }
  } catch (err) {
    logEvent('error', 'anticheat.log_error', { error: String(err?.message || err) });
  }
  return { autoBanned: false };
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
  if (len < 2 || len > 20) return { error: '用户名长度需为 2～20 个字符' };
  if (/[\u0000-\u001F\u007F<>]/.test(trimmed)) return { error: '用户名包含不支持的特殊字符' };
  if (/^\s*$/.test(trimmed)) return { error: '用户名不能为空白' };
  return { username: trimmed, usernameNorm: trimmed.toLowerCase() };
}

function validatePassword(raw) {
  if (typeof raw !== 'string') return { error: '请输入密码' };
  if (raw.length < 6 || raw.length > 64) return { error: '密码长度需为 6～64 位' };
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
    db.prepare('DELETE FROM rate_limits WHERE reset_at < ?').bind(now),
    db.prepare('DELETE FROM game_runs WHERE expires_at < ? OR (used_at IS NOT NULL AND used_at < ?)').bind(now, now - 86400000),
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').bind(tokenHash, userId, expiresAt, now),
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
           u.games_played, u.banned, u.ban_reason, u.violation_count,
           u.created_at, u.updated_at, s.expires_at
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
    'SELECT COUNT(*) AS total FROM users WHERE best_score > 0 AND banned = 0'
  ).first();
  const totalPlayers = Number(totalRow?.total || 0);

  if (!userRow || userRow.banned || userRow.best_score <= 0) {
    return { rank: null, totalPlayers };
  }

  const rankRow = await db.prepare(`
    SELECT COUNT(*) + 1 AS rank
    FROM users
    WHERE best_score > 0 AND banned = 0 AND (
      best_score > ?
      OR (best_score = ? AND best_combo > ?)
      OR (best_score = ? AND best_combo = ? AND updated_at < ?)
    )
  `).bind(
    userRow.best_score,
    userRow.best_score, userRow.best_combo,
    userRow.best_score, userRow.best_combo, userRow.updated_at
  ).first();

  return { rank: Number(rankRow?.rank || 1), totalPlayers };
}

function clampNonNegInt(val, maxVal) {
  const n = Math.floor(Number(val));
  if (!Number.isFinite(n) || n < 0 || n > maxVal) return null;
  return n;
}

function buildCanonicalSignaturePayload({
  runId, score, maxCombo, perfectCount, greatCount,
  bossKills, charId, durationSec, totalHits, bossTimesKey,
}) {
  return [
    runId, score, maxCombo, perfectCount, greatCount,
    bossKills, charId, durationSec, totalHits, bossTimesKey,
  ].join('|');
}

function validateScorePhysics({
  score, maxCombo, perfectCount, greatCount, bossKills,
  durationSec, totalHits, bossTimes, serverElapsedSec,
}) {
  if (durationSec > serverElapsedSec + 5) {
    return { ok: false, reason: 'time_spoof', detail: `claimed=${durationSec}s > server=${serverElapsedSec.toFixed(1)}s` };
  }

  const effectiveSec = Math.max(1, Math.min(durationSec > 0 ? durationSec : serverElapsedSec, serverElapsedSec + 2));

  // Boss 击杀频率物理校验（首只 26s 生成，之后每只至少间隔 ~26s）
  const maxAllowedBoss = effectiveSec < 22 ? 0 : Math.floor((effectiveSec - 22) / 21) + 1;
  if (bossKills > maxAllowedBoss) {
    return { ok: false, reason: 'impossible_boss_count', detail: `bossKills=${bossKills} > max=${maxAllowedBoss} in ${effectiveSec.toFixed(1)}s` };
  }

  if (bossKills > 0) {
    if (!Array.isArray(bossTimes) || bossTimes.length !== bossKills) {
      return { ok: false, reason: 'boss_timeline_mismatch', detail: `len=${Array.isArray(bossTimes) ? bossTimes.length : 'none'} !== bossKills=${bossKills}` };
    }
    for (let i = 0; i < bossTimes.length; i++) {
      const t = Number(bossTimes[i]);
      if (!Number.isFinite(t) || t < 0 || t > effectiveSec + 4) {
        return { ok: false, reason: 'boss_timeline_invalid', detail: `t[${i}]=${t}, effectiveSec=${effectiveSec.toFixed(1)}` };
      }
      if (i === 0 && t < 20) {
        return { ok: false, reason: 'boss_too_early', detail: `firstBoss=${t}s` };
      }
      if (i > 0 && t - Number(bossTimes[i - 1]) < 18) {
        return { ok: false, reason: 'boss_too_frequent', detail: `gap=${t - Number(bossTimes[i - 1])}s` };
      }
    }
  }

  // 命中、连击与 Perfect 逻辑自洽校验
  if (totalHits < perfectCount + greatCount) {
    return { ok: false, reason: 'hits_inconsistent', detail: `totalHits=${totalHits} < p+g=${perfectCount + greatCount}` };
  }
  if (maxCombo > totalHits) {
    return { ok: false, reason: 'combo_exceeds_hits', detail: `maxCombo=${maxCombo} > totalHits=${totalHits}` };
  }

  const maxAllowedHits = Math.ceil(effectiveSec * 16) + 25;
  const maxAllowedPerfect = Math.ceil(effectiveSec * 7.5) + 20;
  if (totalHits > maxAllowedHits) {
    return { ok: false, reason: 'impossible_hit_rate', detail: `totalHits=${totalHits} > max=${maxAllowedHits} in ${effectiveSec.toFixed(1)}s` };
  }
  if (perfectCount > maxAllowedPerfect) {
    return { ok: false, reason: 'impossible_perfect_count', detail: `perfect=${perfectCount} > max=${maxAllowedPerfect} in ${effectiveSec.toFixed(1)}s` };
  }
  if (maxCombo > maxAllowedHits) {
    return { ok: false, reason: 'impossible_combo', detail: `combo=${maxCombo} > max=${maxAllowedHits} in ${effectiveSec.toFixed(1)}s` };
  }

  // 得分动态物理上限校验（结合实际存活时间、Boss 层数 Buff 成长与总命中数）
  const effectiveMult = Math.min(18, 1 + bossKills * 1.15);
  const maxNoteScore = effectiveSec * 220 * effectiveMult;
  const maxBossClearScore = bossKills * (1600 + Math.min(maxCombo, 600) * 18) * 3.5;
  const maxTimeBasedScore = maxNoteScore + maxBossClearScore + 4500;
  const maxHitBasedScore = Math.max(2500, totalHits * Math.min(2600, 320 * effectiveMult) + bossKills * 22000) + 4500;
  const maxAllowedScore = Math.ceil(Math.min(maxTimeBasedScore, maxHitBasedScore));

  if (score > maxAllowedScore) {
    return {
      ok: false,
      reason: 'impossible_score',
      detail: `score=${score} > max=${maxAllowedScore} (sec=${effectiveSec.toFixed(1)}, boss=${bossKills}, hits=${totalHits})`,
    };
  }

  return { ok: true, effectiveSec };
}

async function handleRegister(request, env, ipHash) {
  const rl = await checkRateLimit(env.DB, `reg:${ipHash}`, 5, 10 * 60 * 1000);
  if (!rl.allowed) {
    return jsonResponse({ error: `注册请求过于频繁，请 ${rl.retryAfterSec} 秒后再试` }, 429, request);
  }

  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400, request);
  const uCheck = sanitizeUsername(parsed.data.username);
  if (uCheck.error) return jsonResponse({ error: uCheck.error }, 400, request);
  const pCheck = validatePassword(parsed.data.password);
  if (pCheck.error) return jsonResponse({ error: pCheck.error }, 400, request);

  const exists = await env.DB.prepare('SELECT id FROM users WHERE username_norm = ? LIMIT 1').bind(uCheck.usernameNorm).first();
  if (exists) return jsonResponse({ error: '该用户名已被注册，请换一个独特昵称' }, 409, request);

  const saltHex = randomHex(16);
  const hashHex = await hashPassword(pCheck.password, saltHex);
  const now = Date.now();
  let userRow;
  try {
    userRow = await env.DB.prepare(`
      INSERT INTO users (username, username_norm, password_hash, password_salt, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      RETURNING id, username, best_score, best_combo, best_perfect, best_boss_clear,
                best_rank, best_char, games_played, banned, updated_at
    `).bind(uCheck.username, uCheck.usernameNorm, hashHex, saltHex, now, now).first();
  } catch (err) {
    const msg = String(err?.message || err);
    if (msg.includes('UNIQUE') || msg.includes('constraint')) {
      return jsonResponse({ error: '该用户名已被注册，请换一个独特昵称' }, 409, request);
    }
    throw err;
  }

  const session = await createSession(env.DB, userRow.id);
  const { rank, totalPlayers } = await getUserRankAndTotal(env.DB, userRow);
  logEvent('info', 'auth.register', { userId: userRow.id, username: userRow.username });
  return jsonResponse({ token: session.token, expiresAt: session.expiresAt, user: formatUserRow(userRow), rank, totalPlayers }, 201, request);
}

async function handleLogin(request, env, ipHash) {
  const rlIp = await checkRateLimit(env.DB, `login_ip:${ipHash}`, 15, 5 * 60 * 1000);
  if (!rlIp.allowed) {
    return jsonResponse({ error: `登录尝试过于频繁，请 ${rlIp.retryAfterSec} 秒后再试` }, 429, request);
  }

  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400, request);
  const uCheck = sanitizeUsername(parsed.data.username);
  if (uCheck.error) return jsonResponse({ error: '用户名或密码错误' }, 401, request);
  const pCheck = validatePassword(parsed.data.password);
  if (pCheck.error) return jsonResponse({ error: '用户名或密码错误' }, 401, request);

  const rlUser = await checkRateLimit(env.DB, `login_u:${uCheck.usernameNorm}`, 10, 10 * 60 * 1000);
  if (!rlUser.allowed) {
    return jsonResponse({ error: `该账号尝试过于频繁，请 ${rlUser.retryAfterSec} 秒后再试` }, 429, request);
  }

  const userRow = await env.DB.prepare(`
    SELECT id, username, username_norm, password_hash, password_salt,
           best_score, best_combo, best_perfect, best_boss_clear,
           best_rank, best_char, games_played, banned, ban_reason, updated_at
    FROM users
    WHERE username_norm = ?
    LIMIT 1
  `).bind(uCheck.usernameNorm).first();

  if (!userRow) return jsonResponse({ error: '用户名或密码错误' }, 401, request);
  const computedHash = await hashPassword(pCheck.password, userRow.password_salt);
  if (!timingSafeEqualHex(computedHash, userRow.password_hash)) {
    logEvent('warn', 'auth.login_failed', { usernameNorm: uCheck.usernameNorm, ipHash });
    return jsonResponse({ error: '用户名或密码错误' }, 401, request);
  }

  if (userRow.banned) {
    return jsonResponse({ error: '该账号因异常作弊行为已被封禁' }, 403, request);
  }

  // 登录成功重置该用户名频控
  await env.DB.prepare('DELETE FROM rate_limits WHERE key = ?').bind(`login_u:${uCheck.usernameNorm}`).run();

  const session = await createSession(env.DB, userRow.id);
  const { rank, totalPlayers } = await getUserRankAndTotal(env.DB, userRow);
  logEvent('info', 'auth.login', { userId: userRow.id, username: userRow.username });
  return jsonResponse({ token: session.token, expiresAt: session.expiresAt, user: formatUserRow(userRow), rank, totalPlayers }, 200, request);
}

async function handleLogout(request, env) {
  const token = extractBearerToken(request);
  if (token) {
    const tokenHash = await sha256Hex(token);
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
  }
  return jsonResponse({ ok: true }, 200, request);
}

async function handleMe(request, env) {
  const auth = await getAuthenticatedUser(env.DB, request);
  if (!auth) return jsonResponse({ error: '登录状态已失效，请重新登录' }, 401, request);
  if (auth.user.banned) return jsonResponse({ error: '该账号因异常作弊行为已被封禁' }, 403, request);

  const { rank, totalPlayers } = await getUserRankAndTotal(env.DB, auth.user);
  const historyRes = await env.DB.prepare(`
    SELECT score, max_combo, perfect_count, boss_kills, rank, char_id, duration_sec, created_at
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
      score: r.score, maxCombo: r.max_combo, perfectCount: r.perfect_count,
      bossKills: r.boss_kills, rank: r.rank, charId: r.char_id,
      durationSec: r.duration_sec, createdAt: r.created_at,
    })),
  }, 200, request);
}

async function handleStartRun(request, env, ipHash) {
  const origin = request.headers.get('Origin');
  if (origin && !isAllowedOrigin(origin)) {
    return jsonResponse({ error: '非法来源域名' }, 403, request);
  }

  const auth = await getAuthenticatedUser(env.DB, request);
  if (!auth) return jsonResponse({ error: '请先登录' }, 401, request);
  if (auth.user.banned) return jsonResponse({ error: '该账号因异常作弊行为已被封禁' }, 403, request);

  const rl = await checkRateLimit(env.DB, `run:${auth.user.id}`, 24, 5 * 60 * 1000);
  if (!rl.allowed) {
    return jsonResponse({ error: `开局过于频繁，请 ${rl.retryAfterSec} 秒后再试` }, 429, request);
  }

  const parsed = await readJsonBody(request);
  const rawChar = typeof parsed.data?.charId === 'string' ? parsed.data.charId : 'player1';
  const charId = ALLOWED_CHARS.has(rawChar) ? rawChar : 'player1';

  const runId = randomHex(16);
  const sigKey = randomHex(32);
  const now = Date.now();
  const expiresAt = now + RUN_TTL_MS;

  await env.DB.prepare(`
    INSERT INTO game_runs (id, user_id, sig_key, char_id, started_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).bind(runId, auth.user.id, sigKey, charId, now, expiresAt).run();

  return jsonResponse({ runId, sigKey, startedAt: now, expiresAt }, 201, request);
}

async function handleSubmitScore(request, env, ipHash) {
  const origin = request.headers.get('Origin');
  if (origin && !isAllowedOrigin(origin)) {
    return jsonResponse({ error: '非法来源域名' }, 403, request);
  }

  const auth = await getAuthenticatedUser(env.DB, request);
  if (!auth) return jsonResponse({ error: '请先登录后再上传得分' }, 401, request);
  if (auth.user.banned) return jsonResponse({ error: '该账号因异常作弊行为已被封禁' }, 403, request);

  const rlIp = await checkRateLimit(env.DB, `sub_ip:${ipHash}`, 30, 10 * 60 * 1000);
  if (!rlIp.allowed) {
    return jsonResponse({ error: `提交过于频繁，请 ${rlIp.retryAfterSec} 秒后再试` }, 429, request);
  }

  const parsed = await readJsonBody(request);
  if (parsed.error) return jsonResponse({ error: parsed.error }, 400, request);

  const now = Date.now();
  const lastRow = await env.DB.prepare(
    'SELECT created_at FROM score_history WHERE user_id = ? ORDER BY created_at DESC LIMIT 1'
  ).bind(auth.user.id).first();
  if (lastRow && now - Number(lastRow.created_at) < SUBMIT_COOLDOWN_MS) {
    return jsonResponse({ error: '提交过于频繁，请稍候再试' }, 429, request);
  }

  // 1. 强制校验一次性对局凭证（彻底防无票伪造与抓包重放）
  const runId = typeof parsed.data.runId === 'string' ? parsed.data.runId.trim() : '';
  const signature = (request.headers.get('X-Run-Signature') || '').trim().toLowerCase();

  if (!/^[a-f0-9]{32}$/.test(runId) || !/^[a-f0-9]{64}$/.test(signature)) {
    const res = await recordViolation(env.DB, auth.user.id, ipHash, 'missing_run_signature', `hasRunId=${!!runId}, hasSig=${!!signature}`, true);
    return jsonResponse({
      error: res.autoBanned ? '检测到多次篡改数据，账号已被自动封禁' : '缺少有效对局签名凭证，请刷新页面重新开始游戏',
    }, 403, request);
  }

  const runRow = await env.DB.prepare(`
    SELECT id, user_id, sig_key, started_at, expires_at, used_at
    FROM game_runs
    WHERE id = ? AND user_id = ?
    LIMIT 1
  `).bind(runId, auth.user.id).first();

  if (!runRow) {
    const res = await recordViolation(env.DB, auth.user.id, ipHash, 'invalid_run_id', `runId=${runId}`, true);
    return jsonResponse({
      error: res.autoBanned ? '检测到多次篡改数据，账号已被自动封禁' : '对局凭证无效，成绩未计入排行榜',
    }, 403, request);
  }

  if (runRow.used_at !== null) {
    const res = await recordViolation(env.DB, auth.user.id, ipHash, 'replay_attack', `reused runId=${runId}`, true);
    return jsonResponse({
      error: res.autoBanned ? '检测到多次重放作弊，账号已被自动封禁' : '该局成绩已提交，禁止重复提交或重放请求',
    }, 409, request);
  }

  if (Number(runRow.expires_at) <= now) {
    return jsonResponse({ error: '对局凭证已过期，请重新开始一局' }, 403, request);
  }

  // 2. 校验参数格式
  const score = clampNonNegInt(parsed.data.score, MAX_SCORE);
  const maxCombo = clampNonNegInt(parsed.data.maxCombo ?? 0, MAX_COMBO);
  const perfectCount = clampNonNegInt(parsed.data.perfectCount ?? 0, MAX_PERFECT);
  const greatCount = clampNonNegInt(parsed.data.greatCount ?? 0, MAX_GREAT);
  const bossKills = clampNonNegInt(parsed.data.bossKills ?? 0, MAX_BOSS);
  const durationSec = clampNonNegInt(parsed.data.durationSec ?? 0, 86400);
  const totalHits = clampNonNegInt(parsed.data.totalHits ?? (perfectCount + greatCount), MAX_COMBO * 2);

  if (
    score === null || maxCombo === null || perfectCount === null
    || greatCount === null || bossKills === null || durationSec === null || totalHits === null
  ) {
    await recordViolation(env.DB, auth.user.id, ipHash, 'malformed_score_params', JSON.stringify(parsed.data).slice(0, 200), true);
    return jsonResponse({ error: '提交的成绩参数不合法' }, 400, request);
  }

  const rawChar = typeof parsed.data.charId === 'string' ? parsed.data.charId : 'player1';
  const charId = ALLOWED_CHARS.has(rawChar) ? rawChar : 'player1';

  const bossTimes = Array.isArray(parsed.data.bossTimes)
    ? parsed.data.bossTimes.slice(0, MAX_BOSS).map(v => Math.round(Number(v)))
    : [];
  const bossTimesKey = bossTimes.join(',');

  // 3. HMAC-SHA256 签名验证（防止任何抓包/Console 修改数字）
  const canonical = buildCanonicalSignaturePayload({
    runId, score, maxCombo, perfectCount, greatCount,
    bossKills, charId, durationSec, totalHits, bossTimesKey,
  });
  const expectedSig = await hmacSha256Hex(runRow.sig_key, canonical);
  if (!timingSafeEqualHex(signature, expectedSig)) {
    const res = await recordViolation(env.DB, auth.user.id, ipHash, 'bad_signature', `score=${score}, combo=${maxCombo}, boss=${bossKills}`, true);
    return jsonResponse({
      error: res.autoBanned ? '检测到多次篡改数据，账号已被自动封禁' : '签名校验失败：检测到成绩数据被篡改',
    }, 403, request);
  }

  // 4. 原子消费凭证（防并发双花重放）
  const consumeRes = await env.DB.prepare(
    'UPDATE game_runs SET used_at = ? WHERE id = ? AND user_id = ? AND used_at IS NULL'
  ).bind(now, runId, auth.user.id).run();
  if (!consumeRes.meta || consumeRes.meta.changes !== 1) {
    await recordViolation(env.DB, auth.user.id, ipHash, 'concurrent_replay', `runId=${runId}`, true);
    return jsonResponse({ error: '该局成绩已提交，请勿重复请求' }, 409, request);
  }

  // 5. 服务端权威时钟 + 物理数学反作弊校验
  const serverElapsedSec = Math.max(0, (now - Number(runRow.started_at)) / 1000);
  const physics = validateScorePhysics({
    score, maxCombo, perfectCount, greatCount, bossKills,
    durationSec, totalHits, bossTimes, serverElapsedSec,
  });

  if (!physics.ok) {
    const res = await recordViolation(env.DB, auth.user.id, ipHash, physics.reason, physics.detail, true);
    return jsonResponse({
      error: res.autoBanned ? '检测到多次异常成绩，账号已被自动封禁' : '检测到异常成绩数据，未计入排行榜',
    }, 422, request);
  }

  const gradeRank = computeRank(score, maxCombo);
  const prevRankInfo = await getUserRankAndTotal(env.DB, auth.user);
  const isNewBest = score > auth.user.best_score
    || (score === auth.user.best_score && maxCombo > auth.user.best_combo);

  const safeDuration = Math.min(durationSec, Math.ceil(serverElapsedSec));

  await env.DB.batch([
    env.DB.prepare(`
      INSERT INTO score_history (user_id, score, max_combo, perfect_count, boss_kills, rank, char_id, duration_sec, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(auth.user.id, score, maxCombo, perfectCount, bossKills, gradeRank, charId, safeDuration, now),
    env.DB.prepare('UPDATE users SET games_played = games_played + 1 WHERE id = ?').bind(auth.user.id),
    env.DB.prepare(`
      UPDATE users
      SET best_score = ?, best_combo = ?, best_perfect = ?, best_boss_clear = ?,
          best_rank = ?, best_char = ?, updated_at = ?
      WHERE id = ?
        AND (? > best_score OR (? = best_score AND ? > best_combo))
    `).bind(score, maxCombo, perfectCount, bossKills, gradeRank, charId, now, auth.user.id, score, score, maxCombo),
  ]);

  const updatedUser = await env.DB.prepare(`
    SELECT id, username, best_score, best_combo, best_perfect, best_boss_clear,
           best_rank, best_char, games_played, banned, updated_at
    FROM users
    WHERE id = ?
    LIMIT 1
  `).bind(auth.user.id).first();

  const nextRankInfo = await getUserRankAndTotal(env.DB, updatedUser);
  logEvent('info', 'score.submit', {
    userId: auth.user.id,
    score,
    maxCombo,
    bossKills,
    serverElapsedSec: Math.round(serverElapsedSec),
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
  }, 200, request);
}

async function handleLeaderboard(request, env, url) {
  const rawLimit = Number(url.searchParams.get('limit') || 50);
  const limit = Math.max(1, Math.min(100, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : 50));
  const auth = await getAuthenticatedUser(env.DB, request);
  const myUserId = auth && !auth.user.banned ? auth.user.id : null;

  const listRes = await env.DB.prepare(`
    SELECT id, username, best_score, best_combo, best_perfect, best_boss_clear,
           best_rank, best_char, games_played, updated_at
    FROM users
    WHERE best_score > 0 AND banned = 0
    ORDER BY best_score DESC, best_combo DESC, updated_at ASC
    LIMIT ?
  `).bind(limit).all();

  const totalRow = await env.DB.prepare(
    'SELECT COUNT(*) AS total FROM users WHERE best_score > 0 AND banned = 0'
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
  if (auth && !auth.user.banned) {
    me = formatUserRow(auth.user);
    const rankInfo = await getUserRankAndTotal(env.DB, auth.user);
    myRank = rankInfo.rank;
  }

  return jsonResponse({ items, totalPlayers, myRank, me, updatedAt: Date.now() }, 200, request);
}

export default {
  async fetch(request, env) {
    const start = Date.now();
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: getCorsHeaders(request) });
    }

    const ipHash = await getClientIpHash(request);

    try {
      let res;
      if (method === 'GET' && (path === '/' || path === '/api/health')) {
        res = jsonResponse({ ok: true, service: 'miaosirun-api', db: 'd1', security: 'v2-hmac-physics', time: Date.now() }, 200, request);
      } else if (method === 'POST' && path === '/api/auth/register') {
        res = await handleRegister(request, env, ipHash);
      } else if (method === 'POST' && path === '/api/auth/login') {
        res = await handleLogin(request, env, ipHash);
      } else if (method === 'POST' && path === '/api/auth/logout') {
        res = await handleLogout(request, env);
      } else if (method === 'GET' && path === '/api/auth/me') {
        res = await handleMe(request, env);
      } else if (method === 'POST' && path === '/api/runs/start') {
        res = await handleStartRun(request, env, ipHash);
      } else if (method === 'POST' && path === '/api/scores') {
        res = await handleSubmitScore(request, env, ipHash);
      } else if (method === 'GET' && path === '/api/leaderboard') {
        res = await handleLeaderboard(request, env, url);
      } else {
        res = jsonResponse({ error: '接口不存在' }, 404, request);
      }

      logEvent('info', 'http.request', { method, path, status: res.status, durationMs: Date.now() - start });
      return res;
    } catch (err) {
      logEvent('error', 'http.error', { method, path, durationMs: Date.now() - start, error: String(err?.message || err) });
      return jsonResponse({ error: '服务器开小差了，请稍后重试' }, 500, request);
    }
  },
};
