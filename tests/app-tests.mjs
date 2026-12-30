#!/usr/bin/env node
// Logic tests for the AnyModel Chat app (index.html).
//
// The app's inline script is loaded into a vm with a minimal DOM stub —
// just enough for its top-level wiring to run — and then the pure logic
// is exercised directly: the markdown renderer, the price table and cost
// math, the per-provider message builder (incl. image parts), and the
// Markdown exporter. UI behaviour is covered by manual/browser checks;
// this suite guards the parts that must never silently break.
//
// Run:  node tests/app-tests.mjs        (exit code 0 = all passed)

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(HERE, '..', 'index.html'), 'utf8');
const m = html.match(/<script>([\s\S]*?)<\/script>/);
if (!m) { console.error('could not find the inline <script> in index.html'); process.exit(1); }

/* --- Minimal DOM stub: every element is a permissive dummy. --- */
function makeEl() {
  return {
    children: [], style: {}, dataset: {}, value: '', textContent: '', innerHTML: '', className: '',
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    appendChild(c) { this.children.push(c); return c; },
    addEventListener() {}, removeEventListener() {},
    setAttribute() {}, getAttribute() { return null; }, removeAttribute() {},
    insertBefore(c) { return c; }, replaceChildren() {},
    querySelector() { return makeEl(); }, querySelectorAll() { return []; },
    focus() {}, click() {}, select() {}, remove() {},
  };
}
const store = new Map();
const sandbox = {
  console,
  localStorage: {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
  },
  document: {
    getElementById: () => makeEl(),
    createElement: () => makeEl(),
    createTextNode: t => ({ textContent: t }),
    addEventListener() {},
    documentElement: makeEl(),
    body: makeEl(),
    querySelectorAll: () => [],
  },
  navigator: {},
  location: { origin: 'https://example.test' },
  prompt: () => null, confirm: () => true, alert: () => {},
  setTimeout, clearTimeout,
  URL,
  Blob: class {},
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(m[1], sandbox, { filename: 'index.html<script>' });

let passed = 0, failed = 0;
function check(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}${extra ? ' — ' + extra : ''}`); }
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

console.log('— markdown renderer —');
{
  const md = sandbox.renderMarkdown;
  check('bold renders', md('a **bold** b').includes('<strong>bold</strong>'), md('a **bold** b'));
  check('heading renders', md('# Title').includes('<h1>Title</h1>'), md('# Title'));
  check('list items group into one <ul>',
    (md('- one\n- two').match(/<ul>/g) || []).length === 1 && md('- one\n- two').includes('<li>one</li>'));
  check('ordered list starting at 1 has no start attribute',
    md('1. one\n2. two') === '<ol><li>one</li><li>two</li></ol>', md('1. one\n2. two'));
  check('ordered list starting at 3 keeps its numbering',
    md('3. three\n4. four') === "<ol start='3'><li>three</li><li>four</li></ol>", md('3. three\n4. four'));
  check('ordered list with ) delimiter keeps its start too',
    md('5) five\n6) six') === "<ol start='5'><li>five</li><li>six</li></ol>", md('5) five\n6) six'));
  check('a second ordered list gets its own start, not the first one\u2019s',
    md('7. a\n\ntext\n\n2. b') === "<ol start='7'><li>a</li></ol><p>text</p><ol start='2'><li>b</li></ol>", md('7. a\n\ntext\n\n2. b'));
  check('link renders', md('[x](https://a.b/c)').includes('<a href="https://a.b/c"'), md('[x](https://a.b/c)'));
  check('raw HTML is escaped', !md('hi <script>alert(1)</script>').includes('<script>'), md('hi <script>alert(1)</script>'));
  const fenced = md('```js\nvar x = "<tag>";\n```');
  check('code fence is escaped and has a Copy button',
    fenced.includes('<pre>') && fenced.includes('code-copy') && fenced.includes('&lt;tag&gt;') && !fenced.includes('"<tag>"'),
    fenced);
  check('inline code renders', md('use `npm test` now').includes('<code>npm test</code>'));
}

console.log('— prices and cost math —');
{
  check('priceFor finds Helium', eq(sandbox.priceFor('gemini-helium'), { pin: 1.5, pout: 7.5 }));
  check('priceFor matches inside an OpenRouter id', eq(sandbox.priceFor('openai/gpt-6.3-astra'), { pin: 8, pout: 40 }));
  check('priceFor returns null for unknown models', sandbox.priceFor('some-local-model') === null);
  check('msgCost: 1M in + 1M out on Helium = $9', sandbox.msgCost('gemini-helium', { in: 1_000_000, out: 1_000_000 }) === 9);
  check('msgCost is null without a known price', sandbox.msgCost('some-local-model', { in: 5, out: 5 }) === null);
  check('fmtTokens compacts', sandbox.fmtTokens(1500) === '1.5k' && sandbox.fmtTokens(2_500_000) === '2.50M' && sandbox.fmtTokens(42) === '42');
  check('fmtCost precision', sandbox.fmtCost(0.0042) === '$0.0042' && sandbox.fmtCost(0.5) === '$0.500' && sandbox.fmtCost(12) === '$12.00');
  check('estimateTokens is ~4 chars/token', sandbox.estimateTokens('abcd') === 1 && sandbox.estimateTokens('abcde') === 2);
}

console.log('— message building (incl. images) —');
{
  const img = 'data:image/jpeg;base64,QUJD';
  const chat = {
    provider: 'gemini', model: 'gemini-helium',
    messages: [
      { role: 'user', content: 'look', images: [img] },
      { role: 'assistant', content: 'I see it' },
      { role: 'error', content: 'boom' },
      { role: 'user', content: 'thanks' },
    ],
  };
  const oa = sandbox.buildApiMessages(chat, 'openai');
  check('error messages are excluded', oa.length === 3, JSON.stringify(oa.map(x => x.role)));
  check('OpenAI style: image becomes an image_url part',
    Array.isArray(oa[0].content) && oa[0].content[1].type === 'image_url' && oa[0].content[1].image_url.url === img,
    JSON.stringify(oa[0]));
  check('OpenAI style: text-only messages stay plain strings', oa[2].content === 'thanks');
  const an = sandbox.buildApiMessages(chat, 'anthropic');
  check('Anthropic style: image becomes a base64 image block',
    Array.isArray(an[0].content) && an[0].content[1].type === 'image' &&
    an[0].content[1].source.media_type === 'image/jpeg' && an[0].content[1].source.data === 'QUJD',
    JSON.stringify(an[0]));
  const skipped = sandbox.buildApiMessages(chat, 'openai', chat.messages[1]);
  check('compare mode: the skipped reply is left out of the history',
    skipped.length === 2 && skipped.every(x => x.content !== 'I see it'),
    JSON.stringify(skipped.map(x => x.role)));
}

console.log('— role coalescing (Anthropic alternation) —');
{
  const c = sandbox.coalesceRoles;
  const merged = c([
    { role: 'user', content: 'one' },
    { role: 'user', content: 'two' },
    { role: 'assistant', content: 'reply' },
    { role: 'user', content: 'three' },
  ]);
  check('consecutive user messages merge', merged.length === 3 && merged[0].content === 'one\n\ntwo', JSON.stringify(merged));
  const blocks = c([
    { role: 'user', content: [{ type: 'text', text: 'look' }] },
    { role: 'user', content: 'and this' },
  ]);
  check('block and string neighbours merge into blocks',
    blocks.length === 1 && Array.isArray(blocks[0].content) && blocks[0].content.length === 2,
    JSON.stringify(blocks));
  const untouched = c([{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }]);
  check('alternating history is left alone', untouched.length === 2 && untouched[0].content === 'a');
}

console.log('— markdown export —');
{
  const chat = {
    title: 'Test chat', provider: 'gemini', model: 'gemini-helium',
    messages: [
      { role: 'user', content: 'Hello', images: ['data:image/jpeg;base64,QUJD'] },
      { role: 'assistant', content: 'Hi there', providerName: 'Google Gemini', model: 'gemini-helium' },
    ],
  };
  const out = sandbox.chatToMarkdown(chat);
  check('export has title, sections and image note',
    out.includes('# Test chat') && out.includes('## You') && out.includes('Hello') &&
    out.includes('1 image(s) attached') && out.includes('Hi there'),
    out);
}

console.log('— duplicate chat + combined export —');
{
  const orig = {
    id: 'c1', title: 'Deep talk', provider: 'gemini', model: 'gemini-helium', pinned: true,
    messages: [{ role: 'user', content: 'q' }, { role: 'assistant', content: 'a' }],
    totals: { tin: 5, tout: 7, est: false },
  };
  const copy = sandbox.cloneChatData(orig);
  check('clone gets a new id and a (copy) title', copy.id !== 'c1' && copy.title === 'Deep talk (copy)');
  check('clone is unpinned and deeply independent', copy.pinned === false && copy.messages !== orig.messages && copy.totals !== orig.totals);
  copy.messages.push({ role: 'user', content: 'extra' });
  check('mutating the clone leaves the original alone', orig.messages.length === 2);
  const all = sandbox.allChatsMarkdown([orig, copy]);
  check('combined export contains both chats with a separator',
    all.includes('# Deep talk') && all.includes('# Deep talk (copy)') && all.includes('\n\n---\n\n'), all.slice(0, 120));
}

console.log('— generation params —');
{
  sandbox.state.gen = {
    openrouter: { temp: '0.7', max: '2000' },
    gemini: { temp: 'abc', max: '-5' },
    mistral: { temp: '', max: '' },
    openai: { temp: '3', max: '100.9' },
  };
  check('valid temp and max pass through as numbers',
    JSON.stringify(sandbox.genParams('openrouter')) === JSON.stringify({ temperature: 0.7, max_tokens: 2000 }),
    JSON.stringify(sandbox.genParams('openrouter')));
  check('garbage values are dropped', Object.keys(sandbox.genParams('gemini')).length === 0, JSON.stringify(sandbox.genParams('gemini')));
  check('blanks mean provider default', Object.keys(sandbox.genParams('mistral')).length === 0);
  check('out-of-range temp dropped, fractional max floored',
    JSON.stringify(sandbox.genParams('openai')) === JSON.stringify({ max_tokens: 100 }), JSON.stringify(sandbox.genParams('openai')));
  check('unknown provider is safe', Object.keys(sandbox.genParams('nope')).length === 0);
}

console.log('— find in chat —');
{
  const msgs = [
    { role: 'user', content: 'Tell me about CATS' },
    { role: 'assistant', content: 'Cats are great. Dogs too.' },
    { role: 'user', content: 'and birds?' },
    { role: 'assistant', content: 'A catbird is a bird.' },
  ];
  check('find is case-insensitive and returns all matching indexes',
    JSON.stringify(sandbox.findMatches(msgs, 'cat')) === JSON.stringify([0, 1, 3]),
    JSON.stringify(sandbox.findMatches(msgs, 'cat')));
  check('blank query matches nothing', sandbox.findMatches(msgs, '  ').length === 0);
  check('no match returns empty', sandbox.findMatches(msgs, 'zebra').length === 0);
}

console.log('— backup import merge —');
{
  const existing = [{ id: 'a', title: 'Keep me' }, { id: 'b', title: 'And me' }];
  const imported = [{ id: 'b', title: 'Collision' }, { id: 'c', title: 'New one' }, { title: 'No id' }];
  const r = sandbox.mergeById(existing, imported);
  check('merge keeps existing first and appends all imported', r.items.length === 5 && r.added === 3 && r.items[0].title === 'Keep me');
  const ids = r.items.map(x => x.id);
  check('all ids unique after merge', new Set(ids).size === 5, ids.join(','));
  check('colliding and missing ids were regenerated', r.items[2].id !== 'b' && typeof r.items[4].id === 'string' && r.items[4].id.length > 0);
  check('inputs are not mutated', existing.length === 2 && imported[0].id === 'b' && r.items[2] !== imported[0]);
}

console.log('— monthly budget cost —');
{
  const now = new Date(2026, 11, 30, 12, 0, 0).getTime(); // 30 Dec 2026
  const dec = new Date(2026, 11, 15, 12, 0, 0).getTime();
  const nov = new Date(2026, 10, 20, 12, 0, 0).getTime();
  const chats = [{
    messages: [
      { role: 'assistant', model: 'gemini-helium', ts: dec, usage: { in: 1_000_000, out: 1_000_000 } }, // $1.50 + $7.50 = $9
      { role: 'assistant', model: 'gemini-helium', ts: nov, usage: { in: 1_000_000, out: 1_000_000 } }, // last month: excluded
      { role: 'assistant', model: 'gemini-helium', usage: { in: 1_000_000, out: 1_000_000 } },           // no timestamp: excluded
      { role: 'user', content: 'hi', ts: dec },
      { role: 'assistant', model: 'no-such-model', ts: dec, usage: { in: 5, out: 5 } },                  // unpriced: excluded
    ],
  }];
  const total = sandbox.monthlyCost(chats, now);
  check('monthly cost counts only this month\'s priced, timestamped replies', Math.abs(total - 9) < 1e-9, String(total));
  check('monthly cost of nothing is zero', sandbox.monthlyCost([], now) === 0);
}

console.log('— code block language label —');
{
  const withLang = sandbox.renderMarkdown('```js\nvar a = 1;\n```');
  check('fence language becomes a label', withLang.includes("class='code-lang'>js</span>"), withLang);
  check('code content is still escaped inside the block', withLang.includes('<code>var a = 1;</code>'), withLang);
  const noLang = sandbox.renderMarkdown('```\nplain\n```');
  check('no label without a language', !noLang.includes('code-lang'), noLang);
  const evil = sandbox.renderMarkdown('```<script>\nx\n```');
  check('a non-word fence info string is dropped, not injected', !evil.includes('<script>') && !evil.includes('code-lang'), evil);
  const tilde = sandbox.renderMarkdown('~~~js\nvar b = "<x>";\n~~~');
  check('tilde fence renders as a code block with its language label',
    tilde.includes('<pre>') && tilde.includes("class='code-lang'>js</span>") && tilde.includes('&lt;x&gt;'), tilde);
  check('tilde fence content is not rendered as markdown',
    !tilde.includes('<p>') && !tilde.includes('~~~'), tilde);
  const tildePlain = sandbox.renderMarkdown('~~~\nplain\n~~~');
  check('tilde fence without a language has no label', tildePlain.includes('<pre>') && !tildePlain.includes('code-lang'), tildePlain);
  const mismatched = sandbox.renderMarkdown('~~~\ncode\n```');
  check('a tilde fence is not closed by backticks', !mismatched.includes('<pre>'), mismatched);
  const mixed = sandbox.renderMarkdown('```\n~~~\n```');
  check('tildes inside a backtick fence stay literal code', mixed.includes('<code>~~~</code>'), mixed);
}

