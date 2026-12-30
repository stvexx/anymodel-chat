#!/usr/bin/env node
// AnyModel Bridge — lets the AnyModel Chat browser app use AI *subscriptions*
// through ACP (Agent Client Protocol) agent CLIs.
//
// It exposes a small OpenAI-compatible HTTP API on 127.0.0.1 and translates
// chat requests into ACP sessions (JSON-RPC over stdio) with the chosen
// agent CLI (vibe-acp, gemini, claude-code-acp, codex-acp, ...).
//
// Zero dependencies. Requires Node.js >= 18.
//
// v2 model: PERSISTENT SESSIONS. One long-lived agent process and one ACP
// session per (agent, chat). The app identifies a chat with the
// `x-anymodel-chat-id` header; after the first message (which seeds the
// session with the flattened history), only the newest user message is
// sent each turn, so the agent keeps the context itself — exactly like
// using the agent CLI directly. Sessions idle out after 30 minutes and
// are capped (LRU eviction). Requests without the header fall back to a
// session key hashed from the first user message, so a conversation still
// reuses one session (two different chats that start with the identical
// first message would collide under the fallback — the header is the
// precise mechanism).
//
// v3 additions: optional shared-token auth (BRIDGE_TOKEN), configurable
// bind host (BRIDGE_HOST, for Tailscale/VPS use — only together with a
// token), a /health endpoint, and per-agent MODEL VARIANTS: an agent may
// declare extra model ids that launch it with extra arguments (e.g. a
// specific underlying model), so the app can pick models, not just agents.
//
// SECURITY: the bridge binds to localhost only by default, but any web
// page open in your browser can call it, and the agent CLIs run with YOUR
// permissions (they can read files and run commands in the session working
// directory). Only run the bridge while you are using it, and close it
// afterwards. If you bind it beyond localhost (BRIDGE_HOST), ALWAYS set
// BRIDGE_TOKEN as well; anyone who can reach the bridge without the token
// can spend your subscriptions.

import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const BRIDGE_DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.BRIDGE_PORT || 8799);
const HOST = process.env.BRIDGE_HOST || '127.0.0.1';
const TOKEN = (process.env.BRIDGE_TOKEN || '').trim();
// Optional request log: BRIDGE_LOG=<path> appends one JSON line per chat
// request (timestamp, model, chat, stream, duration, status). Message
// contents are never logged.
const LOG_FILE = (process.env.BRIDGE_LOG || '').trim();
const LOG_MAX_BYTES = Number(process.env.BRIDGE_LOG_MAX_BYTES || 5_000_000);
let logBytes = -1; // -1 = not measured yet
function logEvent(obj) {
  if (!LOG_FILE) return;
  try {
    const line = JSON.stringify({ ts: new Date().toISOString(), ...obj }) + '\n';
    if (logBytes < 0) { try { logBytes = fs.statSync(LOG_FILE).size; } catch { logBytes = 0; } }
    if (logBytes + line.length > LOG_MAX_BYTES) {
      // Single-generation rotation: the old log becomes <file>.old.
      try { fs.renameSync(LOG_FILE, LOG_FILE + '.old'); } catch {}
      logBytes = 0;
    }
    fs.appendFileSync(LOG_FILE, line);
    logBytes += line.length;
  } catch {}
}
const TIMEOUT_MS = Number(process.env.BRIDGE_TIMEOUT_MS || 120_000);
const IDLE_MS = Number(process.env.BRIDGE_SESSION_IDLE_MS || 30 * 60 * 1000);
const MAX_SESSIONS = Number(process.env.BRIDGE_MAX_SESSIONS || 8);
const STARTED_AT = Date.now();
const STATS = { requests: 0, errors: 0 }; // chat requests served / error responses sent, exposed on /health

