'use strict';
const M = window.Money, KEY = 'travel-expense:v1';
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const won = n => Math.round(n).toLocaleString('ko-KR') + '원';
const fx = (n, cur) => cur === 'KRW' ? won(n) : n.toLocaleString('ko-KR', { maximumFractionDigits: 2 }) + ' ' + cur;
const today = () => new Date().toLocaleDateString('sv-SE');
const dot = d => d ? d.replace(/-/g, '.') : '';
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const num = v => M.parseAmount(v) || 0;

let S = load(), view = 'home', tid = null, method = 'cash', undo = null, entryDate = null;
const trip = () => S.trips.find(t => t.id === tid);

function load() {
  const raw = localStorage.getItem(KEY), blank = { v: 1, trips: [], lastBackup: null, events: {} };
  let d = null; try { d = JSON.parse(raw); } catch (e) { /* 아래에서 보관 */ }
  if (M.validBackup(d)) return d;
  if (!raw) return blank;
  // 읽지 못한 원본은 지우지 않고 한 벌만 따로 남기고, 멀쩡한 여행은 살린다.
  try { if (localStorage.getItem(KEY + ':broken') !== raw) localStorage.setItem(KEY + ':broken', raw); } catch (e) { /* 공간 부족 */ }
  const ok = d && Array.isArray(d.trips) ? d.trips.filter(M.validTrip) : [];
  setTimeout(() => alert(`저장된 기록 일부를 읽지 못했어요(살린 여행 ${ok.length}개). 원본은 이 브라우저에 따로 보관해 두었습니다.`));
  return { ...blank, ...(d && typeof d === 'object' ? d : {}), trips: ok };
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { alert('기기 저장에 실패했어요. 기록을 잃지 않도록 지금 백업 파일을 내려받아 주세요.'); }
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();

// 분석 도구 연결 자리. 지금은 외부로 아무것도 보내지 않고 이 기기에 횟수만 남긴다.
function track(name) { S.events = S.events || {}; S.events[name] = (S.events[name] || 0) + 1; save(); }

function toast(msg, withUndo) {
  const el = $('#toast');
  el.innerHTML = esc(msg) + (withUndo ? ' <button data-act="undo">되돌리기</button>' : '');
  el.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; undo = null; }, 4000);
}

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(text instanceof Blob ? text : new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---------- 화면 ---------- */
function render() {
  if (view !== 'home' && !trip()) view = 'home';
  const t = trip();
  $('#app').innerHTML = view === 'home' ? homeView() : view === 'trip' ? tripView(t) : receiptView(t);
  if (view === 'receipt') drawReceipt(t);
}

function homeView() {
  const lb = S.lastBackup ? `마지막 백업 ${dot(S.lastBackup.slice(0, 10))}` : '아직 백업한 적이 없어요';
  return `
  <section class="intro wrap">
    <h1>쓴 돈은 두 번 눌러 적고,<br>남은 현금은 바로 확인.</h1>
    <p>여행마다 환율을 직접 정해 두면 모든 지출이 그 환율로 원화 환산됩니다. 가입 없이 이 브라우저에만 저장됩니다.</p>
    <button class="primary" data-act="new">새 여행 만들기</button>
  </section>
  ${S.trips.length ? `<section class="wrap"><h2 class="sec">내 여행</h2><ul class="trips">${S.trips.map(t => {
    const s = M.summarize(t);
    return `<li><button data-act="open" data-id="${t.id}"><span><b>${esc(t.name)}</b><small>${t.currency} · ${t.expenses.length}건${t.ended ? ' · 완주' : ''}</small></span><span class="num">${won(s.krw)}</span></button></li>`;
  }).join('')}</ul></section>` : ''}
  <section class="wrap backup">
    <h2 class="sec">백업</h2>
    <p>브라우저 데이터를 지우거나 기기를 바꾸면 기록도 사라집니다. 여행 중 하루 한 번 백업 파일을 받아 두세요. <b>${lb}</b></p>
    <div class="row"><button data-act="backup">백업 내려받기</button><button data-act="restore">백업 불러오기</button></div>
  </section>`;
}

function balance(t, s, m) {
  const start = m === 'cash' ? t.cashStart : t.cardStart, b = s.balance[m];
  if (!start) return `<div class="bal"><span class="k">${M.METHODS[m]} 사용</span><span class="v num">${fx(s.spent[m], t.currency)}</span><button class="link" data-act="edit">시작 금액 입력하면 잔액 표시</button></div>`;
  return `<div class="bal${b < 0 ? ' neg' : ''}"><span class="k">${M.METHODS[m]} 잔액</span><span class="v num">${fx(b, t.currency)}</span><small>≈ ${won(M.toKRW(b, t.rate, t.rateUnit))}</small><small>시작 ${fx(start, t.currency)}</small></div>`;
}

function tripView(t) {
  const s = M.summarize(t), cur = t.currency, pct = s.budgetPct;
  const level = pct == null ? '' : pct > 100 ? 'over' : pct >= 80 ? 'warn' : '';
  const byDate = {};
  [...t.expenses].sort((a, b) => b.date.localeCompare(a.date) || b.at - a.at).forEach(e => (byDate[e.date] = byDate[e.date] || []).push(e));
  return `
  <section class="wrap head">
    <button class="link" data-act="home">← 여행 목록</button>
    <h1>${esc(t.name)}</h1>
    <p class="meta">${t.start ? dot(t.start) + (t.end ? ' – ' + dot(t.end) : ' 출발') + ' · ' : ''}${t.rateUnit} ${cur} = ${t.rate.toLocaleString('ko-KR')}원 <button class="link" data-act="edit">환율·설정 수정</button></p>
  </section>
  <section class="wrap total">
    <span class="k">총 지출 · 원화 환산</span>
    <strong class="big num">${won(s.krw)}</strong>
    <span class="sub num">${fx(s.fx, cur)}</span>
    ${pct == null ? '<button class="link" data-act="edit">예산 정하기</button>' : `
    <div class="gauge ${level}" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.min(100, Math.round(pct))}" aria-label="예산 사용률"><i style="width:${Math.min(100, pct)}%"></i></div>
    <div class="gauge-label"><span>예산 ${won(t.budget)} 중 ${Math.round(pct)}%</span><span>${s.budgetLeft >= 0 ? '남은 예산 ' + won(s.budgetLeft) : won(-s.budgetLeft) + ' 초과'}</span></div>`}
  </section>
  <section class="wrap"><div class="balances">${balance(t, s, "cash")}${balance(t, s, "card")}</div></section>
  ${t.ended ? '' : `<section class="wrap entry" aria-label="지출 입력">
    <div class="amount"><input id="amt" inputmode="decimal" autocomplete="off" placeholder="금액" aria-label="금액(${cur})"><span>${cur}</span></div>
    <div class="seg" role="group" aria-label="결제수단">${Object.entries(M.METHODS).map(([k, v]) => `<button data-act="method" data-id="${k}" aria-pressed="${method === k}">${v}</button>`).join('')}</div>
    <div class="cats-grid">${Object.entries(M.CATS).map(([k, v]) => `<button data-act="add" data-id="${k}">${v}</button>`).join('')}</div>
    <details${entryDate && entryDate !== today() ? ' open' : ''}><summary>날짜·메모</summary><div class="row"><label>날짜<input id="date" type="date" min="2000-01-01" max="2099-12-31" value="${entryDate || today()}"></label><label>메모<input id="memo" maxlength="60" placeholder="선택"></label></div></details>
    <p class="hint">금액을 적고 분류를 누르면 바로 저장됩니다.</p>
  </section>`}
  ${s.cats.length ? `<section class="wrap"><h2 class="sec">분류별</h2><ul class="bycat">${s.cats.map(c => `
    <li><span>${M.CATS[c.cat]}</span><span class="num">${won(c.krw)}</span><i style="width:${c.krw / (s.cats[0].krw || 1) * 100}%"></i></li>`).join('')}</ul></section>` : ''}
  <section class="wrap"><h2 class="sec">내역 <small>${t.expenses.length}건</small></h2>
    ${Object.keys(byDate).map(d => `<h3 class="day">${dot(d)}</h3><ul class="list">${byDate[d].map(e => `
      <li><span><b>${M.CATS[e.cat]}</b><small>${M.METHODS[e.method]}${e.memo ? ' · ' + esc(e.memo) : ''}</small></span>
      <span class="num r">${fx(e.amount, cur)}<small>${won(M.toKRW(e.amount, t.rate, t.rateUnit))}</small></span>
      <button class="x" data-act="del" data-id="${e.id}" aria-label="삭제">×</button></li>`).join('')}</ul>`).join('') || '<p class="empty">아직 기록이 없어요.</p>'}
  </section>
  <section class="wrap actions">
    ${t.ended ? '<button class="primary" data-act="receipt">여행 영수증 보기</button><button data-act="reopen">기록 다시 열기</button>'
              : '<button class="primary" data-act="finish">여행 마치고 영수증 만들기</button>'}
    <button data-act="csv">CSV 내보내기</button>
    <button data-act="backup">전체 백업 내려받기</button>
    <button class="danger" data-act="deltrip">이 여행 삭제</button>
  </section>`;
}

