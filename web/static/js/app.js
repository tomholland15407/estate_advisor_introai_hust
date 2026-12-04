/*
 * Chatbot hỏi–đáp theo kịch bản (rule-based) cho bộ giải CSP của nhóm.
 *
 * Mỗi lượt, trợ lý hỏi một câu và đưa ra các câu trả lời có sẵn. Khách có thể bấm
 * một câu trả lời, gõ con số của riêng mình, hoặc bấm "Không quan trọng" để bỏ qua.
 * Trang chỉ thu thập yêu cầu rồi gửi về web/server.py — mọi việc tìm và xếp hạng
 * căn nhà đều do code Python của nhóm (Module 1–5) làm.
 */
'use strict';

// ===========================================================================
// DỮ LIỆU CỐ ĐỊNH
// ===========================================================================
const ROLE_NAMES = ['Bản thân', 'Vợ chồng', 'Bố mẹ', 'Ông bà', 'Con trai', 'Con gái', 'Anh chị em'];
const ROLE_ICON = {
  'Bản thân': 'fa-user', 'Vợ chồng': 'fa-heart', 'Bố mẹ': 'fa-user-group', 'Ông bà': 'fa-person-cane',
  'Con trai': 'fa-person', 'Con gái': 'fa-person-dress', 'Anh chị em': 'fa-people-group',
};
const TYPE_SHORT = {
  'Căn hộ chung cư': 'Chung cư', 'Nhà tập thể': 'Tập thể', 'Nhà riêng': 'Nhà riêng',
  'Biệt thự/Liền kề': 'Biệt thự/Liền kề', 'Shophouse': 'Shophouse',
};
const PRIORITY = {
  'tiết kiệm': { label: 'Tiết kiệm nhất', note: 'tổng tiền thấp nhất', icon: 'fa-piggy-bank' },
  'rộng': { label: 'Rộng nhất', note: 'tổng diện tích lớn nhất', icon: 'fa-maximize' },
  'đáng tiền': { label: 'Đáng tiền nhất', note: 'giá mỗi m² thấp nhất', icon: 'fa-scale-balanced' },
};
const SKIP = 'Không quan trọng';

// Các câu hỏi cho từng căn. Mỗi câu đều bỏ qua được (giá trị null = "không quan trọng").
const FIELDS = [
  { key: 'districts', kind: 'multi', ask: p => `Căn của <strong>${p}</strong> nên ở <strong>quận/huyện</strong> nào?` },
  { key: 'types', kind: 'multi', ask: p => `<strong>${p}</strong> muốn <strong>loại nhà</strong> nào?` },
  { key: 'max_price', kind: 'number', ask: p => `<strong>Giá tối đa</strong> cho căn của <strong>${p}</strong>?`,
    options: [2, 3, 5, 7, 10, 15], unit: 'tỷ', min: 0.1, max: 500, placeholder: 'Số khác, ví dụ 3,7' },
  { key: 'min_area', kind: 'number', ask: p => `<strong>Diện tích tối thiểu</strong> cho <strong>${p}</strong>?`,
    options: [30, 50, 70, 100], unit: 'm²', min: 5, max: 1000, placeholder: 'Số khác, ví dụ 65' },
  { key: 'min_bedrooms', kind: 'number', ask: p => `<strong>${p}</strong> cần ít nhất mấy <strong>phòng ngủ</strong>?`,
    options: [1, 2, 3, 4], unit: 'phòng ngủ', min: 1, max: 10, integer: true, placeholder: 'Số khác' },
];

let META = null;
let sessions = [];
let activeId = null;
let historyQuery = '';
let busy = false;
let typing = false;          // trợ lý đang "gõ": tạm khoá chuyển phiên để câu hỏi không lạc sang phiên khác

