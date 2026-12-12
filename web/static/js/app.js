/*
 * Rule-based question-and-answer chatbot for the group's home advisor.
 *
 * Each turn, the assistant asks one question and offers ready-made answers. The customer can click
 * an answer, type their own number, or click "Doesn't matter" to skip. The page only collects the
 * requirements and sends them to web/server.py — all searching and ranking of homes is done by
 * the group's Python code (Modules 1–5).
 *
 * Shortlist: every suggested home has a "Consider" checkbox. Ticked homes are kept in the
 * shortlist (sidebar, saved in the browser) so the customer can compare them later.
 */
'use strict';

// ===========================================================================
// FIXED DATA
// ===========================================================================
const ROLE_NAMES = ['Myself', 'Spouse', 'Parents', 'Grandparents', 'Son', 'Daughter', 'Sibling'];
const ROLE_ICON = {
  'Myself': 'fa-user', 'Spouse': 'fa-heart', 'Parents': 'fa-user-group', 'Grandparents': 'fa-person-cane',
  'Son': 'fa-person', 'Daughter': 'fa-person-dress', 'Sibling': 'fa-people-group',
};
// Home types in the data are in Vietnamese; show them in English
const TYPE_SHORT = {
  'Căn hộ chung cư': 'Apartment', 'Nhà tập thể': 'Old apartment block', 'Nhà riêng': 'House',
  'Biệt thự/Liền kề': 'Villa / Townhouse', 'Shophouse': 'Shophouse',
};
// Keys are the values the solver expects (Module 1); only the labels are shown
const PRIORITY = {
  'tiết kiệm': { label: 'Cheapest', note: 'lowest total price', icon: 'fa-piggy-bank' },
  'rộng': { label: 'Largest', note: 'largest total area', icon: 'fa-maximize' },
  'đáng tiền': { label: 'Best value', note: 'lowest price per m²', icon: 'fa-scale-balanced' },
};
const SKIP = "Doesn't matter";
const SHORTLIST_KEY = 'hanoi-home-shortlist';

// Questions for each home. Every question can be skipped (null = "doesn't matter").
const FIELDS = [
  { key: 'districts', kind: 'multi', ask: p => `Which <strong>district(s)</strong> should the home for <strong>${p}</strong> be in?` },
  { key: 'types', kind: 'multi', ask: p => `What <strong>type of home</strong> does <strong>${p}</strong> want?` },
  { key: 'max_price', kind: 'number', ask: p => `What is the <strong>maximum price</strong> for <strong>${p}</strong>'s home?`,
    options: [2, 3, 5, 7, 10, 15], unit: 'bn VND', min: 0.1, max: 500, placeholder: 'Other, e.g. 3.7' },
  { key: 'min_area', kind: 'number', ask: p => `What is the <strong>minimum area</strong> for <strong>${p}</strong>?`,
    options: [30, 50, 70, 100], unit: 'm²', min: 5, max: 1000, placeholder: 'Other, e.g. 65' },
  { key: 'min_bedrooms', kind: 'number', ask: p => `How many <strong>bedrooms</strong> does <strong>${p}</strong> need at least?`,
    options: [1, 2, 3, 4], unit: 'bedrooms', min: 1, max: 10, integer: true, placeholder: 'Other' },
];

let META = null;
let sessions = [];
let activeId = null;
let historyQuery = '';
let busy = false;
let typing = false;          // assistant is "typing": block switching sessions so the question doesn't land in another one
const homeCache = {};        // id -> home shown in a suggestion (used to add it to the shortlist)
let shortlist = loadShortlist();

