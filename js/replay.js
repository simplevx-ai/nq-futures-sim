// 과거 차트 재생 시계: 고른 시각부터 하이퍼리퀴드 XYZ100 봉(또는 집 PC 10년 자료 — hist.js)을 받아, 봉 하나를 체결 4번(시가→저가/고가→종가)으로 풀어 흘려보낸다.
// 하이퍼리퀴드는 봉마다 최근 5000개만 주므로 시작 시각에 따라 1분봉(약 3일)·5분봉(약 17일)·15분봉(약 52일)·1시간봉(약 7달)을 쓴다.
// 화면과 상관없이 '틱'만 만든다. 받는 쪽(app.js)이 엔진·차트·호가에 넣는다.
//  - 양봉은 시가→저가→고가→종가, 음봉은 시가→고가→저가→종가 순서로 움직였다고 본다(1분 안의 순서는 알 수 없어서).
//  - 선물 계좌라 손익·강제청산도 체결가로 계산한다.
const Replay = (() => {
  'use strict';
  const MIN = 60e3;
  const OFF = [0, 0.25, 0.5, 0.98]; // 봉 안 체결 시각(봉 길이에 대한 비율)
  // 봉 하나 → 가격 4개
  const pathOf = (c) => (c.close >= c.open ? [c.open, c.low, c.high, c.close] : [c.open, c.high, c.low, c.close]);

  let st = null, timer = 0;

  function emptyState() {
    return { t: 0, speed: 60, playing: false, buf: [], bar: MIN, tfName: '1m', loadingTo: 0, loading: false, end: false, cache: new Map(), queue: [], h: null, lastReal: 0 };
  }

  // 봉 받는 곳: 'hl' 하이퍼리퀴드(최근) | 'file' 집 PC 10년 자료(hist.js)
  const get = (tf, from) => (st.src === 'file' ? Hist.range(tf, from) : Feed.range(tf, from));
  const limit = () => (st.src === 'file' ? Hist.to - st.bar : Date.now() - st.bar);
  // 봉 더 받기(앞으로 최대 500개씩)
  async function load() {
    if (!st || st.loading || st.end || Date.now() < (st.retryAt || 0)) return;
    st.loading = true;
    const my = st;
    try {
      const from = st.loadingTo, lim = limit();
      if (from > lim) { st.end = true; return; }
      const cs = await get(st.tfName, from);
      if (my !== st) return;
      const fresh = cs.filter((c) => c.time >= from && c.done !== false);
      if (!fresh.length) { st.loadingTo = from + 500 * st.bar; if (st.loadingTo > lim) st.end = true; return; }
      for (const c of fresh) { st.buf.push(c); st.cache.set(c.time, c); }
      st.loadingTo = fresh[fresh.length - 1].time + st.bar;
    } catch (e) {
      my.retryAt = Date.now() + 5000; // 0.1초마다 도는 loop가 바로 다시 불러 요청·알림이 쏟아지지 않게 5초 쉼
      if (my === st && st.h && st.h.onError) st.h.onError(e);
    } finally { if (my === st) st.loading = false; }
  }

  // 버퍼의 봉을 틱 큐로
  function fillQueue() {
    while (st.queue.length < 8 && st.buf.length) {
      const c = st.buf.shift();
      const lp = pathOf(c);
      for (let i = 0; i < 4; i++) st.queue.push({ ts: c.time + Math.round(OFF[i] * st.bar), px: lp[i], mark: lp[i], qty: c.volume / 4, c, i });
    }
  }

  // 시각 toT까지의 틱을 모두 흘려보냄. 데이터가 모자라면 받은 데까지만.
  function advanceTo(toT) {
    let n = 0;
    for (;;) {
      fillQueue();
      const q = st.queue[0];
      if (!q) break;
      if (q.ts > toT) break;
      st.queue.shift();
      st.t = Math.max(st.t, q.ts);
      st.h.onTick(q);
      if (q.i === 3) st.h.onMinute && st.h.onMinute(q.c);
      if (++n > 20000) break;
    }
    // 받은 데이터 끝까지 왔으면 시계를 거기 멈춤(다음 받기를 기다림)
    const lastQ = st.queue[0] ? st.queue[0].ts : (st.buf[0] ? st.buf[0].time : st.loadingTo);
    st.t = Math.min(toT, Math.max(st.t, lastQ - 1));
    if (st.buf.length < 200) load();
  }

  function loop() {
    if (!st) return;
    const now = performance.now();
    const dt = st.lastReal ? now - st.lastReal : 0;
    st.lastReal = now;
    if (st.playing) {
      advanceTo(st.t + dt * st.speed);
      if (st.end && !st.buf.length && !st.queue.length) { st.playing = false; st.h.onEnd && st.h.onEnd(); }
    } else advanceTo(st.t); // 멈춘 채로도 시작 때 못 받은 시세를 다시 받고 지금 시각 가격이 보이게(코인 앱과 같음)
    st.h.onClock && st.h.onClock(st.t, st);
  }

  // 시작: startMs부터. handlers = {onTick(q), onMinute(c), onClock(t, st), onEnd(), onError(e)}
  async function start(startMs, handlers, opts) {
    stop();
    st = emptyState();
    st.h = handlers;
    st.tfName = (opts && opts.tf) || '1m'; st.bar = Feed.TF_MS[st.tfName];
    st.src = (opts && opts.src) || 'hl';
    st.t = startMs;
    st.loadingTo = Math.floor(startMs / st.bar) * st.bar;
    st.speed = (opts && opts.speed) || 60;
    // 시작 분의 이미 지난 틱은 건너뛰기 위해 먼저 받고 맞춘다
    const my = st;
    await load();
    if (!st || st !== my) return; // 받는 동안 나갔거나 다른 시각으로 다시 시작함
    while (st.queue.length || st.buf.length) { fillQueue(); if (st.queue[0] && st.queue[0].ts < startMs) st.queue.shift(); else break; }
    st.lastReal = performance.now();
    timer = setInterval(loop, 100);
  }
  function stop() { clearInterval(timer); timer = 0; st = null; }
  function play(on) { if (st) { st.playing = on == null ? !st.playing : !!on; st.lastReal = performance.now(); } }
  function setSpeed(x) { if (st) st.speed = x; }
  // 다음 bucketMs 경계까지 한 번에(예: 다음 15분봉)
  function stepTo(toT) { if (st) advanceTo(toT); }
  // 이미 받아 둔 1분봉 중 [a, b) 구간(차트 지금 봉 만들기용)
  function m1Cached(a, b) { if (!st) return []; const out = []; for (let t = a; t < b; t += st.bar) { const c = st.cache.get(t); if (c) out.push(c); } return out; }
  // 구간의 1분봉을 받아 캐시에 넣음(재생 시작 전 부분)
  async function fetchM1(a, b) {
    if (!st) return;
    for (let t = a; t < b;) {
      if (st.cache.has(t)) { t += st.bar; continue; }
      const cs = await get(st.tfName, t);
      if (!st) return;
      if (!cs.length) break;
      for (const c of cs) if (c.time < b && !st.cache.has(c.time)) st.cache.set(c.time, c);
      t = cs[cs.length - 1].time + st.bar;
    }
  }

  return {
    start, stop, play, setSpeed, stepTo, m1Cached, fetchM1, pathOf, OFF,
    get on() { return !!st; }, get t() { return st ? st.t : 0; }, get playing() { return !!(st && st.playing); },
    get speed() { return st ? st.speed : 0; }, get bar() { return st ? st.bar : MIN; }, get src() { return st ? st.src : 'hl'; }, get tfName() { return st ? st.tfName : '1m'; }, get waiting() { return !!(st && st.playing && !st.queue.length && !st.buf.length && !st.end); }, get ended() { return !!(st && st.end && !st.buf.length && !st.queue.length); },
  };
})();
