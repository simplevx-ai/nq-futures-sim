// 나스닥 선물 모의 엔진 시험: node tools/test-engine.cjs
const E = require('../js/engine.js');
let n = 0, bad = 0;
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
function ok(c, msg) { n++; if (!c) { bad++; console.log('실패:', msg); } }
// 호가 수량은 계약 단위
const book = (mid, extra) => Object.assign({ asks: [[mid + 0.25, 3], [mid + 0.5, 5], [mid + 1, 50]], bids: [[mid, 3], [mid - 0.25, 5], [mid - 1, 50]], last: mid, mark: mid, t: 1 }, extra || {});

// 1) MNQ 시장가 롱: 최우선 매도호가에 체결, 계약당 수수료, 1포인트 $2
{
  const s = E.create(50000, 'MNQ');
  ok(s.spec.mult === 2 && s.spec.im === 4613 && s.spec.fee === 0.39, 'MNQ 기본 규격');
  const r = E.place(s, { kind: 'market', side: 'buy', qty: 2 }, book(26000));
  ok(r.ok, '시장가 진입');
  const p = E.netPos(s);
  ok(p && p.qty === 2 && near(p.entry, 26000.25), '최우선 호가 체결 ' + (p && p.entry));
  ok(near(s.cash, 50000 - 2 * 0.39), '수수료 2계약×0.39');
  ok(near(E.upnl(p, 26010.25), 10 * 2 * 2), '평가손익 10포인트×2계약×$2 = 40');
  ok(near(E.im(s), 2 * 4613) && near(E.mm(s), 2 * 4193), '증거금');
  const L = E.liqPrice(s);
  ok(near(E.equity(s, L), 0, 1e-6), '강제청산가에서 담보 0원 (' + L + ')');
  ok(near(E.breakEven(s), 26000.25 + 2 * 0.39 / 2), '손익분기');
}

// 2) 소수 수량은 내림, 0계약은 막기, 증거금 부족 막기
{
  const s = E.create(10000, 'NQ');
  ok(!E.place(s, { kind: 'market', side: 'buy', qty: 0.5 }, book(26000)).ok, '1계약 미만 막기');
  ok(!E.place(s, { kind: 'market', side: 'buy', qty: 1 }, book(26000)).ok, 'NQ 1계약 증거금 부족');
  const s2 = E.create(100000, 'NQ');
  ok(E.maxQty(s2, 'buy', 26000, 26000) === 2, 'NQ 최대 2계약(10만 달러)');
  const r = E.place(s2, { kind: 'market', side: 'buy', qty: 2.7 }, book(26000));
  ok(r.ok && E.netPos(s2).qty === 2, '2.7 → 2계약');
}

// 3) 순환매: 진입 → 추매 → 추매분 정리(LIFO) → 본전 가격
{
  const s = E.create(50000, 'MNQ'); E.setSpec(s, { fee: 0 });
  E.applyFill(s, { side: 'buy', qty: 1, px: 26000, t: 1 });
  E.applyFill(s, { side: 'buy', qty: 1, px: 25900, t: 2 });
  ok(near(E.netPos(s).entry, 25950), '평단 25950');
  E.applyFill(s, { side: 'sell', qty: 1, px: 25980, t: 3 });
  ok(near(E.netPos(s).realized, 30 * 2), '실현 +60 (평단 기준)');
  ok(E.netPos(s).lots.length === 1 && E.netPos(s).lots[0].px === 26000, '마지막 차수부터 줄임');
  ok(near(E.roundBreakEven(s), 25950 - 60 / 2), '본전(판) = 25920');
  E.applyFill(s, { side: 'sell', qty: 1, px: 25920, t: 4 });
  ok(!E.netPos(s) && s.posHist.length === 1 && near(s.posHist[0].net, 0), '본전에서 전량 정리 = 0');
}