console.log('— markdown tables —');
{
  const md = '| Name | Price |\n|---|---|\n| Helium | $1.50 |\n| **Neon** | $3.00 |';
  const html = sandbox.renderMarkdown(md);
  check('table renders head and body cells',
    html.includes('<table>') && html.includes('<th>Name</th>') && html.includes('<td>Helium</td>') && html.includes('<td>$1.50</td>'), html);
  check('inline formatting works inside cells', html.includes('<td><strong>Neon</strong></td>'), html);
  const notTable = sandbox.renderMarkdown('| just a pipe line |');
  check('a lone pipe line stays a paragraph', !notTable.includes('<table>') && notTable.includes('<p>'), notTable);
  const noSep = sandbox.renderMarkdown('| a | b |\n| c | d |');
  check('rows without a separator row are not a table', !noSep.includes('<table>'), noSep);
  const bare = sandbox.renderMarkdown('Name | Price\n--- | ---\nHelium | $1.50\nNeon | $3.00');
  check('table without outer pipes renders',
    bare.includes('<table>') && bare.includes('<th>Name</th>') && bare.includes('<td>Helium</td>') && bare.includes('<td>$3.00</td>'), bare);
  const bareThenText = sandbox.renderMarkdown('A | B\n--- | ---\n1 | 2\n\nplain after');
  check('bare table stops at a blank line and following text renders',
    bareThenText.includes('<td>1</td>') && bareThenText.includes('<p>plain after</p>'), bareThenText);
  const notBare = sandbox.renderMarkdown('a | b\n---');
  check('a pipe line followed by a plain --- rule is not a table', !notBare.includes('<table>'), notBare);
  check('that pipe line + --- is a setext h2 instead (CommonMark)', notBare === '<h2>a | b</h2>', notBare);
  const aligned = sandbox.renderMarkdown('| Name | Price | Note |\n|:---|---:|:---:|\n| Helium | $1.50 | mid |');
  check('separator colons set column alignment on head and body cells',
    aligned.includes("<th style='text-align:left'>Name</th>") && aligned.includes("<th style='text-align:right'>Price</th>") &&
    aligned.includes("<th style='text-align:center'>Note</th>") && aligned.includes("<td style='text-align:right'>$1.50</td>") &&
    aligned.includes("<td style='text-align:center'>mid</td>"), aligned);
  check('a plain separator leaves cells without alignment (unchanged output)',
    html.includes('<th>Name</th>') && html.includes('<td>Helium</td>'), html);
  const mixedAlign = sandbox.renderMarkdown('A | B\n--- | ---:\n1 | 2');
  check('columns without colons stay unaligned next to aligned ones',
    mixedAlign.includes('<th>A</th>') && mixedAlign.includes("<th style='text-align:right'>B</th>") && mixedAlign.includes("<td style='text-align:right'>2</td>"), mixedAlign);
}

