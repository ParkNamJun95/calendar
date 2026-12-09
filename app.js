(() => {
  'use strict';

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
  const PIN = '<svg class="pin" viewBox="0 0 24 24" aria-label="고정"><path d="M12 17v5M9 3h6l-1 7 3 3v2H7v-2l3-3z"/></svg>';

  /* ========== 저장소 ========== */
  const STORE = 'calendar.v1';
  const DEFAULT_CATS = [
    { id: 'work', name: '업무', color: '#0071e3' },
    { id: 'meeting', name: '회의', color: '#af52de' },
    { id: 'event', name: '이벤트', color: '#ff9500' },
    { id: 'personal', name: '개인', color: '#34c759' },
  ];

  function blank() {
    return { categories: clone(DEFAULT_CATS), events: [], fixed: [], hidden: [], view: 'month' };
  }
  function normalize(s) {
    const b = blank();
    if (!s || typeof s !== 'object') return b;
    return {
      categories: Array.isArray(s.categories) && s.categories.length ? s.categories : b.categories,
      events: Array.isArray(s.events) ? s.events : [],
      fixed: Array.isArray(s.fixed) ? s.fixed : [],
      hidden: Array.isArray(s.hidden) ? s.hidden : [],
      view: ['month', 'week', 'day'].includes(s.view) ? s.view : 'month',
    };
  }
  function load() {
    try { return normalize(JSON.parse(localStorage.getItem(STORE))); } catch { return blank(); }
  }
  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(state)); }
    catch { toast('브라우저 저장소에 저장하지 못했어요'); }
  }

  let state = load();
  let cursor = parse(today());
  let scrollTop = null; // 시간표 스크롤 위치 유지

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
  function itemsOn(ds) {
    const out = [];
    for (const e of state.events) {
      if (eventOn(e, ds)) out.push({ kind: 'event', id: e.id, title: e.title, allDay: !!e.allDay, start: e.start, end: e.end, cat: e.cat, date: ds });
    }
    for (const f of state.fixed) {
      if (fixedOn(f, ds)) out.push({ kind: 'fixed', id: f.id, title: f.title, allDay: false, start: f.start, end: f.end, cat: f.cat, date: ds });
    }
    return out
      .filter((i) => !state.hidden.includes(i.cat))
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
    if (state.view === 'month') renderMonth();
    else renderTimeGrid(state.view === 'week' ? 7 : 1);
    renderLegend();
  }

  function renderHero() {
    const y = cursor.getFullYear(), m = cursor.getMonth() + 1;
    let eyebrow = '', title = '';
    if (state.view === 'month') {
      eyebrow = `${y}년`;
      title = `${m}월`;
    } else if (state.view === 'week') {
      const s = startOfWeek(cursor), e = addDays(s, 6);
      eyebrow = s.getFullYear() === e.getFullYear() ? `${s.getFullYear()}년` : `${s.getFullYear()}–${e.getFullYear()}년`;
      title = s.getMonth() === e.getMonth()
        ? `${s.getMonth() + 1}월 ${s.getDate()}일 – ${e.getDate()}일`
        : `${s.getMonth() + 1}월 ${s.getDate()}일 – ${e.getMonth() + 1}월 ${e.getDate()}일`;
    } else {
      const ds = fmt(cursor), hol = holiday(ds);
      eyebrow = `${y}년 · ${DOW[cursor.getDay()]}요일${hol ? ' · ' + hol : ''}`;
      title = `${m}월 ${cursor.getDate()}일`;
    }
    $('#eyebrow').textContent = eyebrow;
    $('#title').textContent = title;
    $$('#views button').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === state.view)));
    document.title = `${title} · 캘린더`;
  }

  function renderLegend() {
    $('#legend').innerHTML = state.categories.map((c) =>
      `<button class="${state.hidden.includes(c.id) ? 'off' : ''}" data-cat="${esc(c.id)}" style="--c:${esc(c.color)}" title="눌러서 보이기/숨기기"><span class="dot"></span>${esc(c.name)}</button>`
    ).join('');
  }

  function chipHTML(i) {
    const c = catOf(i.cat);
    const draggable = i.kind === 'event';
    return `<div class="chip ${i.allDay ? 'allday' : ''} ${i.kind === 'fixed' ? 'fixed' : ''}" draggable="${draggable}"
      data-kind="${i.kind}" data-id="${esc(i.id)}" data-date="${i.date}" style="--c:${esc(c.color)}" title="${esc(i.title)} · ${timeLabel(i)}">
      ${i.allDay ? '' : `<span class="dot"></span><span class="t">${esc(i.start)}</span>`}
      <span class="ttl">${i.kind === 'fixed' ? PIN : ''}${esc(i.title)}</span></div>`;
  }

  function renderMonth() {
    const y = cursor.getFullYear(), mo = cursor.getMonth();
    const first = new Date(y, mo, 1);
    const start = startOfWeek(first);
    const daysIn = new Date(y, mo + 1, 0).getDate();
    const weeks = Math.ceil((first.getDay() + daysIn) / 7);
    const max = window.innerWidth < 640 ? 3 : 4;
    const t = today();

    let html = '<div class="month"><div class="dow-row">' +
      DOW.map((d, i) => `<div class="dow ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}">${d}</div>`).join('') +
      '</div><div class="month-grid">';

    for (let i = 0; i < weeks * 7; i++) {
      const d = addDays(start, i), ds = fmt(d), hol = holiday(ds);
      const items = itemsOn(ds);
      const shown = items.length > max ? items.slice(0, max - 1) : items;
      const cls = [
        'cell',
        d.getMonth() !== mo && 'other',
        ds === t && 'today',
        d.getDay() === 0 && 'sun',
        d.getDay() === 6 && 'sat',
        hol && 'holiday',
      ].filter(Boolean).join(' ');
      html += `<div class="${cls}" data-date="${ds}">
        <div class="cell-head"><span class="num">${d.getDate()}</span>${hol ? `<span class="hol" title="${esc(hol)}">${esc(hol)}</span>` : ''}</div>
        <div class="chips">${shown.map(chipHTML).join('')}${items.length > shown.length ? `<button class="more" data-more="${ds}">+${items.length - shown.length}개 더</button>` : ''}</div>
      </div>`;
    }
    view.innerHTML = html + '</div></div>';
  }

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
      return `<div class="${cls}" data-goto="${ds}" title="${n === 7 ? '이 날 보기' : ''}"><span class="dname">${DOW[d.getDay()]}</span><span class="dnum">${d.getDate()}</span>${hol ? `<span class="hol">${esc(hol)}</span>` : ''}</div>`;
    }).join('');

    const allday = days.map((d) => {
      const ds = fmt(d);
      return `<div class="ad-cell" data-date="${ds}">${itemsOn(ds).filter((i) => i.allDay).map(chipHTML).join('')}</div>`;
    }).join('');

    const hours = Array.from({ length: 23 }, (_, h) => `<span style="top:${(h + 1) * H}px">${h + 1 < 12 ? '오전' : '오후'} ${((h + 1) % 12) || 12}시</span>`).join('');

    const cols = days.map((d) => {
      const ds = fmt(d);
      const blocks = layout(itemsOn(ds).filter((i) => !i.allDay)).map((b) => {
        const c = catOf(b.cat);
        const h = Math.max(((b.e - b.s) / 60) * H - 2, 20);
        return `<div class="block ${b.kind === 'fixed' ? 'fixed' : ''}" draggable="${b.kind === 'event'}"
          data-kind="${b.kind}" data-id="${esc(b.id)}" data-date="${ds}"
          style="--c:${esc(c.color)};top:${(b.s / 60) * H + 1}px;height:${h}px;left:calc(${(b.col * 100) / b.n}% + 2px);width:calc(${100 / b.n}% - 4px)"
          title="${esc(b.title)} · ${timeLabel(b)}">
          <div class="b-title">${b.kind === 'fixed' ? PIN : ''}${esc(b.title)}</div>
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
      memo: $('#ev-memo').value.trim(), repeat: { freq, until },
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
        <div class="fx-info"><div class="fx-name">${esc(f.title)}</div><div class="fx-meta">${esc(describeFixed(f))} · ${esc(c.name)}</div></div>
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

    const data = { title, days: [...fxDays].sort(), start, end, from, until, cat: $('input[name="fx-cat"]:checked', fxDialog)?.value || state.categories[0].id };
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
    state.hidden = state.hidden.filter((h) => h !== id);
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
      state.events.push({ ...clone(ev), id: uid(), date: to, start, end, allDay, repeat: { freq: 'none', until: '' }, exdates: [] });
      toast('반복 일정 중 이 날짜만 옮겼어요', () => { state.events = backup; save(); render(); });
    } else {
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
  view.addEventListener('click', (e) => {
    const item = e.target.closest('.chip, .block');
    if (item) {
      if (item.dataset.kind === 'fixed') openFixed(item.dataset.id);
      else openEditor(item.dataset.id, { occurrence: item.dataset.date });
      return;
    }
    const more = e.target.closest('[data-more]');
    if (more) { cursor = parse(more.dataset.more); setView('day'); return; }
    const go = e.target.closest('[data-goto]');
    if (go) { if (state.view === 'week') { cursor = parse(go.dataset.goto); setView('day'); } return; }
    const cell = e.target.closest('.cell');
    if (cell) { openEditor(null, { date: cell.dataset.date }); return; }
    const ad = e.target.closest('.ad-cell');
    if (ad) { openEditor(null, { date: ad.dataset.date, allDay: true }); return; }
    const col = e.target.closest('.col');
    if (col) {
      const s = clamp(Math.floor(minuteAt(col, e.clientY) / 30) * 30, 0, 1410);
      openEditor(null, { date: col.dataset.date, start: fromMin(s), end: fromMin(Math.min(s + 60, 1439)) });
    }
  });

  /* ========== 탐색 ========== */
  function setView(v) { state.view = v; save(); render(); }
  function shift(dir) {
    if (state.view === 'month') cursor = new Date(cursor.getFullYear(), cursor.getMonth() + dir, 1);
    else cursor = addDays(cursor, dir * (state.view === 'week' ? 7 : 1));
    render();
  }
  $('#prev').addEventListener('click', () => shift(-1));
  $('#next').addEventListener('click', () => shift(1));
  $('#today').addEventListener('click', () => { cursor = parse(today()); render(); });
  $('#brand').addEventListener('click', (e) => { e.preventDefault(); cursor = parse(today()); setView('month'); });
  $('#views').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) setView(b.dataset.view); });
  $('#legend').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    const id = b.dataset.cat;
    state.hidden = state.hidden.includes(id) ? state.hidden.filter((h) => h !== id) : [...state.hidden, id];
    save(); render();
  });
  $('#btn-new').addEventListener('click', () => openEditor(null, { date: state.view === 'month' && fmt(cursor).slice(0, 7) !== today().slice(0, 7) ? fmt(cursor) : (state.view === 'month' ? today() : fmt(cursor)) }));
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
  });
  $('#import-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!Array.isArray(data.events)) throw new Error('형식 오류');
      const n = data.events.length + (data.fixed?.length || 0);
      if (!confirm(`백업의 일정 ${n}개로 현재 데이터를 바꿀까요?\n지금 있는 일정은 사라져요.`)) return;
      state = normalize(data);
      save(); render();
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
    ].sort((a, b) => (a.date || '9').localeCompare(b.date || '9')).slice(0, 30);
    hitIdx = -1;
    results.innerHTML = hits.length
      ? hits.map((h, i) => `<button class="sr-item" data-i="${i}" style="--c:${esc(catOf(h.ref.cat).color)}"><span class="dot"></span><span><div class="sr-title">${esc(h.ref.title)}</div><div class="sr-sub">${esc(h.sub)}</div></span></button>`).join('')
      : '<div class="sr-empty">검색 결과가 없어요</div>';
    results.hidden = false;
  }
  function pickHit(h) {
    results.hidden = true;
    search.blur();
    if (h.kind === 'fixed') return openFixed(h.ref.id);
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
    if (e.key === 'ArrowLeft') shift(-1);
    else if (e.key === 'ArrowRight') shift(1);
    else if (k === 't') { cursor = parse(today()); render(); }
    else if (k === 'm') setView('month');
    else if (k === 'w') setView('week');
    else if (k === 'd') setView('day');
    else if (k === 'n') { e.preventDefault(); openEditor(null, { date: state.view === 'month' ? today() : fmt(cursor) }); }
    else if (k === 'f') { e.preventDefault(); openFixed(); }
    else if (k === '/') { e.preventDefault(); search.focus(); }
  });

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
  let lastWidthMobile = window.innerWidth < 640;
  window.addEventListener('resize', () => {
    const m = window.innerWidth < 640;
    if (m !== lastWidthMobile) { lastWidthMobile = m; if (state.view === 'month') render(); }
  });
  // 현재 시각 표시선과 날짜 변경 갱신
  let lastDay = today();
  setInterval(() => {
    if (today() !== lastDay) { lastDay = today(); render(); return; }
    const line = $('.now-line', view);
    if (line) line.style.top = `${(toMin(new Date().toTimeString().slice(0, 5)) / 60) * H}px`;
  }, 60000);

  render();
})();