// 4) 반대 주문이 더 크면 정리 후 반대로 열기(단방향)
{
  const s = E.create(50000, 'MNQ'); E.setSpec(s, { fee: 0 });
  E.applyFill(s, { side: 'buy', qty: 1, px: 26000, t: 1 });
  E.applyFill(s, { side: 'sell', qty: 3, px: 26050, t: 2 });
  const p = E.netPos(s);
  ok(p && p.side === 'short' && p.qty === 2 && p.entry === 26050, '롱 정리 후 숏 2');
  ok(near(s.cash, 50100), '롱 이익 +100');
  ok(!s.pos.long, '양방향 없음');
}

// 5) 지정가: "뚫어야 체결"으로 고른 경우 — 뚫어야 체결(메이커), 닿기만 하면 안 됨
{
  const s = E.create(50000, 'MNQ'); s.fillRule = 'through';
  const r = E.place(s, { kind: 'limit', side: 'buy', qty: 1, px: 25990.1 }, book(26000));
  ok(r.ok && s.orders.length === 1 && s.orders[0].px === 25990, '가격은 0.25 단위로 맞춤');
  E.onTrade(s, 25990, book(25990));
  ok(s.orders.length === 1, '닿기만 하면 대기');
  E.onTrade(s, 25989.75, book(25989.75));
  ok(!s.orders.length && E.netPos(s).entry === 25990 && s.fills[0].maker, '뚫으면 지정가에 체결');
}

// 5-2) 기본값은 "닿으면 체결", 호가가 지정가에 닿아도 체결(체결이 없어도)
{
  const s = E.create(50000, 'MNQ');
  ok(s.fillRule === 'touch', '기본 체결 기준 = 닿으면 체결');
  ok(E.migrate({ fillRule: 'through' }).fillRule === 'touch', '옛 계좌도 한 번 닿으면 체결로');
  const m2 = E.migrate({ fillRule: 'touch', fillV: 2 }); m2.fillRule = 'through'; ok(E.migrate(m2).fillRule === 'through', '바꾼 뒤 다시 고른 값은 그대로');
  E.applyFill(s, { side: 'buy', qty: 2, px: 26000, t: 1 });
  const r = E.place(s, { kind: 'limit', side: 'sell', qty: 2, px: 26050, reduceOnly: true }, book(26000));
  ok(r.ok && s.orders.length === 1, '지정가 매도(정리) 걸림');
  ok(E.crossBook(s, book(26040)).length === 0 && s.orders.length === 1, '호가가 아직 못 미치면 대기');
  const b = book(26060); b.bids[0][0] = 26050;
  ok(E.crossBook(s, b).length === 1 && !E.netPos(s), '최우선 매수호가가 내 매도 가격에 닿으면 체결·정리');
  ok(near(s.fills[0].px, 26050), '내 가격으로 체결');
  const s2 = E.create(50000, 'MNQ');
  E.place(s2, { kind: 'limit', side: 'sell', qty: 1, px: 26100 }, book(26000));
  E.onTrade(s2, 26100, book(26000));
  ok(E.netPos(s2) && E.netPos(s2).side === 'short', '닿으면 체결: 체결가가 내 매도 가격과 같으면 숏 진입');
}

// 6) 바로 체결되는 지정가 = 최우선 호가
{
  const s = E.create(50000, 'MNQ');
  const r = E.place(s, { kind: 'limit', side: 'buy', qty: 1, px: 26010 }, book(26000));
  ok(r.ok && E.netPos(s).entry === 26000.25, '바로 체결은 최우선 호가');
}

// 7) 호가 먹기 모드
{
  const s = E.create(200000, 'MNQ'); s.mktFill = 'walk';
  E.place(s, { kind: 'market', side: 'buy', qty: 10 }, book(26000));
  ok(near(E.netPos(s).entry, (3 * 26000.25 + 5 * 26000.5 + 2 * 26001) / 10), '호가 먹기 평균가 ' + E.netPos(s).entry);
}

