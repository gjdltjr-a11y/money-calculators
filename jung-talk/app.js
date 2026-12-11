/* 정부동산 사내 메신저 — app.js
 * 로컬(localStorage) 체험 모드 + Supabase 실시간 모드
 */
(() => {
'use strict';

/* ============================ 상수 ============================ */
const LS = {
  profile: 'jt.profile',
  channels: 'jt.channels',
  msgs: (id) => 'jt.msgs.' + id,
  read: 'jt.read',
  settings: 'jt.settings',
  seeded: 'jt.seeded',
  lock: 'jt.lock',
  last: 'jt.lastChannel',
  events: 'jt.events',
};

const DEFAULT_CHANNELS = [
  { id: 'notice',   name: '전체공지',   emoji: '📢', desc: '공지·필독' },
  { id: 'listing',  name: '매물공유',   emoji: '🏠', desc: '새 매물·가격 변경' },
  { id: 'field',    name: '임장·현장',  emoji: '🚶', desc: '임장·현장 사진' },
  { id: 'contract', name: '계약·일정',  emoji: '📅', desc: '계약·일정 공유' },
];

const SQL = `-- 정부동산 사내 메신저 · Supabase 초기 설정
-- Supabase Dashboard > SQL Editor 에 전체 붙여넣고 RUN 하세요.

create extension if not exists pgcrypto;

create table if not exists public.channels (
  id text primary key,
  name text not null,
  emoji text default '💬',
  description text,
  created_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  channel_id text not null references public.channels(id) on delete cascade,
  author text not null,
  role text,
  body text,
  kind text not null default 'text',
  payload jsonb,
  reply_to jsonb,
  pinned boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists messages_channel_created_idx
  on public.messages (channel_id, created_at desc);

create table if not exists public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  event_date date not null,
  start_time text,
  end_time text,
  category text not null default 'etc',
  owner text,
  memo text,
  created_at timestamptz not null default now()
);

create index if not exists calendar_events_date_idx
  on public.calendar_events (event_date);

alter table public.messages replica identity full;
alter table public.calendar_events replica identity full;

alter table public.channels enable row level security;
alter table public.messages enable row level security;
alter table public.calendar_events enable row level security;

drop policy if exists "jungtalk channels read"   on public.channels;
drop policy if exists "jungtalk channels write"  on public.channels;
drop policy if exists "jungtalk messages read"   on public.messages;
drop policy if exists "jungtalk messages write"  on public.messages;
drop policy if exists "jungtalk messages update" on public.messages;
drop policy if exists "jungtalk messages delete" on public.messages;
drop policy if exists "jungtalk cal read"   on public.calendar_events;
drop policy if exists "jungtalk cal write"  on public.calendar_events;
drop policy if exists "jungtalk cal update" on public.calendar_events;
drop policy if exists "jungtalk cal delete" on public.calendar_events;

create policy "jungtalk channels read"  on public.channels for select to anon, authenticated using (true);
create policy "jungtalk channels write" on public.channels for insert to anon, authenticated with check (true);
create policy "jungtalk messages read"  on public.messages for select to anon, authenticated using (true);
create policy "jungtalk messages write" on public.messages for insert to anon, authenticated with check (true);
create policy "jungtalk messages update" on public.messages for update to anon, authenticated using (true) with check (true);
create policy "jungtalk messages delete" on public.messages for delete to anon, authenticated using (true);
create policy "jungtalk cal read"   on public.calendar_events for select to anon, authenticated using (true);
create policy "jungtalk cal write"  on public.calendar_events for insert to anon, authenticated with check (true);
create policy "jungtalk cal update" on public.calendar_events for update to anon, authenticated using (true) with check (true);
create policy "jungtalk cal delete" on public.calendar_events for delete to anon, authenticated using (true);

insert into public.channels (id, name, emoji, description) values
  ('notice',   '전체공지',  '📢', '공지·필독'),
  ('listing',  '매물공유',  '🏠', '새 매물·가격 변경'),
  ('field',    '임장·현장', '🚶', '임장·현장 사진'),
  ('contract', '계약·일정', '📅', '계약·일정 공유')
on conflict (id) do nothing;

do $$ begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object then null; end $$;

do $$ begin
  alter publication supabase_realtime add table public.channels;
exception when duplicate_object then null; end $$;

do $$ begin
  alter publication supabase_realtime add table public.calendar_events;
exception when duplicate_object then null; end $$;

select '정부동산 메신저 설정 완료' as result;`;

/* ============================ 상태 ============================ */
const S = {
  profile: { name: '', role: '' },
  channels: [],
  messages: {},
  read: {},
  settings: { code: '1015', db: null },
  mode: 'local',            // 'local' | 'cloud'
  client: null,
  rt: null,
  activeId: null,
  replyTo: null,
  pendingPhoto: null,
  msgMenuTarget: null,
  deferredPrompt: null,
  bc: null,
  view: 'chat',             // 'chat' | 'calendar'
  calReturn: 'list',
  events: [],
  cal: null,                // {y, m, sel}
  editingEvent: null,
};

/* ============================ 유틸 ============================ */
const qs = (s, r = document) => r.querySelector(s);
const qsa = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s = '') => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  const b = new Uint8Array(16);
  if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b).map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};
const nowIso = () => new Date().toISOString();
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));

function readJSON(key, fallback) {
  try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); }
  catch (e) { return fallback; }
}
function writeJSON(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); return true; }
  catch (e) { toast('저장 공간이 부족합니다. 사진을 줄이거나 대화를 정리해 주세요.'); return false; }
}
function toast(msg, ms = 2200) {
  const el = qs('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { el.hidden = true; }, ms);
}
function initials(name = '') {
  const n = name.trim();
  if (!n) return '?';
  return n.replace(/\s+/g, '').slice(0, 2);
}
const AV_COLORS = [
  ['#e8f0fb', '#1b56a4'], ['#e6f5ee', '#0f8a5f'], ['#fdf1e2', '#b4650a'],
  ['#f3e8fd', '#7c3aed'], ['#fdecea', '#c0392b'], ['#e0f2fe', '#0369a1'],
];
function avatarStyle(name = '') {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 997;
  const [bg, fg] = AV_COLORS[h % AV_COLORS.length];
  return `background:${bg};color:${fg}`;
}
function timeLabel(iso) {
  const d = new Date(iso);
  return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false });
}
function dayKey(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}
function dayLabel(iso) {
  const d = new Date(iso);
  const t = new Date();
  const y = new Date(); y.setDate(t.getDate() - 1);
  if (dayKey(d.toISOString()) === dayKey(t.toISOString())) return '오늘';
  if (dayKey(d.toISOString()) === dayKey(y.toISOString())) return '어제';
  const wd = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()];
  const ymd = `${d.getMonth() + 1}월 ${d.getDate()}일 (${wd})`;
  return d.getFullYear() === t.getFullYear() ? ymd : `${d.getFullYear()}년 ${ymd}`;
}
function numFmt(v) {
  if (v == null || v === '') return '-';
  const n = String(v).replace(/[^\d]/g, '');
  if (!n) return String(v);
  return Number(n).toLocaleString('ko-KR');
}
const pad2 = (n) => String(n).padStart(2, '0');
const isoDate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
function parseISO(s) {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}
const CATS = {
  contract: { label: '계약', color: '#1b56a4' },
  balance: { label: '잔금', color: '#0f8a5f' },
  field: { label: '임장', color: '#d18a2c' },
  off: { label: '휴무', color: '#8b5cf6' },
  etc: { label: '기타', color: '#8a99ad' },
};

/* ============================ 저장 ============================ */
function loadLocal() {
  S.channels = readJSON(LS.channels, null);
  if (!Array.isArray(S.channels) || !S.channels.length) {
    S.channels = DEFAULT_CHANNELS.map(c => ({ ...c, createdAt: nowIso() }));
    writeJSON(LS.channels, S.channels);
  }
  S.messages = {};
  S.channels.forEach(c => { S.messages[c.id] = readJSON(LS.msgs(c.id), []) || []; });
  S.read = readJSON(LS.read, {}) || {};
  S.events = readJSON(LS.events, []) || [];
}

function saveEventsLocal() { writeJSON(LS.events, S.events); }

function saveChannelsLocal() { writeJSON(LS.channels, S.channels); }
function saveMsgsLocal(channelId) {
  const list = S.messages[channelId] || [];
  // 사진이 많아 한도를 넘으면 오래된 사진부터 용량을 줄이지 않고 안내만 한다.
  writeJSON(LS.msgs(channelId), list);
}

/* ============================ 프로필 ============================ */
function loadProfile() {
  const p = readJSON(LS.profile, { name: '', role: '' });
  S.profile = { name: (p && p.name) || '', role: (p && p.role) || '' };
  renderProfile();
}
function renderProfile() {
  qs('#meName').textContent = S.profile.name || '이름 설정';
  qs('#meRole').textContent = S.profile.role || '직책을 입력하세요';
  qs('#meAvatar').textContent = S.profile.name ? initials(S.profile.name) : '나';
  qs('#setName').value = S.profile.name || '';
  qs('#setRole').value = S.profile.role || '';
}
const isMine = (m) => !!S.profile.name && m.author === S.profile.name && (m.role || '') === (S.profile.role || '');

