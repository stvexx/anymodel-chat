# AnyModel Bridge — use your AI subscriptions in AnyModel Chat

Your AI subscriptions (Mistral Vibe, Gemini, Claude, ChatGPT/Codex) cannot be
used with API keys. But the agent programs behind those subscriptions speak a
standard protocol called ACP (Agent Client Protocol) — the same protocol
editors like Zed use to drive them.

The AnyModel Bridge is a small program that runs on your own computer. It
pretends to be an OpenAI-style server on `http://127.0.0.1:8799/v1`, and it
keeps one live agent session per chat: the agent program you picked stays
running, holds the conversation itself over ACP, and streams each reply
back to AnyModel Chat.

```
AnyModel Chat (browser)  ->  AnyModel Bridge (this program)  ->  vibe-acp / gemini / claude / codex (your logins)
```

## What you need

1. **Node.js LTS** — install from https://nodejs.org (the LTS version).
   Check it worked by opening a terminal and running `node --version`.
2. **The agent programs, signed in.** Install each agent CLI you want to use
   and sign in to it **in a terminal first**. The logins are your normal
   subscription logins; the bridge never sees your password.
   - Mistral Vibe: install Vibe, then run `vibe` once and sign in.
   - Gemini: install the Gemini CLI, then run `gemini` once and sign in.
   - Claude: no separate install needed — the bridge starts it through `npx`
     the first time (it downloads the adapter once). To sign in, run
     `claude` in a terminal if you have Claude Code installed.
   - Codex: same pattern, started through `npx`; sign in with `codex` if you
     have it installed.

## Run the bridge

- **Windows:** double-click `start-bridge.bat` in this folder.
- **Any OS, from a terminal:** `node bridge.mjs` in this folder.

A window opens showing the agents it found and the address
`http://127.0.0.1:8799/v1`. Keep that window open while you chat; closing it
stops the bridge.

**Windows settings file:** copy `bridge.env.example` to `bridge.env`
(same folder) and uncomment the lines you need — `start-bridge.bat` and
`bridge-hidden.vbs` both read it, so the token/log/port settings apply
to the autostart path too. On other systems, set the same variables in
the shell or the service's env file.

To use a different port, set the `BRIDGE_PORT` environment variable before
starting (e.g. `BRIDGE_PORT=9000 node bridge.mjs`). Requests time out after
120 seconds (`BRIDGE_TIMEOUT_MS` can change that). Sessions idle out after
30 minutes (`BRIDGE_SESSION_IDLE_MS`, in milliseconds) and at most 8 are
kept at once (`BRIDGE_MAX_SESSIONS`).

**v3 options:**

- `BRIDGE_TOKEN` — a shared secret. When set, every API call must send it
  as `Authorization: Bearer <token>`; in AnyModel Chat, put the token in
  the **key field** of the "Subscriptions (ACP bridge)" provider. Leave it
  unset for plain localhost use.
- `BRIDGE_HOST` — the address to bind (default `127.0.0.1`). Set it only
  for a Tailscale/VPS-style setup, and **always together with
  `BRIDGE_TOKEN`** — the bridge prints a loud warning if it is reachable
  beyond localhost without a token.
- `GET /health` — unauthenticated status check: version, uptime, live
  session count, whether auth is on, and an `agents` map showing which
  agent commands were found on PATH (the startup banner flags missing
  ones too, so a CLI that is installed but not on PATH is obvious).
- `BRIDGE_LOG` — path to a request log file. When set, the bridge
  appends one JSON line per chat request (timestamp, model, chat,
  duration, status). Message contents are never logged.
- **On a server instead of your PC?** See `vps/README-vps.md` — a
  systemd unit, an env template, and a Tailscale Serve setup that keeps
  the bridge reachable only from your own devices.

## Connect AnyModel Chat

1. Open AnyModel Chat.
2. Choose the **"Subscriptions (ACP bridge)"** provider. (If your copy of
   the app labels it as a custom provider instead, pick Custom and set the
   base URL to `http://127.0.0.1:8799/v1` — no API key is needed.)
3. Press **Fetch models**. You should see the agents: `vibe`, `gemini`,
   `claude`, `codex` — plus any **model variants** (below), such as
   `gemini-helium`.
4. Pick one and chat. The first message to an agent can take a while —
   the agent program has to start first.