// ---------------------------------------------------------------------------
// Agent registry. Override or extend via bridge.config.json next to this
// file, e.g. { "agents": { "vibe": { "command": "vibe-acp", "args": [] } } }
// `verified` is informational only (shown in the startup banner).
// ---------------------------------------------------------------------------
const DEFAULT_AGENTS = {
  vibe: {
    name: 'Mistral Vibe (subscription)',
    // Vibe 3.2.9 ships a separate `vibe-acp` console script next to `vibe`
    // (Python entry point vibe.acp.entrypoint:main). Verified on the build
    // machine: initialize handshake OK; session/new stops at the sign-in
    // check when not logged in, which is the expected behaviour.
    command: 'vibe-acp',
    args: [],
    verified: true,
  },
  gemini: {
    name: 'Gemini CLI (subscription)',
    command: 'gemini',
    args: ['--experimental-acp'],
    verified: false, // Gemini CLI not installed on the build machine
    // Model variants: extra ids in /v1/models that launch the same agent
    // with a pinned underlying model (Gemini CLI's -m flag). The ids are
    // the Gemini API model identifiers; if a future CLI renames them,
    // adjust or remove them in bridge.config.json.
    variants: [
      { id: 'gemini-helium', name: 'Gemini CLI · Helium', args: ['-m', 'gemini-helium'] },
      { id: 'gemini-neon', name: 'Gemini CLI · Neon', args: ['-m', 'gemini-4-neon'] },
    ],
  },
  claude: {
    name: 'Claude Code (subscription)',
    command: 'npx',
    args: ['-y', '@zed-industries/claude-code-acp'],
    verified: false, // not installed on the build machine
  },
  codex: {
    name: 'Codex (subscription)',
    command: 'npx',
    args: ['-y', '@zed-industries/codex-acp'],
    verified: false, // not installed on the build machine
  },
};

function loadAgents() {
  const agents = structuredClone(DEFAULT_AGENTS);
  const cfgPath = path.join(BRIDGE_DIR, 'bridge.config.json');
  if (fs.existsSync(cfgPath)) {
    try {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      for (const [id, a] of Object.entries(cfg.agents || {})) {
        agents[id] = { ...(agents[id] || {}), ...a };
      }
      console.log(`[bridge] loaded overrides from ${cfgPath}`);
    } catch (e) {
      console.error(`[bridge] WARNING: could not parse ${cfgPath}: ${e.message}`);
    }
  }
  return agents;
}
const AGENTS = loadAgents();

// Resolved model table: model id (what the app sends) -> spawn definition.
// A base agent id maps to itself; each declared variant maps to its agent
// with the variant's extra args appended. Sessions are keyed by model id,
// so two variants of one agent keep separate sessions (their underlying
// model differs, so their context must not mix).
const MODELS = {};
for (const [id, a] of Object.entries(AGENTS)) {
  MODELS[id] = { modelId: id, agentId: id, name: a.name || id, command: a.command, args: [...(a.args || [])] };
  for (const v of a.variants || []) {
    if (!v || !v.id || MODELS[v.id]) continue;
    MODELS[v.id] = {
      modelId: v.id, agentId: id, name: v.name || v.id,
      command: a.command, args: [...(a.args || []), ...(v.args || [])],
    };
  }
}

// Is each agent's command actually present? A PATH lookup only — nothing
// is executed — so a missing CLI is visible in the banner and /health
// instead of surfacing as a cryptic spawn error on the first message.
// (Steven's PC once had node installed but missing from PATH.)
function commandOnPath(cmd) {
  if (!cmd) return false;
  if (cmd.includes('/') || cmd.includes('\\')) {
    try { return fs.existsSync(cmd); } catch { return false; }
  }
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const d of dirs) {
    for (const e of exts) {
      try { if (fs.existsSync(path.join(d, cmd + e))) return true; } catch {}
    }
  }
  return false;
}
const AGENT_FOUND = {};
for (const [id, a] of Object.entries(AGENTS)) AGENT_FOUND[id] = commandOnPath(a.command);
/* /health recomputes this live, so installing an agent CLI while the
   bridge runs is picked up without a restart. */
