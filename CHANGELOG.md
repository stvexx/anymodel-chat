# AnyModel Chat — changelog

## v3.9.14 — 30 December 2026

- Angle-bracket autolinks render as links: `<https://…>` in a
  reply was shown as literal text before; it now becomes a
  normal link, and `<name@example.ee>` becomes a mailto link.
  Plain `<`/`>` comparisons in text stay literal. Covered by tests.

## v3.9.13 — 30 December 2026

- Inline code spans now stay literal: formatting markers
  inside backticks (`**bold**`, `~~strike~~`, or a markdown
  link) were formatted/linked before, corrupting code samples
  in replies; the inline formatter now extracts code spans
  first and restores them after every other rule has run.
  Formatting outside the span on the same line is unchanged.
  Covered by tests.

## v3.9.12 — 30 December 2026

- Plus-bulleted lists now render: a list written with `+`
  markers (a CommonMark form some models emit) rendered as
  literal paragraphs before and now groups into a `<ul>` like
  `-`/`*` lists, including task-list items. A `+` without a
  following space (e.g. `+5 degrees`) still stays a paragraph.
  Covered by tests.

## v3.9.11 — 30 December 2026

- Tilde code fences now render as code blocks: a block fenced
  with `~~~` (a CommonMark form some models emit) rendered as
  literal paragraphs before and now gets the same escaped
  `<pre>` block, Copy button and language label as a backtick
  fence. The closing fence must match the opening one, so a
  `~~~` block is not closed by backticks and tildes inside a
  backtick fence stay literal code. Covered by tests.

## v3.9.10 — 30 December 2026

- Setext headings now render: a title underlined with `===`
  becomes an `<h1>` and one underlined with `---` an `<h2>`,
  instead of a paragraph followed by a literal `===` or an
  `<hr>`. A `---` after a blank line still renders as `<hr>`,
  and list items are never turned into headings. Covered by
  tests.

## v3.9.9 — 30 December 2026

- ATX heading closing hashes are stripped: `## Title ##` rendered
  the trailing `##` as literal text before and now emits just the
  title. A hash glued to text (`C#`) or a `#5`-style ending is
  left untouched. Covered by tests.

## v3.9.8 — 30 December 2026

- Markdown headings now cover all six levels: `#####` and
  `######` rendered as literal paragraphs before and now emit
  `<h5>`/`<h6>` (with matching styles); seven or more `#` still
  stay a paragraph. Covered by tests.

## v3.9.7 — 30 December 2026

- Markdown tables now honour column alignment from the separator
  row (`:---` left, `---:` right, `:---:` center), applied to both
  header and body cells; columns without colons render exactly as
  before. Covered by tests.

## v3.9.6 — 30 December 2026

- Ordered lists that don't start at 1 (e.g. a reply continuing a
  numbered list from `3.`) now keep their numbering via the
  `<ol start>` attribute, with both `.` and `)` delimiters; a list
  starting at 1 renders exactly as before. Covered by tests.

## v3.9.5 — 30 December 2026

- Markdown images (`![alt](https://…)`) now render as images in
  replies instead of a stray "!" followed by a link. Only http(s)
  sources render; alt text is escaped, so it cannot break out of
  the attribute. Covered by tests.

## v3.9.4 — 30 December 2026 (local only, not yet published)

- Backups are complete now: they include the per-provider generation
  settings (temperature / max tokens) and the compare-mode settings,
  which were silently dropped before; a Replace-import restores them.
  API keys are still never included (covered by a test).
- Markdown horizontal rules (`---`, `***`, `___`, also spaced forms)
  now render as a real divider instead of a literal paragraph of
  dashes; covered by tests.
- Markdown tables without outer pipes (`Name | Price` over
  `--- | ---`, a form models often emit) now render as tables too;
  a pipe line followed by a plain `---` divider is still not a table.

## v3.9.3 — 30 December 2026

- Fixed chat cost accounting: the chat bar now prices each reply at
  the model that actually produced it (replies have always recorded
  their model), instead of pricing all history at the chat's current
  model. This matters most in compare mode and after switching models
  mid-chat.
- Test suites: 76 app checks + 31 bridge checks, all passing.

## v3.9.2 — 30 December 2026

- **Reset session** button for subscription (ACP) chats: clears the
  bridge-side agent session for the chat, so the next message starts
  the agent fresh (e.g. after changing the model inside the agent CLI).