// ===========================================================================
// HELPERS
// ===========================================================================
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function num(v, digits = 2) {
  return Number(v).toLocaleString('en-US', { maximumFractionDigits: digits });
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function typeName(t) { return TYPE_SHORT[t] || t; }
function listLabel(list, short = null, any = SKIP) {
  if (!list || !list.length) return any;
  return list.map(x => (short && short[x]) || x).join(', ');
}
function personTag(p) {
  return `<span class="person-tag"><i class="fa-solid ${ROLE_ICON[p] || 'fa-house-user'}"></i>${esc(p)}</span>`;
}
function emptyReq() {
  return { districts: null, types: null, max_price: null, min_area: null, min_bedrooms: null };
}
function plural(n, word) { return `${n} ${word}${Number(n) === 1 ? '' : 's'}`; }
function pricePerM2(h) { return h.price * 1000 / h.area; }   // billion VND / m² -> million VND / m²

function session() { return sessions.find(s => s.id === activeId) || null; }
function state() { return session().state; }

// ===========================================================================
// DRAWING MESSAGES
// ===========================================================================
const chatBox = () => document.getElementById('chat-box');

function scrollChatToBottom() {
  const box = chatBox();
  box.scrollTop = box.scrollHeight;
}

// The reply tray below can grow AFTER a new message appears, making the chat area shorter and
// hiding the last message. So whenever the chat area changes height, scroll to the bottom again
// if it was at the bottom before.
function keepLatestVisible() {
  const box = chatBox();
  let lastHeight = box.clientHeight;
  new ResizeObserver(() => {
    const wasAtBottom = box.scrollHeight - box.scrollTop - lastHeight < 40;
    if (wasAtBottom) box.scrollTop = box.scrollHeight;
    lastHeight = box.clientHeight;
  }).observe(box);
}

function botBubble(html) {
  return `
    <div class="msg message-fade-in">
      <div class="avatar avatar-bot" aria-hidden="true"><i class="fa-solid fa-house-chimney"></i></div>
      <div class="bubble bubble-bot">${html}</div>
    </div>`;
}

function userBubble(text) {
  return `
    <div class="msg msg-user message-fade-in">
      <div class="bubble bubble-user">${esc(text)}</div>
      <div class="avatar avatar-user" aria-hidden="true"><i class="fa-solid fa-user"></i></div>
    </div>`;
}

function pushMessage(role, content) {
  const html = role === 'bot' ? botBubble(content) : userBubble(content);
  const box = chatBox();
  box.insertAdjacentHTML('beforeend', html);
  session().messages.push(html);
  syncSaveMarks();
  // Long messages (suggestion lists): scroll to the TOP of the message so it reads top-down
  const el = box.lastElementChild;
  if (role === 'bot' && el.offsetHeight > box.clientHeight * 0.8) {
    box.scrollTop = el.offsetTop - 12;
  } else {
    scrollChatToBottom();
  }
}

function showTyping() {
  chatBox().insertAdjacentHTML('beforeend', `
    <div id="typing-indicator" class="msg message-fade-in">
      <div class="avatar avatar-bot" aria-hidden="true"><i class="fa-solid fa-house-chimney"></i></div>
      <div class="bubble bubble-bot"><span class="typing-dot"></span><span class="typing-dot"></span><span class="typing-dot"></span></div>
    </div>`);
  scrollChatToBottom();
}
function hideTyping() { document.getElementById('typing-indicator')?.remove(); }

async function say(html, delay = 350) {
  typing = true;
  showTyping();
  await sleep(delay);
  hideTyping();
  typing = false;
  pushMessage('bot', html);
}

function userSays(text) { pushMessage('user', text); }

// ===========================================================================
// REPLY TRAY: ready-made answers + a box to type your own number/name
//
// spec = { hint, mode: 'single' | 'multi', handler,
//          options: [{label, value, say?, icon?, handler?, primary?, selected?, skip?}],
//          confirm?, confirmEmpty?, minSelect?, showFirst?,
//          input?: {kind: 'number' | 'text', placeholder, unit?, min?, max?, integer?} }
// spec holds only data (no functions) so it can be stored with the session.
// ===========================================================================
function setReplies(spec) {
  session().replies = spec;
  renderReplies();
}

function renderReplies() {
  const spec = session()?.replies;
  const hint = document.getElementById('reply-hint');
  const box = document.getElementById('reply-options');
  const form = document.getElementById('reply-input-form');
  box.innerHTML = '';
  hint.textContent = '';
  form.hidden = true;
  if (busy) {
    hint.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> Looking for matching homes…';
    return;
  }
  if (!spec) return;
  hint.textContent = spec.hint || (spec.mode === 'multi' ? 'Choose one or more, then confirm' : 'Choose an answer');

  const hidden = spec.showFirst && !spec.expanded ? spec.options.length - spec.showFirst : 0;
  spec.options.forEach((opt, i) => {
    if (hidden && i >= spec.showFirst && !opt.selected) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'reply-chip' + (opt.primary ? ' is-primary' : '') + (opt.selected ? ' is-selected' : '') + (opt.skip ? ' is-skip' : '');
    b.innerHTML = (spec.mode === 'multi' ? '<i class="fa-solid fa-check reply-check"></i>' : '')
      + (opt.icon ? `<i class="fa-solid ${opt.icon}"></i>` : '') + `<span>${esc(opt.label)}</span>`;
    if (spec.mode === 'multi') {
      b.setAttribute('aria-pressed', opt.selected ? 'true' : 'false');
      b.addEventListener('click', () => { opt.selected = !opt.selected; renderReplies(); });
    } else {
      b.addEventListener('click', () => answer(spec, [i]));
    }
    box.appendChild(b);
  });

  if (hidden) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'reply-chip is-skip';
    more.innerHTML = `<i class="fa-solid fa-ellipsis"></i><span>${hidden} more</span>`;
    more.addEventListener('click', () => { spec.expanded = true; renderReplies(); });
    box.appendChild(more);
  }

  if (spec.mode === 'multi') {
    const chosen = spec.options.filter(o => o.selected).length;
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'reply-chip is-primary';
    ok.disabled = chosen < (spec.minSelect ?? 1);
    const label = chosen === 0 && spec.confirmEmpty ? spec.confirmEmpty : (spec.confirm || 'Done');
    ok.innerHTML = `<i class="fa-solid fa-arrow-right"></i><span>${esc(label)}</span>`;
    ok.addEventListener('click', () => {
      const idx = spec.options.map((o, i) => (o.selected ? i : -1)).filter(i => i >= 0);
      answer(spec, idx);
    });
    box.appendChild(ok);
  }

  if (spec.input) {
    form.hidden = false;
    const input = document.getElementById('reply-input');
    input.inputMode = spec.input.kind === 'number' ? 'decimal' : 'text';
    input.placeholder = spec.input.placeholder || '';
    input.value = '';
    document.getElementById('reply-unit').textContent = spec.input.unit || '';
    document.getElementById('reply-error').textContent = '';
  }
}

function answer(spec, indexes) {
  if (busy || typing) return;
  const opts = indexes.map(i => spec.options[i]);
  session().replies = null;
  renderReplies();
  if (spec.mode === 'multi') {
    userSays(opts.length ? opts.map(o => o.say || o.label).join(', ') : (spec.confirmEmpty || 'None'));
    HANDLERS[spec.handler](opts.map(o => o.value));
  } else {
    const o = opts[0];
    userSays(o.say || o.label);
    HANDLERS[o.handler || spec.handler](o.value);
  }
}

