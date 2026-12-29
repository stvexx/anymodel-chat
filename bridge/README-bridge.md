# AnyModel Bridge — use your AI subscriptions in AnyModel Chat

Your AI subscriptions (Mistral Vibe, Gemini, Claude, ChatGPT/Codex) cannot be
used with API keys. But the agent programs behind those subscriptions speak a
standard protocol called ACP (Agent Client Protocol) — the same protocol
editors like Zed use to drive them.

The AnyModel Bridge is a small program that runs on your own computer. It
pretends to be an OpenAI-style server on `http://127.0.0.1:8799/v1`, and for
every chat message it starts the agent program you picked, has the
conversation with it over ACP, and streams the reply back to AnyModel Chat.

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

To use a different port, set the `BRIDGE_PORT` environment variable before
starting (e.g. `BRIDGE_PORT=9000 node bridge.mjs`). Requests time out after
120 seconds (`BRIDGE_TIMEOUT_MS` can change that).

## Connect AnyModel Chat

1. Open AnyModel Chat.
2. Choose the **"Subscriptions (ACP bridge)"** provider. (If your copy of
   the app labels it as a custom provider instead, pick Custom and set the
   base URL to `http://127.0.0.1:8799/v1` — no API key is needed.)
3. Press **Fetch models**. You should see the agents: `vibe`, `gemini`,
   `claude`, `codex`.
4. Pick one and chat. The first message to an agent can take a while —
   the agent program has to start first.

## How it behaves (v1 notes)

- **One agent process per message.** Each chat request starts a fresh agent
  process and a fresh ACP session, sends the whole conversation so far as
  one prompt (earlier turns labelled `User:` / `Assistant:`), streams the
  reply, and then closes the process. That keeps the bridge simple and
  stateless, at the cost of a startup pause on every message.
- **Tool calls are not approved.** The agents are coding agents and may ask
  permission to read files or run commands. The bridge always declines
  those requests, so the agent answers as a chat model instead of acting
  as a coding agent. This is deliberate for v1.
- The agent session runs in this `bridge` folder as its working directory.

## Per-agent notes

| Model id | Program the bridge starts | Status |
|---|---|---|
| `vibe` | `vibe-acp` (no arguments) | **Verified** — see below. Vibe 3.2.9 ships a separate `vibe-acp` program next to `vibe` itself; that is its ACP entry point. |
| `gemini` | `gemini --experimental-acp` | Unverified — Gemini CLI was not installed on the build machine. This is the ACP flag the Gemini CLI documents. |
| `claude` | `npx -y @zed-industries/claude-code-acp` | Unverified — not installed on the build machine. This is Zed's published ACP adapter for Claude Code. First use downloads it via `npx`. |
| `codex` | `npx -y @zed-industries/codex-acp` | Unverified — not installed on the build machine. Zed's published ACP adapter for Codex. First use downloads it via `npx`. |

To change a command or add an agent, create `bridge.config.json` next to
`bridge.mjs`, for example:

```json
{ "agents": { "vibe": { "command": "vibe-acp", "args": [] } } }
```

## Security — read this

- The bridge listens on **localhost only** (127.0.0.1). Nothing on your
  network or the internet can reach it.
- But **any web page open in your browser can call it**, and the agent
  programs run **with your account and your permissions** — the same access
  as if you ran them yourself in a terminal. The bridge also declines all
  tool-approval requests (see above), which limits what an agent can do,
  but the agent still runs as you.
- Practical rules: only run the bridge while you are using AnyModel Chat,
  close it when you are done, and do not change it to listen on other
  addresses.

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

## Start automatically with Windows

So you never have to start the bridge by hand:

1. Double-click `install-autostart.bat` once. It puts a shortcut in your Windows Startup folder.
2. From then on, the bridge starts hidden in the background at every logon (no window). To use it immediately without logging out, double-click `bridge-hidden.vbs` once.

Notes:
- Only one bridge can run at a time (they share port 8799). With autostart on, do not also double-click `start-bridge.bat`; if the app cannot reach the bridge, check Task Manager for `node.exe`.
- The bridge only listens on your own machine (127.0.0.1) and the agents only run when the app sends a message.
- To stop the bridge right now: end the `node.exe` process in Task Manager.
- To remove autostart: run `uninstall-autostart.bat`.