/* ============================ 잠금 ============================ */
function loadSettings() {
  const st = readJSON(LS.settings, null) || {};
  S.settings = {
    code: String(st.code || '1015'),
    db: st.db && st.db.url && st.db.key ? st.db : null,
  };
  qs('#dbUrl').value = S.settings.db ? S.settings.db.url : '';
  qs('#dbKey').value = S.settings.db ? S.settings.db.key : '';
  qs('#sqlPreview').textContent = SQL;
}
function saveSettings() { writeJSON(LS.settings, S.settings); }

function initLock() {
  const open = localStorage.getItem(LS.lock);
  if (open === 'open') {
    qs('#lockScreen').hidden = true;
    qs('#app').hidden = false;
    boot();
  } else {
    qs('#lockScreen').hidden = false;
    qs('#app').hidden = true;
    setTimeout(() => qs('#lockInput').focus(), 300);
  }
}
function tryUnlock() {
  const val = qs('#lockInput').value.trim();
  if (val === String(S.settings.code)) {
    localStorage.setItem(LS.lock, 'open');
    qs('#lockError').textContent = '';
    qs('#lockScreen').hidden = true;
    qs('#app').hidden = false;
    boot();
  } else {
    qs('#lockError').textContent = '코드가 맞지 않습니다.';
    qs('#lockInput').value = '';
    const card = qs('.lock-card');
    card.animate?.(
      [{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }],
      { duration: 220 },
    );
  }
}
function lockNow() {
  localStorage.setItem(LS.lock, 'closed');
  closeAllModals();
  qs('#app').hidden = true;
  qs('#lockScreen').hidden = false;
  qs('#lockInput').value = '';
  qs('#lockError').textContent = '';
}

/* ============================ 부팅 ============================ */
let booted = false;
async function boot() {
  loadProfile();
  qs('#modeBadge').textContent = '로컬';
  qs('#modeBadge').className = 'mode-badge local';
  qs('#modeTip').textContent = '로컬 체험 모드 · 이 기기에만 저장됩니다.';

  if (S.settings.db) {
    try {
      await connectCloud(S.settings.db, { silent: true });
    } catch (e) {
      console.warn('cloud connect failed', e);
      S.mode = 'local';
      S.client = null;
      setDbStatus('연결 실패: ' + shortErr(e) + ' — 로컬 모드로 열었습니다.', 'err');
      loadLocal();
    }
  } else {
    loadLocal();
  }

  seedIfNeeded();
  renderChannels();
  initCal();
  renderCalSide();
  renderCalendar();

  const fromUrl = new URLSearchParams(location.search).get('ch');
  const last = localStorage.getItem(LS.last);
  const target = fromUrl || last;
  if (target && S.channels.some(c => c.id === target)) openChannel(target, { push: false });
  else renderChat();

  if (new URLSearchParams(location.search).get('view') === 'cal') setView('calendar');

  if (!S.profile.name && !booted) {
    setTimeout(() => { if (!S.profile.name) openSettings(); }, 900);
  }
  booted = true;

  window.addEventListener('online', () => {
    if (S.mode === 'cloud' && S.rt && S.rt.state !== 'joined') reconnectCloud();
  });
}

/* ============================ 예시 데이터 ============================ */
function seedIfNeeded() {
  if (S.mode !== 'local') return;
  if (localStorage.getItem(LS.seeded)) return;
  const t = new Date();
  const at = (h, m) => { const d = new Date(t); d.setHours(h, m, 0, 0); return d.toISOString(); };
  const yesterday = (h, m) => { const d = new Date(t); d.setDate(d.getDate() - 1); d.setHours(h, m, 0, 0); return d.toISOString(); };

  const seed = {
    notice: [
      {
        id: uid(), channelId: 'notice', author: '관리자', role: '공지', kind: 'text', pinned: true,
        body: '12월 셋째 주 공지\n· 토요일 임장은 오전 10시 사무실 출발입니다.\n· 매물 등록할 때 현관·호실 비밀번호는 손님용 브리핑에 넣지 마세요.',
        replyTo: null, payload: null, createdAt: at(9, 2),
      },
      {
        id: uid(), channelId: 'notice', author: '김 실장', role: '팀장', kind: 'text', pinned: false,
        body: '네, 확인했습니다. 매물공유 채널에 이번 주 신규 3건 올려 두었습니다.',
        replyTo: null, payload: null, createdAt: at(9, 14),
      },
    ],
    listing: [
      {
        id: uid(), channelId: 'listing', author: '박 대리', role: '중개보조', kind: 'listing', pinned: false,
        body: '신림동 원룸 하나 올립니다. 바로 입주 가능합니다.',
        payload: { type: '원룸', deal: '월세', addr: '관악구 신림동 1234-5 ○○빌라 302호', deposit: '1000', rent: '55', fee: '5', memo: '즉시 입주 · 2층 · 주차 1대' },
        replyTo: null, createdAt: at(10, 5),
      },
      {
        id: uid(), channelId: 'listing', author: '김 실장', role: '팀장', kind: 'text', pinned: false,
        body: '보증금 1,000 이하 손님 두 분께 보냈습니다.',
        replyTo: null, payload: null, createdAt: at(10, 21),
      },
    ],
    field: [
      {
        id: uid(), channelId: 'field', author: '박 대리', role: '중개보조', kind: 'text', pinned: false,
        body: '오늘 봉천동 임장 다녀왔습니다. 3층 채광 좋고 누수 없습니다. 사진은 정리해서 올릴게요.',
        replyTo: null, payload: null, createdAt: yesterday(16, 40),
      },
    ],
    contract: [
      {
        id: uid(), channelId: 'contract', author: '김 실장', role: '팀장', kind: 'text', pinned: false,
        body: '내일 14:00 봉천동 계약 건 — 손님 13:40 도착 예정입니다. 계약서 2부 준비해 두겠습니다.',
        replyTo: null, payload: null, createdAt: yesterday(18, 12),
      },
    ],
  };

  Object.keys(seed).forEach(ch => {
    if (!S.messages[ch] || !S.messages[ch].length) {
      S.messages[ch] = seed[ch];
      saveMsgsLocal(ch);
    }
  });

  if (!S.events.length) {
    const d = (add) => { const x = new Date(t); x.setDate(x.getDate() + add); return isoDate(x); };
    S.events = [
      { id: uid(), title: '봉천동 계약', date: d(1), start: '14:00', end: '15:00', category: 'contract', owner: '김 실장', memo: '관악구 봉천동 ○○빌라 202호 · 계약서 2부', createdAt: nowIso() },
      { id: uid(), title: '신림동 잔금', date: d(3), start: '10:30', end: '', category: 'balance', owner: '허 대표', memo: '잔금 1,000만 · 등기 확인', createdAt: nowIso() },
      { id: uid(), title: '오후 임장', date: d(0), start: '15:00', end: '17:00', category: 'field', owner: '박 대리', memo: '관악구 원룸 3건 · 사진 촬영', createdAt: nowIso() },
      { id: uid(), title: '사무실 휴무', date: d(6), start: '', end: '', category: 'off', owner: '', memo: '일요일 정기 휴무', createdAt: nowIso() },
    ];
    saveEventsLocal();
  }
  localStorage.setItem(LS.seeded, '1');
}

/* ============================ 채널 ============================ */
function channelsSorted() {
  return S.channels.slice();
}
function renderChannels() {
  const q = (qs('#channelFilter').value || '').trim().toLowerCase();
  const list = qs('#channelList');
  const rows = channelsSorted().filter(c => !q || (c.name + ' ' + (c.desc || '')).toLowerCase().includes(q));
  list.innerHTML = rows.map(c => {
    const un = unreadCount(c.id);
    return `<button class="ch-item ${c.id === S.activeId ? 'on' : ''}" data-ch="${esc(c.id)}" title="${esc(c.name)}">
      <span class="ch-emoji">${esc(c.emoji || '💬')}</span>
      <span class="ch-body">
        <span class="ch-name">${esc(c.name)}</span>
        <span class="ch-desc">${esc(c.desc || '')}</span>
      </span>
      ${un ? `<span class="ch-count">${un > 99 ? '99+' : un}</span>` : ''}
    </button>`;
  }).join('') || '<div class="pin-empty">채널이 없습니다.</div>';
  updateChatSub();
}
function updateChatSub() {
  const ch = activeChannel();
  if (!ch) return;
  const n = (S.messages[ch.id] || []).length;
  qs('#chatSub').textContent = ch.desc ? `${ch.desc} · 메시지 ${n}개` : `메시지 ${n}개`;
}
function unreadCount(chId) {
  if (chId === S.activeId) return 0;
  const readAt = S.read[chId] ? new Date(S.read[chId]).getTime() : 0;
  return (S.messages[chId] || []).filter(m => !isMine(m) && new Date(m.createdAt).getTime() > readAt).length;
}
function markRead(chId) {
  if (!chId) return;
  S.read[chId] = nowIso();
  writeJSON(LS.read, S.read);
}
function openChannel(id, opts = {}) {
  const ch = S.channels.find(c => c.id === id);
  if (!ch) return;
  S.activeId = id;
  localStorage.setItem(LS.last, id);
  markRead(id);
  renderChannels();
  renderChat();
  scrollBottom(false);
  if (window.matchMedia('(max-width:860px)').matches) {
    qs('#app').classList.add('chat-open');
    if (opts.push !== false && history.state?.chat !== id) history.pushState({ chat: id }, '');
  }
  document.title = `#${ch.name} · 정부동산`;
}
function closeChannel() {
  qs('#app').classList.remove('chat-open');
  document.title = '정부동산 사내 메신저';
}
function createChannel(name, emoji, desc) {
  const id = 'ch-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const ch = { id, name, emoji: emoji || '💬', desc: desc || '', createdAt: nowIso() };
  S.channels.push(ch);
  S.messages[id] = [];
  if (S.mode === 'cloud' && S.client) {
    S.client.from('channels').insert({ id, name, emoji: ch.emoji, description: ch.desc })
      .then(({ error }) => { if (error) toast('채널 저장 실패: ' + shortErr(error)); });
  } else {
    saveChannelsLocal();
  }
  renderChannels();
  openChannel(id);
  toast(`#${name} 채널을 만들었습니다.`);
}