function agentsFound() {
  const out = {};
  for (const [id, a] of Object.entries(AGENTS)) out[id] = commandOnPath(a.command);
  return out;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function openAiError(res, status, message) {
  STATS.errors++;
  if (res.headersSent) { try { res.end(); } catch {} return; }
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: { message, type: 'bridge_error', code: status } }));
}

function messageText(m) {
  if (typeof m?.content === 'string') return m.content;
  if (Array.isArray(m?.content)) {
    return m.content.filter(c => c && c.type === 'text').map(c => c.text || '').join('\n');
  }
  return '';
}

// Flatten the conversation into one ACP prompt: earlier turns are labelled,
// the prompt ends with the latest user message (unlabelled). Used when a
// session is (re)seeded.
function flattenMessages(messages) {
  let lastUser = -1;
  messages.forEach((m, i) => { if (m && m.role === 'user') lastUser = i; });
  const parts = [];
  messages.forEach((m, i) => {
    const t = messageText(m);
    if (!t) return;
    if (i === lastUser) parts.push(t);
    else if (m.role === 'assistant') parts.push(`Assistant: ${t}`);
    else if (m.role === 'system') parts.push(`System: ${t}`);
    else parts.push(`User: ${t}`);
  });
  return parts.join('\n\n');
}

// Normalised {role, text} turns used to track what a session has seen.
function normalizeMessages(messages) {
  const out = [];
  for (const m of messages || []) {
    if (!m || !['system', 'user', 'assistant'].includes(m.role)) continue;
    const text = messageText(m);
    if (text) out.push({ role: m.role, text });
  }
  return out;
}

function sameTurns(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  return a.every((t, i) => t.role === b[i].role && t.text === b[i].text);
}

