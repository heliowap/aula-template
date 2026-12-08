import http from 'node:http';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const PORT = Number(process.env.PORT || 8787);
const KEY = process.env.PRESENTER_KEY || '';
const ROOT = path.dirname(new URL(import.meta.url).pathname);
const DATA = path.join(ROOT, 'data', 'state.json');
const MAX_BODY = 4096;

let state = { current: null, polls: {}, questions: [] };
if (existsSync(DATA)) {
  try { state = { ...state, ...JSON.parse(readFileSync(DATA, 'utf8')) }; } catch {}
}

const POLLS_FILE = path.join(ROOT, 'public', 'polls.json');
function loadDefinitions() {
  if (!existsSync(POLLS_FILE)) return;
  for (const d of JSON.parse(readFileSync(POLLS_FILE, 'utf8'))) {
    const options = d.type === 'rating' && !(d.options || []).length ? ['1', '2', '3', '4', '5'] : d.options;
    const prev = state.polls[d.id];
    state.polls[d.id] = {
      question: d.question || '',
      options,
      type: d.type === 'rating' ? 'rating' : 'choice',
      votes: prev && prev.options.length === options.length ? prev.votes : {},
    };
  }
}
loadDefinitions();
function pollDef(id) {
  const p = state.polls[id];
  return p ? { id, question: p.question, options: p.options, type: p.type } : null;
}

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const tmp = DATA + '.tmp';
    await writeFile(tmp, JSON.stringify(state));
    await rename(tmp, DATA);
  }, 300);
}

const clients = new Set();
function send(res, obj) { res.write(`data: ${JSON.stringify(obj)}\n\n`); }
function results(id) {
  const p = state.polls[id];
  if (!p) return null;
  const counts = p.options.map(() => 0);
  for (const o of Object.values(p.votes)) if (counts[o] !== undefined) counts[o]++;
  return { poll: id, counts, total: Object.keys(p.votes).length };
}
function publicPoll() {
  return state.current ? pollDef(state.current) : null;
}
function snapshot() {
  return { state: publicPoll(), ...(results(state.current) || {}), questions: state.questions.length };
}
function broadcast() {
  const snap = snapshot();
  for (const c of clients) send(c, snap);
}

const hits = new Map();
function limited(ip, kind, max, windowMs) {
  const k = kind + ip, now = Date.now();
  const arr = (hits.get(k) || []).filter(t => now - t < windowMs);
  arr.push(now);
  hits.set(k, arr);
  return arr.length > max;
}

function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function body(req) {
  return new Promise((resolve, reject) => {
    let size = 0, chunks = [];
    req.on('data', c => { size += c.length; if (size > MAX_BODY) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString() || '{}')); } catch { reject(new Error('bad json')); } });
  });
}
function authorized(k) {
  if (!KEY || typeof k !== 'string') return false;
  const a = Buffer.from(k), b = Buffer.from(KEY);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function clean(s, max) { return String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max); }

async function serveFile(res, file, type) {
  try {
    const buf = await readFile(path.join(ROOT, 'public', file));
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' });
    res.end(buf);
  } catch { res.writeHead(404); res.end('not found'); }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',')[0].trim();
  try {
    if (req.method === 'GET' && url.pathname === '/') return serveFile(res, 'index.html', 'text/html; charset=utf-8');
    if (req.method === 'GET' && (url.pathname === '/v' || url.pathname === '/v/')) return serveFile(res, 'v.html', 'text/html; charset=utf-8');
    if (req.method === 'GET' && url.pathname === '/api/health') return json(res, 200, { ok: true });
    if (req.method === 'GET' && url.pathname === '/api/state') return json(res, 200, snapshot());
    if (req.method === 'GET' && url.pathname === '/api/stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
      res.write('retry: 2000\n\n');
      send(res, snapshot());
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/open') {
      const b = await body(req);
      if (!authorized(b.key)) return json(res, 403, { error: 'forbidden' });
      const p = b.poll || {};
      const id = clean(p.id, 40);
      if (!id) return json(res, 400, { error: 'poll.id' });
      let options = Array.isArray(p.options) ? p.options.map(o => clean(o, 200)).slice(0, 8) : [];
      if (p.type === 'rating' && options.length === 0) options = ['1', '2', '3', '4', '5'];
      if (options.length < 2) return json(res, 400, { error: 'poll.options' });
      const prev = state.polls[id];
      state.polls[id] = { question: clean(p.question, 400), options, type: p.type === 'rating' ? 'rating' : 'choice', votes: prev && prev.options.length === options.length ? prev.votes : {} };
      state.current = id;
      state.last = id;
      save(); broadcast();
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/close') {
      const b = await body(req);
      if (!authorized(b.key)) return json(res, 403, { error: 'forbidden' });
      state.current = null;
      save(); broadcast();
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/reset') {
      const b = await body(req);
      if (!authorized(b.key)) return json(res, 403, { error: 'forbidden' });
      state = { current: null, polls: {}, questions: [] };
      loadDefinitions();
      save(); broadcast();
      return json(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/polls') {
      return json(res, 200, { polls: Object.keys(state.polls).map(pollDef), current: state.current, last: state.last || null });
    }
    if (req.method === 'GET' && url.pathname === '/api/poll') {
      const d = pollDef(url.searchParams.get('id'));
      return d ? json(res, 200, { poll: d, current: state.current }) : json(res, 404, { error: 'unknown poll' });
    }
    if (req.method === 'POST' && url.pathname === '/api/vote') {
      const b = await body(req);
      const voter = clean(b.voter, 64);
      if (limited(voter, 'v', 30, 60000) || limited(ip, 'vip', 3000, 60000)) return json(res, 429, { error: 'slow down' });
      const id = clean(b.poll, 40);
      const p = state.polls[id];
      if (!p) return json(res, 404, { error: 'unknown poll' });
      const o = Number(b.option);
      if (!Number.isInteger(o) || o < 0 || o >= p.options.length || voter.length < 8) return json(res, 400, { error: 'invalid' });
      p.votes[voter] = o;
      save();
      const snap = snapshot();
      const update = id === state.current ? snap : { ...snap, ...results(id) };
      for (const c of clients) send(c, update);
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/question') {
      if (limited(ip, 'q', 300, 60000)) return json(res, 429, { error: 'slow down' });
      const b = await body(req);
      const text = clean(b.text, 500);
      if (text.length < 3) return json(res, 400, { error: 'empty' });
      state.questions.push({ text, name: clean(b.name, 60), at: new Date().toISOString() });
      if (state.questions.length > 1000) state.questions.shift();
      save(); broadcast();
      return json(res, 200, { ok: true });
    }
    if (req.method === 'GET' && url.pathname === '/api/questions') {
      if (!authorized(url.searchParams.get('key'))) return json(res, 403, { error: 'forbidden' });
      return json(res, 200, { questions: state.questions });
    }
    if (req.method === 'GET' && url.pathname === '/api/results') {
      if (!authorized(url.searchParams.get('key'))) return json(res, 403, { error: 'forbidden' });
      return json(res, 200, Object.fromEntries(Object.entries(state.polls).map(([id, p]) => [id, { question: p.question, options: p.options, ...results(id) }])));
    }
    res.writeHead(404); res.end('not found');
  } catch (e) {
    json(res, 400, { error: e.message });
  }
});

setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 20000);
server.listen(PORT, '127.0.0.1', () => console.log(`aula on 127.0.0.1:${PORT}`));
