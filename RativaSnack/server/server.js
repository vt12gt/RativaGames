'use strict';

const http = require('node:http');
const { URL } = require('node:url');
const { WebSocketServer, WebSocket } = require('ws');
const { firstAvailableRoom: selectAvailableRoom } = require('./room-allocator');

const PORT = Number(process.env.PORT || 8787);
const RATOPOLIS_API_URL = String(process.env.RATOPOLIS_API_URL || 'https://ratopolis-api-dev-v30.juniorgmj69.workers.dev').replace(/\/+$/, '');
const RATO_SNACK_API_URL = String(process.env.RATO_SNACK_API_URL || 'https://rato-snack-api-dev.juniorgmj69.workers.dev').replace(/\/+$/, '');
const PIX_CHALLENGE_API_URL = String(process.env.PIX_CHALLENGE_API_URL || 'https://rativasnack-pix-challenge-api-dev.juniorgmj69.workers.dev').replace(/\/+$/, '');
const ALLOWED_ORIGINS = new Set([
  'https://vt12gt.github.io',
  'https://ratopolis-cadastro-teste.pages.dev',
  'http://localhost:8158',
  'http://localhost:8787'
]);
const MAX_PLAYERS = 10;
const COUNTDOWN_MS = 5000;
const RECONNECT_GRACE_MS = 30000;

const rooms = new Map();
const socketsByUser = new Map();
const roomByUser = new Map();
const wsTickets = new Map();

function json(res, status, data, origin) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(origin && ALLOWED_ORIGINS.has(origin) ? {
      'Access-Control-Allow-Origin': origin,
      'Vary': 'Origin'
    } : {})
  });
  res.end(JSON.stringify({ s: status, ...data }));
}

function cors(req, res) {
  const origin = req.headers.origin || '';
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new Error('body_too_large');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function upstream(path, method, body, token) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  const response = await fetch(RATOPOLIS_API_URL + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(12000)
  });
  let data = {};
  try { data = await response.json(); } catch (_) {}
  return { status: response.status, data };
}

async function pixChallengeUpstream(path, method, body, token) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  const response = await fetch(PIX_CHALLENGE_API_URL + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(12000)
  });
  let data = {};
  try { data = await response.json(); } catch (_) {}
  return { status: response.status, data };
}
async function snackUpstream(path, method, body, token) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = 'Bearer ' + token;
  const response = await fetch(RATO_SNACK_API_URL + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(12000)
  });
  const raw = await response.text();
  let data;
  try { data = raw ? JSON.parse(raw) : {}; } catch (_) { data = { message: raw.slice(0, 500) }; }
  return { status: response.status, data };
}

function extractRatopolisPlayer(data) {
  if (!data || typeof data !== 'object') return null;
  const candidates = [
    data.jogador, data.player, data.user, data.usuario,
    data.data && data.data.jogador,
    data.data && data.data.player,
    data.data && data.data.user,
    data.data && data.data.usuario
  ];
  for (const user of candidates) {
    if (!user || typeof user !== 'object') continue;
    const id = user.id ?? user.user_id ?? user.userId;
    const nick = user.nickname ?? user.nick ?? user.username ?? user.nome;
    const level = Number(user.level ?? user.nivel ?? user.nível ?? 1) || 1;
    const xp = Number(user.xp ?? user.experience ?? 0) || 0;
    if (id != null && String(id).trim() && nick != null && String(nick).trim()) {
      const rawRoles = user.roles ?? user.role ?? user.cargos ?? user.permissions ?? [];
      const roles = (Array.isArray(rawRoles) ? rawRoles : [rawRoles]).map(r => String(typeof r === 'object' ? (r.id ?? r.slug ?? r.name ?? r.role ?? '') : r).toLowerCase().trim()).filter(Boolean);
      return { id: String(id), nick: String(nick), level, xp, roles };
    }
  }
  return null;
}

