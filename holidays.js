/*
 * 한국 공휴일 계산
 * - 양력 공휴일은 매년 자동 계산
 * - 설날·추석·부처님오신날(음력)은 아래 LUNAR 표에서 가져옴
 * - 대체공휴일은 「관공서의 공휴일에 관한 규정」 기준으로 자동 계산
 * - 선거일·임시공휴일은 EXTRA에 직접 추가
 *
 * 2025~2027: 우주항공청 월력요항 기준으로 확인함
 * 2028~2030: 음력 날짜 기준 계산값 — 해당 연도 월력요항 발표 후 확인 권장
 */
(function () {
  'use strict';

  // [월-일, 이름, 대체공휴일 대상 여부, 시작 연도]
  const SOLAR = [
    ['01-01', '신정', false],
    ['03-01', '삼일절', true],
    ['05-01', '노동절', true, 2026],
    ['05-05', '어린이날', true],
    ['06-06', '현충일', false],
    ['07-17', '제헌절', true, 2026],
    ['08-15', '광복절', true],
    ['10-03', '개천절', true],
    ['10-09', '한글날', true],
    ['12-25', '성탄절', true],
  ];

  // 설날 당일, 부처님오신날, 추석 당일 (양력)
  const LUNAR = {
    2025: { seol: '01-29', buddha: '05-05', chuseok: '10-06' },
    2026: { seol: '02-17', buddha: '05-24', chuseok: '09-25' },
    2027: { seol: '02-07', buddha: '05-13', chuseok: '09-15' },
    2028: { seol: '01-26', buddha: '05-02', chuseok: '10-03' },
    2029: { seol: '02-13', buddha: '05-20', chuseok: '09-22' },
    2030: { seol: '02-03', buddha: '05-09', chuseok: '09-12' },
  };

  // 선거일, 임시공휴일 등 (필요할 때 여기에 추가)
  const EXTRA = {
    '2025-01-27': '임시공휴일',
    '2025-06-03': '대통령 선거일',
    '2026-06-03': '지방선거일',
  };

  const pad = (n) => String(n).padStart(2, '0');
  const fmt = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const mk = (y, md) => new Date(y, Number(md.slice(0, 2)) - 1, Number(md.slice(3)));

  const cache = {};

  function forYear(y) {
    if (cache[y]) return cache[y];
    const map = {}; // 'YYYY-MM-DD' -> [이름...]
    const add = (ds, name) => (map[ds] = map[ds] || []).push(name);

    const singles = []; // 대체공휴일 대상 단일 공휴일
    for (const [md, name, sub, since] of SOLAR) {
      if (since && y < since) continue;
      const ds = fmt(mk(y, md));
      add(ds, name);
      if (sub) singles.push(ds);
    }

    const blocks = []; // 설날·추석 3일 연휴
    const lunar = LUNAR[y];
    if (lunar) {
      for (const [key, name] of [['seol', '설날'], ['chuseok', '추석']]) {
        const c = mk(y, lunar[key]);
        const days = [addDays(c, -1), c, addDays(c, 1)].map(fmt);
        days.forEach((ds) => add(ds, name));
        blocks.push(days);
      }
      const b = fmt(mk(y, lunar.buddha));
      add(b, '부처님오신날');
      singles.push(b);
    }

    for (const [ds, name] of Object.entries(EXTRA)) {
      if (ds.startsWith(String(y))) add(ds, name);
    }

    // 대체공휴일 (2025년 이후 규정 기준, 음력 표가 있는 해만 계산)
    if (lunar) {
      const blockDays = new Set(blocks.flat());
      const dow = (ds) => new Date(ds).getUTCDay();
      const triggers = []; // 대체공휴일이 필요한 [기준일, 이름]

      for (const days of blocks) {
        const hit = days.some((ds) => dow(ds) === 0 || map[ds].length > 1);
        if (hit) triggers.push([days[2], map[days[1]][0]]);
      }
      const seen = new Set();
      for (const ds of singles) {
        if (seen.has(ds)) continue;
        const d = dow(ds);
        const overlap = map[ds].length > 1 && !blockDays.has(ds);
        if (d === 0 || d === 6 || overlap) {
          seen.add(ds);
          triggers.push([ds, map[ds][0]]);
        }
      }
      triggers.sort((a, b) => a[0].localeCompare(b[0]));

      for (const [ds, name] of triggers) {
        let d = addDays(new Date(ds + 'T00:00:00'), 1);
        while (d.getDay() === 0 || d.getDay() === 6 || map[fmt(d)]) d = addDays(d, 1);
        add(fmt(d), `대체공휴일(${name})`);
      }
    }

    const out = {};
    for (const [ds, names] of Object.entries(map)) out[ds] = [...new Set(names)].join(' · ');
    return (cache[y] = out);
  }

  function get(ds) {
    return forYear(Number(ds.slice(0, 4)))[ds] || null;
  }

  const api = { forYear, get };
  if (typeof module !== 'undefined') module.exports = api;
  if (typeof window !== 'undefined') window.KoreanHolidays = api;
})();
