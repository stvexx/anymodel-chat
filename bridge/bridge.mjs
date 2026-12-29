#!/usr/bin/env node
// AnyModel Bridge — lets the AnyModel Chat browser app use AI *subscriptions*
// through ACP (Agent Client Protocol) agent CLIs.
//
// It exposes a small OpenAI-compatible HTTP API on 127.0.0.1 and translates
// each chat request into an ACP session (JSON-RPC over stdio) with the
// chosen agent CLI (vibe-acp, gemini, claude-code-acp, codex-acp, ...).
//
// Zero dependencies. Requires Node.js >= 18.
// v1 model: one agent process per request, killed when the request ends.
//
// SECURITY: the bridge binds to localhost only, but any web page open in
// your browser can call it, and the agent CLIs run with YOUR permissions
// (they can read files and run commands in the session working directory).
// Only run the bridge while you are using it, and close it afterwards.

import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const BRIDGE_DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.BRIDGE_PORT || 8799);
const TIMEOUT_MS = Number(process.env.BRIDGE_TIMEOUT_MS || 120_000);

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

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function openAiError(res, status, message) {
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
// the prompt ends with the latest user message (unlabelled).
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

// ---------------------------------------------------------------------------
// Minimal ACP client: newline-delimited JSON-RPC over the child's stdio.
// ---------------------------------------------------------------------------
class AcpSession {
  constructor(agentId, agent, onText) {
    this.agentId = agentId;
    this.onText = onText;
    this.nextId = 1;
    this.pending = new Map();
    this.stderrTail = '';
    this.exited = null;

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
      if (this.pending.size) {
        this.#failAll(new Error(
          `Agent "${agentId}" exited (code ${code}${signal ? ', signal ' + signal : ''}) before answering.` +
          (this.stderrTail ? ` Last output: ${this.stderrTail.trim().slice(-300)}` : '')));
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
        this.onText(u.content.text);
      }
      return;
    }
    if (msg.method && msg.id !== undefined) {
      // A request from the agent to us (permissions, file access, ...).
      // v1 is a chat bridge: we declared no fs/terminal capabilities, and we
      // never auto-approve tool calls, so permission requests are declined.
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
    this.proc.stdin.write(JSON.stringify(obj) + '\n');
  }

  request(method, params) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.#send({ jsonrpc: '2.0', id, method, params });
    });
  }

  kill() {
    try { this.proc.kill('SIGTERM'); } catch {}
    setTimeout(() => { try { this.proc.kill('SIGKILL'); } catch {} }, 2000).unref();
  }
}

// ---------------------------------------------------------------------------
// Run one chat completion against one agent.
// ---------------------------------------------------------------------------
async function runAgent(agentId, agent, promptText, onText) {
  const session = new AcpSession(agentId, agent, onText);
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(
      `Agent "${agentId}" did not finish within ${Math.round(TIMEOUT_MS / 1000)} s (timeout).`)), TIMEOUT_MS);
  });
  const work = (async () => {
    await session.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'AnyModel Bridge', version: '1.0.0' },
    });
    const created = await session.request('session/new', { cwd: BRIDGE_DIR, mcpServers: [] });
    const sessionId = created?.sessionId;
    if (!sessionId) throw new Error(`Agent "${agentId}" did not return a sessionId from session/new.`);
    await session.request('session/prompt', {
      sessionId,
      prompt: [{ type: 'text', text: promptText }],
    });
  })();
  try {
    await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
    session.kill();
  }
}

// ---------------------------------------------------------------------------
// HTTP server
// ---------------------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  const url = new URL(req.url, 'http://127.0.0.1');

  if (req.method === 'GET' && url.pathname === '/') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('AnyModel Bridge is running. Models: GET /v1/models, Chat: POST /v1/chat/completions\n');
    return;
  }

  if (req.method === 'GET' && url.pathname === '/v1/models') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      object: 'list',
      data: Object.entries(AGENTS).map(([id, a]) => ({
        id, object: 'model', created: 0, owned_by: 'anymodel-bridge', name: a.name || id,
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

      const model = payload.model;
      const agent = AGENTS[model];
      if (!agent) {
        return openAiError(res, 404,
          `Unknown model "${model}". Available models (agents): ${Object.keys(AGENTS).join(', ')}.`);
      }
      const messages = Array.isArray(payload.messages) ? payload.messages : [];
      if (!messages.length) return openAiError(res, 400, 'No messages in request.');
      const promptText = flattenMessages(messages);
      const stream = payload.stream !== false; // app sends stream:true; default to streaming
      const id = `chatcmpl-${Date.now().toString(36)}`;
      const created = Math.floor(Date.now() / 1000);

      const chunk = (delta, finishReason = null) => ({
        id, object: 'chat.completion.chunk', created, model,
        choices: [{ index: 0, delta, finish_reason: finishReason }],
      });

      if (stream) {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        });
        const sendChunk = obj => res.write(`data: ${JSON.stringify(obj)}\n\n`);
        sendChunk(chunk({ role: 'assistant' }));
        try {
          await runAgent(model, agent, promptText, text => sendChunk(chunk({ content: text })));
          sendChunk(chunk({}, 'stop'));
          res.write('data: [DONE]\n\n');
          res.end();
        } catch (e) {
          // Stream already started: report the error as an SSE error event, then close.
          res.write(`data: ${JSON.stringify({ error: { message: e.message, type: 'bridge_error' } })}\n\n`);
          res.write('data: [DONE]\n\n');
          res.end();
        }
      } else {
        let full = '';
        try {
          await runAgent(model, agent, promptText, text => { full += text; });
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            id, object: 'chat.completion', created, model,
            choices: [{ index: 0, message: { role: 'assistant', content: full }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
          }));
        } catch (e) {
          openAiError(res, 502, e.message);
        }
      }
    });
    return;
  }

  openAiError(res, 404, `No route for ${req.method} ${url.pathname}.`);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('');
  console.log('  AnyModel Bridge is running');
  console.log(`  URL:      http://127.0.0.1:${PORT}/v1`);
  console.log('  Agents (use these ids as the "model" in AnyModel Chat):');
  for (const [id, a] of Object.entries(AGENTS)) {
    console.log(`    ${id.padEnd(8)} ${a.name || ''}  ->  ${a.command} ${(a.args || []).join(' ')}${a.verified ? '' : '  (unverified)'}`);
  }
  console.log('');
  console.log('  WARNING: this bridge lets a local web page drive agent CLIs with');
  console.log('  YOUR account and YOUR file/system permissions. It listens on');
  console.log('  localhost only. Keep this window open while chatting, and close');
  console.log('  the bridge when you are done.');
  console.log('');
});