// Typed answer: a number (accepts "3.7" or "3,7") or a name
function submitTyped(event) {
  event.preventDefault();
  const spec = session()?.replies;
  if (!spec?.input || busy || typing) return;
  const raw = document.getElementById('reply-input').value.trim();
  const err = document.getElementById('reply-error');
  let value = raw;
  if (spec.input.kind === 'number') {
    value = Number(raw.replace(',', '.'));
    const { min, max, integer } = spec.input;
    if (!raw || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
      err.textContent = `Please enter ${integer ? 'a whole number' : 'a number'} from ${num(min)} to ${num(max)}.`;
      return;
    }
  } else if (!raw || raw.length > 30) {
    err.textContent = 'Please enter a name of 1 to 30 characters.';
    return;
  }
  session().replies = null;
  renderReplies();
  userSays(spec.input.kind === 'number' ? `${num(value)} ${spec.input.unit || ''}`.trim() : value);
  HANDLERS[spec.handler](value);
}

// ===========================================================================
// CONVERSATION SCRIPT
// ===========================================================================
function newState() {
  return { count: 0, people: [], idx: 0, field: 0, pairs: [], levels: [], pairIdx: 0,
           budget: null, priority: 'tiết kiệm', exclude: [], last: null, afterResult: false };
}
const cur = () => state().people[state().idx];

async function greet() {
  const types = META.types.map(([t, n]) => `${num(n, 0)} ${typeName(t).toLowerCase()}s`).join(', ');
  await say(`
    <p>Hello! I'm your assistant for buying a home in <strong>Hanoi</strong>.</p>
    <p class="muted">I have <strong>${num(META.houses, 0)}</strong> listings for sale
      in ${META.districts.length} districts: ${types}.</p>
    <p class="muted">I'll ask a few questions. If something doesn't matter to you, just click
      <strong>“${SKIP}”</strong>; for a different number, type it in the box below. At the end I'll show
      <strong>the best few suggestions</strong> for you to compare. Tick <strong>“Consider”</strong> on any home
      to add it to your shortlist.</p>`, 250);
  askCount();
}

async function askCount() {
  await say('How many <strong>homes</strong> do you need to buy?');
  const options = [];
  for (let n = 1; n <= META.max_people; n++) {
    options.push({ label: n === 1 ? '1 home' : `${n} homes`, say: n === 1 ? 'Just one' : `${n} homes`, value: n });
  }
  setReplies({ mode: 'single', handler: 'count', options });
}

async function askName() {
  const s = state();
  const used = new Set(s.people.map(p => p.name));
  const text = s.count === 1 ? '<strong>Who</strong> is this home for?'
    : `<strong>Who</strong> is home number <strong>${s.idx + 1}</strong> for?`;
  await say(text);
  setReplies({
    mode: 'single', handler: 'name', hint: 'Choose or type a name — it is only used to tell the homes apart',
    options: [
      ...ROLE_NAMES.filter(n => !used.has(n)).map(n => ({ label: n, value: n, icon: ROLE_ICON[n] })),
      { label: 'Skip', value: null, skip: true, say: 'Skip' },
    ],
    input: { kind: 'text', placeholder: 'Other name…' },
  });
}

async function askSameAsBefore() {
  const s = state();
  const prev = s.people[s.idx - 1];
  await say(`Are the requirements for <strong>${esc(cur().name)}</strong> the same as for <strong>${esc(prev.name)}</strong>?`);
  setReplies({
    mode: 'single',
    options: [
      { label: `Same as ${prev.name}`, handler: 'sameAsBefore', value: true, primary: true },
      { label: 'Ask separately', handler: 'sameAsBefore', value: false },
    ],
  });
}

async function askField() {
  const s = state();
  const f = FIELDS[s.field];
  const p = cur();
  await say(f.ask(esc(p.name)));
  if (f.key === 'districts') {
    setReplies({
      mode: 'multi', handler: 'field', minSelect: 0, showFirst: 12, confirmEmpty: 'Any district',
      hint: 'Choose one or more districts (number of listings in brackets)',
      options: META.districts.map(([d, n]) => ({ label: `${d} (${num(n, 0)})`, say: d, value: d,
                                                selected: (p.req.districts || []).includes(d) })),
    });
  } else if (f.key === 'types') {
    setReplies({
      mode: 'multi', handler: 'field', minSelect: 0, confirmEmpty: 'Any type',
      options: META.types.map(([t, n]) => ({ label: `${typeName(t)} (${num(n, 0)})`, say: typeName(t), value: t,
                                            selected: (p.req.types || []).includes(t) })),
    });
  } else {
    setReplies({
      mode: 'single', handler: 'field',
      options: [
        ...f.options.map(v => ({ label: `${num(v)} ${f.unit}`, value: v })),
        { label: SKIP, value: null, skip: true },
      ],
      input: { kind: 'number', placeholder: f.placeholder, unit: f.unit, min: f.min, max: f.max, integer: f.integer },
    });
  }
}

