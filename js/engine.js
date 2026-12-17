// 모의 선물 엔진 — 나스닥100 선물(CME NQ·MNQ식), 계약 단위, 단방향(포지션 하나).
// 비트코인 순환매 연습 엔진을 바탕으로 선물 계좌 방식으로 바꿈. 계약 규격·수수료·손실 한도 생각은
// lucid-practice(MIT, github.com/Mitpatel2/lucid-practice)의 POINT·수수료·R 계산 방식을 참고했다.
// 계산 방식
//  - 수량은 계약 수(정수). 손익 = 가격 차이(포인트) × 계약 수 × 1포인트 가치(NQ 20달러, MNQ 2달러).
//  - 증거금은 비율이 아니라 1계약당 정해진 금액(개시 증거금·유지 증거금). 계좌는 하나로 묶임(교차).
//  - 강제청산은 계좌 돈(지갑 + 평가손익)이 0원이 될 때만(사장님 기준 12-15). 유지 증거금 아래는 경고만.
//  - 수수료는 1계약 한쪽(들어갈 때·나올 때 따로)마다 정해진 금액.
//  - 시장가는 기본으로 최우선 호가에 전부 체결(나스닥 선물은 호가가 두꺼움). 설정에서 '호가 먹기'로 바꾸면 호가창을 따라 미끄러짐.
//  - 지정가는 실제 체결 가격이 내 가격을 "뚫거나(기본)" "닿으면" 체결된 것으로 본다.
//  - 순환매용으로 진입·추매를 '차수(lot)'로 기록하고, 줄일 때는 마지막 차수부터 줄인다.
(function (root) {
  'use strict';
  const EPS = 1e-9;
  const QSTEP = 1; // 1계약
  const TICK = 0.25; // NQ·MNQ 최소 가격 단위(틱) = 0.25포인트. 틱 가치 = 0.25 × 1포인트 가치(NQ $5.00, MNQ $0.50)
  // 기본 규격(설정에서 바꿀 수 있음)
  //  - 1포인트 가치: CME 계약 규격(NQ 20달러, MNQ 2달러)
  //  - 증거금: 바차트 NQH27(2027-03월물, 2026-12-18 확인) 개시 46,125 / 유지 41,932달러, MNQ는 그 1/10
  //  - 수수료: 닌자트레이더 무료 요금제 증권사 수수료(한쪽, 1계약) NQ 1.29 / MNQ 0.39달러 — 거래소·청산 수수료는 따로라 실제는 조금 더 큼
  const SPECS = {
    NQ: { name: 'NQ', title: 'E-mini 나스닥100', mult: 20, im: 46125, mm: 41932, fee: 1.29 },
    MNQ: { name: 'MNQ', title: '마이크로 E-mini 나스닥100', mult: 2, im: 4613, mm: 4193, fee: 0.39 },
  };

  const floorQ = (x) => Math.floor(x + 1e-6);
  const roundTick = (px) => Math.round(px / TICK) * TICK;
  const sgn = (side) => (side === 'long' || side === 'buy' ? 1 : -1);
  const dirOf = (side) => (sgn(side) > 0 ? 'long' : 'short');

  function create(seed, inst) {
    seed = seed > 0 ? seed : 50000;
    const sp = Object.assign({}, SPECS[inst] || SPECS.MNQ);
    return {
      v: 3, kind: 'nq', seed, deposits: 0, cash: seed, mode: 'cross', posMode: 'net',
      inst: sp.name, spec: sp, fillRule: 'touch', fillV: 2, mktFill: 'best',
      pos: { long: null, short: null }, orders: [], fills: [], orderHist: [], posHist: [], bills: [],
      seq: 1, createdAt: Date.now(),
    };
  }
  // fillV 2: 지정가 체결 기준 기본값을 "닿으면 체결"로 바꿈(v0.2.2). 전에 기본값 그대로 쓰던 계좌도 한 번 바꿔 줌.
  function migrate(s) {
    if (s && s.fillV !== 2) { s.fillRule = 'touch'; s.fillV = 2; }
    // 용어 바꿈(v0.2.6): 옛 기록의 '강제 정리' → '강제청산'
    if (s) { for (const f of s.fills || []) if (f.act === '강제 정리') f.act = '강제청산'; for (const h of s.posHist || []) for (const k of ['how', 'why']) if (h[k] === '강제 정리') h[k] = '강제청산'; }
    // 증거금 기본값 바꿈(v0.2.7): 옛 기본값(9월물) 그대로면 새 기본값으로, 직접 바꾼 값은 그대로
    if (s && s.spec) {
      const OLD = { NQ: [40541, 36856], MNQ: [4054, 3686] }[s.spec.name], NEW = SPECS[s.spec.name];
      if (OLD && NEW && s.spec.im === OLD[0] && s.spec.mm === OLD[1]) { s.spec.im = NEW.im; s.spec.mm = NEW.mm; }
    }
    return s;
  }

  const nid = (s, p) => p + (s.seq++).toString(36);
  const list = (s) => [s.pos.long, s.pos.short].filter(Boolean);
  const netPos = (s) => s.pos.long || s.pos.short;

  // 주문이 어느 포지션을 겨누는지(단방향): { target, close }
  function targetOf(s, side) {
    const p = netPos(s);
    return { target: p ? p.side : dirOf(side), close: !!(p && sgn(p.side) !== sgn(side)) };
  }

  function upnl(pos, mark) { return pos ? sgn(pos.side) * (mark - pos.entry) * pos.qty * pos.mult : 0; }
  const upnlAll = (s, mark) => list(s).reduce((a, p) => a + upnl(p, mark), 0);
  function im(s) { return list(s).reduce((a, p) => a + p.qty * s.spec.im, 0); }
  function mm(s) { return list(s).reduce((a, p) => a + p.qty * s.spec.mm, 0); }

  // 미체결 주문이 묶어 두는 증거금(포지션을 늘리는 부분만)
  function frozen(s) {
    let f = 0;
    const p = netPos(s);
    let opp = p ? p.qty : 0;
    for (const o of s.orders) {
      if (o.reduceOnly || o.kind === 'trigger') continue;
      let q = o.qty - o.filled;
      if (p && sgn(o.side) !== sgn(p.side)) { const c = Math.min(q, opp); opp -= c; q -= c; }
      if (q > EPS) f += q * (s.spec.im + s.spec.fee);
    }
    return f;
  }

  function equity(s, mark) { return s.cash + upnlAll(s, mark); }
  // 새로 쓸 수 있는 돈: 지갑 + 평가손익 − 개시 증거금 − 주문 증거금 (선물 계좌는 평가이익도 담보로 씀)
  function available(s, mark) { return Math.max(0, equity(s, mark) - im(s) - frozen(s)); }
  // 증거금률: 담보 ÷ 유지 증거금 — 100% 아래면 경고(실제 증권사라면 마진콜). 강제청산은 0원에서.
  function marginRatio(s, mark) { const m = mm(s); return m > 0 ? equity(s, mark) / m : null; }

  // 예상 강제청산 가격: 지갑 + 손익 = 0원이 되는 가격(돈을 충전하면 멀어짐)
  function liqPrice(s, p) {
    p = p || netPos(s);
    if (!p) return null;
    const d = sgn(p.side), q = p.qty, m = p.mult;
    const px = p.entry - d * s.cash / (q * m);
    return px > 0 && isFinite(px) ? px : null;
  }
  // 손익분기: 진입가 + 들어갈 때·나올 때 수수료
  function breakEven(s, p) {
    p = p || netPos(s);
    if (!p) return null;
    return p.entry + sgn(p.side) * 2 * s.spec.fee / p.mult;
  }
  // 본전(이번 판): 이 판에서 이미 실현한 손익·수수료까지 합쳐 0이 되는 가격(나올 때 수수료 포함)
  function roundBreakEven(s, p) {
    p = p || netPos(s);
    if (!p) return null;
    const net = p.realized - p.fees;
    const px = p.entry + sgn(p.side) * (p.qty * s.spec.fee - net) / (p.qty * p.mult);
    return px > 0 ? px : null;
  }
  function roundPnl(s, mark, p) {
    p = p || netPos(s);
    return p ? p.realized - p.fees + upnl(p, mark) : 0;
  }

  // 지금 넣을 수 있는 최대 계약 수. 반대 주문이면 정리 몫을 더한다.
  function maxQty(s, side, px, mark, posSide, reduceOnly) {
    const { target, close } = targetOf(s, side);
    const tp = s.pos[target];
    if (reduceOnly) return close && tp ? tp.qty : 0;
    const av = available(s, mark || px);
    const open = av / (s.spec.im + s.spec.fee);
    const closeQ = close && tp ? tp.qty : 0;
    return floorQ(Math.max(0, open) + closeQ);
  }

  // 호가창을 먹으며 체결: levels = [[가격, 수량(계약)], ...] 가까운 것부터
  function walkBook(levels, qty, limitPx, side) {
    let left = qty, cost = 0, got = 0, last = null;
    for (const [px, sz] of levels || []) {
      if (limitPx != null && (side === 'buy' ? px > limitPx + EPS : px < limitPx - EPS)) break;
      const take = Math.min(left, sz);
      cost += take * px; got += take; left -= take; last = px;
      if (left <= EPS) break;
    }
    return { got, avg: got > 0 ? cost / got : null, left: Math.max(0, left), last };
  }

  function bill(s, t, type, amt, note) {
    s.bills.unshift({ t, type, amt, bal: s.cash, note: note || '' });
    if (s.bills.length > 500) s.bills.length = 500;
  }

  function closePos(s, p, t, how) {
    const net = p.realized - p.fees;
    s.posHist.unshift({
      id: p.id, side: p.side, inst: p.inst, openedAt: p.openedAt, closedAt: t,
      maxQty: p.maxQty, openAvg: p.openCost / Math.max(p.openQty, EPS), closeAvg: p.closeQty > 0 ? p.closeCost / p.closeQty : null,
      realized: p.realized, fees: p.fees, funding: 0, net, how: how || '정리', adds: p.adds, reduces: p.reduces,
      minPnl: p.minPnl, maxPnl: p.maxPnl,
      // 매매 복기용 추가 기록(12-15)
      lots: (p.lots || []).slice(0, 50), sl: p.sl, tp: p.tp, slEver: !!(p.slEver || p.sl != null), eq0: p.eq0, liq0: p.liq0, points: p.closeQty > 0 ? sgn(p.side) * (p.closeCost / p.closeQty - p.openCost / Math.max(p.openQty, EPS)) : 0,
    });
    if (s.posHist.length > 300) s.posHist.length = 300;
    s.pos[p.side] = null;
    for (const o of s.orders.filter((x) => x.reduceOnly)) finishOrder(s, o, 'canceled', t, '포지션 없음');
  }

  // 포지션 줄이기
  function reduce(s, p, qty, px, f) {
    const { side, t } = f;
    const cq = Math.min(qty, p.qty);
    const pnl = sgn(p.side) * (px - p.entry) * cq * p.mult;
    const fee = cq * s.spec.fee;
    s.cash += pnl - fee;
    p.realized += pnl; p.fees += fee; p.closeQty += cq; p.closeCost += cq * px; p.reduces += 1;
    p.qty = p.qty - cq;
    let left = cq;
    while (left > EPS && p.lots.length) {
      const l = p.lots[p.lots.length - 1];
      if (l.qty <= left + EPS) { left -= l.qty; p.lots.pop(); } else { l.qty -= left; left = 0; }
    }
    s.fills.unshift({ t, side, ps: p.side, qty: cq, px, fee, pnl, maker: !!f.maker, act: f.liq ? '강제청산' : (p.qty < EPS ? '전량 정리' : '부분 정리'), oid: f.oid || '' });
    if (pnl) bill(s, t, '실현 손익', pnl);
    bill(s, t, '수수료', -fee);
    if (p.qty < EPS) closePos(s, p, t, f.liq ? '강제청산' : f.how);
    return { cq, pnl, fee };
  }

  // 포지션 열기·늘리기
  function add(s, dir, qty, px, f) {
    const { side, t } = f;
    let p = s.pos[dir];
    const fee = qty * s.spec.fee;
    if (!p) {
      p = s.pos[dir] = {
        id: nid(s, 'P'), side: dir, mode: 'cross', inst: s.inst, mult: s.spec.mult, qty: 0, entry: 0, margin: 0,
        lots: [], realized: 0, fees: 0, funding: 0, adds: 0, reduces: 0, openedAt: t, maxQty: 0,
        openQty: 0, openCost: 0, closeQty: 0, closeCost: 0, tp: null, sl: null, minPnl: 0, maxPnl: 0,
      };
    }
    p.entry = (p.entry * p.qty + px * qty) / (p.qty + qty);
    p.qty = p.qty + qty;
    p.maxQty = Math.max(p.maxQty, p.qty);
    p.openQty += qty; p.openCost += qty * px; p.adds += 1;
    p.lots.push({ n: p.adds, qty, px, t });
    s.cash -= fee; p.fees += fee;
    s.fills.unshift({ t, side, ps: dir, qty, px, fee, pnl: 0, maker: !!f.maker, act: p.adds === 1 ? '진입' : p.adds + '차 추매', oid: f.oid || '' });
    bill(s, t, '수수료', -fee);
    if (f.tp != null) p.tp = f.tp;
    if (f.sl != null) { p.sl = f.sl; p.slEver = true; }
    // 12-15 매매 복기용: 처음 들어갈 때 계좌 돈·강제청산가 기록
    if (p.adds === 1 && p.eq0 == null) { p.eq0 = equity(s, px); p.liq0 = liqPrice(s, p); }
    return fee;
  }

  // 체결 한 건 처리. f = {side:'buy'|'sell', qty, px, maker, t, reduceOnly?, liq?, how?, tp?, sl?}
  function applyFill(s, f) {
    const { side, px } = f;
    let qty = floorQ(f.qty);
    if (!(qty > 0) || !(px > 0)) return null;
    const res = { closed: 0, opened: 0, pnl: 0, fee: 0 };
    const { target, close } = targetOf(s, side);
    if (close) {
      const p = s.pos[target];
      if (p) {
        const r = reduce(s, p, qty, px, f);
        res.closed = r.cq; res.pnl = r.pnl; res.fee += r.fee;
        qty -= r.cq;
      }
      if (f.reduceOnly) qty = 0;
    }
    if (qty > EPS) {
      res.fee += add(s, dirOf(side), qty, px, f);
      res.opened = qty;
    }
    if (s.fills.length > 1000) s.fills.length = 1000;
    return res;
  }

  function finishOrder(s, o, status, t, why) {
    o.status = status; o.doneAt = t; if (why) o.why = why;
    s.orders = s.orders.filter((x) => x !== o);
    s.orderHist.unshift(o);
    if (s.orderHist.length > 500) s.orderHist.length = 500;
  }

  const bestPx = (mkt, side) => (side === 'buy' ? (mkt.asks && mkt.asks[0] ? mkt.asks[0][0] : mkt.last) : (mkt.bids && mkt.bids[0] ? mkt.bids[0][0] : mkt.last));

  // 주문 넣기. o = {kind:'market'|'limit'|'trigger', side, qty(계약), px?, trigPx?, reduceOnly?, tp?, sl?, tag?}
  // mkt = {bids, asks, last, mark, t, closed?}
  function place(s, o, mkt) {
    const t = mkt.t || Date.now();
    const side = sgn(o.side) > 0 ? 'buy' : 'sell';
    const qty = floorQ(o.qty);
    if (!(qty >= 1)) return { ok: false, msg: '수량은 1계약부터입니다' };
    const { target, close } = targetOf(s, side);
    const tp = s.pos[target];
    const reduceOnly = !!o.reduceOnly;
    if (reduceOnly) {
      if (!tp) return { ok: false, msg: '정리할 포지션이 없습니다' };
      if (!close) return { ok: false, msg: '감소 전용은 포지션과 반대 방향만 됩니다' };
    }
    if (o.kind === 'market' && mkt.closed) return { ok: false, msg: '지금은 CME 장이 닫혀 있어 시장가가 안 됩니다(지정가·조건부는 걸어 둘 수 있어요)' };
    const ord = {
      id: nid(s, 'O'), kind: o.kind, side, qty, filled: 0, avg: 0, px: o.px ? roundTick(o.px) : null,
      trigPx: o.trigPx ? roundTick(o.trigPx) : null, trigBy: 'last', reduceOnly, posSide: 'net',
      tp: o.tp ? roundTick(o.tp) : null, sl: o.sl ? roundTick(o.sl) : null, t, status: 'live', tag: o.tag || '',
    };
    const refPx = o.kind === 'limit' ? ord.px : bestPx(mkt, side);
    if (!(refPx > 0)) return { ok: false, msg: '가격 정보가 아직 없습니다' };
    if (!reduceOnly && o.kind !== 'trigger') {
      const mx = maxQty(s, side, refPx, mkt.mark, 'net', false);
      if (qty > mx + EPS) return { ok: false, msg: '증거금이 모자랍니다 (최대 ' + mx + '계약)' };
    }
    if (reduceOnly) ord.qty = Math.min(qty, tp.qty);
    if (o.kind === 'market') return execMarket(s, ord, mkt, t);
    if (o.kind === 'limit') {
      if (!(ord.px > 0)) return { ok: false, msg: '가격을 넣으세요' };
      const book = side === 'buy' ? mkt.asks : mkt.bids;
      const crosses = !mkt.closed && book && book[0] && (side === 'buy' ? ord.px >= book[0][0] : ord.px <= book[0][0]);
      if (crosses) {
        // 바로 체결되는 지정가 = 테이커. 최우선 호가(또는 호가 먹기)로 내 가격까지 체결.
        const w = s.mktFill === 'walk' ? walkBook(book, ord.qty, ord.px, side) : { got: ord.qty, avg: book[0][0] };
        if (w.got > 0) fillOrder(s, ord, w.got, w.avg, false, t);
        if (ord.qty - ord.filled < 0.5) { finishOrder(s, ord, 'filled', t); return { ok: true, order: ord, msg: '바로 체결' }; }
      }
      s.orders.push(ord);
      return { ok: true, order: ord };
    }
    if (o.kind === 'trigger') {
      if (!(ord.trigPx > 0)) return { ok: false, msg: '조건 가격을 넣으세요' };
      ord.dirUp = ord.trigPx > mkt.last;
      s.orders.push(ord);
      return { ok: true, order: ord };
    }
    return { ok: false, msg: '알 수 없는 주문' };
  }

  function fillOrder(s, ord, qty, px, maker, t) {
    const r = applyFill(s, { side: ord.side, qty, px, maker, t, reduceOnly: ord.reduceOnly, oid: ord.id, tp: ord.tp, sl: ord.sl, how: ord.tag || (ord.kind === 'market' ? '시장가' : '지정가') });
    ord.avg = (ord.avg * ord.filled + px * qty) / (ord.filled + qty);
    ord.filled = ord.filled + qty;
    return r;
  }

  function execMarket(s, ord, mkt, t) {
    if (ord.reduceOnly && !netPos(s)) return { ok: false, msg: '정리할 포지션이 없습니다' };
    const book = ord.side === 'buy' ? mkt.asks : mkt.bids;
    let avg;
    if (s.mktFill === 'walk') {
      const w = walkBook(book, ord.qty, null, ord.side);
      avg = w.avg;
      if (w.left > EPS) { const px = w.last || mkt.last; avg = w.got > 0 ? (avg * w.got + px * w.left) / ord.qty : px; }
    } else avg = bestPx(mkt, ord.side);
    if (!(avg > 0)) return { ok: false, msg: '호가 정보가 없습니다' };
    fillOrder(s, ord, ord.qty, avg, false, t);
    finishOrder(s, ord, 'filled', t);
    return { ok: true, order: ord };
  }

  function cancel(s, id, t) {
    const o = s.orders.find((x) => x.id === id);
    if (!o) return false;
    finishOrder(s, o, o.filled > 0 ? 'partial' : 'canceled', t || Date.now(), '직접 취소');
    return true;
  }
  function cancelAll(s, t, filter) { for (const o of s.orders.slice()) if (!filter || filter(o)) cancel(s, o.id, t); }

  // 걸어 둔 지정가 중 지금 호가를 넘어선 것을 바로 체결(테이커, 최우선 호가 — 내 가격보다 나쁘게는 안 됨)
  function sweep(s, mkt) {
    const t = mkt.t || Date.now();
    const out = [];
    for (const o of s.orders.slice()) {
      if (o.status !== 'live' || o.kind !== 'limit') continue;
      const book = o.side === 'buy' ? mkt.asks : mkt.bids;
      const best = book && book[0] ? book[0][0] : mkt.last;
      if (!(best > 0)) continue;
      if (o.side === 'buy' ? best > o.px : best < o.px) continue;
      let q = o.qty - o.filled;
      if (o.reduceOnly) {
        const tp = netPos(s);
        if (!tp || sgn(tp.side) === sgn(o.side)) { finishOrder(s, o, 'canceled', t, '포지션 없음'); continue; }
        q = Math.min(q, tp.qty);
      }
      fillOrder(s, o, q, best, false, t);
      finishOrder(s, o, 'filled', t);
      out.push(o);
    }
    return out;
  }

  // 호가가 걸어 둔 지정가에 닿을 때(매도: 최우선 매수호가 ≥ 내 가격, 매수: 최우선 매도호가 ≤ 내 가격) 내 가격으로 체결(메이커).
  // 체결이 드문 시간에도 호가가 넘어오면 실제 거래소처럼 체결됨.
  function crossBook(s, mkt) {
    const t = mkt.t || Date.now();
    const out = [];
    for (const o of s.orders.slice()) {
      if (o.status !== 'live' || o.kind !== 'limit') continue;
      const book = o.side === 'buy' ? mkt.asks : mkt.bids;
      const best = book && book[0] ? book[0][0] : null;
      if (!(best > 0)) continue;
      if (o.side === 'buy' ? best > o.px + EPS : best < o.px - EPS) continue;
      let q = o.qty - o.filled;
      if (o.reduceOnly) {
        const tp = netPos(s);
        if (!tp || sgn(tp.side) === sgn(o.side)) { finishOrder(s, o, 'canceled', t, '포지션 없음'); continue; }
        q = Math.min(q, tp.qty);
      }
      fillOrder(s, o, q, o.px, true, t);
      finishOrder(s, o, 'filled', t);
      out.push(o);
    }
    return out;
  }

  // 실제 체결 하나가 들어올 때: 지정가 체결, 조건부·TP/SL 확인
  function onTrade(s, px, mkt) {
    const t = mkt.t || Date.now();
    const out = [];
    for (const o of s.orders.slice()) {
      if (o.status !== 'live') continue;
      if (o.kind === 'limit') {
        const hit = s.fillRule === 'touch'
          ? (o.side === 'buy' ? px <= o.px + EPS : px >= o.px - EPS)
          : (o.side === 'buy' ? px < o.px - EPS : px > o.px + EPS);
        if (hit) {
          let q = o.qty - o.filled;
          if (o.reduceOnly) {
            const tp = netPos(s);
            if (!tp || sgn(tp.side) === sgn(o.side)) { finishOrder(s, o, 'canceled', t, '포지션 없음'); continue; }
            q = Math.min(q, tp.qty);
          }
          fillOrder(s, o, q, o.px, true, t);
          finishOrder(s, o, 'filled', t);
          out.push(o);
        }
      } else if (o.kind === 'trigger') {
        if (o.dirUp ? px >= o.trigPx : px <= o.trigPx) { trigger(s, o, mkt, t); out.push(o); }
      }
    }
    for (const p of list(s)) {
      if (!(p.tp || p.sl) || s.pos[p.side] !== p) continue;
      const L = p.side === 'long';
      const hitTp = p.tp && (L ? px >= p.tp : px <= p.tp);
      const hitSl = p.sl && (L ? px <= p.sl : px >= p.sl);
      if (hitTp || hitSl) {
        const ord = { id: nid(s, 'O'), kind: 'market', side: L ? 'sell' : 'buy', posSide: 'net', qty: p.qty, filled: 0, avg: 0, reduceOnly: true, t, status: 'live', tag: hitTp ? '익절(TP)' : '손절(SL)' };
        execMarket(s, ord, mkt, t);
        out.push(ord);
      }
    }
    return out;
  }

  function trigger(s, o, mkt, t) {
    s.orders = s.orders.filter((x) => x !== o);
    const ord = Object.assign({}, o, { kind: 'market', status: 'live', tag: '조건부' });
    if (o.reduceOnly) {
      const tp = netPos(s);
      if (!tp || sgn(tp.side) === sgn(o.side)) { s.orders.push(o); finishOrder(s, o, 'canceled', t, '포지션 없음'); return; }
      ord.qty = Math.min(ord.qty, tp.qty);
    } else {
      const mx = maxQty(s, o.side, bestPx(mkt, o.side), mkt.mark, 'net', false);
      if (ord.qty > mx + EPS) { s.orders.push(o); finishOrder(s, o, 'canceled', t, '증거금 부족'); return; }
    }
    execMarket(s, ord, mkt, t);
  }

  // 가격이 바뀔 때: 최저·최고 손익 기록, 계좌 돈이 0원 이하면 강제청산
  function onMark(s, mark, mkt) {
    const t = mkt.t || Date.now();
    for (const p of list(s)) { const rp = roundPnl(s, mark, p); p.minPnl = Math.min(p.minPnl, rp); p.maxPnl = Math.max(p.maxPnl, rp); }
    if (list(s).length && equity(s, mark) <= 0) return liquidate(s, mark, t);
    return null;
  }

  // 주문 전 미리 보기: 이 주문이 체결되면 강제청산가가 얼마가 되는지(복사본에서 계산, 실제 계좌는 안 바뀜)
  function previewLiq(s, side, qty, px) {
    if (!(qty > 0 && px > 0)) return null;
    try {
      const c = structuredClone(s);
      applyFill(c, { side, qty, px, maker: false, t: Date.now() });
      const p = netPos(c);
      return p ? liqPrice(c, p) : null;
    } catch (e) { return null; }
  }

  // 강제청산: 포지션을 지금 가격에 모두 정리. 선물 계좌는 남은 돈을 잃지 않는다(모자라면 지갑이 마이너스가 될 수 있음).
  function liquidate(s, mark, t) {
    cancelAll(s, t);
    const p = netPos(s);
    if (!p) return null;
    const q = p.qty, before = equity(s, mark);
    applyFill(s, { side: p.side === 'long' ? 'sell' : 'buy', qty: q, px: mark, maker: false, t, liq: true, reduceOnly: true, how: '강제청산' });
    return { liq: true, qty: q, px: mark, before };
  }

  // 모의 달러 충전(+)·빼기(−). '처음 대비' 손익은 넣은 돈 합계를 기준으로 계산한다.
  function deposit(s, amt, mark, t) {
    if (!(isFinite(amt) && Math.abs(amt) > 0)) return { ok: false, msg: '금액을 넣으세요' };
    if (amt > 0 && s.cash + amt > 1e9) return { ok: false, msg: '계좌는 10억 달러까지만 됩니다' };
    if (amt < 0 && -amt > available(s, mark || 0) + EPS) return { ok: false, msg: '뺄 수 있는 돈은 가능 금액까지입니다' };
    s.cash += amt; s.deposits = (s.deposits || 0) + amt;
    bill(s, t || Date.now(), amt > 0 ? '충전' : '빼기', amt);
    return { ok: true };
  }
  const invested = (s) => s.seed + (s.deposits || 0);

  // 계약 종류·규격 바꾸기(포지션·미체결이 없을 때만)
  function setInst(s, inst, spec) {
    if (list(s).length || s.orders.length) return { ok: false, msg: '포지션과 미체결 주문이 없을 때만 바꿀 수 있습니다' };
    const base = SPECS[inst];
    if (!base) return { ok: false, msg: '알 수 없는 계약' };
    s.inst = inst;
    s.spec = Object.assign({}, base, spec || {});
    return { ok: true };
  }
  // 증거금·수수료만 바꾸기(포지션이 있어도 됨 — 증권사가 증거금을 바꾸는 것과 같음)
  function setSpec(s, spec) {
    for (const k of ['im', 'mm', 'fee']) if (spec[k] != null) { const v = +spec[k]; if (!(v >= 0) || !isFinite(v)) return { ok: false, msg: '숫자를 확인하세요' }; }
    const n = Object.assign({}, s.spec, spec);
    if (!(n.im >= n.mm)) return { ok: false, msg: '개시 증거금은 유지 증거금보다 커야 합니다' };
    s.spec = n;
    return { ok: true };
  }

  const api = {
    QSTEP, TICK, SPECS, tickValue: (s) => TICK * s.spec.mult, create, migrate, list, netPos, targetOf, upnl, upnlAll, im, mm, frozen, equity, available, marginRatio,
    liqPrice, previewLiq, breakEven, roundBreakEven, roundPnl, maxQty, walkBook, applyFill, place, cancel, cancelAll,
    onTrade, sweep, crossBook, onMark, deposit, invested, setInst, setSpec, floorQ, roundTick,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Engine = api;
})(typeof self !== 'undefined' ? self : this);
