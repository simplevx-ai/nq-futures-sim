// NQ·MNQ 월물 계산(분기물 3·6·9·12월). 시세는 지수 기준 무기한 계약이라 월물이 없으므로,
// 어느 시각에 "실제 시장에서 주력인 월물"이 무엇인지·만기·롤오버·지수와의 추정 가격 차이를 계산해 보여 준다.
//  - 만기(마지막 거래): 만기 달 셋째 금요일 미 동부 09:30(시카고 08:30)
//  - 롤오버(주력이 다음 월물로 바뀜): CME 주가지수 롤 날짜 = 셋째 금요일 앞 월요일
//  - 월물 코드: H=3월 M=6월 U=9월 Z=12월 + 연도 두 자리 (예: NQH27 = 2027년 3월물)
//  - 추정 가격 차이(베이시스) ≈ 지수 × (금리 − 배당률) × 남은 날 / 365. 금리는 미 연준 기준금리 중간값.
(function (root) {
  const CODE = { 3: 'H', 6: 'M', 9: 'U', 12: 'Z' };
  const RATE = 0.04125; // 미 연준 기준금리 4.00~4.25%의 중간(2026-12-09 결정)
  const DIV = 0.0065;   // 나스닥100 배당률(대략)
  const DAY = 86400e3;

  const nyFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  function ny(t) { const o = {}; for (const p of nyFmt.formatToParts(new Date(t))) o[p.type] = p.value; return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute }; }
  // 미 동부 벽시계 시각 → 실제 시각(ms)
  function nyToT(y, m, d, h, mi) {
    const want = Date.UTC(y, m - 1, d, h, mi);
    let t = want;
    for (let i = 0; i < 3; i++) { const p = ny(t); t += want - Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi); }
    return t;
  }
  function thirdFriday(y, m) { const wd = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); return 1 + ((5 - wd + 7) % 7) + 14; }
  const pad = (n) => (n < 10 ? '0' : '') + n;

  function contract(y, m) {
    const d = thirdFriday(y, m), yy = String(y).slice(2);
    return {
      y, m, code: CODE[m] + yy, sym: 'NQ' + CODE[m] + yy, name: y + '년 ' + m + '월물', short: m + '월물',
      exp: nyToT(y, m, d, 9, 30), expDay: y + '-' + pad(m) + '-' + pad(d),
      roll: nyToT(y, m, d - 4, 0, 0), rollDay: y + '-' + pad(m) + '-' + pad(d - 4),
    };
  }
  // t 이후에 아직 만기가 안 된 월물 n개(가까운 순)
  function list(t, n) {
    const p = ny(t);
    let y = p.y, m = Math.ceil(p.m / 3) * 3;
    const out = [];
    while (out.length < (n || 4)) {
      const c = contract(y, m);
      if (c.exp > t) out.push(c);
      m += 3; if (m > 12) { m = 3; y++; }
    }
    return out;
  }
  // 지금 주력 월물(front)과, 롤오버 주간이면 곧 만기되는 월물(expiring)
  function at(t) {
    const L = list(t, 2);
    if (t >= L[0].roll) return { front: L[1], expiring: L[0], next: list(L[1].exp - 1, 2)[1] };
    return { front: L[0], expiring: null, next: L[1] };
  }
  const daysLeft = (c, t) => Math.max(0, (c.exp - t) / DAY);
  // 지수 대비 추정 가격 차이(포인트)
  function basis(c, t, idx) { return idx > 0 ? idx * (RATE - DIV) * daysLeft(c, t) / 365 : null; }

  root.Months = { CODE, RATE, DIV, contract, list, at, daysLeft, basis, thirdFriday, nyToT };
  if (typeof module !== 'undefined') module.exports = root.Months;
})(typeof window !== 'undefined' ? window : globalThis);