// 8) 조건부(손절 역지정): 위로 뚫으면 시장가
{
  const s = E.create(50000, 'MNQ');
  E.place(s, { kind: 'trigger', side: 'buy', qty: 1, trigPx: 26020 }, book(26000));
  ok(s.orders[0].dirUp === true, '위쪽 조건');
  E.onTrade(s, 26010, book(26010));
  ok(!E.netPos(s), '조건 전');
  E.onTrade(s, 26020, book(26020));
  ok(E.netPos(s) && E.netPos(s).entry === 26020.25, '조건 후 시장가');
}

// 9) TP/SL
{
  const s = E.create(50000, 'MNQ'); E.setSpec(s, { fee: 0 });
  E.place(s, { kind: 'market', side: 'sell', qty: 1, tp: 25900, sl: 26050 }, book(26000));
  const p = E.netPos(s);
  ok(p.side === 'short' && p.tp === 25900 && p.sl === 26050, 'TP/SL 붙음');
  E.onTrade(s, 26050, book(26050));
  ok(!E.netPos(s) && s.posHist[0].how === '손절(SL)', '손절 실행');
}

// 10) 강제청산: 계좌가 유지 증거금 아래로
{
  const s = E.create(5000, 'MNQ');
  E.place(s, { kind: 'market', side: 'buy', qty: 1 }, book(26000));
  E.place(s, { kind: 'limit', side: 'buy', qty: 1, px: 25000 }, book(26000));
  const L = E.liqPrice(s);
  ok(L > 23000 && L < 24000, '강제청산가(담보 0원) ' + L);
  ok(!E.onMark(s, L + 1, book(L + 1)), '정리가 위에서는 그대로');
  const r = E.onMark(s, L - 0.25, book(L - 0.25));
  ok(r && r.liq && !E.netPos(s) && !s.orders.length, '강제청산 + 미체결 취소');
  ok(s.posHist[0].how === '강제청산', '기록');
}

// 10-1) 옛 기본 증거금(9월물)은 새 기본값으로, 직접 바꾼 값은 그대로
{
  const a = E.create(50000, 'NQ'); a.spec.im = 40541; a.spec.mm = 36856; E.migrate(a);
  ok(a.spec.im === 46125 && a.spec.mm === 41932, '옛 기본 증거금 → 새 기본값');
  const b = E.create(50000, 'MNQ'); b.spec.im = 5000; b.spec.mm = 4500; E.migrate(b);
  ok(b.spec.im === 5000 && b.spec.mm === 4500, '직접 바꾼 증거금은 그대로');
}

// 11) CME 휴장: 시장가 막기, 지정가는 걸리기만
{
  const s = E.create(50000, 'MNQ');
  ok(!E.place(s, { kind: 'market', side: 'buy', qty: 1 }, book(26000, { closed: true })).ok, '휴장 시장가 막기');
  const r = E.place(s, { kind: 'limit', side: 'buy', qty: 1, px: 26010 }, book(26000, { closed: true }));
  ok(r.ok && s.orders.length === 1 && !E.netPos(s), '휴장 지정가는 대기');
}

// 12) 감소 전용
{
  const s = E.create(50000, 'MNQ');
  ok(!E.place(s, { kind: 'market', side: 'sell', qty: 1, reduceOnly: true }, book(26000)).ok, '포지션 없으면 감소 전용 막기');
  E.place(s, { kind: 'market', side: 'buy', qty: 2 }, book(26000));
  E.place(s, { kind: 'market', side: 'sell', qty: 5, reduceOnly: true }, book(26000));
  ok(!E.netPos(s), '감소 전용은 포지션만큼만');
}

// 13) 계약 바꾸기·규격 바꾸기·충전
{
  const s = E.create(50000, 'MNQ');
  ok(E.setInst(s, 'NQ').ok && s.spec.mult === 20 && s.spec.im === 46125, 'NQ로 바꾸기');
  ok(!E.setSpec(s, { im: 100, mm: 200 }).ok, '개시 < 유지 막기');
  ok(E.setSpec(s, { im: 20000, mm: 18000 }).ok && E.maxQty(s, 'buy', 26000, 26000) === 2, '데이 증거금으로 바꾸면 2계약');
  E.place(s, { kind: 'market', side: 'buy', qty: 1 }, book(26000));
  ok(!E.setInst(s, 'MNQ').ok, '포지션 있으면 계약 못 바꿈');
  ok(E.deposit(s, 10000, 26000, 1).ok && E.invested(s) === 60000, '충전');
  ok(!E.deposit(s, -1e6, 26000, 1).ok, '가능 금액 넘게 빼기 막기');
}