async function askPairs() {
  const s = state();
  const options = [];
  for (let i = 0; i < s.people.length; i++) {
    for (let j = i + 1; j < s.people.length; j++) {
      const a = s.people[i].name, b = s.people[j].name;
      options.push({ label: `${a} ↔ ${b}`, value: [a, b] });
    }
  }
  await say('Does anyone need to <strong>live close to each other</strong> (e.g. to take care of each other)?');
  setReplies({ mode: 'multi', handler: 'pairs', minSelect: 0, options,
               confirmEmpty: 'No need to be close', hint: 'Choose the pairs who should live close together' });
}

// Each pair has its own level: levels[i] = 'street' (same street) or 'district' (same district) for pairs[i]
const levelOf = (s, i) => s.levels[i] || 'district';
const levelWord = level => (level === 'street' ? 'same street' : 'same district');

async function askLevel() {
  const s = state();
  const [a, b] = s.pairs[s.pairIdx];
  await say(`How close do <strong>${esc(a)}</strong> and <strong>${esc(b)}</strong> need to be?`);
  setReplies({
    mode: 'single', handler: 'level',
    options: [
      { label: 'Same district', value: 'district', icon: 'fa-map', primary: true },
      { label: 'Same street', value: 'street', icon: 'fa-road' },
    ],
  });
}

async function askBudget() {
  const s = state();
  await say(s.afterResult ? 'What <strong>total budget</strong> would you like to try?'
    : `What is the <strong>total budget</strong> for all ${s.count} homes?`);
  setReplies({
    mode: 'single', handler: 'budget',
    options: [
      ...[6, 8, 10, 12, 15, 20, 30].map(b => ({ label: `${b} bn VND`, say: `About ${b} bn VND`, value: b, primary: b === s.budget })),
      { label: 'No limit', value: null, skip: true },
    ],
    input: { kind: 'number', placeholder: 'Other, e.g. 9.5', unit: 'bn VND', min: 0.1, max: 2000 },
  });
}

async function askPriority() {
  const s = state();
  await say('When ranking the suggestions, what matters <strong>most</strong> to you?');
  setReplies({
    mode: 'single', handler: 'priority',
    options: Object.entries(PRIORITY).map(([k, p]) => ({
      label: `${p.label} (${p.note})`, say: p.label, value: k, icon: p.icon, primary: k === s.priority })),
  });
}

function reqTable(people) {
  const dash = '<span class="muted">—</span>';
  const rows = people.map(({ name, req: r }) => `<tr>
      <td>${personTag(name)}</td>
      <td>${r.districts ? esc(listLabel(r.districts)) : dash}</td>
      <td>${r.types ? esc(listLabel(r.types, TYPE_SHORT)) : dash}</td>
      <td>${r.max_price != null ? `≤ ${num(r.max_price)} bn` : dash}</td>
      <td>${r.min_area != null ? `≥ ${num(r.min_area)} m²` : dash}</td>
      <td>${r.min_bedrooms != null ? `≥ ${r.min_bedrooms}` : dash}</td></tr>`).join('');
  return `<div class="table-wrap"><table class="req-table">
    <thead><tr><th>Home for</th><th>District</th><th>Type</th><th>Price</th><th>Area</th><th>Bedrooms</th></tr></thead>
    <tbody>${rows}</tbody></table></div>
    <p class="small muted mt">— = doesn't matter</p>`;
}

function pairsText(s) {
  if (!s.pairs.length) return 'not needed';
  return s.pairs.map(([a, b], i) => `${esc(a)} ↔ ${esc(b)} (${levelWord(levelOf(s, i))})`).join('; ');
}

async function showSummary() {
  const s = state();
  const lines = [`<li><i class="fa-solid fa-ranking-star"></i><span>Priority: <strong>${PRIORITY[s.priority].label}</strong> (${PRIORITY[s.priority].note})</span></li>`];
  if (s.count > 1) {
    lines.unshift(`<li><i class="fa-solid fa-link"></i><span>Live close together: ${pairsText(s)}</span></li>`);
    lines.unshift(`<li><i class="fa-solid fa-wallet"></i><span>Total budget: <strong>${s.budget != null ? `${num(s.budget)} bn VND` : 'no limit'}</strong></span></li>`);
  }
  await say(`<p>Here is a summary of your requirements:</p><ul class="summary-list">${lines.join('')}</ul>${reqTable(s.people)}`);
  setReplies({
    mode: 'single',
    options: [
      { label: 'Find homes', icon: 'fa-magnifying-glass', handler: 'solve', primary: true },
      { label: 'Change priority', handler: 'changePriority' },
      ...(s.count > 1 ? [{ label: 'Change budget', handler: 'changeBudget' }] : []),
      { label: 'Start over', handler: 'restart' },
    ],
  });
}

// ---------------------------------------------------------------------------
// CALLING THE SOLVER (web/server.py -> Modules 1–5)
// ---------------------------------------------------------------------------
function requestBody(s) {
  const pairsAt = level => s.pairs.filter((p, i) => levelOf(s, i) === level).map(p => [...p]);
  return {
    people: s.people.map(p => ({ name: p.name, ...p.req })),
    same_street_pairs: pairsAt('street'),
    same_district_pairs: pairsAt('district'),
    total_budget: s.count > 1 ? s.budget : null,
    priority: s.priority,
    exclude: s.exclude,
  };
}