// ---------------------------------------------------------------------------
// Minimal ACP client: newline-delimited JSON-RPC over the child's stdio.
// One client == one long-lived agent process. Prompts on one client are
// serialised by the session registry, so a single current text sink is safe.
// ---------------------------------------------------------------------------
class AcpClient {
  constructor(agentId, agent) {
    this.agentId = agentId;
    this.nextId = 1;
    this.pending = new Map();
    this.stderrTail = '';
    this.exited = null;
    this.dead = false;
    this.currentSink = null;

    // On Windows, .cmd shims (npx) only spawn through a shell.
    const useShell = process.platform === 'win32' && !agent.command.includes(path.sep);
    this.proc = spawn(agent.command, agent.args || [], {
      cwd: BRIDGE_DIR,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: useShell,
      env: process.env,
    });
    this.proc.on('error', err => this.#failAll(new Error(
      `Could not start agent "${agentId}" (command "${agent.command}"): ${err.message}. ` +
      `Is it installed and on your PATH?`)));
    this.proc.on('exit', (code, signal) => {
      this.exited = { code, signal };
      const wasDead = this.dead;
      this.dead = true;
      if (this.pending.size) {
        this.#failAll(new Error(
          `Agent "${agentId}" exited (code ${code}${signal ? ', signal ' + signal : ''}) before answering.` +
          (this.stderrTail ? ` Last output: ${this.stderrTail.trim().slice(-300)}` : '')));
      } else if (!wasDead) {
        console.log(`[bridge] agent "${agentId}" process (pid ${this.proc.pid}) exited (code ${code}${signal ? ', signal ' + signal : ''})`);
      }
    });
    this.proc.stderr.on('data', d => {
      const s = d.toString();
      this.stderrTail = (this.stderrTail + s).slice(-2000);
      process.stderr.write(`[${agentId}] ${s}`);
    });
    this.rl = readline.createInterface({ input: this.proc.stdout });
    this.rl.on('line', line => this.#onLine(line));
  }

  #failAll(err) {
    this.dead = true;
    for (const { reject } of this.pending.values()) reject(err);
    this.pending.clear();
  }

  #onLine(line) {
    line = line.trim();
    if (!line) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; } // ignore non-JSON noise
    if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) {
        const e = new Error(msg.error.message || `ACP error ${msg.error.code}`);
        e.acpError = msg.error;
        p.reject(e);
      } else p.resolve(msg.result);
      return;
    }
    if (msg.method === 'session/update') {
      const u = msg.params?.update;
      if (u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text' && u.content.text) {
        if (this.currentSink) this.currentSink(u.content.text);
      }
      return;
    }
    if (msg.method && msg.id !== undefined) {
      // A request from the agent to us (permissions, file access, ...).
      // This is a chat bridge: we declared no fs/terminal capabilities, and
      // we never auto-approve tool calls, so permission requests are declined.
      if (msg.method === 'session/request_permission') {
        const options = msg.params?.options || [];
        const rejectOpt = options.find(o => String(o.kind || '').startsWith('reject') || String(o.optionId || '').includes('reject'));
        if (rejectOpt) {
          this.#send({ jsonrpc: '2.0', id: msg.id, result: { outcome: { outcome: 'selected', optionId: rejectOpt.optionId } } });
        } else {
          this.#send({ jsonrpc: '2.0', id: msg.id, result: { outcome: { outcome: 'cancelled' } } });
        }
      } else {
        this.#send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `AnyModel Bridge does not support ${msg.method}` } });
      }
    }
    // Other notifications (session/update kinds we do not forward, etc.) are ignored.
  }

  #send(obj) {
    try { this.proc.stdin.write(JSON.stringify(obj) + '\n'); } catch {}
  }

  request(method, params) {
    if (this.dead) return Promise.reject(new Error(`Agent "${this.agentId}" process is not running.`));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.#send({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method, params) {
    this.#send({ jsonrpc: '2.0', method, params });
  }

  // Run one session/prompt, streaming text chunks to onText; resolves with
  // the full reply text.
  async prompt(sessionId, text, onText) {
    let full = '';
    const sink = t => { full += t; if (onText) onText(t); };
    this.currentSink = sink;
    try {
      await this.request('session/prompt', {
        sessionId,
        prompt: [{ type: 'text', text }],
      });
      return full;
    } finally {
      if (this.currentSink === sink) this.currentSink = null;
    }
  }

  kill() {
    try { this.proc.kill('SIGTERM'); } catch {}
    setTimeout(() => { try { this.proc.kill('SIGKILL'); } catch {} }, 2000).unref();
  }
}

// ---------------------------------------------------------------------------
// Persistent session registry: one entry per (agent, chat). An entry owns
// one agent process and one ACP session, created lazily, and a queue that
// serialises requests within the chat.
// ---------------------------------------------------------------------------
const sessions = new Map();

function sessionLabel(e) { return `${e.agentId}/${e.chatId.slice(0, 12)}`; }

function chatKeyFor(agentId, req, messages) {
  const hdr = req.headers['x-anymodel-chat-id'];
  if (hdr && String(hdr).trim()) {
    const chatId = String(hdr).slice(0, 200);
    return { key: `${agentId}\n${chatId}`, chatId, source: 'header' };
  }
  // Fallback: derive the key from the first user message so repeated
  // messages in one conversation still land on the same session.
  const firstUser = (messages || []).find(m => m && m.role === 'user');
  const seedText = firstUser ? messageText(firstUser) : '';
  const h = crypto.createHash('sha256').update(seedText).digest('hex').slice(0, 16);
  return { key: `${agentId}\nhash:${h}`, chatId: `hash:${h}`, source: 'hash' };
}

function destroySession(entry, why) {
  if (sessions.get(entry.key) === entry) sessions.delete(entry.key);
  if (entry.client) { entry.client.kill(); entry.client = null; }
  entry.acpSessionId = null;
  entry.seen = null;
  console.log(`[bridge] session ${sessionLabel(entry)} closed: ${why}`);
}

