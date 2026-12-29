#!/usr/bin/env node
// Automated tests for the AnyModel Bridge, driven by the mock ACP agent.
//
// What this proves (the parts that could not be exercised before, because
// they need a signed-in agent):
//   * the first message seeds a new ACP session with the flattened history
//   * the second message on the same chat is INCREMENTAL: only the new
//     user message is sent, on the same agent process and ACP session
//   * editing history forces a reseed with the full flattened history
//   * headerless requests fall back to a hash-keyed session
//   * model variants launch the agent with their extra arguments
//   * streaming (SSE) works, unknown models 404, and BRIDGE_TOKEN auth
//     rejects anonymous calls while accepting the token
//
// Run:  node tests/run-tests.mjs        (exit code 0 = all passed)

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE_SRC = path.join(HERE, '..', 'bridge', 'bridge.mjs');
const MOCK = path.join(HERE, 'mock-acp-agent.mjs');
const PORT = 8917;
const BASE = `http://127.0.0.1:${PORT}`;

let passed = 0, failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}${extra ? ' — ' + extra : ''}`); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function waitForHealth(proc) {
  for (let i = 0; i < 100; i++) {
    if (proc.exitCode !== null) throw new Error(`bridge exited early with code ${proc.exitCode}`);
    try { const r = await fetch(`${BASE}/health`); if (r.ok) return; } catch {}
    await sleep(100);
  }
  throw new Error('bridge did not come up within 10 s');
}

function startBridge(tmp, extraEnv) {
  const env = { ...process.env, BRIDGE_PORT: String(PORT), MOCK_ACP_LOG: path.join(tmp, 'mock-log.jsonl'), ...extraEnv };
  const proc = spawn(process.execPath, [path.join(tmp, 'bridge.mjs')], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stderr.on('data', d => process.stderr.write(`[bridge] ${d}`));
  return proc;
}

async function chat({ model = 'mock', chatId, messages, stream = false, token }) {
  const headers = { 'Content-Type': 'application/json' };
  if (chatId) headers['x-anymodel-chat-id'] = chatId;
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${BASE}/v1/chat/completions`, {
    method: 'POST', headers,
    body: JSON.stringify({ model, messages, stream }),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  return { status: res.status, text, json: () => JSON.parse(text) };
}

