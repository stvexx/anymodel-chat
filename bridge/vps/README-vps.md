# AnyModel Bridge on a VPS — subscriptions in your pocket

Running the bridge on a small always-on server instead of your PC means
the agent sessions stay alive, every device can reach the bridge, and
your phone gets your subscriptions (Vibe, Gemini, …) through AnyModel
Chat anywhere. This guide uses a cheap VPS plus **Tailscale** (free for
personal use), so the bridge is never exposed to the open internet.

> **The one rule that matters:** never publish the bridge's raw port to
> the internet. It has token auth (v3), but it drives agent CLIs signed
> in with *your* subscriptions — treat it like a key to your accounts.
> Tailscale Serve (below) gives it a real HTTPS name reachable only from
> your own devices.

## 1. Get a server

Any small Linux VPS works. A Hetzner CX22-class machine in Helsinki
(~€4–5/month) is plenty: 2 vCPU / 4 GB is far more than the bridge and
agent CLIs need. Ubuntu or Debian is easiest.

## 2. Install the pieces

```bash
# Node.js (LTS) — via NodeSource or your distro
node --version

# Tailscale
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up        # sign in; this machine joins your tailnet

# The agent CLIs you use, then sign in to each in a terminal:
#   Mistral Vibe:  uv tool install --python 3.13 mistral-vibe   (or pip)
#                  vibe            -> sign in (device code works on a VPS:
#                                   it has normal internet egress)
#   Gemini CLI:    npm install -g @google/gemini-cli
#                  gemini          -> Login with Google
```

The sign-ins are the whole point of the VPS: unlike a restricted
sandbox, a normal VPS can complete the device-code/browser login flows,
once, in your SSH session.

## 3. Install the bridge

Copy this repo's `bridge/` folder to `~/anymodel-chat/bridge` on the
server (git clone your repo, or scp the folder). Then:

```bash
cd ~/anymodel-chat/bridge/vps
openssl rand -hex 24                      # <- your BRIDGE_TOKEN, save it
cp bridge.env.example ~/.config/anymodel-bridge.env
nano ~/.config/anymodel-bridge.env        # paste the token
cp anymodel-bridge.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now anymodel-bridge
loginctl enable-linger $USER
curl http://127.0.0.1:8799/health         # {"status":"ok",...,"auth":"token"}
```

## 4. Publish it to your devices only

```bash
tailscale serve --bg http://127.0.0.1:8799
tailscale serve status                    # shows your https://<machine>.<tailnet>.ts.net name
```

That name is reachable **only from devices signed in to your Tailscale
account**, over HTTPS — exactly what the app needs (a web page on
`https://…` cannot call a plain-`http://` bridge, which is why Serve's
HTTPS matters off your own computer).

## 5. Point AnyModel Chat at it

On each device, in **Providers and keys → Subscriptions (ACP bridge)**:

- **Base URL:** `https://<machine>.<tailnet>.ts.net/v1`
- **API key:** your `BRIDGE_TOKEN`

Then **Fetch models**, pick an agent (or a variant like
`gemini-helium`), and chat. Sessions persist on the server for 30 idle
minutes, so a conversation started on your phone is still warm when you
pick it up on your PC.

## Notes and limits

- **Ollama and other local providers do not move** — they still run
  wherever they run; only the ACP subscriptions live on the VPS.
- **Terms grey area:** subscriptions are sold for your personal use of
  the vendor's own clients. Driving them through ACP on your own server
  is the same protocol their editor integrations use, but the call about
  your accounts is yours.
- Keep the box patched (`sudo apt update && sudo apt upgrade`), and let
  the agents' CLIs update occasionally — a stale CLI is the usual cause
  of ACP surprises.
- Back up `~/.config/anymodel-bridge.env` in your password manager (it
  holds the token) — nothing else on the box is precious; the agent
  logins can be redone.