/* ============================ 채팅 화면 ============================ */
function activeChannel() { return S.channels.find(c => c.id === S.activeId) || null; }

function renderChat() {
  const ch = activeChannel();
  const empty = qs('#emptyState');
  const wrap = qs('#composerWrap');
  const msgs = qs('#messages');
  const pinBanner = qs('#pinBanner');

  if (!ch) {
    qs('#chatTitle').textContent = '채널을 선택하세요';
    qs('#chatSub').textContent = '왼쪽에서 채널을 고르면 대화가 열립니다';
    empty.hidden = false;
    wrap.hidden = true;
    msgs.innerHTML = '';
    pinBanner.hidden = true;
    return;
  }

  empty.hidden = true;
  wrap.hidden = false;
  qs('#chatTitle').textContent = `${ch.emoji || '💬'} ${ch.name}`;
  const list = S.messages[ch.id] || [];
  qs('#chatSub').textContent = ch.desc
    ? `${ch.desc} · 메시지 ${list.length}개`
    : `메시지 ${list.length}개`;

  renderPinned();
  renderMessages();
  renderReplyBar();
  renderAttachPreview();
  qs('#msgInput').placeholder = `${ch.name} 채널에 메시지 보내기`;
}

function renderPinned() {
  const ch = activeChannel();
  const banner = qs('#pinBanner');
  if (!ch) { banner.hidden = true; return; }
  const pinned = (S.messages[ch.id] || []).filter(m => m.pinned);
  if (!pinned.length) { banner.hidden = true; return; }
  const p = pinned[pinned.length - 1];
  banner.hidden = false;
  banner.innerHTML = `<span class="pin-ico">📌</span>
    <span class="pin-txt"><b>고정</b> · ${esc(p.author)} — ${esc(snippet(p))}</span>
    <span class="pin-open">전체 보기</span>`;
  banner.onclick = () => openPins();
}

function renderMessages() {
  const box = qs('#messages');
  const ch = activeChannel();
  if (!ch) { box.innerHTML = ''; return; }
  const keep = box.scrollTop;
  const list = (S.messages[ch.id] || []).slice().sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

  if (!list.length) {
    box.innerHTML = `<div class="empty-state" style="margin:auto">
      <img src="icons/icon-192.png" alt="" />
      <h2>#${esc(ch.name)}</h2>
      <p>아직 메시지가 없습니다. 첫 메시지를 남겨 보세요.</p>
    </div>`;
    return;
  }

  let html = '';
  let lastDay = '';
  let prev = null;
  for (const m of list) {
    const dk = dayKey(m.createdAt);
    if (dk !== lastDay) {
      html += `<div class="day-sep">${dayLabel(m.createdAt)}</div>`;
      lastDay = dk;
      prev = null;
    }
    const grouped = !!prev
      && prev.author === m.author && (prev.role || '') === (m.role || '')
      && (new Date(m.createdAt) - new Date(prev.createdAt)) < 5 * 60 * 1000
      && !m.replyTo;
    html += msgHtml(m, grouped);
    prev = m;
  }
  box.innerHTML = html;
  if (keep > 0) box.scrollTop = keep;
}

function snippet(m) {
  if (m.kind === 'listing' && m.payload) {
    const p = m.payload;
    return `[매물] ${p.addr || ''} ${p.deal || ''} ${numFmt(p.deposit)}/${numFmt(p.rent)}`;
  }
  if (m.kind === 'image') return m.body ? `사진 · ${m.body}` : '사진';
  return (m.body || '').replace(/\n/g, ' ');
}

function msgHtml(m, grouped) {
  const mine = isMine(m);
  const av = `<span class="avatar" style="${avatarStyle(m.author)}">${esc(initials(m.author))}</span>`;
  const head = grouped ? '' : `<div class="msg-head">
      <span class="msg-author">${esc(m.author)}</span>
      ${m.role ? `<span class="msg-role">${esc(m.role)}</span>` : ''}
      <span class="msg-time">${timeLabel(m.createdAt)}</span>
    </div>`;
  const quote = m.replyTo
    ? `<div class="msg-quote" data-jump="${esc(m.replyTo.id || '')}">
         <span class="q-who">${esc(m.replyTo.author || '')}</span>
         <span class="q-txt">${esc(m.replyTo.text || '')}</span>
       </div>` : '';
  const body = m.body ? `<div class="msg-body">${linkify(esc(m.body))}</div>` : '';
  const extra = m.kind === 'listing' ? listingCardHtml(m.payload || {})
    : m.kind === 'image' && m.payload?.src ? photoHtml(m.payload.src) : '';
  const actions = `<div class="msg-actions">
      <button data-act="reply" title="답장">↩</button>
      <button data-act="pin" title="${m.pinned ? '고정 해제' : '고정'}">${m.pinned ? '📍' : '📌'}</button>
      <button data-act="more" title="더보기">⋯</button>
    </div>`;
  const time = grouped ? `<span class="msg-time inline-time">${timeLabel(m.createdAt)}</span>` : '';
  return `<div class="msg ${mine ? 'own' : ''} ${m.pinned ? 'pinned' : ''} ${m.pending ? 'pending' : ''}" id="m-${esc(m.id)}" data-id="${esc(m.id)}">
      ${mine ? '' : av}
      <div class="msg-main">
        ${head}
        ${quote}
        ${body}
        ${extra}
        ${time}
      </div>
      ${actions}
    </div>`;
}

