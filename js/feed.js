// 실시간 시세: 하이퍼리퀴드 xyz:XYZ100(나스닥100을 따라가는 무기한 계약, trade.xyz) 공개 데이터. 키 없이 읽기만 한다.
// CME 나스닥 선물(NQ) 실시간 시세는 무료 공개 주소가 없어, 거래가 가장 많은 나스닥100 연동 계약 시세를 대신 쓴다.
// 가격은 나스닥100 지수 수준이라 CME NQ(만기까지 이자만큼 조금 높음)와 몇십~몇백 포인트 차이가 날 수 있다.
// 수량 단위: 지수 1개(1포인트 = 1달러). 앱이 계약 수로 바꿔 쓴다(NQ 1계약 = 20, MNQ 1계약 = 2).
// 내보내는 이벤트: ticker, index, mark, book, trade, candle, status
const Feed = (() => {
  'use strict';
  const COIN = 'xyz:XYZ100';
  const INFO = 'https://api.hyperliquid.xyz/info';
  const WSS = 'wss://api.hyperliquid.xyz/ws';
  const TF_MS = { '1m': 60e3, '3m': 180e3, '5m': 300e3, '15m': 900e3, '30m': 1800e3, '1h': 3600e3, '4h': 14400e3, '1d': 86400e3 };
  const L = {};
  const on = (ev, fn) => { (L[ev] = L[ev] || []).push(fn); };
  const emit = (ev, d) => { for (const fn of L[ev] || []) { try { fn(d); } catch (e) { console.error(e); } } };

  let tf = '1m', sock = null, pingT = 0, retry = 0, alive = false, statT = 0, retryT = 0;
  const state = { status: 'off' };
  const day = { open: 0, high: 0, low: 0, vol: 0, turn: 0 };
  let last = 0;

  function setStatus(s) { if (state.status !== s) { state.status = s; emit('status', s); } }

  // 시세 읽기. gate.js의 20초 제한은 GET에만 걸려서, 여기(POST)는 따로 20초를 두고 오류 글도 우리말로 바꾼다
  async function post(body) {
    const ac = new AbortController(), cut = setTimeout(() => ac.abort(), 20000);
    try {
      const r = await fetch(INFO, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store', signal: ac.signal });
      if (!r.ok) throw new Error('서버 응답 ' + r.status);
      return await r.json();
    } catch (e) {
      throw new Error(e.name === 'AbortError' ? '인터넷이 느려서 답을 받지 못했어요' : e instanceof TypeError ? '인터넷 연결을 확인해 주세요' : e instanceof SyntaxError ? '시세 서버가 엉뚱한 답을 보냈어요' : e.message);
    } finally { clearTimeout(cut); }
  }
  const toBar = (c) => ({ time: c.t, open: +c.o, high: +c.h, low: +c.l, close: +c.c, volume: +c.v, done: c.T < Date.now() });

  // 봉 받기: [startMs, endMs] 안의 봉을 오래된 것부터(하이퍼리퀴드는 봉마다 최근 5000개까지만 줌)
  async function candles(tfName, startMs, endMs) {
    const rows = await post({ type: 'candleSnapshot', req: { coin: COIN, interval: tfName, startTime: Math.floor(startMs), endTime: Math.floor(endMs) } });
    if (!Array.isArray(rows)) throw new Error('시세 서버가 엉뚱한 답을 보냈어요');
    return rows.map(toBar).sort((a, b) => a.time - b.time);
  }
  // 차트용 과거 봉: endMs 이전(없으면 최근) 봉 300~500개
  async function history(tfName, endMs) {
    const ms = TF_MS[tfName], end = endMs ? endMs - 1 : Date.now();
    return candles(tfName, end - (endMs ? 300 : 500) * ms, end);
  }
  // 재생·따라잡기용: startMs부터 앞으로 봉 최대 500개
  async function range(tfName, startMs) {
    const ms = TF_MS[tfName];
    return (await candles(tfName, startMs, Math.min(Date.now(), startMs + 500 * ms))).filter((b) => b.time >= startMs);
  }
  // 봉 종류마다 받을 수 있는 가장 오래된 시각(최근 5000개)
  const oldest = (tfName) => Date.now() - 4990 * TF_MS[tfName];
  // 그 시각부터 재생할 수 있는 가장 촘촘한 봉
  function bestBar(startMs) {
    for (const b of ['1m', '5m', '15m', '1h']) if (startMs >= oldest(b) + TF_MS[b]) return b;
    return null;
  }

  // 24시간 최고·최저·거래량: 1시간봉 25개로 계산(1분마다 새로)
  async function dayStats() {
    try {
      const bs = await candles('1h', Date.now() - 25 * 3600e3, Date.now());
      const xs = bs.slice(-24);
      if (!xs.length) return;
      day.high = Math.max(...xs.map((b) => b.high)); day.low = Math.min(...xs.map((b) => b.low));
      day.vol = xs.reduce((a, b) => a + b.volume, 0);
      emitTicker();
    } catch (e) { /* 다음에 다시 */ }
  }
  function emitTicker() {
    if (!last) return;
    emit('ticker', { last, open24h: day.open, high24h: Math.max(day.high, last), low24h: day.low ? Math.min(day.low, last) : last, vol24h: day.vol, turnover24h: day.turn, ts: Date.now() });
  }

  function open() {
    if (!alive) return;
    const s = new WebSocket(WSS);
    let lastMsg = 0;
    sock = s;
    s.onopen = () => {
      retry = 0; lastMsg = Date.now();
      for (const sub of [{ type: 'trades', coin: COIN }, { type: 'l2Book', coin: COIN }, { type: 'activeAssetCtx', coin: COIN }, { type: 'candle', coin: COIN, interval: tf }]) s.send(JSON.stringify({ method: 'subscribe', subscription: sub }));
      clearInterval(pingT);
      pingT = setInterval(() => {
        if (Date.now() - lastMsg > 65000) { try { s.close(); } catch (e) {} return; } // 끊긴 줄 모르고 조용한 연결(지하·와이파이 바뀜): 닫으면 아래에서 다시 연결
        try { s.send(JSON.stringify({ method: 'ping' })); } catch (e) {}
      }, 30000);
      setStatus('live');
    };
    s.onmessage = (e) => {
      lastMsg = Date.now();
      let m; try { m = JSON.parse(e.data); } catch (x) { return; }
      const c = m.channel, d = m.data;
      if (c === 'trades') {
        for (const x of d) {
          const px = +x.px;
          emit('trade', { px, qty: +x.sz, side: x.side === 'B' ? 'buy' : 'sell', ts: x.time });
          last = px;
        }
        emit('mark', { mark: last, ts: Date.now() });
      } else if (c === 'l2Book') {
        const [b, a] = d.levels;
        emit('book', { bids: b.map((x) => [+x.px, +x.sz]), asks: a.map((x) => [+x.px, +x.sz]) });
      } else if (c === 'activeAssetCtx') {
        const x = d.ctx;
        day.open = +x.prevDayPx; day.turn = +x.dayNtlVlm;
        if (!last) last = +x.midPx || +x.markPx;
        emit('index', { index: +x.oraclePx });
        emitTicker();
      } else if (c === 'candle') {
        if (d.i !== tf) return;
        emit('candle', Object.assign({ tf }, toBar(d)));
      }
    };
    s.onclose = () => {
      clearInterval(pingT);
      if (!alive || sock !== s) return;
      setStatus('reconnecting');
      retryT = setTimeout(open, Math.min(15000, 1000 * Math.pow(2, retry++)));
    };
    s.onerror = () => { try { s.close(); } catch (e) {} };
  }

  function stop() {
    alive = false;
    clearInterval(pingT); clearInterval(statT); clearTimeout(retryT);
    if (sock) { const s = sock; sock = null; try { s.close(); } catch (e) {} }
    setStatus('off');
  }
  function start(source, timeframe) {
    stop();
    alive = true;
    tf = timeframe || tf;
    setStatus('connecting');
    open();
    dayStats(); statT = setInterval(dayStats, 60000);
  }
  function setTf(newTf) {
    const old = tf; tf = newTf;
    if (!sock || sock.readyState !== 1) return;
    sock.send(JSON.stringify({ method: 'unsubscribe', subscription: { type: 'candle', coin: COIN, interval: old } }));
    sock.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'candle', coin: COIN, interval: newTf } }));
  }

  return { on, start, stop, setTf, history, range, candles, bestBar, oldest, TF_MS, COIN, get src() { return 'hl'; }, get tf() { return tf; }, get status() { return state.status; } };
})();