- Gemini preset list gains gemini-4-hydrogen (its price row already
  existed).
- Bridge README gains a Troubleshooting section covering the five
  failure modes actually seen: old bridge version, command not on
  PATH, 401 token placement, agent sign-in, stale sessions.

## v3.9.1 — 30 December 2026

- Multi-line blockquotes render as one quote (found while reviewing
  the renderer; previously one box per line).
- The chat bar (title, Find / Copy / Share) is now visible on empty
  chats too — a live smoke test of v3.9 found it missing there while
  the welcome text points at it.
- Live smoke test of v3.9 on the published site passed: settings
  (incl. budget + generation controls), composer, new chat and theme
  switching all verified in a real browser.

## v3.9 — 30 December 2026

- Markdown: strikethrough (~~text~~) and task lists (- [ ] / - [x])
  now render properly, and bare URLs become links (without touching
  URLs inside markdown links or code).
- Bridge: the idle-session sweep adapts to short configured timeouts
  (was fixed at 60 s); LRU eviction and idle expiry are now covered
  by automated tests.
- Test suites: 54 app checks + 30 bridge checks, all passing.

## v3.8 — 30 December 2026

- **Markdown tables** now render as real tables (with inline
  formatting inside cells), and code blocks show their language.
- **Monthly budget** in Settings: the chat bar shows this month's
  spend at 80% of the budget and warns at 100%.
- **Scrolling respects the reader**: streaming no longer pulls you to
  the bottom when you have scrolled up; a ↓ button appears instead.
- Bridge config loading is now covered by tests (override merging,
  config-defined agents).
- Test suites: 50 app checks + 27 bridge checks, all passing.

## v3.7 — 30 December 2026

- **Message queueing**: while a reply streams, Send queues your next
  message and delivers it automatically when the reply (or compare
  pair) finishes. Stop keeps the queue; a failed send re-queues rather
  than dropping your text.
- **Per-chat drafts**: the composer text is saved per chat and
  restored when you switch back; drafts ride along in backups.
- Bridge: `bridge.config.json.example` for custom agents/variants.

## v3.6 — 30 December 2026

- **Backup import is no longer all-or-nothing**: importing offers
  Merge (adds the backup's chats and snippets to yours, settings
  untouched, id collisions regenerated) or Replace, with a clear
  choice dialog.
- **PWA**: "New chat" app shortcut (long-press the installed icon);
  service-worker cache bumped to `anymodel-v4`.
- Bridge (Windows): a `bridge.env` settings file (token, log, port)
  is now read by both `start-bridge.bat` and the hidden autostart
  launcher; see `bridge.env.example`.
- Test suites: 40 app checks + 24 bridge checks, all passing.

## v3.5 — 30 December 2026

- **Copy / Share a whole chat** from the chat bar (Copy puts the
  Markdown on the clipboard; Share uses the system share sheet where
  the browser offers one).