console.log('— markdown extras: strikethrough + task lists —');
{
  check('strikethrough renders as <del>', sandbox.renderMarkdown('this is ~~gone~~ now').includes('<del>gone</del>'));
  const tasks = sandbox.renderMarkdown('- [ ] buy milk\n- [x] call mum\n- plain item');
  check('open task renders an unchecked box', tasks.includes("<li class='task'><input type='checkbox' disabled> buy milk</li>"), tasks);
  check('done task renders a checked box', tasks.includes("<li class='task'><input type='checkbox' disabled checked> call mum</li>"), tasks);
  check('plain list items are untouched', tasks.includes('<li>plain item</li>'), tasks);
}

console.log('— plus-bulleted lists —');
{
  const plus = sandbox.renderMarkdown('+ one\n+ two');
  check('plus items group into one <ul>', (plus.match(/<ul>/g) || []).length === 1 && plus.includes('<li>one</li>') && plus.includes('<li>two</li>'), plus);
  check('plus items are not literal paragraphs', !plus.includes('<p>'), plus);
  const plusTask = sandbox.renderMarkdown('+ [x] done thing');
  check('task syntax works in a plus list', plusTask.includes("<li class='task'><input type='checkbox' disabled checked> done thing</li>"), plusTask);
  check('a plus sign mid-sentence stays a paragraph', sandbox.renderMarkdown('a + b') === '<p>a + b</p>', sandbox.renderMarkdown('a + b'));
  check('a plus line without a following space stays a paragraph', sandbox.renderMarkdown('+5 degrees') === '<p>+5 degrees</p>', sandbox.renderMarkdown('+5 degrees'));
}