function listingCardHtml(p) {
  const price = p.deal === '전세' || p.deal === '매매'
    ? `${numFmt(p.deposit)}`
    : `${numFmt(p.deposit)} / ${numFmt(p.rent)}`;
  return `<div class="listing-card">
    <div class="listing-top">
      <span class="listing-badge">${esc(p.type || '매물')}</span>
      <span class="listing-deal">${esc(p.deal || '')}</span>
      <span class="listing-price">${esc(price)}</span>
    </div>
    <div class="listing-body">
      <div class="listing-addr">${esc(p.addr || '주소 미입력')}</div>
      <div class="listing-figs">
        <div>보증금<b>${numFmt(p.deposit)}만</b></div>
        <div>월세<b>${numFmt(p.rent)}만</b></div>
        ${p.fee ? `<div>관리비<b>${numFmt(p.fee)}만</b></div>` : ''}
      </div>
      ${p.memo ? `<div class="listing-memo">${esc(p.memo)}</div>` : ''}
    </div>
    <div class="listing-foot">
      <button type="button" class="btn btn-soft" data-act="copyListing">매물 문구 복사</button>
    </div>
  </div>`;
}
function photoHtml(src) {
  return `<div class="msg-photo"><img src="${esc(src)}" alt="사진" loading="lazy" data-act="photo" /></div>`;
}
function linkify(text) {
  return text.replace(/(https?:\/\/[^\s<]+)/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
}

function scrollBottom(smooth = true) {
  const box = qs('#messages');
  requestAnimationFrame(() => {
    box.scrollTo({ top: box.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  });
}
function nearBottom() {
  const box = qs('#messages');
  return box.scrollHeight - box.scrollTop - box.clientHeight < 120;
}

/* ============================ 메시지 전송 ============================ */
function messageText(m) {
  if (m.kind === 'listing' && m.payload) {
    const p = m.payload;
    return `[매물] ${p.type || ''} · ${p.deal || ''}\n${p.addr || ''}\n보증금 ${numFmt(p.deposit)} / 월세 ${numFmt(p.rent)}${p.fee ? ` / 관리비 ${numFmt(p.fee)}` : ''}${p.memo ? `\n${p.memo}` : ''}`;
  }
  if (m.kind === 'image') return m.body ? `[사진] ${m.body}` : '[사진]';
  return m.body || '';
}

async function sendMessage(msg) {
  const ch = activeChannel();
  if (!ch) return;
  if (!S.profile.name) {
    toast('먼저 설정에서 이름을 정해 주세요.');
    openSettings();
    return;
  }
  const full = {
    id: msg.id || uid(),
    channelId: ch.id,
    author: S.profile.name,
    role: S.profile.role || '',
    body: msg.body || '',
    kind: msg.kind || 'text',
    payload: msg.payload || null,
    replyTo: msg.replyTo || null,
    pinned: false,
    createdAt: nowIso(),
  };

  if (!S.messages[ch.id]) S.messages[ch.id] = [];
  const willStick = nearBottom();
  S.messages[ch.id].push({ ...full, pending: true });
  renderMessages();
  if (willStick) scrollBottom();

  if (S.mode === 'cloud' && S.client) {
    const { error } = await S.client.from('messages').insert(msgToRow(full));
    if (error) {
      const local = (S.messages[ch.id] || []).find(x => x.id === full.id);
      if (local) local.pending = false;
      renderMessages();
      toast('전송 실패: ' + shortErr(error));
      return;
    }
    replaceMsg({ ...full });
  } else {
    const local = (S.messages[ch.id] || []).find(x => x.id === full.id);
    if (local) delete local.pending;
    saveMsgsLocal(ch.id);
    renderMessages();
    markRead(ch.id);
    S.bc?.postMessage({ type: 'msg', channelId: ch.id, msg: full });
  }
  renderChannels();
}

function replaceMsg(m) {
  const list = S.messages[m.channelId];
  if (!list) return;
  const i = list.findIndex(x => x.id === m.id);
  if (i >= 0) list[i] = { ...list[i], ...m, pending: false };
  else list.push(m);
  renderMessages();
  renderChannels();
}

function replyToObject(m) {
  return { id: m.id, author: m.author, text: snippet(m).slice(0, 120) };
}

/* ============================ Supabase ============================ */
function msgToRow(m) {
  return {
    id: m.id, channel_id: m.channelId, author: m.author, role: m.role || '',
    body: m.body || '', kind: m.kind || 'text', payload: m.payload || null,
    reply_to: m.replyTo || null, pinned: !!m.pinned, created_at: m.createdAt,
  };
}
function rowToMsg(r) {
  return {
    id: r.id, channelId: r.channel_id, author: r.author, role: r.role || '',
    body: r.body || '', kind: r.kind || 'text', payload: r.payload || null,
    replyTo: r.reply_to || null, pinned: !!r.pinned, createdAt: r.created_at,
  };
}
function shortErr(e) {
  const s = (e && (e.message || e.error_description || e.hint)) || String(e || '');
  return s.length > 140 ? s.slice(0, 140) + '…' : s;
}

async function connectCloud(db, opts = {}) {
  if (!window.supabase || !window.supabase.createClient) throw new Error('Supabase 라이브러리 로드 실패');
  const client = window.supabase.createClient(db.url, db.key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { error: chErr } = await client.from('channels').select('id').limit(1);
  if (chErr) throw new Error(hErr(chErr));

  S.client = client;
  S.mode = 'cloud';

  // 채널
  const { data: chRows, error: chErr2 } = await client.from('channels').select('*').order('created_at');
  if (chErr2) throw new Error(hErr(chErr2));
  if (!chRows || !chRows.length) {
    await client.from('channels').insert(DEFAULT_CHANNELS.map(c => ({ id: c.id, name: c.name, emoji: c.emoji, description: c.desc })));
    S.channels = DEFAULT_CHANNELS.map(c => ({ ...c, createdAt: nowIso() }));
  } else {
    S.channels = chRows.map(r => ({ id: r.id, name: r.name, emoji: r.emoji || '💬', desc: r.description || '', createdAt: r.created_at }));
  }

  // 최근 메시지
  const { data: rows, error: mErr } = await client.from('messages').select('*')
    .order('created_at', { ascending: false }).limit(600);
  if (mErr) throw new Error(hErr(mErr));
  S.messages = {};
  S.channels.forEach(c => { S.messages[c.id] = []; });
  (rows || []).reverse().forEach(r => {
    const m = rowToMsg(r);
    if (!S.messages[m.channelId]) S.messages[m.channelId] = [];
    S.messages[m.channelId].push(m);
  });

  // 공용 캘린더 일정 (테이블이 아직 없으면 메신저만 연결)
  try {
    const { data: evRows, error: evErr } = await client.from('calendar_events')
      .select('*').order('event_date', { ascending: true });
    if (evErr) throw evErr;
    S.events = (evRows || []).map(rowToEvent);
  } catch (evErr) {
    console.warn('calendar load failed', evErr);
    S.events = [];
    if (!opts.silent) toast('캘린더 표가 없습니다. 설정의 SQL을 다시 실행해 주세요.', 3200);
  }

  subscribeRealtime();
  updateModeUI();
  renderChannels();
  initCal();
  renderCalSide();
  renderCalendar();
  if (S.activeId) renderChat();

  if (!opts.silent) toast('실시간 DB에 연결했습니다. 이제 직원들과 대화가 공유됩니다.', 3200);
  return true;
}

function hErr(e) {
  const msg = (e && (e.message || e.details || e.hint)) || String(e);
  if (/relation .* does not exist|Could not find the table/i.test(msg)) {
    return '테이블이 없습니다. 설정의 SQL을 Supabase SQL Editor에서 먼저 실행해 주세요.';
  }
  if (/Invalid API key|JWT/i.test(msg)) return 'anon key가 올바르지 않습니다.';
  if (/Failed to fetch|NetworkError/i.test(msg)) return '네트워크 또는 URL을 확인해 주세요.';
  return msg;
}

function subscribeRealtime() {
  if (S.rt && S.client) { try { S.client.removeChannel(S.rt); } catch (e) {} }
  const ch = S.client.channel('jungtalk-rt')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (p) => onRemoteInsert(p.new))
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages' }, (p) => onRemoteUpdate(p.new))
    .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' }, (p) => onRemoteDelete(p.old))
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'channels' }, (p) => onRemoteChannel(p.new))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'calendar_events' }, (p) => onRemoteEvent(p))
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') setDbStatus('실시간 연결됨 — 대화가 모든 직원 기기에 바로 표시됩니다.', 'on');
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setDbStatus('실시간 연결이 끊겼습니다. 새로고침하면 다시 연결됩니다.', 'err');
    });
  S.rt = ch;
}

function onRemoteInsert(row) {
  const m = rowToMsg(row);
  if (!S.messages[m.channelId]) {
    S.messages[m.channelId] = [];
    if (!S.channels.some(c => c.id === m.channelId)) {
      S.channels.push({ id: m.channelId, name: m.channelId, emoji: '💬', desc: '' });
    }
  }
  const list = S.messages[m.channelId];
  const i = list.findIndex(x => x.id === m.id);
  if (i >= 0) list[i] = m; else list.push(m);
  list.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

  if (m.channelId === S.activeId) {
    const stick = nearBottom();
    renderMessages();
    if (stick || isMine(m)) scrollBottom();
    markRead(S.activeId);
  } else if (!isMine(m)) {
    toast(`${m.author}: ${snippet(m).slice(0, 40)}`, 2600);
  }
  renderChannels();
}

function onRemoteUpdate(row) {
  const m = rowToMsg(row);
  const list = S.messages[m.channelId];
  if (!list) return;
  const i = list.findIndex(x => x.id === m.id);
  if (i >= 0) list[i] = m;
  if (m.channelId === S.activeId) { renderMessages(); renderPinned(); }
  renderChannels();
}

function onRemoteDelete(old) {
  const list = S.messages[old.channel_id];
  if (!list) return;
  const i = list.findIndex(x => x.id === old.id);
  if (i >= 0) list.splice(i, 1);
  if (old.channel_id === S.activeId) { renderMessages(); renderPinned(); }
}

function onRemoteChannel(row) {
  if (S.channels.some(c => c.id === row.id)) return;
  S.channels.push({ id: row.id, name: row.name, emoji: row.emoji || '💬', desc: row.description || '', createdAt: row.created_at });
  if (!S.messages[row.id]) S.messages[row.id] = [];
  renderChannels();
  toast(`새 채널 #${row.name}이(가) 추가되었습니다.`);
}

async function reconnectCloud() {
  if (!S.settings.db) return;
  try { subscribeRealtime(); setDbStatus('실시간 연결됨', 'on'); } catch (e) {}
}

function updateModeUI() {
  const cloud = S.mode === 'cloud';
  qs('#modeBadge').textContent = cloud ? '실시간' : '로컬';
  qs('#modeBadge').className = 'mode-badge ' + (cloud ? 'cloud' : 'local');
  qs('#modeTip').textContent = cloud
    ? '실시간 DB 연결됨 · 직원 모두와 대화가 공유됩니다.'
    : '로컬 체험 모드 · 이 기기에만 저장됩니다.';
  if (cloud && S.settings.db) {
    setDbStatus(`연결됨: ${S.settings.db.url.replace(/^https?:\/\//, '')}`, 'on');
  } else if (!S.settings.db) {
    setDbStatus('현재: 로컬 체험 모드 — 이 브라우저에만 저장됩니다.', '');
  }
}
function setDbStatus(text, kind) {
  const el = qs('#dbStatus');
  el.textContent = text;
  el.className = 'db-status' + (kind === 'on' ? ' on' : kind === 'err' ? ' err' : '');
}

/* ============================ 고정 ============================ */
async function togglePin(id) {
  const ch = activeChannel();
  const m = (S.messages[ch.id] || []).find(x => x.id === id);
  if (!m) return;
  const next = !m.pinned;
  m.pinned = next;
  if (S.mode === 'cloud' && S.client) {
    const { error } = await S.client.from('messages').update({ pinned: next }).eq('id', id);
    if (error) { m.pinned = !next; toast('고정 변경 실패: ' + shortErr(error)); return; }
  } else {
    saveMsgsLocal(ch.id);
  }
  renderMessages();
  renderPinned();
  toast(next ? '채널 위에 고정했습니다.' : '고정을 해제했습니다.');
}