- **Ctrl/⌘ + /** jumps to the message box; Settings now lists all
  keyboard shortcuts.

## v3.4 — 30 December 2026

- **Generation controls**: optional Temperature and Max tokens per
  provider in Settings (blank = provider default; applied to both the
  OpenAI-style and Anthropic request shapes).
- **Find in chat**: chatbar → Find highlights matching messages and
  jumps between them (Enter / Shift+Enter, Esc closes).
- **Fix**: Anthropic chats now receive the global system prompt as
  well as the per-chat one (previously only the per-chat prompt was
  sent to Claude models).
- Bridge: optional `BRIDGE_LOG=<path>` request log — one JSON line per
  request (model, chat, duration, status); message contents are never
  logged.
- Test suites: 36 app checks + 24 bridge checks, all passing.

## v3.3 — 30 December 2026

- **Prompt snippets**: a reusable-prompt library (sidebar → Prompt
  snippets) — insert a saved prompt into any chat; snippets ride along
  in backup exports.
- **Duplicate chat** (⧉ in the sidebar) to branch a conversation.
- **Export all chats (.md)**: every chat in one Markdown file.
- **Voice input** (🎙, where the browser offers speech recognition) and
  **Listen** on replies (reads them aloud; tap again to stop).
- **Timestamps** on messages.
- Bridge: `DELETE /sessions?chat_id=<id>` closes a chat's live session
  on demand (the next message reseeds; nothing is lost).
- Test suites extended: 28 app checks + 21 bridge checks, all passing.

## v3.2 — 30 December 2026

Audit fixes from a full review pass over the app, plus bridge shutdown
polish:

- Regenerating a compare reply now re-asks the same provider/model that
  produced it (assistant messages remember their provider).
- Pressing Stop during the first compare reply no longer starts the
  second one.
- Anthropic histories are role-coalesced before sending, so deleting a
  message can no longer produce two same-role messages in a row (which
  the Anthropic API rejects).
- Mid-stream Anthropic error events are surfaced instead of being
  swallowed as an "empty reply".
- Bridge: SIGINT/SIGTERM now close all sessions and terminate their
  agent processes (no orphaned CLIs). Covered by two new tests —
  suites now stand at 24 app checks and 17 bridge checks, all passing.

## v3.1 — 30 December 2026

- **Compare mode**: a Compare toggle in the top bar adds a second
  provider/model; every message is answered by both, one after the other.
  The second model answers the same history *without* seeing the first
  model's reply, so the comparison stays fair. Both replies count toward
  the chat's token total.
- **Per-chat system prompt**: the chat bar's "System prompt" button
  overrides the global prompt for that chat (the chat bar notes when a
  custom prompt is set).
- App-logic test suite extended (21 checks, incl. the compare history
  rule).

## v3 — 30 December 2026

### App
- **Message actions**: copy, edit-and-resend (for your messages), regenerate
  and retry, and delete, on every message. Code blocks get their own Copy
  button.
- **Chat management**: search chats by title or content, pin chats to the
  top, rename chats (sidebar icons or the chat bar).
- **Images**: attach images (📎 button or paste) to a message; they are
  downscaled on the device and sent to vision-capable models in each
  provider's native format. ACP agents do not receive images.
- **Token and cost tracking**: providers that report usage show real token
  counts per reply and per chat; other API providers get a clearly marked
  (~) estimate. A built-in price table (list prices checked December 2026)
  turns usage into an estimated cost in the chat bar. ACP chats are marked
  "subscription — no per-token cost".
- **Backup**: export all chats and settings to a JSON file (API keys are
  never included) and import it back on any device. Export a single chat
  as Markdown.
- **Appearance**: Auto / Light / Dark theme setting.
- Refreshed built-in model suggestions to the December 2026 line-ups
  (Gemini Helium/Neon/Carbon, GPT-6.3 Astra, GPT-6.2 Sol, Claude Opus /
  Sonnet 5.5, …). "Fetch models" remains the authoritative list.
- Ctrl/Cmd+K starts a new chat. "Delete all chats" added to settings.

### Bridge v3
- **Model variants**: an agent can declare extra model ids that launch it
  with a pinned underlying model. Ships with `gemini-helium` and
  `gemini-neon` (Gemini CLI with `-m …`); configurable in
  `bridge.config.json`.
- **Optional token auth**: set `BRIDGE_TOKEN` and every API call must
  present it as a Bearer key (in the app: the ACP provider's key field).
- **`BRIDGE_HOST`**: bind beyond localhost (e.g. for a Tailscale/VPS
  setup). The bridge prints a loud warning if it is exposed without a
  token.
- **`GET /health`**: status, uptime, live session count.
- **Automated tests**: `tests/` contains a mock ACP agent and a test
  runner (`node tests/run-tests.mjs`) — 15 checks covering seeding,
  incremental prompting, reseeding, the hash fallback, variants, SSE
  streaming, 404s and token auth. All pass. This closes the last
  unverified piece of the v2 design: the in-session incremental step is
  now proven end to end against the mock agent.

## v2 — 29 December 2026 (bridge)

- Bridge: persistent ACP sessions — one agent process and one ACP session
  per chat, only the newest message sent each turn, reseeding on drift,
  30-minute idle expiry, LRU cap, self-healing after agent crashes,
  `GET /sessions` debug view, Windows autostart kit.
- App packaged as an installable PWA (manifest, icons, service worker)
  and published via GitHub Pages.

## v1 — 29 December 2026

- Chat core: 9 provider presets (OpenRouter, Google Gemini, Mistral,
  OpenAI, Anthropic, DeepSeek, Ollama, Custom, Subscriptions via ACP
  bridge), streaming replies with markdown rendering, per-chat
  provider/model memory, system prompt, keys and chats in device-local
  storage only.
- Bridge v1: stateless ACP translation (one agent process per message).
