# AnyModel Chat

Your own AI chat app that runs entirely in the browser. Bring your own API keys and switch between providers and models freely. No server, no account, no middleman: keys and chats are stored only in the browser's local storage on your device, and requests go straight from your device to the provider you picked.

## Run it

- Open `index.html` in any modern browser on Windows, Android or iPhone, or
- serve the folder with any static host (GitHub Pages works: Settings, Pages, deploy from the `main` branch), then add it to your home screen or desktop like an app.

## Providers built in

| Provider | Where the key comes from | Notes |
|---|---|---|
| OpenRouter | openrouter.ai | One key reaches hundreds of models. Fastest way to start. |
| Google Gemini | Google AI Studio | Uses Google's OpenAI compatible endpoint. |
| Mistral | La Plateforme (console.mistral.ai) | An API key is required. A Mistral Vibe subscription is not an API key and cannot be used here. |
| OpenAI | platform.openai.com | ChatGPT models through the API. |
| Anthropic | console.anthropic.com | Claude models; the app uses Anthropic's browser access mode. |
| DeepSeek | platform.deepseek.com | |
| Ollama (local) | No key needed | The device must reach the machine running Ollama. On the same computer use `http://localhost:11434/v1`; from a phone use the computer's network address, and start Ollama with `OLLAMA_ORIGINS=*` so browser calls are allowed. |
| Custom | Any OpenAI compatible endpoint | LM Studio, a home server, or any other provider: type the base URL and an optional key. |
| Subscriptions (ACP bridge) | No key (or the bridge token) | Uses your existing subscriptions through the agent CLIs (Mistral Vibe, Gemini CLI, Claude Code, Codex) over the Agent Client Protocol, including pinned model variants such as `gemini-helium`. Needs the AnyModel Bridge program in the `bridge` folder running on your computer; see `bridge/README-bridge.md`. If the bridge runs with `BRIDGE_TOKEN`, enter the token as this provider's key. |

## How it works

- Pick a provider in the top bar, type a model name or press "Fetch models" to load the provider's live model list.
- Replies stream in live, with markdown rendering including tables (with or without outer pipes), images, horizontal rules, task lists, strikethrough and code blocks (language label + Copy button each).
- Every message can be copied, edited and resent, regenerated, or deleted. Replies can also be read aloud (Listen), and you can dictate with the 🎙 button where the browser supports it.
- While a reply streams, you can already type and Send the next message — it queues and goes automatically when the reply finishes. Half-typed text is kept as a per-chat draft when you switch chats. ArrowUp in an empty composer recalls your last message in the chat.
- **Compare mode** lets a second model answer the same prompt side by side. **Find** (in the chat bar) jumps between matching messages.
- Attach images with the 📎 button or by pasting; they are downscaled on the device and sent to vision-capable models.
- Save reusable prompts as **snippets** and insert them into any chat.
- Chats save automatically on the device and remember which provider and model they used. The sidebar lists pinned chats first, then by most recent activity (with a "3h ago" style timestamp); search matches titles, message text, provider and model names. Pin, rename and duplicate chats in the sidebar; copy or share a whole chat from the chat bar.
- The browser tab shows the open chat's title — and a "✓ Reply ready" marker when a reply finishes in a background tab. Escape closes any open dialog.
- The bar above a chat shows its token usage and estimated cost (real usage when the provider reports it, a marked ~estimate otherwise — the estimate also accounts for non-English text; subscription chats show no per-token cost). Per-provider Temperature / Max tokens and a monthly budget warning live in Settings.
- Export all chats and settings as a JSON backup (keys are never included) or a single chat as Markdown; importing a backup offers Merge (keep your chats) or Replace.
- A system prompt for new chats and an Auto / Light / Dark theme can be set in "Providers and keys".
- Provider errors (wrong key, no credit, network problems) are shown in the chat with the provider's own error text.

## Privacy

Everything lives under one local storage key (`anymodel.v1`) in your browser: API keys, base URLs, the system prompt and all chats. Nothing is sent anywhere except to the provider you are chatting with. Clearing the browser's site data wipes it all, keys included. Backup exports never contain API keys.

## Status

Version 3.9.6 (see `CHANGELOG.md`). Automated test suites live in `tests/` — run `node tests/app-tests.mjs` (app logic) and `node tests/run-tests.mjs` (bridge, end to end against a mock ACP agent). The bridge's `GET /health` reports uptime, live sessions and request/error counters, and its optional request log (`BRIDGE_LOG`) rotates at a size cap (`BRIDGE_LOG_MAX_BYTES`, default 5 MB).
