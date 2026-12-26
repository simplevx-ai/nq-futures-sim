// 화면 연결: 시세 → 차트·호가·엔진, 주문 패널, 계좌, 아래 표, 설정
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const KEY = 'nqsim-v1';

  // ---------- 저장 ----------
  // S = 지금 보고 있는 계좌(실시간이면 SL, 과거 재생이면 SR), P = 화면 설정, RS = 재생 위치
  let S, SL, SR = null, RS = null, P;
  const defP = { src: 'hl', tf: '5m', kind: 'limit', oc: 'open', ma: true, lines: true, clickPx: true, color: 'okx', confirm: false, sound: true, grp: '1', rpSpeed: 60, cmeOnly: true };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && raw.S && raw.S.kind === 'nq') {
      SL = Engine.migrate(raw.S); P = Object.assign({}, defP, raw.P);
      if (raw.R && raw.R.v) SR = Engine.migrate(raw.R);
      if (raw.RS && raw.RS.t) RS = raw.RS;
    }
  } catch (e) { /* 새로 시작 */ }
  if (!SL) { SL = Engine.create(50000, 'MNQ'); P = Object.assign({}, defP); }
  S = SL;
  let mode = 'live'; // 'live' | 'replay'
  const nowT = () => (mode === 'replay' ? Replay.t : Date.now());
  const PS = () => Engine.list(S); // 지금 포지션들(롱·숏)
  const sideName = (d) => (d === 'long' ? '롱' : '숏');
  let dirty = false;
  const save = () => { dirty = true; };
  // 껐다 켜도 그대로: 1.5초마다, 화면을 내리거나 닫을 때 바로 저장
  function saveNow() {
    if (mode === 'replay' && Replay.on) RS = Object.assign({}, RS, { t: Replay.t });
    try { localStorage.setItem(KEY, JSON.stringify({ S: SL, P, R: SR, RS })); } catch (e) { toast('저장 안 됨', '브라우저 저장 공간이 모자라요', 'bad'); }
  }
  setInterval(() => { if (dirty) { dirty = false; saveNow(); } }, 1500);
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
  window.addEventListener('pagehide', saveNow);
  // 브라우저가 저장 내용을 함부로 지우지 않게 요청(지원하는 곳만)
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}

  // ---------- 숫자 모양 ----------
  const fp = (x) => (x == null || !isFinite(x)) ? '-' : x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fu = (x, d = 2) => (x == null || !isFinite(x)) ? '-' : x.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  const fq = (x) => (x == null || !isFinite(x)) ? '-' : String(Math.round(x));
  const fbq = (x) => (x == null || !isFinite(x)) ? '-' : x >= 100 ? x.toFixed(0) : x > 0 && x < 0.01 ? '<0.01' : x.toFixed(2); // 호가·체결 수량(계약 환산)
  const pxIn = (x) => Engine.roundTick(x).toFixed(2);
  const fs = (x, d = 2) => (x == null || !isFinite(x)) ? '-' : (x > 0 ? '+' : '') + fu(x, d);
  const big = (x) => !isFinite(x) ? '-' : x >= 1e9 ? (x / 1e9).toFixed(2) + 'B' : x >= 1e6 ? (x / 1e6).toFixed(2) + 'M' : x >= 1e3 ? (x / 1e3).toFixed(2) + 'K' : x.toFixed(2);
  const pctTxt = (r) => (r * 100).toLocaleString('en-US', { maximumFractionDigits: r >= 10 ? 0 : 2 }) + '%';
  const cls = (x) => x > 0 ? 'up' : x < 0 ? 'down' : '';
  const p2 = (n) => String(n).padStart(2, '0');
  const tm = (t) => { const d = new Date(t); return p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds()); };
  const dtm = (t) => { const d = new Date(t); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + tm(t); };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const parse = (v) => { const x = parseFloat(String(v).replace(/,/g, '')); return isFinite(x) ? x : NaN; };

  // ---------- CME 장 시간(미국 동부 시각): 일 18:00 ~ 금 17:00, 월~목 17:00~18:00 쉼. 공휴일은 반영 안 함 ----------
  const etFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  function etParts(t) { const o = {}; for (const x of etFmt.formatToParts(new Date(t))) o[x.type] = x.value; return { wd: WD[o.weekday], m: (+o.hour % 24) * 60 + +o.minute }; }
  function cmeOpen(t) {
    const { wd, m } = etParts(t);
    if (wd === 6) return false;
    if (wd === 0) return m >= 18 * 60;
    if (wd === 5) return m < 17 * 60;
    return !(m >= 17 * 60 && m < 18 * 60);
  }
  function nextChange(t) { // 다음에 열림/닫힘이 바뀌는 시각
    const now = cmeOpen(t);
    let x = Math.floor(t / 60e3) * 60e3 + 60e3;
    for (let i = 0; i < 5000 && cmeOpen(x) === now; i++) x += 15 * 60e3;
    let lo = x - 15 * 60e3;
    while (lo < x && cmeOpen(lo) === now) lo += 60e3;
    return lo;
  }
  const closedNow = (t) => P.cmeOnly && !cmeOpen(t);
  const WDK = ['일', '월', '화', '수', '목', '금', '토'];
  const whenTxt = (ms) => { const d = new Date(ms); return WDK[d.getDay()] + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  // 휴장 중 연습 켜고 끄기: 끄면 걸어 둔 지정가를 지금 가격으로 바로 확인
  function setCmeOnly(on) {
    P.cmeOnly = on; save();
    if (!on && mode === 'live' && M.last && (S.orders.length || PS().some((p) => p.tp || p.sl))) {
      const before = S.fills.length;
      const done = Engine.sweep(S, mkt()).concat(Engine.onTrade(S, M.last, mkt()));
      if (done.length) { announceFills(before); afterChange(); }
    }
    dirtyTable = true; updateOrderInfo(); drawHead(true);
  }

  // ---------- 시장 상태 ----------
  const M = { last: 0, prevLast: 0, mark: 0, index: 0, asks: [], bids: [], tick: null, trades: [] };
  const mkt = () => ({ asks: M.asks, bids: M.bids, last: M.last, mark: M.mark || M.last, t: nowT(), closed: closedNow(nowT()) });

  // ---------- 알림 ----------
  let actx;
  function beep(up) {
    if (!P.sound) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const o = actx.createOscillator(), g = actx.createGain();
      o.frequency.value = up ? 880 : 520; g.gain.value = 0.06;
      o.connect(g); g.connect(actx.destination); o.start(); o.stop(actx.currentTime + 0.09);
    } catch (e) {}
  }
  function toast(title, msg, kind) {
    const el = document.createElement('div');
    el.className = 'toast ' + (kind || '');
    el.innerHTML = '<b>' + esc(title) + '</b>' + (msg ? '<span class="mut">' + esc(msg) + '</span>' : '');
    $('toasts').prepend(el);
    setTimeout(() => el.remove(), kind === 'bad' ? 6000 : 3500);
    while ($('toasts').children.length > 4) $('toasts').lastChild.remove();
  }

  // 체결이 새로 생기면 알림
  let seenFills = S.fills.length ? S.fills[0].t + ':' + S.fills.length : '';
  // 유지 증거금 아래 경고(한 번만) — 강제청산은 0원에서만
  let mcWarned = false;
  function mcWarn(mk) {
    const mr = Engine.marginRatio(S, mk);
    if (mr != null && mr < 1) {
      if (!mcWarned) { mcWarned = true; toast('유지 증거금 아래예요', '실제 증권사라면 돈을 채우라는 요청(마진콜)이 와요. 이 앱은 계좌 돈이 0원이 될 때만 정리해요.', 'warn'); }
    } else mcWarned = false;
  }
  // 체결 알림에 붙일 지금 강제청산가
  function liqTxt(f) {
    const p = f.act === '강제청산' ? null : S.pos[f.ps];
    const lp = p && Engine.liqPrice(S, p);
    return p ? ' · 강제청산가 ' + (lp ? fp(lp) : '없음') : '';
  }
  // 주문 전 강제청산가 미리 보기(체결되면 이 가격에서 0원)
  function liqPrev(side, q, px) {
    const v = Engine.previewLiq(S, side, q, px);
    return v ? fp(v) + ' (' + (v > px ? '+' : '') + ((v / px - 1) * 100).toFixed(1) + '%)' : '없음';
  }
  // 수량 막대 위 % 말풍선
  function pctUI(p) {
    const o = $('pctOut');
    if (!o) return;
    o.textContent = p + '%';
    o.style.left = 'calc(' + p + '% + ' + (8 - p * 0.16) + 'px)';
    o.classList.toggle('off', !(p > 0));
  }
  function announceFills(before) {
    const added = S.fills.length - before;
    if (added <= 0) return;
    for (const f of S.fills.slice(0, Math.min(added, 3)).reverse()) {
      const L = f.side === 'buy';
      toast((f.act || '체결') + ' · ' + (L ? '매수' : '매도'), fq(f.qty) + '계약 @ ' + fp(f.px) + (f.pnl ? ' · 손익 $' + fs(f.pnl) : '') + liqTxt(f), f.act === '강제청산' ? 'bad' : 'ok');
      beep(L);
    }
    seenFills = S.fills[0].t + ':' + S.fills.length;
    void seenFills;
  }

  // ---------- 차트 ----------
  const COLORS = { okx: { up: '#25a750', down: '#ca3f64' }, kr: { up: '#f6465d', down: '#3b82f6' } };
  document.body.className = P.color === 'kr' ? 'c-kr' : 'c-okx';
  if (!window.LightweightCharts) {
    $('chart').innerHTML = '<div class="empty">차트 프로그램을 받지 못했어요. 인터넷 연결을 확인해 주세요.<br><button type="button" class="reset" onclick="location.reload()" style="margin-top:12px;min-height:44px;padding:0 18px;border:1px solid #555;border-radius:10px;background:#222;color:#fff;font-size:15px">다시 불러오기</button></div>';
  }
  const hasChart = !!window.LightweightCharts;
  if (hasChart) Chart.init($('chart'), { colors: COLORS[P.color] || COLORS.okx });

  let loadSeq = 0;
  async function loadChart() {
    const my = ++loadSeq;
    if (!hasChart) return;
    $('legend').textContent = '차트 불러오는 중…';
    try {
      const bars = await Feed.history(P.tf);
      if (my !== loadSeq) return;
      if (!bars.length) throw new Error('봉 자료가 비어 있어요');
      Chart.setBars(bars, Feed.TF_MS[P.tf], (oldest) => Feed.history(P.tf, oldest));
      Chart.setMA(P.ma);
      drawLines(); Chart.setFills(S.fills);
      legend(Chart.lastBar(), Chart.maAt(Chart.barsCount - 1));
    } catch (e) {
      if (my !== loadSeq) return; // 그 사이 다른 차트로 바뀌었으면 옛 실패는 무시
      $('legend').textContent = '차트를 받지 못했어요(' + e.message + '). 잠시 뒤 다시 시도합니다.';
      setTimeout(() => { if (my === loadSeq) loadChart(); }, 5000);
    }
  }
  function legend(b, mas) {
    if (!b) return;
    const ch = b.close - b.open, pc = ch / b.open * 100;
    let h = '<b>' + S.inst + ' · ' + tfName(P.tf) + '</b>시 <span class="' + cls(ch) + '">' + fp(b.open) + '</span> 고 <span class="' + cls(ch) + '">' + fp(b.high) + '</span> 저 <span class="' + cls(ch) + '">' + fp(b.low) + '</span> 종 <span class="' + cls(ch) + '">' + fp(b.close) + '</span> <span class="' + cls(ch) + '">' + fs(ch, 1) + ' (' + fs(pc) + '%)</span> 량 ' + big(b.volume);
    if (P.ma && mas) h += '  ' + mas.filter(Boolean).map((m) => '<span style="color:' + m.c + '">MA' + m.n + ' ' + fp(m.v) + '</span>').join(' ');
    $('legend').innerHTML = h;
  }
  const tfName = (t) => ({ '1m': '1분', '3m': '3분', '5m': '5분', '15m': '15분', '30m': '30분', '1h': '1시간', '4h': '4시간', '1d': '일봉' }[t]);
  if (hasChart) {
    let hoverOn = false;
    Chart.onHover((b, mas) => { hoverOn = true; legend(b, mas); });
    Chart.onClickPrice((px) => {
      if (!P.clickPx || P.oc === 'close' && P.kind === 'market') return;
      if (P.kind === 'limit') { bbo = false; syncBbo(); $('inPx').value = pxIn(px); toast('가격 넣음', fp(Engine.roundTick(px)), ''); }
      else if (P.kind === 'trigger') { $('inTrig').value = pxIn(px); toast('조건 가격 넣음', fp(Engine.roundTick(px)), ''); }
      updateOrderInfo();
    });
    void hoverOn;
  }

  function drawLines() {
    if (!hasChart) return;
    if (!P.lines) { Chart.setLines([]); return; }
    const c = COLORS[P.color] || COLORS.okx;
    const ls = [];
    const many = PS().length > 1;
    const lqDone = new Set();
    for (const p of PS()) {
      const nm = many ? sideName(p.side) + ' ' : '';
      ls.push({ price: p.entry, color: p.side === 'long' ? c.up : c.down, title: sideName(p.side) + ' ' + fq(p.qty) + '계약', style: 0 });
      const lq = Engine.liqPrice(S, p);
      if (lq && !lqDone.has(Math.round(lq * 10))) { lqDone.add(Math.round(lq * 10)); ls.push({ price: lq, color: '#f0a33a', title: '강제청산가' }); }
      const rb = Engine.roundBreakEven(S, p); if (rb && p.adds + p.reduces > 1) ls.push({ price: rb, color: '#9aa4b2', title: nm + '본전(판)' });
      if (p.tp) ls.push({ price: p.tp, color: c.up, title: nm + 'TP' });
      if (p.sl) ls.push({ price: p.sl, color: c.down, title: nm + 'SL' });
    }
    for (const o of S.orders) {
      const px = o.kind === 'limit' ? o.px : o.trigPx;
      ls.push({ price: px, color: o.side === 'buy' ? c.up : c.down, title: (o.kind === 'limit' ? '지정 ' : '조건 ') + ordName(o) + ' ' + fq(o.qty - o.filled), style: 2 });
    }
    Chart.setLines(ls);
  }

  // ---------- 시세 받기 ----------
  Feed.on('status', (s) => { if (mode !== 'live') return; $('hDot').className = 'dot ' + s; $('hDot').title = { live: '실시간 연결됨', reconnecting: '다시 연결 중', connecting: '연결 중', off: '끊김' }[s] || s; });
  Feed.on('ticker', (d) => { if (mode !== 'live') return; M.tick = d; if (!M.last) setLast(d.last); });
  Feed.on('index', (d) => { if (mode !== 'live') return; M.index = d.index; });
  Feed.on('book', (d) => {
    if (mode !== 'live') return; const m = S.spec.mult; M.asks = d.asks.map((l) => [l[0], l[1] / m]); M.bids = d.bids.map((l) => [l[0], l[1] / m]); dirtyBook = true;
    // 호가가 걸어 둔 지정가에 닿으면 체결(체결이 드물어도 지정가 매도·매수가 걸려 있지 않게)
    if (catching || !S.orders.length || closedNow(Date.now())) return;
    const before = S.fills.length;
    if (Engine.crossBook(S, mkt()).length) { announceFills(before); afterChange(); updateOrderInfo(); }
  });
  Feed.on('candle', (b) => { if (mode !== 'live') return; if (b.tf === P.tf && hasChart) Chart.update(b); });
  let wasClosed = true;
  Feed.on('trade', (d) => {
    if (mode !== 'live') return;
    setLast(d.px);
    M.trades.unshift({ px: d.px, qty: d.qty / S.spec.mult, side: d.side, ts: d.ts }); if (M.trades.length > 60) M.trades.length = 60;
    dirtyTrades = true;
    if (hasChart) Chart.tick(d.px, d.qty, d.ts);
    if (catching) return; // 꺼져 있던 동안을 맞추는 중에는 엔진에 넣지 않음(끝나면 이어서)
    if (closedNow(d.ts || Date.now())) { wasClosed = true; S.seenT = d.ts || Date.now(); dirty = true; return; } // CME 휴장 중에는 체결·정리 없음
    if (wasClosed) { // 장이 막 열림: 휴장 동안 가격을 넘어선 지정가는 지금 호가로 체결
      wasClosed = false;
      const b0 = S.fills.length;
      if (Engine.sweep(S, mkt()).length) { announceFills(b0); afterChange(); }
    }
    if (S.orders.length || PS().some((p) => p.tp || p.sl)) {
      const before = S.fills.length;
      const done = Engine.onTrade(S, d.px, mkt());
      if (done.length) { announceFills(before); afterChange(); }
    }
    S.seenT = d.ts || Date.now(); dirty = true;
  });
  Feed.on('mark', (d) => {
    if (mode !== 'live') return;
    M.mark = d.mark;
    if (catching || closedNow(Date.now())) return;
    const before = S.fills.length;
    const r = Engine.onMark(S, d.mark, mkt());
    if (S.fills.length !== before) {
      announceFills(before);
      if (r && r.liq) toast('강제청산(반대매매)되었습니다', '계좌 돈이 0원이 되었어요. 포지션 기록에서 확인하세요.', 'bad');
      afterChange();
    }
    mcWarn(d.mark);
    dirtyAcct = true;
  });
  function setLast(px) {
    const first = !M.last;
    M.prevLast = M.last || px; M.last = px; dirtyHead = true;
    if (first) { // 첫 가격이 오면 비어 있는 가격 칸 채우기
      if (P.kind === 'limit' && !bbo && !$('inPx').value) $('inPx').value = pxIn(px);
      if (P.kind === 'trigger' && !$('inTrig').value) $('inTrig').value = pxIn(px);
    }
  }

  function afterChange() { save(); drawLines(); if (hasChart) Chart.setFills(S.fills); dirtyAcct = true; dirtyTable = true; posKey = ''; }

  // ---------- 그리기(한 화면에 몰아서) ----------
  let dirtyHead = true, dirtyBook = true, dirtyTrades = true, dirtyAcct = true, dirtyTable = true;
  let lastDraw = 0;
  function frame(ts) {
    if (ts - lastDraw > 120) {
      lastDraw = ts;
      if (dirtyHead) { dirtyHead = false; drawHead(); }
      if (dirtyBook) { dirtyBook = false; drawBook(); }
      if (dirtyTrades && !$('tradesView').classList.contains('hide')) { dirtyTrades = false; drawTrades(); }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  setInterval(() => { drawAcct(); drawTable(); drawHead(true); countdown(); }, 400);

  // 월물: 시세는 지수 기준이라 월물이 없어, 그 시각 실제 시장의 주력 월물·만기·추정가를 따로 보여 줌
  const monOf = (t) => Months.at(t || nowT()).front;
  const md = (day) => day.slice(5).replace('-', '/');
  function drawMonth(nt) {
    const mo = Months.at(nt), fc = mo.front;
    $('hMon').textContent = fc.short; $('hLev').textContent = S.inst + ' ' + fc.code;
    $('hMon').title = '지금 주력 월물: ' + fc.sym + ' (' + fc.name + '), 만기 ' + fc.expDay;
    $('hMonD').innerHTML = '<b>' + fc.sym + '</b> ' + fc.name + ' · 만기 ' + md(fc.expDay) + ' (D-' + Math.ceil(Months.daysLeft(fc, nt)) + ')' +
      (mo.expiring ? ' <small class="warnc">· ' + mo.expiring.short + '(' + mo.expiring.code + ') ' + md(mo.expiring.expDay) + ' 만기, 롤오버 주간</small>' : '');
    const ix = M.index || M.last, b = Months.basis(fc, nt, ix);
    $('hFairL').textContent = fc.short + '(' + fc.code + ') 추정가';
    $('hFair').textContent = b == null ? '-' : '≈ ' + fp(Math.round((ix + b) * 4) / 4) + ' (지수 +' + b.toFixed(0) + ')';
    $('monNote').innerHTML = '월물 <b>' + fc.sym + '</b> ' + fc.name + ' · 만기 ' + md(fc.expDay) + ' (D-' + Math.ceil(Months.daysLeft(fc, nt)) + ')' +
      (mo.expiring ? '<br><span class="warnc">' + mo.expiring.short + '(' + mo.expiring.code + ')은 ' + md(mo.expiring.expDay) + ' 만기 · 지금은 ' + fc.short + '이 주력</span>' : '');
  }
  function monthTag(t) {
    const c = monOf(t), now = Months.at(nowT());
    let s = '<span class="tag" title="' + c.name + ', 만기 ' + c.expDay + '">' + c.code + ' ' + c.short + '</span>';
    if (c.code !== now.front.code) s += nowT() > c.exp ? ' <span class="tag wait" title="연습에서는 지수 가격으로 이어서 보유">' + c.short + ' 만기 지남 · 지금 ' + now.front.code + '</span>'
      : ' <span class="tag wait" title="실제 시장이면 ' + c.expDay + ' 전에 ' + now.front.short + '(' + now.front.code + ')로 넘겨야 해요">롤오버 → ' + now.front.code + '</span>';
    return s;
  }

  let lastDir = 0;
  function drawHead(slow) {
    if (!M.last) return;
    if (M.last !== M.prevLast) lastDir = M.last > M.prevLast ? 1 : -1;
    $('hLast').textContent = fp(M.last);
    $('hLast').className = lastDir > 0 ? 'up' : lastDir < 0 ? 'down' : '';
    $('midPx').textContent = fp(M.last) + (lastDir > 0 ? ' ↑' : lastDir < 0 ? ' ↓' : '');
    $('midPx').className = lastDir > 0 ? 'up' : lastDir < 0 ? 'down' : '';
    if (!slow) return;
    const t = M.tick;
    if (mode === 'replay') { for (const id of ['hChg', 'hHigh', 'hLow', 'hVol', 'hTurn']) $(id).textContent = '-'; }
    else if (t && t.open24h) { const ch = M.last - t.open24h; $('hChg').textContent = fs(ch, 1) + ' (' + fs(ch / t.open24h * 100) + '%)'; $('hChg').className = cls(ch); }
    if (t && mode === 'live') { $('hHigh').textContent = fp(t.high24h); $('hLow').textContent = fp(t.low24h); $('hVol').textContent = big(t.vol24h / S.spec.mult); $('hTurn').textContent = big(t.turnover24h); }
    $('hIdx').textContent = M.index ? fp(M.index) : '-';
    $('midMark').textContent = M.index ? '지수 ' + fp(M.index) : '';
    const nt = nowT(), op = cmeOpen(nt), nx = nextChange(nt);
    $('hSess').textContent = op ? '열림' : '휴장';
    $('hSess').className = op ? 'up' : 'warnc';
    $('hSessM').textContent = 'CME ' + (op ? '열림' : '휴장'); $('hSessM').className = 'sessm ' + (op ? 'up' : 'warnc');
    $('hSessT').textContent = (op ? '닫힐 때까지 ' : '열릴 때까지 ') + (nx - nt >= 86400e3 ? Math.floor((nx - nt) / 86400e3) + '일 ' : '') + hms((nx - nt) % 86400e3);
    $('hSpec').textContent = S.inst + ' · 1틱(0.25pt) $' + fu(Engine.tickValue(S)) + ' · 1포인트 $' + S.spec.mult;
    drawMonth(nt);
    const cb = $('closedBar');
    if (mode !== 'live' || op) cb.className = 'closedbar hide';
    else if (P.cmeOnly) { cb.className = 'closedbar'; $('closedTxt').textContent = 'CME 휴장 중이라 체결이 멈춰 있어요. 걸어 둔 주문은 ' + whenTxt(nx) + '(한국 시각) 장이 열리면 체결돼요.'; $('btnCmeT').textContent = '휴장 중에도 연습'; }
    else { cb.className = 'closedbar off'; $('closedTxt').textContent = 'CME 휴장 중이지만 연습 체결이 켜져 있어요(주말 가격 사용).'; $('btnCmeT').textContent = '장 시간만'; }
    document.title = fp(M.last) + (mode === 'replay' ? ' 재생' : '') + ' ' + S.inst + ' · 나스닥 선물 연습';
  }
  const hms = (ms) => { const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(x).padStart(2, '0'); };
  function countdown() {
    const ms = Feed.TF_MS[P.tf];
    const left = ms - (nowT() % ms);
    $('cdown').textContent = P.tf === '1d' ? '' : '봉 마감 ' + (left >= 3600e3 ? hms(left) : hms(left).slice(3));
  }
  // ---------- 호가창 ----------
  function group(levels, g, isAsk) {
    if (g <= 0.25) return levels.map((l) => [l[0], l[1]]);
    const m = new Map();
    for (const [px, q] of levels) { const k = isAsk ? Math.ceil(px / g - 1e-9) * g : Math.floor(px / g + 1e-9) * g; m.set(k, (m.get(k) || 0) + q); }
    return [...m.entries()].sort((a, b) => isAsk ? a[0] - b[0] : b[0] - a[0]);
  }
  // 호가는 넉넉히 그리고(위아래로 밀어서 봄), 매도 쪽은 아래(가운데 가격 쪽)부터 보이게 CSS(column-reverse)로 쌓음
  // (줄 수는 drawBook 안에서 40으로 — 그리기 반복이 먼저 돌 수 있어 바깥 상수로 두지 않음)
  function drawBook() {
    const g = parseFloat(P.grp) || 0.25, n = 40;
    const asks = group(M.asks, g, true).slice(0, n), bids = group(M.bids, g, false).slice(0, n);
    let cum = 0; const ac = asks.map((l) => (cum += l[1]));
    let cb = 0; const bc = bids.map((l) => (cb += l[1]));
    const max = Math.max(ac[ac.length - 1] || 0, bc[bc.length - 1] || 0) || 1;
    const mine = new Set(S.orders.filter((o) => o.kind === 'limit').map((o) => g <= 0.25 ? o.px : (o.side === 'sell' ? Math.ceil(o.px / g) * g : Math.floor(o.px / g) * g)));
    const row = (l, c) => '<div class="lv3' + (mine.has(l[0]) ? ' mine' : '') + '" data-px="' + l[0] + '"><i style="width:' + (c / max * 100).toFixed(1) + '%"></i><span>' + fp(l[0]) + '</span><span>' + fbq(l[1]) + '</span><span>' + fbq(c) + '</span></div>';
    $('asks').innerHTML = asks.map((l, i) => row(l, ac[i])).join(''); // 가까운 가격부터(화면에서는 아래부터 쌓임)
    $('bids').innerHTML = bids.map((l, i) => row(l, bc[i])).join('');
    const tb = cb, ta = cum, tot = tb + ta || 1;
    $('rB').textContent = 'B ' + (tb / tot * 100).toFixed(1) + '%'; $('rS').textContent = (ta / tot * 100).toFixed(1) + '% S';
    $('rBar').style.width = (tb / tot * 100).toFixed(1) + '%';
  }
  $('grp').value = P.grp;
  $('grp').onchange = () => { P.grp = $('grp').value; save(); drawBook(); };
  document.querySelector('.bookp').addEventListener('click', (e) => {
    const r = e.target.closest('.lv3[data-px]');
    if (!r || !$('tradesView').classList.contains('hide') && false) return;
    if (!r) return;
    if (P.kind === 'market') setKind('limit');
    bbo = false; syncBbo();
    if (P.kind === 'trigger') $('inTrig').value = pxIn(+r.dataset.px); else $('inPx').value = pxIn(+r.dataset.px);
    updateOrderInfo();
  });
  function drawTrades() {
    $('trades').innerHTML = M.trades.slice(0, 30).map((t) => '<div class="lv3"><span class="' + (t.side === 'buy' ? 'up' : 'down') + '">' + fp(t.px) + '</span><span>' + (t.qty ? fbq(t.qty) : '-') + '</span><span>' + tm(t.ts) + '</span></div>').join('');
  }
  document.querySelectorAll('[data-bt]').forEach((b) => b.onclick = () => {
    document.querySelectorAll('[data-bt]').forEach((x) => x.classList.toggle('on', x === b));
    $('bookView').classList.toggle('hide', b.dataset.bt !== 'book');
    $('tradesView').classList.toggle('hide', b.dataset.bt !== 'trades');
    $('grp').classList.toggle('hide', b.dataset.bt !== 'book');
    dirtyTrades = true;
  });

  // ---------- 주문 패널 ----------
  let bbo = false;
  function setOC(oc) {
    P.oc = oc; save();
    document.querySelectorAll('[data-oc]').forEach((b) => b.classList.toggle('on', b.dataset.oc === oc));
    $('rowTpsl').classList.toggle('hide', oc === 'close');
    $('tpslBox').classList.toggle('hide', oc === 'close' || !$('chkTpsl').checked);
    $('lblBuy').textContent = oc === 'open' ? '매수 / 롱' : '숏 종료';
    $('lblSell').textContent = oc === 'open' ? '매도 / 숏' : '롱 종료';
    updateOrderInfo();
  }
  function setKind(k) {
    P.kind = k; save();
    document.querySelectorAll('[data-k]').forEach((b) => b.classList.toggle('on', b.dataset.k === k));
    $('fPx').classList.toggle('hide', k !== 'limit');
    $('fMkt').classList.toggle('hide', k === 'limit');
    $('fTrig').classList.toggle('hide', k !== 'trigger');
    if (k === 'limit' && !$('inPx').value && M.last) $('inPx').value = pxIn(M.last);
    if (k === 'trigger' && !$('inTrig').value && M.last) $('inTrig').value = pxIn(M.last);
    updateOrderInfo();
  }
  document.querySelectorAll('[data-oc]').forEach((b) => b.onclick = () => setOC(b.dataset.oc));
  document.querySelectorAll('[data-k]').forEach((b) => b.onclick = () => setKind(b.dataset.k));
  function syncBbo() { $('bbo').classList.toggle('on', bbo); $('inPx').disabled = bbo; if (bbo) $('inPx').value = ''; $('inPx').placeholder = bbo ? '최우선 호가' : ''; }
  $('bbo').onclick = () => { bbo = !bbo; syncBbo(); updateOrderInfo(); };
  $('inPx').addEventListener('input', updateOrderInfo);
  $('inQty').addEventListener('input', () => { $('pct').value = 0; pctUI(0); updateOrderInfo(); });
  $('chkTpsl').onchange = () => { $('tpslBox').classList.toggle('hide', !$('chkTpsl').checked); };
  $('unitBtn').textContent = '계약';
  $('unitBtn').onclick = () => instModal();
  const refPx = (side) => {
    if (P.kind === 'limit') return bbo ? (side === 'buy' ? (M.bids[0] || [])[0] : (M.asks[0] || [])[0]) : parse($('inPx').value);
    if (P.kind === 'trigger') return parse($('inTrig').value);
    return side === 'buy' ? ((M.asks[0] || [])[0] || M.last) : ((M.bids[0] || [])[0] || M.last);
  };
  function qtyIn() { const v = parse($('inQty').value); return v > 0 ? Math.floor(v + 1e-6) : 0; }
  const fromQ = (q) => String(Math.floor(q));
  function setPct(p) {
    $('pct').value = p; pctUI(p);
    let q;
    if (P.oc === 'close') { const ps = PS(); q = ps.length ? Math.max(...ps.map((x) => x.qty)) * p / 100 : 0; }
    else {
      const px = refPx('buy') || M.last;
      q = px > 0 ? Engine.maxQty(S, 'buy', px, M.mark || px) * p / 100 : 0;
    }
    $('inQty').value = q > 0 ? fromQ(Engine.floorQ(q)) : '';
    updateOrderInfo();
  }
  $('pct').addEventListener('input', () => setPct(+$('pct').value));
  document.querySelectorAll('.pticks i').forEach((i) => i.onclick = () => setPct(+i.dataset.p));

  function updateOrderInfo() {
    const mk = M.mark || M.last;
    $('avail').textContent = '$' + fu(Engine.available(S, mk));
    if (!M.last) return;
    if (P.oc === 'close') {
      const L = S.pos.long, Sh = S.pos.short;
      $('maxBuy').textContent = Sh ? '최대 ' + fq(Sh.qty) + '계약' : '숏 포지션 없음';
      $('maxSell').textContent = L ? '최대 ' + fq(L.qty) + '계약' : '롱 포지션 없음';
      $('btnBuy').disabled = !Sh; $('btnSell').disabled = !L;
      $('qHint').textContent = L || Sh ? (L ? '롱 ' + fq(L.qty) : '') + (L && Sh ? ' · ' : '') + (Sh ? '숏 ' + fq(Sh.qty) : '') + '계약 · 감소 전용' : '정리할 포지션이 없습니다';
      return;
    }
    $('btnBuy').disabled = false; $('btnSell').disabled = false;
    const pb = refPx('buy') || M.last, ps = refPx('sell') || M.last;
    $('maxBuy').textContent = '최대 ' + fq(Engine.maxQty(S, 'buy', pb, mk)) + '계약';
    $('maxSell').textContent = '최대 ' + fq(Engine.maxQty(S, 'sell', ps, mk)) + '계약';
    const q = qtyIn();
    if (q > 0) $('qHint').innerHTML = S.inst + ' ' + q + '계약 · 명목 $' + fu(q * pb * S.spec.mult, 0) + ' · 개시 증거금 $' + fu(q * S.spec.im, 0) + ' · 1포인트에 $' + fu(q * S.spec.mult, 0) +
      '<br><span class="lqh" title="계좌가 0원이 되어 반대매매되는 가격">강제청산가 롱 ' + liqPrev('buy', q, pb) + ' · 숏 ' + liqPrev('sell', q, ps) + '</span>';
    else $('qHint').textContent = closedNow(nowT()) ? 'CME 휴장 중 — 지정가·조건부만 걸어 둘 수 있어요' : '';
  }

  function submit(side) {
    if (catching) { toast('잠깐만요', '꺼져 있던 동안의 시세로 맞추는 중이에요', 'warn'); return; }
    if (!M.last) { toast('아직 시세가 없어요', '연결될 때까지 잠깐 기다려 주세요', 'warn'); return; }
    const close = P.oc === 'close';
    let qty = qtyIn();
    const tgt = close ? S.pos[side === 'buy' ? 'short' : 'long'] : null;
    if (tgt && qty > tgt.qty) qty = tgt.qty;
    if (!(qty > 0)) { toast('수량을 넣어 주세요', '1계약부터 됩니다', 'warn'); return; }
    const o = { kind: P.kind, side, qty, reduceOnly: close };
    if (P.kind === 'limit') { o.px = refPx(side); if (!(o.px > 0)) { toast('가격을 넣어 주세요', '', 'warn'); return; } }
    if (P.kind === 'trigger') { o.trigPx = parse($('inTrig').value); if (!(o.trigPx > 0)) { toast('조건 가격을 넣어 주세요', '', 'warn'); return; } }
    if (!close && $('chkTpsl').checked) {
      const tp = parse($('inTp').value), sl = parse($('inSl').value);
      const ref = o.px || o.trigPx || M.last;
      if (tp > 0) { if (side === 'buy' ? tp <= ref : tp >= ref) { toast('익절 가격 확인', side === 'buy' ? '롱 익절은 진입가보다 높아야 해요' : '숏 익절은 진입가보다 낮아야 해요', 'warn'); return; } o.tp = tp; }
      if (sl > 0) { if (side === 'buy' ? sl >= ref : sl <= ref) { toast('손절 가격 확인', side === 'buy' ? '롱 손절은 진입가보다 낮아야 해요' : '숏 손절은 진입가보다 높아야 해요', 'warn'); return; } o.sl = sl; }
    }
    const go = () => {
      const before = S.fills.length;
      const r = Engine.place(S, o, mkt());
      if (!r.ok) { toast('주문 안 됨', r.msg, 'bad'); return; }
      if (S.fills.length === before) {
        const nt = nowT();
        const wait = closedNow(nt) ? ' · CME 휴장이라 ' + whenTxt(nextChange(nt)) + ' 장 열리면 체결' : (P.kind === 'limit' ? (side === 'buy' ? ' · 가격이 ' + fp(o.px) + (S.fillRule === 'touch' ? ' 이하로' : ' 아래로') + ' 내려오면 체결' : ' · 가격이 ' + fp(o.px) + (S.fillRule === 'touch' ? ' 이상으로' : ' 위로') + ' 올라가면 체결') : '');
        toast('주문 접수', (P.kind === 'limit' ? '지정가 ' + fp(o.px) : '조건 ' + fp(o.trigPx)) + ' · ' + (side === 'buy' ? '매수 ' : '매도 ') + fq(qty) + '계약' + wait, closedNow(nt) ? 'warn' : '');
      }
      announceFills(before);
      $('inQty').value = ''; $('pct').value = 0; pctUI(0);
      afterChange(); updateOrderInfo();
    };
    if (P.confirm) {
      openModal('주문 확인', '<div class="row"><span>종류</span><b>' + ({ limit: '지정가', market: '시장가', trigger: '조건부' }[P.kind]) + (close ? ' · 감소 전용' : '') + '</b></div>' +
        '<div class="row"><span>방향</span><b class="' + (side === 'buy' ? 'up' : 'down') + '">' + ordName({ side, reduceOnly: close }) + '</b></div>' +
        (o.px ? '<div class="row"><span>가격</span><b>' + fp(o.px) + '</b></div>' : '') + (o.trigPx ? '<div class="row"><span>조건 가격</span><b>' + fp(o.trigPx) + '</b></div>' : '') +
        '<div class="row"><span>수량</span><b>' + S.inst + ' ' + fq(qty) + '계약</b></div><div class="row"><span>개시 증거금</span><b>$' + fu(qty * S.spec.im, 0) + '</b></div>' +
        (close ? '' : '<div class="row"><span>예상 강제청산가</span><b style="color:var(--warn)">' + liqPrev(side, qty, o.px || o.trigPx || refPx(side) || M.last) + '</b></div>') +
        '<button class="go" id="mGo">주문하기</button>');
      $('mGo').onclick = () => { closeModal(); go(); };
    } else go();
  }
  $('btnBuy').onclick = () => submit('buy');
  $('btnSell').onclick = () => submit('sell');
  $('btnCmeT').onclick = () => {
    const on = !P.cmeOnly;
    setCmeOnly(on);
    toast(on ? '장 시간에만 체결' : '휴장 중에도 연습', on ? '실제처럼 CME 장이 열린 시간에만 체결돼요' : '주말·휴장 가격으로도 체결돼요. 실제 NQ는 이 시간에 거래가 없어요.', 'ok');
  };

  // ---------- 계약 종류·증거금·수수료 ----------
  function instModal() {
    const has = PS().length || S.orders.length;
    let inst = S.inst;
    const nt0 = nowT(), mo0 = Months.at(nt0), ix0 = M.index || M.last;
    const monRows = Months.list(nt0, 4).map((c) => {
      const b = Months.basis(c, nt0, ix0), on = c.code === mo0.front.code;
      return '<tr><td class="' + (on ? 'on' : '') + '">' + c.sym + '</td><td>' + c.name + (on ? ' <span class="tag">지금 주력</span>' : (mo0.expiring && c.code === mo0.expiring.code ? ' <span class="tag wait">곧 만기</span>' : '')) + '</td><td>' + md(c.rollDay) + '</td><td>' + md(c.expDay) + ' (D-' + Math.ceil(Months.daysLeft(c, nt0)) + ')</td><td class="n">' + (b == null ? '-' : '+' + b.toFixed(0)) + '</td></tr>';
    }).join('');
    openModal('계약·월물·증거금·수수료',
      '<h4>월물(분기물 3·6·9·12월)</h4><table class="mont"><thead><tr><th>코드</th><th>월물</th><th>롤오버</th><th>만기</th><th>지수 대비</th></tr></thead><tbody>' + monRows + '</tbody></table>' +
      '<p class="note">코드: H=3월 · M=6월 · U=9월 · Z=12월 + 연도 두 자리(예: NQH27 = 2027년 3월물). 만기는 그 달 셋째 금요일 미 동부 09:30(한국 밤 11:30, 미국 서머타임 때는 밤 10:30), 롤오버(주력이 다음 월물로 바뀜)는 그 주 월요일입니다(CME 롤 날짜). ' +
      '이 앱 시세는 <b>나스닥100 지수를 따라가는 무기한 계약</b>이라 월물 구분이 없어요. 실제 월물 가격은 대략 <b>지수 + 만기까지 이자 차이</b>라서, 증권사 화면의 월물 가격과 비교할 땐 위 "지수 대비" 만큼 더해서 보세요(금리 ' + (Months.RATE * 100).toFixed(2) + '%, 배당 ' + (Months.DIV * 100).toFixed(2) + '% 가정 추정치). 기록에는 체결 시각의 주력 월물이 붙습니다.</p>' +
      '<h4>계약 종류 · 틱 가치</h4><table class="mont"><thead><tr><th>계약</th><th>1포인트</th><th>1틱(0.25pt)</th><th>10포인트 움직이면</th></tr></thead><tbody>' +
        ['MNQ', 'NQ'].map((k) => { const sp = Engine.SPECS[k]; return '<tr><td class="' + (k === S.inst ? 'on' : '') + '">' + k + ' ' + (k === 'NQ' ? 'E-mini' : '마이크로') + '</td><td class="n">$' + fu(sp.mult) + '</td><td class="n">$' + fu(0.25 * sp.mult) + '</td><td class="n">$' + fu(10 * sp.mult, 0) + '</td></tr>'; }).join('') + '</tbody></table>' +
        '<p class="note">1포인트 = 4틱. 마이크로(MNQ)는 E-mini(NQ)의 1/10 크기라 같은 움직임에 손익도 1/10이에요. 예: 가격이 1틱 오르면 MNQ 1계약 +$0.50, NQ 1계약 +$5.00.</p>' +
        '<div class="seg"><button data-in="MNQ">MNQ 마이크로 (1포인트 $2)</button><button data-in="NQ">NQ E-mini (1포인트 $20)</button></div>' +
      (has ? '<p class="note">포지션·미체결이 있어 계약 종류는 못 바꿔요. 증거금·수수료는 바꿀 수 있어요.</p>' : '') +
      '<label class="sel">개시 증거금(1계약, $) <input id="inIm" inputmode="decimal"></label>' +
      '<label class="sel">유지 증거금(1계약, $) <input id="inMm" inputmode="decimal"></label>' +
      '<label class="sel">수수료(1계약 한쪽, $) <input id="inFee" inputmode="decimal"></label>' +
      '<p class="note">기본값: 증거금은 바차트 NQ 2027-03월물(2026-12-18 확인, 개시 $46,125 / 유지 $41,932), MNQ는 그 1/10. 수수료는 닌자트레이더 무료 요금제 증권사 몫(NQ $1.29, MNQ $0.39)이고 거래소·청산 수수료는 따로라 실제는 조금 더 큽니다. 증권사 데이 트레이딩 증거금은 훨씬 낮을 수 있어요 — 쓰는 증권사 값으로 바꿔 넣으세요.</p>' +
      '<button class="go" id="inGo">저장</button><button class="ghost" id="inDef">기본값으로</button>');
    const fill = (sp) => { $('inIm').value = sp.im; $('inMm').value = sp.mm; $('inFee').value = sp.fee; };
    const draw = () => document.querySelectorAll('[data-in]').forEach((b) => b.classList.toggle('on', b.dataset.in === inst));
    document.querySelectorAll('[data-in]').forEach((b) => b.onclick = () => { if (has) { toast('지금은 못 바꿔요', '포지션·미체결을 먼저 정리하세요', 'warn'); return; } inst = b.dataset.in; fill(inst === S.inst ? S.spec : Engine.SPECS[inst]); draw(); });
    fill(S.spec); draw();
    $('inDef').onclick = () => fill(Engine.SPECS[inst]);
    $('inGo').onclick = () => {
      const sp = { im: parse($('inIm').value), mm: parse($('inMm').value), fee: parse($('inFee').value) };
      if (!(sp.im > 0 && sp.mm > 0 && sp.fee >= 0)) { toast('숫자 확인', '증거금은 0보다 크게, 수수료는 0 이상', 'warn'); return; }
      let r = { ok: true };
      if (inst !== S.inst) r = Engine.setInst(S, inst, sp); else r = Engine.setSpec(S, sp);
      if (!r.ok) { toast('바꿀 수 없어요', r.msg, 'bad'); return; }
      closeModal(); afterChange(); drawModeBtns(); updateOrderInfo(); dirtyBook = true;
      toast('저장', S.inst + ' · 개시 $' + fu(S.spec.im, 0) + ' · 수수료 $' + S.spec.fee, 'ok');
    };
  }
  function drawModeBtns() {
    $('btnMode').textContent = S.inst + (S.inst === 'MNQ' ? ' 마이크로' : ' E-mini');
    $('btnLev2').textContent = '증거금 $' + fu(S.spec.im, 0);
    $('hLev').textContent = S.inst + ' ' + monOf().code;
    $('acMode').textContent = 'USD · ' + S.inst + ' · 1틱 $' + fu(Engine.tickValue(S));
    $('feeLine').textContent = '수수료 1계약 한쪽 $' + S.spec.fee + ' · 틱 가치 $' + fu(Engine.tickValue(S)) + '(0.25포인트) · 1포인트 $' + S.spec.mult;
  }
  $('btnMode').onclick = () => instModal();
  $('btnLev2').onclick = () => instModal();
  $('instBtn').onclick = () => instModal();

  // ---------- 계좌 ----------
  function drawAcct() {
    const mk = M.mark || M.last;
    if (!mk) return;
    const eq = Engine.equity(S, mk), up = Engine.upnlAll(S, mk);
    $('acEq').textContent = fu(eq);
    $('acCash').textContent = fu(S.cash);
    $('acUpl').textContent = fs(up); $('acUpl').className = cls(up);
    $('acIM').textContent = fu(Engine.im(S));
    $('acFz').textContent = fu(Engine.frozen(S));
    $('acMM').textContent = fu(Engine.mm(S));
    const mr = Engine.marginRatio(S, mk);
    $('acMR').innerHTML = mr == null ? '-' : pctTxt(mr) + ' <small>' + (mr > 3 ? '낮은 위험' : mr > 1.5 ? '중간 위험' : '높은 위험') + '</small>';
    $('acMR').style.color = mr == null || mr > 3 ? 'var(--up)' : mr > 1.5 ? 'var(--warn)' : 'var(--down)';
    const risk = mr == null ? 0 : Math.min(100, 100 / mr);
    $('acMRbar').style.width = Math.max(2, risk) + '%';
    $('acMRbar').style.background = mr == null || mr > 3 ? 'var(--up)' : mr > 1.5 ? 'var(--warn)' : 'var(--down)';
    const d0 = new Date(nowT()); d0.setHours(0, 0, 0, 0);
    const today = S.bills.filter((b) => b.t >= d0.getTime() && /손익|수수료|정리/.test(b.type)).reduce((a, b) => a + b.amt, 0);
    $('acToday').textContent = fs(today); $('acToday').className = cls(today);
    const inv = Engine.invested(S), tot = eq - inv;
    $('acTotal').textContent = fs(tot) + ' (' + fs(inv > 0 ? tot / inv * 100 : 0) + '%)'; $('acTotal').className = cls(tot);
    $('acInv').textContent = fu(inv);
    updateOrderInfo();
  }
  $('btnReset').onclick = () => {
    openModal((mode === 'replay' ? '재생 계좌' : '실시간 계좌') + ' 초기화', '<p>' + (mode === 'replay' ? '과거 재생' : '실시간') + ' 계좌의 포지션·미체결·기록을 모두 지우고 새 돈으로 시작합니다. 되돌릴 수 없어요.</p>' +
      '<label class="sel">시작 금액($) <input id="rsAmt" inputmode="decimal" value="' + S.seed + '"></label>' +
      '<div class="seg"><button data-a="10000">10,000</button><button data-a="50000">50,000</button><button data-a="100000">100,000</button></div>' +
      '<button class="go" id="rsGo">새로 시작</button>');
    document.querySelectorAll('[data-a]').forEach((b) => b.onclick = () => { $('rsAmt').value = b.dataset.a; });
    $('rsGo').onclick = () => {
      const a = parse($('rsAmt').value);
      if (!(a >= 100 && a <= 1e8)) { toast('금액 확인', '100 ~ 1억 달러 사이로 넣어 주세요', 'warn'); return; }
      const keep = { spec: Object.assign({}, S.spec), fillRule: S.fillRule, mktFill: S.mktFill };
      S = Object.assign(Engine.create(a, S.inst), keep);
      if (mode === 'replay') SR = S; else { SL = S; SL.seenT = Date.now(); }
      posKey = ''; lotsOpen.clear();
      closeModal(); afterChange(); drawModeBtns(); toast('새로 시작', '$' + fu(a), 'ok');
    };
  };

  // ---------- 아래 표 ----------
  let btab = 'pos', posKey = '';
  document.querySelectorAll('[data-bt2]').forEach((b) => b.onclick = () => {
    btab = b.dataset.bt2;
    document.querySelectorAll('[data-bt2]').forEach((x) => x.classList.toggle('on', x === b));
    posKey = ''; dirtyTable = true; drawTable();
  });
  const sideTxt = (s) => s === 'long' || s === 'buy' ? '<span class="up">' + (s === 'long' ? '롱' : '매수') + '</span>' : '<span class="down">' + (s === 'short' ? '숏' : '매도') + '</span>';
  // 주문 이름: 매수·매도(감소 전용이면 표시)
  function ordName(o) {
    const close = !!o.reduceOnly;
    if (o.posSide !== 'long' && o.posSide !== 'short') return (o.side === 'buy' ? '매수' : '매도') + (close ? '(감소)' : '');
    const d = o.posSide === 'long' || o.posSide === 'short' ? o.posSide : (close ? (o.side === 'buy' ? 'short' : 'long') : (o.side === 'buy' ? 'long' : 'short'));
    return sideName(d) + (close ? ' 정리' : ' 열기');
  }
  const ordTxt = (o) => '<span class="' + (o.side === 'buy' ? 'up' : 'down') + '">' + ordName(o) + '</span>';
  const td = (l, v, c) => '<td data-l="' + l + '"' + (c ? ' class="' + c + '"' : '') + '>' + v + '</td>';

  function drawTable() {
    $('cPos').textContent = PS().length;
    $('cOpen').textContent = S.orders.length;
    const v = $('bview');
    if (btab === 'pos') return drawPos(v);
    if (!dirtyTable) return;
    dirtyTable = false;
    if (btab === 'open') {
      v.innerHTML = !S.orders.length ? '<div class="empty">미체결 주문이 없습니다</div>' :
        '<table class="t"><thead><tr><th>시간</th><th>종류</th><th>방향</th><th>가격 / 조건</th><th>수량(계약)</th><th>체결</th><th>옵션</th><th></th></tr></thead><tbody>' +
        S.orders.map((o) => '<tr>' + td('시간', dtm(o.t)) + td('종류', o.kind === 'limit' ? '지정가' : '조건부 → 시장가') + td('방향', ordTxt(o)) +
          td('가격', (o.kind === 'limit' ? fp(o.px) : (o.dirUp ? '≥ ' : '≤ ') + fp(o.trigPx)) + (closedNow(nowT()) ? ' <span class="tag wait">장 열리면</span>' : ''), 'n') +
          td('수량', fq(o.qty), 'n') + td('체결', fq(o.filled), 'n') + td('옵션', (o.reduceOnly ? '감소 전용 ' : '') + (o.tp ? 'TP ' + fp(o.tp) + ' ' : '') + (o.sl ? 'SL ' + fp(o.sl) : '') || '-') +
          '<td class="full"><span class="act"><button data-cx="' + o.id + '">취소</button></span></td></tr>').join('') + '</tbody></table>';
    } else if (btab === 'ohist') {
      v.innerHTML = !S.orderHist.length ? '<div class="empty">주문 기록이 없습니다</div>' :
        '<table class="t"><thead><tr><th>시간</th><th>종류</th><th>방향</th><th>주문 가격</th><th>평균 체결가</th><th>수량</th><th>체결</th><th>상태</th></tr></thead><tbody>' +
        S.orderHist.slice(0, 100).map((o) => '<tr>' + td('시간', dtm(o.doneAt || o.t)) + td('종류', (o.tag ? o.tag : o.kind === 'limit' ? '지정가' : o.kind === 'market' ? '시장가' : '조건부') + (o.reduceOnly && o.posSide === 'net' ? ' <span class="tag">감소</span>' : '')) + td('방향', ordTxt(o)) +
          td('주문 가격', o.px ? fp(o.px) : o.trigPx ? '조건 ' + fp(o.trigPx) : '시장가', 'n') + td('평균 체결가', o.filled ? fp(o.avg) : '-', 'n') + td('수량', fq(o.qty), 'n') + td('체결', fq(o.filled), 'n') +
          td('상태', { filled: '체결', canceled: '취소', partial: '일부 체결 후 취소' }[o.status] + (o.why ? ' <span class="mut">(' + esc(o.why) + ')</span>' : '')) + '</tr>').join('') + '</tbody></table>';
    } else if (btab === 'fills') {
      v.innerHTML = !S.fills.length ? '<div class="empty">체결 내역이 없습니다</div>' :
        '<table class="t"><thead><tr><th>시간</th><th>월물</th><th>구분</th><th>방향</th><th>체결가</th><th>수량(계약)</th><th>수수료</th><th>실현 손익</th><th>역할</th></tr></thead><tbody>' +
        S.fills.slice(0, 150).map((f) => '<tr>' + td('시간', dtm(f.t)) + td('월물', monOf(f.t).code) + td('구분', esc(f.act || '')) + td('방향', sideTxt(f.side) + (f.ps ? ' <span class="tag">' + sideName(f.ps) + '</span>' : '')) + td('체결가', fp(f.px), 'n') + td('수량', fq(f.qty), 'n') +
          td('수수료', fu(-f.fee), 'n') + td('실현 손익', f.pnl ? '<span class="' + cls(f.pnl) + '">' + fs(f.pnl) + '</span>' : '-', 'n') + td('역할', f.maker ? '메이커' : '테이커') + '</tr>').join('') + '</tbody></table>';
    } else if (btab === 'phist') {
      v.innerHTML = !S.posHist.length ? '<div class="empty">끝난 포지션이 없습니다</div>' :
        '<table class="t"><thead><tr><th>종료</th><th>방향</th><th>계약</th><th>월물</th><th>최대 수량</th><th>평균 진입</th><th>평균 정리</th><th>포인트</th><th>추매·정리</th><th>실현</th><th>수수료</th><th>순손익</th><th>판 중 최저</th><th>끝난 이유</th></tr></thead><tbody>' +
        S.posHist.slice(0, 100).map((h) => '<tr>' + td('종료', dtm(h.closedAt)) + td('방향', sideTxt(h.side)) + td('계약', h.inst || '-') + td('월물', monOf(h.openedAt || h.closedAt).code) + td('최대 수량', fq(h.maxQty), 'n') +
          td('평균 진입', fp(h.openAvg), 'n') + td('평균 정리', fp(h.closeAvg), 'n') + td('포인트', fs(h.points), 'n ' + cls(h.points)) + td('추매·정리', h.adds + '번 · ' + h.reduces + '번') + td('실현', fs(h.realized), 'n ' + cls(h.realized)) +
          td('수수료', fu(-h.fees), 'n') + td('순손익', '<b class="' + cls(h.net) + '">' + fs(h.net) + '</b>', 'n') + td('판 중 최저', fs(h.minPnl), 'n ' + cls(h.minPnl)) + td('이유', esc(h.how || '')) + '</tr>').join('') + '</tbody></table>';
    } else if (btab === 'bills') {
      v.innerHTML = !S.bills.length ? '<div class="empty">자산 변동이 없습니다</div>' :
        '<table class="t"><thead><tr><th>시간</th><th>종류</th><th>금액($)</th><th>계좌 잔고</th><th>메모</th></tr></thead><tbody>' +
        S.bills.slice(0, 200).map((b) => '<tr>' + td('시간', dtm(b.t)) + td('종류', esc(b.type)) + td('금액', '<span class="' + cls(b.amt) + '">' + fs(b.amt) + '</span>', 'n') + td('잔고', fu(b.bal), 'n') + td('메모', esc(b.note || '-')) + '</tr>').join('') + '</tbody></table>';
    }
  }

  // 포지션 표: 모양이 바뀔 때만 새로 만들고, 숫자는 그 자리에서만 바꾼다(입력 칸이 지워지지 않게)
  // 포지션 줄(단방향이라 하나)
  const lotsOpen = new Set();
  function drawPos(v) {
    const ps = PS(), mk = M.mark || M.last;
    const key = ps.map((p) => [p.id, p.qty, p.entry, p.tp, p.sl, p.lots.length, S.inst, lotsOpen.has(p.side)].join('|')).join('/') || 'none';
    if (key !== posKey) {
      posKey = key;
      if (!ps.length) { v.innerHTML = '<div class="empty">포지션이 없습니다<br><span class="mut">' + '오른쪽 주문 칸에서 매수/롱 또는 매도/숏을 눌러 시작하세요</span></div>'; return; }
      const keepPx = {}, keepQ = {};
      v.querySelectorAll('[data-qpx]').forEach((e) => { keepPx[e.dataset.qpx] = e.value; });
      v.querySelectorAll('[data-qq]').forEach((e) => { keepQ[e.dataset.qq] = e.value; });
      v.innerHTML = '<table class="t"><thead><tr><th>종목</th><th>수량(계약)</th><th>현재가</th><th>진입가</th><th>강제청산가</th><th>손익분기</th><th>본전(이번 판)</th><th>평가손익(증거금 대비)</th><th>증거금률</th><th>개시 증거금</th><th>빠른 정리</th><th>TP / SL</th><th></th></tr></thead><tbody>' +
        ps.map((p) => {
          const d = p.side, sideC = d === 'long' ? 'var(--up)' : 'var(--down)';
          return '<tr data-ps="' + d + '">' + td('종목', '<span class="side" style="background:' + sideC + '"></span><b>' + S.inst + ' 나스닥100</b> ' + monthTag(p.openedAt) + ' ' + sideTxt(d) + ' <span class="tag" title="최소 가격 단위 0.25포인트 = 1틱">1틱 $' + fu(0.25 * p.mult) + ' · 1포인트 $' + p.mult + '</span>', 'full') +
            td('수량', fq(p.qty), 'n') + td('현재가', '<span data-f="mark"></span>', 'n') + td('진입가', fp(p.entry), 'n') + td('강제청산가', '<span data-f="liq" style="color:var(--warn)"></span>', 'n') +
            td('손익분기', '<span data-f="be"></span>', 'n') + td('본전(이번 판)', '<span data-f="rbe"></span>', 'n') + td('평가손익', '<span data-f="upl"></span>', 'n') + td('유지증거금률', '<span data-f="mr"></span>', 'n') +
            td('증거금', '<span data-f="im"></span>', 'n') +
            '<td class="full" data-l="빠른 정리"><span class="act"><input class="qi" data-qpx="' + d + '" placeholder="가격" inputmode="decimal"><input class="qi" data-qq="' + d + '" placeholder="계약" inputmode="numeric"><button data-qc="limit">지정가</button><button data-qc="market">시장가</button><button data-qc="all">전량</button></span></td>' +
            td('TP / SL', '<span class="act"><button data-tpsl="1">' + (p.tp || p.sl ? (p.tp ? fp(p.tp) : '-') + ' / ' + (p.sl ? fp(p.sl) : '-') : '+ 추가') + '</button></span>') +
            '<td class="full"><span class="act"><button data-rev="1" title="반대로 두 배 주문(정리하고 같은 수량으로 반대 포지션)">반전</button><button data-lots="1">차수 ' + p.lots.length + (lotsOpen.has(d) ? ' ▴' : ' ▾') + '</button><button data-last="1" title="마지막에 넣은 차수만큼 시장가로 정리">마지막 차수 정리</button></span></td></tr>' +
            (lotsOpen.has(d) ? p.lots.slice().reverse().map((l) => '<tr class="lots" data-ps="' + d + '"><td colspan="13" class="full">' + sideName(d) + ' ' + l.n + '차 · ' + fq(l.qty) + '계약 @ ' + fp(l.px) + ' · ' + dtm(l.t) + ' · 지금 정리하면 차수 손익 <span data-lot="' + l.px + '|' + l.qty + '"></span></td></tr>').join('') +
              '<tr class="lots" data-ps="' + d + '"><td colspan="13" class="full">' + sideName(d) + ' 이번 판: 추매 ' + (p.adds - 1) + '번 · 정리 ' + p.reduces + '번 · 실현 ' + fs(p.realized) + ' · 수수료 ' + fu(p.fees) + ' · 판 손익 <span data-f="round"></span></td></tr>' : '');
        }).join('') + '</tbody></table>';
      v.querySelectorAll('[data-qpx]').forEach((e) => { e.value = keepPx[e.dataset.qpx] || (M.last ? pxIn(M.last) : ''); });
      v.querySelectorAll('[data-qq]').forEach((e) => { e.value = keepQ[e.dataset.qq] || ''; });
    }
    if (!ps.length || !mk) return;
    for (const p of ps) {
      const rows = v.querySelectorAll('tr[data-ps="' + p.side + '"]');
      const set = (f, h) => rows.forEach((r) => { const e = r.querySelector('[data-f="' + f + '"]'); if (e) e.innerHTML = h; });
      const up = Engine.upnl(p, mk);
      const roe = up / (p.qty * S.spec.im) * 100;
      set('mark', fp(mk)); set('liq', fp(Engine.liqPrice(S, p))); set('be', fp(Engine.breakEven(S, p))); set('rbe', fp(Engine.roundBreakEven(S, p)));
      set('upl', '<span class="' + cls(up) + '">$' + fs(up) + '<br>(' + fs(roe) + '%)</span>');
      const mr = Engine.marginRatio(S, mk); set('mr', mr == null ? '-' : pctTxt(mr));
      set('im', fu(p.qty * S.spec.im, 0));
      const rp = Engine.roundPnl(S, mk, p); set('round', '<b class="' + cls(rp) + '">' + fs(rp) + '</b>');
      rows.forEach((r) => r.querySelectorAll('[data-lot]').forEach((e) => { const [px, q] = e.dataset.lot.split('|').map(Number); const x = (p.side === 'long' ? 1 : -1) * (mk - px) * q * p.mult; e.innerHTML = '<span class="' + cls(x) + '">' + fs(x) + '</span>'; }));
    }
  }

  // 포지션 정리 주문(감소 전용)
  const closeOrd = (p, extra) => Object.assign({ side: p.side === 'long' ? 'sell' : 'buy', reduceOnly: true }, extra);

  $('bview').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const before = S.fills.length;
    if (b.dataset.cx) { Engine.cancel(S, b.dataset.cx, nowT()); toast('주문 취소', '', ''); afterChange(); return; }
    const row = b.closest('tr[data-ps]');
    const p = row ? S.pos[row.dataset.ps] : null;
    if (!p) return;
    let r = null;
    if (b.dataset.qc) {
      const k = b.dataset.qc;
      let q = k === 'all' ? p.qty : parse(row.querySelector('[data-qq]').value);
      if (!(q > 0)) q = p.qty;
      q = Math.min(q, p.qty);
      if (k === 'limit') r = Engine.place(S, closeOrd(p, { kind: 'limit', qty: q, px: parse(row.querySelector('[data-qpx]').value) }), mkt());
      else r = Engine.place(S, closeOrd(p, { kind: 'market', qty: q, tag: k === 'all' ? '전량 정리' : '' }), mkt());
    } else if (b.dataset.rev) {
      const q = p.qty, opp = p.side === 'long' ? 'sell' : 'buy';
      r = Engine.place(S, { kind: 'market', side: opp, qty: q * 2, tag: '반전' }, mkt());
    } else if (b.dataset.last) {
      const l = p.lots[p.lots.length - 1];
      r = Engine.place(S, closeOrd(p, { kind: 'market', qty: l.qty, tag: l.n + '차 정리' }), mkt());
    } else if (b.dataset.lots) { if (lotsOpen.has(p.side)) lotsOpen.delete(p.side); else lotsOpen.add(p.side); posKey = ''; drawTable(); return; }
    else if (b.dataset.tpsl) { tpslModal(p.side); return; }
    if (r) {
      if (!r.ok) toast('안 됨', r.msg, 'bad');
      else if (S.fills.length === before) toast('주문 접수', '', '');
      announceFills(before); afterChange();
    }
  });

  function tpslModal(side) {
    const p = S.pos[side]; if (!p) return;
    openModal(sideName(side) + ' 포지션 TP / SL', '<p>최종 체결가가 닿으면 시장가로 이 포지션을 전량 정리합니다. 비우면 없앱니다.</p>' +
      '<label class="sel">익절(TP) 가격 <input id="tpI" inputmode="decimal" value="' + (p.tp || '') + '"></label>' +
      '<label class="sel">손절(SL) 가격 <input id="slI" inputmode="decimal" value="' + (p.sl || '') + '"></label>' +
      '<p class="note">진입가 ' + fp(p.entry) + ' · 강제청산가 ' + fp(Engine.liqPrice(S, p)) + ' · 1포인트 = $' + fu(p.qty * p.mult, 0) + ' · 1틱 = $' + fu(p.qty * p.mult * 0.25) + '</p><button class="go" id="tsGo">저장</button>');
    $('tsGo').onclick = () => {
      const tp = parse($('tpI').value), sl = parse($('slI').value), L = p.side === 'long', ref = M.last || p.entry;
      if (tp > 0 && (L ? tp <= ref : tp >= ref)) { toast('익절 가격 확인', '지금 가격보다 ' + (L ? '높아야' : '낮아야') + ' 해요', 'warn'); return; }
      if (sl > 0 && (L ? sl >= ref : sl <= ref)) { toast('손절 가격 확인', '지금 가격보다 ' + (L ? '낮아야' : '높아야') + ' 해요', 'warn'); return; }
      p.tp = tp > 0 ? Engine.roundTick(tp) : null; p.sl = sl > 0 ? Engine.roundTick(sl) : null; if (p.sl) p.slEver = true;
      closeModal(); afterChange();
    };
  }
  // ---------- 달러 충전·빼기 ----------
  function depositModal() {
    const mk = M.mark || M.last || 0;
    openModal('모의 달러 충전', '<p>연습용 계좌에 달러를 넣습니다. 진짜 돈은 오가지 않아요. 넣은 돈은 \'처음 대비\' 손익 기준(넣은 돈 합계)에 더해집니다.</p>' +
      '<div class="row"><span>계좌 잔고</span><b>$' + fu(S.cash) + '</b></div><div class="row"><span>넣은 돈 합계</span><b>$' + fu(Engine.invested(S)) + '</b></div>' +
      '<label class="sel">금액($) <input id="dpA" inputmode="decimal" placeholder="예: 10000"></label>' +
      '<div class="seg"><button data-dp="1000">+1,000</button><button data-dp="10000">+10,000</button><button data-dp="50000">+50,000</button><button data-dp="100000">+100,000</button></div>' +
      '<button class="go" id="dpGo">충전하기</button><button class="ghost" id="dpOut">이 금액 빼기 (가능 $' + fu(Engine.available(S, mk)) + ' 까지)</button>');
    document.querySelectorAll('[data-dp]').forEach((b) => b.onclick = () => { $('dpA').value = ((parse($('dpA').value) || 0) + +b.dataset.dp).toString(); });
    const go = (sign) => {
      const a = parse($('dpA').value);
      if (!(a > 0)) { toast('금액을 넣어 주세요', '', 'warn'); return; }
      const r = Engine.deposit(S, sign * a, mk, nowT());
      if (!r.ok) { toast('안 됨', r.msg, 'bad'); return; }
      closeModal(); afterChange(); toast(sign > 0 ? '충전 완료' : '빼기 완료', '$' + fu(a) + ' · 잔고 $' + fu(S.cash), 'ok');
    };
    $('dpGo').onclick = () => go(1);
    $('dpOut').onclick = () => go(-1);
  }
  $('btnDeposit').onclick = depositModal;

  $('btnCancelAll').onclick = () => { if (!S.orders.length) return; Engine.cancelAll(S, nowT()); toast('미체결 모두 취소', '', ''); afterChange(); };
  $('btnCloseAll').onclick = () => {
    const ps = PS(); if (!ps.length) { toast('포지션이 없습니다', '', 'warn'); return; }
    const before = S.fills.length;
    for (const p of ps) {
      const r = Engine.place(S, closeOrd(p, { kind: 'market', qty: p.qty, tag: '전량 정리' }), mkt());
      if (!r.ok) toast('안 됨', r.msg, 'bad');
    }
    announceFills(before); afterChange();
  };

  // ---------- 창 ----------
  function openModal(title, html) { $('mTitle').textContent = title; $('mBody').innerHTML = html; $('modal').classList.remove('hide'); }
  function closeModal() { $('modal').classList.add('hide'); }
  $('mClose').onclick = closeModal;
  $('modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

  // ---------- 설정 ----------
  $('btnSet').onclick = () => {
    openModal('설정',
      '<label class="sel">CME 장 시간 <select id="sCme"><option value="1">장 시간에만 체결(실제와 같음)</option><option value="0">24시간 체결(주말·휴장 가격도 씀)</option></select></label>' +
      '<label class="sel">시장가 체결 <select id="sMf"><option value="best">최우선 호가에 전부(나스닥 선물 호가는 두꺼움)</option><option value="walk">호가창을 따라 미끄러짐</option></select></label>' +
      '<label class="sel">지정가 체결 기준 <select id="sFill"><option value="through">가격을 뚫어야 체결(보수적)</option><option value="touch">가격에 닿으면 체결</option></select></label>' +
      '<label class="sel">색 <select id="sCol"><option value="okx">OKX식 (상승 초록·하락 빨강)</option><option value="kr">한국식 (상승 빨강·하락 파랑)</option></select></label>' +
      '<label class="sel">주문 전 확인 창 <select id="sCf"><option value="0">끔</option><option value="1">켬</option></select></label>' +
      '<label class="sel">체결 소리 <select id="sSnd"><option value="1">켬</option><option value="0">끔</option></select></label>' +
      '<p class="note">시세는 하이퍼리퀴드 xyz:XYZ100(나스닥100을 따라가는 무기한 계약) 공개 데이터입니다. CME NQ 선물 실시간 시세는 무료 공개 주소가 없어 대신 씁니다. NQ 선물 가격과 몇십~몇백 포인트 차이가 날 수 있어요. CME 장 시간: 미국 동부 일 18:00 ~ 금 17:00, 평일 17:00~18:00 쉼(공휴일은 반영 안 함). 증거금·수수료는 주문 칸의 계약 버튼에서 바꿉니다.</p>' +
      '<button class="go" id="sGo">저장</button>');
    $('sCme').value = P.cmeOnly ? '1' : '0'; $('sMf').value = S.mktFill || 'best'; $('sCol').value = P.color; $('sFill').value = S.fillRule; $('sCf').value = P.confirm ? '1' : '0'; $('sSnd').value = P.sound ? '1' : '0';
    $('sGo').onclick = () => {
      S.fillRule = $('sFill').value; S.mktFill = $('sMf').value; SL.mktFill = S.mktFill; SL.fillRule = S.fillRule;
      P.cmeOnly = $('sCme').value === '1';
      P.confirm = $('sCf').value === '1'; P.sound = $('sSnd').value === '1';
      const col = $('sCol').value;
      if (col !== P.color) { P.color = col; document.body.className = col === 'kr' ? 'c-kr' : 'c-okx'; if (hasChart) Chart.setColors(COLORS[col]); drawLines(); }
      save(); closeModal(); updateOrderInfo(); toast('설정 저장', '', 'ok');
    };
  };

  // ---------- 가상 호가(재생·따라잡기용): 체결가 둘레에 0.25포인트 간격, 층마다 10계약(실제 호가 기록이 없어서 만든 값) ----------
  function fakeBook(px) {
    const a = [], b = [];
    for (let i = 0; i < 20; i++) { a.push([px + 0.25 * (i + 1), 10]); b.push([px - 0.25 * i, 10]); }
    return { asks: a, bids: b };
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const kst = (t) => { const d = new Date(t); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()); };
  const durTxt = (ms) => { const m = Math.round(ms / 60e3), h = Math.floor(m / 60), d = Math.floor(h / 24); return d ? d + '일 ' + (h % 24) + '시간' : h ? h + '시간 ' + (m % 60) + '분' : m + '분'; };
  const barName = (b) => ({ '1m': '1분봉', '5m': '5분봉', '15m': '15분봉', '1h': '1시간봉' }[b] || b);

  // ---------- 꺼져 있던 동안 따라잡기(오버나잇) ----------
  // 앱이 꺼져 있거나 폰 화면이 꺼져 멈춘 사이의 실제 봉(가까우면 1분봉, 멀면 5분·15분·1시간봉)으로
  // 지정가 체결·조건부·TP/SL·강제청산을 그 시각 순서대로 맞춘다. CME 휴장 시간의 봉은 건너뛴다(설정에 따라).
  let catching = false;
  async function catchUp() {
    if (catching || mode !== 'live') return;
    const A = SL, from = A.seenT || 0;
    let now = Date.now();
    if (!from || now - from < 90e3) { A.seenT = now; return; }
    if (!Engine.list(A).length && !A.orders.length) { A.seenT = now; return; }
    catching = true;
    const bar = $('catchBar');
    bar.classList.remove('hide');
    const say = (pc) => { bar.textContent = '꺼져 있던 ' + durTxt(now - from) + ' 동안의 실제 시세로 주문·정리를 맞추는 중… ' + pc + '%'; };
    say(0);
    const fills0 = A.fills.length;
    let liq = false, err = null, tf = Feed.bestBar(from) || '1h', skipped = 0;
    // 인터넷이 끊긴 순간(폰을 막 켠 때 등)에 바로 포기하면 그동안의 체결·청산이 영영 빠지므로, 다시 연결될 때까지 기다렸다 받는다
    let fails = 0, waited = false;
    const again = async (fn, max) => {
      for (;;) {
        try { const r = await fn(); fails = 0; return r; } catch (e) {
          if (A !== SL || (navigator.onLine !== false && Feed.status === 'live' && ++fails > max)) { fails = 0; throw e; }
          waited = true;
          bar.textContent = '꺼져 있던 동안의 시세를 받지 못해 기다리는 중… 인터넷이 연결되면 이어서 맞춰요';
          await sleep(3000);
        }
      }
    };
    try {
      const ms = Feed.TF_MS[tf];
      let t = Math.max(Math.floor(from / ms) * ms, Feed.oldest(tf));
      while (t < now) {
        const cs = await again(() => Feed.range(tf, t), 4);
        if (waited) { waited = false; now = Date.now(); } // 기다린 시간까지 맞춤
        if (!cs.length) break;
        for (const c of cs) {
          if (c.time + ms > now) break; // 아직 안 끝난 봉은 실시간이 맡음
          const lp = Replay.pathOf(c);
          for (let i = 0; i < 4; i++) {
            const ts = c.time + Math.round(Replay.OFF[i] * ms);
            if (ts < from) continue;
            if (P.cmeOnly && !cmeOpen(ts)) { skipped++; continue; }
            const mk = Object.assign(fakeBook(lp[i]), { last: lp[i], mark: lp[i], t: ts });
            if (A.orders.length || Engine.list(A).some((p) => p.tp || p.sl)) Engine.onTrade(A, lp[i], mk);
            const r = Engine.onMark(A, lp[i], mk);
            if (r && r.liq) liq = true;
          }
          A.seenT = c.time + ms;
        }
        t = cs[cs.length - 1].time + ms;
        say(Math.min(99, Math.round((t - from) / Math.max(1, now - from) * 100)));
        if (!Engine.list(A).length && !A.orders.length) break;
        await sleep(120);
      }
    } catch (e) { err = e; }
    A.seenT = Date.now();
    catching = false;
    bar.classList.add('hide');
    if (A !== SL) return; // 기다리는 동안 계좌를 새로 시작함
    afterChange(); drawModeBtns();
    const added = Math.max(0, A.fills.length - fills0);
    if (err) toast('따라잡기 일부 실패', '시세 기록을 받지 못했어요(' + err.message + '). 받은 데까지만 맞췄어요.', 'bad');
    if (!added && !liq) { toast('꺼져 있던 ' + durTxt(now - from) + ' 동안', '체결·정리 없음. 포지션 그대로예요.', 'ok'); return; }
    const rows = A.fills.slice(0, Math.min(added, 50)).map((f) => '<div class="row"><span>' + dtm(f.t) + ' ' + esc(f.act || '') + ' ' + (f.side === 'buy' ? '매수' : '매도') + ' ' + fq(f.qty) + '계약 @ ' + fp(f.px) + '</span><b class="' + cls(f.pnl) + '">' + (f.pnl ? '$' + fs(f.pnl) : '') + '</b></div>').join('');
    openModal('꺼져 있던 동안 일어난 일', '<p>' + kst(from) + ' ~ ' + kst(now) + ' (' + durTxt(now - from) + ') · ' + barName(tf) + '으로 계산</p>' +
      (liq ? '<p class="down"><b>강제청산(반대매매)이 있었어요.</b> 포지션 기록에서 확인하세요.</p>' : '') +
      (added ? rows : '<p>체결 없음</p>') +
      '<p class="note">봉 안에서 가격이 움직인 순서는 알 수 없어, 양봉은 시가→저가→고가→종가, 음봉은 시가→고가→저가→종가로 봤어요.' + (P.cmeOnly ? ' CME 휴장 시간 가격은 체결에 쓰지 않았어요.' : '') + '</p><button class="go" id="cuOk">확인</button>');
    $('cuOk').onclick = closeModal;
  }

  // ---------- 과거 차트 재생 연습(실시간 계좌와 따로) ----------
  let curMin = null, skipNote = 0;
  function replayTick(q) {
    const px = q.px, ts = q.ts, m = S.spec.mult;
    const bk = fakeBook(px);
    M.asks = bk.asks; M.bids = bk.bids; dirtyBook = true;
    setLast(px); M.mark = px; M.index = 0;
    M.trades.unshift({ px, qty: q.qty / m, ts, side: px >= M.prevLast ? 'buy' : 'sell' }); if (M.trades.length > 60) M.trades.length = 60; dirtyTrades = true;
    const bms = Replay.bar, b0 = Math.floor(ts / bms) * bms;
    if (!curMin || curMin.time !== b0) curMin = { time: b0, open: px, high: px, low: px, close: px, volume: 0 };
    curMin.high = Math.max(curMin.high, px); curMin.low = Math.min(curMin.low, px); curMin.close = px; curMin.volume += q.qty;
    if (hasChart) Chart.tick(px, q.qty, ts, true);
    if (P.cmeOnly && !cmeOpen(ts)) { dirtyHead = true; return; }
    const before = S.fills.length;
    const mk = Object.assign(bk, { last: px, mark: px, t: ts });
    if (S.orders.length || PS().some((p) => p.tp || p.sl)) Engine.onTrade(S, px, mk);
    const r = Engine.onMark(S, px, mk);
    if (S.fills.length !== before) {
      announceFills(before);
      if (r && r.liq) { toast('강제청산(반대매매)되었습니다', '계좌 돈이 0원이 되었어요.', 'bad'); Replay.play(false); }
      afterChange();
    }
    dirtyAcct = true; dirtyHead = true;
  }
  const histN = (tf, end) => (mode === 'replay' && Replay.src === 'file' ? Hist.history(tf, end) : Feed.history(tf, end));
  let rpLoadSeq = 0;
  async function loadReplayChart() {
    if (!hasChart) return;
    const my = ++rpLoadSeq;
    const tf = P.tf, tfMs = Feed.TF_MS[tf], t = Replay.t, bms = Replay.bar;
    const b0 = Math.floor(t / tfMs) * tfMs, m0 = Math.floor(t / bms) * bms;
    $('legend').textContent = '과거 차트 불러오는 중…';
    try {
      const bars = (await histN(tf, b0)).filter((b) => b.time < b0);
      if (b0 < m0) await Replay.fetchM1(b0, m0);
      if (my !== rpLoadSeq) return;
      const parts = Replay.m1Cached(b0, m0);
      if (curMin && curMin.time >= b0) parts.push(curMin);
      if (!bars.length && !parts.length) throw new Error('봉 자료가 비어 있어요');
      if (parts.length) bars.push({ time: b0, open: parts[0].open, high: Math.max(...parts.map((x) => x.high)), low: Math.min(...parts.map((x) => x.low)), close: parts[parts.length - 1].close, volume: parts.reduce((a, x) => a + x.volume, 0) });
      Chart.setBars(bars, tfMs, (oldest) => histN(tf, oldest));
      Chart.setMA(P.ma); drawLines(); Chart.setFills(S.fills);
      legend(Chart.lastBar(), Chart.maAt(Chart.barsCount - 1));
    } catch (e) {
      if (my !== rpLoadSeq) return;
      $('legend').textContent = '과거 차트를 받지 못했어요(' + e.message + '). 잠시 뒤 다시 시도합니다.';
      setTimeout(() => { if (my === rpLoadSeq) loadReplayChart(); }, 5000);
    }
  }
  function rpClock(t) {
    // CME 휴장 시간은 건너뛰기(설정이 켜져 있으면)
    if (P.cmeOnly && Replay.playing && !cmeOpen(t)) {
      const to = nextChange(t);
      if (to > t) { Replay.stepTo(to); if (Date.now() - skipNote > 8000) { skipNote = Date.now(); toast('CME 휴장 시간 건너뜀', kst(to) + ' 장 열림까지', ''); } }
    }
    $('rpClock').textContent = kst(Replay.t) + ':' + p2(new Date(Replay.t).getSeconds());
    $('rpPlay').textContent = Replay.playing ? '⏸ 멈춤' : '▶ 재생';
    $('rpPlay').classList.toggle('on', Replay.playing);
    $('rpMsg').textContent = Replay.ended ? (Replay.src === 'file' ? '집 PC 자료 끝까지 왔어요' : '지금 시각까지 왔어요') : Replay.waiting ? '과거 시세 받는 중…' : barName(Replay.tfName) + '으로 재생' + (Replay.src === 'file' ? ' · 10년 자료' : '') + (cmeOpen(Replay.t) ? '' : ' · CME 휴장');
    dirtyHead = true;
  }
  // want = 'file'이면 집 PC 10년 자료를 먼저 씀(이어서 하기). 하이퍼리퀴드 1분봉이 없는 옛 시각은 자료가 연결돼 있으면 그쪽 1분봉으로
  let rpEnter = 0;
  async function enterReplay(startMs, fresh, bal, want) {
    if (catching) { toast('잠깐만요', '꺼져 있던 동안을 맞추는 중이에요', 'warn'); return; }
    let rtf = Feed.bestBar(startMs), src = 'hl';
    if ((want === 'file' || rtf !== '1m') && Hist.covers(startMs)) { rtf = '1m'; src = 'file'; }
    if (!rtf) { toast('그 시각은 집 PC 10년 자료가 있어야 해요', '재생 창에서 차트자료 폴더를 연결해 주세요(' + kst(Feed.oldest('1h') + 3600e3).slice(0, 10) + ' 이후는 연결 없이 1시간봉)', 'warn'); return; }
    saveNow();
    const bms = Feed.TF_MS[rtf];
    startMs = Math.floor(startMs / bms) * bms;
    if (fresh || !SR) {
      const keep = { spec: Object.assign({}, SL.spec), fillRule: SL.fillRule, mktFill: SL.mktFill };
      SR = Object.assign(Engine.create(bal || 50000, SL.inst), keep);
      RS = { startMs, t: startMs };
    }
    RS.src = src;
    mode = 'replay'; S = SR;
    const my = ++rpEnter; loadSeq++; // 아직 받는 중인 실시간 차트가 뒤늦게 재생 차트를 덮지 않게
    Feed.stop();
    document.body.classList.add('replaying');
    $('rbar').classList.remove('hide');
    $('hDot').className = 'dot replay'; $('hDot').title = '과거 재생 중';
    $('hSrc').textContent = '과거 재생'; $('fSrc').textContent = src === 'file' ? 'HistData 나스닥100 지수 1분봉(집 PC 10년 자료)' : '하이퍼리퀴드 XYZ100 과거 ' + barName(rtf);
    M.asks = []; M.bids = []; M.trades = []; M.last = 0; M.prevLast = 0; M.mark = 0; M.index = 0; M.tick = null; curMin = null;
    posKey = ''; lotsOpen.clear(); afterChange(); drawModeBtns(); setOC(P.oc);
    // 차트 봉이 재생 봉보다 짧으면 맞춰 줌(그보다 촘촘한 과거 봉이 없어서)
    if (Feed.TF_MS[P.tf] < bms) { P.tf = rtf; document.querySelectorAll('[data-tf]').forEach((b) => b.classList.toggle('on', b.dataset.tf === rtf)); toast('차트를 ' + barName(rtf) + '으로 바꿨어요', '그 시기는 ' + barName(rtf) + '까지만 받을 수 있어요', ''); }
    $('rpSpeed').value = String(P.rpSpeed || 60);
    await Replay.start(startMs, {
      onTick: replayTick,
      onClock: (t) => { rpClock(t); if (RS) RS.t = Replay.t; },
      onEnd: () => toast('재생 끝', (src === 'file' ? '집 PC 자료 끝(' + kst(Hist.to) + ')까지 왔어요.' : '지금 시각까지 왔어요.') + ' 실시간으로 돌아가려면 나가기를 누르세요.', ''),
      onError: (e) => toast('과거 시세를 못 받았어요', e.message + ' · 잠시 뒤 다시 시도합니다', 'warn'),
    }, { speed: P.rpSpeed || 60, tf: rtf, src });
    if (my !== rpEnter) return; // 받는 동안 나갔음
    Replay.stepTo(startMs);
    await loadReplayChart();
    if (my !== rpEnter) return;
    toast('과거 재생 시작', kst(startMs) + '부터 · ' + barName(rtf) + (src === 'file' ? '(10년 자료)' : '') + ' · ▶ 재생을 누르세요', 'ok');
  }
  function exitReplay() {
    if (mode !== 'replay') return;
    if (Replay.on) RS = Object.assign({}, RS, { t: Replay.t });
    Replay.stop();
    rpEnter++; rpLoadSeq++;
    mode = 'live'; S = SL;
    document.body.classList.remove('replaying');
    $('rbar').classList.add('hide');
    posKey = ''; lotsOpen.clear(); curMin = null;
    saveNow(); afterChange(); drawModeBtns(); setOC(P.oc);
    startFeed();
    catchUp();
  }
  // 10년 자료 연결 상태 한 줄
  function histLine() {
    const h = Hist.status();
    if (h.state === 'ok') return '<b class="up">연결됨</b> · ' + kst(h.from).slice(0, 10) + ' ~ ' + kst(h.to).slice(0, 10) + ' (연도 파일 ' + h.years.length + '개)';
    if (h.state === 'ask') return '폴더를 기억하고 있어요 · 쓸 때 <b>허용</b>을 한 번 눌러 주세요';
    return '연결 안 됨';
  }
  function histBox() {
    const h = Hist.status();
    return '<div class="rp-src"><b>10년 자료(집 PC)</b>: <span id="hiState">' + histLine() + '</span><br>' +
      '집 PC의 <b>클로드\\차트자료\\나스닥</b> 폴더(NAS100_1분_연도.csv.gz)를 이 브라우저 안에서만 읽어요. 자료는 어디에도 올리지 않아요. 연결하면 2016-12부터 <b>1분봉</b>으로 재생돼요(연결 없이는 최근 3일만 1분봉). HistData 나스닥100 <b>지수</b>라 선물(NQ)과 보통 0.1~0.3% 차이가 나고, 거래량은 없어요.</div>' +
      (h.can ? '<button class="go alt" id="hiPick">' + (h.state === 'ok' ? '다른 폴더 고르기' : h.state === 'ask' ? '폴더 허용·연결' : '차트자료 폴더 연결') + '</button>'
        : '<label class="go alt hi-file">연도 파일 고르기(여러 개)<input type="file" id="hiFiles" multiple accept=".gz" hidden></label>');
  }
  // 10년 자료 쓸 준비(누른 직후에 부름). 안 되면 알림
  async function histReady() {
    try { if (await Hist.prepare()) return true; toast('10년 자료를 못 열었어요', '폴더 읽기를 허용해 주세요', 'warn'); }
    catch (e) { toast('10년 자료를 못 열었어요', e.message, 'warn'); }
    return false;
  }
  function replayModal() {
    if (mode === 'replay') { exitReplay(); return; }
    const now = Date.now(), first = Feed.oldest('1h') + 3600e3, H0 = Date.UTC(2016, 11, 1);
    const def = new Date(now - 2 * 86400e3);
    const dIso = (d) => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
    openModal('과거 차트 재생 연습', '<p>고른 시각부터 실제 시세 봉으로 차트·호가·체결을 다시 흘려보내며 연습합니다. <b>실시간 계좌와 따로인 재생 계좌</b>를 씁니다.</p>' +
      '<p class="note">하이퍼리퀴드 XYZ100(=나스닥100): 최근 약 3일은 1분봉, 약 17일은 5분봉, 약 52일은 15분봉, ' + kst(first).slice(0, 10) + '부터는 1시간봉. 호가창은 가상(0.25포인트 간격)입니다.</p>' +
      histBox() +
      (RS && SR ? '<button class="go" id="rpCont">이어서 하기 · ' + kst(RS.t) + (RS.src === 'file' ? ' · 10년 자료' : '') + ' (재생 계좌 포지션 ' + Engine.list(SR).length + '개 · 잔고 $' + fu(SR.cash) + ')</button><p class="note">또는 새로 시작:</p>' : '') +
      '<div class="seg"><button data-ago="1">1일 전</button><button data-ago="7">1주 전</button><button data-ago="30">1달 전</button><button data-ago="365">1년 전</button><button data-ago="1095">3년 전</button><button data-ago="rand">무작위</button></div>' +
      '<label class="sel">날짜 <input type="date" id="rpD" value="' + dIso(def) + '" min="' + dIso(new Date(H0)) + '" max="' + dIso(new Date(now)) + '"></label>' +
      '<label class="sel">시각(한국) <input type="time" id="rpT" value="22:30"></label>' +
      '<p class="note">미국 장 시작(정규장)은 한국 시각 23:30(서머타임 22:30)이에요.</p>' +
      '<label class="sel">재생 계좌 시작 금액($) <input id="rpBal" inputmode="decimal" value="50000"></label>' +
      '<button class="go" id="rpGo">새로 시작</button>' +
      '<button class="go alt" id="rpSpkBtn">⚡ 급등락 순간에서 시작 (나스닥100 10년)</button><div id="rpSpk"></div>');
    const okBal = () => { const bal = parse($('rpBal').value); if (!(bal >= 100 && bal <= 1e8)) { toast('금액 확인', '100 ~ 1억 달러 사이로 넣어 주세요', 'warn'); return 0; } return bal; };
    const redraw = () => { if ($('hiState')) $('hiState').innerHTML = histLine(); if ($('hiPick')) $('hiPick').textContent = Hist.ready ? '다른 폴더 고르기' : '차트자료 폴더 연결'; };
    Hist.warm().then(redraw);
    if ($('hiPick')) $('hiPick').onclick = async () => {
      $('hiState').textContent = '여는 중…';
      try { await Hist.prepare(Hist.ready || Hist.status().state === 'none'); } catch (e) { toast('10년 자료를 못 열었어요', e.message, 'warn'); }
      redraw();
    };
    if ($('hiFiles')) $('hiFiles').onchange = async () => {
      $('hiState').textContent = '읽는 중…';
      try { if (!(await Hist.addFiles($('hiFiles').files))) toast('파일 이름 확인', 'NAS100_1분_연도.csv.gz 파일을 골라 주세요', 'warn'); } catch (e) { toast('파일을 못 읽었어요', e.message, 'warn'); }
      redraw();
    };
    // 무작위: 연결돼 있으면 10년 중, 아니면 하이퍼리퀴드 범위 안에서(CME 장 시간만)
    document.querySelectorAll('[data-ago]').forEach((b) => b.onclick = () => {
      let t;
      const lo = Hist.ready ? Hist.from + 3600e3 : first, hi = Hist.ready ? Hist.to - 4 * 3600e3 : now - 3600e3;
      if (b.dataset.ago === 'rand') { do { t = lo + Math.random() * (hi - lo); } while (!cmeOpen(t)); } else t = now - (+b.dataset.ago) * 86400e3;
      const d = new Date(t);
      $('rpD').value = dIso(d);
      $('rpT').value = p2(d.getHours()) + ':' + p2(d.getMinutes());
    });
    if ($('rpCont')) $('rpCont').onclick = async () => {
      if (RS.src === 'file' && !(await histReady())) return;
      closeModal(); enterReplay(RS.t, false, 0, RS.src);
    };
    // 하이퍼리퀴드 1분봉이 없는 옛 시각이면 10년 자료를 먼저 준비
    async function needHist(t) {
      if (Feed.bestBar(t) === '1m' || Hist.covers(t)) return true;
      const st = Hist.status().state;
      // 폴더를 기억하고 있거나, 하이퍼리퀴드에 없는 옛 시각이면 10년 자료를 준비(허용·폴더 고르기 창이 뜰 수 있음)
      if (st === 'ask' || (st === 'none' && t < first && Hist.canPick)) { const ok = await histReady(); if (ok && Hist.covers(t)) return true; }
      if (Feed.bestBar(t)) return true; // 하이퍼리퀴드 굵은 봉으로
      toast('그 시각은 10년 자료가 있어야 해요', Hist.ready ? kst(Hist.from).slice(0, 10) + ' ~ ' + kst(Hist.to).slice(0, 10) + ' 사이로 골라 주세요' : Hist.canPick ? '차트자료 폴더를 연결해 주세요' : '위 [연도 파일 고르기]로 파일을 먼저 골라 주세요', 'warn');
      return false;
    }
    $('rpGo').onclick = async () => {
      const t = new Date($('rpD').value + 'T' + ($('rpT').value || '22:30')).getTime();
      if (!(t >= H0) || t > now - 3600e3) { toast('시각 확인', '2016-12-01 ~ 1시간 전 사이로 골라 주세요', 'warn'); return; }
      const bal = okBal(); if (!bal) return;
      if (!(await needHist(t))) return;
      closeModal(); enterReplay(t, true, bal);
    };
    $('rpSpkBtn').onclick = () => {
      $('rpSpkBtn').classList.add('hide');
      Spikes.open($('rpSpk'), {
        url: 'data/spikes-nq.json?v=' + APP_VERSION, what: '나스닥100',
        onPick: async (t, r, text) => {
          const bal = okBal(); if (!bal) return;
          if (!(await needHist(t))) return;
          closeModal();
          await enterReplay(t, true, bal);
          if (mode === 'replay') toast('⚡ 급등락 연습', text + ' · ' + kst(t) + '부터 시작해요', 'ok');
        },
      });
    };
  }
  $('btnReplay').onclick = replayModal;
  $('rpExit').onclick = exitReplay;
  $('rpPlay').onclick = () => { Replay.play(); rpClock(Replay.t); };
  $('rpSpeed').onchange = () => { P.rpSpeed = +$('rpSpeed').value; Replay.setSpeed(P.rpSpeed); save(); };
  $('rpStep').onclick = () => {
    const ms = Math.max(Feed.TF_MS[P.tf], Replay.bar), to = (Math.floor(Replay.t / ms) + 1) * ms - 1;
    Replay.stepTo(to); rpClock(Replay.t);
    if (Replay.t < to) toast('다음 봉까지 시세를 받는 중', '한 번 더 누르면 이어서 갑니다', '');
  };

  // ---------- 시간봉·보기 ----------
  function setTf(tf) {
    P.tf = tf; save();
    document.querySelectorAll('[data-tf]').forEach((b) => b.classList.toggle('on', b.dataset.tf === tf));
    if (mode === 'replay') { if (Feed.TF_MS[tf] < Replay.bar) { toast('이 시기는 ' + barName(Replay.tfName) + '까지만 있어요', '', 'warn'); return setTf(Replay.tfName); } loadReplayChart(); return; }
    Feed.setTf(tf);
    loadChart();
  }
  document.querySelectorAll('[data-tf]').forEach((b) => b.onclick = () => setTf(b.dataset.tf));
  $('tgMA').checked = P.ma; $('tgLines').checked = P.lines; $('tgClick').checked = P.clickPx;
  $('tgMA').onchange = () => { P.ma = $('tgMA').checked; save(); if (hasChart) Chart.setMA(P.ma); };
  $('tgLines').onchange = () => { P.lines = $('tgLines').checked; save(); drawLines(); };
  $('tgClick').onchange = () => { P.clickPx = $('tgClick').checked; save(); };

  function startFeed() {
    if (mode !== 'live') return;
    $('hSrc').textContent = 'XYZ100'; $('fSrc').textContent = '하이퍼리퀴드 XYZ100(나스닥100) 공개 데이터';
    M.asks = []; M.bids = []; M.trades = []; M.last = 0; M.mark = 0;
    Feed.start('hl', P.tf);
    loadChart();
  }

  // ---------- 시작 ----------
  document.querySelectorAll('[data-tf]').forEach((b) => b.classList.toggle('on', b.dataset.tf === P.tf));
  setOC(P.oc); setKind(P.kind); drawModeBtns();
  startFeed();
  catchUp(); // 꺼져 있던 동안 따라잡기
  Hist.init().catch(() => {}); // 10년 자료 폴더를 기억하고 있는지만 확인(묻지 않음)
  if (window.updButton) $('upd').innerHTML = 'v' + APP_VERSION + ' ' + window.updButton(APP_VERSION);
  $('upd').insertAdjacentHTML('beforeend', '<a href="../trade-review/" class="btn block" style="margin-top:8px;display:block;text-align:center;text-decoration:none">📊 매매 복기 열기(내 기록 분석)</a>');
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  window.addEventListener('resize', () => { dirtyBook = true; });
  // 화면을 다시 열면 놓친 사이 가격을 따라잡도록 시세를 새로 연결
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || mode !== 'live') return;
    if (Feed.status === 'off' || Feed.status === 'reconnecting') startFeed();
    catchUp();
  });
  // 폰 화면이 꺼져 멈췄다 돌아온 경우 등: 마지막으로 처리한 시세가 90초 넘게 지났으면 따라잡기
  setInterval(() => { if (mode === 'live' && !catching && SL.seenT && Date.now() - SL.seenT > 90e3 && (Engine.list(SL).length || SL.orders.length)) catchUp(); }, 5000);
  window.__sim = { get S() { return S; }, get SL() { return SL; }, get SR() { return SR; }, get mode() { return mode; }, M, Engine, Replay, catchUp };
})();
