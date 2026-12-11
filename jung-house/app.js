'use strict';
/* =========================================================
   정부동산 공실·매물장 — app.js
   데이터: localStorage (기본) / Supabase (선택·실시간 공유)
   ========================================================= */
(function () {
  const VERSION = '1.0.0';

  const GU_LIST = ['영등포구', '관악구', '동작구', '구로구', '금천구'];
  const TYPE_LIST = ['원룸', '투룸', '빌라', '상가', '사무실'];
  const DEAL_LIST = ['월세', '전세', '매매'];
  const STATUS_LIST = ['계약가능', '계약중', '완료'];
  const OPTION_LIST = ['에어컨', '냉장고', '세탁기', '인덕션', '가스레인지', '엘리베이터', '주차', '반려동물', '단기임대', '풀옵션'];
  const STATUS_CLASS = { '계약가능': 'available', '계약중': 'progress', '완료': 'done' };
  const FK = { listings: 'jh.listings.v1', carts: 'jh.carts.v1', settings: 'jh.settings.v1' };
  const SESSION_KEY = 'jh.unlocked.v1';

  const SQL_GUIDE = `-- 정부동산 공실·매물장 · Supabase 테이블 (처음 한 번만 실행)
create table if not exists public.listings (
  id         text primary key,
  data       jsonb,
  deleted    boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.listings enable row level security;

drop policy if exists "jh_all" on public.listings;
create policy "jh_all" on public.listings
  for all to anon using (true) with check (true);

-- 실시간 구독 등록 (이미 등록됐다는 오류가 나오면 무시)
alter publication supabase_realtime add table public.listings;`;

  /* ---------------- helpers ---------------- */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const num = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
  const comma = (n) => num(n).toLocaleString('ko-KR');
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const uid = () => 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const nowISO = () => new Date().toISOString();
  const todayISO = () => {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };

  function eok(v) {
    v = Math.round(num(v));
    if (v >= 10000) {
      const a = Math.floor(v / 10000), r = v % 10000;
      return r ? `${a}억 ${comma(r)}` : `${a}억`;
    }
    return comma(v);
  }
  function won(v) { return `${eok(v)}만원`; }

  function dayLabel(iso) {
    if (!iso) return '';
    const t = new Date(iso + 'T00:00:00');
    if (isNaN(t)) return iso;
    const diff = Math.round((new Date(todayISO() + 'T00:00:00') - t) / 86400000);
    if (diff === 0) return '오늘';
    if (diff === 1) return '어제';
    if (diff > 1 && diff < 30) return `${diff}일 전`;
    return `${t.getMonth() + 1}월 ${t.getDate()}일`;
  }
  const isStale = (iso) => {
    if (!iso) return true;
    const t = new Date(iso + 'T00:00:00');
    return (Date.now() - t.getTime()) / 86400000 > 7;
  };

  let toastTimer = null;
  function toast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta);
      ta.focus(); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
      ta.remove();
      return ok;
    }
  }

  async function hashPin(pin) {
    const raw = 'jh:' + pin;
    if (window.crypto && window.crypto.subtle && window.isSecureContext) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
      return 's:' + Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    }
    let h = 5381;
    for (let i = 0; i < raw.length; i++) h = ((h << 5) + h + raw.charCodeAt(i)) | 0;
    return 'x:' + (h >>> 0).toString(16);
  }

  /* ---------------- state ---------------- */
  const state = {
    listings: [],
    carts: [],
    settings: { passcode: '', supabase: { url: '', key: '', on: false }, agent: '' },
    pinIsDefault: true,
    filters: { gu: [], type: [], deal: [], status: [], deposit: '', rent: '', q: '', sort: 'recent' },
    selectedId: null,
    cartId: null,
    reveal: {},
    sb: null,
    sbChannel: null,
    sbOn: false,
  };

  function saveListings() {
    try { localStorage.setItem(FK.listings, JSON.stringify(state.listings)); }
    catch (e) { toast('저장 공간이 부족합니다. JSON 백업 후 정리해 주세요.'); }
  }
  function saveCarts() {
    try { localStorage.setItem(FK.carts, JSON.stringify(state.carts)); } catch (e) { }
  }
  function saveSettings() {
    try { localStorage.setItem(FK.settings, JSON.stringify(state.settings)); } catch (e) { }
  }

  /* ---------------- 예시 매물 (가짜 정보만) ---------------- */
  function sampleListings() {
    const t = nowISO();
    return [
      {
        id: 'sample-1', gu: '관악구', type: '원룸', deal: '월세', status: '계약가능',
        building: '신림 더블루빌', address: '관악구 신림동 1532-4', unit: '302호', floor: '3층',
        deposit: 1000, rent: 55, maint: 6, maintItems: '수도·인터넷 포함 / 전기 별도',
        doorPw: '0000*', unitPw: '0000#',
        landlordName: '김○○', landlordPhone: '010-0000-0000',
        managerName: '박○○', managerPhone: '010-0000-0000',
        vacantAt: '2026-12-09', agent: '김민수',
        options: ['에어컨', '냉장고', '세탁기', '인덕션'],
        memo: '예시 매물입니다. 실제 매물을 등록할 때 이 내용은 지우고 쓰세요.',
        createdAt: t, updatedAt: t
      },
      {
        id: 'sample-2', gu: '관악구', type: '투룸', deal: '전세', status: '계약가능',
        building: '봉천 파크빌', address: '관악구 봉천동 841-2', unit: '201호', floor: '2층',
        deposit: 12000, rent: 0, maint: 8, maintItems: '수도 포함',
        doorPw: '0000*', unitPw: '',
        landlordName: '이○○', landlordPhone: '010-0000-0000',
        managerName: '', managerPhone: '',
        vacantAt: '2026-12-08', agent: '이지영',
        options: ['에어컨', '엘리베이터', '주차'],
        memo: '예시 매물입니다. 반려동물 불가.',
        createdAt: t, updatedAt: t
      },
      {
        id: 'sample-3', gu: '영등포구', type: '상가', deal: '월세', status: '계약중',
        building: '대방천로 상가', address: '영등포구 신길동 4571', unit: '1층 101호', floor: '1층',
        deposit: 2000, rent: 120, maint: 15, maintItems: '관리비 별도 협의',
        doorPw: '', unitPw: '0000#',
        landlordName: '최○○', landlordPhone: '010-0000-0000',
        managerName: '정○○', managerPhone: '010-0000-0000',
        vacantAt: '2026-12-05', agent: '김민수',
        options: ['주차'],
        memo: '예시 매물입니다. 계약 협의 중.',
        createdAt: t, updatedAt: t
      },
      {
        id: 'sample-4', gu: '구로구', type: '사무실', deal: '월세', status: '계약가능',
        building: '구로 디지털타워', address: '구로구 구로동 182-4', unit: '705호', floor: '7층',
        deposit: 1000, rent: 70, maint: 10, maintItems: '인터넷·냉난방 포함',
        doorPw: '#0000', unitPw: '',
        landlordName: '한○○', landlordPhone: '010-0000-0000',
        managerName: '',
        managerPhone: '',
        vacantAt: '2026-12-10', agent: '이지영',
        options: ['에어컨', '엘리베이터', '주차'],
        memo: '예시 매물입니다. 즉시 입주 가능.',
        createdAt: t, updatedAt: t
      }
    ];
  }

  function loadData() {
    // settings
    try {
      const s = JSON.parse(localStorage.getItem(FK.settings) || 'null');
      if (s && typeof s === 'object') {
        state.settings = Object.assign({ passcode: '', supabase: { url: '', key: '', on: false }, agent: '' }, s);
        state.settings.supabase = Object.assign({ url: '', key: '', on: false }, s.supabase || {});
      }
    } catch (e) { }

    // listings
    const rawL = localStorage.getItem(FK.listings);
    if (rawL === null) {
      state.listings = sampleListings();
      saveListings();
    } else {
      try { state.listings = JSON.parse(rawL) || []; } catch (e) { state.listings = []; }
    }

    // carts
    try { state.carts = JSON.parse(localStorage.getItem(FK.carts) || '[]') || []; } catch (e) { state.carts = []; }
    if (!state.carts.length) {
      state.carts = [{ id: 'c' + Date.now().toString(36), name: '손님 1', items: [], createdAt: nowISO() }];
      saveCarts();
    }
    state.cartId = state.carts[0].id;
  }

  /* ---------------- 필터 ---------------- */
  function filtered() {
    const f = state.filters;
    const q = f.q.trim().toLowerCase();
    const depMax = f.deposit === '' ? null : num(f.deposit);
    const rentMax = f.rent === '' ? null : num(f.rent);

    let out = state.listings.filter(l => {
      if (f.gu.length && !f.gu.includes(l.gu)) return false;
      if (f.type.length && !f.type.includes(l.type)) return false;
      if (f.deal.length && !f.deal.includes(l.deal)) return false;
      if (f.status.length && !f.status.includes(l.status)) return false;
      if (depMax !== null && num(l.deposit) > depMax) return false;
      if (rentMax !== null && num(l.rent) > rentMax) return false;
      if (q) {
        const hay = [l.building, l.address, l.unit, l.floor, l.memo, l.agent, l.landlordName, l.managerName, l.gu, l.type, l.deal, (l.options || []).join(' ')]
          .join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const t = (s) => (s ? new Date(s).getTime() : 0);
    switch (f.sort) {
      case 'deposit': out.sort((a, b) => num(a.deposit) - num(b.deposit) || num(a.rent) - num(b.rent)); break;
      case 'rent': out.sort((a, b) => num(a.rent) - num(b.rent) || num(a.deposit) - num(b.deposit)); break;
      case 'vacant': out.sort((a, b) => String(b.vacantAt || '').localeCompare(String(a.vacantAt || ''))); break;
      default: out.sort((a, b) => t(b.createdAt || b.updatedAt) - t(a.createdAt || a.updatedAt));
    }
    return out;
  }

  function priceText(l) {
    if (l.deal === '매매') return `매매 ${eok(l.deposit)}만`;
    if (l.deal === '전세') return `전세 ${eok(l.deposit)}만`;
    return `보증금 ${eok(l.deposit)}만 · 월세 ${comma(l.rent)}만`;
  }

  /* ---------------- 렌더: 칩/선택 ---------------- */
  function renderChips() {
    const map = [['gu', GU_LIST, '#chipGu'], ['type', TYPE_LIST, '#chipType'], ['deal', DEAL_LIST, '#chipDeal'], ['status', STATUS_LIST, '#chipStatus']];
    map.forEach(([group, list, sel]) => {
      const wrap = $(sel);
      if (!wrap) return;
      wrap.innerHTML = list.map(v => {
        const on = state.filters[group].includes(v);
        return `<button type="button" class="chip${on ? ' on' : ''}" data-act="chip" data-group="${group}" data-val="${esc(v)}">${esc(v)}</button>`;
      }).join('');
    });
  }

  /* ---------------- 렌더: 목록 ---------------- */
  function renderList() {
    const rows = filtered();
    const box = $('#listingList');
    const total = state.listings.length;
    const avail = state.listings.filter(l => l.status === '계약가능').length;

    $('#statTotal').textContent = rows.length;
    $('#statSub').textContent = rows.length === total
      ? `· 계약가능 ${avail}건`
      : `/ 전체 ${total}건 · 계약가능 ${avail}건`;
    $('#filterApplyCount').textContent = `(${rows.length})`;

    if (!rows.length) {
      box.innerHTML = total
        ? `<div class="empty"><b>조건에 맞는 매물이 없습니다</b>필터를 줄이거나 검색어를 지워 보세요.</div>`
        : `<div class="empty"><b>등록된 매물이 없습니다</b>＋ 매물 등록으로 첫 매물을 넣어 보세요.<br><button class="btn btn-primary" style="margin-top:12px" data-act="new">＋ 매물 등록</button></div>`;
      return;
    }

    const cart = currentCart();
    const inCart = new Set((cart ? cart.items : []).map(i => i.id));

    box.innerHTML = rows.map(l => {
      const sc = STATUS_CLASS[l.status] || 'available';
      const stale = l.vacantAt && isStale(l.vacantAt);
      return `
      <article class="card s-${sc}${state.selectedId === l.id ? ' is-sel' : ''}" data-act="select" data-id="${esc(l.id)}" tabindex="0">
        <div class="card-top">
          <span class="pill ${sc}">${esc(l.status)}</span>
          <span class="card-tags">${esc(l.gu)} · ${esc(l.type)}</span>
        </div>
        <h3 class="card-title">${esc(l.building || '건물명 없음')}${l.unit ? `<span class="unit">${esc(l.unit)}</span>` : ''}</h3>
        <div class="card-addr">${esc(l.address || l.floor || '')}</div>
        <div class="card-price">
          <span class="deal">${esc(l.deal)}</span>
          ${priceText(l)}
          ${l.deal === '월세' && num(l.maint) ? `<span class="maint">+ 관리 ${comma(l.maint)}</span>` : ''}
        </div>
        <div class="card-foot">
          <span class="${stale ? 'masked' : ''}">공실 ${l.vacantAt ? dayLabel(l.vacantAt) : '미확인'}</span>
          <span>·</span><span class="who">${esc(l.agent || '담당 미정')}</span>
          <span class="gap"></span>
          <button class="icon-btn-mini${inCart.has(l.id) ? ' on' : ''}" data-act="cart-toggle" data-id="${esc(l.id)}" title="장바구니 담기" aria-label="장바구니 담기">
            <svg viewBox="0 0 24 24"><path d="M12 20.3l-1.1-1C6.1 15 3 12.2 3 8.8 3 6.1 5.1 4 7.8 4c1.5 0 3 .7 4.2 1.9C13.2 4.7 14.7 4 16.2 4 18.9 4 21 6.1 21 8.8c0 3.4-3.1 6.2-7.9 10.5l-1.1 1Z" ${inCart.has(l.id) ? '' : 'fill="none" stroke="currentColor" stroke-width="1.7"'}/></svg>
          </button>
        </div>
      </article>`;
    }).join('');
  }

  /* ---------------- 렌더: 상세 ---------------- */
  function findListing(id) { return state.listings.find(l => l.id === id) || null; }

  function dashHTML() {
    const all = state.listings;
    const avail = all.filter(l => l.status === '계약가능').length;
    const prog = all.filter(l => l.status === '계약중').length;
    const need = all.filter(l => l.status === '계약가능' && (!l.vacantAt || isStale(l.vacantAt))).length;
    const d = new Date();
    const days = ['일', '월', '화', '수', '목', '금', '토'];
    return `<div class="dash">
      <div class="dash-eyebrow">정부동산중개 · 공실·매물장</div>
      <h2 class="dash-title">오늘의 매물장</h2>
      <p class="dash-sub">${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${days[d.getDay()]}요일</p>
      <div class="dash-grid">
        <div class="dash-card"><span>전체 매물</span><b>${all.length}</b></div>
        <div class="dash-card green"><span>계약가능</span><b>${avail}</b></div>
        <div class="dash-card amber"><span>계약중</span><b>${prog}</b></div>
        <div class="dash-card"><span>공실확인 필요</span><b>${need}</b><small>7일 지난 매물</small></div>
      </div>
      <div class="dash-tip">왼쪽 목록에서 매물을 누르면 <b>비밀번호·연락처</b>까지 볼 수 있습니다. 매물 카드의 <b>♡</b>로 손님 장바구니에 담으면 <b>손님용 브리핑 글</b>이 바로 만들어집니다.</div>
      <div class="dash-actions">
        <button class="btn btn-primary" data-act="new">＋ 매물 등록</button>
        <button class="btn btn-soft" data-act="open-cart">손님 장바구니 열기</button>
      </div>
    </div>`;
  }

  function renderDetail() {
    const l = findListing(state.selectedId);
    const box = $('#detailBody');
    if (!l) {
      box.innerHTML = dashHTML();
      return;
    }
    const sc = STATUS_CLASS[l.status] || 'available';
    const rv = state.reveal;
    const showPw = (field, val) => {
      if (!val) return '<span class="masked">없음</span>';
      return rv[l.id + ':' + field]
        ? `<span class="mono">${esc(val)}</span><button class="reveal" data-act="reveal" data-id="${esc(l.id)}" data-field="${field}">숨기기</button>`
        : `<span class="hidden-val">••••</span><button class="reveal" data-act="reveal" data-id="${esc(l.id)}" data-field="${field}">보기</button>`;
    };
    const phone = (field, val, name) => {
      if (!val) return '<span class="masked">없음</span>';
      const shown = rv[l.id + ':' + field + 'phone'];
      const tel = String(val).replace(/[^0-9+]/g, '');
      return shown
        ? `<a href="tel:${esc(tel)}" class="mono">${esc(val)}</a><button class="reveal" data-act="reveal" data-id="${esc(l.id)}" data-field="${field}phone">숨기기</button>`
        : `<span class="hidden-val">${esc(name ? name + ' ' : '')}***-****-****</span><button class="reveal" data-act="reveal" data-id="${esc(l.id)}" data-field="${field}phone">보기</button>`;
    };
    const priceMain = l.deal === '월세'
      ? `${eok(l.deposit)} <span style="opacity:.55;font-weight:500">/</span> <span class="rent">${comma(l.rent)}</span>`
      : eok(l.deposit);
    const priceSub = l.deal === '월세'
      ? `보증금 / 월세 (만원)${num(l.maint) ? ` · 관리비 ${comma(l.maint)}만원` : ''}`
      : l.deal === '전세'
        ? `전세보증금 (만원)${num(l.maint) ? ` · 관리비 ${comma(l.maint)}만원` : ''}`
        : `매매가 (만원)`;

    box.innerHTML = `
      <div class="detail-head">
        <div style="flex:1;min-width:0">
          <h1>${esc(l.building || '건물명 없음')}<span class="unit"> ${esc(l.unit || '')}</span></h1>
          <div class="addr">${esc(l.address || '주소 미입력')}${l.floor ? ` · ${esc(l.floor)}` : ''}</div>
          <div class="tags">
            <span class="pill ${sc}">${esc(l.status)}</span>
            <span class="pill" style="background:var(--brand-soft);color:var(--brand-2)">${esc(l.gu)}</span>
            <span class="pill" style="background:var(--bg-soft);color:var(--ink-2)">${esc(l.type)} · ${esc(l.deal)}</span>
            ${l.vacantAt ? `<span class="vacant-badge${isStale(l.vacantAt) ? ' old' : ''}">공실확인 ${esc(l.vacantAt)} (${dayLabel(l.vacantAt)})</span>` : '<span class="vacant-badge old">공실 미확인</span>'}
          </div>
        </div>
        <button class="btn btn-ghost btn-icon detail-close" data-act="close-detail" aria-label="닫기">✕</button>
      </div>

      <div class="price-hero">
        <div class="deal-type">${esc(l.deal)}</div>
        <div class="main">${priceMain}</div>
        <div class="sub">${priceSub}${l.maintItems ? ` · ${esc(l.maintItems)}` : ''}</div>
      </div>

      <div class="status-row">
        ${STATUS_LIST.map(s => `<button data-act="status" data-id="${esc(l.id)}" data-status="${esc(s)}" class="${STATUS_CLASS[s]}${l.status === s ? ' on' : ''}">${esc(s)}</button>`).join('')}
      </div>

      <div class="detail-cards" style="margin-top:12px">
        <div class="dcard">
          <h3>임대 조건</h3>
          <dl class="dl">
            <dt>보증금</dt><dd>${won(l.deposit)}</dd>
            ${l.deal === '월세' ? `<dt>월세</dt><dd>${won(l.rent)}</dd>` : ''}
            <dt>관리비</dt><dd>${num(l.maint) ? won(l.maint) : '없음'}</dd>
            ${l.maintItems ? `<dt>포함 내역</dt><dd>${esc(l.maintItems)}</dd>` : ''}
            <dt>옵션</dt><dd>${(l.options && l.options.length) ? `<div class="opt-tags">${l.options.map(o => `<span class="opt-tag">${esc(o)}</span>`).join('')}</div>` : '<span class="masked">없음</span>'}</dd>
          </dl>
        </div>
        <div class="dcard">
          <h3>출입 정보</h3>
          <dl class="dl">
            <dt>현관 비번</dt><dd>${showPw('doorPw', l.doorPw)}</dd>
            <dt>호실 비번</dt><dd>${showPw('unitPw', l.unitPw)}</dd>
            <dt>공실확인</dt><dd>${esc(l.vacantAt || '미확인')} <span class="hint" style="display:inline">${dayLabel(l.vacantAt)}</span></dd>
            <dt>담당자</dt><dd>${esc(l.agent || '미정')}</dd>
          </dl>
        </div>
        <div class="dcard">
          <h3>연락처</h3>
          <dl class="dl">
            <dt>임대인</dt><dd>${esc(l.landlordName || '-')}</dd>
            <dt></dt><dd>${phone('landlord', l.landlordPhone, '')}</dd>
            <dt>관리인</dt><dd>${esc(l.managerName || '-')}</dd>
            <dt></dt><dd>${phone('manager', l.managerPhone, '')}</dd>
          </dl>
          <p class="note">손님 브리핑에는 이 연락처와 비밀번호가 자동으로 가려집니다.</p>
        </div>
        <div class="dcard memo-card">
          <h3>메모</h3>
          <div class="memo-text">${l.memo ? esc(l.memo) : '<span class="masked">메모 없음</span>'}</div>
        </div>
      </div>

      <div class="detail-actions">
        <button class="btn btn-primary" data-act="edit" data-id="${esc(l.id)}">수정</button>
        <button class="btn btn-soft" data-act="cart-toggle" data-id="${esc(l.id)}">${isInCurrentCart(l.id) ? '장바구니에서 빼기' : '손님 장바구니 담기'}</button>
        <button class="btn btn-soft" data-act="dup" data-id="${esc(l.id)}">복사</button>
        <button class="btn btn-soft" data-act="del" data-id="${esc(l.id)}" style="color:var(--danger)">삭제</button>
      </div>`;
  }

  function renderAll() {
    renderChips();
    renderList();
    renderDetail();
    renderCartBadge();
    renderCartSelect();
    renderCartItems();
    renderBrief();
  }

  /* ---------------- 매물 폼 ---------------- */
  function fillSelect(el, list, { empty = null } = {}) {
    el.innerHTML = (empty !== null ? `<option value="">${esc(empty)}</option>` : '') +
      list.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
  }

  function buildFormStatics() {
    fillSelect($('#fGu'), GU_LIST);
    fillSelect($('#fType'), TYPE_LIST);
    fillSelect($('#fDeal'), DEAL_LIST);
    fillSelect($('#fStatus'), STATUS_LIST);
    $('#fOptions').innerHTML = OPTION_LIST.map(o =>
      `<button type="button" class="chip" data-opt="${esc(o)}">${esc(o)}</button>`).join('');
  }

  function syncDealFields() {
    const deal = $('#fDeal').value;
    const isSale = deal === '매매';
    const isJeonse = deal === '전세';
    $('#wrapRent').style.display = (isSale || isJeonse) ? 'none' : '';
    $('#wrapMaint').style.display = isSale ? 'none' : '';
    $('#lblDeposit').textContent = isSale ? '매매가 (만원)' : isJeonse ? '전세보증금 (만원)' : '보증금 (만원)';
  }

  function openForm(id) {
    const l = id ? findListing(id) : null;
    $('#formTitle').textContent = l ? '매물 수정' : '매물 등록';
    $('#fId').value = l ? l.id : '';
    $('#fGu').value = l ? l.gu : (state.filters.gu[0] || GU_LIST[0]);
    $('#fType').value = l ? l.type : '원룸';
    $('#fDeal').value = l ? l.deal : '월세';
    $('#fStatus').value = l ? l.status : '계약가능';
    $('#fBuilding').value = l ? l.building || '' : '';
    $('#fAddress').value = l ? l.address || '' : '';
    $('#fUnit').value = l ? l.unit || '' : '';
    $('#fFloor').value = l ? l.floor || '' : '';
    $('#fDeposit').value = l ? (num(l.deposit) || '') : '';
    $('#fRent').value = l ? (num(l.rent) || '') : '';
    $('#fMaint').value = l ? (num(l.maint) || '') : '';
    $('#fMaintItems').value = l ? l.maintItems || '' : '';
    $('#fDoorPw').value = l ? l.doorPw || '' : '';
    $('#fUnitPw').value = l ? l.unitPw || '' : '';
    $('#fLandlordName').value = l ? l.landlordName || '' : '';
    $('#fLandlordPhone').value = l ? l.landlordPhone || '' : '';
    $('#fManagerName').value = l ? l.managerName || '' : '';
    $('#fManagerPhone').value = l ? l.managerPhone || '' : '';
    $('#fVacantAt').value = l ? l.vacantAt || '' : todayISO();
    $('#fAgent').value = l ? l.agent || '' : (state.settings.agent || '');
    $('#fMemo').value = l ? l.memo || '' : '';

    const opts = new Set(l ? (l.options || []) : []);
    $$('#fOptions .chip').forEach(c => c.classList.toggle('on', opts.has(c.dataset.opt)));

    syncDealFields();
    $('#formModal').hidden = false;
    setTimeout(() => $('#fBuilding').focus(), 60);
  }

  function closeForm() { $('#formModal').hidden = true; }

  function saveForm(e) {
    e.preventDefault();
    const id = $('#fId').value;
    const existing = id ? findListing(id) : null;
    const data = {
      id: id || uid(),
      gu: $('#fGu').value,
      type: $('#fType').value,
      deal: $('#fDeal').value,
      status: $('#fStatus').value,
      building: $('#fBuilding').value.trim(),
      address: $('#fAddress').value.trim(),
      unit: $('#fUnit').value.trim(),
      floor: $('#fFloor').value.trim(),
      deposit: num($('#fDeposit').value),
      rent: ($('#fDeal').value === '월세') ? num($('#fRent').value) : 0,
      maint: ($('#fDeal').value === '매매') ? 0 : num($('#fMaint').value),
      maintItems: $('#fMaintItems').value.trim(),
      doorPw: $('#fDoorPw').value.trim(),
      unitPw: $('#fUnitPw').value.trim(),
      landlordName: $('#fLandlordName').value.trim(),
      landlordPhone: $('#fLandlordPhone').value.trim(),
      managerName: $('#fManagerName').value.trim(),
      managerPhone: $('#fManagerPhone').value.trim(),
      vacantAt: $('#fVacantAt').value,
      agent: $('#fAgent').value.trim(),
      options: $$('#fOptions .chip.on').map(c => c.dataset.opt),
      memo: $('#fMemo').value.trim(),
      createdAt: existing ? existing.createdAt : nowISO(),
      updatedAt: nowISO(),
    };
    if (!data.building) { toast('건물명을 입력해 주세요.'); return; }
    if ($('#fDeposit').value === '' && data.deal !== '월세') { toast('보증금(매매가)을 입력해 주세요.'); return; }

    if (existing) {
      state.listings = state.listings.map(l => l.id === data.id ? data : l);
    } else {
      state.listings.push(data);
    }
    state.settings.agent = data.agent || state.settings.agent;
    saveSettings();
    saveListings();
    state.selectedId = data.id;
    closeForm();
    renderAll();
    pushListing(data);
    toast(existing ? '매물을 수정했습니다.' : '매물을 등록했습니다.');
  }

  function deleteListing(id) {
    const l = findListing(id);
    if (!l) return;
    if (!confirm(`"${l.building} ${l.unit}" 매물을 삭제할까요?\n삭제한 매물은 되돌릴 수 없습니다.`)) return;
    state.listings = state.listings.filter(x => x.id !== id);
    state.carts.forEach(c => { c.items = c.items.filter(i => i.id !== id); });
    if (state.selectedId === id) state.selectedId = null;
    saveListings(); saveCarts();
    closeDetailMobile();
    renderAll();
    pushDelete(id);
    toast('삭제했습니다.');
  }

  function duplicateListing(id) {
    const l = findListing(id);
    if (!l) return;
    const copy = Object.assign({}, l, {
      id: uid(),
      building: l.building,
      createdAt: nowISO(), updatedAt: nowISO(),
    });
    state.listings.push(copy);
    saveListings();
    state.selectedId = copy.id;
    renderAll();
    pushListing(copy);
    toast('매물을 복사했습니다. 내용을 수정해 주세요.');
    openForm(copy.id);
  }

  function setStatus(id, status) {
    const l = findListing(id);
    if (!l) return;
    l.status = status;
    l.updatedAt = nowISO();
    saveListings(); renderAll();
    pushListing(l);
    toast(`상태를 "${status}"로 바꿨습니다.`);
  }

  /* ---------------- 장바구니 ---------------- */
  function currentCart() {
    return state.carts.find(c => c.id === state.cartId) || null;
  }
  function isInCurrentCart(id) {
    const c = currentCart();
    return !!(c && c.items.some(i => i.id === id));
  }
  function ensureCart() {
    let c = currentCart();
    if (!c) {
      c = { id: 'c' + Date.now().toString(36), name: `손님 ${state.carts.length + 1}`, items: [], createdAt: nowISO() };
      state.carts.push(c);
      state.cartId = c.id;
      saveCarts();
    }
    return c;
  }
  function toggleCartItem(id) {
    const c = ensureCart();
    const i = c.items.findIndex(x => x.id === id);
    if (i >= 0) { c.items.splice(i, 1); toast('장바구니에서 뺐습니다.'); }
    else {
      const l = findListing(id);
      c.items.push({ id, addedAt: nowISO() });
      toast(`"${l ? l.building : ''}" 담았습니다.`);
    }
    saveCarts();
    renderList(); renderDetail(); renderCartBadge(); renderCartItems(); renderBrief(); renderCartSelect();
  }

  function renderCartBadge() {
    const c = currentCart();
    const n = c ? c.items.length : 0;
    $('#cartBadge').hidden = n === 0;
    $('#cartBadge').textContent = n;
    $('#tabCartBadge').hidden = n === 0;
    $('#tabCartBadge').textContent = n;
  }

  function renderCartSelect() {
    const sel = $('#cartSelect');
    if (!sel) return;
    sel.innerHTML = state.carts.map(c =>
      `<option value="${esc(c.id)}"${c.id === state.cartId ? ' selected' : ''}>${esc(c.name)} (${c.items.length})</option>`).join('');
    const c = currentCart();
    $('#cartMeta').innerHTML = c
      ? `<span>${c.items.length}건 담김</span><span>·</span><span>${esc((c.createdAt || '').slice(0, 10))} 생성</span>
         <span class="gap" style="flex:1"></span>
         <button class="btn btn-text btn-sm" data-act="rename-cart">이름 변경</button>
         <button class="btn btn-text btn-sm danger" data-act="delete-cart">삭제</button>`
      : '<span>손님을 추가해 주세요.</span>';

    const add = $('#cartAddSelect');
    const inCart = new Set(c ? c.items.map(i => i.id) : []);
    const opts = state.listings
      .slice()
      .sort((a, b) => (a.gu + a.building).localeCompare(b.gu + b.building))
      .map(l => `<option value="${esc(l.id)}"${inCart.has(l.id) ? ' disabled' : ''}>[${esc(l.gu)}] ${esc(l.building)} ${esc(l.unit || '')} — ${priceText(l)}${inCart.has(l.id) ? ' (담김)' : ''}</option>`).join('');
    add.innerHTML = opts || '<option value="">등록된 매물이 없습니다</option>';
  }

  function renderCartItems() {
    const c = currentCart();
    const box = $('#cartItems');
    if (!c || !c.items.length) {
      box.innerHTML = `<div class="cart-empty">아직 담은 매물이 없습니다.<br>목록의 ♡ 또는 상세의 <b>담기</b>로 추가하세요.</div>`;
      return;
    }
    box.innerHTML = c.items.map(it => {
      const l = findListing(it.id);
      if (!l) return `<div class="cart-item"><div class="ci-main"><div class="ci-title masked">삭제된 매물</div></div><button class="btn btn-text btn-sm danger" data-act="cart-remove" data-id="${esc(it.id)}">빼기</button></div>`;
      return `<div class="cart-item">
        <div class="ci-main">
          <div class="ci-title">${esc(l.building)} ${esc(l.unit || '')}</div>
          <div class="ci-sub">${esc(l.gu)} · ${esc(l.type)} · ${esc(l.deal)}</div>
          <div class="ci-price">${priceText(l)}</div>
        </div>
        <button class="btn btn-text btn-sm danger" data-act="cart-remove" data-id="${esc(l.id)}">빼기</button>
      </div>`;
    }).join('');
  }

  function briefText(cart, { memo = false } = {}) {
    if (!cart) return '';
    const items = cart.items.map(i => findListing(i.id)).filter(Boolean);
    if (!items.length) return '';
    const d = new Date();
    const lines = [];
    lines.push(`[정부동산중개] 손님 관심 매물 ${items.length}건`);
    lines.push(`${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} 기준`);
    items.forEach((l, i) => {
      lines.push('');
      lines.push(`${i + 1}. ${l.building || '건물'} ${l.unit || ''}`.trim());
      lines.push(`· ${l.gu} ${l.type} · ${l.deal}`);
      if (l.address) lines.push(`· ${l.address}${l.floor ? ' ' + l.floor : ''}`);
      if (l.deal === '월세') lines.push(`· 보증금 ${won(l.deposit)} / 월세 ${won(l.rent)}${num(l.maint) ? ` / 관리비 ${won(l.maint)}` : ''}`);
      else lines.push(`· ${l.deal} ${won(l.deposit)}${num(l.maint) ? ` / 관리비 ${won(l.maint)}` : ''}`);
      if (l.maintItems) lines.push(`· 관리비 포함: ${l.maintItems}`);
      if (l.options && l.options.length) lines.push(`· 옵션: ${l.options.join(', ')}`);
      if (l.vacantAt) lines.push(`· 공실확인: ${l.vacantAt}`);
      if (l.agent) lines.push(`· 담당: ${l.agent}`);
      if (memo && l.memo) lines.push(`· 메모: ${l.memo}`);
    });
    lines.push('');
    lines.push('※ 집주인 연락처와 출입 비밀번호는 안내하지 않습니다.');
    lines.push('문의: 정부동산중개');
    return lines.join('\n');
  }

  function renderBrief() {
    const c = currentCart();
    const memo = $('#briefMemo').checked;
    const txt = briefText(c, { memo });
    $('#briefPreview').textContent = txt || '매물을 담으면 여기에 손님용 브리핑이 만들어집니다.\n집주인·관리인 연락처와 비밀번호는 자동으로 빠집니다.';
    $('#btnCopyBrief').disabled = !txt;
    $('#btnShareBrief').disabled = !txt;
  }

  /* ---------------- 패널 열기/닫기 ---------------- */
  function openPanel(which) {
    $('#scrim').hidden = false;
    $('#cartPanel').hidden = which !== 'cart';
    $('#settingsPanel').hidden = which !== 'settings';
    if (which === 'cart') { renderCartSelect(); renderCartItems(); renderBrief(); }
    if (which === 'settings') { fillSettings(); }
    setTab(which === 'cart' ? 'cart' : 'settings');
    document.body.style.overflow = 'hidden';
  }
  function closePanels() {
    $('#cartPanel').hidden = true;
    $('#settingsPanel').hidden = true;
    const detailOpen = $('#detailPane').classList.contains('open');
    if (!detailOpen) $('#scrim').hidden = true;
    document.body.style.overflow = detailOpen ? 'hidden' : '';
    setTab('list');
  }
  function isMobile() { return window.matchMedia('(max-width: 860px)').matches; }

  function setTab(name) {
    $$('#tabbar .tab').forEach(t => t.classList.toggle('is-active', t.dataset.tab === name));
  }

  /* ---------------- 설정 ---------------- */
  function fillSettings() {
    $('#sbUrl').value = state.settings.supabase.url || '';
    $('#sbKey').value = state.settings.supabase.key || '';
    $('#sqlText').textContent = SQL_GUIDE;
    $('#appVer').textContent = VERSION;
    updateSbStatus();
  }

  function updateSbStatus() {
    const el = $('#sbStatus');
    if (state.sbOn) {
      el.className = 'sb-status ok';
      el.textContent = '● 실시간 공유 중 — 전 직원이 같은 매물장을 봅니다';
      $('#syncDot').hidden = false;
      $('#syncDot').className = 'sync-dot';
      $('#syncDot').title = '실시간 공유 중';
    } else {
      el.className = 'sb-status';
      el.textContent = '연결 안 됨 · 이 기기에만 저장';
      $('#syncDot').hidden = true;
    }
  }
  function setSbStatus(cls, msg) {
    const el = $('#sbStatus');
    el.className = 'sb-status ' + cls;
    el.textContent = msg;
  }

  async function loadSupabaseLib() {
    if (window.supabase && window.supabase.createClient) return;
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/supabase.js';
      s.onload = resolve;
      s.onerror = () => reject(new Error('연결 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.'));
      document.head.appendChild(s);
    });
    if (!window.supabase) throw new Error('연결 라이브러리를 불러오지 못했습니다.');
  }

  async function connectSupabase(url, key, quiet) {
    setSbStatus('busy', '연결 확인 중…');
    try {
      await loadSupabaseLib();
      const client = window.supabase.createClient(url, key, { auth: { persistSession: false } });
      const { data, error } = await client.from('listings').select('id,data,deleted,updated_at').limit(2000);
      if (error) throw new Error(friendlySbError(error));

      // merge
      const remote = data || [];
      const remoteById = new Map(remote.map(r => [r.id, r]));
      const localById = new Map(state.listings.map(l => [l.id, l]));
      let changed = false;

      remote.forEach(r => {
        const l = localById.get(r.id);
        if (r.deleted) {
          if (l) { state.listings = state.listings.filter(x => x.id !== r.id); changed = true; }
          return;
        }
        const dataObj = typeof r.data === 'string' ? safeJSON(r.data) : r.data;
        if (!dataObj) return;
        if (!l) { state.listings.push(dataObj); changed = true; }
        else if (new Date(r.updated_at).getTime() > new Date(l.updatedAt || 0).getTime()) {
          state.listings = state.listings.map(x => x.id === r.id ? dataObj : x);
          changed = true;
        }
      });
      if (changed) { saveListings(); renderAll(); }

      // push local-only / newer
      const toPush = state.listings.filter(l => {
        const r = remoteById.get(l.id);
        return !r || new Date(l.updatedAt || 0).getTime() > new Date(r.updated_at).getTime();
      });
      for (const l of toPush) { await pushListing(l, true); }

      state.sb = client;
      state.sbOn = true;
      state.settings.supabase = { url, key, on: true };
      saveSettings();
      updateSbStatus();
      subscribeRealtime(client);
      if (!quiet) toast('실시간 공유에 연결했습니다.');
    } catch (err) {
      state.sbOn = false;
      setSbStatus('err', '연결 실패: ' + (err.message || err));
    }
  }

  function safeJSON(s) { try { return JSON.parse(s); } catch (e) { return null; } }

  function friendlySbError(err) {
    const msg = err.message || String(err);
    if (err.code === '42P01' || /relation .* does not exist/i.test(msg)) {
      return 'listings 테이블이 없습니다. 아래 "Supabase 테이블 SQL"을 SQL Editor에서 실행해 주세요.';
    }
    if (/Invalid API key|JWT/i.test(msg)) return 'anon key가 올바르지 않습니다. Supabase 설정에서 복사한 key를 확인해 주세요.';
    if (/Failed to fetch|NetworkError|fetch/i.test(msg)) return 'Project URL에 연결하지 못했습니다. URL을 확인해 주세요.';
    return msg;
  }

  function subscribeRealtime(client) {
    if (state.sbChannel) { try { client.removeChannel(state.sbChannel); } catch (e) { } state.sbChannel = null; }
    state.sbChannel = client.channel('jh-listings-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'listings' }, payload => {
        const row = payload.new;
        if (!row || !row.id) return;
        if (payload.eventType === 'DELETE') {
          state.listings = state.listings.filter(l => l.id !== payload.old.id);
          saveListings(); renderAll(); return;
        }
        if (row.deleted) {
          state.listings = state.listings.filter(l => l.id !== row.id);
          saveListings(); renderAll(); return;
        }
        const dataObj = typeof row.data === 'string' ? safeJSON(row.data) : row.data;
        if (!dataObj) return;
        const idx = state.listings.findIndex(l => l.id === row.id);
        if (idx >= 0) state.listings[idx] = dataObj; else state.listings.push(dataObj);
        saveListings(); renderAll();
      })
      .subscribe(status => {
        if (status === 'SUBSCRIBED') { state.sbOn = true; updateSbStatus(); }
      });
  }

  async function pushListing(l, quiet) {
    if (!state.sb) return;
    try {
      const { error } = await state.sb.from('listings').upsert({
        id: l.id, data: l, deleted: false, updated_at: l.updatedAt || nowISO()
      });
      if (error && !quiet) toast('공유 서버 저장 실패: ' + error.message);
    } catch (e) { if (!quiet) toast('공유 서버에 저장하지 못했습니다.'); }
  }
  async function pushDelete(id) {
    if (!state.sb) return;
    try {
      await state.sb.from('listings').upsert({ id, data: {}, deleted: true, updated_at: nowISO() });
    } catch (e) { }
  }

  function disconnectSupabase() {
    if (state.sbChannel && state.sb) { try { state.sb.removeChannel(state.sbChannel); } catch (e) { } }
    state.sb = null; state.sbChannel = null; state.sbOn = false;
    state.settings.supabase.on = false;
    saveSettings();
    updateSbStatus();
    toast('실시간 공유를 해제했습니다. 이 기기에만 저장됩니다.');
  }

  /* ---------------- 백업 ---------------- */
  function exportJSON() {
    const payload = {
      app: 'jung-house', version: VERSION, exportedAt: nowISO(),
      listings: state.listings,
      carts: state.carts,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    const d = new Date();
    a.href = URL.createObjectURL(blob);
    a.download = `정부동산-매물장-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    toast('JSON 파일을 내보냈습니다.');
  }

  function importJSON(file) {
    const reader = new FileReader();
    reader.onload = () => {
      const obj = safeJSON(String(reader.result));
      if (!obj || !Array.isArray(obj.listings)) { toast('매물장 파일이 아닙니다.'); return; }
      const inc = obj.listings.filter(l => l && l.id);
      if (!inc.length) { toast('불러올 매물이 없습니다.'); return; }
      const merge = confirm(`매물 ${inc.length}건을 불러옵니다.\n\n확인 = 기존 매물에 합치기\n취소 = 취소`);
      if (!merge) return;
      const map = new Map(state.listings.map(l => [l.id, l]));
      inc.forEach(l => {
        const cur = map.get(l.id);
        if (!cur || new Date(l.updatedAt || 0) > new Date(cur.updatedAt || 0)) map.set(l.id, l);
      });
      state.listings = Array.from(map.values());
      if (Array.isArray(obj.carts) && obj.carts.length) {
        const cm = new Map(state.carts.map(c => [c.id, c]));
        obj.carts.forEach(c => { if (c && c.id && !cm.has(c.id)) cm.set(c.id, c); });
        state.carts = Array.from(cm.values());
        saveCarts();
      }
      saveListings();
      renderAll();
      toast(`${inc.length}건을 불러왔습니다.`);
      if (state.sb) inc.forEach(l => pushListing(l, true));
    };
    reader.readAsText(file, 'utf-8');
  }

  /* ---------------- 잠금 ---------------- */
  async function ensurePin() {
    if (!state.settings.passcode) {
      state.pinIsDefault = true;
      state.settings.passcode = await hashPin('1015');
      saveSettings();
    } else {
      state.pinIsDefault = (state.settings.passcode === await hashPin('1015'));
    }
    const foot = document.querySelector('.lock-foot');
    if (foot) foot.innerHTML = state.pinIsDefault
      ? '기본 코드는 <b>1015</b> 입니다. 설정에서 바꿀 수 있습니다.'
      : '접속 코드는 관리자(설정)에서 확인하세요.';
  }

  async function tryUnlock(pin) {
    const h = await hashPin(pin);
    if (h === state.settings.passcode) {
      sessionStorage.setItem(SESSION_KEY, '1');
      $('#lockScreen').hidden = true;
      $('#app').hidden = false;
      $('#lockInput').value = '';
      $('#lockError').textContent = '';
      renderAll();
      handleShortcut();
      return true;
    }
    $('#lockError').textContent = '코드가 맞지 않습니다. 다시 입력해 주세요.';
    const lock = $('#lockScreen');
    lock.classList.remove('shake');
    void lock.offsetWidth;
    lock.classList.add('shake');
    $('#lockInput').value = '';
    $('#lockInput').focus();
    return false;
  }

  function lockApp() {
    sessionStorage.removeItem(SESSION_KEY);
    closePanels();
    $('#detailPane').classList.remove('open');
    $('#app').hidden = true;
    $('#lockScreen').hidden = false;
    $('#lockInput').value = '';
    setTimeout(() => $('#lockInput').focus(), 100);
  }

  function unlocked() {
    try { return sessionStorage.getItem(SESSION_KEY) === '1'; } catch (e) { return false; }
  }

  /* ---------------- 상세(모바일) ---------------- */
  function selectListing(id) {
    state.selectedId = id;
    renderList();
    renderDetail();
    if (isMobile()) {
      $('#detailPane').classList.add('open');
      $('#scrim').hidden = false;
      document.body.style.overflow = 'hidden';
    }
  }
  function closeDetailMobile() {
    $('#detailPane').classList.remove('open');
    if (isMobile()) { $('#scrim').hidden = true; document.body.style.overflow = ''; }
  }

  /* ---------------- 이벤트 ---------------- */
  function wire() {
    // 잠금
    $('#lockForm').addEventListener('submit', async e => {
      e.preventDefault();
      const pin = $('#lockInput').value.trim();
      if (!pin) { $('#lockError').textContent = '접속 코드를 입력해 주세요.'; return; }
      await tryUnlock(pin);
    });
    $('#keypad').addEventListener('click', e => {
      const b = e.target.closest('button[data-key]');
      if (!b) return;
      const k = b.dataset.key;
      const input = $('#lockInput');
      if (k === 'clear') input.value = '';
      else if (k === 'back') input.value = input.value.slice(0, -1);
      else if (input.value.length < 8) input.value += k;
      $('#lockError').textContent = '';
      input.focus();
    });

    // 헤더
    $('#brandHome').addEventListener('click', () => {
      closePanels(); closeDetailMobile();
      state.selectedId = null;
      state.filters = { gu: [], type: [], deal: [], status: [], deposit: '', rent: '', q: '', sort: 'recent' };
      $('#searchInput').value = ''; $('#maxDeposit').value = ''; $('#maxRent').value = '';
      $('#sortSelect').value = 'recent';
      renderAll();
    });
    $('#btnNewTop').addEventListener('click', () => openForm());
    $('#btnCart').addEventListener('click', () => openPanel('cart'));
    $('#btnSettings').addEventListener('click', () => openPanel('settings'));

    $('#searchInput').addEventListener('input', debounce(() => {
      state.filters.q = $('#searchInput').value;
      renderList();
    }, 130));

    $('#sortSelect').addEventListener('change', () => {
      state.filters.sort = $('#sortSelect').value;
      renderList();
    });

    // 필터
    $('#chipGu').addEventListener('click', chipHandler);
    $('#chipType').addEventListener('click', chipHandler);
    $('#chipDeal').addEventListener('click', chipHandler);
    $('#chipStatus').addEventListener('click', chipHandler);
    function chipHandler(e) {
      const b = e.target.closest('.chip');
      if (!b) return;
      const g = b.dataset.group, v = b.dataset.val;
      const arr = state.filters[g];
      const i = arr.indexOf(v);
      if (i >= 0) arr.splice(i, 1); else arr.push(v);
      renderChips(); renderList();
    }
    $('#maxDeposit').addEventListener('input', debounce(() => { state.filters.deposit = $('#maxDeposit').value; renderList(); }, 250));
    $('#maxRent').addEventListener('input', debounce(() => { state.filters.rent = $('#maxRent').value; renderList(); }, 250));
    $('#btnResetFilters').addEventListener('click', () => {
      state.filters = { gu: [], type: [], deal: [], status: [], deposit: '', rent: '', q: $('#searchInput').value, sort: state.filters.sort };
      $('#maxDeposit').value = ''; $('#maxRent').value = '';
      renderChips(); renderList();
    });
    $('#btnFilterMobile').addEventListener('click', () => {
      $('#filters').classList.toggle('open');
    });
    $('#btnApplyFilter').addEventListener('click', () => {
      $('#filters').classList.remove('open');
      renderList();
    });

    // 동적 클릭
    document.addEventListener('click', e => {
      const el = e.target.closest('[data-act]');
      if (!el) return;
      const act = el.dataset.act, id = el.dataset.id;
      switch (act) {
        case 'select': selectListing(id); break;
        case 'open-cart': openPanel('cart'); break;
        case 'new': openForm(); break;
        case 'edit': openForm(id); break;
        case 'dup': duplicateListing(id); break;
        case 'del': deleteListing(id); break;
        case 'status': setStatus(id, el.dataset.status); break;
        case 'cart-toggle': toggleCartItem(id); break;
        case 'cart-remove': {
          const c = currentCart();
          if (c) { c.items = c.items.filter(i => i.id !== id); saveCarts(); renderAll(); toast('장바구니에서 뺐습니다.'); }
          break;
        }
        case 'reveal': {
          const key = id + ':' + el.dataset.field;
          state.reveal[key] = !state.reveal[key];
          renderDetail();
          break;
        }
        case 'close-detail': closeDetailMobile(); break;
        case 'rename-cart': {
          const c = currentCart(); if (!c) break;
          const v = prompt('손님 이름을 입력하세요', c.name);
          if (v && v.trim()) { c.name = v.trim(); saveCarts(); renderCartSelect(); renderBrief(); }
          break;
        }
        case 'delete-cart': {
          const c = currentCart(); if (!c) break;
          if (!confirm(`"${c.name}" 장바구니를 삭제할까요?`)) break;
          state.carts = state.carts.filter(x => x.id !== c.id);
          if (!state.carts.length) state.carts.push({ id: 'c' + Date.now().toString(36), name: '손님 1', items: [], createdAt: nowISO() });
          state.cartId = state.carts[0].id;
          saveCarts(); renderAll();
          break;
        }
      }
    });

    // 상세: 카드 키보드
    $('#listingList').addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target.classList.contains('card')) selectListing(e.target.dataset.id);
    });

    // 패널 닫기
    $('#scrim').addEventListener('click', () => {
      if ($('#detailPane').classList.contains('open')) closeDetailMobile();
      closePanels();
    });
    $$('[data-close-panel]').forEach(b => b.addEventListener('click', closePanels));

    // 하단 탭
    $('#tabbar').addEventListener('click', e => {
      const t = e.target.closest('.tab');
      if (!t) return;
      const tab = t.dataset.tab;
      if (tab === 'new') { openForm(); return; }
      if (tab === 'list') { closePanels(); closeDetailMobile(); setTab('list'); return; }
      openPanel(tab);
    });

    // 폼
    $('#formClose').addEventListener('click', closeForm);
    $('#formCancel').addEventListener('click', closeForm);
    $('#listingForm').addEventListener('submit', saveForm);
    $('#fDeal').addEventListener('change', syncDealFields);
    $('#fOptions').addEventListener('click', e => {
      const b = e.target.closest('.chip');
      if (b) b.classList.toggle('on');
    });
    $('#formModal').addEventListener('click', e => { if (e.target.id === 'formModal') closeForm(); });

    // 장바구니
    $('#cartSelect').addEventListener('change', () => {
      state.cartId = $('#cartSelect').value;
      renderCartItems(); renderBrief(); renderCartBadge(); renderList(); renderDetail();
    });
    $('#btnNewCart').addEventListener('click', () => {
      const c = { id: 'c' + Date.now().toString(36), name: `손님 ${state.carts.length + 1}`, items: [], createdAt: nowISO() };
      state.carts.push(c);
      state.cartId = c.id;
      saveCarts();
      renderAll();
      const v = prompt('손님 이름을 입력하세요', c.name);
      if (v && v.trim()) { c.name = v.trim(); saveCarts(); renderCartSelect(); }
    });
    $('#btnCartAdd').addEventListener('click', () => {
      const id = $('#cartAddSelect').value;
      if (!id) return;
      toggleCartItem(id);
    });
    $('#briefMemo').addEventListener('change', renderBrief);
    $('#btnCopyBrief').addEventListener('click', async () => {
      const txt = briefText(currentCart(), { memo: $('#briefMemo').checked });
      if (!txt) return;
      const ok = await copyText(txt);
      toast(ok ? '브리핑 텍스트를 복사했습니다. 카톡에 붙여넣으세요.' : '복사하지 못했습니다. 미리보기를 길게 눌러 복사해 주세요.');
    });
    $('#btnShareBrief').addEventListener('click', async () => {
      const txt = briefText(currentCart(), { memo: $('#briefMemo').checked });
      if (!txt) return;
      if (navigator.share) {
        try { await navigator.share({ text: txt, title: '정부동산중개 손님 브리핑' }); return; } catch (e) { }
      }
      const ok = await copyText(txt);
      toast(ok ? '복사했습니다. 카톡에 붙여넣으세요.' : '공유를 지원하지 않는 브라우저입니다.');
    });

    // 설정
    $('#btnChangePass').addEventListener('click', async () => {
      const cur = $('#pcCurrent').value.trim();
      const nxt = $('#pcNew').value.trim();
      if (!/^\d{4,8}$/.test(nxt)) { toast('새 코드는 숫자 4~8자리로 정해 주세요.'); return; }
      if ((await hashPin(cur)) !== state.settings.passcode) { toast('현재 코드가 맞지 않습니다.'); return; }
      state.settings.passcode = await hashPin(nxt);
      state.pinIsDefault = (nxt === '1015');
      saveSettings();
      $('#pcCurrent').value = ''; $('#pcNew').value = '';
      toast('접속 코드를 바꿨습니다.');
    });
    $('#btnExport').addEventListener('click', exportJSON);
    $('#btnImport').addEventListener('click', () => $('#importFile').click());
    $('#importFile').addEventListener('change', e => {
      const f = e.target.files && e.target.files[0];
      if (f) importJSON(f);
      e.target.value = '';
    });
    $('#btnSeed').addEventListener('click', () => {
      if (!confirm('예시 매물 4건을 다시 넣을까요? (이미 있으면 중복으로 들어갑니다)')) return;
      const now = nowISO();
      sampleListings().forEach(s => {
        state.listings.push(Object.assign({}, s, { id: uid(), createdAt: now, updatedAt: now }));
      });
      saveListings(); renderAll(); toast('예시 매물을 넣었습니다.');
    });
    $('#btnWipe').addEventListener('click', () => {
      if (!confirm('모든 매물을 삭제할까요? 되돌릴 수 없습니다.')) return;
      if (!confirm('정말 삭제합니다. JSON 백업을 받아 두셨나요?')) return;
      state.listings = [];
      state.selectedId = null;
      state.carts.forEach(c => { c.items = []; });
      saveCarts(); saveListings(); renderAll(); toast('모든 매물을 삭제했습니다.');
    });
    $('#btnSbConnect').addEventListener('click', () => {
      const url = $('#sbUrl').value.trim().replace(/\/+$/, '');
      const key = $('#sbKey').value.trim();
      if (!/^https:\/\/.+\.supabase\.co$/.test(url)) { setSbStatus('err', 'Project URL 형식이 올바르지 않습니다. (https://xxxx.supabase.co)'); return; }
      if (!key) { setSbStatus('err', 'anon public key를 입력해 주세요.'); return; }
      connectSupabase(url, key, false);
    });
    $('#btnSbDisconnect').addEventListener('click', disconnectSupabase);
    $('#btnCopySql').addEventListener('click', async () => {
      const ok = await copyText(SQL_GUIDE);
      toast(ok ? 'SQL을 복사했습니다. Supabase SQL Editor에 붙여넣으세요.' : '복사하지 못했습니다.');
    });
    $('#btnInstall').addEventListener('click', async () => {
      if (window.__deferredInstall) {
        window.__deferredInstall.prompt();
        const res = await window.__deferredInstall.userChoice;
        window.__deferredInstall = null;
        if (res && res.outcome === 'accepted') toast('앱을 설치했습니다.');
        return;
      }
      toast('브라우저 메뉴에서 "홈 화면에 추가"(또는 "앱 설치")를 눌러 주세요.');
    });
    $('#btnLock').addEventListener('click', lockApp);

    // ESC
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      if (!$('#formModal').hidden) closeForm();
      else if (!$('#settingsPanel').hidden || !$('#cartPanel').hidden) closePanels();
      else if ($('#detailPane').classList.contains('open')) closeDetailMobile();
      else $('#filters').classList.remove('open');
    });

    // 화면 크기 변경 시 모바일 상세 닫힘 정리
    window.addEventListener('resize', debounce(() => {
      if (!isMobile()) {
        $('#detailPane').classList.remove('open');
        $('#scrim').hidden = (!$('#cartPanel').hidden || !$('#settingsPanel').hidden) ? false : true;
        document.body.style.overflow = '';
      }
    }, 150));
  }

  function debounce(fn, ms) {
    let t = null;
    return function () { clearTimeout(t); const a = arguments; t = setTimeout(() => fn.apply(null, a), ms); };
  }

  /* ---------------- PWA ---------------- */
  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'https:' && location.hostname !== 'localhost') return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => { });
    });
  }

  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    window.__deferredInstall = e;
  });

  /* ---------------- init ---------------- */
  async function init() {
    loadData();
    await ensurePin();
    buildFormStatics();
    wire();

    if (unlocked()) {
      $('#lockScreen').hidden = true;
      $('#app').hidden = false;
      renderAll();
    } else {
      $('#app').hidden = true;
      setTimeout(() => $('#lockInput').focus(), 150);
    }

    registerSW();
    handleShortcut();

    if (state.settings.supabase.on && state.settings.supabase.url && state.settings.supabase.key) {
      connectSupabase(state.settings.supabase.url, state.settings.supabase.key, true);
    }
  }

  function handleShortcut() {
    const action = new URLSearchParams(location.search).get('action');
    if (!action) return;
    if (!unlocked()) return;
    if (action === 'new') openForm();
    else if (action === 'cart') openPanel('cart');
    history.replaceState(null, '', location.pathname);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