function receiptView(t) {
  const asked = S.events && S.events.pdf_interest;
  return `
  <section class="wrap head"><button class="link" data-act="open" data-id="${t.id}">← ${esc(t.name)}</button><h1>여행 영수증</h1></section>
  <section class="wrap"><canvas id="rc" width="1080" height="1350" aria-label="여행 영수증 이미지"></canvas>
    <div class="row"><button class="primary" data-act="png">이미지 저장</button>${navigator.canShare ? '<button data-act="share">공유하기</button>' : ''}</div>
    <p class="hint">인스타그램 세로 비율(4:5) PNG로 저장됩니다.</p>
  </section>
  <section class="wrap offer">
    <h2>여행 기록책 PDF <span>2,900원 예정</span></h2>
    <p>날짜별 지출과 분류 합계를 인쇄하기 좋은 한 권의 PDF로 만드는 기능을 준비할지 고민 중입니다. 아직 판매하지 않으며 결제도 일어나지 않습니다.</p>
    ${asked ? '<p class="done">관심 표시를 남겼어요. 고맙습니다.</p>' : '<button data-act="interest">관심 있어요</button>'}
  </section>`;
}

/* ---------- 여행 만들기·수정 ---------- */
function openForm(t) {
  const d = $('#tripForm'), f = d.querySelector('form');
  f.reset(); $('#formErr').textContent = '';
  $('#formTitle').textContent = t ? '여행 설정' : '새 여행';
  if (t) for (const k of ['name', 'currency', 'rate', 'rateUnit', 'cashStart', 'cardStart', 'budget', 'start', 'end']) f.elements[k].value = t[k] || '';
  else f.elements.start.value = today();
  d.returnValue = '';
  d.showModal();
  d.onclose = () => {
    if (d.returnValue !== 'ok') return;
    const v = Object.fromEntries(new FormData(f)), cur = v.currency.trim().toUpperCase();
    const rate = cur === 'KRW' ? 1 : M.parseAmount(v.rate, 4);
    const bad = k => v[k].trim() !== '' && !M.parseAmount(v[k]) && !/^0+$/.test(v[k].trim());
    const err = !v.name.trim() ? '여행 이름을 적어 주세요.' : !/^[A-Z]{3}$/.test(cur) ? '통화는 JPY처럼 영문 3자로 적어 주세요.'
      : !rate ? '환율은 숫자로 적어 주세요(소수 넷째 자리까지).' : bad('cashStart') || bad('cardStart') ? '현금·카드 금액은 숫자로 적어 주세요(소수 둘째 자리까지).'
      : bad('budget') ? '예산은 원 단위 숫자로 적어 주세요.' : v.start && v.end && v.end < v.start ? '종료일이 시작일보다 빠릅니다.' : '';
    if (err) { $('#formErr').textContent = err; d.showModal(); return; }
    const data = { name: v.name.trim(), currency: cur, rate, rateUnit: cur === 'KRW' ? 1 : +v.rateUnit, cashStart: num(v.cashStart), cardStart: num(v.cardStart), budget: Math.round(num(v.budget)), start: v.start, end: v.end };
    if (t) Object.assign(t, data);
    else { const n = { id: uid(), ended: false, expenses: [], ...data }; S.trips.unshift(n); tid = n.id; view = 'trip'; }
    save(); render();
  };
}