function mockLog(tmp) {
  const p = path.join(tmp, 'mock-log.jsonl');
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
}

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'anymodel-bridge-test-'));
  fs.copyFileSync(BRIDGE_SRC, path.join(tmp, 'bridge.mjs'));
  fs.writeFileSync(path.join(tmp, 'bridge.config.json'), JSON.stringify({
    agents: {
      mock: {
        name: 'Mock agent (tests)',
        command: process.execPath,
        args: [MOCK],
        variants: [{ id: 'mock-fast', name: 'Mock agent · fast variant', args: ['--fast'] }],
      },
    },
  }, null, 2));

  const logPath = path.join(tmp, 'bridge-log.jsonl');
  let proc = startBridge(tmp, { BRIDGE_LOG: logPath });
  try {
    await waitForHealth(proc);

    console.log('— endpoints —');
    const health = await (await fetch(`${BASE}/health`)).json();
    check('GET /health reports ok', health.status === 'ok' && health.version === '3.0.0', JSON.stringify(health));
    const models = await (await fetch(`${BASE}/v1/models`)).json();
    const ids = models.data.map(m => m.id);
    check('GET /v1/models lists mock and its variant', ids.includes('mock') && ids.includes('mock-fast'), ids.join(','));

    console.log('— persistent sessions (chat A) —');
    const r1 = await chat({ chatId: 'test-chat-A', messages: [{ role: 'user', content: 'Hello one' }] });
    check('first message answered by mock', r1.status === 200 && r1.json().choices[0].message.content === 'MOCK-REPLY[1]', r1.text.slice(0, 200));
    let prompts = mockLog(tmp).filter(e => e.type === 'prompt');
    check('seed prompt is the flattened history', prompts.length === 1 && prompts[0].text === 'Hello one', JSON.stringify(prompts[0]));

    const r2 = await chat({
      chatId: 'test-chat-A',
      messages: [
        { role: 'user', content: 'Hello one' },
        { role: 'assistant', content: 'MOCK-REPLY[1]' },
        { role: 'user', content: 'Second question' },
      ],
    });
    prompts = mockLog(tmp).filter(e => e.type === 'prompt');
    check('second message answered on the same process', r2.status === 200 && r2.json().choices[0].message.content === 'MOCK-REPLY[2]', r2.text.slice(0, 200));
    check('second prompt is INCREMENTAL (only the new message)', prompts.length === 2 && prompts[1].text === 'Second question', JSON.stringify(prompts[1]));

    const r3 = await chat({
      chatId: 'test-chat-A',
      messages: [
        { role: 'user', content: 'Hello one' },
        { role: 'assistant', content: 'EDITED REPLY' },
        { role: 'user', content: 'Second question' },
      ],
    });
    prompts = mockLog(tmp).filter(e => e.type === 'prompt');
    check('edited history forces a reseed with full history',
      r3.status === 200 && prompts.length === 3 && prompts[2].text.includes('User: Hello one') && prompts[2].text.includes('Assistant: EDITED REPLY'),
      JSON.stringify(prompts[2]));

    console.log('— streaming (chat A, 4th turn) —');
    const r4 = await chat({
      chatId: 'test-chat-A', stream: true,
      messages: [
        { role: 'user', content: 'Hello one' },
        { role: 'assistant', content: 'EDITED REPLY' },
        { role: 'user', content: 'Second question' },
        { role: 'assistant', content: 'MOCK-REPLY[3]' },
        { role: 'user', content: 'Fourth' },
      ],
    });
    // The mock sends its reply in two chunks, so reassemble the SSE deltas
    // before comparing (the raw stream never contains the joined string).
    const joined = r4.text.split('\n')
      .filter(l => l.startsWith('data: ') && !l.includes('[DONE]'))
      .map(l => { try { return JSON.parse(l.slice(6)).choices?.[0]?.delta?.content || ''; } catch { return ''; } })
      .join('');
    check('SSE stream delivers the reply and [DONE]', r4.status === 200 && joined === 'MOCK-REPLY[4]' && r4.text.includes('[DONE]'), `joined=${JSON.stringify(joined)}`);

    const sess = await (await fetch(`${BASE}/sessions`)).json();
    const a = sess.data.find(s => s.chat.startsWith('test-chat-A'));
    check('/sessions shows chat A with 4 requests / 4 messages on a live process',
      !!a && a.requests === 4 && a.messages === 4 && a.process_alive === true && a.source === 'header', JSON.stringify(sess.data));

    console.log('— headerless fallback —');
    const r5 = await chat({ messages: [{ role: 'user', content: 'No header here' }] });
    const sess2 = await (await fetch(`${BASE}/sessions`)).json();
    check('headerless request creates a hash session', r5.status === 200 && sess2.data.some(s => s.source === 'hash'), JSON.stringify(sess2.data));

    console.log('— model variant —');
    const r6 = await chat({ model: 'mock-fast', chatId: 'test-chat-B', messages: [{ role: 'user', content: 'Variant hello' }] });
    const starts = mockLog(tmp).filter(e => e.type === 'start');
    check('variant launches the agent with its extra args',
      r6.status === 200 && starts.length === 3 && starts[2].argv.includes('--fast'),
      JSON.stringify(starts.map(s => s.argv)));

    console.log('— session management (DELETE /sessions) —');
    const startsBeforeD = mockLog(tmp).filter(e => e.type === 'start').length;
    const d1 = await chat({ chatId: 'test-chat-D', messages: [{ role: 'user', content: 'D one' }] });
    const sessD = await (await fetch(`${BASE}/sessions`)).json();
    check('chat D session exists', d1.status === 200 && sessD.data.some(s => s.chat.startsWith('test-chat-D')), JSON.stringify(sessD.data.map(s => s.chat)));
    const del = await fetch(`${BASE}/sessions?chat_id=${encodeURIComponent('test-chat-D')}`, { method: 'DELETE' });
    const delJson = await del.json();
    check('DELETE closes the session', del.status === 200 && delJson.data.closed === 1, `${del.status} ${JSON.stringify(delJson)}`);
    const sessD2 = await (await fetch(`${BASE}/sessions`)).json();
    check('session is gone from /sessions', !sessD2.data.some(s => s.chat.startsWith('test-chat-D')));
    const d2 = await chat({
      chatId: 'test-chat-D',
      messages: [
        { role: 'user', content: 'D one' },
        { role: 'assistant', content: 'MOCK-REPLY[1]' },
        { role: 'user', content: 'D two' },
      ],
    });
    const startsAfterD = mockLog(tmp).filter(e => e.type === 'start').length;
    const promptsNow = mockLog(tmp).filter(e => e.type === 'prompt');
    const lastPrompt = promptsNow[promptsNow.length - 1];
    check('next message respawns the agent and reseeds with full history',
      d2.status === 200 && startsAfterD === startsBeforeD + 2 &&
      lastPrompt.text.includes('User: D one') && lastPrompt.text.includes('D two'),
      `starts ${startsBeforeD} -> ${startsAfterD}; last prompt ${JSON.stringify(lastPrompt)}`);

    console.log('— errors —');
    const r7 = await chat({ model: 'no-such-model', messages: [{ role: 'user', content: 'hi' }] });
    check('unknown model returns 404', r7.status === 404 && r7.text.includes('no-such-model'), `${r7.status} ${r7.text.slice(0, 120)}`);

    console.log('— token auth (bridge restarted with BRIDGE_TOKEN) —');
    proc.kill('SIGTERM');
    await sleep(600);
    proc = startBridge(tmp, { BRIDGE_TOKEN: 'sekrit' });
    await waitForHealth(proc);
    const noTok = await fetch(`${BASE}/v1/models`);
    check('no token -> 401', noTok.status === 401, String(noTok.status));
    const badTok = await fetch(`${BASE}/v1/models`, { headers: { Authorization: 'Bearer wrong' } });
    check('wrong token -> 401', badTok.status === 401, String(badTok.status));
    const okTok = await chat({ token: 'sekrit', chatId: 'test-chat-T', messages: [{ role: 'user', content: 'Token hello' }] });
    check('right token -> chat works', okTok.status === 200 && okTok.text.includes('MOCK-REPLY'), `${okTok.status} ${okTok.text.slice(0, 120)}`);

    console.log('— request log (BRIDGE_LOG) —');
    const logLines = fs.readFileSync(logPath, 'utf8').trim().split('\n').map(l => JSON.parse(l));
    check('log has ok entries for the chats so far', logLines.length >= 5 && logLines.every(l => l.status === 'ok' && typeof l.ms === 'number' && l.ts), `${logLines.length} lines`);
    check('log records the model and stream flag', logLines.some(l => l.model === 'mock' && l.stream === true));
    check('log never contains message contents', !fs.readFileSync(logPath, 'utf8').includes('A first question'));

    console.log('— graceful shutdown —');
    const startsNow = mockLog(tmp).filter(e => e.type === 'start');
    const mockPid = startsNow[startsNow.length - 1].pid;
    proc.kill('SIGTERM');
    let exited = false;
    for (let i = 0; i < 40 && !exited; i++) { if (proc.exitCode !== null) exited = true; else await sleep(100); }
    check('bridge exits on SIGTERM', exited, `exitCode=${proc.exitCode}`);
    let mockAlive = true;
    try { process.kill(mockPid, 0); } catch { mockAlive = false; }
    // The bridge SIGTERMs the agent and escalates to SIGKILL after 2 s;
    // give the escalation a moment before declaring an orphan.
    for (let i = 0; i < 25 && mockAlive; i++) { await sleep(100); try { process.kill(mockPid, 0); } catch { mockAlive = false; } }
    check('agent process is not orphaned', !mockAlive, `mock pid ${mockPid} still alive`);
  } finally {
    try { proc.kill('SIGKILL'); } catch {}
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) { console.log(`test artifacts kept at ${tmp}`); process.exit(1); }
  fs.rmSync(tmp, { recursive: true, force: true });
}

main().catch(e => { console.error('TEST RUNNER ERROR:', e); process.exit(1); });