// 14) 휴장 끝·휴장 연습 켤 때: 넘어선 지정가는 지금 호가로 체결(내 가격보다 나쁘지 않게)
{
  const s = E.create(50000, 'MNQ');
  const cm = Object.assign(book(26000), { closed: true });
  E.place(s, { kind: 'limit', side: 'buy', qty: 1, px: 26100 }, cm);
  ok(s.orders.length === 1 && !E.netPos(s), '휴장 중 높은 매수 지정가는 대기');
  E.place(s, { kind: 'limit', side: 'buy', qty: 1, px: 25900 }, cm);
  const done = E.sweep(s, book(26000));
  ok(done.length === 1 && s.orders.length === 1, '넘어선 주문 1개만 체결, 낮은 매수는 대기');
  const p = E.netPos(s);
  ok(p && p.qty === 1 && Math.abs(p.entry - (book(26000).asks[0][0])) < 1e-9, '체결가 = 지금 최우선 매도호가');
  E.onTrade(s, 25899, book(25899));
  ok(E.netPos(s).qty === 2, '낮은 매수 지정가는 가격이 내려오면 체결');
}

// 월물: 분기물·만기 셋째 금요일 09:30(미 동부)·롤오버 월요일
{
  const Mo = require('../js/months.js');
  const T = (s) => Date.parse(s);
  ok(Mo.contract(2026, 12).expDay === '2026-12-18' && Mo.contract(2026, 12).rollDay === '2026-12-14', '12월물 만기 12-18·롤 12-14');
  ok(Mo.contract(2027, 3).sym === 'NQH27' && Mo.contract(2027, 3).expDay === '2027-03-19', '3월물 코드 NQH27·만기 03-19');
  ok(new Date(Mo.contract(2026, 12).exp).toISOString() === '2026-12-18T14:30:00.000Z', '12월 만기 = 동부 09:30(겨울)');
  ok(new Date(Mo.contract(2027, 3).exp).toISOString() === '2027-03-19T13:30:00.000Z', '3월 만기 = 동부 09:30(서머타임)');
  ok(Mo.at(T('2026-12-11T15:00:00Z')).front.code === 'Z26', '롤 전에는 12월물 주력');
  const a = Mo.at(T('2026-12-15T03:00:00Z'));
  ok(a.front.code === 'H27' && a.expiring.code === 'Z26', '롤 주간: 주력 3월물, 12월물은 곧 만기');
  ok(Mo.at(T('2026-12-18T14:31:00Z')).expiring === null, '만기 지나면 곧 만기 표시 없음');
  ok(Mo.at(T('2027-03-15T05:00:00Z')).front.code === 'M27', '3월 롤 뒤 6월물');
  const b = Mo.basis(a.front, T('2026-12-15T03:00:00Z'), 26000);
  ok(b > 150 && b < 300, '3월물 추정 차이 수백 포인트 이내 ' + b.toFixed(1));
}

// 틱 가치·옛 기록 용어
{
  const a = E.create(50000, 'MNQ'), b = E.create(50000, 'NQ');
  ok(E.tickValue(a) === 0.5 && E.tickValue(b) === 5, '틱 가치 MNQ $0.50 · NQ $5.00');
  const m = E.migrate({ fillV: 2, fills: [{ act: '강제 정리' }], posHist: [{ how: '강제 정리' }] });
  ok(m.fills[0].act === '강제청산' && m.posHist[0].how === '강제청산', '옛 기록 강제 정리 → 강제청산');
}

console.log(n - bad + '/' + n + ' 통과');
process.exit(bad ? 1 : 0);