function openPins() {
  const ch = activeChannel();
  if (!ch) return;
  const pinned = (S.messages[ch.id] || []).filter(m => m.pinned)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  qs('#pinTitle').textContent = `고정 메시지 · ${ch.name}`;
  const box = qs('#pinList');
  box.innerHTML = pinned.length ? pinned.map(m => `
    <div class="pin-item">
      <div class="pi-head"><b>${esc(m.author)}</b><span>${dayLabel(m.createdAt)} ${timeLabel(m.createdAt)}</span></div>
      <div class="pi-body">${esc(messageText(m))}</div>
      <div class="pi-actions">
        <button class="btn btn-sm" data-pin-jump="${esc(m.id)}">보기</button>
        <button class="btn btn-sm" data-pin-off="${esc(m.id)}">고정 해제</button>
      </div>
    </div>`).join('') : '<div class="pin-empty">고정된 메시지가 없습니다.<br />메시지의 📌 버튼으로 공지를 고정해 두세요.</div>';
  qs('#pinModal').hidden = false;
}

/* ============================ 삭제/복사 ============================ */
async function deleteMsg(id) {
  const ch = activeChannel();
  const list = S.messages[ch.id] || [];
  const m = list.find(x => x.id === id);
  if (!m) return;
  if (!confirm('이 메시지를 삭제할까요? 삭제하면 되돌릴 수 없습니다.')) return;
  const i = list.indexOf(m);
  list.splice(i, 1);
  renderMessages(); renderPinned(); renderChannels();
  if (S.mode === 'cloud' && S.client) {
    const { error } = await S.client.from('messages').delete().eq('id', id);
    if (error) toast('삭제 실패: ' + shortErr(error));
  } else {
    saveMsgsLocal(ch.id);
  }
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('복사했습니다.');
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('복사했습니다.'); } catch (_) { toast('복사하지 못했습니다.'); }
    ta.remove();
  }
}

/* ============================ 캘린더 ============================ */
function rowToEvent(r) {
  return {
    id: r.id, title: r.title, date: r.event_date, start: r.start_time || '', end: r.end_time || '',
    category: r.category || 'etc', owner: r.owner || '', memo: r.memo || '', createdAt: r.created_at,
  };
}
function eventToRow(e) {
  return {
    id: e.id, title: e.title, event_date: e.date, start_time: e.start || null, end_time: e.end || null,
    category: e.category || 'etc', owner: e.owner || '', memo: e.memo || '', created_at: e.createdAt,
  };
}
function initCal() {
  if (S.cal) return;
  const t = new Date();
  S.cal = { y: t.getFullYear(), m: t.getMonth(), sel: isoDate(t) };
}
function setView(v) {
  const app = qs('#app');
  if (v === 'calendar') {
    S.calReturn = app.classList.contains('chat-open') ? 'chat' : 'list';
  }
  S.view = v;
  app.classList.toggle('view-calendar', v === 'calendar');
  qs('#tabChat').classList.toggle('on', v === 'chat');
  qs('#tabCal').classList.toggle('on', v === 'calendar');
  qs('#chatSide').hidden = v !== 'chat';
  qs('#calSide').hidden = v !== 'calendar';
  if (v === 'calendar') {
    initCal();
    renderCalendar();
    renderCalSide();
    document.title = '공용 캘린더 · 정부동산';
    if (window.matchMedia('(max-width:860px)').matches && !history.state?.cal) {
      history.pushState({ cal: 1 }, '');
    }
  } else {
    if (!(S.calReturn === 'chat' && activeChannel())) app.classList.remove('chat-open');
    document.title = activeChannel() ? `#${activeChannel().name} · 정부동산` : '정부동산 사내 메신저';
  }
}

function eventsOn(dateStr) {
  return S.events.filter(e => e.date === dateStr)
    .sort((a, b) => (a.start || '99:99') < (b.start || '99:99') ? -1 : 1);
}
function monthEvents(y, m) {
  const prefix = `${y}-${pad2(m + 1)}`;
  return S.events.filter(e => (e.date || '').startsWith(prefix));
}

function renderCalSide() {
  initCal();
  const list = monthEvents(S.cal.y, S.cal.m);
  qs('#calLegend').innerHTML = Object.keys(CATS).map(k => {
    const n = list.filter(e => e.category === k).length;
    return `<div><span class="dot" style="background:${CATS[k].color}"></span>${CATS[k].label}<b>${n}</b></div>`;
  }).join('');

  const today = isoDate(new Date());
  const upcoming = S.events.filter(e => e.date >= today)
    .sort((a, b) => (a.date + (a.start || '99:99')) < (b.date + (b.start || '99:99')) ? -1 : 1)
    .slice(0, 8);
  const box = qs('#calUpcoming');
  box.innerHTML = upcoming.length ? upcoming.map(e => {
    const d = parseISO(e.date);
    return `<button class="up-item" data-up="${esc(e.id)}">
      <span class="up-date">${d.getMonth() + 1}/${d.getDate()}<br />${esc(e.start ? e.start.slice(0, 5) : '종일')}</span>
      <span class="up-body">
        <span class="up-title">${esc(e.title)}</span>
        <span class="up-meta">${esc(CATS[e.category]?.label || '기타')}${e.owner ? ' · ' + esc(e.owner) : ''}</span>
      </span>
    </button>`;
  }).join('') : '<div class="cal-empty">예정된 일정이 없습니다.</div>';
}

function renderCalendar() {
  initCal();
  const { y, m, sel } = S.cal;
  const first = new Date(y, m, 1);
  const startOffset = first.getDay();
  const start = new Date(y, m, 1 - startOffset);
  const today = isoDate(new Date());
  const mCount = monthEvents(y, m).length;
  qs('#calTitle').textContent = `${y}년 ${m + 1}월`;
  qs('#calSub').textContent = mCount ? `일정 ${mCount}건` : '일정 없음';

  const limit = window.matchMedia('(max-width:860px)').matches ? 2 : 3;
  const wds = ['일', '월', '화', '수', '목', '금', '토'];
  let html = wds.map((w, i) => `<div class="cal-wd ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${w}</div>`).join('');

  for (let i = 0; i < 42; i++) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const ds = isoDate(d);
    const other = d.getMonth() !== m;
    const cls = [
      'cal-cell',
      other ? 'other' : '',
      ds === today ? 'today' : '',
      ds === sel ? 'sel' : '',
      d.getDay() === 0 ? 'sun' : d.getDay() === 6 ? 'sat' : '',
    ].filter(Boolean).join(' ');
    const evs = eventsOn(ds);
    const chips = evs.slice(0, limit).map(e =>
      `<div class="ev-chip" data-cat="${esc(e.category)}" data-ev="${esc(e.id)}"><span class="chip-t">${e.start ? esc(e.start.slice(0, 5)) + ' ' : ''}</span><span>${esc(e.title)}</span></div>`
    ).join('');
    const more = evs.length > limit ? `<div class="ev-more">+${evs.length - limit}</div>` : '';
    html += `<div class="${cls}" data-date="${ds}">
      <div class="cal-top"><span class="cal-num">${d.getDate()}</span></div>
      ${chips}${more}
    </div>`;
  }
  qs('#calGrid').innerHTML = html;
  renderDayPanel();
}

function renderDayPanel() {
  initCal();
  const d = parseISO(S.cal.sel);
  const wd = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()];
  const isToday = S.cal.sel === isoDate(new Date());
  qs('#calDayTitle').textContent = `${d.getMonth() + 1}월 ${d.getDate()}일 (${wd})${isToday ? ' · 오늘' : ''}`;
  const evs = eventsOn(S.cal.sel);
  const box = qs('#calDayList');
  if (!evs.length) {
    box.innerHTML = '<div class="cal-empty">이 날은 일정이 없습니다. 아래 버튼으로 추가해 보세요.</div>';
    return;
  }
  box.innerHTML = evs.map(e => {
    const time = e.start ? `${esc(e.start.slice(0, 5))}${e.end ? '~' + esc(e.end.slice(0, 5)) : ''}` : '종일';
    return `<div class="ev-row" data-cat="${esc(e.category)}" data-ev="${esc(e.id)}">
      <div class="ev-time">${time}</div>
      <div class="ev-main">
        <div class="ev-title">${esc(e.title)}</div>
        <div class="ev-meta">
          <span>${esc(CATS[e.category]?.label || '기타')}</span>
          ${e.owner ? `<span>담당 ${esc(e.owner)}</span>` : ''}
        </div>
        ${e.memo ? `<div class="ev-memo">${esc(e.memo)}</div>` : ''}
      </div>
    </div>`;
  }).join('');
}

function openEventModal(ev, dateStr) {
  initCal();
  S.editingEvent = ev ? ev.id : null;
  qs('#evHead').textContent = ev ? '일정 수정' : '일정 등록';
  qs('#evTitle').value = ev ? ev.title : '';
  qs('#evDate').value = (ev && ev.date) || dateStr || S.cal.sel;
  qs('#evStart').value = ev ? ev.start || '' : '';
  qs('#evEnd').value = ev ? ev.end || '' : '';
  qs('#evCategory').value = ev ? ev.category : 'contract';
  qs('#evOwner').value = ev ? ev.owner || '' : (S.profile.name || '');
  qs('#evMemo').value = ev ? ev.memo || '' : '';
  qs('#btnDeleteEvent').hidden = !ev;
  qs('#eventModal').hidden = false;
  setTimeout(() => qs('#evTitle').focus(), 80);
}