## Model variants (v3)

An agent entry can declare `variants`: extra model ids that start the
same agent with additional arguments, typically pinning the underlying
model. Variants appear in **Fetch models** next to the agents and keep
their own separate sessions. The bridge ships with two for Gemini CLI:

| Model id | Program started | Notes |
|---|---|---|
| `gemini-helium` | `gemini --experimental-acp -m gemini-helium` | Pins Gemini Helium. |
| `gemini-neon` | `gemini --experimental-acp -m gemini-4-neon` | Pins Gemini 4 Neon. |

If a future Gemini CLI renames its models, adjust or drop the variants in
`bridge.config.json` (a `variants` array on the agent replaces the
built-in one).

## How it behaves (v2: persistent sessions)

- **One live session per chat.** AnyModel Chat sends a per-chat id with
  each request (the `x-anymodel-chat-id` header). The bridge keeps one
  agent process and one ACP session per (agent, chat) pair, created on the
  first message and reused after that — so each chat in the app is one
  continuing conversation in the agent, not a new one per message.
- **Only the newest message is sent each turn.** The first message seeds
  the session with the whole conversation so far as one prompt (earlier
  turns labelled `User:` / `Assistant:`). After that, the bridge checks
  that the history in each new request matches what the session has seen
  and sends **only the new user message**; the agent holds the context
  itself, exactly like using the agent CLI in a terminal. That is what
  makes follow-up messages cheap: the agent (and its provider) can reuse
  the context it already has instead of re-reading everything.
- **Reseeding when things drift.** If a request's history does not match
  the live session (you edited or regenerated a message, the agent
  process died, a request timed out, …), the bridge quietly opens a fresh
  ACP session and seeds it with the full history from that request once,
  then continues incrementally. If the agent process died, it is restarted
  first — you do not have to do anything.
- **No chat id header?** Requests without `x-anymodel-chat-id` still reuse
  sessions: the bridge derives the session key from a hash of the first
  user message. Two different chats that start with the identical first
  message would collide under this fallback; the header is the precise
  mechanism and is what AnyModel Chat uses.
- **Lifetime.** A session expires after 30 minutes without a message and
  its agent process is closed. At most 8 sessions are kept; the least
  recently used one is closed to make room. Requests inside one chat are
  answered one at a time (queued); different chats can run at the same
  time. Closing the app tab mid-answer sends the agent a cancel for that
  prompt; the session itself survives.
- **Restarting the bridge loses the sessions** (they live in memory), but
  no conversation is lost: the app resends the history with the next
  message, the bridge sees it does not match any live session, and it
  reseeds a fresh one from that history.
- **Debugging:** `GET http://127.0.0.1:8799/sessions` lists the live
  sessions (chat id truncated, agent, age, idle time, request and message
  counts).
- **Closing a session on demand:** `DELETE
  http://127.0.0.1:8799/sessions?chat_id=<chat id>` terminates that
  chat's agent process and frees its slot. The conversation is not lost:
  the next message reseeds a fresh session from the app's history. Use
  it when an agent seems stuck.
- **Tool calls are not approved.** The agents are coding agents and may ask
  permission to read files or run commands. The bridge always declines
  those requests, so the agent answers as a chat model instead of acting
  as a coding agent. This is deliberate.
- The agent session runs in this `bridge` folder as its working directory.

## Per-agent notes

| Model id | Program the bridge starts | Status |
|---|---|---|
| `vibe` | `vibe-acp` (no arguments) | **Verified** — see below. Vibe 3.2.9 ships a separate `vibe-acp` program next to `vibe` itself; that is its ACP entry point. |
| `gemini` | `gemini --experimental-acp` | Unverified — Gemini CLI was not installed on the build machine. This is the ACP flag the Gemini CLI documents. |
| `claude` | `npx -y @zed-industries/claude-code-acp` | Unverified — not installed on the build machine. This is Zed's published ACP adapter for Claude Code. First use downloads it via `npx`. |
| `codex` | `npx -y @zed-industries/codex-acp` | Unverified — not installed on the build machine. Zed's published ACP adapter for Codex. First use downloads it via `npx`. |

To change a command or add an agent, create `bridge.config.json` next to
`bridge.mjs` — or copy `bridge.config.json.example` and edit it. For
example:

```json
{ "agents": { "vibe": { "command": "vibe-acp", "args": [] } } }
```

Variants can be overridden or added the same way:

```json
{ "agents": { "gemini": { "variants": [
  { "id": "gemini-helium", "name": "Gemini CLI · Helium", "args": ["-m", "gemini-helium"] }
] } } }
```

## Security — read this

- By default the bridge listens on **localhost only** (127.0.0.1). Nothing
  on your network or the internet can reach it.
- But **any web page open in your browser can call it**, and the agent
  programs run **with your account and your permissions** — the same access
  as if you ran them yourself in a terminal. The bridge also declines all
  tool-approval requests (see above), which limits what an agent can do,
  but the agent still runs as you.
- Practical rules: only run the bridge while you are using AnyModel Chat,
  and close it when you are done.
- If you bind it beyond localhost (`BRIDGE_HOST`, e.g. on a VPS reached
  over Tailscale), **always set `BRIDGE_TOKEN`**. Without the token,
  anyone who can reach the address can spend your subscriptions and drive
  your agent CLIs. Never publish the raw bridge port to the open internet.

## Verified on the build machine

Tested 29 December 2026 on the machine that built this (Linux, Node.js
v24.22.1, Mistral Vibe CLI 3.2.9 installed, **not** signed in to any
subscription on that machine):

- ✅ `node --check bridge.mjs` passes.
- ✅ Bridge starts, prints its agent list and the localhost warning, and
  `GET /v1/models` returns all four agents (`vibe`, `gemini`, `claude`,
  `codex`).
- ✅ CORS preflight (OPTIONS) is answered correctly, including the
  Private-Network-Access header Chrome asks for.
- ✅ **Vibe ACP invocation found and verified:** the entry point is the
  separate `vibe-acp` command installed next to `vibe` (there is no
  `vibe acp` subcommand and no `--acp` flag in 3.2.9 — both were tried).
  Speaking ACP to it directly, `initialize` answered correctly
  (protocolVersion 1, agent "Mistral Vibe", version 3.2.9).
- ✅ Full path through the bridge with `model: "vibe"`: the bridge completed
  the ACP `initialize` handshake, then `session/new` stopped with Vibe's
  own error **"Sign in to Mistral to continue."** (JSON-RPC error -32000).
  That is the expected stopping point on a machine with no Vibe login — it
  proves the protocol path works end to end up to authentication. In
  streaming mode the bridge delivered that error as an SSE error event
  followed by `[DONE]`; in non-streaming mode as a normal OpenAI-style
  error JSON (HTTP 502). No hang in either mode.
- ✅ Asking for a not-installed agent (`gemini` on that machine) returned a
  clean error immediately: `Could not start agent "gemini" ... spawn
  gemini ENOENT. Is it installed and on your PATH?`
- ✅ Asking for an unknown model returned a 404 error listing the available
  agents.
- ⚠️ **Not verified:** an actual chat reply from any agent (needs a real
  subscription sign-in, which the build machine does not have), and the
  `gemini`, `claude` and `codex` invocations (programs not installed
  there). The first real conversation on your PC is the true end-to-end
  test — if an agent answers with an error, AnyModel Chat shows the
  agent's own error text, which is the thing to send back for fixing.

### Persistent sessions (v2), tested 29 December 2026

Same build machine (Linux, Node.js v24.22.1, Vibe 3.2.9, still **not**
signed in):

- ✅ `node --check bridge.mjs` passes; bridge starts with the
  persistent-sessions banner; `GET /v1/models` returns all four agents.
- ✅ **Session reuse proven at the registry and process level.** Two
  requests with the same `x-anymodel-chat-id` were routed to a single
  session entry (`GET /sessions` showed one entry with `requests: 2`,
  later 3). The bridge log shows exactly one agent process spawn and one
  ACP `initialize` for that chat; the second request logged
  `reusing agent process (pid …)` with no new spawn and no second
  handshake. Both requests stopped at Vibe's "Sign in to Mistral to
  continue." error, as expected here.
- ✅ A request with a **different** chat id created a second, independent
  session entry with its own agent process (visible in `GET /sessions`
  and the log).
- ✅ A request **without** the header created a session via the
  first-message hash fallback (`source: "hash"` in `GET /sessions`).
