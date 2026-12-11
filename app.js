(() => {
  'use strict';

  const SITE_NAME = 'Calendar'; // 브라우저 탭에 표시되는 이름 (고정)
  document.title = SITE_NAME;

  /* ========== 유틸 ========== */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const pad = (n) => String(n).padStart(2, '0');
  const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const startOfWeek = (d) => addDays(d, -d.getDay()); // 일요일 시작
  const toMin = (t) => { const [h, m] = (t || '0:0').split(':').map(Number); return h * 60 + m; };
  const fromMin = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DOW = ['일', '월', '화', '수', '목', '금', '토'];
  const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // 월요일부터 표시
  const today = () => fmt(new Date());
  const holiday = (ds) => (window.KoreanHolidays ? window.KoreanHolidays.get(ds) : null);
  const PIN = ''; // 고정 일정 핀 아이콘 표시 안 함

  /* ========== 저장소 ========== */
  const STORE = 'calendar.v1';
  const DEFAULT_CATS = [
    { id: 'work', name: '업무', color: '#0071e3' },
    { id: 'meeting', name: '회의', color: '#af52de' },
    { id: 'event', name: '이벤트', color: '#ff9500' },
    { id: 'personal', name: '개인', color: '#34c759' },
  ];

  function blank() {
    return { categories: clone(DEFAULT_CATS), events: [], fixed: [], notes: [], sites: [], aiStages: [], aiNodes: [], hidden: [], filter: [], view: 'month', page: 'calendar', _tomb: {} };
  }
  function normalize(s) {
    const b = blank();
    if (!s || typeof s !== 'object') return b;
    return {
      categories: Array.isArray(s.categories) && s.categories.length ? s.categories : b.categories,
      events: Array.isArray(s.events) ? s.events : [],
      fixed: Array.isArray(s.fixed) ? s.fixed : [],
      hidden: [],
      filter: Array.isArray(s.filter) ? s.filter : [],
      view: ['month', 'week', 'day'].includes(s.view) ? s.view : 'month',
      notes: Array.isArray(s.notes) ? s.notes : [],
      aiStages: Array.isArray(s.aiStages) ? s.aiStages : [],
      aiNodes: Array.isArray(s.aiNodes) ? s.aiNodes : [],
      sites: Array.isArray(s.sites) ? s.sites : [],
      page: ['notes', 'sites', 'ai'].includes(s.page) ? s.page : 'calendar',
      _tomb: s._tomb && typeof s._tomb === 'object' ? s._tomb : {},
    };
  }
  function load() {
    try { return normalize(JSON.parse(localStorage.getItem(STORE))); } catch { return blank(); }
  }
  function writeLocal() {
    try { localStorage.setItem(STORE, JSON.stringify(state)); }
    catch { toast('브라우저 저장소에 저장하지 못했어요'); }
  }
  function save() {
    const changed = stampChanges();
    writeLocal();
    if (changed) Sync.schedulePush();
  }

  /* ---------- 기기 연동: 항목별 변경 시각(_u)과 삭제 기록(_tomb) ---------- */
  const COLLS = ['events', 'fixed', 'notes', 'sites', 'categories', 'aiStages', 'aiNodes'];
  const ORDERED = ['sites', 'categories', 'notes', 'aiStages', 'aiNodes']; // 순서가 의미 있는 목록
  let lastSnap = null;
  const itemKey = (it) => { const { _u, ...rest } = it; return JSON.stringify(rest); };
  function snapshot(st) {
    const snap = {};
    for (const c of COLLS) {
      if (ORDERED.includes(c)) st[c].forEach((it, i) => { it._o = i; });
      snap[c] = new Map(st[c].map((it) => [it.id, itemKey(it)]));
    }
    return snap;
  }
  function stampChanges() {
    const now = Date.now();
    let changed = false;
    state._tomb = state._tomb || {};
    for (const c of COLLS) {
      if (ORDERED.includes(c)) state[c].forEach((it, i) => { it._o = i; });
      const prev = lastSnap ? lastSnap[c] : new Map();
      const seen = new Set();
      for (const it of state[c]) {
        seen.add(it.id);
        if (prev.get(it.id) !== itemKey(it)) { it._u = now; changed = true; }
      }
      for (const id of prev.keys()) {
        if (!seen.has(id)) { (state._tomb[c] = state._tomb[c] || {})[id] = now; changed = true; }
      }
    }
    lastSnap = snapshot(state);
    return changed;
  }
  function syncPayload(st) {
    const out = { _tomb: st._tomb || {} };
    for (const c of COLLS) out[c] = st[c];
    return out;
  }
  function mergeData(a, b) {
    if (!b) return syncPayload(a);
    const tomb = {};
    for (const c of COLLS) {
      tomb[c] = { ...((a._tomb || {})[c] || {}) };
      for (const [id, t] of Object.entries(((b._tomb || {})[c]) || {})) tomb[c][id] = Math.max(tomb[c][id] || 0, t);
    }
    const out = { _tomb: tomb };
    for (const c of COLLS) {
      const map = new Map();
      for (const it of (a[c] || [])) map.set(it.id, it);
      for (const it of (b[c] || [])) {
        const cur = map.get(it.id);
        if (!cur || (it._u || 0) > (cur._u || 0)) map.set(it.id, it);
      }
      let list = [...map.values()].filter((it) => !(tomb[c][it.id] >= (it._u || 0)));
      if (ORDERED.includes(c)) list.sort((x, y) => (x._o ?? 0) - (y._o ?? 0));
      out[c] = list;
    }
    if (!out.categories.length) out.categories = clone(DEFAULT_CATS);
    // 오래된 삭제 기록 정리 (90일)
    const cutoff = Date.now() - 90 * 864e5;
    for (const c of COLLS) for (const [id, t] of Object.entries(tomb[c])) if (t < cutoff) delete tomb[c][id];
    return out;
  }

  let state = load();
  // 예전 메모(순서 정보 없음)는 최근 수정 순으로 한 번 정렬
  if (state.notes.some((n) => n._o == null)) state.notes.sort((a, b) => (b.updated || 0) - (a.updated || 0));
  lastSnap = snapshot(state);
  let cursor = parse(today());
  let scrollTop = null; // 시간표 스크롤 위치 유지
  let selected = today(); // 모바일 월간 보기에서 선택한 날짜
  const mq = window.matchMedia('(max-width: 640px)');
  const isMobile = () => mq.matches;

  const catOf = (id) => state.categories.find((c) => c.id === id) || { id: '', name: '미분류', color: '#8e8e93' };

  /* ========== 일정 계산 ========== */
  const isRecurring = (ev) => ev.repeat && ev.repeat.freq && ev.repeat.freq !== 'none';

  function eventOn(ev, ds) {
    if (ds < ev.date) return false;
    if (!isRecurring(ev)) return ds === ev.date;
    if (ev.repeat.until && ds > ev.repeat.until) return false;
    if (ev.exdates && ev.exdates.includes(ds)) return false;
    const a = parse(ev.date), b = parse(ds);
    switch (ev.repeat.freq) {
      case 'daily': return true;
      case 'weekly': return a.getDay() === b.getDay();
      case 'monthly': return a.getDate() === b.getDate();
      case 'yearly': return a.getDate() === b.getDate() && a.getMonth() === b.getMonth();
      default: return false;
    }
  }
  function fixedOn(f, ds) {
    if (f.active === false) return false;
    if (f.from && ds < f.from) return false;
    if (f.until && ds > f.until) return false;
    return f.days.includes(parse(ds).getDay());
  }
  /* 완료 처리: 날짜별로 저장 (반복·고정 일정은 그날 것만 완료) */
  const isDone = (src, ds) => Array.isArray(src.doneDates) && src.doneDates.includes(ds);
  function toggleDone(kind, id, ds) {
    const src = (kind === 'fixed' ? state.fixed : state.events).find((x) => x.id === id);
    if (!src) return;
    const list = src.doneDates || [];
    const done = !list.includes(ds);
    src.doneDates = done ? [...list, ds] : list.filter((d) => d !== ds);
    scrollTop = $('.tg-scroll', view)?.scrollTop ?? null;
    const popDate = $('.day-pop', view)?.dataset.date;
    save(); render();
    if (popDate) requestAnimationFrame(() => requestAnimationFrame(() => openDayPop(popDate)));
    if (done) toast('완료했어요', () => toggleDone(kind, id, ds));
  }
  const CHECK = (i, big) => `<button type="button" class="check ${big ? 'big' : ''}" data-check data-kind="${i.kind}" data-id="${esc(i.id)}" data-date="${i.date}" aria-pressed="${i.done}" aria-label="${i.done ? '완료 취소' : '완료로 표시'}" style="--c:${esc(catOf(i.cat).color)}"></button>`;

  function itemsOn(ds) {
    const out = [];
    for (const e of state.events) {
      if (eventOn(e, ds)) out.push({ kind: 'event', id: e.id, title: withPlace(e), allDay: !!e.allDay, start: e.start, end: e.end, cat: e.cat, date: ds, memo: e.memo, done: isDone(e, ds) });
    }
    for (const f of state.fixed) {
      if (fixedOn(f, ds)) out.push({ kind: 'fixed', id: f.id, title: withPlace(f), allDay: false, start: f.start, end: f.end, cat: f.cat, date: ds, done: isDone(f, ds) });
    }
    return out
      .filter((i) => !state.filter.length || state.filter.includes(i.cat))
      .sort((a, b) => (b.allDay - a.allDay) || (a.start || '').localeCompare(b.start || '') || a.title.localeCompare(b.title));
  }
  function nextOccurrence(ev) {
    if (!isRecurring(ev)) return ev.date;
    let d = parse(today() > ev.date ? today() : ev.date);
    for (let i = 0; i < 800; i++, d = addDays(d, 1)) if (eventOn(ev, fmt(d))) return fmt(d);
    return ev.date;
  }
  function describeRepeat(ev) {
    const d = parse(ev.date);
    const until = ev.repeat.until ? ` (~${ev.repeat.until.slice(2).replace(/-/g, '.')})` : '';
    const map = {
      daily: '매일',
      weekly: `매주 ${DOW[d.getDay()]}요일`,
      monthly: `매월 ${d.getDate()}일`,
      yearly: `매년 ${d.getMonth() + 1}월 ${d.getDate()}일`,
    };
    return (map[ev.repeat.freq] || '') + until;
  }
  // 제목 끝 장소 표시: (1) / (외부)
  const placeTag = (src) => (src.external ? '(외부)' : src.room ? `(${src.room})` : '');
  const withPlace = (src) => (placeTag(src) ? `${src.title} ${placeTag(src)}` : src.title);

  function describeFixed(f) {
    const days = WEEK_ORDER.filter((d) => f.days.includes(d)).map((d) => DOW[d]);
    const label = days.length === 7 ? '매일' : days.join('·') === '월·화·수·목·금' ? '평일' : `매주 ${days.join('·')}`;
    let range = '';
    if (f.from || f.until) range = ` · ${f.from ? f.from.slice(2).replace(/-/g, '.') : ''}~${f.until ? f.until.slice(2).replace(/-/g, '.') : ''}`;
    return `${label} · ${f.start}–${f.end}${range}`;
  }
  const timeLabel = (i) => (i.allDay ? '종일' : i.end ? `${i.start}–${i.end}` : i.start);

  /* ========== 렌더링 ========== */
  const view = $('#view');

  function render() {
    renderHero();
    view.classList.toggle('is-month', state.view === 'month');
    if (state.view === 'month') renderMonth();
    else renderTimeGrid(state.view === 'week' ? 7 : 1);
    renderAgenda();
    renderLegend();
    renderSidebar();
  }

  function renderHero() {
    const y = cursor.getFullYear(), m = cursor.getMonth() + 1;
    const thisYear = new Date().getFullYear();
    const yr = (yy) => (yy === thisYear ? '' : `${yy}년 `);
    let title = '';
    if (state.view === 'month') {
      title = `${y}년 ${m}월`;
    } else if (state.view === 'week') {
      const s = startOfWeek(cursor), e = addDays(s, 6);
      title = s.getMonth() === e.getMonth()
        ? `${yr(s.getFullYear())}${s.getMonth() + 1}월 ${s.getDate()}일 – ${e.getDate()}일`
        : `${yr(s.getFullYear())}${s.getMonth() + 1}월 ${s.getDate()}일 – ${e.getMonth() + 1}월 ${e.getDate()}일`;
    } else {
      title = `${yr(y)}${m}월 ${cursor.getDate()}일 ${DOW[cursor.getDay()]}요일`;
    }
    $('#title').textContent = title;
    $$('#views button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === state.view)));
  }

  /* 사이드바 미니 달력 */
  let miniMonth = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
  let miniFollow = true; // 큰 달력을 넘기면 미니 달력도 따라감
  function renderMini() {
    const y = miniMonth.getFullYear(), mo = miniMonth.getMonth();
    $('#mini-title').textContent = `${y}년 ${mo + 1}월`;
    const start = startOfWeek(miniMonth);
    const t = today();
    const active = state.view === 'month' ? selected : fmt(cursor);
    let html = DOW.map((d, i) => `<span class="mini-dow ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${d}</span>`).join('');
    for (let i = 0; i < 42; i++) {
      const d = addDays(start, i), ds = fmt(d);
      const has = itemsOn(ds).length > 0;
      const hol = holiday(ds);
      const cls = ['mini-day', (d.getDay() === 0 || hol) && 'sun', d.getDay() === 6 && !hol && 'sat', d.getMonth() !== mo && 'other', ds === t && 'today', ds === active && ds !== t && 'active', has && 'has'].filter(Boolean).join(' ');
      html += `<button class="${cls}" data-mini="${ds}" aria-label="${d.getMonth() + 1}월 ${d.getDate()}일${hol ? ' ' + hol : ''}"${hol ? ` title="${esc(hol)}"` : ''}>${d.getDate()}</button>`;
    }
    $('#mini-grid').innerHTML = html;
  }
  $('#mini-prev').addEventListener('click', () => { miniFollow = false; miniMonth = new Date(miniMonth.getFullYear(), miniMonth.getMonth() - 1, 1); renderMini(); });
  $('#mini-next').addEventListener('click', () => { miniFollow = false; miniMonth = new Date(miniMonth.getFullYear(), miniMonth.getMonth() + 1, 1); renderMini(); });
  $('#mini-grid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mini]');
    if (!b) return;
    const d = parse(b.dataset.mini);
    selected = b.dataset.mini;
    cursor = state.view === 'month' ? new Date(d.getFullYear(), d.getMonth(), 1) : d;
    miniFollow = true;
    if (state.page !== 'calendar') setPage('calendar'); else render();
  });

  function toggleFilter(id) {
    state.filter = state.filter.includes(id) ? state.filter.filter((x) => x !== id) : [...state.filter, id];
    if (state.filter.length >= state.categories.length) state.filter = [];
    save(); render();
  }

  function renderSidebar() {
    renderSites();
    if (miniFollow) miniMonth = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    renderMini();
    const now = new Date();
    $('#side-day').textContent = now.getDate();
    $('#side-month').textContent = `${now.getFullYear()}년 ${now.getMonth() + 1}월`;
    const hol = holiday(today());
    $('#side-week').textContent = `${DOW[now.getDay()]}요일${hol ? ' · ' + hol : ''}`;
    $$('[data-page]').forEach((b) => b.classList.toggle('active', b.dataset.page === state.page));
    $('#note-count').textContent = state.notes.length || '';
    const fActive = state.filter.length > 0;
    $('#side-cats').innerHTML = state.categories.map((c) => {
      const on = state.filter.includes(c.id);
      return `<button class="side-cat ${on ? 'on' : ''} ${fActive && !on ? 'dim' : ''}" data-cat="${esc(c.id)}" style="--c:${esc(c.color)}" aria-pressed="${on}" title="${on ? '다시 누르면 선택 해제' : '이 카테고리만 보기'}">
        <span class="side-check"></span><span class="side-cat-name">${esc(c.name)}</span></button>`;
    }).join('') + (fActive ? '<button class="side-cat-all" data-cat-all>전체 보기</button>' : '');
    const fx = [...state.fixed].sort((a, b) => a.start.localeCompare(b.start));
    $('#side-fixed').innerHTML = fx.length
      ? fx.map((f) => `<button class="side-fx ${f.active === false ? 'off' : ''}" data-fixed="${esc(f.id)}" style="--c:${esc(catOf(f.cat).color)}">
          <span class="dot"></span><span class="side-fx-text"><span class="side-fx-name">${esc(withPlace(f))}</span><span class="side-fx-meta">${esc(describeFixed(f).replace(/ · \d\d\.\d\d\.\d\d.*$/, ''))}</span></span></button>`).join('')
      : '<button class="side-fx empty" data-action="fixed">+ 매주 반복 일정 추가</button>';
  }

  function renderLegend() {
    $('#legend').innerHTML = state.categories.map((c) =>
      `<button class="${state.filter.includes(c.id) ? 'on' : ''} ${state.filter.length && !state.filter.includes(c.id) ? 'dim' : ''}" data-cat="${esc(c.id)}" style="--c:${esc(c.color)}" aria-pressed="${state.filter.includes(c.id)}"><span class="dot"></span>${esc(c.name)}</button>`
    ).join('');
  }

  function renderAgenda() {
    const el = $('#agenda');
    if (!(isMobile() && state.view === 'month')) { el.hidden = true; return; }
    const d = parse(selected), hol = holiday(selected);
    const items = itemsOn(selected);
    const left = items.filter((i) => !i.done).length;
    el.hidden = false;
    el.innerHTML = `<div class="ag-head">
        <div><div class="ag-date">${d.getMonth() + 1}월 ${d.getDate()}일 ${DOW[d.getDay()]}요일${selected === today() ? ' <span class="ag-today">오늘</span>' : ''}</div>
        <div class="ag-sub">${hol ? `<span class="ag-hol">${esc(hol)}</span> · ` : ''}${items.length ? `일정 ${items.length}개${left !== items.length ? ` · 남은 일 ${left}개` : ''}` : '일정 없음'}</div></div>
        <button type="button" class="btn btn-secondary" data-add="${selected}">+ 추가</button>
      </div>
      ${items.length ? `<ul class="ag-list">${items.map((i) => {
        const c = catOf(i.cat);
        return `<li class="ag-item ${i.done ? 'done' : ''}" data-kind="${i.kind}" data-id="${esc(i.id)}" data-date="${i.date}" style="--c:${esc(c.color)}">
          ${CHECK(i, true)}
          <div class="ag-body"><div class="ag-title">${i.kind === 'fixed' ? PIN : ''}<span class="txt">${esc(i.title)}</span></div>
          <div class="ag-meta">${esc(timeLabel(i))} · ${esc(c.name)}${i.kind === 'fixed' ? ' · 고정' : ''}</div></div>
          <svg class="ag-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>
        </li>`;
      }).join('')}</ul>` : '<p class="ag-empty">날짜를 눌러 일정을 보고, + 추가로 새 일정을 넣을 수 있어요.</p>'}`;
  }

  function chipHTML(i) {
    const c = catOf(i.cat);
    const draggable = i.kind === 'event';
    return `<div class="chip ${i.allDay ? 'allday' : ''} ${i.kind === 'fixed' ? 'fixed' : ''} ${i.done ? 'done' : ''}" draggable="${draggable}"
      data-kind="${i.kind}" data-id="${esc(i.id)}" data-date="${i.date}" style="--c:${esc(c.color)}" title="${esc(i.title)} · ${timeLabel(i)}">
      ${CHECK(i)}<span class="ttl">${i.allDay ? '' : `<span class="t">${esc(i.start)}</span> `}${i.kind === 'fixed' ? PIN : ''}${esc(i.title)}</span></div>`;
  }

  function renderMonth() {
    const y = cursor.getFullYear(), mo = cursor.getMonth();
    const first = new Date(y, mo, 1);
    const start = startOfWeek(first);
    const daysIn = new Date(y, mo + 1, 0).getDate();
    const weeks = Math.ceil((first.getDay() + daysIn) / 7);
    const max = isMobile() ? 3 : 4;
    const t = today();

    let html = '<div class="month"><div class="dow-row">' +
      DOW.map((d, i) => `<div class="dow ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${d}</div>`).join('') +
      `</div><div class="month-grid" style="--weeks:${weeks}">`;

    for (let i = 0; i < weeks * 7; i++) {
      const d = addDays(start, i), ds = fmt(d), hol = holiday(ds);
      const items = itemsOn(ds);
      const shown = items;
      const cls = [
        'cell',
        d.getMonth() !== mo && 'other',
        ds === t && 'today',
        d.getDay() === 0 && 'sun',
        d.getDay() === 6 && 'sat',
        hol && 'holiday',
        isMobile() && ds === selected && 'selected',
      ].filter(Boolean).join(' ');
      html += `<div class="${cls}" data-date="${ds}">
        <div class="cell-head"><span class="num ${d.getDate() === 1 ? 'first' : ''}">${d.getDate() === 1 ? `<span class="n-full">${d.getMonth() + 1}월 1일</span><span class="n-short">1</span>` : d.getDate()}</span></div>
        <div class="chips">${hol ? `<div class="hol-chip" title="${esc(hol)}">${esc(hol)}</div>` : ''}${shown.map(chipHTML).join('')}<button class="more" data-more="${ds}" hidden></button></div>
      </div>`;
    }
    view.innerHTML = html + '</div></div>';
    requestAnimationFrame(fitCells);
  }

  /* 칸에 들어가는 만큼만 보여 주고, 넘치면 '⋯ N개 더' */
  function fitCells() {
    closeDayPop();
    $$('.month .cell', view).forEach((cell) => {
      const box = $('.chips', cell);
      const more = $('.more', box);
      const kids = [...box.children].filter((x) => x !== more);
      kids.forEach((k) => (k.style.display = ''));
      more.hidden = true;
      const limit = cell.getBoundingClientRect().bottom - 3;
      if (!kids.length || kids[kids.length - 1].getBoundingClientRect().bottom <= limit) return;
      more.hidden = false;
      more.textContent = '⋯';
      const moreH = more.getBoundingClientRect().height + 2;
      let hiddenCount = 0;
      for (let i = kids.length - 1; i >= 0; i--) {
        if (kids[i].getBoundingClientRect().bottom > limit - moreH || hiddenCount === 0 && i === kids.length - 1) {
          kids[i].style.display = 'none'; hiddenCount++;
        } else break;
      }
      const label = (n) => (isMobile() ? `+${n}` : `⋯ ${n}개 더`);
      more.textContent = label(hiddenCount);
      while (more.getBoundingClientRect().bottom > limit) {
        const vis = kids.filter((k) => k.style.display !== 'none');
        if (vis.length <= 1) break; // 최소 한 개는 보이게
        vis[vis.length - 1].style.display = 'none'; hiddenCount++;
        more.textContent = label(hiddenCount);
      }
      // 하나도 안 보이면 첫 번째는 보여 주기
      if (!kids.some((k) => k.style.display !== 'none') && kids.length) {
        kids[0].style.display = ''; hiddenCount--;
        more.textContent = label(hiddenCount);
        if (hiddenCount <= 0) more.hidden = true;
      }
    });
  }
  let fitTimer;
  window.addEventListener('resize', () => { clearTimeout(fitTimer); fitTimer = setTimeout(() => { if (state.view === 'month') fitCells(); }, 120); });

  /* '⋯ N개 더'를 누르면 그 칸이 아래로 펼쳐지는 창 */
  function closeDayPop() { $('.day-pop', view)?.remove(); }
  function openDayPop(ds) {
    closeDayPop();
    const cell = $(`.cell[data-date="${ds}"]`, view);
    if (!cell) return;
    const d = parse(ds), hol = holiday(ds);
    const items = itemsOn(ds);
    const pop = document.createElement('div');
    pop.className = 'day-pop';
    pop.dataset.date = ds;
    pop.innerHTML = `<div class="day-pop-head"><span class="day-pop-dow">${DOW[d.getDay()]}</span><span class="day-pop-num">${d.getDate()}</span>
        <button class="day-pop-close" data-pop-close aria-label="닫기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>
      <div class="chips">${hol ? `<div class="hol-chip">${esc(hol)}</div>` : ''}${items.map(chipHTML).join('')}</div>
      <button class="day-pop-add" data-add="${ds}">+ 이 날 일정 추가</button>`;
    view.appendChild(pop);
    const vr = view.getBoundingClientRect(), cr = cell.getBoundingClientRect();
    const w = Math.max(cr.width + 24, 220);
    let left = cr.left - vr.left - 12;
    left = Math.max(6, Math.min(left, vr.width - w - 6));
    let top = cr.top - vr.top - 6;
    pop.style.left = `${left}px`; pop.style.top = `${top}px`; pop.style.width = `${w}px`;
    const ph = pop.getBoundingClientRect().height;
    if (top + ph > vr.height - 6) top = Math.max(6, vr.height - ph - 6);
    pop.style.top = `${top}px`;
    pop.style.maxHeight = `${vr.height - 12}px`;
  }
  document.addEventListener('click', (e) => {
    const pop = $('.day-pop', view);
    if (!pop) return;
    if (e.target.closest('[data-pop-close]')) { closeDayPop(); return; }
    if (!e.target.closest('.day-pop') && !e.target.closest('[data-more]') && !e.target.closest('dialog')) closeDayPop();
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) closeDayPop(); });

  function layout(items) {
    const evs = items.map((i) => {
      const s = toMin(i.start || '09:00');
      let e = i.end ? toMin(i.end) : s + 60;
      if (e <= s) e = Math.min(s + 60, 1440);
      return { ...i, s, e: Math.max(e, s + 15) };
    }).sort((a, b) => a.s - b.s || b.e - a.e);

    const out = [];
    let cluster = [], cols = [], maxEnd = -1;
    const flush = () => { cluster.forEach((x) => (x.n = cols.length)); out.push(...cluster); cluster = []; cols = []; maxEnd = -1; };
    for (const ev of evs) {
      if (cluster.length && ev.s >= maxEnd) flush();
      let c = cols.findIndex((end) => end <= ev.s);
      if (c < 0) { c = cols.length; cols.push(ev.e); } else cols[c] = ev.e;
      ev.col = c; cluster.push(ev); maxEnd = Math.max(maxEnd, ev.e);
    }
    flush();
    return out;
  }

  function renderTimeGrid(n) {
    const keepScroll = $('.tg-scroll', view)?.scrollTop;
    const start = n === 7 ? startOfWeek(cursor) : cursor;
    const days = Array.from({ length: n }, (_, i) => addDays(start, i));
    const t = today();
    const H = 48;

    const head = days.map((d) => {
      const ds = fmt(d), hol = holiday(ds);
      const cls = ['tg-day', ds === t && 'today', d.getDay() === 0 && 'sun', d.getDay() === 6 && 'sat', hol && 'holiday'].filter(Boolean).join(' ');
      return `<div class="${cls}${n === 7 ? ' clickable' : ''}" ${n === 7 ? `data-goto="${ds}" title="이 날 보기"` : ''}><span class="dname">${DOW[d.getDay()]}</span><span class="dnum">${d.getDate()}</span>${hol ? `<span class="hol">${esc(hol)}</span>` : ''}</div>`;
    }).join('');

    const allday = days.map((d) => {
      const ds = fmt(d);
      return `<div class="ad-cell" data-date="${ds}">${itemsOn(ds).filter((i) => i.allDay).map(chipHTML).join('')}</div>`;
    }).join('');

    const hours = Array.from({ length: 23 }, (_, h) => `<span style="top:${(h + 1) * H}px"><b class="h12">${h + 1 < 12 ? '오전' : '오후'} ${((h + 1) % 12) || 12}시</b><b class="h24">${h + 1}시</b></span>`).join('');

    const cols = days.map((d) => {
      const ds = fmt(d);
      const blocks = layout(itemsOn(ds).filter((i) => !i.allDay)).map((b) => {
        const c = catOf(b.cat);
        const h = Math.max(((b.e - b.s) / 60) * H - 2, 20);
        return `<div class="block ${b.kind === 'fixed' ? 'fixed' : ''} ${b.done ? 'done' : ''}" draggable="${b.kind === 'event'}"
          data-kind="${b.kind}" data-id="${esc(b.id)}" data-date="${ds}"
          style="--c:${esc(c.color)};top:${(b.s / 60) * H + 1}px;height:${h}px;left:calc(${(b.col * 100) / b.n}% + 2px);width:calc(${100 / b.n}% - 4px)"
          title="${esc(b.title)} · ${timeLabel(b)}">
          <div class="b-title">${CHECK(b)}${b.kind === 'fixed' ? PIN : ''}<span class="txt">${esc(b.title)}</span></div>
          ${h > 34 ? `<div class="b-time">${esc(timeLabel(b))}</div>` : ''}
        </div>`;
      }).join('');
      const now = ds === t ? `<div class="now-line" style="top:${(toMin(new Date().toTimeString().slice(0, 5)) / 60) * H}px"></div>` : '';
      const weekend = d.getDay() === 0 || d.getDay() === 6 || holiday(ds);
      return `<div class="col ${weekend ? 'weekend' : ''}" data-date="${ds}">${blocks}${now}</div>`;
    }).join('');

    view.innerHTML = `<div class="tg" style="--cols:${n}">
      <div class="tg-head"><div class="gutter"></div>${head}</div>
      <div class="tg-allday"><div class="gutter">종일</div>${allday}</div>
      <div class="tg-scroll"><div class="tg-body"><div class="gutter hours">${hours}</div>${cols}</div></div>
    </div>`;

    const sc = $('.tg-scroll', view);
    sc.scrollTop = keepScroll ?? scrollTop ?? 8 * H - 8;
    scrollTop = null;
  }

  /* 회의실 · 외부 입력 */
  function setPlace(pre, room, external) {
    $(`#${pre}-room`).value = external ? '' : room || '';
    $(`#${pre}-room`).disabled = !!external;
    $(`#${pre}-ext`).setAttribute('aria-pressed', String(!!external));
  }
  const getPlace = (pre) => {
    const external = $(`#${pre}-ext`).getAttribute('aria-pressed') === 'true';
    return { external, room: external ? '' : $(`#${pre}-room`).value.trim() };
  };
  ['ev', 'fx'].forEach((pre) => {
    $(`#${pre}-ext`).addEventListener('click', () => {
      const on = $(`#${pre}-ext`).getAttribute('aria-pressed') !== 'true';
      setPlace(pre, $(`#${pre}-room`).value, on);
      if (!on) $(`#${pre}-room`).focus();
    });
  });

  /* ========== 일정 편집 다이얼로그 ========== */
  const evDialog = $('#ev-dialog');
  let editing = null; // { id, occurrence }

  function catPicker(container, name, selected) {
    container.innerHTML = state.categories.map((c) =>
      `<label style="--c:${esc(c.color)}"><input type="radio" name="${name}" value="${esc(c.id)}" ${c.id === selected ? 'checked' : ''}><span class="dot"></span>${esc(c.name)}</label>`
    ).join('');
    if (!container.querySelector('input:checked')) container.querySelector('input')?.click();
  }

  function openEditor(id, preset = {}) {
    const ev = id ? state.events.find((e) => e.id === id) : null;
    editing = { id: ev ? ev.id : null, occurrence: preset.occurrence || null };
    const d = ev || {
      title: '', date: preset.date || fmt(cursor), allDay: !!preset.allDay,
      start: preset.start || '09:00', end: preset.end || '10:00',
      cat: preset.cat || state.categories[0].id, memo: '', repeat: { freq: 'none', until: '' },
    };
    $('#ev-heading').textContent = ev ? '일정 편집' : '새 일정';
    $('#ev-title').value = d.title;
    $('#ev-date').value = d.date;
    $('#ev-allday').checked = !!d.allDay;
    $('#ev-start').value = d.start || '09:00';
    $('#ev-end').value = d.end || '10:00';
    $('#ev-memo').value = d.memo || '';
    setPlace('ev', d.room, d.external);
    $('#ev-repeat').value = d.repeat?.freq || 'none';
    $('#ev-until').value = d.repeat?.until || '';
    catPicker($('#ev-cats'), 'ev-cat', d.cat);
    syncEditor();

    const recurring = ev && isRecurring(ev);
    const note = $('#ev-note');
    note.hidden = !recurring;
    if (recurring) note.textContent = `반복 일정 (${describeRepeat(ev)}) — 저장하면 반복 전체에 적용돼요.`;

    const foot = $('#ev-foot');
    foot.innerHTML = '';
    if (ev) {
      if (recurring && editing.occurrence) foot.insertAdjacentHTML('beforeend', '<button type="button" class="btn btn-danger" data-del="one">이 날만 삭제</button>');
      foot.insertAdjacentHTML('beforeend', `<button type="button" class="btn btn-danger" data-del="all">${recurring ? '반복 전체 삭제' : '삭제'}</button>`);
    }
    foot.insertAdjacentHTML('beforeend', '<span class="spacer"></span><button type="button" class="btn btn-secondary" data-close>취소</button><button type="submit" class="btn btn-primary">저장</button>');

    $$('.input', evDialog).forEach((i) => i.classList.remove('invalid'));
    evDialog.showModal();
    if (!ev) setTimeout(() => $('#ev-title').focus(), 30);
  }

  function syncEditor() {
    $('#ev-times').style.display = $('#ev-allday').checked ? 'none' : '';
    $('#ev-until-wrap').style.visibility = $('#ev-repeat').value === 'none' ? 'hidden' : 'visible';
  }

  $('#ev-allday').addEventListener('change', syncEditor);
  $('#ev-repeat').addEventListener('change', syncEditor);
  $('#ev-start').addEventListener('change', () => {
    const s = toMin($('#ev-start').value), e = toMin($('#ev-end').value);
    if (e <= s) $('#ev-end').value = fromMin(Math.min(s + 60, 1439));
  });

  $('#ev-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const title = $('#ev-title').value.trim();
    const date = $('#ev-date').value;
    const allDay = $('#ev-allday').checked;
    const start = $('#ev-start').value, end = $('#ev-end').value;
    let bad = false;
    const mark = (el, cond) => { el.classList.toggle('invalid', cond); bad = bad || cond; };
    mark($('#ev-title'), !title);
    mark($('#ev-date'), !date);
    if (!allDay) {
      mark($('#ev-start'), !start);
      mark($('#ev-end'), !end || toMin(end) <= toMin(start));
    }
    const freq = $('#ev-repeat').value, until = freq === 'none' ? '' : $('#ev-until').value;
    if (until) mark($('#ev-until'), until < date);
    if (bad) { toast('입력값을 확인해 주세요'); return; }

    const data = {
      title, date, allDay, start: allDay ? '' : start, end: allDay ? '' : end,
      cat: $('input[name="ev-cat"]:checked', evDialog)?.value || state.categories[0].id,
      memo: $('#ev-memo').value.trim(), repeat: { freq, until }, ...getPlace('ev'),
    };
    if (editing.id) {
      const ev = state.events.find((x) => x.id === editing.id);
      Object.assign(ev, data);
      if (freq === 'none') ev.exdates = [];
      toast('일정을 수정했어요');
    } else {
      state.events.push({ id: uid(), ...data, exdates: [] });
      toast('일정을 추가했어요');
    }
    save();
    evDialog.close();
    render();
  });

  $('#ev-foot').addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) return evDialog.close();
    const del = e.target.closest('[data-del]');
    if (!del) return;
    const ev = state.events.find((x) => x.id === editing.id);
    if (!ev) return;
    const backup = clone(state.events);
    if (del.dataset.del === 'one') {
      ev.exdates = [...(ev.exdates || []), editing.occurrence];
    } else {
      state.events = state.events.filter((x) => x.id !== ev.id);
    }
    save();
    evDialog.close();
    render();
    toast('일정을 삭제했어요', () => { state.events = backup; save(); render(); });
  });

  /* ========== 고정 일정 ========== */
  const fxDialog = $('#fx-dialog');
  let fxEditing = null;
  let fxDays = [];

  function renderFxDays() {
    $('#fx-days').innerHTML = WEEK_ORDER.map((d) =>
      `<button type="button" data-day="${d}" aria-pressed="${fxDays.includes(d)}">${DOW[d]}</button>`
    ).join('');
  }
  function resetFxForm(f = null) {
    fxEditing = f ? f.id : null;
    fxDays = f ? [...f.days] : [];
    $('#fx-title').value = f ? f.title : '';
    $('#fx-start').value = f ? f.start : '14:30';
    $('#fx-end').value = f ? f.end : '15:30';
    $('#fx-from').value = f ? f.from || '' : '';
    setPlace('fx', f ? f.room : '', f ? f.external : false);
    $('#fx-until').value = f ? f.until || '' : '';
    catPicker($('#fx-cats'), 'fx-cat', f ? f.cat : (state.categories.find((c) => c.id === 'meeting') || state.categories[0]).id);
    renderFxDays();
    $('#fx-save').textContent = f ? '수정 저장' : '추가';
    $('#fx-cancel-edit').hidden = !f;
    $('.fx-editor').classList.toggle('editing', !!f);
    $$('.input', fxDialog).forEach((i) => i.classList.remove('invalid'));
    $('#fx-days').classList.remove('invalid');
  }
  function renderFxList() {
    const list = $('#fx-list');
    if (!state.fixed.length) { list.innerHTML = '<li class="fx-empty">아직 등록된 고정 일정이 없어요.</li>'; return; }
    const sorted = [...state.fixed].sort((a, b) =>
      WEEK_ORDER.indexOf(WEEK_ORDER.find((d) => a.days.includes(d))) - WEEK_ORDER.indexOf(WEEK_ORDER.find((d) => b.days.includes(d))) || a.start.localeCompare(b.start));
    list.innerHTML = sorted.map((f) => {
      const c = catOf(f.cat);
      return `<li class="fx-item ${f.active === false ? 'inactive' : ''}" data-id="${esc(f.id)}" style="--c:${esc(c.color)}">
        <span class="fx-bar"></span>
        <div class="fx-info"><div class="fx-name">${esc(withPlace(f))}</div><div class="fx-meta">${esc(describeFixed(f))} · ${esc(c.name)}</div></div>
        <input type="checkbox" class="switch" data-toggle ${f.active === false ? '' : 'checked'} aria-label="사용">
        <button type="button" class="btn btn-ghost mini" data-edit>편집</button>
        <button type="button" class="btn btn-danger mini" data-remove>삭제</button>
      </li>`;
    }).join('');
  }
  function openFixed(id = null) {
    resetFxForm(id ? state.fixed.find((f) => f.id === id) : null);
    renderFxList();
    if (!fxDialog.open) fxDialog.showModal();
    setTimeout(() => $('#fx-title').focus(), 30);
  }

  $('#fx-days').addEventListener('click', (e) => {
    const b = e.target.closest('[data-day]');
    if (!b) return;
    const d = Number(b.dataset.day);
    fxDays = fxDays.includes(d) ? fxDays.filter((x) => x !== d) : [...fxDays, d];
    renderFxDays();
  });
  $('#fx-cancel-edit').addEventListener('click', () => resetFxForm());
  // 입력칸에서 Enter를 누르면 창이 닫히지 않고 저장되도록
  $('.fx-editor').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); $('#fx-save').click(); }
  });
  $('#cat-form').addEventListener('submit', (e) => { if (e.submitter?.value !== 'close') e.preventDefault(); });
  $('#fx-save').addEventListener('click', () => {
    const title = $('#fx-title').value.trim();
    const start = $('#fx-start').value, end = $('#fx-end').value;
    const from = $('#fx-from').value, until = $('#fx-until').value;
    let bad = false;
    const mark = (el, cond) => { el.classList.toggle('invalid', cond); bad = bad || cond; };
    mark($('#fx-title'), !title);
    mark($('#fx-days'), !fxDays.length);
    mark($('#fx-start'), !start);
    mark($('#fx-end'), !end || toMin(end) <= toMin(start));
    if (from && until) mark($('#fx-until'), until < from);
    if (bad) { toast(!fxDays.length ? '요일을 하나 이상 골라 주세요' : '입력값을 확인해 주세요'); return; }

    const data = { title, days: [...fxDays].sort(), start, end, from, until, cat: $('input[name="fx-cat"]:checked', fxDialog)?.value || state.categories[0].id, ...getPlace('fx') };
    if (fxEditing) {
      Object.assign(state.fixed.find((f) => f.id === fxEditing), data);
      toast('고정 일정을 수정했어요');
    } else {
      state.fixed.push({ id: uid(), active: true, ...data });
      toast('고정 일정을 추가했어요 — 모든 주에 표시돼요');
    }
    save();
    resetFxForm();
    renderFxList();
    render();
  });
  $('#fx-list').addEventListener('click', (e) => {
    const li = e.target.closest('.fx-item');
    if (!li) return;
    const f = state.fixed.find((x) => x.id === li.dataset.id);
    if (e.target.closest('[data-edit]')) { resetFxForm(f); $('#fx-title').focus(); fxDialog.querySelector('form').scrollTo?.(0, 0); }
    if (e.target.closest('[data-remove]')) {
      const backup = clone(state.fixed);
      state.fixed = state.fixed.filter((x) => x.id !== f.id);
      if (fxEditing === f.id) resetFxForm();
      save(); renderFxList(); render();
      toast('고정 일정을 삭제했어요', () => { state.fixed = backup; save(); renderFxList(); render(); });
    }
  });
  $('#fx-list').addEventListener('change', (e) => {
    if (!e.target.matches('[data-toggle]')) return;
    const f = state.fixed.find((x) => x.id === e.target.closest('.fx-item').dataset.id);
    f.active = e.target.checked;
    save(); renderFxList(); render();
  });

  /* ========== 카테고리 ========== */
  const catDialog = $('#cat-dialog');
  function renderCats() {
    $('#cat-list').innerHTML = state.categories.map((c) => `
      <li class="cat-item" data-id="${esc(c.id)}">
        <input type="color" value="${esc(c.color)}" aria-label="색상">
        <input class="input" value="${esc(c.name)}" maxlength="20" aria-label="이름">
        <button type="button" class="btn btn-danger mini" data-remove ${state.categories.length < 2 ? 'disabled' : ''}>삭제</button>
      </li>`).join('');
  }
  $('#cat-list').addEventListener('input', (e) => {
    const li = e.target.closest('.cat-item');
    const c = state.categories.find((x) => x.id === li.dataset.id);
    if (e.target.type === 'color') c.color = e.target.value;
    else c.name = e.target.value.trim() || c.name;
    save(); render();
  });
  $('#cat-list').addEventListener('click', (e) => {
    if (!e.target.closest('[data-remove]') || state.categories.length < 2) return;
    const id = e.target.closest('.cat-item').dataset.id;
    state.categories = state.categories.filter((c) => c.id !== id);
    const fallback = state.categories[0].id;
    state.events.forEach((ev) => { if (ev.cat === id) ev.cat = fallback; });
    state.fixed.forEach((f) => { if (f.cat === id) f.cat = fallback; });
    state.filter = state.filter.filter((h) => h !== id);
    save(); renderCats(); render();
    toast(`해당 일정은 '${state.categories[0].name}'(으)로 옮겼어요`);
  });
  $('#cat-add').addEventListener('click', () => {
    const palette = ['#ff3b30', '#ff2d55', '#5856d6', '#00c7be', '#a2845e', '#ffcc00', '#30b0c7'];
    state.categories.push({ id: uid(), name: '새 카테고리', color: palette[state.categories.length % palette.length] });
    save(); renderCats(); render();
    const inputs = $$('#cat-list .input');
    inputs[inputs.length - 1].select();
  });

  /* ========== 드래그 앤 드롭 ========== */
  let drag = null; // { id, from, grabMin }
  const H = 48;

  function minuteAt(col, clientY) {
    const r = col.getBoundingClientRect();
    return ((clientY - r.top) / H) * 60;
  }
  function moveEvent(id, from, to, startMin) {
    const ev = state.events.find((e) => e.id === id);
    if (!ev) return;
    let { start, end, allDay } = ev;
    if (startMin != null) {
      const dur = allDay ? 60 : Math.max((end ? toMin(end) : toMin(start) + 60) - toMin(start), 15);
      const s = clamp(Math.round(startMin / 15) * 15, 0, 1440 - 15);
      start = fromMin(s);
      end = fromMin(Math.min(s + dur, 1439));
      allDay = false;
    }
    if (from === to && start === ev.start && allDay === ev.allDay) return;
    const backup = clone(state.events);
    if (isRecurring(ev)) {
      ev.exdates = [...(ev.exdates || []), from];
      state.events.push({ ...clone(ev), id: uid(), date: to, start, end, allDay, repeat: { freq: 'none', until: '' }, exdates: [], doneDates: isDone(ev, from) ? [to] : [] });
      toast('반복 일정 중 이 날짜만 옮겼어요', () => { state.events = backup; save(); render(); });
    } else {
      if (isDone(ev, from)) ev.doneDates = [to];
      Object.assign(ev, { date: to, start, end, allDay });
      toast(`${to.slice(5).replace('-', '/')}${allDay ? '' : ' ' + start}로 옮겼어요`, () => { state.events = backup; save(); render(); });
    }
    scrollTop = $('.tg-scroll', view)?.scrollTop ?? null;
    save(); render();
  }

  view.addEventListener('dragstart', (e) => {
    const el = e.target.closest('[draggable="true"]');
    if (!el) return;
    const r = el.getBoundingClientRect();
    drag = { id: el.dataset.id, from: el.dataset.date, grabMin: el.classList.contains('block') ? ((e.clientY - r.top) / H) * 60 : 0, height: el.classList.contains('block') ? r.height : H };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', drag.id);
    requestAnimationFrame(() => el.classList.add('dragging'));
  });
  view.addEventListener('dragend', () => {
    drag = null;
    $$('.dragging, .drop', view).forEach((x) => x.classList.remove('dragging', 'drop'));
    $$('.ghost', view).forEach((g) => g.remove());
  });
  view.addEventListener('dragover', (e) => {
    if (!drag) return;
    const target = e.target.closest('.cell, .ad-cell, .col');
    if (!target) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    $$('.drop', view).forEach((x) => x !== target && x.classList.remove('drop'));
    target.classList.add('drop');
    if (target.classList.contains('col')) {
      let g = $('.ghost', target);
      $$('.ghost', view).forEach((x) => x !== g && x.remove());
      if (!g) { g = document.createElement('div'); g.className = 'ghost'; target.appendChild(g); }
      const s = clamp(Math.round((minuteAt(target, e.clientY) - drag.grabMin) / 15) * 15, 0, 1425);
      g.style.top = `${(s / 60) * H}px`;
      g.style.height = `${drag.height}px`;
    }
  });
  view.addEventListener('dragleave', (e) => {
    const target = e.target.closest('.cell, .ad-cell, .col');
    if (target && !target.contains(e.relatedTarget)) {
      target.classList.remove('drop');
      $('.ghost', target)?.remove();
    }
  });
  view.addEventListener('drop', (e) => {
    if (!drag) return;
    const target = e.target.closest('.cell, .ad-cell, .col');
    if (!target) return;
    e.preventDefault();
    const startMin = target.classList.contains('col') ? minuteAt(target, e.clientY) - drag.grabMin : null;
    const d = drag;
    drag = null;
    moveEvent(d.id, d.from, target.dataset.date, startMin);
  });

  /* ========== 클릭 ========== */
  function handleClick(e) {
    if (suppressClick) { suppressClick = false; return; }
    const chk = e.target.closest('[data-check]');
    if (chk) { e.stopPropagation(); toggleDone(chk.dataset.kind, chk.dataset.id, chk.dataset.date); return; }
    const item = e.target.closest('.chip, .block, .ag-item');
    if (item) {
      if (isMobile() && state.view === 'month' && item.classList.contains('chip')) {
        selectDate(item.dataset.date); return; // 모바일 달력에서는 날짜 선택 → 아래 목록에서 편집
      }
      if (item.dataset.kind === 'fixed') openFixed(item.dataset.id);
      else openEditor(item.dataset.id, { occurrence: item.dataset.date });
      return;
    }
    const more = e.target.closest('[data-more]');
    if (more) {
      if (isMobile()) selectDate(more.dataset.more);
      else openDayPop(more.dataset.more);
      return;
    }
    const addHere = e.target.closest('[data-add]');
    if (addHere) { openEditor(null, { date: addHere.dataset.add }); return; }
    const go = e.target.closest('[data-goto]');
    if (go) { if (state.view === 'week') { cursor = parse(go.dataset.goto); setView('day'); } return; }
    const cell = e.target.closest('.cell');
    if (cell) {
      if (isMobile()) selectDate(cell.dataset.date);
      else openEditor(null, { date: cell.dataset.date });
      return;
    }
    const ad = e.target.closest('.ad-cell');
    if (ad) { openEditor(null, { date: ad.dataset.date, allDay: true }); return; }
    const col = e.target.closest('.col');
    if (col) {
      const s = clamp(Math.floor(minuteAt(col, e.clientY) / 30) * 30, 0, 1410);
      openEditor(null, { date: col.dataset.date, start: fromMin(s), end: fromMin(Math.min(s + 60, 1439)) });
    }
  }
  view.addEventListener('click', handleClick);
  $('#agenda').addEventListener('click', handleClick);

  function selectDate(ds) {
    selected = ds;
    const d = parse(ds);
    if (d.getMonth() !== cursor.getMonth() || d.getFullYear() !== cursor.getFullYear()) cursor = new Date(d.getFullYear(), d.getMonth(), 1);
    render();
  }

  /* ========== 모바일: 스와이프로 넘기기 · 길게 눌러 옮기기 ========== */
  let touch = null, suppressClick = false;
  const LONG_PRESS = 420;

  function endTouchDrag() {
    if (!touch) return;
    clearTimeout(touch.timer);
    touch.float?.remove();
    touch.el?.classList.remove('dragging');
    $$('.drop', view).forEach((x) => x.classList.remove('drop'));
    $$('.ghost', view).forEach((g) => g.remove());
    document.body.classList.remove('touch-dragging');
  }
  view.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { endTouchDrag(); touch = null; return; }
    const t = e.touches[0];
    const el = e.target.closest('[draggable="true"]');
    touch = { x: t.clientX, y: t.clientY, t: Date.now(), el: null, active: false };
    if (el && !e.target.closest('[data-check]')) {
      touch.el = el;
      touch.timer = setTimeout(() => {
        if (!touch) return;
        const r = el.getBoundingClientRect();
        touch.active = true;
        touch.id = el.dataset.id;
        touch.from = el.dataset.date;
        touch.isBlock = el.classList.contains('block');
        touch.grabMin = touch.isBlock ? ((touch.y - r.top) / H) * 60 : 0;
        touch.height = touch.isBlock ? r.height : H;
        touch.dx = touch.x - r.left; touch.dy = touch.y - r.top;
        const f = el.cloneNode(true);
        f.className += ' touch-float';
        Object.assign(f.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, margin: 0, zIndex: 200, pointerEvents: 'none' });
        document.body.appendChild(f);
        touch.float = f;
        el.classList.add('dragging');
        document.body.classList.add('touch-dragging');
        navigator.vibrate?.(12);
      }, LONG_PRESS);
    }
  }, { passive: true });
  view.addEventListener('touchmove', (e) => {
    if (!touch) return;
    const t = e.touches[0];
    if (!touch.active) {
      if (Math.hypot(t.clientX - touch.x, t.clientY - touch.y) > 10) clearTimeout(touch.timer);
      return;
    }
    e.preventDefault();
    touch.float.style.left = `${t.clientX - touch.dx}px`;
    touch.float.style.top = `${t.clientY - touch.dy}px`;
    touch.lastX = t.clientX; touch.lastY = t.clientY;
    const under = document.elementFromPoint(t.clientX, t.clientY)?.closest('.cell, .ad-cell, .col');
    $$('.drop', view).forEach((x) => x !== under && x.classList.remove('drop'));
    $$('.ghost', view).forEach((g) => g.parentElement !== under && g.remove());
    if (under) {
      under.classList.add('drop');
      if (under.classList.contains('col')) {
        let g = $('.ghost', under);
        if (!g) { g = document.createElement('div'); g.className = 'ghost'; under.appendChild(g); }
        const s = clamp(Math.round((minuteAt(under, t.clientY) - touch.grabMin) / 15) * 15, 0, 1425);
        g.style.top = `${(s / 60) * H}px`;
        g.style.height = `${touch.height}px`;
      }
    }
    // 시간표 위·아래 끝에서 자동 스크롤
    const sc = $('.tg-scroll', view);
    if (sc) {
      const r = sc.getBoundingClientRect();
      if (t.clientY < r.top + 40) sc.scrollTop -= 12;
      else if (t.clientY > r.bottom - 40) sc.scrollTop += 12;
    }
  }, { passive: false });
  view.addEventListener('touchend', (e) => {
    if (!touch) return;
    const tc = touch;
    clearTimeout(tc.timer);
    if (tc.active) {
      suppressClick = true;
      setTimeout(() => (suppressClick = false), 400);
      const x = tc.lastX ?? tc.x, y = tc.lastY ?? tc.y;
      tc.float.remove();
      const under = document.elementFromPoint(x, y)?.closest('.cell, .ad-cell, .col');
      endTouchDrag();
      touch = null;
      if (under) moveEvent(tc.id, tc.from, under.dataset.date, under.classList.contains('col') ? minuteAt(under, y) - tc.grabMin : null);
      return;
    }
    // 스와이프: 가로로 빠르게 밀면 이전/다음
    const t = e.changedTouches[0];
    const dx = t.clientX - tc.x, dy = t.clientY - tc.y;
    touch = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - tc.t < 600) {
      suppressClick = true;
      setTimeout(() => (suppressClick = false), 400);
      shift(dx < 0 ? 1 : -1);
    }
  });
  view.addEventListener('touchcancel', () => { endTouchDrag(); touch = null; });
  view.addEventListener('contextmenu', (e) => { if (e.target.closest('[draggable="true"]') && isMobile()) e.preventDefault(); });

  /* ========== 날짜 선택 (제목 박스) ========== */
  const dateJump = $('#date-jump');
  $('#date-pill').addEventListener('click', () => {
    dateJump.value = state.view === 'month' && selected.slice(0, 7) === fmt(cursor).slice(0, 7) ? selected : fmt(cursor);
    try { dateJump.showPicker(); } catch { dateJump.focus(); dateJump.click(); }
  });
  dateJump.addEventListener('change', () => {
    if (!dateJump.value) return;
    const d = parse(dateJump.value);
    selected = dateJump.value;
    cursor = state.view === 'month' ? new Date(d.getFullYear(), d.getMonth(), 1) : d;
    render();
  });

  /* ========== 탐색 ========== */
  function setView(v) { state.view = v; save(); render(); }
  function shift(dir) {
    miniFollow = true;
    if (state.view === 'month') {
      cursor = new Date(cursor.getFullYear(), cursor.getMonth() + dir, 1);
      selected = fmt(cursor).slice(0, 7) === today().slice(0, 7) ? today() : fmt(cursor);
    } else cursor = addDays(cursor, dir * (state.view === 'week' ? 7 : 1));
    render();
  }
  function goToday() {
    miniFollow = true; cursor = parse(today()); selected = today(); render(); }
  $('#prev').addEventListener('click', () => shift(-1));
  $('#next').addEventListener('click', () => shift(1));
  $('#today').addEventListener('click', goToday);
  $('#views').addEventListener('click', (e) => {
    const b = e.target.closest('[data-view]');
    if (!b) return;
    if (state.view === 'month' && b.dataset.view !== 'month') cursor = parse(selected.slice(0, 7) === fmt(cursor).slice(0, 7) ? selected : fmt(cursor));
    if (b.dataset.view === 'month') selected = fmt(cursor);
    setView(b.dataset.view);
  });
  $('#legend').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    const id = b.dataset.cat;
    toggleFilter(id); return;
    save(); render();
  });
  function defaultNewDate() {
    if (state.view !== 'month') return fmt(cursor);
    if (selected.slice(0, 7) === fmt(cursor).slice(0, 7)) return selected;
    return fmt(cursor);
  }
  $('#btn-new').addEventListener('click', () => openEditor(null, { date: defaultNewDate() }));
  $('#btn-fixed').addEventListener('click', () => openFixed());

  // 다이얼로그 바깥 클릭 시 닫기
  [evDialog, fxDialog, catDialog].forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));

  /* ========== 더보기 메뉴 · 백업 ========== */
  const menu = $('#menu');
  $('#btn-more').addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; });
  document.addEventListener('click', (e) => { if (!e.target.closest('.more-wrap')) menu.hidden = true; });
  menu.addEventListener('click', (e) => {
    const a = e.target.closest('[data-action]')?.dataset.action;
    menu.hidden = true;
    runAction(a);
  });
  function runAction(a) {
    if (a === 'sync') openSync();
    if (a === 'fixed') openFixed();
    if (a === 'cats') { renderCats(); catDialog.showModal(); }
    if (a === 'export') {
      const blob = new Blob([JSON.stringify({ app: 'calendar', version: 1, exportedAt: new Date().toISOString(), ...state }, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = Object.assign(document.createElement('a'), { href: url, download: `calendar-backup-${today()}.json` });
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('백업 파일을 내려받았어요');
    }
    if (a === 'import') $('#import-file').click();
  }

  /* ========== 사이드바 · 페이지 전환 ========== */
  $('#sidebar').addEventListener('click', (e) => {
    const act = e.target.closest('[data-action]');
    if (act) { runAction(act.dataset.action); return; }
    if (e.target.closest('[data-cat-all]')) { state.filter = []; save(); render(); return; }
    const cat = e.target.closest('[data-cat]');
    if (cat) {
      const id = cat.dataset.cat;
      toggleFilter(id); return;
      save(); render(); return;
    }
    const fx = e.target.closest('[data-fixed]');
    if (fx) { openFixed(fx.dataset.fixed); return; }
    if (e.target.closest('#side-today')) { setPage('calendar'); goToday(); }
  });
  $$('[data-page]').forEach((b) => b.addEventListener('click', () => setPage(b.dataset.page)));

  function setPage(p) {
    if (state.page === 'notes' && p !== 'notes') cleanupEmptyNotes();
    state.page = p;
    save();
    $('#page-calendar').hidden = p !== 'calendar';
    $('#page-notes').hidden = p !== 'notes';
    $('#page-sites').hidden = p !== 'sites';
    $('#page-ai').hidden = p !== 'ai';
    $('#cal-actions').hidden = p !== 'calendar';
    $('#note-actions').hidden = p !== 'notes';
    if (p === 'sites' && !isMobile()) { setPage('calendar'); return; }
    if (p === 'notes') {
      if (!isMobile() && !state.notes.some((n) => n.id === currentNote)) currentNote = sortedNotes()[0]?.id || null;
      renderNotes(true);
    } else if (p === 'ai') {
      document.body.classList.remove('note-open');
      renderAI();
    } else if (p === 'sites') {
      document.body.classList.remove('note-open');
      renderSites();
    } else {
      document.body.classList.remove('note-open');
      render();
    }
    renderSidebar();
    window.scrollTo(0, 0);
  }

  /* ========== 메모 ========== */
  let currentNote = null;
  let noteTimer;
  const sortedNotes = () => [...state.notes]; // 사용자가 정한 순서 그대로
  const noteById = (id) => state.notes.find((n) => n.id === id);
  function noteTitle(n) {
    return n.title.trim() || n.body.trim().split('\n')[0].slice(0, 60) || '새 메모';
  }
  function notePreview(n) {
    const lines = n.body.split('\n').map((x) => x.trim()).filter(Boolean);
    return (n.title.trim() ? lines[0] : lines[1]) || '추가 내용 없음';
  }
  function noteDate(ts) {
    const d = new Date(ts);
    if (fmt(d) === today()) return `${d.getHours() < 12 ? '오전' : '오후'} ${(d.getHours() % 12) || 12}:${pad(d.getMinutes())}`;
    if (fmt(d) === fmt(addDays(new Date(), -1))) return '어제';
    if (d.getFullYear() === new Date().getFullYear()) return `${d.getMonth() + 1}월 ${d.getDate()}일`;
    return `${String(d.getFullYear()).slice(2)}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`;
  }
  function cleanupEmptyNotes(keep) {
    const before = state.notes.length;
    state.notes = state.notes.filter((n) => n.id === keep || n.title.trim() || n.body.trim());
    if (state.notes.length !== before) { save(); if (!noteById(currentNote)) currentNote = null; }
  }
  function renderNoteList() {
    const list = sortedNotes();
    $('#note-total').textContent = list.length ? `${list.length}개` : '';
    $('#note-list').innerHTML = list.length
      ? list.map((n) => `<li class="note-item ${n.id === currentNote ? 'active' : ''}" data-note="${esc(n.id)}">
          <span class="note-handle" data-note-handle aria-label="끌어서 순서 바꾸기" title="끌어서 순서 바꾸기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14M5 12h14M5 16h14"/></svg></span>
          <div class="ni-title">${esc(noteTitle(n))}</div>
          <div class="ni-meta"><span class="ni-date">${noteDate(n.updated)}</span>${(n.files || []).length ? `<span class="ni-clip">📎 ${n.files.length}</span>` : ''}<span class="ni-preview">${esc(notePreview(n))}</span></div>
        </li>`).join('')
      : '<li class="note-none">아직 메모가 없어요.<br>오른쪽 위 <b>새 메모</b>로 시작해 보세요.</li>';
    $('#note-count').textContent = state.notes.length || '';
  }
  function renderNotes(fillEditor) {
    renderNoteList();
    const n = noteById(currentNote);
    $('#note-empty').hidden = !!n;
    $('#note-empty-text').textContent = state.notes.length ? '왼쪽에서 메모를 고르거나 새로 써 보세요' : '메모가 없어요';
    $$('#note-title, #note-body, .note-toolbar').forEach((el) => (el.hidden = !n));
    renderNoteFiles();
    if (n && fillEditor) {
      $('#note-title').value = n.title;
      $('#note-body').value = n.body;
      $('#note-saved').textContent = `${noteDate(n.updated)} 수정`;
    }
    document.body.classList.toggle('note-open', !!n && isMobile() && state.page === 'notes' && noteOpenMobile);
  }
  let noteOpenMobile = false;
  function openNote(id) {
    cleanupEmptyNotes(id);
    currentNote = id;
    noteOpenMobile = true;
    renderNotes(true);
  }
  function newNote() {
    if (state.page !== 'notes') setPage('notes');
    cleanupEmptyNotes();
    const n = { id: uid(), title: '', body: '', created: Date.now(), updated: Date.now() };
    state.notes.unshift(n);
    save();
    openNote(n.id);
    $('#note-title').focus();
  }
  function onNoteInput() {
    const n = noteById(currentNote);
    if (!n) return;
    n.title = $('#note-title').value;
    n.body = $('#note-body').value;
    n.updated = Date.now();
    $('#note-saved').textContent = '입력 중…';
    clearTimeout(noteTimer);
    noteDirty = true;
    noteTimer = setTimeout(() => { save(); noteDirty = false; $('#note-saved').textContent = '저장됨'; }, 400);
    renderNoteList();
  }
  $('#note-title').addEventListener('input', onNoteInput);
  $('#note-body').addEventListener('input', onNoteInput);
  $('#note-title').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); const b = $('#note-body'); b.focus(); b.setSelectionRange(0, 0); }
  });
  /* 메모 순서 바꾸기: ≡ 손잡이를 끌기 (마우스·터치) */
  let noteDrag = null, noteDragEnded = false;
  $('#note-list').addEventListener('pointerdown', (e) => {
    const h = e.target.closest('[data-note-handle]');
    if (!h) return;
    e.preventDefault();
    const item = h.closest('.note-item');
    const r = item.getBoundingClientRect();
    noteDrag = { item, list: item.parentElement, offset: e.clientY - r.top };
    item.classList.add('note-dragging');
    h.setPointerCapture?.(e.pointerId);
  });
  document.addEventListener('pointermove', (e) => {
    if (!noteDrag) return;
    e.preventDefault();
    const { item, list } = noteDrag;
    const y = e.clientY;
    const sibs = [...list.querySelectorAll('.note-item')].filter((x) => x !== item);
    let before = null;
    for (const sb of sibs) { const rr = sb.getBoundingClientRect(); if (y < rr.top + rr.height / 2) { before = sb; break; } }
    if (before) { if (item.nextElementSibling !== before) list.insertBefore(item, before); }
    else if (list.lastElementChild !== item) list.appendChild(item);
    const now = item.getBoundingClientRect();
    const cur = parseFloat(item.style.getPropertyValue('--drag-y')) || 0;
    item.style.setProperty('--drag-y', `${y - noteDrag.offset - (now.top - cur)}px`);
    // 목록 위·아래 끝에서 자동 스크롤
    const lr = list.getBoundingClientRect();
    if (y < lr.top + 30) list.scrollTop -= 10; else if (y > lr.bottom - 30) list.scrollTop += 10;
  });
  const endNoteDrag = () => {
    if (!noteDrag) return;
    const { item, list } = noteDrag;
    item.classList.remove('note-dragging');
    item.style.removeProperty('--drag-y');
    const order = [...list.querySelectorAll('.note-item')].map((x) => x.dataset.note);
    const before = state.notes.map((n) => n.id).join();
    state.notes.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    noteDrag = null; noteDragEnded = true; setTimeout(() => (noteDragEnded = false), 50);
    if (state.notes.map((n) => n.id).join() !== before) { save(); renderNoteList(); }
  };
  document.addEventListener('pointerup', endNoteDrag);
  document.addEventListener('pointercancel', endNoteDrag);

  $('#note-list').addEventListener('click', (e) => {
    if (e.target.closest('[data-note-handle]') || noteDragEnded) return;
    const li = e.target.closest('[data-note]');
    if (li) openNote(li.dataset.note);
  });
  $('#note-back').addEventListener('click', () => {
    noteOpenMobile = false;
    cleanupEmptyNotes();
    currentNote = isMobile() ? null : currentNote;
    renderNotes(false);
  });
  /* ---------- 메모 첨부파일 (기기 저장 + 연동 시 서버) ---------- */
  const FileStore = (() => {
    let dbp = null;
    const db = () => dbp || (dbp = new Promise((res, rej) => {
      const r = indexedDB.open('calendar-files', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('files');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    }));
    const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction('files', mode); const req = fn(t.objectStore('files')); t.oncomplete = () => res(req && req.result); t.onerror = () => rej(t.error); }); };
    return {
      get: (id) => tx('readonly', (st) => st.get(id)).catch(() => null),
      put: (id, blob) => tx('readwrite', (st) => st.put(blob, id)).catch(() => null),
      del: (id) => tx('readwrite', (st) => st.delete(id)).catch(() => null),
    };
  })();
  const MAX_FILE = 20 * 1024 * 1024;
  const fileUrl = (id) => `/api/file/${Sync.code}/${id}`;
  const sizeText = (b) => b < 1024 ? `${b}B` : b < 1048576 ? `${(b / 1024).toFixed(0)}KB` : `${(b / 1048576).toFixed(1)}MB`;
  const objUrls = new Map();
  async function getBlob(f) {
    let blob = await FileStore.get(f.id);
    if (!blob && Sync.code && f.remote) {
      try {
        const r = await fetch(fileUrl(f.id));
        if (r.ok) { blob = await r.blob(); await FileStore.put(f.id, blob); }
      } catch {}
    }
    return blob || null;
  }
  async function blobUrl(f) {
    if (objUrls.has(f.id)) return objUrls.get(f.id);
    const b = await getBlob(f);
    if (!b) return null;
    const u = URL.createObjectURL(b); objUrls.set(f.id, u); return u;
  }
  async function uploadFile(f) {
    if (!Sync.code || f.remote) return;
    const blob = await FileStore.get(f.id);
    if (!blob) return;
    try {
      const r = await fetch(fileUrl(f.id), { method: 'PUT', headers: { 'content-type': f.type || 'application/octet-stream' }, body: blob });
      if (r.ok) {
        for (const n of state.notes) for (const x of (n.files || [])) if (x.id === f.id) x.remote = true;
        save();
        if (state.page === 'notes') renderNoteFiles();
      }
    } catch {}
  }
  function uploadPendingFiles() {
    if (!Sync.code) return;
    for (const n of state.notes) for (const f of (n.files || [])) if (!f.remote) uploadFile(f);
  }
  async function attachFiles(list) {
    const n = noteById(currentNote);
    if (!n || !list || !list.length) return;
    let skipped = 0;
    for (const file of list) {
      if (file.size > MAX_FILE) { skipped++; continue; }
      const id = uid().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24);
      await FileStore.put(id, file);
      const name = file.name || `이미지_${fmt(new Date())}.${(file.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`;
      n.files = [...(n.files || []), { id, name, type: file.type || '', size: file.size, remote: false }];
    }
    n.updated = Date.now();
    save(); renderNoteList(); renderNoteFiles();
    if (skipped) toast(`20MB가 넘는 파일 ${skipped}개는 첨부하지 않았어요`);
    uploadPendingFiles();
  }
  async function renderNoteFiles() {
    const box = $('#note-files');
    const n = noteById(currentNote);
    const files = (n && n.files) || [];
    box.hidden = !files.length;
    box.innerHTML = files.map((f) => {
      const img = (f.type || '').startsWith('image/');
      return `<div class="nf ${img ? 'nf-img' : ''}" data-file="${esc(f.id)}" title="${esc(f.name)}">
        ${img ? `<span class="nf-thumb"><img alt=""></span>` : `<span class="nf-icon">${esc((f.name.split('.').pop() || 'FILE').slice(0, 4).toUpperCase())}</span>`}
        <span class="nf-text"><span class="nf-name">${esc(f.name)}</span><span class="nf-size">${sizeText(f.size || 0)}${!f.remote && Sync.code ? ' · 올리는 중' : ''}</span></span>
        <button class="nf-del" data-file-del="${esc(f.id)}" aria-label="첨부 삭제"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      </div>`;
    }).join('');
    for (const f of files) {
      if (!(f.type || '').startsWith('image/')) continue;
      const u = await blobUrl(f);
      const im = $(`.nf[data-file="${CSS.escape(f.id)}"] img`, box);
      if (im) { if (u) im.src = u; else im.closest('.nf-thumb').classList.add('missing'); }
    }
  }
  $('#note-attach').addEventListener('click', () => $('#note-file').click());
  $('#note-file').addEventListener('change', (e) => { attachFiles([...e.target.files]); e.target.value = ''; });
  $('#note-files').addEventListener('click', async (e) => {
    const del = e.target.closest('[data-file-del]');
    const n = noteById(currentNote);
    if (!n) return;
    if (del) {
      const id = del.dataset.fileDel;
      const f = (n.files || []).find((x) => x.id === id);
      n.files = n.files.filter((x) => x.id !== id);
      n.updated = Date.now();
      save(); renderNoteList(); renderNoteFiles();
      FileStore.del(id);
      if (Sync.code && f && f.remote) fetch(fileUrl(id), { method: 'DELETE' }).catch(() => {});
      toast('첨부파일을 지웠어요');
      return;
    }
    const item = e.target.closest('[data-file]');
    if (!item) return;
    const f = (n.files || []).find((x) => x.id === item.dataset.file);
    const u = await blobUrl(f);
    if (!u) { toast(Sync.code ? '파일을 불러오지 못했어요' : '이 기기에는 파일이 없어요. 기기 연동을 켜면 다른 기기에서도 열려요'); return; }
    const a = Object.assign(document.createElement('a'), { href: u, target: '_blank', rel: 'noopener' });
    if (!/^(image|video|audio|text)\/|pdf/.test(f.type || '')) a.download = f.name;
    document.body.appendChild(a); a.click(); a.remove();
  });
  // 끌어다 놓기 · 붙여넣기
  const editorEl = $('#note-editor');
  let dragDepth = 0;
  editorEl.addEventListener('dragenter', (e) => { if (!noteById(currentNote) || !e.dataTransfer.types.includes('Files')) return; e.preventDefault(); dragDepth++; editorEl.classList.add('dropping'); });
  editorEl.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
  editorEl.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; editorEl.classList.remove('dropping'); } });
  editorEl.addEventListener('drop', (e) => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault(); dragDepth = 0; editorEl.classList.remove('dropping');
    attachFiles([...e.dataTransfer.files]);
  });
  $('#note-body').addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); attachFiles(files); }
  });

  function finishNote() {
    const n = noteById(currentNote);
    clearTimeout(noteTimer);
    noteDirty = false;
    const empty = n && !n.title.trim() && !n.body.trim();
    currentNote = null;
    noteOpenMobile = false;
    cleanupEmptyNotes();
    save();
    document.activeElement?.blur();
    renderNotes(true);
    if (n && !empty) toast('메모를 저장했어요');
  }
  $('#note-done').addEventListener('click', finishNote);
  $('#note-editor').addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); finishNote(); } });

  $('#note-delete').addEventListener('click', () => {
    const n = noteById(currentNote);
    if (!n) return;
    const backup = clone(state.notes);
    const list = sortedNotes();
    const idx = list.findIndex((x) => x.id === n.id);
    state.notes = state.notes.filter((x) => x.id !== n.id);
    currentNote = isMobile() ? null : (list[idx + 1] || list[idx - 1])?.id || null;
    noteOpenMobile = false;
    save(); renderNotes(true);
    toast('메모를 삭제했어요', () => { state.notes = backup; currentNote = n.id; save(); renderNotes(true); });
  });
  $('#btn-new-note').addEventListener('click', newNote);
  $('#note-empty-new').addEventListener('click', newNote);
  let noteDirty = false;
  window.addEventListener('beforeunload', () => { if (noteDirty) { clearTimeout(noteTimer); save(); } });
  // 다른 탭에서 바뀌면 이 탭에도 반영
  window.addEventListener('storage', (e) => {
    if (e.key !== STORE) return;
    const editingNote = document.activeElement?.closest?.('.note-editor');
    state = load();
    if (state.page === 'notes') renderNotes(!editingNote); else render();
    renderSidebar();
  });
  $('#import-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.events)) throw new Error('형식 오류');
      const n = data.events.length + (data.fixed?.length || 0);
      if (!confirm(`백업의 일정 ${n}개, 메모 ${data.notes?.length || 0}개로 현재 데이터를 바꿀까요?\n지금 있는 데이터는 사라져요.`)) return;
      state = normalize(data);
      currentNote = null;
      save(); setPage(state.page);
      toast('백업을 불러왔어요');
    } catch { toast('백업 파일을 읽지 못했어요'); }
  });

  /* ========== 검색 ========== */
  const search = $('#search'), results = $('#search-results');
  let hits = [], hitIdx = -1;

  function runSearch() {
    const q = search.value.trim().toLowerCase();
    if (!q) { results.hidden = true; return; }
    const match = (x) => x.title.toLowerCase().includes(q) || (x.memo || '').toLowerCase().includes(q);
    hits = [
      ...state.events.filter(match).map((ev) => ({ kind: 'event', ref: ev, date: nextOccurrence(ev), sub: isRecurring(ev) ? describeRepeat(ev) : ev.date.replace(/-/g, '.') + ' ' + timeLabel(ev) })),
      ...state.fixed.filter(match).map((f) => ({ kind: 'fixed', ref: f, date: null, sub: '고정 · ' + describeFixed(f) })),
    ].sort((a, b) => (a.date || '9').localeCompare(b.date || '9'));
    const notes = state.notes.filter((n) => (n.title + '\n' + n.body).toLowerCase().includes(q))
      .map((n) => ({ kind: 'note', ref: { ...n, title: noteTitle(n) }, sub: '메모 · ' + noteDate(n.updated) }));
    hits = (state.page === 'notes' ? [...notes, ...hits] : [...hits, ...notes]).slice(0, 30);
    hitIdx = -1;
    results.innerHTML = hits.length
      ? hits.map((h, i) => `<button class="sr-item" data-i="${i}" style="--c:${h.kind === 'note' ? 'var(--text-3)' : esc(catOf(h.ref.cat).color)}"><span class="dot ${h.kind === 'note' ? 'note-dot' : ''}"></span><span><div class="sr-title">${esc(h.kind === 'note' ? h.ref.title : withPlace(h.ref))}</div><div class="sr-sub">${esc(h.sub)}</div></span></button>`).join('')
      : '<div class="sr-empty">검색 결과가 없어요</div>';
    results.hidden = false;
  }
  function pickHit(h) {
    results.hidden = true;
    search.blur();
    if (h.kind === 'note') { if (state.page !== 'notes') setPage('notes'); return openNote(h.ref.id); }
    if (h.kind === 'fixed') return openFixed(h.ref.id);
    if (state.page !== 'calendar') setPage('calendar');
    cursor = parse(h.date);
    setView('day');
  }
  search.addEventListener('input', runSearch);
  search.addEventListener('focus', runSearch);
  search.addEventListener('keydown', (e) => {
    const items = $$('.sr-item', results);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!items.length) return;
      hitIdx = (hitIdx + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items.forEach((x, i) => x.classList.toggle('active', i === hitIdx));
      items[hitIdx].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      const h = hits[hitIdx >= 0 ? hitIdx : 0];
      if (h) pickHit(h);
    } else if (e.key === 'Escape') {
      search.value = ''; results.hidden = true; search.blur();
    }
  });
  results.addEventListener('mousedown', (e) => e.preventDefault());
  results.addEventListener('click', (e) => { const b = e.target.closest('[data-i]'); if (b) pickHit(hits[Number(b.dataset.i)]); });
  search.addEventListener('blur', () => setTimeout(() => (results.hidden = true), 100));

  /* ========== 키보드 ========== */
  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); search.focus(); }
      return;
    }
    if (document.querySelector('dialog[open]') || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) return;
    const k = e.key.toLowerCase();
    if (state.page === 'sites' || state.page === 'ai') return;
    if (state.page === 'notes' && !['n', '/'].includes(k)) return;
    if (e.key === 'ArrowLeft') shift(-1);
    else if (e.key === 'ArrowRight') shift(1);
    else if (k === 't') goToday();
    else if (k === 'm') setView('month');
    else if (k === 'w') setView('week');
    else if (k === 'd') setView('day');
    else if (k === 'n') { e.preventDefault(); if (state.page === 'notes') newNote(); else openEditor(null, { date: defaultNewDate() }); }
    else if (k === 'f') { e.preventDefault(); openFixed(); }
    else if (k === '/') { e.preventDefault(); search.focus(); }
  });

  /* ========== 자주 가는 사이트 ========== */
  const siteDialog = $('#site-dialog');
  let sitesEditing = false;
  let editingSite = null;
  function normalizeUrl(raw) {
    let u = raw.trim();
    if (!u) return null;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u.replace(/^\/+/, '');
    try {
      const url = new URL(u);
      if (!['http:', 'https:'].includes(url.protocol) || !url.hostname.includes('.') && url.hostname !== 'localhost') return null;
      return url.href;
    } catch { return null; }
  }
  const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
  function siteItem(st) {
    const host = hostOf(st.url);
    const letter = esc((st.name || host).trim().charAt(0).toUpperCase());
    const icon = `<span class="site-icon"><span class="site-letter">${letter}</span><img src="https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64" alt="" loading="lazy" referrerpolicy="no-referrer" onload="this.previousElementSibling.remove()" onerror="this.remove()"></span>`;
    const body = `${icon}<span class="site-text"><span class="site-name">${esc(st.name || host)}</span><span class="site-host">${esc(host)}</span></span>`;
    if (sitesEditing) {
      return `<div class="site-item editing" data-site="${esc(st.id)}">
        <span class="site-handle" data-site-handle aria-label="끌어서 순서 바꾸기" title="끌어서 순서 바꾸기"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14M5 12h14M5 16h14"/></svg></span>${body}
        <button class="site-remove" data-site-remove="${esc(st.id)}" aria-label="${esc(st.name)} 삭제"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>`;
    }
    return `<a class="site-item" href="${esc(st.url)}" target="_blank" rel="noopener noreferrer" title="${esc(st.url)}">${body}
      <svg class="site-out" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8"/></svg></a>`;
  }
  function renderSites() {
    const empty = `<button class="site-empty" data-site-add>+ 자주 가는 사이트 추가</button>`;
    const html = state.sites.length ? state.sites.map(siteItem).join('') : empty;
    $('#side-sites').innerHTML = html;
    $('#page-sites-list').innerHTML = state.sites.length ? html : '<p class="ag-empty">자주 가는 사이트를 추가하면 여기서 바로 열 수 있어요.</p>';
    $$('[data-sites-edit]').forEach((b) => { b.textContent = sitesEditing ? '완료' : '편집'; b.hidden = !state.sites.length && !sitesEditing; });
    $('#site-count').textContent = state.sites.length || '';
  }
  const sitesPop = $('#sites-pop');
  function toggleSites(open = sitesPop.hidden) {
    if (open) {
      sitesPop.hidden = false;
      requestAnimationFrame(() => sitesPop.classList.add('open'));
    } else {
      sitesPop.classList.remove('open');
      sitesEditing = false;
      renderSites();
      setTimeout(() => { if (!sitesPop.classList.contains('open')) sitesPop.hidden = true; }, 220);
    }
    $('#sites-toggle').setAttribute('aria-expanded', String(open));
    $('#sites-toggle').classList.toggle('pop-open', open);
  }
  $('#sites-toggle').addEventListener('click', (e) => { e.stopPropagation(); toggleSites(); });
  // 바깥을 누르면 목록만 닫히고 그 클릭은 다른 동작을 하지 않음
  document.addEventListener('click', (e) => {
    if (sitesPop.hidden || siteDialog.open) return;
    if (e.target.closest('#sites-pop, #sites-toggle, #site-dialog, .toast')) return;
    e.stopPropagation();
    e.preventDefault();
    toggleSites(false);
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sitesPop.hidden && !siteDialog.open) toggleSites(false); });
  sitesPop.addEventListener('click', (e) => { if (e.target.closest('a.site-item')) setTimeout(() => toggleSites(false), 50); });

  /* 편집 모드에서 ≡ 손잡이를 끌어 순서 바꾸기 (마우스·터치 공통) */
  let siteDrag = null, siteDragJustEnded = false;
  document.addEventListener('pointerdown', (e) => {
    const h = e.target.closest('[data-site-handle]');
    if (!h) return;
    e.preventDefault();
    const item = h.closest('.site-item');
    const list = item.parentElement;
    const r = item.getBoundingClientRect();
    siteDrag = { item, list, offset: e.clientY - r.top, pointerId: e.pointerId };
    item.classList.add('site-dragging');
    item.style.setProperty('--drag-y', '0px');
    siteDrag.startTop = r.top;
    h.setPointerCapture?.(e.pointerId);
  });
  document.addEventListener('pointermove', (e) => {
    if (!siteDrag) return;
    e.preventDefault();
    const { item, list } = siteDrag;
    const siblings = [...list.querySelectorAll('.site-item')].filter((x) => x !== item);
    const y = e.clientY;
    let before = null;
    for (const sib of siblings) {
      const rr = sib.getBoundingClientRect();
      if (y < rr.top + rr.height / 2) { before = sib; break; }
    }
    if (before) { if (item.nextElementSibling !== before) list.insertBefore(item, before); }
    else if (list.lastElementChild !== item) list.appendChild(item);
    const now = item.getBoundingClientRect();
    const cur = parseFloat(item.style.getPropertyValue('--drag-y')) || 0;
    item.style.setProperty('--drag-y', `${y - siteDrag.offset - (now.top - cur)}px`);
  });
  const endSiteDrag = () => {
    if (!siteDrag) return;
    const { item, list } = siteDrag;
    item.classList.remove('site-dragging');
    item.style.removeProperty('--drag-y');
    const order = [...list.querySelectorAll('.site-item')].map((x) => x.dataset.site);
    const before = state.sites.map((x) => x.id).join();
    state.sites.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    siteDrag = null;
    siteDragJustEnded = true;
    setTimeout(() => (siteDragJustEnded = false), 50);
    if (state.sites.map((x) => x.id).join() !== before) { save(); renderSites(); }
  };
  document.addEventListener('pointerup', endSiteDrag);
  document.addEventListener('pointercancel', endSiteDrag);

  function openSiteDialog(id = null) {
    editingSite = id;
    const st = id ? state.sites.find((x) => x.id === id) : null;
    $('#site-heading').textContent = st ? '사이트 편집' : '사이트 추가';
    $('#site-name').value = st ? st.name : '';
    $('#site-url').value = st ? st.url : '';
    $('#site-delete').hidden = !st;
    $$('.input', siteDialog).forEach((i) => i.classList.remove('invalid'));
    siteDialog.showModal();
    setTimeout(() => $(st ? '#site-name' : '#site-name').focus(), 30);
  }
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-site-add]')) { sitesEditing = false; openSiteDialog(); renderSites(); return; }
    if (e.target.closest('[data-sites-edit]')) { sitesEditing = !sitesEditing; renderSites(); return; }
    const rm = e.target.closest('[data-site-remove]');
    if (rm) {
      e.stopPropagation();
      const backup = clone(state.sites);
      const st = state.sites.find((x) => x.id === rm.dataset.siteRemove);
      state.sites = state.sites.filter((x) => x.id !== st.id);
      if (!state.sites.length) sitesEditing = false;
      save(); renderSites();
      toast(`'${st.name}'을(를) 삭제했어요`, () => { state.sites = backup; save(); renderSites(); });
      return;
    }
    if (e.target.closest('[data-site-handle]') || siteDragJustEnded) return;
    const ed = e.target.closest('.site-item.editing');
    if (ed) openSiteDialog(ed.dataset.site);
  });
  $('#site-cancel').addEventListener('click', () => siteDialog.close());
  siteDialog.addEventListener('click', (e) => { if (e.target === siteDialog) siteDialog.close(); });
  $('#site-delete').addEventListener('click', () => {
    const backup = clone(state.sites);
    state.sites = state.sites.filter((x) => x.id !== editingSite);
    if (!state.sites.length) sitesEditing = false;
    save(); siteDialog.close(); renderSites();
    toast('사이트를 삭제했어요', () => { state.sites = backup; save(); renderSites(); });
  });
  $('#site-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const url = normalizeUrl($('#site-url').value);
    $('#site-url').classList.toggle('invalid', !url);
    if (!url) { toast('주소를 확인해 주세요 (예: instagram.com)'); return; }
    const name = $('#site-name').value.trim() || hostOf(url);
    if (editingSite) Object.assign(state.sites.find((x) => x.id === editingSite), { name, url });
    else state.sites.push({ id: uid(), name, url });
    save(); siteDialog.close(); renderSites();
    toast(editingSite ? '사이트를 수정했어요' : '사이트를 추가했어요');
  });

  /* ========== AI 프로젝트 지도 ========== */
  const AI_STATUS = { todo: '예정', doing: '진행 중', done: '완료' };
  let aiEditing = false;
  const aiGoal = () => state.aiStages.find((x) => x.goal);
  const aiStagesList = () => state.aiStages.filter((x) => !x.goal);
  function renderAI() {
    const goal = aiGoal();
    $('#ai-goal').textContent = goal ? goal.title : '나의 프로젝트';
    $('#ai-goal-sub').textContent = goal && goal.desc ? goal.desc : '';
    $('#ai-edit').textContent = aiEditing ? '완료' : '편집';
    $('#ai-edit').classList.toggle('btn-primary', aiEditing);
    $('#ai-edit').classList.toggle('btn-secondary', !aiEditing);
    $('#page-ai').classList.toggle('ai-editing', aiEditing);
    const stages = aiStagesList();
    const all = state.aiNodes;
    const done = all.filter((n) => n.status === 'done').length;
    $('#ai-progress').innerHTML = all.length
      ? `<span class="ai-bar"><span style="width:${Math.round((done / all.length) * 100)}%"></span></span><span>${done} / ${all.length} 완료</span>` : '';
    if (!stages.length) {
      $('#ai-board').innerHTML = `<div class="ai-empty"><p>아직 프로젝트 단계가 없어요.</p><button class="btn btn-primary" data-ai-add-stage>+ 첫 단계 만들기</button></div>`;
      return;
    }
    $('#ai-board').innerHTML = stages.map((st, si) => {
      const nodes = all.filter((n) => n.stage === st.id);
      const d = nodes.filter((n) => n.status === 'done').length;
      const state_ = nodes.some((n) => n.status === 'doing') ? 'doing' : nodes.length && d === nodes.length ? 'done' : 'todo';
      return `<section class="ai-stage s-${state_}" data-stage="${esc(st.id)}">
        <header class="ai-stage-head" ${aiEditing ? `data-ai-stage-edit="${esc(st.id)}"` : ''}>
          <span class="ai-step">${si + 1}</span>
          <div class="ai-stage-text"><h3>${esc(st.title)}</h3>${st.desc ? `<p>${esc(st.desc)}</p>` : ''}</div>
          ${nodes.length ? `<span class="ai-count">${d}/${nodes.length}</span>` : ''}
        </header>
        <div class="ai-nodes">
          ${nodes.map((n) => `<a class="ai-node st-${n.status || 'todo'} ${n.url ? 'has-link' : ''}" data-ai-node="${esc(n.id)}" ${n.url && !aiEditing ? `href="${esc(n.url)}" target="_blank" rel="noopener noreferrer"` : 'href="#"'}>
              <span class="ai-dot"></span>
              <span class="ai-node-text"><span class="ai-node-title">${esc(n.title)}</span>${n.desc ? `<span class="ai-node-desc">${esc(n.desc)}</span>` : ''}
                <span class="ai-node-meta"><span class="ai-badge">${AI_STATUS[n.status || 'todo']}</span>${(n.tags || []).map((t) => `<span class="ai-tag">${esc(t)}</span>`).join('')}</span></span>
              ${n.url ? '<svg class="ai-go" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M9 7h8v8"/></svg>' : ''}
            </a>`).join('')}
          ${aiEditing ? `<button class="ai-add-node" data-ai-add-node="${esc(st.id)}">+ 항목 추가</button>` : ''}
        </div>
      </section>`;
    }).join('<div class="ai-arrow" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg></div>')
      + (aiEditing ? '<button class="ai-add-stage" data-ai-add-stage>+ 단계 추가</button>' : '');
  }
  const aiDialog = $('#ai-dialog');
  let aiEdit = null; // { kind: 'node'|'stage'|'goal', id, stage }
  function openAIDialog(kind, id, stageId) {
    aiEdit = { kind, id, stage: stageId };
    const src = kind === 'node' ? state.aiNodes.find((x) => x.id === id) : state.aiStages.find((x) => x.id === id);
    $('#ai-heading').textContent = { node: src ? '항목 편집' : '항목 추가', stage: src ? '단계 편집' : '단계 추가', goal: '프로젝트 이름' }[kind];
    $('#ai-title').value = src ? src.title : '';
    $('#ai-desc').value = src ? src.desc || '' : '';
    $('#ai-url').value = src ? src.url || '' : '';
    $('#ai-tags').value = src && src.tags ? src.tags.join(', ') : '';
    $$('#ai-status button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.st === ((src && src.status) || 'todo'))));
    $('#ai-stage-sel').innerHTML = aiStagesList().map((st) => `<option value="${esc(st.id)}" ${st.id === (src ? src.stage : stageId) ? 'selected' : ''}>${esc(st.title)}</option>`).join('');
    $$('.ai-only-node', aiDialog).forEach((x) => (x.hidden = kind !== 'node'));
    $('#ai-delete').hidden = !src || kind === 'goal';
    $('#ai-title').classList.remove('invalid');
    aiDialog.showModal();
    setTimeout(() => $('#ai-title').focus(), 30);
  }
  $('#ai-status').addEventListener('click', (e) => {
    const b = e.target.closest('[data-st]'); if (!b) return;
    $$('#ai-status button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  });
  $('#ai-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const title = $('#ai-title').value.trim();
    if (!title) { $('#ai-title').classList.add('invalid'); return; }
    const desc = $('#ai-desc').value.trim();
    const { kind, id } = aiEdit;
    if (kind === 'node') {
      let url = $('#ai-url').value.trim();
      if (url && !/^[a-z][a-z0-9+.-]*:/i.test(url)) url = 'https://' + url;
      const data = { title, desc, url, stage: $('#ai-stage-sel').value,
        status: $('#ai-status [aria-pressed="true"]')?.dataset.st || 'todo',
        tags: $('#ai-tags').value.split(',').map((t) => t.trim()).filter(Boolean) };
      if (id) Object.assign(state.aiNodes.find((x) => x.id === id), data);
      else state.aiNodes.push({ id: uid(), ...data });
    } else if (kind === 'goal') {
      const g = aiGoal();
      if (g) Object.assign(g, { title, desc }); else state.aiStages.unshift({ id: uid(), goal: true, title, desc });
    } else {
      if (id) Object.assign(state.aiStages.find((x) => x.id === id), { title, desc });
      else state.aiStages.push({ id: uid(), title, desc });
    }
    save(); aiDialog.close(); renderAI();
  });
  $('#ai-delete').addEventListener('click', () => {
    const { kind, id } = aiEdit;
    const backup = { s: clone(state.aiStages), n: clone(state.aiNodes) };
    if (kind === 'node') state.aiNodes = state.aiNodes.filter((x) => x.id !== id);
    else { state.aiStages = state.aiStages.filter((x) => x.id !== id); state.aiNodes = state.aiNodes.filter((x) => x.stage !== id); }
    save(); aiDialog.close(); renderAI();
    toast('삭제했어요', () => { state.aiStages = backup.s; state.aiNodes = backup.n; save(); renderAI(); });
  });
  $('#ai-cancel').addEventListener('click', () => aiDialog.close());
  aiDialog.addEventListener('click', (e) => { if (e.target === aiDialog) aiDialog.close(); });
  $('#ai-edit').addEventListener('click', () => { aiEditing = !aiEditing; renderAI(); });
  $('#ai-goal-wrap').addEventListener('click', () => { if (aiEditing) openAIDialog('goal', aiGoal()?.id); });
  $('#page-ai').addEventListener('click', (e) => {
    if (e.target.closest('[data-ai-add-stage]')) { openAIDialog('stage'); return; }
    const an = e.target.closest('[data-ai-add-node]'); if (an) { openAIDialog('node', null, an.dataset.aiAddNode); return; }
    const se = e.target.closest('[data-ai-stage-edit]'); if (se) { openAIDialog('stage', se.dataset.aiStageEdit); return; }
    const node = e.target.closest('[data-ai-node]');
    if (node) {
      const n = state.aiNodes.find((x) => x.id === node.dataset.aiNode);
      if (aiEditing || !n.url) { e.preventDefault(); openAIDialog('node', n.id); }
    }
  });

  // 개인용 불러오기 링크(#ai=...)로 프로젝트 지도 넣기 — 내용은 코드에 없고 이 기기에만 저장
  function importAIFromHash() {
    const m = location.hash.match(/ai=([A-Za-z0-9_-]+)/);
    if (!m) return;
    history.replaceState(null, '', location.pathname + location.search);
    let plan;
    try {
      const b64 = m[1].replace(/-/g, '+').replace(/_/g, '/');
      const bin = atob(b64 + '==='.slice((b64.length + 3) % 4));
      plan = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    } catch { toast('불러오기 링크를 읽지 못했어요'); return; }
    setTimeout(() => {
      if (!confirm(`'${plan.goal || 'AI 프로젝트'}' 지도를 불러올까요?` + (state.aiStages.length ? '\n지금 있는 AI 페이지 내용은 바뀌어요.' : ''))) return;
      const stages = [{ id: uid(), goal: true, title: plan.goal || '나의 프로젝트', desc: plan.desc || '' }];
      const nodes = [];
      for (const st of plan.stages || []) {
        const sid = uid();
        stages.push({ id: sid, title: st.title, desc: st.desc || '' });
        for (const n of st.nodes || []) nodes.push({ id: uid(), stage: sid, title: n.title, desc: n.desc || '', status: n.status || 'todo', url: n.url || '', tags: n.tags || [] });
      }
      state.aiStages = stages; state.aiNodes = nodes;
      save(); setPage('ai');
      toast('프로젝트 지도를 불러왔어요');
    }, 300);
  }
  window.addEventListener('hashchange', importAIFromHash);
  importAIFromHash();

  /* ========== 다크 / 라이트 모드 ========== */
  function syncThemeButton() {
    const dark = document.documentElement.dataset.theme === 'dark';
    const label = dark ? '라이트 모드로 바꾸기' : '다크 모드로 바꾸기';
    const b = $('#btn-theme');
    b.setAttribute('aria-label', label);
    b.title = label;
  }
  $('#btn-theme').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    const root = document.documentElement;
    root.classList.add('theme-switching'); // 전환 애니메이션 없이 바로 적용
    root.dataset.theme = next;
    $('#theme-color').content = next === 'dark' ? '#000000' : '#f5f5f7';
    try { localStorage.setItem('calendar.theme', next); } catch {}
    syncThemeButton();
    void root.offsetHeight;
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-switching')));
  });
  syncThemeButton();

  /* ========== 사이드바 스크롤바: 마우스가 1초 이상 없으면 숨김 ========== */
  (function sidebarScrollbar() {
    const sb = $('#sidebar');
    let t = null;
    const show = () => { clearTimeout(t); sb.classList.add('show-scroll'); };
    const hideLater = () => { clearTimeout(t); t = setTimeout(() => sb.classList.remove('show-scroll'), 1000); };
    sb.addEventListener('mouseenter', show);
    sb.addEventListener('mousemove', show);
    sb.addEventListener('mouseleave', hideLater);
    sb.addEventListener('scroll', () => { show(); if (!sb.matches(':hover')) hideLater(); }, { passive: true });
  })();

  /* ========== 강아지 동작 로테이션 (5초마다) ========== */
  (function pupActions() {
    const row = $('.side-day-row');
    if (!row || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const acts = ['act-smile', 'act-heart', 'act-fight'];
    let i = 0;
    const play = () => {
      if (document.hidden) return;
      row.classList.remove(...acts);
      void row.offsetWidth;
      row.classList.add(acts[i % acts.length]);
      i++;
    };
    setTimeout(() => { play(); setInterval(play, 5000); }, 2200);
  })();

  /* ========== 토스트 ========== */
  let toastTimer;
  function toast(msg, undo) {
    const el = $('#toast');
    el.innerHTML = esc(msg) + (undo ? ' <button style="color:#2997ff;margin-left:10px;font-weight:600;pointer-events:auto">되돌리기</button>' : '');
    el.classList.add('show');
    if (undo) el.querySelector('button').onclick = () => { undo(); el.classList.remove('show'); };
    el.style.pointerEvents = undo ? 'auto' : 'none';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), undo ? 5000 : 2200);
  }

  /* ========== 시작 ========== */
  mq.addEventListener('change', () => { if (state.page === 'sites' && !isMobile()) setPage('calendar'); else if (state.page === 'notes') renderNotes(false); else render(); });
  // 현재 시각 표시선과 날짜 변경 갱신
  let lastDay = today();
  setInterval(() => {
    if (today() !== lastDay) { if (selected === lastDay) selected = today(); lastDay = today(); render(); return; }
    const line = $('.now-line', view);
    if (line) line.style.top = `${(toMin(new Date().toTimeString().slice(0, 5)) / 60) * H}px`;
  }, 60000);

  /* ========== 기기 연동 (PC ↔ 휴대폰) ========== */
  function applyRemote(merged) {
    const before = JSON.stringify(syncPayload(state));
    for (const c of COLLS) state[c] = merged[c];
    state._tomb = merged._tomb;
    lastSnap = snapshot(state);
    writeLocal();
    if (JSON.stringify(syncPayload(state)) === before) return;
    if (!state.notes.some((n) => n.id === currentNote)) currentNote = null;
    const editingNote = document.activeElement?.closest?.('.note-editor');
    if (state.page === 'notes') renderNotes(!editingNote); else if (state.page === 'ai') renderAI(); else render();
    renderSidebar();
  }

  const Sync = (() => {
    const KEY = 'calendar.sync';
    let cfg = {};
    try { cfg = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
    let pushTimer = null, busy = false, again = false, lastOk = 0, lastErr = '';
    const saveCfg = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch {} };
    const url = () => `/api/sync/${cfg.code}`;
    const linkUrl = () => `${location.origin}${location.pathname}#sync=${cfg.code}`;
    const newCode = () => {
      const a = new Uint8Array(12); crypto.getRandomValues(a);
      return [...a].map((x) => 'abcdefghijkmnpqrstuvwxyz23456789'[x % 32]).join('');
    };

    async function pull() {
      if (!cfg.code) return;
      const r = await fetch(url(), { cache: 'no-store' });
      if (!r.ok) throw new Error('pull ' + r.status);
      const remote = await r.json();
      const merged = mergeData(syncPayload(state), remote.data);
      cfg.rev = remote.rev || 0; saveCfg();
      applyRemote(merged);
      if (!remote.data || JSON.stringify(merged) !== JSON.stringify(remote.data)) await push();
    }
    async function push() {
      if (!cfg.code) return;
      for (let i = 0; i < 3; i++) {
        const r = await fetch(url(), {
          method: 'PUT', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ baseRev: cfg.rev || 0, data: syncPayload(state) }),
        });
        if (r.status === 409) {
          const cur = await r.json();
          cfg.rev = cur.rev || 0; saveCfg();
          applyRemote(mergeData(syncPayload(state), cur.data));
          continue;
        }
        if (!r.ok) throw new Error('push ' + r.status);
        cfg.rev = (await r.json()).rev; saveCfg();
        return;
      }
    }
    async function run(fn) {
      if (!cfg.code) return;
      if (busy) { again = true; return; }
      busy = true;
      try { await fn(); lastOk = Date.now(); lastErr = ''; }
      catch (e) { lastErr = navigator.onLine === false ? '오프라인' : '연결 안 됨'; }
      finally {
        busy = false; renderSyncStatus();
        if (again) { again = false; run(pull); }
      }
    }
    function schedulePush() {
      if (!cfg.code) return;
      clearTimeout(pushTimer);
      pushTimer = setTimeout(() => run(push), 1200);
    }
    async function start() {
      cfg = { code: newCode(), rev: 0 }; saveCfg();
      await run(push);
      await run(pull);
      uploadPendingFiles();
    }
    async function join(code) {
      cfg = { code, rev: 0 }; saveCfg();
      await run(pull);
      uploadPendingFiles();
    }
    function stop() { cfg = {}; saveCfg(); renderSyncStatus(); }

    // 주기적으로 / 화면에 돌아올 때 최신 내용 받기
    setInterval(() => { if (!document.hidden) run(pull); }, 15000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) run(pull); });
    window.addEventListener('online', () => run(pull));
    window.addEventListener('pagehide', () => {
      if (!cfg.code || !pushTimer) return;
      try { fetch(url(), { method: 'PUT', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ baseRev: cfg.rev || 0, data: syncPayload(state) }) }); } catch {}
    });

    return {
      get code() { return cfg.code; }, get lastOk() { return lastOk; }, get lastErr() { return lastErr; },
      linkUrl, schedulePush, start, join, stop, pull: () => run(pull),
    };
  })();

  /* 기기 연동 창 */
  const syncDialog = $('#sync-dialog');
  function agoText(t) {
    if (!t) return '';
    const s = Math.round((Date.now() - t) / 1000);
    return s < 10 ? '방금' : s < 60 ? `${s}초 전` : `${Math.round(s / 60)}분 전`;
  }
  function renderSyncStatus() {
    const on = !!Sync.code;
    $('#sync-off').hidden = on;
    $('#sync-on').hidden = !on;
    if (on) {
      $('#sync-link').value = Sync.linkUrl();
      $('#sync-status').textContent = Sync.lastErr ? `연동됨 · ${Sync.lastErr} (다시 시도 중)` : Sync.lastOk ? `연동됨 · 마지막 동기화 ${agoText(Sync.lastOk)}` : '연동됨 · 동기화 중…';
      $('#sync-status').classList.toggle('warn', !!Sync.lastErr);
    }
  }
  function openSync() { renderSyncStatus(); syncDialog.showModal(); }
  $('#sync-start').addEventListener('click', async () => {
    $('#sync-start').disabled = true;
    await Sync.start();
    $('#sync-start').disabled = false;
    renderSyncStatus();
    if (Sync.lastErr) toast('연동 서버에 연결하지 못했어요');
  });
  $('#sync-join').addEventListener('click', async () => {
    const m = $('#sync-paste').value.trim().match(/(?:sync=)?([a-z0-9]{12})\s*$/i);
    if (!m) { $('#sync-paste').classList.add('invalid'); toast('연동 링크를 확인해 주세요'); return; }
    $('#sync-paste').classList.remove('invalid');
    $('#sync-join').disabled = true;
    await Sync.join(m[1].toLowerCase());
    $('#sync-join').disabled = false;
    $('#sync-paste').value = '';
    renderSyncStatus();
    toast(Sync.lastErr ? '연동 서버에 연결하지 못했어요' : '연동됐어요! 이제 기기끼리 자동으로 맞춰져요');
  });
  $('#sync-copy').addEventListener('click', async () => {
    const v = Sync.linkUrl();
    try { await navigator.clipboard.writeText(v); }
    catch { const i = $('#sync-link'); i.select(); document.execCommand('copy'); }
    toast('연동 링크를 복사했어요');
  });
  $('#sync-stop').addEventListener('click', () => {
    if (!confirm('이 기기의 연동을 해제할까요?\n이 기기의 일정은 그대로 남고, 다른 기기와 더 이상 맞춰지지 않아요.')) return;
    Sync.stop();
    toast('이 기기의 연동을 해제했어요');
  });
  $('#sync-close').addEventListener('click', () => syncDialog.close());
  syncDialog.addEventListener('click', (e) => { if (e.target === syncDialog) syncDialog.close(); });
  setInterval(() => { if (syncDialog.open) renderSyncStatus(); }, 5000);

  // 연동 링크(#sync=코드)로 들어온 경우 (새로 열었을 때, 이미 열린 화면에서 링크를 열었을 때 모두)
  window.addEventListener('hashchange', () => handleSyncLink());
  handleSyncLink();
  function handleSyncLink() {
    const m = location.hash.match(/sync=([a-z0-9]{12})/);
    if (!m) return;
    history.replaceState(null, '', location.pathname + location.search);
    const code = m[1];
    if (Sync.code === code) { toast('이미 연동된 기기예요'); return; }
    const msg = Sync.code
      ? '다른 연동으로 바꿀까요?\n이 기기의 일정은 새 연동의 일정과 합쳐져요.'
      : '이 기기를 연동할까요?\n이 기기에 있던 일정·메모도 함께 합쳐져요.';
    setTimeout(async () => {
      if (!confirm(msg)) return;
      await Sync.join(code);
      toast(Sync.lastErr ? '연동 서버에 연결하지 못했어요' : '연동됐어요! 이제 기기끼리 자동으로 맞춰져요');
    }, 300);
  }

  if (Sync.code) Sync.pull();

  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

  setPage(state.page);
})();