function evictIfNeeded() {
  while (sessions.size >= MAX_SESSIONS) {
    let victim = null;
    for (const e of sessions.values()) {
      if (e.busy > 0) continue;
      if (!victim || e.lastUsedAt < victim.lastUsedAt) victim = e;
    }
    if (!victim) {
      console.log('[bridge] all sessions busy; allowing the session cap to be exceeded');
      return;
    }
    destroySession(victim, 'evicted (least recently used)');
  }
}

function getOrCreateSession(agentId, chatInfo) {
  const existing = sessions.get(chatInfo.key);
  if (existing) {
    existing.lastUsedAt = Date.now();
    return { entry: existing, created: false };
  }
  evictIfNeeded();
  const entry = {
    key: chatInfo.key,
    agentId,
    chatId: chatInfo.chatId,
    source: chatInfo.source,
    client: null,
    acpSessionId: null,
    seen: null,          // normalised turns the ACP session has been fed
    needsReseed: false,
    everConnected: false,
    createdAt: Date.now(),
    lastUsedAt: Date.now(),
    requests: 0,         // requests routed to this entry
    messageCount: 0,     // prompts completed successfully
    busy: 0,
    tail: Promise.resolve(),
  };
  sessions.set(entry.key, entry);
  console.log(`[bridge] session ${sessionLabel(entry)} created (key source: ${entry.source})`);
  return { entry, created: true };
}

// Idle expiry sweep. The sweep runs at least every minute, and more
// often when a short idle timeout is configured (tests, development).
const SWEEP_MS = Math.min(60_000, Math.max(250, IDLE_MS));
setInterval(() => {
  const now = Date.now();
  for (const e of [...sessions.values()]) {
    if (e.busy === 0 && now - e.lastUsedAt > IDLE_MS) {
      destroySession(e, `idle for more than ${Math.round(IDLE_MS / 60000)} min`);
    }
  }
}, SWEEP_MS).unref();

// Make sure the entry has a live, initialised agent process. If the process
// died since last use, respawn it (self-healing); the caller reseeds.
async function ensureClient(entry, agent) {
  if (entry.client && !entry.client.dead) {
    console.log(`[bridge] session ${sessionLabel(entry)}: reusing agent process (pid ${entry.client.proc.pid})`);
    return entry.client;
  }
  const hadDied = !!entry.client;
  const client = new AcpClient(entry.agentId, agent);
  entry.client = client;
  entry.acpSessionId = null;
  entry.seen = null;
  entry.needsReseed = true;
  try {
    await client.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'AnyModel Bridge', version: '3.0.0' },
    });
  } catch (e) {
    if (entry.client === client) entry.client = null;
    client.kill();
    throw e;
  }
  entry.everConnected = true;
  if (hadDied) {
    console.log(`[bridge] session ${sessionLabel(entry)}: agent process had died; started a new one (pid ${client.proc.pid}) and will reseed from history (self-healing)`);
  } else {
    console.log(`[bridge] session ${sessionLabel(entry)}: agent process started (pid ${client.proc.pid}) and initialized`);
  }
  return client;
}

// One prompt with the per-request timeout. A timeout cancels that prompt
// only — the session process stays alive — and marks the session for
// reseeding, because the agent-side state of a cancelled turn is unknown.
async function promptWithTimeout(entry, client, sessionId, text, onText) {
  let timer;
  const timeoutP = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try { client.notify('session/cancel', { sessionId }); } catch {}
      entry.needsReseed = true;
      reject(new Error(
        `Agent "${entry.agentId}" did not finish within ${Math.round(TIMEOUT_MS / 1000)} s (timeout).`));
    }, TIMEOUT_MS);
  });
  const work = client.prompt(sessionId, text, onText);
  work.catch(() => {}); // if the timeout wins, swallow the late settlement
  try {
    return await Promise.race([work, timeoutP]);
  } finally {
    clearTimeout(timer);
  }
}