async function authenticate(token) {
  if (!token || token.length > 4096) return null;
  const result = await upstream('/api/me', 'GET', undefined, token);
  const user = result.status === 200 ? extractRatopolisPlayer(result.data) : null;
  if (!user) {
    console.warn('Ratópolis session rejected for ticket; upstream status:', result.status,
      'response keys:', Object.keys(result.data || {}).join(','));
    return null;
  }
  return { ...user, token };
}

function roomPlayers(room) {
  return [...room.players.values()].map(p => ({
    id: p.id,
    nick: p.nick,
    level: p.level || 1,
    online: !!(p.ws && p.ws.readyState === WebSocket.OPEN),
    score: Math.max(0, Number(p.score) || 0),
    kills: Math.max(0, Number(p.kills) || 0),
    size: Math.max(0, Number(p.size) || 0),
    slot: p.slot
  }));
}
function send(ws, message) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
}
function broadcast(room, message, exceptId) {
  for (const p of room.players.values()) if (p.id !== exceptId) send(p.ws, message);
  for (const observer of room.observers.values()) send(observer.ws, message);
}
function roster(room) {
  const players = roomPlayers(room);
  for (const p of room.players.values()) send(p.ws, { t: 'roster', mode: room.mode, hostType: room.hostType, hostLabel: 'Bot Pro', players });
  for (const observer of room.observers.values()) send(observer.ws, { t: 'pix_roster', mode: room.mode, challengeId: room.challengeId, players });
}
function clearCountdown(room) {
  if (room.countdown) clearTimeout(room.countdown);
  room.countdown = null;
}
function destroyRoom(room, notify = true) {
  clearCountdown(room);
  rooms.delete(room.id);
  for (const p of room.players.values()) {
    roomByUser.delete(p.id);
    if (notify) send(p.ws, { t: 'end' });
  }
  for (const observer of room.observers.values()) if (notify) send(observer.ws, { t: 'pix_room_end' });
  room.players.clear();
  room.observers.clear();
}
function createRoom(mode, challengeId = null) {
  const room = {
    mode,
    id: challengeId ? 'pix:' + String(challengeId) : crypto.randomUUID(),
    players: new Map(),
    observers: new Map(),
    challengeId: challengeId ? String(challengeId) : null,
    hostId: null,
    hostType: 'bot-pro',
    started: false,
    countdown: null,
    createdAt: Date.now(),
    lastRankAt: 0
  };
  rooms.set(room.id, room);
  return room;
}
function firstAvailableRoom(mode) {
  return selectAvailableRoom(rooms, mode, MAX_PLAYERS, createRoom);
}
function startCountdown(room) {
  if (room.started || room.countdown || room.players.size < 2) return;
  room.countdown = setTimeout(() => {
    room.countdown = null;
    if (!rooms.has(room.id) || room.players.size < 2) return;
    room.started = true;
    broadcast(room, { t: 'start', mode: room.mode });
  }, COUNTDOWN_MS);
  broadcast(room, { t: 'countdown', ms: COUNTDOWN_MS, mode: room.mode });
}
function addPlayer(room, user, ws) {
  const old = room.players.get(user.id);
  if (old && old.reconnectTimer) clearTimeout(old.reconnectTimer);
  const firstHuman = !room.hostId;
  const usedSlots = new Set([...room.players.values()].filter(p => p.id !== user.id).map(p => p.slot));
  let nextSlot = 1;
  while (nextSlot < MAX_PLAYERS && usedSlots.has(nextSlot)) nextSlot++;
  const slot = old ? old.slot : (firstHuman ? 0 : nextSlot);
  if (slot >= MAX_PLAYERS) { send(ws, { t: 'full' }); return; }
  const player = old || { id: user.id, nick: user.nick, level: user.level || 1, ws: null, reconnectTimer: null, slot, score: 0, kills: 0, size: 8 };
  player.nick = user.nick;
  player.level = user.level || 1;
  player.ws = ws;
  player.reconnectTimer = null;
  room.players.set(user.id, player);
  roomByUser.set(user.id, room.id);
  if (!room.hostId) room.hostId = user.id;
  const isHost = room.hostId === user.id;
  send(ws, { t: 'joined', roomId: room.id, roomKey: room.challengeId ? 'CHALLENGE' : undefined, host: room.hostId, isHost, hostType: room.hostType, hostLabel: 'Bot Pro', mode: room.mode, players: roomPlayers(room) });
  if (isHost) {
    // Host does not need a peer_join event for itself.
  } else {
    const host = room.players.get(room.hostId);
    if (host && host.ws) send(host.ws, { t: old ? 'peer_back' : 'peer_join', id: user.id, nick: user.nick, slot: player.slot });
  }
  if (room.started) {
    send(ws, { t: 'start', mode: room.mode });
  } else {
    startCountdown(room);
  }
  roster(room);
}
function removePlayer(room, userId, deliberate = false) {
  const p = room.players.get(userId);
  if (!p) return;
  if (p.reconnectTimer) clearTimeout(p.reconnectTimer);
  if (!deliberate && p.ws) {
    p.ws = null;
    const host = room.players.get(room.hostId);
    if (host && host.id !== userId) send(host.ws, { t: 'peer_offline', id: userId });
    p.reconnectTimer = setTimeout(() => {
      if (p.ws) return;
      removePlayer(room, userId, true);
    }, RECONNECT_GRACE_MS);
    roster(room);
    return;
  }
  room.players.delete(userId);
  roomByUser.delete(userId);
  if (userId === room.hostId) {
    destroyRoom(room, true);
    return;
  }
  const host = room.players.get(room.hostId);
  if (host) send(host.ws, { t: 'peer_leave', id: userId });
  if (!room.started && room.players.size < 2) clearCountdown(room);
  roster(room);
  if (room.players.size === 0) destroyRoom(room, false);
}