- ✅ Unknown model still returns 404 listing the agents; the
  not-installed `gemini` still returns a clean error immediately and
  leaves no zombie entry in `GET /sessions`. Streaming mode delivers the
  sign-in error as an SSE error event followed by `[DONE]`.
- ✅ Test bridge shut down afterwards; port 8799 confirmed closed and no
  agent processes left behind.
- ⚠️ **Not verified:** true incremental prompting (second turn sending
  only the new message inside an established ACP session) and the
  idle-expiry / LRU / self-healing paths in live use. They cannot be
  exercised here because `session/new` itself refuses without a Mistral
  sign-in, so no ACP session ever gets established on this machine: every
  request retries the seeding step (on the same, reused process). The
  reuse of the session entry and the agent process — the parts that were
  previously spawning a brand-new agent per message — is proven; the
  in-session incremental step follows the same code path as seeding minus
  the history, and its first real exercise is the first signed-in
  conversation on your PC.

### v3 and the automated test suite, 30 December 2026

The repo now ships a **mock ACP agent** and a test runner in `tests/`
(`node tests/run-tests.mjs`). The mock speaks just enough ACP for the
bridge to drive it and logs every prompt it receives, which makes the
session behaviour assertable end to end. **All checks pass (21 as of
v3.3, including session close-on-demand and graceful shutdown)**,
including the ones v2 could not prove on this machine:

- ✅ First message seeds a session with exactly the flattened history.
- ✅ **Second message on the same chat is incremental**: the mock received
  only the new user message, on the same process and ACP session.
- ✅ Editing history forces a reseed with the full flattened history.
- ✅ SSE streaming delivers the reassembled reply and `[DONE]`;
  `/sessions` reports the chat with correct request/message counts.
- ✅ Headerless requests land on a hash-keyed fallback session.
- ✅ A model variant (`mock-fast`) launches the agent with its extra
  argument (`--fast` present in the recorded argv).
- ✅ Token auth: no token → 401, wrong token → 401, right token → chat
  works (bridge restarted with `BRIDGE_TOKEN` for this phase).
- ✅ `/health` reports ok; unknown model still 404s.

Still unverified, unchanged from v2: a real signed-in agent's replies
(the build machine has no subscription sign-in). The mock proves the
bridge's side of the protocol completely; the agent's side is each CLI's
own ACP implementation.

## Troubleshooting

- **The app says the bridge cannot be reached, or the browser console
  mentions `x-anymodel-chat-id` is not allowed.** The bridge program on
  the computer is an old version. Replace `bridge.mjs` with the current
  one from this folder, stop the old `node.exe` in Task Manager, and
  start the bridge again.
- **An agent shows "command NOT FOUND on PATH" in the bridge window**
  (or `false` in the `agents` map at http://localhost:8799/health).
  The CLI is not installed, or it is installed but its folder is not on
  the PATH. Install it, or fix the PATH, then restart the bridge.
- **The app gets 401 errors.** The bridge is running with a
  `BRIDGE_TOKEN`; the token goes in the app's "Subscriptions (ACP
  bridge)" API-key field.
- **The agent answers with a sign-in error.** The bridge cannot sign in
  for you: run the agent's CLI once in a terminal (e.g. `gemini`, or
  `vibe`) and complete its sign-in there; the bridge inherits it.
- **You changed the model inside the agent CLI but the app still uses
  the old one.** Sessions are per chat and keep their context; use the
  app's session reset (or `DELETE /sessions?chat_id=...`) — or pick one
  of the bridge's pinned model variants (e.g. `gemini-helium`) in the
  app instead.

## Start automatically with Windows

So you never have to start the bridge by hand:

1. Double-click `install-autostart.bat` once. It puts a shortcut in your Windows Startup folder.
2. From then on, the bridge starts hidden in the background at every logon (no window). To use it immediately without logging out, double-click `bridge-hidden.vbs` once.

Notes:
- Only one bridge can run at a time (they share port 8799). With autostart on, do not also double-click `start-bridge.bat`; if the app cannot reach the bridge, check Task Manager for `node.exe`.
- The bridge only listens on your own machine (127.0.0.1) and the agents only run when the app sends a message.
- To stop the bridge right now: end the `node.exe` process in Task Manager.
- To remove autostart: run `uninstall-autostart.bat`.