async function callApi(path, body) {
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

async function runSolve() {
  const s = state();
  busy = true;
  renderReplies();
  showTyping();
  let r;
  try {
    [r] = await Promise.all([callApi('/api/solve', requestBody(s)), sleep(450)]);
  } catch (e) {
    busy = false;
    hideTyping();
    pushMessage('bot', `<p>Could not reach the server: ${esc(e.message)}.</p>
      <p class="muted">Check that <code>python3 web/server.py</code> is still running.</p>`);
    return setReplies({ mode: 'single', options: [
      { label: 'Try again', handler: 'solve', primary: true }, { label: 'Start over', handler: 'restart' }] });
  }
  busy = false;
  hideTyping();

  s.last = r;
  s.afterResult = true;
  session().title = `${s.people.map(p => p.name).join(', ')}` + (r.status === 'solved' ? '' : ' · no result');
  renderHistory();

  if (r.status === 'solved') {
    pushMessage('bot', renderSuggestions(r, s));
    followUps();
  } else {
    pushMessage('bot', renderNoSolution(r, s));
    noSolutionFollowUps();
  }
}

function homeCard(h) {
  homeCache[h.id] = h;
  const where = [h.street ? `${esc(h.street)} St.` : '', esc(h.district)].filter(Boolean).join(', ');
  const beds = h.bedrooms != null ? plural(h.bedrooms, 'bedroom') : 'Bedrooms: not listed';
  return `<div class="apt-card" data-home="${h.id}">
      <div class="apt-head">${personTag(h.person)}<span class="apt-id">#${h.id}</span></div>
      <div class="apt-price">${num(h.price)} <span>bn VND</span></div>
      <div class="apt-meta">
        <span><i class="fa-solid fa-location-dot"></i>${where}</span>
        <span><i class="fa-solid fa-ruler-combined"></i>${num(h.area, 1)} m² · ${num(pricePerM2(h), 0)} M VND/m²</span>
        <span><i class="fa-solid fa-bed"></i>${beds}${h.bathrooms ? ` · ${esc(plural(h.bathrooms, 'bathroom'))}` : ''}</span>
        <span><i class="fa-regular fa-building"></i>${esc(typeName(h.type))}${h.project ? ` · ${esc(h.project)}` : ''}</span>
      </div>
      <p class="apt-title" title="${esc(h.title)}">“${esc(h.title)}”</p>
      <button type="button" class="save-toggle" data-save="${h.id}" aria-pressed="false">
        <i class="fa-regular fa-square"></i><i class="fa-solid fa-square-check"></i><span>Consider</span>
      </button>
    </div>`;
}

function renderSuggestions(r, s) {
  const blocks = r.suggestions.map((sug, i) => {
    const total = s.count > 1
      ? `Total <strong>${num(sug.total)} bn VND</strong>${r.budget != null ? ` / ${num(r.budget)} bn` : ''} · ${num(sug.area, 1)} m²`
      : `${num(sug.total)} bn VND · ${num(sug.area, 1)} m²`;
    return `<div class="sug-block">
        <div class="sug-head"><span class="sug-rank">Suggestion ${i + 1}</span><span class="sug-total">${total}</span></div>
        <div class="apt-grid">${sug.homes.map(homeCard).join('')}</div>
      </div>`;
  }).join('');
  const n = r.suggestions.length;
  const few = n < 3 ? ` (only ${n} different option${n > 1 ? 's' : ''} meet${n > 1 ? '' : 's'} every requirement)` : '';
  const again = s.exclude.length ? '<p class="small muted">These suggestions do not reuse any home suggested before.</p>' : '';
  const early = r.search.stopped_early
    ? '<p class="small muted mt">The dataset is large, so the search stops early; these are the best options found.</p>' : '';
  return `<p>I found <strong>${n} suggestion${n > 1 ? 's' : ''}</strong> that meet all your requirements, ranked by
      <strong>${PRIORITY[r.priority].label.toLowerCase()}</strong>${few}.
      Tick <strong>“Consider”</strong> to add a home to your shortlist.</p>${again}${blocks}${early}`;
}

function renderNoSolution(r, s) {
  const people = Object.keys(r.steps.unary);
  const emptyUnary = people.filter(p => r.steps.unary[p] === 0);
  const emptyArc = people.filter(p => r.steps.unary[p] > 0 && r.steps.arc[p] === 0);
  let why;
  if (emptyUnary.length) {
    why = `<p>Reason: <strong>no home</strong> matches the requirements of ${emptyUnary.map(esc).join(', ')}.
      Try removing or relaxing a requirement.</p>`;
  } else if (emptyArc.length) {
    why = `<p>Reason: each person has matching homes, but none of the homes for ${emptyArc.map(esc).join(', ')}
      is in the <strong>${[...new Set(s.pairs.map((p, i) => levelWord(levelOf(s, i))))].join(' / ')}</strong> as the person they need to live near.</p>`;
  } else if (r.status === 'limit') {
    why = '<p>The dataset is large and the search stopped before finding an option. Try relaxing your requirements.</p>';
  } else {
    const rules = [s.pairs.length ? 'living close together' : '', r.budget != null ? `a total budget of ${num(r.budget)} bn VND` : '',
                   'no home bought twice'].filter(Boolean).join(', ');
    const few = people.filter(p => r.steps.final[p] <= 3);
    why = `<p>Each person has matching homes, but <strong>no combination</strong> satisfies all of these at once: ${rules}.</p>
      ${few.length ? `<p class="small muted">Very few homes left for ${few.map(p => `${esc(p)} (${r.steps.final[p]})`).join(', ')}.</p>` : ''}`;
  }
  const again = s.exclude.length ? '<p class="small muted">(Homes suggested before are currently excluded.)</p>' : '';
  return `<p>Sorry, I <strong>couldn't find</strong> any option with your current requirements.</p>${again}${why}`;
}

function followUps() {
  const s = state();
  setReplies({
    mode: 'single', hint: 'What would you like to do next?',
    options: [
      { label: 'Why suggestion 1?', handler: 'explainWhy', icon: 'fa-circle-question' },
      { label: 'Show other suggestions', handler: 'more', icon: 'fa-shuffle' },
      { label: 'Compare my shortlist', handler: 'showShortlist', icon: 'fa-table-list' },
      { label: 'Change priority', handler: 'changePriority', icon: 'fa-ranking-star' },
      ...(s.count > 1 ? [{ label: 'Change budget', handler: 'changeBudget', icon: 'fa-wallet' }] : []),
      { label: 'Start over', handler: 'restart', icon: 'fa-rotate-left' },
    ],
  });
}

function noSolutionFollowUps() {
  const s = state();
  const options = [];
  if (s.exclude.length) options.push({ label: 'Back to the first suggestions', handler: 'resetExclude', primary: true });
  if (s.count > 1 && s.budget != null) options.push({ label: `Raise budget to ${num(s.budget + 2)} bn VND`, handler: 'raiseBudget', icon: 'fa-wallet' });
  if (s.pairs.some((p, i) => levelOf(s, i) === 'street')) options.push({ label: 'Change “same street” to “same district”', handler: 'toDistrict', icon: 'fa-map' });
  if (s.pairs.length) options.push({ label: 'Drop the “live close” requirement', handler: 'dropPairs', icon: 'fa-link-slash' });
  options.push({ label: 'Start over', handler: 'restart', icon: 'fa-rotate-left' });
  setReplies({ mode: 'single', hint: 'What would you like to try?', options });
}

function restoreFollowUps() {
  if (state().last?.status === 'solved') followUps(); else noSolutionFollowUps();
}

// ---------------------------------------------------------------------------
// EXPLANATION
// ---------------------------------------------------------------------------
function check(ok, text) {
  return `<li class="${ok ? 'ok' : 'bad'}"><i class="fa-solid ${ok ? 'fa-check' : 'fa-xmark'}"></i><span>${text}</span></li>`;
}

async function explainWhy() {
  const r = state().last;
  const sug = r.suggestions[0];
  const byPerson = Object.fromEntries(sug.homes.map(h => [h.person, h]));
  const blocks = sug.homes.map(h => {
    const q = r.requirements[h.person];
    const items = [];
    if (q.districts) items.push(check(q.districts.includes(h.district), `In ${esc(h.district)} (a chosen district)`));
    if (q.types) items.push(check(q.types.includes(h.type), `Type: ${esc(typeName(h.type))}`));
    if (q.max_price != null) items.push(check(h.price <= q.max_price, `Price ${num(h.price)} bn ≤ ${num(q.max_price)} bn`));
    if (q.min_area != null) items.push(check(h.area >= q.min_area, `Area ${num(h.area, 1)} m² ≥ ${num(q.min_area)} m²`));
    if (q.min_bedrooms != null) items.push(check(h.bedrooms >= q.min_bedrooms, `${h.bedrooms} bedrooms ≥ ${q.min_bedrooms}`));
    if (!items.length) items.push('<li class="muted"><i class="fa-solid fa-minus"></i><span>No specific requirements</span></li>');
    return `<div class="why-block">${personTag(h.person)}<ul class="check-list">${items.join('')}</ul></div>`;
  }).join('');
  const near = [
    ...r.same_district_pairs.map(([x, y]) => check(byPerson[x].district === byPerson[y].district,
      `${esc(x)} and ${esc(y)} are both in ${esc(byPerson[x].district)}`)),
    ...r.same_street_pairs.map(([x, y]) => check(byPerson[x].street === byPerson[y].street,
      `${esc(x)} and ${esc(y)} are both on ${esc(byPerson[x].street)} St.`)),
  ].join('');
  const ids = sug.homes.map(h => h.id);
  const together = [check(new Set(ids).size === ids.length, 'Every person gets a different home')];
  if (r.budget != null) together.unshift(check(sug.total <= r.budget, `Total ${num(sug.total)} bn ≤ budget ${num(r.budget)} bn`));
  const p = PRIORITY[r.priority];
  await say(`
    <p><strong>1. Each person's requirements</strong>:</p>
    <div class="why-grid">${blocks}</div>
    ${near ? `<p class="mt"><strong>2. Living close together</strong>:</p><ul class="check-list">${near}</ul>` : ''}
    ${sug.homes.length > 1 ? `<p class="mt"><strong>${near ? 3 : 2}. All homes together</strong>:</p><ul class="check-list">${together.join('')}</ul>` : ''}
    <p class="mt"><strong>Why is it first?</strong> Among all valid options, this one has the
      <strong>${p.note}</strong>.</p>`);
  followUps();
}

// ===========================================================================
// SHORTLIST ("Consider" checkbox on each suggested home)
// ===========================================================================
function loadShortlist() {
  try { return JSON.parse(localStorage.getItem(SHORTLIST_KEY)) || []; } catch (e) { return []; }
}
function saveShortlist() {
  try { localStorage.setItem(SHORTLIST_KEY, JSON.stringify(shortlist)); } catch (e) {}
}
const isSaved = id => shortlist.some(h => h.id === id);

function toggleSave(id) {
  if (isSaved(id)) {
    shortlist = shortlist.filter(h => h.id !== id);
  } else if (homeCache[id]) {
    shortlist.unshift({ ...homeCache[id] });
  } else {
    return;
  }
  saveShortlist();
  renderShortlist();
  syncSaveMarks();
}

// Tick / untick the "Consider" boxes in the chat to match the shortlist
function syncSaveMarks() {
  chatBox().querySelectorAll('[data-save]').forEach(btn => {
    const on = isSaved(Number(btn.dataset.save));
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.querySelector('span').textContent = on ? 'Considering' : 'Consider';
    btn.closest('.apt-card')?.classList.toggle('is-saved', on);
  });
}

function renderShortlist() {
  document.getElementById('shortlist-count').textContent = shortlist.length;
  const box = document.getElementById('shortlist-list');
  if (!shortlist.length) {
    box.innerHTML = '<p class="side-empty">No homes yet. Tick “Consider” on a suggested home to add it here.</p>';
    return;
  }
  box.innerHTML = '';
  shortlist.forEach(h => {
    const item = document.createElement('div');
    item.className = 'short-item';
    item.innerHTML = `<div class="short-body">
        <div class="short-price">${num(h.price)} bn VND <span class="apt-id">#${h.id}</span></div>
        <div class="short-meta">${num(h.area, 1)} m² · ${esc(typeName(h.type))} · ${esc(h.district)}</div>
        <div class="short-meta">For ${esc(h.person)}</div>
      </div>
      <button type="button" title="Remove from shortlist" aria-label="Remove from shortlist"><i class="fa-solid fa-xmark"></i></button>`;
    item.querySelector('button').addEventListener('click', () => toggleSave(h.id));
    box.appendChild(item);
  });
}

function shortlistHtml() {
  if (!shortlist.length) {
    return '<p>Your shortlist is empty. Tick <strong>“Consider”</strong> on any suggested home to add it.</p>';
  }
  const rows = shortlist.map(h => `<tr>
      <td>#${h.id}</td>
      <td>${personTag(h.person)}</td>
      <td><strong>${num(h.price)}</strong> bn</td>
      <td>${num(h.area, 1)} m²</td>
      <td>${num(pricePerM2(h), 0)} M</td>
      <td>${h.bedrooms != null ? h.bedrooms : '—'}</td>
      <td>${esc(typeName(h.type))}</td>
      <td>${[h.street ? `${esc(h.street)} St.` : '', esc(h.district)].filter(Boolean).join(', ')}</td></tr>`).join('');
  const cheapest = shortlist.reduce((a, b) => (b.price < a.price ? b : a));
  const largest = shortlist.reduce((a, b) => (b.area > a.area ? b : a));
  const value = shortlist.reduce((a, b) => (pricePerM2(b) < pricePerM2(a) ? b : a));
  return `<p>You are considering <strong>${shortlist.length} home${shortlist.length > 1 ? 's' : ''}</strong>:</p>
    <div class="table-wrap"><table class="req-table">
      <thead><tr><th>Home</th><th>For</th><th>Price</th><th>Area</th><th>Per m²</th><th>Bedrooms</th><th>Type</th><th>Location</th></tr></thead>
      <tbody>${rows}</tbody></table></div>
    ${shortlist.length > 1 ? `<ul class="summary-list mt">
      <li><i class="fa-solid fa-piggy-bank"></i><span>Cheapest: <strong>#${cheapest.id}</strong> (${num(cheapest.price)} bn VND)</span></li>
      <li><i class="fa-solid fa-maximize"></i><span>Largest: <strong>#${largest.id}</strong> (${num(largest.area, 1)} m²)</span></li>
      <li><i class="fa-solid fa-scale-balanced"></i><span>Best value: <strong>#${value.id}</strong> (${num(pricePerM2(value), 0)} M VND/m²)</span></li>
    </ul>` : ''}
    <p class="small muted">Prices are asking prices from the listings. Your shortlist is saved in this browser.</p>`;
}

// Show the shortlist in the chat without losing the current reply options
async function showShortlist() {
  if (busy || typing) return;
  const keep = session().replies;
  session().replies = null;
  renderReplies();
  userSays('Compare my shortlist');
  await say(shortlistHtml());
  session().replies = keep;
  renderReplies();
}

// ---------------------------------------------------------------------------
// HANDLING ANSWERS
// ---------------------------------------------------------------------------
function nextAfterPerson() {
  const s = state();
  s.idx += 1;
  if (s.idx < s.count) return askName();
  if (s.count > 1) return askPairs();
  return askPriority();
}

const HANDLERS = {
  count(n) {
    const s = state();
    s.count = n;
    s.people = [];
    s.idx = 0;
    askName();
  },
  name(value) {
    const s = state();
    let name = value || `Home ${s.idx + 1}`;
    const used = new Set(s.people.map(p => p.name));
    for (let k = 2; used.has(name); k++) name = `${value || 'Home'} ${k}`;
    s.people.push({ name, req: emptyReq() });
    s.field = 0;
    if (s.idx > 0) askSameAsBefore(); else askField();
  },
  sameAsBefore(same) {
    const s = state();
    if (same) {
      cur().req = clone(s.people[s.idx - 1].req);
      return nextAfterPerson();
    }
    askField();
  },
  field(value) {
    const s = state();
    const key = FIELDS[s.field].key;
    cur().req[key] = Array.isArray(value) ? (value.length ? value : null) : value;
    s.field += 1;
    if (s.field < FIELDS.length) return askField();
    nextAfterPerson();
  },
  pairs(list) {
    const s = state();
    s.pairs = list;
    s.levels = [];
    s.pairIdx = 0;
    if (list.length) askLevel(); else askBudget();
  },
  level(v) {
    const s = state();
    s.levels[s.pairIdx] = v;
    s.pairIdx += 1;
    if (s.pairIdx < s.pairs.length) askLevel(); else askBudget();
  },
  budget(b) {
    const s = state();
    s.budget = b;
    if (s.afterResult) { s.exclude = []; runSolve(); } else askPriority();
  },
  priority(p) {
    const s = state();
    s.priority = p;
    if (s.afterResult) { s.exclude = []; runSolve(); } else showSummary();
  },
  solve() { runSolve(); },
  changeBudget() { state().afterResult = true; askBudget(); },
  changePriority() { state().afterResult = true; askPriority(); },
  restart() { startConversation(); },
  explainWhy,
  async showShortlist() { await say(shortlistHtml()); restoreFollowUps(); },
  more() {
    const s = state();
    s.last.suggestions.forEach(sug => sug.homes.forEach(h => s.exclude.push(h.id)));
    runSolve();
  },
  resetExclude() { state().exclude = []; runSolve(); },
  raiseBudget() { state().budget += 2; runSolve(); },
  toDistrict() { const s = state(); s.levels = s.pairs.map(() => 'district'); runSolve(); },
  dropPairs() { const s = state(); s.pairs = []; s.levels = []; runSolve(); },
};

// ===========================================================================
// SESSIONS & HISTORY
// ===========================================================================
function newSession() {
  const s = {
    id: 'session_' + Date.now(),
    title: 'New search',
    time: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
    messages: [], replies: null, state: newState(),
  };
  sessions.unshift(s);
  activeId = s.id;
  chatBox().innerHTML = '';
  renderReplies();
  renderHistory();
  return s;
}

function startConversation() {
  const c = session();
  if (c && c.messages.length <= 2 && !c.state.count) {   // current session is still empty: reuse it
    c.messages = []; c.replies = null; c.state = newState();
    chatBox().innerHTML = '';
    renderReplies();
  } else {
    newSession();
  }
  greet();
}

function openSession(id) {
  if (busy || typing) return;
  hideTyping();
  activeId = id;
  chatBox().innerHTML = session().messages.join('');
  syncSaveMarks();
  renderReplies();
  renderHistory();
  scrollChatToBottom();
}

function renderHistory() {
  const box = document.getElementById('chat-history-list');
  const list = historyQuery ? sessions.filter(s => s.title.toLowerCase().includes(historyQuery)) : sessions;
  if (!list.length) {
    box.innerHTML = `<p class="side-empty">${
      historyQuery ? `No searches match “${esc(historyQuery)}”.` : 'No searches yet.'}</p>`;
    return;
  }
  box.innerHTML = '';
  list.forEach(s => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'side-chat' + (s.id === activeId ? ' is-active' : '');
    b.title = s.title;
    b.innerHTML = `<i class="fa-regular fa-message"></i><span>${esc(s.title)}</span><small>${esc(s.time)}</small>`;
    b.addEventListener('click', () => { openSession(s.id); closeSidebarOnMobile(); });
    box.appendChild(b);
  });
}