// ===========================================================================
// TIỆN ÍCH
// ===========================================================================
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function num(v, digits = 2) {
  return Number(v).toLocaleString('vi-VN', { maximumFractionDigits: digits });
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function listLabel(list, short = null, any = 'Không quan trọng') {
  if (!list || !list.length) return any;
  return list.map(x => (short && short[x]) || x).join(', ');
}
function personTag(p) {
  return `<span class="person-tag"><i class="fa-solid ${ROLE_ICON[p] || 'fa-house-user'}"></i>${esc(p)}</span>`;
}
function emptyReq() {
  return { districts: null, types: null, max_price: null, min_area: null, min_bedrooms: null };
}

function session() { return sessions.find(s => s.id === activeId) || null; }
function state() { return session().state; }

// ===========================================================================
// VẼ TIN NHẮN
// ===========================================================================
const chatBox = () => document.getElementById('chat-box');

function scrollChatToBottom() {
  const box = chatBox();
  box.scrollTop = box.scrollHeight;
}

// Khay câu trả lời bên dưới có thể cao lên SAU khi tin mới đã hiện (vd. 2 hàng nút chọn quận),
// làm khung chat thấp đi và che mất tin cuối. Nên: mỗi khi khung chat đổi chiều cao, nếu TRƯỚC
// đó (với chiều cao cũ) đang ở cuối thì cuộn xuống cuối lần nữa. Khách đang cuộn lên đọc tin cũ,
// hoặc đang đọc từ đầu một tin dài, thì giữ nguyên.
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
    <div class="flex items-start space-x-3.5 message-fade-in">
      <div class="bot-avatar shrink-0" aria-hidden="true"><i class="fa-solid fa-house-chimney"></i></div>
      <div class="space-y-1 max-w-[85%] min-w-0">
        <div class="sk-bubble sk-edge sk-edge-strong sk-lift bg-paper-50/70 dark:bg-[#1c150c]/60 text-paper-ink dark:text-slate-200 px-5 py-3.5 border border-paper-300/70 dark:border-[#3a2f1c]/50 text-[13.5px] leading-relaxed bot-text">
          ${html}
        </div>
      </div>
    </div>`;
}

function userBubble(text) {
  return `
    <div class="flex items-start space-x-3 justify-end message-fade-in">
      <div class="space-y-1 max-w-[80%]">
        <div class="sk-bubble-user sk-edge sk-edge-strong sk-fill-brand sk-lift bg-gradient-to-r from-[#8a4a1c] to-[#c9862f] text-white px-5 py-3 shadow-md">
          <p class="text-sm leading-relaxed">${esc(text)}</p>
        </div>
      </div>
      <div class="sk-avatar-alt w-9 h-9 bg-white dark:bg-brand-panel border border-paper-300 dark:border-brand-border flex items-center justify-center shrink-0 shadow-sm">
        <i class="fa-solid fa-user text-brand-electric text-sm"></i>
      </div>
    </div>`;
}

function pushMessage(role, content) {
  const html = role === 'bot' ? botBubble(content) : userBubble(content);
  const box = chatBox();
  box.insertAdjacentHTML('beforeend', html);
  session().messages.push(html);
  // Tin dài (danh sách gợi ý, giải thích) thì cuộn tới ĐẦU tin để đọc từ trên xuống
  const el = box.lastElementChild;
  if (role === 'bot' && el.offsetHeight > box.clientHeight * 0.8) {
    box.scrollTop = el.offsetTop - 12;
  } else {
    scrollChatToBottom();
  }
}

function showTyping() {
  chatBox().insertAdjacentHTML('beforeend', `
    <div id="typing-indicator" class="flex items-start space-x-3.5 message-fade-in">
      <div class="bot-avatar shrink-0" aria-hidden="true"><i class="fa-solid fa-house-chimney"></i></div>
      <div class="sk-bubble sk-edge sk-edge-strong sk-lift bg-paper-50/70 dark:bg-[#1c150c]/60 px-4 py-3 border border-paper-300/70 dark:border-[#3a2f1c]/50">
        <div class="flex items-center space-x-1.5 py-1">
          <span class="w-2 h-2 bg-paper-500 dark:bg-stone-500 rounded-full typing-dot inline-block"></span>
          <span class="w-2 h-2 bg-paper-500 dark:bg-stone-500 rounded-full typing-dot inline-block"></span>
          <span class="w-2 h-2 bg-paper-500 dark:bg-stone-500 rounded-full typing-dot inline-block"></span>
        </div>
      </div>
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
// KHAY TRẢ LỜI: câu trả lời có sẵn + ô gõ số/tên riêng
//
// spec = { hint, mode: 'single' | 'multi', handler,
//          options: [{label, value, say?, icon?, handler?, primary?, selected?, skip?}],
//          confirm?, confirmEmpty?, minSelect?, showFirst?,
//          input?: {kind: 'number' | 'text', placeholder, unit?, min?, max?, integer?} }
// spec chỉ chứa dữ liệu (không chứa hàm) nên lưu lại được cùng phiên trò chuyện.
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
    hint.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin mr-1.5"></i>Đang tìm căn phù hợp…';
    return;
  }
  if (!spec) return;
  hint.textContent = spec.hint || (spec.mode === 'multi' ? 'Chọn một hoặc nhiều mục, rồi bấm xác nhận' : 'Chọn một câu trả lời');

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
    more.innerHTML = `<i class="fa-solid fa-ellipsis"></i><span>Thêm ${hidden} mục</span>`;
    more.addEventListener('click', () => { spec.expanded = true; renderReplies(); });
    box.appendChild(more);
  }

  if (spec.mode === 'multi') {
    const chosen = spec.options.filter(o => o.selected).length;
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = 'reply-chip is-primary reply-confirm';
    ok.disabled = chosen < (spec.minSelect ?? 1);
    const label = chosen === 0 && spec.confirmEmpty ? spec.confirmEmpty : (spec.confirm || 'Xong');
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
    input.type = spec.input.kind === 'number' ? 'text' : 'text';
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
    userSays(opts.length ? opts.map(o => o.say || o.label).join(', ') : (spec.confirmEmpty || 'Không chọn'));
    HANDLERS[spec.handler](opts.map(o => o.value));
  } else {
    const o = opts[0];
    userSays(o.say || o.label);
    HANDLERS[o.handler || spec.handler](o.value);
  }
}