async function saveEvent() {
  const title = qs('#evTitle').value.trim();
  const date = qs('#evDate').value;
  if (!title) { toast('일정 제목을 입력해 주세요.'); return; }
  if (!date) { toast('날짜를 골라 주세요.'); return; }
  const data = {
    title, date, start: qs('#evStart').value, end: qs('#evEnd').value,
    category: qs('#evCategory').value, owner: qs('#evOwner').value.trim(), memo: qs('#evMemo').value.trim(),
  };

  if (S.editingEvent) {
    const ev = S.events.find(e => e.id === S.editingEvent);
    if (!ev) { qs('#eventModal').hidden = true; return; }
    Object.assign(ev, data);
    if (S.mode === 'cloud' && S.client) {
      const { error } = await S.client.from('calendar_events').update(eventToRow(ev)).eq('id', ev.id);
      if (error) { toast('저장 실패: ' + shortErr(error)); return; }
    } else { saveEventsLocal(); broadcastEvents(); }
    S.cal.sel = ev.date;
    if (parseISO(ev.date).getMonth() !== S.cal.m) { const d = parseISO(ev.date); S.cal.y = d.getFullYear(); S.cal.m = d.getMonth(); }
    qs('#eventModal').hidden = true;
    renderCalendar(); renderCalSide();
    toast('일정을 수정했습니다.');
  } else {
    const ev = { ...data, id: uid(), createdAt: nowIso() };
    S.events.push(ev);
    if (S.mode === 'cloud' && S.client) {
      const { error } = await S.client.from('calendar_events').insert(eventToRow(ev));
      if (error) {
        S.events = S.events.filter(x => x.id !== ev.id);
        toast('저장 실패: ' + shortErr(error)); return;
      }
    } else { saveEventsLocal(); broadcastEvents(); }
    S.cal.sel = ev.date;
    const d = parseISO(ev.date); S.cal.y = d.getFullYear(); S.cal.m = d.getMonth();
    qs('#eventModal').hidden = true;
    renderCalendar(); renderCalSide();
    toast('일정을 등록했습니다.');
  }
  S.editingEvent = null;
}

async function deleteEvent() {
  const ev = S.events.find(e => e.id === S.editingEvent);
  if (!ev) return;
  if (!confirm(`"${ev.title}" 일정을 삭제할까요?`)) return;
  S.events = S.events.filter(e => e.id !== ev.id);
  if (S.mode === 'cloud' && S.client) {
    const { error } = await S.client.from('calendar_events').delete().eq('id', ev.id);
    if (error) toast('삭제 실패: ' + shortErr(error));
  } else { saveEventsLocal(); broadcastEvents(); }
  qs('#eventModal').hidden = true;
  S.editingEvent = null;
  renderCalendar(); renderCalSide();
  toast('일정을 삭제했습니다.');
}

function broadcastEvents() {
  if (S.mode !== 'cloud') S.bc?.postMessage({ type: 'events' });
}

function onRemoteEvent(p) {
  if (p.eventType === 'DELETE') {
    S.events = S.events.filter(e => e.id !== p.old.id);
  } else {
    const e = rowToEvent(p.new);
    const i = S.events.findIndex(x => x.id === e.id);
    if (i >= 0) S.events[i] = e; else S.events.push(e);
  }
  renderCalendar(); renderCalSide();
}