// Seed (or reseed) the ACP session: fresh session/new, then one prompt
// carrying the whole flattened history. Afterwards entry.seen mirrors the
// request history plus the agent's reply.
async function seedSession(entry, agent, rawMessages, onText) {
  const client = await ensureClient(entry, agent);
  const created = await client.request('session/new', { cwd: BRIDGE_DIR, mcpServers: [] });
  const sessionId = created?.sessionId;
  if (!sessionId) throw new Error(`Agent "${entry.agentId}" did not return a sessionId from session/new.`);
  entry.acpSessionId = sessionId;
  console.log(`[bridge] session ${sessionLabel(entry)}: seeding new ACP session ${String(sessionId).slice(0, 12)} with the full history`);
  const reply = await promptWithTimeout(entry, client, sessionId, flattenMessages(rawMessages), onText);
  entry.seen = normalizeMessages(rawMessages);
  entry.seen.push({ role: 'assistant', text: reply });
  entry.needsReseed = false;
  return reply;
}

async function runChatInner(entry, agent, rawMessages, onText) {
  const norm = normalizeMessages(rawMessages);
  let lastUserIdx = -1;
  norm.forEach((m, i) => { if (m.role === 'user') lastUserIdx = i; });
  if (lastUserIdx === -1) throw new Error('No user message in request.');
  const lastUser = norm[lastUserIdx];
  const prefix = norm.slice(0, lastUserIdx);

  try {
    const inSync = !!entry.acpSessionId && !entry.needsReseed &&
      !!entry.client && !entry.client.dead && !!entry.seen &&
      (prefix.length === 0 || sameTurns(prefix, entry.seen));

    let reply;
    if (inSync) {
      console.log(`[bridge] session ${sessionLabel(entry)}: incremental prompt on the existing ACP session (only the new message sent)`);
      reply = await promptWithTimeout(entry, entry.client, entry.acpSessionId, lastUser.text, onText);
      entry.seen.push({ role: 'user', text: lastUser.text }, { role: 'assistant', text: reply });
    } else {
      if (entry.everConnected) {
        console.log(`[bridge] session ${sessionLabel(entry)}: history does not match the live session (or none exists); (re)seeding`);
      }
      reply = await seedSession(entry, agent, rawMessages, onText);
    }
    entry.messageCount++;
    return reply;
  } catch (e) {
    entry.needsReseed = true;
    if (!entry.everConnected && sessions.get(entry.key) === entry) {
      // The agent never even started (e.g. not installed): do not keep a
      // zombie entry around.
      sessions.delete(entry.key);
      entry.client = null;
    }
    throw e;
  }
}

// Serialise requests within one session; different sessions run freely.
function runChat(entry, agent, rawMessages, onText) {
  entry.busy++;
  entry.requests++;
  entry.lastUsedAt = Date.now();
  const task = async () => {
    try {
      return await runChatInner(entry, agent, rawMessages, onText);
    } finally {
      entry.busy--;
      entry.lastUsedAt = Date.now();
    }
  };
  const result = entry.tail.then(task, task);
  entry.tail = result.then(() => {}, () => {});
  return result;
}