const server = http.createServer(async (req, res) => {
  cors(req, res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    return res.end();
  }
  const url = new URL(req.url, 'http://localhost');
  const origin = req.headers.origin || '';
  try {
    if (url.pathname === '/health' && req.method === 'GET') {
      return json(res, 200, { ok: true, service: 'rato-snack-realtime', version: '1.1.0', rooms: rooms.size, onlinePlayers: socketsByUser.size }, origin);
    }
    if (url.pathname === '/api/login' && req.method === 'POST') {
      const body = await readBody(req);
      const result = await upstream('/api/login', 'POST', {
        identifier: body.identifier,
        password: body.password
      });
      const user = result.data && result.data.jogador;
      if (result.status !== 200 || !result.data.ok || !result.data.token || !user) {
        const error = result.status === 401 ? 'credenciais' : result.status === 429 ? 'muitas_tentativas' : 'ratopolis_indisponivel';
        return json(res, result.status, { error }, origin);
      }
      return json(res, 200, {
        token: result.data.token,
        id: String(user.id),
        nick: String(user.nickname)
      }, origin);
    }
    if (url.pathname === '/api/me' && req.method === 'GET') {
      const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const result = await upstream('/api/me', 'GET', undefined, token);
      const user = result.status === 200 ? extractRatopolisPlayer(result.data) : null;
      if (!user) {
        console.warn('Ratópolis /api/me rejected; upstream status:', result.status,
          'response keys:', Object.keys(result.data || {}).join(','));
        return json(res, 401, { error: 'sessao_invalida' }, origin);
      }
      return json(res, 200, user, origin);
    }
    if (url.pathname === '/api/ws-ticket' && req.method === 'POST') {
      const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const user = await authenticate(token);
      if (!user) return json(res, 401, { error: 'sessao_invalida' }, origin);
      const now = Date.now();
      for (const [key, value] of wsTickets) if (value.expiresAt <= now) wsTickets.delete(key);
      const ticket = crypto.randomUUID();
      wsTickets.set(ticket, { user, expiresAt: now + 30000 });
      return json(res, 200, { ticket, expiresIn: 30 }, origin);
    }
    if (url.pathname === '/api/logout' && req.method === 'POST') {
      const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const result = await upstream('/api/logout', 'POST', {}, token);
      return json(res, result.status, result.data, origin);
    }
    if (url.pathname.startsWith('/api/rato-snack/')) {
      const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readBody(req) : undefined;
      const result = await snackUpstream(url.pathname + url.search, req.method, body, token);
      return json(res, result.status, result.data, origin);
    }
    return json(res, 404, { error: 'not_found' }, origin);
  } catch (error) {
    console.error('HTTP error:', error);
    return json(res, error.message === 'body_too_large' ? 413 : 502, { error: 'upstream_unavailable' }, origin);
  }
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
server.on('upgrade', async (req, socket, head) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname !== '/ws') {
    socket.destroy();
    return;
  }
  try {
    const ticket = String(url.searchParams.get('ticket') || '');
    const issued = wsTickets.get(ticket);
    if (!issued || issued.expiresAt <= Date.now()) {
      if (ticket) wsTickets.delete(ticket);
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wsTickets.delete(ticket); // ticket de uso único
    const user = issued.user;
    wss.handleUpgrade(req, socket, head, ws => {
      wss.emit('connection', ws, req, user);
    });
  } catch (error) {
    console.error('WebSocket auth error:', error);
    socket.destroy();
  }
});

wss.on('connection', (ws, req, user) => {
  const previous = socketsByUser.get(user.id);
  if (previous && previous !== ws && previous.readyState === WebSocket.OPEN) {
    previous.close(4001, 'account_in_use');
  }
  socketsByUser.set(user.id, ws);
  ws.user = user;
  send(ws, { t: 'hello' });
  const staffRoles = Array.isArray(user.roles) ? user.roles.filter(role => ['founder','spadmin','gm'].includes(role)) : [];
  if (staffRoles.length) send(ws, { t: 'staff_panel_access', allowed: true, roles: staffRoles });

  const existingRoomId = roomByUser.get(user.id);
  const existingRoom = existingRoomId && rooms.get(existingRoomId);
  if (existingRoom && existingRoom.players.has(user.id)) {
    addPlayer(existingRoom, user, ws);
  }

  ws.on('message', async raw => {
    let m;
    try { m = JSON.parse(raw.toString()); } catch (_) { return; }
    let roomId = roomByUser.get(user.id);
    let room = roomId && rooms.get(roomId);

    if (m.t === 'pix_join') {
      const requestedId = String(m.challengeId || '').trim();
      const password = String(m.password || '');
      if (!requestedId || requestedId.length > 100 || !password || password.length > 128 || roomByUser.has(user.id)) {
        send(ws, { t: 'room_closed', message: 'Informe o ID e a senha da sala. Se já estiver em outra sala, saia dela primeiro.' });
        return;
      }
      let verified;
      try {
        verified = await pixChallengeUpstream('/api/challenge', 'GET', undefined, user.token);
      } catch (_) {
        send(ws, { t: 'room_closed', message: 'Não foi possível consultar o Desafio Pix. Tente novamente.' });
        return;
      }
      const challenge = verified && verified.data && verified.data.challenge;
      const matchesId = challenge && (
        String(challenge.id) === requestedId ||
        String(challenge.room_id || '') === requestedId
      );
      if (verified.status !== 200 || !verified.data.ok || !challenge || !matchesId || challenge.status !== 'active') {
        send(ws, { t: 'room_closed', message: 'ID inválido, Desafio Pix não está aberto ou a Staff já iniciou a partida.' });
        return;
      }

      const canonicalId = String(challenge.id);
      let joined;
      try {
        joined = await pixChallengeUpstream('/api/challenge', 'POST', {
          action: 'join',
          challenge_id: canonicalId,
          password
        }, user.token);
      } catch (_) {
        send(ws, { t: 'room_closed', message: 'Não foi possível validar a senha e registrar sua entrada. Tente novamente.' });
        return;
      }
      if (joined.status !== 200 || !joined.data || joined.data.ok !== true) {
        const reason = String(joined.data && joined.data.error || '');
        const messages = {
          invalid_room_password: 'Senha incorreta. Confira a senha enviada pela Staff.',
          challenge_not_open: 'Este Desafio Pix já foi iniciado ou encerrado.',
          room_full: 'A sala já atingiu o limite de 10 jogadores.',
          invalid_session: 'Sua sessão expirou. Entre novamente pelo portal RativaGames.'
        };
        send(ws, { t: 'room_closed', message: messages[reason] || 'Não foi possível confirmar sua inscrição no Desafio Pix.' });
        return;
      }

      const roomKey = 'pix:' + canonicalId;
      room = rooms.get(roomKey);
      if (!room) room = createRoom('challenge', canonicalId);
      room.started = true;
      if (room.players.size >= MAX_PLAYERS) {
        send(ws, { t: 'room_closed', message: 'A sala já atingiu o limite de 10 jogadores.' });
        return;
      }
      addPlayer(room, user, ws);
      return;
    }
    if (m.t === 'pix_admin_watch') {
      const roles = Array.isArray(user.roles) ? user.roles : [];
      if (!roles.some(role => ['founder', 'spadmin', 'gm'].includes(role))) { send(ws, { t: 'pix_admin_result', ok: false, error: 'staff_permission_required' }); return; }
      const challengeId = String(m.challengeId || '').trim();
      if (!challengeId || challengeId.length > 100) { send(ws, { t: 'pix_admin_result', ok: false, error: 'invalid_challenge' }); return; }
      const roomKey = 'pix:' + challengeId;
      room = rooms.get(roomKey);
      if (!room) room = createRoom('challenge', challengeId);
      room.observers.set(user.id, { id: user.id, nick: user.nick, ws, roles });
      send(ws, { t: 'pix_admin_joined', challengeId, roomId: room.id, started: room.started, players: roomPlayers(room), roles });
      roster(room);
      return;
    }
    if (m.t === 'pix_admin_target') {
      const targetId = String(m.targetId || '');
      const watchedRoom = [...rooms.values()].find(candidate => candidate.observers.has(user.id) && candidate.players.has(targetId));
      if (!watchedRoom) { send(ws, { t: 'pix_admin_result', ok: false, error: 'target_not_available' }); return; }
      send(ws, { t: 'pix_admin_target', ok: true, targetId, challengeId: watchedRoom.challengeId });
      return;
    }
    if (m.t === 'pix_admin_leave') {
      for (const candidate of rooms.values()) if (candidate.observers.has(user.id)) { candidate.observers.delete(user.id); roster(candidate); break; }
      return;
    }
    if (m.t === 'play') {
      if (room && room.players.has(user.id)) {
        addPlayer(room, user, ws);
        return;
      }
      const allowedModes = new Set(['quick','survival','challenge','team','boss','infinite','daily','treino','mundial']);
      const requestedMode = String(m.mode || 'quick');
      const selectedMode = allowedModes.has(requestedMode) ? requestedMode : 'quick';
      room = firstAvailableRoom(selectedMode);
      // A solo player starts immediately with local AI bots; later real players join this live room.
      room.started = true;
      addPlayer(room, user, ws);
      return;
    }
    if (!room || !room.players.has(user.id)) return;

    if (m.t === 'leave' || (m.t === 'ctl' && m.k === 'end')) {
      removePlayer(room, user.id, true);
      return;
    }
    if (m.t === 'in') {
      const host = room.players.get(room.hostId);
      if (host && host.ws) send(host.ws, { t: 'in', from: user.id, d: String(m.d || '').slice(0, 60000) });
      return;
    }
    if (m.t === 'st') {
      const target = room.players.get(String(m.to || ''));
      if (target && target.ws) send(target.ws, { t: 'st', d: String(m.d || '').slice(0, 60000) });
      return;
    }
    if (m.t === 'staff_boss') {
      const roles = Array.isArray(user.roles) ? user.roles : [];
      if (!roles.some(role => ['founder','spadmin','gm'].includes(role))) {
        send(ws, { t: 'staff_boss_result', ok: false, error: 'staff_permission_required' });
        return;
      }
      if (room.mode !== 'treino') {
        send(ws, { t: 'staff_boss_result', ok: false, error: 'live_room_only' });
        return;
      }
      const action = m.action === 'stop' ? 'stop' : 'start';
      const now = Date.now();
      if (now - (ws._lastStaffBossAt || 0) < 3000) return;
      ws._lastStaffBossAt = now;
      broadcast(room, { t: 'boss_event', action, by: user.nick, at: now });
      broadcast(room, { t: 'staff_boss_result', ok: true, action, by: user.nick });
      return;
    }
    if (m.t === 'avatar') {
      const now = Date.now();
      if (now - (ws._lastAvatarAt || 0) < 45) return;
      ws._lastAvatarAt = now;
      if (!m.a || typeof m.a !== 'object') return;
      const a = m.a;
      if (![a.x, a.y, a.d].every(v => Number.isFinite(Number(v)))) return;
      // Não enfileira posições antigas para clientes cujo WebSocket já está congestionado.
      const roomPlayer = room.players.get(user.id);
      roomPlayer.score = Math.max(0, Math.min(1000000000, Math.floor(Number(a.sc) || 0)));
      roomPlayer.kills = Math.max(0, Math.min(1000000, Math.floor(Number(a.ki) || 0)));
      roomPlayer.size = Math.max(0, Math.min(10000, Math.floor(Number(a.l) || 0)));
      const snapshot = { t: 'avatar', id: user.id, a };
      for (const observer of room.observers.values()) if (observer.ws && observer.ws.bufferedAmount <= 98304) send(observer.ws, snapshot);
      for (const target of room.players.values()) {
        if (target.id === user.id || !target.ws || target.ws.bufferedAmount > 98304) continue;
        send(target.ws, snapshot);
      }
      // Ranking compartilhado da sala: pontuação e abates vêm do snapshot autenticado de cada jogador.
      if (now - (room.lastRankAt || 0) >= 250) {
        room.lastRankAt = now;
        const ranking = [...room.players.values()].map(p => ({
          id: p.id, nick: p.nick, level: p.level || 1,
          online: !!(p.ws && p.ws.readyState === WebSocket.OPEN),
          score: Math.max(0, Number(p.score) || 0),
          kills: Math.max(0, Number(p.kills) || 0),
          size: Math.max(0, Number(p.size) || 0), slot: p.slot
        })).sort((a, b) => b.score - a.score || b.kills - a.kills || a.nick.localeCompare(b.nick));
        broadcast(room, { t: 'match_ranking', mode: room.mode, ranking, serverTime: now });
      }
      return;
    }
    if (m.t === 'player_death') {
      const now = Date.now();
      if (now - (ws._lastDeathAt || 0) < 250) return;
      ws._lastDeathAt = now;
      const victimId = String(m.victimId || '');
      const killerId = String(m.killerId || '');
      if (victimId !== user.id || (killerId && (!room.players.has(killerId) || killerId === victimId))) return;
      broadcast(room, { t: 'player_death', victimId, killerId }, user.id);
      return;
    }
  });

  ws.on('close', () => {
    if (socketsByUser.get(user.id) === ws) socketsByUser.delete(user.id);
    for (const candidate of rooms.values()) { const observer = candidate.observers.get(user.id); if (observer && observer.ws === ws) { candidate.observers.delete(user.id); roster(candidate); } }
    const id = roomByUser.get(user.id);
    const room = id && rooms.get(id);
    if (room) {
      const p = room.players.get(user.id);
      if (p && p.ws === ws) removePlayer(room, user.id, false);
    }
  });
  ws.on('error', error => console.error('WebSocket error:', error.message));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('Rato Snack multiplayer server listening on port ' + PORT);
});