function jumpToEvent(id) {
  const e = S.events.find(x => x.id === id);
  if (!e) return;
  const d = parseISO(e.date);
  S.cal = { y: d.getFullYear(), m: d.getMonth(), sel: e.date };
  setView('calendar');
  renderCalendar();
  const el = document.querySelector(`.ev-row[data-ev="${id}"]`);
  el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/* ============================ 화면 이벤트 ============================ */
function bindEvents() {
  /* 잠금 */
  qs('#lockForm').addEventListener('submit', (e) => { e.preventDefault(); tryUnlock(); });
  qs('#keypad').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-key]');
    if (!b) return;
    const k = b.dataset.key;
    const inp = qs('#lockInput');
    if (k === 'clear') inp.value = '';
    else if (inp.value.length < 8) inp.value += k;
    qs('#lockError').textContent = '';
    if (inp.value.length >= 4 && inp.value === S.settings.code) setTimeout(tryUnlock, 120);
  });

  /* 채널 */
  qs('#channelList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-ch]');
    if (b) openChannel(b.dataset.ch);
  });
  qs('#channelFilter').addEventListener('input', renderChannels);
  qs('#btnNewChannel').addEventListener('click', () => {
    qs('#chName').value = ''; qs('#chDesc').value = '';
    qsa('#chEmojiRow button').forEach((b, i) => b.classList.toggle('on', i === 0));
    qs('#channelModal').hidden = false;
    setTimeout(() => qs('#chName').focus(), 60);
  });
  qs('#chEmojiRow').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-emoji]');
    if (!b) return;
    qsa('#chEmojiRow button').forEach(x => x.classList.remove('on'));
    b.classList.add('on');
  });
  qs('#btnCreateChannel').addEventListener('click', () => {
    const name = qs('#chName').value.trim();
    if (!name) { toast('채널 이름을 입력해 주세요.'); return; }
    if (S.channels.some(c => c.name === name)) { toast('같은 이름의 채널이 있습니다.'); return; }
    const emoji = qs('#chEmojiRow button.on')?.dataset.emoji || '💬';
    createChannel(name, emoji, qs('#chDesc').value.trim());
    closeAllModals();
  });

  /* 모바일 뒤로 */
  qs('#btnBack').addEventListener('click', () => { if (history.state?.chat) history.back(); else closeChannel(); });
  window.addEventListener('popstate', () => {
    if (S.view === 'calendar') { setView('chat'); return; }
    qs('#app').classList.remove('chat-open');
  });

  /* 헤더 */
  qs('#btnSearch').addEventListener('click', openSearch);
  qs('#btnPinned').addEventListener('click', openPins);
  qs('#btnSettingsTop').addEventListener('click', openSettings);
  qs('#btnChatSettings').addEventListener('click', openSettings);
  qs('#btnGoCal').addEventListener('click', () => setView('calendar'));
  qs('#btnProfile').addEventListener('click', openSettings);

  /* 메시지 영역 */
  const box = qs('#messages');
  box.addEventListener('click', onMessageClick);
  let pressTimer = null, pressMoved = false;
  box.addEventListener('touchstart', (e) => {
    const msgEl = e.target.closest('.msg');
    if (!msgEl) return;
    pressMoved = false;
    pressTimer = setTimeout(() => {
      if (pressMoved) return;
      S.msgMenuTarget = msgEl.dataset.id;
      openMsgMenuAt(e.touches[0].clientX, e.touches[0].clientY);
    }, 480);
  }, { passive: true });
  box.addEventListener('touchmove', () => { pressMoved = true; clearTimeout(pressTimer); }, { passive: true });
  box.addEventListener('touchend', () => clearTimeout(pressTimer));
  box.addEventListener('scroll', () => { if (S.msgMenuTarget) hideMenus(); });

  /* 메시지 메뉴 */
  qs('#msgMenu').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-msg]');
    if (!b) return;
    const id = S.msgMenuTarget;
    const act = b.dataset.msg;
    hideMenus();
    if (!id) return;
    handleMsgAction(act, id);
  });

  /* 첨부 */
  qs('#btnAttach').addEventListener('click', (e) => {
    e.stopPropagation();
    const r = qs('#btnAttach').getBoundingClientRect();
    const menu = qs('#attachMenu');
    menu.hidden = false;
    const mw = 200, mh = menu.offsetHeight || 94;
    menu.style.left = Math.max(8, Math.min(window.innerWidth - mw - 8, r.left)) + 'px';
    menu.style.top = Math.max(8, r.top - mh - 8) + 'px';
  });
  qs('#attachMenu').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-attach]');
    if (!b) return;
    hideMenus();
    if (b.dataset.attach === 'listing') openListingModal();
    if (b.dataset.attach === 'photo') { qs('#photoUrl').value = ''; qs('#photoModal').hidden = false; }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.menu-pop') && !e.target.closest('#btnAttach') && !e.target.closest('[data-act="more"]')) hideMenus();
  });

  /* 입력 */
  const input = qs('#msgInput');
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 150) + 'px';
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submitComposer(); }
  });
  qs('#composer').addEventListener('submit', (e) => { e.preventDefault(); submitComposer(); });

  qs('#btnReplyCancel').addEventListener('click', () => { S.replyTo = null; renderReplyBar(); });
  qs('#btnAttachClear').addEventListener('click', () => { S.pendingPhoto = null; renderAttachPreview(); });

  /* 매물 카드 */
  qs('#btnSendListing').addEventListener('click', async () => {
    const p = {
      type: qs('#liType').value, deal: qs('#liDeal').value,
      addr: qs('#liAddr').value.trim(),
      deposit: qs('#liDeposit').value.trim(), rent: qs('#liRent').value.trim(),
      fee: qs('#liFee').value.trim(), memo: qs('#liMemo').value.trim(),
    };
    if (!p.addr) { toast('주소를 입력해 주세요.'); return; }
    closeAllModals();
    await sendMessage({ kind: 'listing', payload: p, body: '', replyTo: S.replyTo });
    S.replyTo = null; renderReplyBar();
    ['#liAddr', '#liDeposit', '#liRent', '#liFee', '#liMemo'].forEach(s => { qs(s).value = ''; });
    toast('매물 카드를 보냈습니다.');
  });

  /* 사진 */
  qs('#btnPickPhoto').addEventListener('click', () => qs('#photoFile').click());
  qs('#photoFile').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const src = await compressImage(f);
      S.pendingPhoto = { src, bytes: Math.round(src.length * 0.75) };
      qs('#photoModal').hidden = true;
      renderAttachPreview();
      toast('사진을 첨부했습니다. 내용을 적고 전송하세요.');
    } catch (err) { toast('사진을 읽지 못했습니다.'); }
  });
  qs('#btnAttachUrl').addEventListener('click', () => {
    const u = qs('#photoUrl').value.trim();
    if (!/^https?:\/\//i.test(u)) { toast('http로 시작하는 사진 주소를 넣어 주세요.'); return; }
    S.pendingPhoto = { src: u, bytes: 0 };
    qs('#photoModal').hidden = true;
    renderAttachPreview();
  });

  /* 설정 */
  qs('#btnSaveProfile').addEventListener('click', () => {
    const name = qs('#setName').value.trim();
    const role = qs('#setRole').value.trim();
    if (!name) { toast('이름을 입력해 주세요.'); return; }
    const before = { ...S.profile };
    S.profile = { name, role };
    writeJSON(LS.profile, S.profile);
    renderProfile();
    renderMessages();
    toast('프로필을 저장했습니다.');
    if (S.mode === 'local' && before.name === '' && S.activeId) renderChat();
  });
  qs('#btnSaveCode').addEventListener('click', () => {
    const v = qs('#setCode').value.trim();
    if (!/^\d{4,8}$/.test(v)) { toast('숫자 4~8자리로 정해 주세요.'); return; }
    S.settings.code = v;
    saveSettings();
    qs('#setCode').value = '';
    toast('접속 코드를 바꿨습니다.');
  });
  qs('#btnLockNow').addEventListener('click', lockNow);

  qs('#btnCopySql').addEventListener('click', () => copyText(SQL));
  qs('#btnDbConnect').addEventListener('click', async () => {
    const url = qs('#dbUrl').value.trim().replace(/\/+$/, '');
    const key = qs('#dbKey').value.trim();
    if (!/^https?:\/\/.+/.test(url) || !key) { qs('#dbMsg').textContent = 'Project URL과 anon key를 모두 넣어 주세요.'; return; }
    const btn = qs('#btnDbConnect');
    btn.disabled = true; btn.textContent = '연결 중…';
    qs('#dbMsg').textContent = '';
    try {
      await connectCloud({ url, key });
      S.settings.db = { url, key };
      saveSettings();
      setDbStatus(`연결됨: ${url.replace(/^https?:\/\//, '')}`, 'on');
      renderChat(); renderChannels();
      toast('실시간 DB에 연결했습니다.', 3000);
    } catch (e) {
      qs('#dbMsg').textContent = '연결 실패: ' + hErr(e);
      setDbStatus('연결 실패 — 아래 값을 확인해 주세요.', 'err');
    } finally {
      btn.disabled = false; btn.textContent = '저장하고 연결';
    }
  });
  qs('#btnDbDisconnect').addEventListener('click', () => {
    if (!S.settings.db) { toast('연결된 DB가 없습니다.'); return; }
    if (!confirm('DB 연결을 해제하고 이 기기의 로컬 대화로 돌아갈까요?')) return;
    if (S.rt && S.client) { try { S.client.removeChannel(S.rt); } catch (e) {} }
    S.client = null; S.rt = null; S.mode = 'local';
    S.settings.db = null; saveSettings();
    loadLocal();
    updateModeUI();
    setDbStatus('현재: 로컬 체험 모드 — 이 브라우저에만 저장됩니다.', '');
    qs('#dbUrl').value = ''; qs('#dbKey').value = '';
    renderChat(); renderChannels(); initCal(); renderCalendar(); renderCalSide();
    toast('DB 연결을 해제했습니다.');
  });

  /* 설치 */
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    S.deferredPrompt = e;
    qs('#btnInstall').hidden = false;
  });
  qs('#btnInstall').addEventListener('click', async () => {
    if (!S.deferredPrompt) { toast('브라우저 메뉴의 "홈 화면에 추가"를 이용해 주세요.'); return; }
    S.deferredPrompt.prompt();
    await S.deferredPrompt.userChoice;
    S.deferredPrompt = null;
    qs('#btnInstall').hidden = true;
  });

  /* 백업 */
  qs('#btnExport').addEventListener('click', exportData);
  qs('#btnImport').addEventListener('click', () => qs('#importFile').click());
  qs('#importFile').addEventListener('change', importData);
  qs('#btnResetLocal').addEventListener('click', () => {
    if (!confirm('이 기기의 로컬 대화·채널을 모두 지울까요? (DB 연결 중이면 서버 대화는 그대로입니다)')) return;
    Object.keys(localStorage).filter(k => k.startsWith('jt.')).forEach(k => localStorage.removeItem(k));
    toast('초기화했습니다. 새로 여는 중…');
    setTimeout(() => location.reload(), 700);
  });

  /* 탭 전환 */
  qs('#tabChat').addEventListener('click', () => setView('chat'));
  qs('#tabCal').addEventListener('click', () => setView('calendar'));
  qs('#btnCalBack').addEventListener('click', () => {
    if (history.state?.cal) history.back(); else setView('chat');
  });

  /* 캘린더 */
  qs('#calPrev').addEventListener('click', () => {
    S.cal.m--; if (S.cal.m < 0) { S.cal.m = 11; S.cal.y--; }
    renderCalendar(); renderCalSide();
  });
  qs('#calNext').addEventListener('click', () => {
    S.cal.m++; if (S.cal.m > 11) { S.cal.m = 0; S.cal.y++; }
    renderCalendar(); renderCalSide();
  });
  qs('#btnCalToday').addEventListener('click', () => {
    const t = new Date();
    S.cal = { y: t.getFullYear(), m: t.getMonth(), sel: isoDate(t) };
    renderCalendar(); renderCalSide();
  });
  qs('#btnNewEvent').addEventListener('click', () => openEventModal(null, S.cal.sel));
  qs('#btnNewEventDay').addEventListener('click', () => openEventModal(null, S.cal.sel));
  qs('#calGrid').addEventListener('click', (e) => {
    const cell = e.target.closest('[data-date]');
    if (!cell) return;
    S.cal.sel = cell.dataset.date;
    const d = parseISO(cell.dataset.date);
    S.cal.y = d.getFullYear(); S.cal.m = d.getMonth();
    const chip = e.target.closest('[data-ev]');
    renderCalendar();
    if (chip) {
      const ev = S.events.find(x => x.id === chip.dataset.ev);
      if (ev) openEventModal(ev);
    }
  });
  qs('#calDayList').addEventListener('click', (e) => {
    const row = e.target.closest('[data-ev]');
    if (!row) return;
    const ev = S.events.find(x => x.id === row.dataset.ev);
    if (ev) openEventModal(ev);
  });
  qs('#calUpcoming').addEventListener('click', (e) => {
    const b = e.target.closest('[data-up]');
    if (b) jumpToEvent(b.dataset.up);
  });
  qs('#btnSaveEvent').addEventListener('click', saveEvent);
  qs('#btnDeleteEvent').addEventListener('click', deleteEvent);
  window.addEventListener('resize', debounce(() => {
    if (S.view === 'calendar') renderCalendar();
  }, 200));

  /* 모달 닫기 */
  document.addEventListener('click', (e) => {
    const c = e.target.closest('[data-close]');
    if (c) { qs('#' + c.dataset.close).hidden = true; return; }
    if (e.target.classList.contains('modal')) e.target.hidden = true;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { hideMenus(); closeAllModals(); }
  });

  /* 검색 */
  qs('#searchInput').addEventListener('input', debounce(renderSearchResults, 140));
  qs('#searchAll').addEventListener('change', renderSearchResults);
  qs('#searchResults').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sr]');
    if (!b) return;
    const [chId, id] = b.dataset.sr.split('|');
    qs('#searchModal').hidden = true;
    openChannel(chId);
    setTimeout(() => jumpTo(id, true), 180);
  });

  /* 고정 모달 */
  qs('#pinList').addEventListener('click', (e) => {
    const j = e.target.closest('[data-pin-jump]');
    if (j) { qs('#pinModal').hidden = true; jumpTo(j.dataset.pinJump, true); return; }
    const o = e.target.closest('[data-pin-off]');
    if (o) { togglePin(o.dataset.pinOff); openPins(); }
  });

  /* 크로스탭(로컬 모드) */
  if ('BroadcastChannel' in window) {
    S.bc = new BroadcastChannel('jungtalk');
    S.bc.onmessage = (ev) => {
      const d = ev.data || {};
      if (d.type === 'msg' && d.channelId) {
        if (!S.messages[d.channelId]) S.messages[d.channelId] = [];
        if (!S.messages[d.channelId].some(x => x.id === d.msg.id)) {
          S.messages[d.channelId].push(d.msg);
          if (d.channelId === S.activeId) {
            const stick = nearBottom();
            renderMessages(); if (stick) scrollBottom();
          }
          renderChannels();
        }
      }
      if (d.type === 'events') {
        S.events = readJSON(LS.events, []) || [];
        renderCalendar(); renderCalSide();
      }
    };
  }
}

