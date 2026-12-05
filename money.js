// 돈 계산만 담당한다. 브라우저(window.Money)와 node(require) 양쪽에서 쓴다.
(function (root) {
  'use strict';
  const CATS = { food: '식비', cafe: '카페·간식', move: '교통', stay: '숙소', shop: '쇼핑', tour: '관광·입장', etc: '기타' };
  const METHODS = { cash: '현금', card: '카드' };
  const cents = n => Math.round(n * 100);

  // 외화 금액 → 원화. rate는 unit(1 또는 100) 외화당 원화. 부동소수 오차를 지운 뒤 반올림.
  const toKRW = (amount, rate, unit = 1) => Math.round(+(amount * rate / unit).toFixed(6));

  // "1,200" "3.5" 같은 입력 → 양수(소수 둘째 자리까지). 아니면 null.
  // dp: 허용 소수 자릿수(금액 2, 환율 4).
  function parseAmount(s, dp = 2) {
    const t = String(s == null ? '' : s).replace(/[,\s]/g, '');
    if (!new RegExp('^\\d+(\\.\\d{1,' + dp + '})?$').test(t)) return null;
    const n = Number(t);
    return n > 0 ? n : null;
  }

  // 원화 합계는 지출 1건씩 반올림한 값을 더한다(CSV 행 합계와 화면 합계가 항상 같도록).
  function summarize(t) {
    const sp = { cash: 0, card: 0 }, byCat = {};
    let krw = 0;
    for (const e of t.expenses) {
      const k = toKRW(e.amount, t.rate, t.rateUnit);
      sp[e.method] += cents(e.amount);
      krw += k;
      const c = byCat[e.cat] || (byCat[e.cat] = { cat: e.cat, fx: 0, krw: 0 });
      c.fx += cents(e.amount);
      c.krw += k;
    }
    const budget = t.budget || 0;
    return {
      fx: (sp.cash + sp.card) / 100,
      krw,
      cats: Object.values(byCat).map(c => ({ cat: c.cat, fx: c.fx / 100, krw: c.krw })).sort((a, b) => b.krw - a.krw),
      spent: { cash: sp.cash / 100, card: sp.card / 100 },
      balance: { cash: (cents(t.cashStart || 0) - sp.cash) / 100, card: (cents(t.cardStart || 0) - sp.card) / 100 },
      budgetLeft: budget ? budget - krw : null,
      budgetPct: budget ? krw / budget * 100 : null,
    };
  }

  const dayNum = d => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 864e5;

  // 여행 일수(시작일·종료일 포함). 날짜가 없으면 지출 날짜, 그것도 없으면 오늘.
  function tripDays(t, today) {
    const ds = t.expenses.map(e => e.date).sort();
    const a = t.start || ds[0] || today;
    const b = t.end || (t.ended && ds.length ? ds[ds.length - 1] : today);
    return Math.max(1, dayNum(b) - dayNum(a) + 1);
  }

  function receipt(t, today) {
    const s = summarize(t), days = tripDays(t, today), top = s.cats[0];
    return {
      total: s.krw, fx: s.fx, days, cats: s.cats,
      perDay: Math.round(s.krw / days),
      top: top && s.krw > 0 ? { name: CATS[top.cat] || top.cat, pct: Math.round(top.krw / s.krw * 100) } : null,
      saved: t.budget ? Math.max(0, t.budget - s.krw) : null,
      over: t.budget && s.krw > t.budget ? s.krw - t.budget : 0,
    };
  }

  const csvCell = v => (v = typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v, /[",\n\r]/.test(String(v))) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
  function toCSV(t) {
    const rows = [['날짜', '분류', '결제수단', '금액(' + t.currency + ')', '원화환산(원)', '메모']];
    for (const e of [...t.expenses].sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.at - b.at))
      rows.push([e.date, CATS[e.cat] || e.cat, METHODS[e.method], e.amount, toKRW(e.amount, t.rate, t.rateUnit), e.memo || '']);
    return rows.map(r => r.map(csvCell).join(',')).join('\r\n');
  }

  // 불러온 백업 파일이 앱 데이터 형식인지 확인한다. 틀리면 기존 기록을 덮어쓰지 않는다.
  // 화면에 그대로 들어가는 값(id·통화·날짜)은 형식을 엄격히 본다.
  const isDate = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v);
  const isId = v => typeof v === 'string' && /^[a-z0-9]{1,40}$/.test(v);
  const isNum = v => v == null || (typeof v === 'number' && v >= 0 && isFinite(v));
  const isStr = v => v == null || typeof v === 'string';
  const validExpense = e => !!e && isId(e.id) && typeof e.amount === 'number' && e.amount > 0 && isFinite(e.amount) &&
    Object.hasOwn(METHODS, e.method) && Object.hasOwn(CATS, e.cat) && isDate(e.date) && isStr(e.memo);
  const validTrip = t => !!t && isId(t.id) && typeof t.name === 'string' && /^[A-Z]{3}$/.test(t.currency) &&
    typeof t.rate === 'number' && t.rate > 0 && isFinite(t.rate) && (t.rateUnit === 1 || t.rateUnit === 100) &&
    isNum(t.budget) && isNum(t.cashStart) && isNum(t.cardStart) && [t.start, t.end].every(v => !v || isDate(v)) &&
    Array.isArray(t.expenses) && t.expenses.every(validExpense);
  function validBackup(d) { return !!d && Array.isArray(d.trips) && d.trips.every(validTrip); }

  const api = { CATS, METHODS, toKRW, parseAmount, summarize, tripDays, receipt, toCSV, validBackup, validTrip, isDate };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.Money = api;
})(this);