// ---------------------------------------------------------------------------
// HTTP server
// ---------------------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-AnyModel-Chat-Id');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const url = new URL(req.url, 'http://127.0.0.1');

  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('AnyModel Bridge is running. Models: GET /v1/models, Chat: POST /v1/chat/completions, Sessions: GET /sessions, Health: GET /health\n');
    return;
  }

  if (req.method === 'GET' && url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      status: 'ok', version: '3.0.0',
      uptime_s: Math.round((Date.now() - STARTED_AT) / 1000),
      requests: STATS.requests, errors: STATS.errors,
      sessions: sessions.size, auth: TOKEN ? 'token' : 'none',
      agents: agentsFound(),
    }));
    return;
  }

  // Token auth (when BRIDGE_TOKEN is set): everything except / and /health
  // needs the shared token as a Bearer credential. The app sends the ACP
  // provider's key field as its Bearer token, so the token goes there.
  if (TOKEN && (url.pathname.startsWith('/v1/') || url.pathname === '/sessions')) {
    const auth = String(req.headers['authorization'] || '');
    if (auth !== `Bearer ${TOKEN}`) {
      return openAiError(res, 401, 'Missing or wrong bridge token. Set the AnyModel Bridge token as the API key of the Subscriptions (ACP bridge) provider in the app.');
    }
  }

  if (req.method === 'GET' && url.pathname === '/v1/models') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      object: 'list',
      data: Object.values(MODELS).map(m => ({
        id: m.modelId, object: 'model', created: 0, owned_by: 'anymodel-bridge', name: m.name,
      })),
    }));
    return;
  }

  if (req.method === 'DELETE' && url.pathname === '/sessions') {
    // Close the live session(s) for one chat: DELETE /sessions?chat_id=<id>
    // The agent process is terminated; the next message reseeds from the
    // history the app sends, so no conversation is lost. Handy when an
    // agent gets stuck, and the supported way to free a slot on demand.
    const chatId = url.searchParams.get('chat_id');
    if (!chatId) return openAiError(res, 400, 'Pass ?chat_id=<chat id> to close that chat\'s session(s).');
    let closed = 0;
    for (const e of [...sessions.values()]) {
      if (e.chatId === chatId) { destroySession(e, 'closed via API'); closed++; }
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ object: 'list', data: { closed } }));
    return;
  }

  if (req.method === 'GET' && url.pathname === '/sessions') {
    const now = Date.now();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      object: 'list',
      data: [...sessions.values()].map(e => ({
        chat: e.chatId.slice(0, 12),
        source: e.source,
        agent: e.agentId,
        age_s: Math.round((now - e.createdAt) / 1000),
        idle_s: Math.round((now - e.lastUsedAt) / 1000),
        requests: e.requests,
        messages: e.messageCount,
        busy: e.busy > 0,
        process_alive: !!(e.client && !e.client.dead),
        acp_session: !!e.acpSessionId,
      })),
    }));
    return;
  }

  if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 4_000_000) req.destroy(); });
    req.on('end', async () => {
      let payload;
      try { payload = JSON.parse(body); }
      catch { return openAiError(res, 400, 'Request body is not valid JSON.'); }
      STATS.requests++;

      const model = payload.model;
      const agent = MODELS[model];
      if (!agent) {
        return openAiError(res, 404,
          `Unknown model "${model}". Available models (agents and variants): ${Object.keys(MODELS).join(', ')}.`);
      }
      const messages = Array.isArray(payload.messages) ? payload.messages : [];
      if (!messages.length) return openAiError(res, 400, 'No messages in request.');

      const chatInfo = chatKeyFor(model, req, messages);
      const { entry } = getOrCreateSession(model, chatInfo);

      const stream = payload.stream !== false; // app sends stream:true; default to streaming
      const t0 = Date.now();
      const id = `chatcmpl-${Date.now().toString(36)}`;
      const created = Math.floor(Date.now() / 1000);

      const chunk = (delta, finishReason = null) => ({
        id, object: 'chat.completion.chunk', created, model,
        choices: [{ index: 0, delta, finish_reason: finishReason }],
      });

      // If the client goes away mid-answer, ask the agent to stop the
      // current prompt (fire and forget; the session itself survives).
      let finished = false;
      res.on('close', () => {
        if (!finished && entry.client && entry.acpSessionId && !entry.client.dead) {
          try {
            entry.client.notify('session/cancel', { sessionId: entry.acpSessionId });
            console.log(`[bridge] session ${sessionLabel(entry)}: client disconnected; sent session/cancel`);
          } catch {}
        }
      });

      if (stream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        const sendChunk = obj => { if (!res.destroyed && !res.writableEnded) res.write(`data: ${JSON.stringify(obj)}\n\n`); };
        sendChunk(chunk({ role: 'assistant' }));
        try {
          await runChat(entry, agent, messages, text => sendChunk(chunk({ content: text })));
          finished = true;
          sendChunk(chunk({}, 'stop'));
          res.write('data: [DONE]\n\n');
          res.end();
          logEvent({ model, chat: entry.chatId.slice(0, 12), stream: true, ms: Date.now() - t0, status: 'ok' });
        } catch (e) {
          finished = true;
          logEvent({ model, chat: entry.chatId.slice(0, 12), stream: true, ms: Date.now() - t0, status: 'error', error: e.message });
          // Stream already started: report the error as an SSE error event, then close.
          if (!res.destroyed && !res.writableEnded) {
            res.write(`data: ${JSON.stringify({ error: { message: e.message, type: 'bridge_error' } })}\n\n`);
            res.write('data: [DONE]\n\n');
            res.end();
          }
        }
      } else {
        let full = '';
        try {
          await runChat(entry, agent, messages, text => { full += text; });
          finished = true;
          logEvent({ model, chat: entry.chatId.slice(0, 12), stream: false, ms: Date.now() - t0, status: 'ok' });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            id, object: 'chat.completion', created, model,
            choices: [{ index: 0, message: { role: 'assistant', content: full }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
          }));
        } catch (e) {
          finished = true;
          logEvent({ model, chat: entry.chatId.slice(0, 12), stream: false, ms: Date.now() - t0, status: 'error', error: e.message });
          openAiError(res, 502, e.message);
        }
      }
    });
    return;
  }

  openAiError(res, 404, `No route for ${req.method} ${url.pathname}.`);
});

