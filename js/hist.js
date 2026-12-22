// 10년 과거 자료(나스닥 선물 연습 v0.3.0·매매 복기 v0.4.0이 같은 파일을 씀): 집 PC '클로드\차트자료\나스닥' 폴더의 NAS100_1분_연도.csv.gz(HistData 나스닥100 지수 1분봉)를
// 이 브라우저 안에서만 읽는다. 자료는 앱 서버·깃허브에 올리지 않는다(HistData 재배포 조건을 확인하지 못해서).
//  - 크롬·엣지: 폴더를 한 번 고르면 기억한다(다음부터는 '허용'만 누르면 됨).
//  - 다른 브라우저: 연도 파일을 직접 고른다(그 창을 닫으면 다시 골라야 함).
//  - 파일 열: time(UTC초), kst, open, high, low, close, volume(HistData는 거래량이 없어 0). 연도 = UTC 기준.
const Hist = (() => {
  'use strict';
  const MIN = 60e3, NAME = /^NAS100_1분_(\d{4})\.csv\.gz$/;
  const TF = { '1m': 60e3, '3m': 180e3, '5m': 300e3, '15m': 900e3, '30m': 1800e3, '1h': 3600e3, '4h': 14400e3, '1d': 86400e3 };
  const canPick = typeof window !== 'undefined' && 'showDirectoryPicker' in window;
  let dir = null;              // 고른 폴더(크롬·엣지)
  let perm = 'none';           // 'none' 폴더 없음 | 'ask' 다시 허용 필요 | 'ok'
  const src = new Map();       // 연도 → 파일 핸들 또는 File
  const loaded = new Map();    // 연도 → {t, o, h, l, c, n} (최근 쓴 3개만)
  let from = 0, to = 0;        // 자료가 있는 처음·마지막 1분봉 시각

  // ---- 폴더 기억(IndexedDB) ----
  function idb() {
    return new Promise((ok, no) => {
      const r = indexedDB.open('nqsim-hist', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    });
  }
  async function kv(key, val) {
    const db = await idb();
    return new Promise((ok, no) => {
      const tx = db.transaction('kv', val === undefined ? 'readonly' : 'readwrite');
      const st = tx.objectStore('kv');
      const r = val === undefined ? st.get(key) : val === null ? st.delete(key) : st.put(val, key);
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    });
  }

  // 폴더 안(또는 그 안 '나스닥' 폴더)의 연도 파일 찾기
  async function scan(d) {
    const found = new Map();
    for await (const [name, h] of d.entries()) {
      const m = NAME.exec(name.normalize('NFC'));
      if (m && h.kind === 'file') found.set(+m[1], h);
    }
    if (!found.size) {
      try { const sub = await d.getDirectoryHandle('나스닥'); return scan(sub); } catch (e) { /* 없음 */ }
    }
    return found;
  }
  async function useFound(found) {
    src.clear(); loaded.clear(); from = to = 0;
    for (const [y, h] of found) src.set(y, h);
    if (!src.size) return false;
    const ys = years();
    const a = await year(ys[0]), b = await year(ys[ys.length - 1]);
    from = a && a.n ? a.t[0] : 0; to = b && b.n ? b.t[b.n - 1] + MIN : 0;
    return from > 0 && to > from;
  }

  // 앱을 켤 때: 기억한 폴더가 있으면 권한만 확인(묻지 않음)
  async function init() {
    if (!canPick) return status();
    try {
      dir = await kv('dir');
      if (!dir) { perm = 'none'; return status(); }
      const p = await dir.queryPermission({ mode: 'read' });
      perm = p === 'granted' ? 'ask2' : 'ask'; // 'ask2' = 권한은 있고 아직 안 읽음
    } catch (e) { perm = 'none'; }
    return status();
  }
  // 쓸 준비(사용자가 누른 직후에 불러야 함 — 권한 묻기·폴더 고르기 창이 뜰 수 있음). 성공하면 true
  async function prepare(forcePick) {
    if (perm === 'ok' && !forcePick) return true;
    if (!canPick) return perm === 'ok';
    try {
      if (dir && !forcePick) {
        const p = (await dir.queryPermission({ mode: 'read' })) === 'granted' ? 'granted' : await dir.requestPermission({ mode: 'read' });
        if (p !== 'granted') { perm = 'ask'; return false; }
      } else {
        dir = await window.showDirectoryPicker({ id: 'nqsim-hist', mode: 'read' });
      }
      const ok = await useFound(await scan(dir));
      if (!ok) { perm = 'none'; throw new Error('그 폴더에 NAS100_1분_연도.csv.gz 파일이 없어요(클로드\\차트자료\\나스닥 폴더를 골라 주세요)'); }
      await kv('dir', dir);
      perm = 'ok';
      return true;
    } catch (e) {
      if (e && e.name === 'AbortError') return false; // 사용자가 창을 닫음
      throw e;
    }
  }
  // 파일 직접 고르기(폴더 고르기가 안 되는 브라우저)
  async function addFiles(list) {
    const found = new Map(src);
    for (const f of list) { const m = NAME.exec(String(f.name).normalize('NFC')); if (m) found.set(+m[1], f); }
    const ok = await useFound(found);
    perm = ok ? 'ok' : 'none';
    return ok;
  }
  // 모달을 열 때: 권한이 이미 있으면 묻지 않고 읽어 둠
  async function warm() { if (perm === 'ask2') { try { return await prepare(); } catch (e) { return false; } } return perm === 'ok'; }
  async function forget() { dir = null; perm = 'none'; src.clear(); loaded.clear(); from = to = 0; try { await kv('dir', null); } catch (e) { /* 무시 */ } }

  const years = () => [...src.keys()].sort((a, b) => a - b);
  function status() { return { can: canPick, state: perm === 'ok' ? 'ok' : perm === 'none' ? 'none' : 'ask', from, to, years: years() }; }

  // ---- 연도 파일 읽기 ----
  async function year(y) {
    if (loaded.has(y)) { const v = loaded.get(y); loaded.delete(y); loaded.set(y, v); return v; }
    const h = src.get(y);
    if (!h) return null;
    const file = h.getFile ? await h.getFile() : h;
    const text = await new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).text();
    const v = parse(text);
    loaded.set(y, v);
    while (loaded.size > 3) loaded.delete(loaded.keys().next().value);
    return v;
  }
  const q4 = (x) => Math.round(x * 4) / 4;
  function parse(text) {
    let n = 0;
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) n++;
    const t = new Float64Array(n), o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), c = new Float64Array(n);
    let k = 0, pos = text.indexOf('\n') + 1;
    while (pos > 0 && pos < text.length) {
      let e = text.indexOf('\n', pos); if (e < 0) e = text.length;
      const p = text.slice(pos, e).split(',');
      pos = e + 1;
      const ts = +p[0];
      if (!(ts > 0) || p.length < 6) continue;
      // 지수 값(소수 둘째 자리)을 선물 최소 가격 단위 0.25포인트로 맞춤(체결·손익이 실제 틱에 떨어지게, 차이는 최대 0.125)
      t[k] = ts * 1000; o[k] = q4(+p[2]); h[k] = q4(+p[3]); l[k] = q4(+p[4]); c[k] = q4(+p[5]); k++;
    }
    return { t: t.subarray(0, k), o: o.subarray(0, k), h: h.subarray(0, k), l: l.subarray(0, k), c: c.subarray(0, k), n: k };
  }
  // t[i] >= x 인 첫 자리
  function lower(t, x) { let a = 0, b = t.length; while (a < b) { const m = (a + b) >> 1; if (t[m] < x) a = m + 1; else b = m; } return a; }
  const yOf = (ms) => new Date(ms).getUTCFullYear();

  // 재생용: startMs부터 앞으로 봉 최대 n개(1분봉을 tf로 묶음, 빈 시간은 건너뜀)
  async function range(tfName, startMs, n) {
    n = n || 500;
    const ms = TF[tfName], out = [], ys = years();
    if (!ys.length) return out;
    let cur = null;
    for (let y = Math.max(yOf(startMs), ys[0]); y <= ys[ys.length - 1]; y++) {
      const Y = await year(y);
      if (!Y) continue;
      for (let i = lower(Y.t, startMs); i < Y.n; i++) {
        const b0 = Math.floor(Y.t[i] / ms) * ms;
        if (!cur || cur.time !== b0) {
          if (cur) { out.push(cur); if (out.length >= n) return out; }
          cur = { time: b0, open: Y.o[i], high: Y.h[i], low: Y.l[i], close: Y.c[i], volume: 0 };
        } else { cur.high = Math.max(cur.high, Y.h[i]); cur.low = Math.min(cur.low, Y.l[i]); cur.close = Y.c[i]; }
      }
    }
    if (cur) out.push(cur);
    return out;
  }
  // 차트용: endMs 전 봉 n개(오래된 것부터)
  async function history(tfName, endMs, n) {
    n = n || 300;
    const ms = TF[tfName], ys = years(), rev = [];
    if (!ys.length) return [];
    let cur = null;
    for (let y = Math.min(yOf(endMs - 1), ys[ys.length - 1]); y >= ys[0]; y--) {
      const Y = await year(y);
      if (!Y) continue;
      for (let i = lower(Y.t, endMs) - 1; i >= 0; i--) {
        const b0 = Math.floor(Y.t[i] / ms) * ms;
        if (!cur || cur.time !== b0) {
          if (cur) { rev.push(cur); if (rev.length >= n) return rev.reverse(); }
          cur = { time: b0, open: Y.o[i], high: Y.h[i], low: Y.l[i], close: Y.c[i], volume: 0 };
        } else { cur.open = Y.o[i]; cur.high = Math.max(cur.high, Y.h[i]); cur.low = Math.min(cur.low, Y.l[i]); }
      }
    }
    if (cur) rev.push(cur);
    return rev.reverse();
  }
  // [a, b] 사이 봉 모두(복기 앱용)
  async function between(tfName, a, b) {
    const out = [], ms = TF[tfName];
    for (let t = a, i = 0; t <= b && i < 40; i++) {
      const r = await range(tfName, t, 1000);
      if (!r.length) break;
      for (const x of r) if (x.time <= b) out.push(x);
      t = r[r.length - 1].time + ms;
      if (r.length < 1000) break;
    }
    return out;
  }
  const covers = (t) => perm === 'ok' && t >= from && t < to - MIN && src.has(yOf(t));

  return { init, prepare, warm, addFiles, forget, status, range, history, between, covers, parse, get from() { return from; }, get to() { return to; }, get ready() { return perm === 'ok'; }, canPick };
})();