console.log('— bare URL linkification —');
{
  const bare = sandbox.renderMarkdown('more at https://example.com/page?a=1.');
  check('bare URL becomes a link, trailing period excluded',
    bare.includes('<a href="https://example.com/page?a=1"') && bare.includes('>https://example.com/page?a=1</a>.'), bare);
  const mdLink = sandbox.renderMarkdown('[docs](https://example.com/docs)');
  check('markdown link is not double-wrapped', (mdLink.match(/<a /g) || []).length === 1, mdLink);
  const inCode = sandbox.renderMarkdown('run `curl https://example.com` now');
  check('URL inside inline code stays plain', !inCode.includes('<a '), inCode);
  const paren = sandbox.renderMarkdown('(see https://example.com/x)');
  check('closing paren is not swallowed into the URL', paren.includes('>https://example.com/x</a>)'), paren);
}

console.log('— markdown images —');
{
  const img = sandbox.renderMarkdown('look: ![a cat](https://example.com/cat.png) nice');
  check('image syntax renders an <img>, not a "!" + link',
    img.includes('<img class="md-img" src="https://example.com/cat.png" alt="a cat" loading="lazy">') && !img.includes('<a '), img);
  const noAlt = sandbox.renderMarkdown('![](https://example.com/x.png)');
  check('image with empty alt still renders', noAlt.includes('<img class="md-img" src="https://example.com/x.png" alt=""'), noAlt);
  const js = sandbox.renderMarkdown('![x](javascript:alert(1))');
  check('non-http(s) image source stays literal (no <img>)', !js.includes('<img'), js);
  const evilAlt = sandbox.renderMarkdown('![" onerror="alert(1)](https://example.com/x.png)');
  check('quotes in alt text cannot break out of the attribute', !evilAlt.includes('onerror="alert'), evilAlt);
  const linked = sandbox.renderMarkdown('[docs](https://example.com/docs) and ![pic](https://example.com/p.png)');
  check('a link and an image on one line both render',
    linked.includes('<a href="https://example.com/docs"') && linked.includes('<img class="md-img" src="https://example.com/p.png"'), linked);
}