/* ---------- 동작 ---------- */
const A = {
  home() { view = 'home'; render(); },
  new() { openForm(); },
  open(id) { tid = id; view = 'trip'; entryDate = null; render(); scrollTo(0, 0); },
  edit() { openForm(trip()); },
  method(id) { method = id; document.querySelectorAll('.seg button').forEach(b => b.setAttribute('aria-pressed', b.dataset.id === id)); },
  add(cat) {
    const t = trip(), amt = $('#amt'), amount = M.parseAmount(amt.value);
    if (!amount) { amt.focus(); toast('금액을 먼저 적어 주세요.'); return; }
    const date = $('#date').value;
    if (!M.isDate(date) || date < '2000' || date > '2099-12-31') { toast('날짜를 확인해 주세요.'); return; }
    entryDate = date;
    const e = { id: uid(), amount, cat, method, date, memo: $('#memo').value.trim(), at: Date.now() };
    t.expenses.push(e); save(); track('expense_add');
    undo = () => { t.expenses = t.expenses.filter(x => x !== e); };
    render(); toast(`${M.CATS[cat]} ${fx(amount, t.currency)} 기록했어요.`, true);
    $('#amt').focus();
  },
  undo() { if (undo) { undo(); undo = null; save(); render(); toast('되돌렸어요.'); } },
  del(id) {
    const t = trip(), e = t.expenses.find(x => x.id === id);
    if (e && confirm(`${dot(e.date)} ${M.CATS[e.cat]} ${fx(e.amount, t.currency)} 기록을 삭제할까요?`)) { t.expenses = t.expenses.filter(x => x !== e); save(); render(); }
  },
  deltrip() {
    const t = trip();
    if (confirm(`'${t.name}' 여행과 지출 ${t.expenses.length}건을 모두 삭제할까요? 되돌릴 수 없습니다.`)) { S.trips = S.trips.filter(x => x !== t); save(); view = 'home'; render(); }
  },
  finish() {
    const t = trip();
    if (!t.expenses.length && !confirm('기록이 없어요. 그래도 여행을 마칠까요?')) return;
    t.ended = true;
    if (!t.end) t.end = t.expenses.map(e => e.date).sort().pop() || today();
    if (t.start && t.end < t.start) t.end = t.start;
    save(); track('trip_finish'); view = 'receipt'; render(); scrollTo(0, 0);
  },
  receipt() { view = 'receipt'; render(); scrollTo(0, 0); },
  reopen() { trip().ended = false; save(); render(); },
  csv() { const t = trip(); download(`${t.name}-지출.csv`, '﻿' + M.toCSV(t), 'text/csv;charset=utf-8'); track('csv_export'); },
  backup() {
    S.lastBackup = new Date().toISOString(); save();
    download(`여행장부-백업-${today()}.json`, JSON.stringify(S, null, 1), 'application/json');
    track('backup_download'); render();
  },
  restore() { $('#restoreFile').click(); },
  png() { $('#rc').toBlob(b => download(`${trip().name}-여행영수증.png`, b)); track('receipt_save'); },
  share() {
    $('#rc').toBlob(b => {
      const file = new File([b], 'travel-receipt.png', { type: 'image/png' });
      if (navigator.canShare({ files: [file] })) navigator.share({ files: [file] }).catch(() => {});
      else A.png();
    });
    track('receipt_share');
  },
  interest() { track('pdf_interest'); render(); },
};