// Graceful shutdown: close every session (which terminates its agent
// process) instead of leaving orphaned agent CLIs behind.
function shutdown(signal) {
  console.log(`[bridge] ${signal} received; closing ${sessions.size} session(s) and exiting`);
  for (const e of [...sessions.values()]) destroySession(e, `bridge shutdown (${signal})`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

server.listen(PORT, HOST, () => {
  const shownHost = HOST === '127.0.0.1' ? '127.0.0.1' : HOST;
  console.log('');
  console.log('  AnyModel Bridge v3 is running');
  console.log(`  URL:      http://${shownHost}:${PORT}/v1`);
  console.log(`  Auth:     ${TOKEN ? 'BRIDGE_TOKEN set — requests need the token as a Bearer key' : 'no token (fine on localhost; set BRIDGE_TOKEN before exposing the bridge)'}`);
  if (LOG_FILE) console.log(`  Log:      ${LOG_FILE} (one JSON line per request; no message contents)`);
  console.log('  Persistent sessions: ON — one agent session per chat, only the');
  console.log('  newest message is sent each turn. Sessions idle out after');
  console.log(`  ${Math.round(IDLE_MS / 60000)} min; at most ${MAX_SESSIONS} are kept (least recently used evicted).`);
  console.log(`  Live sessions: GET http://${shownHost}:${PORT}/sessions`);
  console.log('  Models (use these ids as the "model" in AnyModel Chat):');
  for (const m of Object.values(MODELS)) {
    const base = AGENTS[m.agentId];
    console.log(`    ${m.modelId.padEnd(14)} ${m.name}  ->  ${m.command} ${m.args.join(' ')}${base && base.verified ? '' : '  (unverified)'}${AGENT_FOUND[m.agentId] ? '' : '  (command NOT FOUND on PATH)'}`);
  }
  console.log('');
  if (HOST !== '127.0.0.1' && HOST !== 'localhost' && !TOKEN) {
    console.log('  !!! WARNING: BRIDGE_HOST is not localhost and BRIDGE_TOKEN is NOT');
    console.log('  !!! set. Anyone who can reach this address can drive your agent');
    console.log('  !!! CLIs with your accounts. Stop the bridge and set BRIDGE_TOKEN.');
    console.log('');
  }
  console.log('  WARNING: this bridge lets a web page drive agent CLIs with YOUR');
  console.log('  account and YOUR file/system permissions. Keep this window open');
  console.log('  while chatting, and close the bridge when you are done.');
  console.log('');
});