console.log('— role coalescing with mixed content —');
{
  const mixed = sandbox.coalesceRoles([
    { role: 'user', content: 'look' },
    { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'AA' } }] },
    { role: 'assistant', content: 'ok' },
    { role: 'assistant', content: 'more' },
  ]);
  check('mixed string+blocks merge into one user message', mixed.length === 2 && Array.isArray(mixed[0].content) && mixed[0].content.length === 2, JSON.stringify(mixed).slice(0, 160));
  check('assistant strings concatenate', mixed[1].content === 'ok\n\nmore', JSON.stringify(mixed[1]));
}

console.log('— grouped blockquotes —');
{
  const q = sandbox.renderMarkdown('> first line\n> second line\n\nplain after');
  check('consecutive quote lines form ONE blockquote', (q.match(/<blockquote>/g) || []).length === 1, q);
  check('quote lines are joined inside it', q.includes('<blockquote>first line<br>second line</blockquote>'), q);
  check('content after the quote is outside it', q.includes('</blockquote><p>plain after</p>'), q);
  const two = sandbox.renderMarkdown('> one\n\n> two');
  check('a blank line separates two quotes', (two.match(/<blockquote>/g) || []).length === 2, two);
}

console.log('— horizontal rules —');
{
  check('--- renders as <hr> between paragraphs', sandbox.renderMarkdown('above\n\n---\n\nbelow') === '<p>above</p><hr><p>below</p>', sandbox.renderMarkdown('above\n\n---\n\nbelow'));
  check('*** and ___ also render as <hr>', sandbox.renderMarkdown('***') === '<hr>' && sandbox.renderMarkdown('___') === '<hr>');
  check('spaced rule (- - -) renders as <hr>', sandbox.renderMarkdown('- - -') === '<hr>', sandbox.renderMarkdown('- - -'));
  check('a longer rule renders as <hr>', sandbox.renderMarkdown('----------') === '<hr>');
  check('two dashes stay a paragraph (not a rule)', sandbox.renderMarkdown('--') === '<p>--</p>', sandbox.renderMarkdown('--'));
  check('a rule closes an open list first', sandbox.renderMarkdown('- item\n\n---') === '<ul><li>item</li></ul><hr>', sandbox.renderMarkdown('- item\n\n---'));
  check('a list item is not mistaken for a rule', sandbox.renderMarkdown('- buy milk').includes('<li>buy milk</li>'), sandbox.renderMarkdown('- buy milk'));
}