// Ô gõ riêng: số (chấp nhận "3,7" hoặc "3.7") hoặc tên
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
      err.textContent = `Hãy nhập ${integer ? 'số nguyên' : 'một số'} từ ${num(min)} đến ${num(max)}.`;
      return;
    }
  } else if (!raw || raw.length > 30) {
    err.textContent = 'Hãy nhập tên từ 1 đến 30 ký tự.';
    return;
  }
  session().replies = null;
  renderReplies();
  userSays(spec.input.kind === 'number' ? `${num(value)} ${spec.input.unit || ''}`.trim() : value);
  HANDLERS[spec.handler](value);
}

// ===========================================================================
// KỊCH BẢN HỘI THOẠI
// ===========================================================================
function newState() {
  return { count: 0, people: [], idx: 0, field: 0, pairs: [], levels: [], pairIdx: 0,
           budget: null, priority: 'tiết kiệm', exclude: [], last: null, afterResult: false };
}
const cur = () => state().people[state().idx];

async function greet() {
  const types = META.types.map(([t, n]) => `${num(n, 0)} ${TYPE_SHORT[t].toLowerCase()}`).join(', ');
  await say(`
    <p>Xin chào anh/chị! Em là trợ lý tư vấn mua nhà ở <strong>Hà Nội</strong>.</p>
    <p class="text-paper-inksoft dark:text-slate-300">Em có <strong>${num(META.houses, 0)}</strong> tin rao bán (tháng 6–12/2025)
      ở ${META.districts.length} quận/huyện: ${types}.</p>
    <p class="text-paper-inksoft dark:text-slate-300">Em sẽ hỏi vài câu. Mục nào không quan trọng thì anh/chị cứ bấm
      <strong>“${SKIP}”</strong>; muốn con số khác thì gõ vào ô bên dưới. Cuối cùng em đưa ra
      <strong>vài gợi ý tốt nhất</strong> để anh/chị so sánh và tự chọn.</p>`, 250);
  askCount();
}

async function askCount() {
  await say('Anh/chị cần mua <strong>mấy căn</strong>?');
  const options = [];
  for (let n = 1; n <= META.max_people; n++) {
    options.push({ label: n === 1 ? '1 căn' : `${n} căn`, say: n === 1 ? 'Một căn thôi' : `${n} căn`, value: n });
  }
  setReplies({ mode: 'single', handler: 'count', options });
}

async function askName() {
  const s = state();
  const used = new Set(s.people.map(p => p.name));
  const text = s.count === 1 ? 'Căn này dành cho <strong>ai</strong>?'
    : `Căn thứ <strong>${s.idx + 1}</strong> dành cho <strong>ai</strong>?`;
  await say(text);
  setReplies({
    mode: 'single', handler: 'name', hint: 'Chọn hoặc gõ tên — tên chỉ để phân biệt các căn',
    options: [
      ...ROLE_NAMES.filter(n => !used.has(n)).map(n => ({ label: n, value: n, icon: ROLE_ICON[n] })),
      { label: 'Bỏ qua', value: null, skip: true, say: 'Bỏ qua' },
    ],
    input: { kind: 'text', placeholder: 'Tên khác…' },
  });
}

