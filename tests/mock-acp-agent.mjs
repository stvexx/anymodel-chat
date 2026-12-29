#!/usr/bin/env node
// Mock ACP agent for AnyModel Bridge tests.
//
// Speaks just enough of the Agent Client Protocol (newline-delimited
// JSON-RPC over stdio) for the bridge to drive it:
//   initialize  -> canned result
//   session/new -> a fixed session id
//   session/prompt -> logs the prompt text, streams two text chunks back
//                     as session/update notifications, then resolves
//
// Every prompt it receives is appended as one JSON line to the file named
// by MOCK_ACP_LOG (default: mock-acp-log.jsonl next to this script), and a
// startup line records the argv it was launched with, so tests can assert
// exactly what the bridge sent (seed vs incremental) and which arguments a
// model variant added.

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const LOG = process.env.MOCK_ACP_LOG ||
  path.join(path.dirname(fileURLToPath(import.meta.url)), 'mock-acp-log.jsonl');

let promptCount = 0;
fs.appendFileSync(LOG, JSON.stringify({ type: 'start', pid: process.pid, argv: process.argv.slice(2) }) + '\n');

function send(obj) { process.stdout.write(JSON.stringify(obj) + '\n'); }

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', line => {
  line = line.trim();
  if (!line) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.id === undefined) return; // notification (e.g. session/cancel): ignore

  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0', id: msg.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: {},
        agentInfo: { name: 'Mock ACP Agent', version: '1.0.0' },
      },
    });
    return;
  }
  if (msg.method === 'session/new') {
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'mock-session-1' } });
    return;
  }
  if (msg.method === 'session/prompt') {
    promptCount++;
    const text = (msg.params?.prompt || [])
      .filter(p => p && p.type === 'text')
      .map(p => p.text || '')
      .join('\n');
    fs.appendFileSync(LOG, JSON.stringify({ type: 'prompt', n: promptCount, text }) + '\n');
    const reply = `MOCK-REPLY[${promptCount}]`;
    send({
      jsonrpc: '2.0', method: 'session/update',
      params: {
        sessionId: msg.params?.sessionId,
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: reply.slice(0, 6) } },
      },
    });
    send({
      jsonrpc: '2.0', method: 'session/update',
      params: {
        sessionId: msg.params?.sessionId,
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: reply.slice(6) } },
      },
    });
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
    return;
  }
  send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `mock agent: unknown method ${msg.method}` } });
});
