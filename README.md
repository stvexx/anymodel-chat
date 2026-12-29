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
| Subscriptions (ACP bridge) | No key | Uses your existing subscriptions through the agent CLIs (Mistral Vibe, Gemini CLI, Claude Code, Codex) over the Agent Client Protocol. Needs the AnyModel Bridge program in the `bridge` folder running on your computer; see `bridge/README-bridge.md`. |

## How it works

- Pick a provider in the top bar, type a model name or press "Fetch models" to load the provider's live model list.
- Replies stream in live, with markdown and code block rendering.
- Chats save automatically on the device and remember which provider and model they used.
- A system prompt for new chats can be set in "Providers and keys".
- Provider errors (wrong key, no credit, network problems) are shown in the chat with the provider's own error text.

## Privacy

Everything lives under one local storage key (`anymodel.v1`) in your browser: API keys, base URLs, the system prompt and all chats. Nothing is sent anywhere except to the provider you are chatting with. Clearing the browser's site data wipes it all, keys included.

## Status

Version 1: chat core with provider switching. Possible stage two additions: memory across chats, file and image uploads, tools.