async function askSameAsBefore() {
  const s = state();
  const prev = s.people[s.idx - 1];
  await say(`Yêu cầu cho <strong>${esc(cur().name)}</strong> có giống <strong>${esc(prev.name)}</strong> không?`);
  setReplies({
    mode: 'single',
    options: [
      { label: `Giống ${prev.name}`, handler: 'sameAsBefore', value: true, primary: true },
      { label: 'Hỏi riêng', handler: 'sameAsBefore', value: false },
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
      mode: 'multi', handler: 'field', minSelect: 0, showFirst: 12, confirmEmpty: 'Quận nào cũng được',
      hint: 'Chọn một hoặc nhiều quận (số trong ngoặc là số tin rao)',
      options: META.districts.map(([d, n]) => ({ label: `${d} (${num(n, 0)})`, say: d, value: d,
                                                selected: (p.req.districts || []).includes(d) })),
    });
  } else if (f.key === 'types') {
    setReplies({
      mode: 'multi', handler: 'field', minSelect: 0, confirmEmpty: 'Loại nào cũng được',
      options: META.types.map(([t, n]) => ({ label: `${TYPE_SHORT[t]} (${num(n, 0)})`, say: TYPE_SHORT[t], value: t,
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
  await say('Có những ai cần <strong>ở gần nhau</strong> (để tiện qua lại chăm sóc) không?');
  setReplies({ mode: 'multi', handler: 'pairs', minSelect: 0, options,
               confirmEmpty: 'Không cần ở gần nhau', hint: 'Mỗi cặp được chọn là một ràng buộc nhị phân' });
}

// Mỗi cặp có mức gần riêng: levels[i] = 'street' (cùng phố) hoặc 'district' (cùng quận) cho pairs[i]
const levelOf = (s, i) => s.levels[i] || 'district';
const levelWord = level => (level === 'street' ? 'cùng phố' : 'cùng quận');

async function askLevel() {
  const s = state();
  const [a, b] = s.pairs[s.pairIdx];
  await say(`<strong>${esc(a)}</strong> và <strong>${esc(b)}</strong> cần gần nhau ở mức nào ạ?`);
  setReplies({
    mode: 'single', handler: 'level',
    options: [
      { label: 'Cùng quận', value: 'district', icon: 'fa-map', primary: true },
      { label: 'Cùng phố', value: 'street', icon: 'fa-road' },
    ],
  });
}

async function askBudget() {
  const s = state();
  await say(s.afterResult ? 'Anh/chị muốn thử với <strong>tổng ngân sách</strong> bao nhiêu?'
    : `<strong>Tổng ngân sách</strong> cho cả ${s.count} căn là bao nhiêu?`);
  setReplies({
    mode: 'single', handler: 'budget',
    options: [
      ...[6, 8, 10, 12, 15, 20, 30].map(b => ({ label: `${b} tỷ`, say: `Khoảng ${b} tỷ`, value: b, primary: b === s.budget })),
      { label: 'Không giới hạn', value: null, skip: true },
    ],
    input: { kind: 'number', placeholder: 'Số khác, ví dụ 9,5', unit: 'tỷ', min: 0.1, max: 2000 },
  });
}

async function askPriority() {
  const s = state();
  await say(`Khi xếp hạng các gợi ý, anh/chị <strong>ưu tiên</strong> điều gì?`);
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
      <td>${r.max_price != null ? `≤ ${num(r.max_price)} tỷ` : dash}</td>
      <td>${r.min_area != null ? `≥ ${num(r.min_area)} m²` : dash}</td>
      <td>${r.min_bedrooms != null ? `≥ ${r.min_bedrooms}` : dash}</td></tr>`).join('');
  return `<div class="table-wrap"><table class="req-table">
    <thead><tr><th>Căn cho</th><th>Khu vực</th><th>Loại</th><th>Giá</th><th>Diện tích</th><th>PN</th></tr></thead>
    <tbody>${rows}</tbody></table></div>
    <p class="mt-1 text-xs muted">— = không quan trọng</p>`;
}

function pairsText(s) {
  if (!s.pairs.length) return 'không cần';
  return s.pairs.map(([a, b], i) => `${esc(a)} ↔ ${esc(b)} (${levelWord(levelOf(s, i))})`).join('; ');
}

async function showSummary() {
  const s = state();
  const lines = [`<li><i class="fa-solid fa-ranking-star"></i>Ưu tiên: <strong>${PRIORITY[s.priority].label}</strong> (${PRIORITY[s.priority].note})</li>`];
  if (s.count > 1) {
    lines.unshift(`<li><i class="fa-solid fa-link"></i>Ở gần nhau: ${pairsText(s)}</li>`);
    lines.unshift(`<li><i class="fa-solid fa-wallet"></i>Tổng ngân sách: <strong>${s.budget != null ? `${num(s.budget)} tỷ` : 'không giới hạn'}</strong></li>`);
  }
  await say(`<p>Em tóm tắt lại yêu cầu của anh/chị:</p><ul class="summary-list">${lines.join('')}</ul>${reqTable(s.people)}`);
  setReplies({
    mode: 'single',
    options: [
      { label: 'Tìm gợi ý', icon: 'fa-magnifying-glass', handler: 'solve', primary: true },
      { label: 'Đổi ưu tiên', handler: 'changePriority' },
      ...(s.count > 1 ? [{ label: 'Đổi ngân sách', handler: 'changeBudget' }] : []),
      { label: 'Làm lại từ đầu', handler: 'restart' },
    ],
  });
}

// ---------------------------------------------------------------------------
// GỌI BỘ GIẢI (web/server.py -> Module 1–5)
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
    pushMessage('bot', `<p>Không gọi được bộ giải: ${esc(e.message)}.</p>
      <p class="muted">Kiểm tra lại cửa sổ đang chạy <code>python3 web/server.py</code>.</p>`);
    return setReplies({ mode: 'single', options: [
      { label: 'Thử lại', handler: 'solve', primary: true }, { label: 'Tư vấn lại từ đầu', handler: 'restart' }] });
  }
  busy = false;
  hideTyping();

  s.last = r;
  s.afterResult = true;
  session().title = `${s.people.map(p => p.name).join(', ')}` + (r.status === 'solved' ? '' : ' · chưa có');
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
  const where = [h.street ? `phố ${esc(h.street)}` : '', esc(h.district)].filter(Boolean).join(', ');
  const beds = h.bedrooms != null ? `${h.bedrooms} PN` : 'PN: không ghi';
  return `<div class="apt-card">
      <div class="apt-head">${personTag(h.person)}<span class="apt-id">#${h.id}</span></div>
      <div class="apt-price">${num(h.price)} <span>tỷ</span></div>
      <div class="apt-meta">
        <span><i class="fa-solid fa-location-dot"></i>${where}</span>
        <span><i class="fa-solid fa-ruler-combined"></i>${num(h.area, 1)} m² · ${num(h.price * 1000 / h.area, 0)} tr/m²</span>
        <span><i class="fa-solid fa-bed"></i>${beds}${h.bathrooms ? ` · ${esc(h.bathrooms)} WC` : ''}</span>
        <span><i class="fa-regular fa-building"></i>${esc(TYPE_SHORT[h.type] || h.type)}${h.project ? ` · ${esc(h.project)}` : ''}</span>
      </div>
      <p class="apt-title" title="${esc(h.title)}">“${esc(h.title)}”</p>
    </div>`;
}

function renderSuggestions(r, s) {
  const blocks = r.suggestions.map((sug, i) => {
    const total = s.count > 1
      ? `Tổng <strong>${num(sug.total)} tỷ</strong>${r.budget != null ? ` / ${num(r.budget)} tỷ` : ''} · ${num(sug.area, 1)} m²`
      : `${num(sug.total)} tỷ · ${num(sug.area, 1)} m²`;
    return `<div class="sug-block">
        <div class="sug-head"><span class="sug-rank">Gợi ý ${i + 1}</span><span class="sug-total">${total}</span></div>
        <div class="apt-grid">${sug.homes.map(homeCard).join('')}</div>
      </div>`;
  }).join('');
  const few = r.suggestions.length < 3 ? ` (chỉ có ${r.suggestions.length} phương án khác nhau thoả hết yêu cầu)` : '';
  const again = s.exclude.length ? '<p class="text-xs muted">Các gợi ý này không dùng lại căn nào đã gợi ý trước đó.</p>' : '';
  const early = r.search.stopped_early
    ? `<p class="text-xs muted mt-2">Dữ liệu lớn nên mỗi lần tìm em dừng sau ${num(r.max_nodes, 0)} bước; đây là các phương án tốt nhất tìm được.</p>` : '';
  return `<p>Em có <strong>${r.suggestions.length} gợi ý</strong> thoả tất cả yêu cầu, xếp theo
      <strong>${PRIORITY[r.priority].label.toLowerCase()}</strong>${few}:</p>${again}${blocks}${early}`;
}

function renderNoSolution(r, s) {
  const people = Object.keys(r.steps.unary);
  const emptyUnary = people.filter(p => r.steps.unary[p] === 0);
  const emptyArc = people.filter(p => r.steps.unary[p] > 0 && r.steps.arc[p] === 0);
  let why;
  if (emptyUnary.length) {
    why = `<p>Lý do: <strong>không có căn nào</strong> hợp với yêu cầu riêng của ${emptyUnary.map(esc).join(', ')}.
      Anh/chị thử bỏ bớt hoặc nới lỏng một yêu cầu nhé.</p>`;
  } else if (emptyArc.length) {
    why = `<p>Lý do: mỗi người đều có căn hợp yêu cầu riêng, nhưng không có căn nào của ${emptyArc.map(esc).join(', ')}
      nằm <strong>${[...new Set(s.pairs.map((p, i) => levelWord(levelOf(s, i))))].join(' / ')}</strong> với người cần ở gần.</p>`;
  } else if (r.status === 'limit') {
    why = `<p>Dữ liệu lớn nên em dừng tìm sau ${num(r.max_nodes, 0)} bước mà chưa thấy phương án nào. Anh/chị thử nới lỏng yêu cầu nhé.</p>`;
  } else {
    const rules = [s.pairs.length ? 'ở gần nhau' : '', r.budget != null ? `tổng ngân sách ${num(r.budget)} tỷ` : '',
                   'không mua trùng căn'].filter(Boolean).join(', ');
    const few = people.filter(p => r.steps.final[p] <= 3);
    why = `<p>Mỗi người đều có căn hợp yêu cầu riêng, nhưng <strong>không tổ hợp nào</strong> thoả cùng lúc: ${rules}
      (xét ${num(r.max_candidates, 0)} căn tốt nhất mỗi người).</p>
      ${few.length ? `<p class="text-xs muted">Chỉ còn rất ít căn cho ${few.map(p => `${esc(p)} (${r.steps.final[p]})`).join(', ')}.</p>` : ''}`;
  }
  const again = s.exclude.length ? '<p class="text-xs muted">(Đang không dùng lại các căn đã gợi ý trước đó.)</p>' : '';
  return `<p>Rất tiếc, với các yêu cầu hiện tại em <strong>chưa tìm được</strong> phương án nào.</p>${again}${why}`;
}

function followUps() {
  const s = state();
  setReplies({
    mode: 'single', hint: 'Anh/chị muốn hỏi thêm gì?',
    options: [
      { label: 'Vì sao chọn gợi ý 1?', handler: 'explainWhy', icon: 'fa-circle-question' },
      { label: 'Thuật toán đã tìm như thế nào?', handler: 'explainHow', icon: 'fa-diagram-project' },
      { label: 'Xem thêm gợi ý khác', handler: 'more', icon: 'fa-shuffle' },
      { label: 'Đổi ưu tiên', handler: 'changePriority', icon: 'fa-ranking-star' },
      ...(s.count > 1 ? [{ label: 'Đổi ngân sách', handler: 'changeBudget', icon: 'fa-wallet' }] : []),
      { label: 'Tư vấn lại từ đầu', handler: 'restart', icon: 'fa-rotate-left' },
    ],
  });
}

function noSolutionFollowUps() {
  const s = state();
  const options = [];
  if (s.exclude.length) options.push({ label: 'Quay lại các gợi ý đầu', handler: 'resetExclude', primary: true });
  if (s.count > 1 && s.budget != null) options.push({ label: `Tăng ngân sách lên ${num(s.budget + 2)} tỷ`, handler: 'raiseBudget', icon: 'fa-wallet' });
  if (s.pairs.some((p, i) => levelOf(s, i) === 'street')) options.push({ label: 'Đổi “cùng phố” thành “cùng quận”', handler: 'toDistrict', icon: 'fa-map' });
  if (s.pairs.length) options.push({ label: 'Bỏ yêu cầu ở gần nhau', handler: 'dropPairs', icon: 'fa-link-slash' });
  options.push({ label: 'Thuật toán đã tìm như thế nào?', handler: 'explainHow', icon: 'fa-diagram-project' });
  options.push({ label: 'Tư vấn lại từ đầu', handler: 'restart', icon: 'fa-rotate-left' });
  setReplies({ mode: 'single', hint: 'Anh/chị muốn thử cách nào?', options });
}

function restoreFollowUps() {
  if (state().last?.status === 'solved') followUps(); else noSolutionFollowUps();
}

// ---------------------------------------------------------------------------
// GIẢI THÍCH
// ---------------------------------------------------------------------------
function check(ok, text) {
  return `<li class="${ok ? 'ok' : 'bad'}"><i class="fa-solid ${ok ? 'fa-check' : 'fa-xmark'}"></i>${text}</li>`;
}

async function explainWhy() {
  const r = state().last;
  const sug = r.suggestions[0];
  const byPerson = Object.fromEntries(sug.homes.map(h => [h.person, h]));
  const blocks = sug.homes.map(h => {
    const q = r.requirements[h.person];
    const items = [];
    if (q.districts) items.push(check(q.districts.includes(h.district), `Ở ${esc(h.district)} (trong khu vực đã chọn)`));
    if (q.types) items.push(check(q.types.includes(h.type), `Loại: ${esc(TYPE_SHORT[h.type])}`));
    if (q.max_price != null) items.push(check(h.price <= q.max_price, `Giá ${num(h.price)} tỷ ≤ ${num(q.max_price)} tỷ`));
    if (q.min_area != null) items.push(check(h.area >= q.min_area, `Diện tích ${num(h.area, 1)} m² ≥ ${num(q.min_area)} m²`));
    if (q.min_bedrooms != null) items.push(check(h.bedrooms >= q.min_bedrooms, `${h.bedrooms} phòng ngủ ≥ ${q.min_bedrooms}`));
    if (!items.length) items.push('<li class="muted"><i class="fa-solid fa-minus"></i>Không có yêu cầu riêng</li>');
    return `<div class="why-block">${personTag(h.person)}<ul class="check-list">${items.join('')}</ul></div>`;
  }).join('');
  const near = [
    ...r.same_district_pairs.map(([x, y]) => check(byPerson[x].district === byPerson[y].district,
      `${esc(x)} và ${esc(y)} cùng ở ${esc(byPerson[x].district)}`)),
    ...r.same_street_pairs.map(([x, y]) => check(byPerson[x].street === byPerson[y].street,
      `${esc(x)} và ${esc(y)} cùng ở phố ${esc(byPerson[x].street)}`)),
  ].join('');
  const ids = sug.homes.map(h => h.id);
  const global = [check(new Set(ids).size === ids.length, 'Không mua trùng căn (AllDiff)')];
  if (r.budget != null) global.unshift(check(sug.total <= r.budget, `Tổng ${num(sug.total)} tỷ ≤ ngân sách ${num(r.budget)} tỷ`));
  const p = PRIORITY[r.priority];
  await say(`
    <p><strong>1. Ràng buộc đơn</strong> — yêu cầu riêng của từng căn (Module 2):</p>
    <div class="why-grid">${blocks}</div>
    ${near ? `<p class="mt-3"><strong>2. Ràng buộc nhị phân</strong> — những người cần ở gần nhau:</p><ul class="check-list">${near}</ul>` : ''}
    ${sug.homes.length > 1 ? `<p class="mt-3"><strong>${near ? 3 : 2}. Ràng buộc toàn cục</strong>:</p><ul class="check-list">${global.join('')}</ul>` : ''}
    <p class="mt-3"><strong>Vì sao đứng đầu?</strong> Trong các phương án hợp lệ, đây là phương án có
      <strong>${p.note}</strong> mà thuật toán branch and bound tìm được (Module 5).</p>`);
  followUps();
}

async function explainHow() {
  const s = state();
  const r = s.last;
  busy = true;
  renderReplies();
  showTyping();
  let c;
  try {
    c = await callApi('/api/compare', requestBody(s));
  } catch (e) {
    busy = false;
    hideTyping();
    pushMessage('bot', `<p>Không gọi được bộ giải: ${esc(e.message)}.</p>`);
    return restoreFollowUps();
  }
  busy = false;
  hideTyping();

  const people = Object.keys(r.steps.unary);
  const stepRow = (label, sizes) => `<tr><td>${label}</td>${people.map(p => `<td>${num(sizes[p], 0)}</td>`).join('')}</tr>`;
  const stepTable = `<div class="table-wrap"><table class="req-table">
      <thead><tr><th>Bước</th>${people.map(p => `<th>${esc(p)}</th>`).join('')}</tr></thead>
      <tbody>
        ${stepRow(`Toàn bộ dữ liệu`, Object.fromEntries(people.map(p => [p, META.houses])))}
        ${stepRow('① Lọc yêu cầu riêng', r.steps.unary)}
        ${stepRow('② Arc consistency', r.steps.arc)}
        ${stepRow(`③ Giữ ${num(r.max_candidates, 0)} căn tốt nhất`, r.steps.final)}
      </tbody></table></div>`;
  const product = people.reduce((a, p) => a * r.steps.final[p], 1);

  const notes = [
    'Thử lần lượt mọi căn cho từng người, sai thì quay lui.',
    'Gán xong một căn thì xoá ngay các căn không còn hợp lệ của những người chưa gán.',
    'Chọn người “khó” nhất (ít căn hợp lệ nhất) để gán trước.',
    'Với mỗi người, thử trước căn “chừa đường” nhiều nhất cho người khác.',
  ];
  const maxNodes = Math.max(...c.runs.map(x => x.nodes), 1);
  const rows = c.runs.map((x, i) => {
    const w = Math.max(2, (Math.log10(x.nodes + 1) / Math.log10(maxNodes + 1)) * 100);
    const nodes = x.status === 'limit' ? `> ${num(c.node_limit, 0)}` : num(x.nodes, 0);
    return `<div class="run-row">
      <div class="run-name">${esc(x.name)}<span>${notes[i]}</span></div>
      <div class="run-bar"><div style="width:${w}%"></div></div>
      <div class="run-stats"><strong>${nodes}</strong> node · ${num(x.backtracks, 0)} quay lui · ${num(x.pruned, 0)} cắt tỉa · ${num(x.ms, 1)} ms</div>
    </div>`;
  }).join('');

  await say(`
    <p><strong>Bước 1 — Thu nhỏ miền giá trị</strong> trước khi tìm (số căn còn lại cho mỗi người):</p>
    ${stepTable}
    <p class="mt-1.5 text-xs muted">① Module 2 · ② Module 4: bỏ căn không có “hàng xóm” cùng phố/quận · ③ Module 3: xếp theo chi phí</p>
    ${people.length > 1 ? `<p class="mt-2">Còn lại khoảng <strong>${product.toLocaleString('vi-VN')}</strong> tổ hợp — vẫn quá nhiều để thử từng cái.</p>` : ''}
    <p class="mt-3"><strong>Bước 2 — Tìm lời giải hợp lệ đầu tiên</strong>, 4 lần với mức “thông minh” tăng dần (thanh dài = nhiều node, thang log):</p>
    <div class="run-list">${rows}</div>
    <p class="mt-3"><strong>Bước 3 — Branch and bound</strong> (Module 5): không dừng ở lời giải đầu tiên mà tìm phương án
      có <strong>${PRIORITY[r.priority].note}</strong>, cắt bỏ nhánh nào chắc chắn không tốt hơn. Lấy xong một gợi ý thì
      bỏ các căn của nó ra rồi tìm tiếp, để các gợi ý khác nhau. Tổng cộng: <strong>${num(r.search.nodes, 0)}</strong> node,
      ${num(r.search.ms, 0)} ms.</p>
    <p class="mt-2 text-xs muted">Thời gian (ms) thay đổi theo máy; số node, quay lui, cắt tỉa thì luôn giống nhau.</p>`);
  restoreFollowUps();
}

const ABOUT_CSP = `
  <p><strong>CSP</strong> (Constraint Satisfaction Problem — bài toán thoả mãn ràng buộc) gồm 3 phần:</p>
  <ul class="summary-list">
    <li><i class="fa-solid fa-users"></i><span><strong>Biến (X)</strong>: mỗi căn cần mua — ví dụ căn cho Bố mẹ, căn cho Ông bà.</span></li>
    <li><i class="fa-solid fa-building"></i><span><strong>Miền giá trị (D)</strong>: các căn nhà có thể chọn cho biến đó.</span></li>
    <li><i class="fa-solid fa-scale-balanced"></i><span><strong>Ràng buộc (C)</strong>: yêu cầu riêng (đơn), ở gần nhau (nhị phân), tổng ngân sách và không trùng căn (toàn cục).</span></li>
  </ul>
  <p>Thêm một <strong>hàm chi phí</strong> theo ưu tiên của khách, để xếp hạng các lời giải hợp lệ và đưa ra vài gợi ý tốt nhất.</p>
  <p>Nhóm em chia bộ giải thành 5 module: phát biểu bài toán, kiểm tra ràng buộc, heuristic,
    suy diễn (Forward Checking, Arc Consistency), và bộ giải (backtracking, branch and bound).</p>`;

function aboutData() {
  const top = META.districts.slice(0, 5).map(([d, n]) => `${esc(d)} (${num(n, 0)})`).join(', ');
  return `
    <p>Dữ liệu gồm <strong>${num(META.houses, 0)}</strong> tin rao bán nhà ở Hà Nội (tháng 6–12/2025), do nhóm
      tổng hợp và làm sạch từ bộ dữ liệu <em>Vietnam Real Estates</em> trên Kaggle (giấy phép CC BY-NC-SA 4.0).</p>
    <p>Nhiều tin nhất: ${top}.</p>
    <p class="text-xs muted">Giá là giá chào bán trên tin đăng. Khoảng 30% tin không ghi số phòng ngủ và 27% không ghi phố:
      nếu khách yêu cầu mục đó thì em bỏ qua các tin này cho an toàn.</p>`;
}

// ---------------------------------------------------------------------------
// XỬ LÝ CÂU TRẢ LỜI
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
    let name = value || `Căn ${s.idx + 1}`;
    const used = new Set(s.people.map(p => p.name));
    for (let k = 2; used.has(name); k++) name = `${value || 'Căn'} ${k}`;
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
  explainHow,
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
// PHIÊN TRÒ CHUYỆN & LỊCH SỬ
// ===========================================================================
function newSession() {
  const s = {
    id: 'session_' + Date.now(),
    title: 'Tư vấn mới',
    time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }),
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
  if (c && c.messages.length <= 2 && !c.state.count) {   // phiên đang trống thì dùng luôn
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
  renderReplies();
  renderHistory();
  scrollChatToBottom();
}

function renderHistory() {
  const box = document.getElementById('chat-history-list');
  const list = historyQuery ? sessions.filter(s => s.title.toLowerCase().includes(historyQuery)) : sessions;
  if (!list.length) {
    box.innerHTML = `<div class="px-3 py-6"><p class="text-[11.5px] muted">${
      historyQuery ? `Không có cuộc tư vấn nào khớp “${esc(historyQuery)}”.` : 'Chưa có cuộc tư vấn nào.'}</p></div>`;
    return;
  }
  box.innerHTML = '';
  list.forEach(s => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'side-chat history-item-appear' + (s.id === activeId ? ' is-active' : '');
    b.title = s.title;
    b.innerHTML = `<i class="fa-regular fa-message"></i><span>${esc(s.title)}</span><small>${esc(s.time)}</small>`;
    b.addEventListener('click', () => { openSession(s.id); closeSidebarOnMobile(); });
    box.appendChild(b);
  });
}

// Câu hỏi từ thanh bên: trả lời ngay trong cuộc trò chuyện, giữ nguyên khay câu trả lời
async function sideQuestion(question, html) {
  if (busy || typing) return;
  const keep = session().replies;
  session().replies = null;
  renderReplies();
  userSays(question);
  await say(html);
  session().replies = keep;
  renderReplies();
}

// ===========================================================================
// THANH BÊN (trên điện thoại là ngăn kéo trượt ra, có lớp nền mờ phía sau)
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

  const pill = document.getElementById('theme-toggle-btn');
  const sync = () => pill.setAttribute('aria-checked', document.documentElement.classList.contains('dark') ? 'true' : 'false');
  sync();
  pill.addEventListener('click', () => {
    const dark = document.documentElement.classList.toggle('dark');
    try { localStorage.setItem('theme', dark ? 'dark' : 'light'); } catch (e) {}
    sync();
  });
  document.getElementById('side-theme-toggle').addEventListener('click', () => pill.click());

  document.getElementById('history-search').addEventListener('input', e => {
    historyQuery = e.target.value.trim().toLowerCase();
    renderHistory();
  });
  document.getElementById('reply-input-form').addEventListener('submit', submitTyped);

  document.querySelectorAll('[data-action]').forEach(el => el.addEventListener('click', () => {
    if (busy || typing || !META) return;
    closeSidebarOnMobile();
    const a = el.dataset.action;
    if (a === 'new') startConversation();
    if (a === 'about-csp') sideQuestion('Bài toán CSP là gì?', ABOUT_CSP);
    if (a === 'about-data') sideQuestion('Dữ liệu lấy từ đâu?', aboutData());
  }));
}

document.addEventListener('DOMContentLoaded', async () => {
  initChrome();
  newSession();
  try {
    const res = await fetch('/api/meta');
    META = await res.json();
  } catch (e) {
    pushMessage('bot', `<p>Không kết nối được máy chủ. Hãy chạy <code>python3 web/server.py</code> rồi tải lại trang.</p>`);
    return;
  }
  greet();
});