console.log('— heading levels —');
{
  check('h5 renders as a heading', sandbox.renderMarkdown('##### Deep section') === '<h5>Deep section</h5>', sandbox.renderMarkdown('##### Deep section'));
  check('h6 renders as a heading', sandbox.renderMarkdown('###### Deepest') === '<h6>Deepest</h6>', sandbox.renderMarkdown('###### Deepest'));
  check('h1–h4 still render as before',
    sandbox.renderMarkdown('# A') === '<h1>A</h1>' && sandbox.renderMarkdown('#### D') === '<h4>D</h4>');
  check('seven hashes stay a paragraph (not a heading)', sandbox.renderMarkdown('####### too deep') === '<p>####### too deep</p>', sandbox.renderMarkdown('####### too deep'));
  check('inline formatting works in an h5', sandbox.renderMarkdown('##### a **bold** bit') === '<h5>a <strong>bold</strong> bit</h5>', sandbox.renderMarkdown('##### a **bold** bit'));
}

console.log('— heading closing hashes —');
{
  check('closing hashes are stripped (## Title ##)', sandbox.renderMarkdown('## Title ##') === '<h2>Title</h2>', sandbox.renderMarkdown('## Title ##'));
  check('a single closing hash is stripped (# Title #)', sandbox.renderMarkdown('# Title #') === '<h1>Title</h1>', sandbox.renderMarkdown('# Title #'));
  check('closing hashes are stripped at h6 too', sandbox.renderMarkdown('###### Deep ######') === '<h6>Deep</h6>', sandbox.renderMarkdown('###### Deep ######'));
  check('a trailing hash glued to text stays (C#)', sandbox.renderMarkdown('# C#') === '<h1>C#</h1>', sandbox.renderMarkdown('# C#'));
  check('a hash-number ending stays (Issue #5)', sandbox.renderMarkdown('## Issue #5') === '<h2>Issue #5</h2>', sandbox.renderMarkdown('## Issue #5'));
  check('inline formatting still works with closing hashes', sandbox.renderMarkdown('## a **bold** bit ##') === '<h2>a <strong>bold</strong> bit</h2>', sandbox.renderMarkdown('## a **bold** bit ##'));
}

console.log('— setext headings —');
{
  check('=== underline makes an h1', sandbox.renderMarkdown('Big title\n===') === '<h1>Big title</h1>', sandbox.renderMarkdown('Big title\n==='));
  check('--- underline makes an h2, not a paragraph + <hr>', sandbox.renderMarkdown('Section\n---') === '<h2>Section</h2>', sandbox.renderMarkdown('Section\n---'));
  check('a single = or - underline still counts', sandbox.renderMarkdown('One\n=') === '<h1>One</h1>' && sandbox.renderMarkdown('Two\n-') === '<h2>Two</h2>');
  check('inline formatting works in a setext heading', sandbox.renderMarkdown('A **bold** title\n===') === '<h1>A <strong>bold</strong> title</h1>', sandbox.renderMarkdown('A **bold** title\n==='));
  check('a --- after a blank line stays an <hr>', sandbox.renderMarkdown('above\n\n---\n\nbelow') === '<p>above</p><hr><p>below</p>', sandbox.renderMarkdown('above\n\n---\n\nbelow'));
  check('a list item followed by --- is not a heading', sandbox.renderMarkdown('- item\n---') === '<ul><li>item</li></ul><hr>', sandbox.renderMarkdown('- item\n---'));
}

console.log('— number formatting —');
{
  check('fmtTokens small', sandbox.fmtTokens(999) === '999');
  check('fmtTokens thousands', sandbox.fmtTokens(1000) === '1.0k' && sandbox.fmtTokens(42500) === '42.5k');
  check('fmtTokens millions', sandbox.fmtTokens(1500000) === '1.50M');
  check('fmtTokens null is 0', sandbox.fmtTokens(null) === '0');
  check('fmtCost zero', sandbox.fmtCost(0) === '$0');
  check('fmtCost sub-cent keeps 4 decimals', sandbox.fmtCost(0.0042) === '$0.0042');
  check('fmtCost cents keep 3 decimals', sandbox.fmtCost(0.5) === '$0.500');
  check('fmtCost dollars keep 2 decimals', sandbox.fmtCost(12.345) === '$12.35');
  check('fmtCost of nothing is empty', sandbox.fmtCost(null) === '' && sandbox.fmtCost(undefined) === '');
}