document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (b && A[b.dataset.act]) { e.preventDefault(); A[b.dataset.act](b.dataset.id); }
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'amt') { e.preventDefault(); toast('분류를 누르면 저장됩니다.'); } });
$('#restoreFile').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  let d; try { d = JSON.parse(await f.text()); } catch (_) { d = null; }
  if (!M.validBackup(d)) { alert('여행장부 백업 파일이 아니거나 손상된 파일입니다. 기존 기록은 그대로 둡니다.'); return; }
  if (!confirm(`지금 기록(여행 ${S.trips.length}개)을 백업 파일의 여행 ${d.trips.length}개로 바꿀까요?`)) return;
  S = d; save(); view = 'home'; render(); toast('백업을 불러왔어요.');
});

/* ---------- 영수증 캔버스 ---------- */
function drawReceipt(t) {
  const cv = $('#rc'), x = cv.getContext('2d'), r = M.receipt(t, today());
  const W = 1080, F = '"Apple SD Gothic Neo","Pretendard","Malgun Gothic","Noto Sans KR",sans-serif';
  const INK = '#1d1c19', MUTED = '#8a847a', px = 150, pw = 780, py = 110, ph = 1110, L = px + 64, R = px + pw - 64, C = W / 2;
  const T = (s, X, Y, size, w = 400, align = 'left', color = INK, ls = 0) => {
    x.font = `${w} ${size}px ${F}`; x.textAlign = align; x.fillStyle = color; x.letterSpacing = ls + 'px'; x.fillText(s, X, Y); x.letterSpacing = '0px';
  };
  const fit = (s, size, w, max) => { while (size > 36) { x.font = `${w} ${size}px ${F}`; if (x.measureText(s).width <= max) break; size -= 2; } return size; };
  const clip = (s, max) => { while (s.length > 1 && x.measureText(s).width > max) s = s.slice(0, -2) + '…'; return s; };
  const dash = Y => { x.save(); x.setLineDash([10, 9]); x.strokeStyle = '#c9c2b4'; x.lineWidth = 2; x.beginPath(); x.moveTo(L, Y); x.lineTo(R, Y); x.stroke(); x.restore(); };
  const row = (k, v, Y, size = 30, bold = false, color = INK) => { T(k, L, Y, 28, 400, 'left', bold ? INK : '#4a463f'); T(v, R, Y, size, bold ? 700 : 500, 'right', color); };

  x.fillStyle = '#20342b'; x.fillRect(0, 0, W, 1350);
  // 종이 + 아래 톱니 모양
  x.save(); x.shadowColor = 'rgba(0,0,0,.35)'; x.shadowBlur = 50; x.shadowOffsetY = 18;
  x.beginPath(); x.moveTo(px, py); x.lineTo(px + pw, py);
  const step = pw / 26; for (let i = 0; i <= 26; i++) x.lineTo(px + pw - i * step, py + ph + (i % 2 ? 0 : 16));
  x.closePath(); x.fillStyle = '#fbf9f3'; x.fill(); x.restore();

  T('TRAVEL RECEIPT', C, 200, 24, 600, 'center', MUTED, 8);
  const ns = fit(t.name, 58, 700, pw - 140); x.font = `700 ${ns}px ${F}`; T(clip(t.name, pw - 140), C, 282, ns, 700, 'center');
  const nights = r.days > 1 ? `${r.days - 1}박 ${r.days}일` : '1일';
  T(`${dot(t.start || t.expenses.map(e => e.date).sort()[0] || '')}${t.end ? ' – ' + dot(t.end).slice(5) : ''} · ${nights}`, C, 338, 26, 400, 'center', MUTED);
  dash(386);

  let y = 446;
  r.cats.slice(0, 5).forEach(c => { row(M.CATS[c.cat], won(c.krw), y); y += 50; });
  if (r.cats.length > 5) { row(`그 외 ${r.cats.length - 5}개 분류`, won(r.cats.slice(5).reduce((a, c) => a + c.krw, 0)), y); y += 50; }
  if (!r.cats.length) { T('기록된 지출 없음', C, y, 28, 400, 'center', MUTED); y += 56; }
  dash(y - 14); y += 50;

  T('총 지출', L, y, 30, 600, 'left'); T(won(r.total), R, y + 4, 60, 800, 'right');
  y += 44; T(`${fx(r.fx, t.currency)} · ${t.rateUnit} ${t.currency} = ${t.rate.toLocaleString('ko-KR')}원`, R, y, 22, 400, 'right', MUTED);
  y += 58; row('하루 평균', won(r.perDay), y);
  if (r.top) { y += 50; row('가장 많이 쓴 곳', `${r.top.name} ${r.top.pct}%`, y); }
  if (r.saved != null) { y += 50; r.over ? row('예산 초과', won(r.over), y, 32, true, '#a8452c') : row('예산 안에서 남긴 돈', won(r.saved), y, 34, true, '#2d6a4f'); }
  dash(y + 36);

  // 장식용 바코드(여행 id로 모양 고정) + 완주 도장
  let h = 0; for (const ch of t.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const by = Math.max(y + 70, py + ph - 190);
  for (let bx = L; bx < L + 360;) { h = (h * 1103515245 + 12345) >>> 0; const w = 2 + (h >>> 28) % 5; x.fillStyle = INK; if ((h >>> 20) & 1) x.fillRect(bx, by, w, 74); bx += w + 3; }
  T(t.id.toUpperCase(), L, by + 104, 20, 400, 'left', MUTED, 4);
  if (t.ended) {
    x.save(); x.translate(R - 95, by + 40); x.rotate(-0.22); x.strokeStyle = x.fillStyle = 'rgba(176,58,40,.88)';
    x.lineWidth = 5; x.beginPath(); x.arc(0, 0, 84, 0, 7); x.stroke(); x.lineWidth = 2; x.beginPath(); x.arc(0, 0, 72, 0, 7); x.stroke();
    T('완주', 0, 16, 44, 800, 'center', x.fillStyle); T('COMPLETE', 0, 46, 15, 700, 'center', x.fillStyle, 3); T(dot(t.end).slice(2), 0, -36, 15, 600, 'center', x.fillStyle, 1);
    x.restore();
  }
  T('여행장부 · junho2757q-source.github.io/travel-expense', C, 1306, 22, 400, 'center', 'rgba(255,255,255,.55)', 1);
}

render();