function onMessageClick(e) {
  const actBtn = e.target.closest('[data-act]');
  if (actBtn) {
    const id = actBtn.closest('.msg')?.dataset.id;
    if (!id) return;
    const act = actBtn.dataset.act;
    if (act === 'more') {
      S.msgMenuTarget = id;
      const r = actBtn.getBoundingClientRect();
      openMsgMenuAt(r.right - 10, r.bottom + 6);
    } else if (act === 'photo') {
      openLightbox(actBtn.getAttribute('src'));
    } else if (act === 'copyListing') {
      const m = (S.messages[S.activeId] || []).find(x => x.id === id);
      if (m) copyText(messageText(m));
    } else {
      handleMsgAction(act, id);
    }
    return;
  }
  const q = e.target.closest('[data-jump]');
  if (q && q.dataset.jump) jumpTo(q.dataset.jump);
  const img = e.target.closest('.msg-photo img');
  if (img) openLightbox(img.src);
}

function handleMsgAction(act, id) {
  const m = (S.messages[S.activeId] || []).find(x => x.id === id);
  if (!m) return;
  if (act === 'reply') {
    S.replyTo = replyToObject(m);
    renderReplyBar();
    qs('#msgInput').focus();
  } else if (act === 'pin') {
    togglePin(id);
  } else if (act === 'copy') {
    copyText(messageText(m));
  } else if (act === 'delete') {
    deleteMsg(id);
  }
}

function submitComposer() {
  const input = qs('#msgInput');
  const text = input.value.trim();
  if (!text && !S.pendingPhoto) return;
  const replyTo = S.replyTo;
  const photo = S.pendingPhoto;

  if (photo) {
    sendMessage({ kind: 'image', body: text, payload: { src: photo.src }, replyTo });
    S.pendingPhoto = null;
    renderAttachPreview();
  } else {
    sendMessage({ kind: 'text', body: text, replyTo });
  }
  S.replyTo = null;
  renderReplyBar();
  input.value = '';
  input.style.height = 'auto';
}

function renderReplyBar() {
  const bar = qs('#replyBar');
  if (!S.replyTo) { bar.hidden = true; return; }
  bar.hidden = false;
  qs('#replyWho').textContent = S.replyTo.author;
  qs('#replyText').textContent = S.replyTo.text;
}
function renderAttachPreview() {
  const box = qs('#attachPreview');
  if (!S.pendingPhoto) { box.hidden = true; return; }
  box.hidden = false;
  qs('#attachImg').src = S.pendingPhoto.src;
  qs('#attachSize').textContent = S.pendingPhoto.bytes
    ? `${Math.max(1, Math.round(S.pendingPhoto.bytes / 1024))}KB · 압축됨` : 'URL 사진';
}

function jumpTo(id, flash) {
  const el = document.getElementById('m-' + id);
  if (!el) { toast('메시지를 찾지 못했습니다.'); return; }
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  if (flash !== false) {
    el.animate?.([{ background: 'rgba(59,130,246,.18)' }, { background: 'transparent' }], { duration: 1200 });
  }
}
function openLightbox(src) {
  if (!src) return;
  const d = document.createElement('div');
  d.className = 'lightbox';
  d.innerHTML = `<img src="${esc(src)}" alt="사진" /><button class="icon-btn" aria-label="닫기">✕</button>`;
  d.addEventListener('click', () => d.remove());
  document.body.appendChild(d);
}

/* ============================ 메뉴 ============================ */
function hideMenus() {
  qs('#attachMenu').hidden = true;
  qs('#msgMenu').hidden = true;
}
function openMsgMenuAt(x, y) {
  const menu = qs('#msgMenu');
  const m = (S.messages[S.activeId] || []).find(z => z.id === S.msgMenuTarget);
  if (m) {
    const pinBtn = menu.querySelector('[data-msg="pin"]');
    pinBtn.textContent = m.pinned ? '📍 고정 해제' : '📌 고정';
  }
  menu.hidden = false;
  const w = menu.offsetWidth || 172, h = menu.offsetHeight || 160;
  menu.style.left = clamp(x, 8, window.innerWidth - w - 8) + 'px';
  menu.style.top = clamp(y, 8, window.innerHeight - h - 8) + 'px';
}

/* ============================ 모달 ============================ */
function openSettings() {
  renderProfile();
  updateModeUI();
  qs('#setCode').value = '';
  qs('#settingsModal').hidden = false;
}
function closeAllModals() {
  ['#settingsModal', '#channelModal', '#listingModal', '#photoModal', '#pinModal', '#searchModal', '#eventModal']
    .forEach(s => { qs(s).hidden = true; });
  hideMenus();
}
function openListingModal() {
  qs('#listingModal').hidden = false;
  setTimeout(() => qs('#liAddr').focus(), 80);
}

/* ============================ 검색 ============================ */
function openSearch() {
  qs('#searchModal').hidden = false;
  qs('#searchInput').value = '';
  qs('#searchResults').innerHTML = '<div class="sr-empty">찾을 이름·주소·내용을 입력하세요.</div>';
  setTimeout(() => qs('#searchInput').focus(), 80);
}
function renderSearchResults() {
  const q = qs('#searchInput').value.trim().toLowerCase();
  const all = qs('#searchAll').checked;
  const box = qs('#searchResults');
  if (!q) { box.innerHTML = '<div class="sr-empty">찾을 이름·주소·내용을 입력하세요.</div>'; return; }

  const chs = all ? S.channels : S.channels.filter(c => c.id === S.activeId);
  const res = [];
  chs.forEach(c => {
    (S.messages[c.id] || []).forEach(m => {
      const hay = (m.author + ' ' + (m.role || '') + ' ' + messageText(m)).toLowerCase();
      if (hay.includes(q)) res.push({ ch: c, m });
    });
  });
  res.sort((a, b) => new Date(b.m.createdAt) - new Date(a.m.createdAt));
  const top = res.slice(0, 60);
  box.innerHTML = top.length ? top.map(({ ch, m }) => `
    <button class="sr-item" data-sr="${esc(ch.id)}|${esc(m.id)}">
      <div class="sr-head"><b>#${esc(ch.name)}</b><span>${esc(m.author)}</span><span>${dayLabel(m.createdAt)} ${timeLabel(m.createdAt)}</span></div>
      <div class="sr-body">${highlight(esc(messageText(m).replace(/\n/g, ' ')), q)}</div>
    </button>`).join('') : '<div class="sr-empty">검색 결과가 없습니다.</div>';
}
function highlight(text, q) {
  try {
    const re = new RegExp('(' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig');
    return text.replace(re, '<mark>$1</mark>');
  } catch (e) { return text; }
}

/* ============================ 백업 ============================ */
function exportData() {
  const data = {
    app: 'jung-talk', version: 1, exportedAt: nowIso(),
    profile: S.profile, channels: S.channels, messages: S.messages, events: S.events,
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const d = new Date();
  a.download = `정부동산-메신저-백업-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  toast('백업 파일을 내려받았습니다.');
}
async function importData(e) {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!data.channels || !data.messages) throw new Error('형식이 다릅니다');
    let added = 0;
    (data.channels || []).forEach(c => {
      if (!S.channels.some(x => x.id === c.id)) S.channels.push(c);
      if (!S.messages[c.id]) S.messages[c.id] = [];
    });
    Object.keys(data.messages || {}).forEach(chId => {
      if (!S.messages[chId]) S.messages[chId] = [];
      (data.messages[chId] || []).forEach(m => {
        if (!S.messages[chId].some(x => x.id === m.id)) { S.messages[chId].push(m); added++; }
      });
    });
    let evAdded = 0;
    (data.events || []).forEach(e => {
      if (e && e.id && e.date && !S.events.some(x => x.id === e.id)) { S.events.push(e); evAdded++; }
    });
    if (S.mode === 'local') {
      saveChannelsLocal(); Object.keys(S.messages).forEach(saveMsgsLocal); saveEventsLocal();
    }
    renderChannels(); renderChat(); renderCalendar(); renderCalSide();
    toast(`백업에서 메시지 ${added}개·일정 ${evAdded}건을 불러왔습니다.`);
  } catch (err) {
    toast('백업 파일을 읽지 못했습니다.');
  }
}

/* ============================ 사진 압축 ============================ */
function compressImage(file) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) { reject(new Error('이미지 아님')); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const render = (max, q) => {
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        return cv.toDataURL('image/jpeg', q);
      };
      let out = render(1100, 0.72);
      if (out.length > 260000) out = render(900, 0.6);
      if (out.length > 260000) out = render(720, 0.52);
      resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('이미지 읽기 실패')); };
    img.src = url;
  });
}

/* ============================ 기타 ============================ */
function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

/* ============================ 시작 ============================ */
function init() {
  loadSettings();
  loadProfile();
  bindEvents();
  initLock();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').then((reg) => {
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'activated' && navigator.serviceWorker.controller
              && !sessionStorage.getItem('jt.swreload')) {
              sessionStorage.setItem('jt.swreload', '1');
              location.reload();
            }
          });
        });
      }).catch(() => {});
    });
  }
}

document.addEventListener('DOMContentLoaded', init);
})();