console.log('— per-message chat cost (chatCost) —');
{
  const chat = { model: 'gemini-4-neon', messages: [
    { role: 'user', content: 'hi' },
    { role: 'assistant', model: 'gemini-helium', usage: { in: 1_000_000, out: 1_000_000 } },
    { role: 'assistant', model: 'gemini-4-neon', usage: { in: 1_000_000, out: 0 } },
    { role: 'assistant', content: 'no usage recorded' },
  ]};
  const c = sandbox.chatCost(chat);
  check('each reply is priced at its own model', Math.abs(c - (1.50 + 7.50 + 3.00)) < 1e-9, String(c));
  check('chat with no priced usage costs null', sandbox.chatCost({ model: 'x', messages: [] }) === null);
  const legacy = { model: 'gemini-helium', messages: [{ role: 'assistant', usage: { in: 1_000_000, out: 0 } }] };
  check('messages without a model fall back to the chat model', Math.abs(sandbox.chatCost(legacy) - 1.50) < 1e-9);
}

console.log('— backup completeness —');
{
  const st = { systemPrompt: 'sp', theme: 'dark', models: {}, bases: {}, lastProvider: 'openrouter',
    fetchedModels: {}, snippets: [{ id: 's1' }], drafts: { c1: 'half-typed' }, budgetUsd: '25',
    gen: { openrouter: { temperature: 0.3, maxTokens: 2048 } },
    compare: { enabled: true, provider: 'gemini', model: 'gemini-helium' },
    keys: { openrouter: 'SECRET-KEY' }, chats: [{ id: 'c1', messages: [] }] };
  const b = sandbox.buildBackup(st);
  check('backup carries generation settings', b.gen && b.gen.openrouter.temperature === 0.3);
  check('backup carries compare settings', b.compare && b.compare.provider === 'gemini');
  check('backup carries budget, drafts and snippets', b.budgetUsd === '25' && b.drafts.c1 === 'half-typed' && b.snippets.length === 1);
  check('backup never contains API keys', !JSON.stringify(b).includes('SECRET-KEY') && !('keys' in b));
}

console.log('— chat list ordering —');
{
  const old = { id: 'old', messages: [{ role: 'user', content: 'x', ts: 100 }] };
  const fresh = { id: 'new', messages: [{ role: 'user', content: 'x', ts: 900 }] };
  const pinnedOld = { id: 'pin', pinned: true, messages: [{ role: 'user', content: 'x', ts: 50 }] };
  const noTs = { id: 'nots', messages: [{ role: 'user', content: 'x' }] };
  const sorted = [old, fresh, pinnedOld, noTs].sort(sandbox.compareChats).map(c => c.id);
  check('pinned first, then most recent activity, ts-less last',
    JSON.stringify(sorted) === JSON.stringify(['pin', 'new', 'old', 'nots']), sorted.join(','));
  check('chatLastTs reads the last timestamped message', sandbox.chatLastTs(fresh) === 900);
  check('chatLastTs of an empty chat is 0', sandbox.chatLastTs({ messages: [] }) === 0);
}

console.log('— relative time —');
{
  const now = 1_700_000_000_000;
  check('under a minute is "just now"', sandbox.relTime(now - 30_000, now) === 'just now');
  check('minutes', sandbox.relTime(now - 5 * 60_000, now) === '5m ago');
  check('hours', sandbox.relTime(now - 3 * 3_600_000, now) === '3h ago');
  check('days', sandbox.relTime(now - 2 * 86_400_000, now) === '2d ago');
  check('a future timestamp clamps to "just now"', sandbox.relTime(now + 60_000, now) === 'just now');
  check('a week or more falls back to a date', /\d/.test(sandbox.relTime(now - 10 * 86_400_000, now)) && !sandbox.relTime(now - 10 * 86_400_000, now).includes('ago'));
}

console.log('— fetched model list normalization —');
{
  const ids = sandbox.normalizeModelIds([
    { id: 'gpt-b' }, 'gpt-a', { id: 'gpt-b' }, { name: 'gpt-c' }, '', { id: '  ' }, null, { id: 'gpt-a' },
  ]);
  check('ids are extracted, deduped and sorted', JSON.stringify(ids) === JSON.stringify(['gpt-a', 'gpt-b', 'gpt-c']), ids.join(','));
  check('empty input gives an empty list', sandbox.normalizeModelIds([]).length === 0 && sandbox.normalizeModelIds(undefined).length === 0);
}

console.log('— token estimation —');
{
  check('ASCII text estimates at ~4 chars per token', sandbox.estimateTokens('a'.repeat(400)) === 100);
  check('non-ASCII text counts far more than chars/4', sandbox.estimateTokens('õ'.repeat(100)) === 100);
  check('mixed text lands between the two rates', sandbox.estimateTokens('a'.repeat(200) + 'õ'.repeat(50)) === 100);
  check('empty text estimates to zero', sandbox.estimateTokens('') === 0);
}

console.log('— links whose URLs contain parentheses —');
{
  const wiki = sandbox.renderMarkdown('[Eesti](https://et.wikipedia.org/wiki/Eesti_(maakond))');
  check('a Wikipedia-style URL keeps its parenthesised part', wiki.includes('href="https://et.wikipedia.org/wiki/Eesti_(maakond)"'), wiki);
  const plain = sandbox.renderMarkdown('[site](https://example.com/page)');
  check('a plain link still renders as before', plain.includes('href="https://example.com/page"'), plain);
  const img = sandbox.renderMarkdown('![diagram](https://example.com/a_(1).png)');
  check('image URLs with parentheses work too', img.includes('src="https://example.com/a_(1).png"'), img);
}