// ===========================================================================
// SIDEBAR (a slide-out drawer with a dim backdrop on phones)
// ===========================================================================
const isMobile = () => window.matchMedia('(max-width: 767px)').matches;

function setSidebar(open) {
  document.getElementById('sidebar-panel').classList.toggle('sidebar-collapsed', !open);
  document.getElementById('btn-open-sidebar').classList.toggle('hidden', open);
  document.getElementById('sidebar-backdrop').classList.toggle('is-visible', open && isMobile());
}
function closeSidebarOnMobile() { if (isMobile()) setSidebar(false); }

function initChrome() {
  keepLatestVisible();
  document.getElementById('btn-close-sidebar').addEventListener('click', () => setSidebar(false));
  document.getElementById('btn-open-sidebar').addEventListener('click', () => setSidebar(true));
  document.getElementById('sidebar-backdrop').addEventListener('click', () => setSidebar(false));
  setSidebar(!isMobile());

  document.getElementById('history-search').addEventListener('input', e => {
    historyQuery = e.target.value.trim().toLowerCase();
    renderHistory();
  });
  document.getElementById('reply-input-form').addEventListener('submit', submitTyped);

  // "Consider" checkboxes on home cards (cards are re-drawn from saved HTML, so listen on the chat box)
  chatBox().addEventListener('click', e => {
    const btn = e.target.closest('[data-save]');
    if (btn) toggleSave(Number(btn.dataset.save));
  });

  document.querySelectorAll('[data-action]').forEach(el => el.addEventListener('click', () => {
    if (busy || typing || !META) return;
    closeSidebarOnMobile();
    const a = el.dataset.action;
    if (a === 'new') startConversation();
    if (a === 'shortlist') showShortlist();
  }));
  renderShortlist();
}

document.addEventListener('DOMContentLoaded', async () => {
  initChrome();
  newSession();
  try {
    const res = await fetch('/api/meta');
    META = await res.json();
  } catch (e) {
    pushMessage('bot', '<p>Could not connect to the server. Run <code>python3 web/server.py</code> and reload the page.</p>');
    return;
  }
  greet();
});