console.log('— last user message recall —');
{
  const chat = { messages: [
    { role: 'user', content: 'first question' },
    { role: 'assistant', content: 'an answer' },
    { role: 'user', content: [{ type: 'text', text: 'with image' }] },
    { role: 'user', content: 'second question' },
    { role: 'assistant', content: 'another answer' },
  ]};
  check('returns the newest string user message', sandbox.lastUserText(chat) === 'second question');
  check('skips non-string (image) user messages', sandbox.lastUserText({ messages: chat.messages.slice(0, 3) }) === 'first question');
  check('no user message gives an empty string', sandbox.lastUserText({ messages: [] }) === '' && sandbox.lastUserText(null) === '');
}

console.log('— chat search —');
{
  const chat = { title: 'Köök', provider: 'gemini', model: 'gemini-4-helium', messages: [
    { role: 'user', content: 'tere' },
    { role: 'assistant', content: 'vastus', model: 'gemini-4-helium' },
  ]};
  check('matches the title', sandbox.chatMatchesSearch(chat, 'köök') === true);
  check('matches message text', sandbox.chatMatchesSearch(chat, 'vastus') === true);
  check('matches the provider name', sandbox.chatMatchesSearch(chat, 'google') === true);
  check('matches the model name', sandbox.chatMatchesSearch(chat, 'helium') === true);
  check('no match returns false', sandbox.chatMatchesSearch(chat, 'xyz') === false);
  const imgChat = { title: 'Pilt', provider: 'openai', model: 'gpt-4o', messages: [
    { role: 'user', content: [{ type: 'text', text: 'mis pildil on' }, { type: 'image_url', image_url: { url: 'data:...' } }] },
  ]};
  let threw = false, found = null;
  try { found = sandbox.chatMatchesSearch(imgChat, 'pildil'); } catch (e) { threw = true; }
  check('an image message does not crash search (array content)', !threw && found === true);
  check('a non-matching search over an image chat returns false', sandbox.chatMatchesSearch(imgChat, 'puudub') === false);
}

console.log('— inline code spans stay literal —');
{
  const inCode = sandbox.renderMarkdown('run `a **b** c` now');
  check('bold markers inside a code span stay literal', inCode === '<p>run <code>a **b** c</code> now</p>', inCode);
  const codeDel = sandbox.renderMarkdown('run `a ~~b~~ c` now');
  check('strikethrough inside a code span stays literal', codeDel.includes('<code>a ~~b~~ c</code>') && !codeDel.includes('<del>'), codeDel);
  const codeLink = sandbox.renderMarkdown('run `[x](https://example.com)` now');
  check('a markdown link inside a code span stays literal', codeLink.includes('<code>[x](https://example.com)</code>') && !codeLink.includes('<a '), codeLink);
  const mixed = sandbox.renderMarkdown('**bold** and `**not bold**` and *italic*');
  check('formatting outside the code span still works on the same line', mixed.includes('<strong>bold</strong>') && mixed.includes('<code>**not bold**</code>') && mixed.includes('<em>italic</em>'), mixed);
  const two = sandbox.renderMarkdown('`one` then `two **x**`');
  check('multiple code spans in one line each restore their own content', two.includes('<code>one</code>') && two.includes('<code>two **x**</code>'), two);
}

console.log('— dated export filenames —');
{
  const t = new Date(2026, 11, 30, 9, 5).getTime();
  check('backup name carries the date', sandbox.exportName('anymodel-backup', 'json', t) === 'anymodel-backup-2026-12-30.json', sandbox.exportName('anymodel-backup', 'json', t));
  check('single-digit month and day are zero-padded', sandbox.exportName('anymodel-chats', 'md', new Date(2027, 0, 3).getTime()) === 'anymodel-chats-2027-01-03.md');
}

console.log('— angle-bracket autolinks —');
{
  const url = sandbox.renderMarkdown('see <https://example.com/page> now');
  check('a <url> autolink becomes a link', url.includes('<a href="https://example.com/page"') && url.includes('>https://example.com/page</a>'), url);
  check('no literal angle brackets remain', !url.includes('&lt;https'), url);
  const mail = sandbox.renderMarkdown('write to <tere@example.ee> please');
  check('an <email> autolink becomes a mailto link', mail.includes('<a href="mailto:tere@example.ee">tere@example.ee</a>'), mail);
  const notLink = sandbox.renderMarkdown('a < b and c > d');
  check('plain < > comparisons stay literal text', !notLink.includes('<a '), notLink);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
