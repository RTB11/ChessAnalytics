import { Chess } from './lib/chess.js';
import P from './lib/pieces.js';
import { fromChessCom, annotate, parseInfo, fenAt, evText, winPct, uciMove } from './lib/core.js';

const USER = 'KeqingLover_RTB';
// Mở trên máy bằng MoApp.bat: tự tải ván từ chess.com và lưu trong trình duyệt. HLV AI chỉ có trên trang Claude.
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname) && !window.claude;
const CLAUDE_URL = 'https://claude.ai/artifact/6EmDt5D1uAHrsNANgMDBYr';
const NO_AI = LOCAL ? `HLV AI cần Claude nên không chạy trong bản mở trên máy. <a href="${CLAUDE_URL}" target="_blank" rel="noopener">Mở HLV AI trên Claude</a>` : 'HLV AI chỉ chạy khi bạn mở trang này trong Claude và đã đăng nhập.';
const localDb = {
  doc: p => ({ set: async v => localStorage.setItem('co-db/' + p, JSON.stringify(v)), get: async () => { const v = localStorage.getItem('co-db/' + p); return { exists: v != null, data: () => JSON.parse(v) }; }, onSnapshot(f) { this.get().then(f); } }),
  collection: c => ({ onSnapshot: f => f({ docs: Object.keys(localStorage).filter(k => k.startsWith('co-db/' + c + '/')).map(k => ({ data: () => JSON.parse(localStorage.getItem(k)) })) }) }),
};
const $ = i => document.getElementById(i);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (x, d = 1) => x == null || isNaN(x) ? '–' : x.toLocaleString('vi-VN', { maximumFractionDigits: d });
const day = t => new Date(t * 1000).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: '2-digit' });
const mmss = s => s == null ? '–' : Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const no = p => (p >> 1) + 1 + (p % 2 ? '…' : '.');
const KIND = {
  hungMoved: ['Đưa quân vào chỗ bị ăn', 'Trước khi thả tay, đếm xem ô đến bị ai tấn công và ai bảo vệ.'],
  hungOther: ['Bỏ quân không được bảo vệ', 'Sau nước định đi, nhìn lại từng quân của mình: quân nào vừa mất người bảo vệ?'],
  missedCapture: ['Bỏ lỡ quân ăn được', 'Mỗi lượt, liệt kê mọi nước ăn quân trước khi nghĩ kế hoạch.'],
  tactic: ['Dính đòn hoặc đi nước yếu', 'Hỏi: nước chiếu, ăn quân hoặc đe dọa mạnh nhất của đối phương sau nước này là gì?'],
  mate: ['Để đối phương chiếu hết', 'Khi hậu hoặc xe đối phương ở gần vua, tìm mọi nước chiếu của họ trước.'],
  missedMate: ['Bỏ lỡ chiếu hết', 'Khi vua đối phương hở, thử hết các nước chiếu trước.'],
  stalemate: ['Để hòa vì hết nước đi', 'Khi hơn nhiều quân, luôn chừa cho vua đối phương một nước đi.'],
};
const PH = { o: 'Khai cuộc (12 nước đầu)', m: 'Trung cuộc', e: 'Tàn cuộc' };
const LV = { 1: 'Thiếu chính xác', 2: 'Sai lầm', 3: 'Sai lầm nghiêm trọng' };
const HOW = { mate: 'chiếu hết', resign: 'đầu hàng', time: 'hết giờ', abandon: 'bỏ ván', stalemate: 'hết nước đi', repetition: 'lặp nước', agreed: 'thỏa thuận hòa', insufficient: 'không đủ quân', fifty: 'luật 50 nước', timeinsuf: 'hết giờ, không đủ quân' };
const RES = { W: 'Thắng', D: 'Hòa', L: 'Thua' };

let all = [], db = null, sample = null, coach = null, prog = {}, N = 20, cls = 'rapid';
try { const s = JSON.parse(localStorage.getItem('co-loc') || '{}'); N = s.N ?? 20; cls = s.cls ?? 'rapid'; } catch {}

/* ---------- Máy cờ ---------- */
class Engine {
  constructor() { this.q = Promise.resolve(); }
  start() {
    return this.ready ??= new Promise((ok, no) => {
      this.w = new Worker('engine/stockfish-18-lite-single.js');
      this.w.onerror = e => no(new Error('Không mở được máy cờ: ' + (e.message || 'lỗi tải tệp')));
      this.w.onmessage = e => { const l = String(e.data); if (l === 'readyok') ok(); this.on?.(l); };
      this.w.postMessage('uci'); this.w.postMessage('isready');
    });
  }
  go(fen, nodes, live) {
    this.w?.postMessage('stop');
    return this.q = this.q.catch(() => {}).then(() => this.start()).then(() => new Promise(r => {
      let last = null; const turn = fen.split(' ')[1];
      this.on = l => { const i = parseInfo(l, turn); if (i) { last = i; live?.(i); } if (l.startsWith('bestmove')) { this.on = null; r({ cp: last?.cp ?? 0, best: l.split(' ')[1], pv: last?.pv || [], depth: last?.depth }); } };
      this.w.postMessage('position fen ' + fen); this.w.postMessage('go nodes ' + nodes);
    }));
  }
}
const engine = new Engine();

/* ---------- Bàn cờ ---------- */
class Board {
  constructor(el, { flip = false, onMove, small } = {}) { Object.assign(this, { el, flip, onMove, sel: null, small }); el.classList.add('board'); }
  set(fen, { hl = [], arrows = [] } = {}) { this.fen = fen; this.hl = hl; this.arrows = arrows; this.sel = null; this.draw(); }
  draw() {
    const c = new Chess(this.fen), sqs = [], can = this.sel ? c.moves({ square: this.sel, verbose: true }).map(m => m.to) : [];
    const names = { p: 'tốt', n: 'mã', b: 'tượng', r: 'xe', q: 'hậu', k: 'vua' };
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
      const F = this.flip ? 7 - f : f, R = this.flip ? r + 1 : 8 - r, s = 'abcdefgh'[F] + R, p = c.get(s);
      const cl = ['sq', (F + R) % 2 ? 'd' : '', this.hl.includes(s) ? 'hl' : '', s === this.sel ? 'sel' : '', can.includes(s) ? 'can' : ''].join(' ');
      sqs.push(`<${this.onMove ? 'button type="button"' : 'div'} class="${cl}" data-s="${s}" ${this.onMove ? `aria-label="${s}${p ? ', ' + names[p.type] + (p.color === 'w' ? ' trắng' : ' đen') : ''}"` : ''}>${p ? `<img alt="" draggable="false" src="${P[p.color + p.type.toUpperCase()]}">` : ''}${r === 7 ? `<small class="f">${s[0]}</small>` : ''}${f === 0 ? `<small class="r">${R}</small>` : ''}</${this.onMove ? 'button' : 'div'}>`);
    }
    const xy = s => { const x = s.charCodeAt(0) - 97, y = 8 - s[1]; return this.flip ? [7.5 - x, 7.5 - y] : [x + .5, y + .5]; };
    const ar = this.arrows.filter(a => a[0]).map(([u, col]) => {
      const [x1, y1] = xy(u.slice(0, 2)), [x2, y2] = xy(u.slice(2, 4)), L = Math.hypot(x2 - x1, y2 - y1), dx = (x2 - x1) / L, dy = (y2 - y1) / L, bx = x2 - dx * .42, by = y2 - dy * .42;
      return `<g fill="${col}" stroke="${col}" opacity=".85"><line x1="${x1 + dx * .2}" y1="${y1 + dy * .2}" x2="${bx}" y2="${by}" stroke-width=".15"/><path stroke="none" d="M${x2 - dx * .05} ${y2 - dy * .05}L${bx - dy * .24} ${by + dx * .24}L${bx + dy * .24} ${by - dx * .24}Z"/></g>`;
    }).join('');
    const foc = this.el.contains(document.activeElement) ? document.activeElement.dataset.s : null;
    this.el.innerHTML = sqs.join('') + `<svg viewBox="0 0 8 8" aria-hidden="true">${ar}</svg>`;
    if (foc) this.el.querySelector(`[data-s=${foc}]`)?.focus();
    if (!this.onMove) return;
    const tap = s => {
      if (!s) return;
      if (this.sel && this.sel !== s) { const m = c.moves({ square: this.sel, verbose: true }).filter(m => m.to === s); if (m.length) { const x = m.find(m => m.promotion === 'q') || m[0]; this.sel = null; this.onMove(x.from + x.to + (x.promotion || '')); return; } }
      this.sel = c.get(s)?.color === c.turn() && this.sel !== s ? s : null; this.draw();
    };
    this.el.onpointerdown = e => { this.down = e.target.closest?.('.sq')?.dataset.s; const p = this.down && c.get(this.down); if (p?.color === c.turn() && this.sel !== this.down) { tap(this.down); this.fresh = true; } else this.fresh = false; };
    this.el.onpointerup = e => { const s = document.elementFromPoint(e.clientX, e.clientY)?.closest('.sq')?.dataset.s; if (!(this.fresh && s === this.down)) tap(s); };
    this.el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tap(e.target.dataset.s); } };
  }
}

/* ---------- Thống kê ---------- */
const pool = () => all.filter(g => cls === 'all' || g.cls === cls);
const cur = () => N ? pool().slice(0, N) : pool();
const prev = () => N ? pool().slice(N, 2 * N) : [];
function stats(gs) {
  const n = gs.length || 1, S = { n: gs.length, W: 0, D: 0, L: 0, kinds: {}, ph: { o: [0, 0, 0], m: [0, 0, 0], e: [0, 0, 0] }, bl: 0, ms: 0 };
  for (const k in KIND) S.kinds[k] = { n: 0, d: 0 };
  let acc = 0, na = 0, fast = 0, timed = 0;
  S.won = []; S.thrown = []; S.color = { w: [0, 0, 0], b: [0, 0, 0] }; S.opp = { up: [0, 0, 0], eq: [0, 0, 0], dn: [0, 0, 0] }; S.cas = { early: [0, 0, 0], late: [0, 0, 0], no: [0, 0, 0] }; S.open = {}; S.how = {}; const left = [];
  for (const g of gs) {
    const x = g.x, i = 'WDL'.indexOf(g.res); S[g.res]++;
    if (x.acc != null) { acc += x.acc; na++; }
    for (const p in x.ph) { S.ph[p][0] += x.ph[p][0]; S.ph[p][1] += x.ph[p][1]; }
    for (const e of x.err) if (e.l > 1) { S.kinds[e.k].n++; S.kinds[e.k].d += e.d; S.ph[e.ph][2]++; e.l === 3 ? S.bl++ : S.ms++; if (e.t != null) { timed++; if (e.t < 5) fast++; } }
    if (x.maxAdv >= 300) { S.won.push(g); if (g.res !== 'W') S.thrown.push(g); }
    S.color[g.me][i]++;
    S.opp[g.opp - g.my > 50 ? 'up' : g.my - g.opp > 50 ? 'dn' : 'eq'][i]++;
    if (x.n >= 10) S.cas[x.castle ? x.castle <= 10 ? 'early' : 'late' : 'no'][i]++;
    const o = S.open[g.me + g.open] ??= { me: g.me, name: g.open, r: [0, 0, 0], adv: 0, na: 0 }; o.r[i]++; if (x.adv10 != null) { o.adv += Math.max(-1000, Math.min(1000, x.adv10)); o.na++; }
    if (g.res === 'L') { S.how[g.how] = (S.how[g.how] || 0) + 1; if (x.left != null && g.tc === '600') left.push(x.left); }
  }
  S.acc = na ? acc / na : null; S.fast = timed ? fast / timed : null; S.left = left.length ? left.reduce((a, b) => a + b) / left.length : null; S.per = (S.bl + S.ms) / n; S.blper = S.bl / n;
  return S;
}
const errs = gs => gs.flatMap(g => g.x.err.filter(e => e.l > 1).map(e => ({ g, e })));

/* ---------- Biểu đồ ---------- */
const obs = new ResizeObserver(es => es.forEach(e => e.target._draw?.()));
function chart(el, draw) { el._draw = () => { if (el.clientWidth) draw(el, el.clientWidth); }; obs.observe(el); el._draw(); }
function tip(e, html) { const t = $('tip'); if (!html) { t.hidden = true; return; } t.innerHTML = html; t.hidden = false; t.style.left = Math.min(innerWidth - t.offsetWidth - 8, Math.max(8, e.clientX - t.offsetWidth / 2)) + 'px'; t.style.top = Math.max(4, e.clientY - t.offsetHeight - 14) + 'px'; }
function lineChart(el, gs, val, { fmt, dots }) {
  const pts = gs.map((g, i) => ({ g, i, v: val(g) })).filter(p => p.v != null && !isNaN(p.v));
  chart(el, (el, w) => {
    if (pts.length < 2) { el.innerHTML = '<text x="0" y="20">Chưa đủ ván để vẽ.</text>'; return; }
    const h = 190, l = 38, r = 46, vs = pts.map(p => p.v), pad = (Math.max(...vs) - Math.min(...vs)) * .12 || 5, lo = Math.min(...vs) - pad, hi = Math.max(...vs) + pad;
    const X = i => l + (w - l - r) * i / (gs.length - 1), Y = v => 10 + (h - 34) * (1 - (v - lo) / (hi - lo));
    const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500].find(s => (hi - lo) / s <= 4.5), ticks = []; for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) ticks.push(t);
    const k = dots ? Math.min(5, pts.length) : 1, avg = pts.map((p, j) => { const a = pts.slice(Math.max(0, j - k + 1), j + 1); return a.reduce((s, q) => s + q.v, 0) / a.length; });
    const end = avg[avg.length - 1];
    el.setAttribute('viewBox', `0 0 ${w} ${h}`); el.style.height = h + 'px';
    el.innerHTML = ticks.map(t => `<line x1="${l}" x2="${w - r}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--line)"/><text x="${l - 8}" y="${Y(t) + 4}" text-anchor="end">${t}</text>`).join('')
      + (dots && pts.length <= 120 ? pts.map(p => `<circle cx="${X(p.i)}" cy="${Y(p.v)}" r="4" fill="var(--vio)" opacity=".35"/>`).join('') : '')
      + `<path fill="none" stroke="var(--vio)" stroke-width="2" stroke-linejoin="round" d="M${pts.map((p, j) => X(p.i) + ' ' + Y(avg[j])).join('L')}"/><circle cx="${X(pts[pts.length - 1].i)}" cy="${Y(end)}" r="4.5" fill="var(--vio)" stroke="var(--bg)" stroke-width="2"/><text x="${X(pts[pts.length - 1].i) + 9}" y="${Y(end) + 4}" style="fill:var(--ink);font-weight:600">${fmt(end)}</text>`
      + `<text x="${l}" y="${h - 4}">${day(gs[0].end)}</text><text x="${w - r}" y="${h - 4}" text-anchor="end">${day(gs[gs.length - 1].end)}</text><line id="" class="x" y1="6" y2="${h - 22}" stroke="var(--mut)" visibility="hidden"/>`;
    const near = e => { const b = el.getBoundingClientRect(); return pts.reduce((a, p) => Math.abs(X(p.i) - (e.clientX - b.left)) < Math.abs(X(a.i) - (e.clientX - b.left)) ? p : a); };
    el.onpointermove = e => { const p = near(e), x = el.querySelector('.x'); x.setAttribute('x1', X(p.i)); x.setAttribute('x2', X(p.i)); x.setAttribute('visibility', 'visible'); tip(e, `<b>${fmt(p.v)}</b> · ${RES[p.g.res]}<br>${day(p.g.end)} với ${esc(p.g.oppName)}`); };
    el.onpointerleave = () => { el.querySelector('.x')?.setAttribute('visibility', 'hidden'); tip(); };
    el.onclick = e => { tip(); location.hash = 'van-' + near(e).g.id; }; el.style.cursor = 'pointer';
  });
}
const wdl = (name, r) => { const n = r[0] + r[1] + r[2]; return `<div class="br"><span>${name}</span><div class="wdl" role="img" aria-label="${r[0]} thắng, ${r[1]} hòa, ${r[2]} thua" data-tip="${r[0]} thắng · ${r[1]} hòa · ${r[2]} thua">${n ? r.map((v, i) => v ? `<i class="${'WDL'[i]}" style="width:${v / n * 100}%"></i>` : '').join('') : ''}</div><b>${n ? Math.round(r[0] / n * 100) + '% / ' + n : '–'}</b></div>`; };
const meter = (name, v, max, txt) => `<div class="br"><span>${name}</span><div class="meter"><i style="width:${max ? v / max * 100 : 0}%"></i></div><b>${txt}</b></div>`;
document.addEventListener('pointermove', e => { const t = e.target.closest?.('[data-tip]'); if (t) tip(e, esc(t.dataset.tip)); else if (!e.target.closest?.('svg')) $('tip').hidden = true; });

/* ---------- Tổng quan ---------- */
function headline(S) {
  if (S.thrown.length >= 3 && S.thrown.length / S.won.length >= .35) return `Bạn để tuột ${S.thrown.length} trong ${S.won.length} ván từng có thế thắng`;
  const k = rank(S)[0]; return k ? `Lỗi tốn nhất của bạn: ${KIND[k][0].toLowerCase()}` : 'Chưa có sai lầm lớn nào trong các ván này';
}
const rank = S => Object.keys(KIND).filter(k => S.kinds[k].n).sort((a, b) => S.kinds[b].d - S.kinds[a].d);
const delta = (a, b, lowGood, d = 1) => { if (a == null || b == null || isNaN(b)) return ''; const x = a - b; return Math.abs(x) < .05 ? 'như trước' : `${x > 0 ? 'tăng' : 'giảm'} ${nf(Math.abs(x), d)}, ${(x < 0) === lowGood ? 'tốt lên' : 'kém đi'}`; };
function vOverview() {
  const gs = cur(), S = stats(gs), pg = prev(), Q = pg.length >= Math.max(5, N / 2) ? stats(pg) : null, el = $('v-tong-quan');
  if (!gs.length) { el.innerHTML = '<div class="in band"><h2>Chưa có ván nào</h2><p>Bấm “Thêm ván mới” để nạp ván đấu của bạn.</p></div>'; return; }
  const worst = errs(gs.slice(0, 20)).filter(x => x.e.a > -150).sort((a, b) => b.e.d - a.e.d)[0] || errs(gs)[0];
  const R = rank(S), mx = R[0] ? S.kinds[R[0]].d : 1, pm = Math.max(...Object.values(S.ph).map(p => p[0] ? p[1] / p[0] : 0));
  const op = Object.values(S.open).sort((a, b) => b.r.reduce((x, y) => x + y) - a.r.reduce((x, y) => x + y)).slice(0, 8);
  const old = [...gs].reverse();
  el.innerHTML = `<div class="hero"><div class="in"><div><h2>${headline(S)}</h2>
    <p>Dựa trên ${S.n} ván ${N ? 'gần nhất' : 'đã chơi'}, từ ${day(old[0].end)} đến ${day(gs[0].end)}, chấm bằng Stockfish 18.${Q ? ` So với ${pg.length} ván liền trước.` : ''}</p>
    <div class="figs"><div><b>${nf(S.acc)}%</b><span>độ chính xác trung bình</span><br><i>${Q ? delta(S.acc, Q.acc, false) : ''}</i></div>
    <div><b>${nf(S.per)}</b><span>sai lầm mỗi ván</span><br><i>${Q ? delta(S.per, Q.per, true) : ''}</i></div>
    <div><b>${S.W}–${S.D}–${S.L}</b><span>thắng, hòa, thua</span><br><i>${Q ? `trước đó ${Q.W}–${Q.D}–${Q.L}` : ''}</i></div>
    <div><b>${gs[0].my}</b><span>điểm sau ván mới nhất</span><br><i>${S.n > 1 ? (gs[0].my - old[0].my >= 0 ? 'tăng ' : 'giảm ') + Math.abs(gs[0].my - old[0].my) + ' điểm' : ''}</i></div></div></div>
    ${worst ? `<div><div id="heroB"></div><div class="cap"><span>Sai lầm nặng nhất trong ${Math.min(20, gs.length)} ván gần đây: ${no(worst.e.p)} ${esc(worst.e.mv)} (mũi tên đỏ).${worst.e.b ? ` Nên đi ${esc(worst.e.b)}.` : ''}</span><a class="btn" href="#van-${esc(worst.g.id)}" data-ply="${worst.e.p + 1}">Xem ván</a></div></div>` : ''}</div></div>
  <div class="in"><div class="band"><h2>Sửa theo thứ tự này</h2><p class="mut">Thanh càng dài, loại lỗi đó càng làm bạn mất nhiều cơ hội thắng. Máy tự phân loại nên chỉ mang tính tương đối.</p>
    ${R.slice(0, 5).map(k => `<div class="fix"><div><h3>${KIND[k][0]}</h3><p>${KIND[k][1]}</p></div><div><div class="meter"><i style="width:${S.kinds[k].d / mx * 100}%"></i></div><div class="mt">${S.kinds[k].n} lần, ${nf(S.kinds[k].n / S.n, 2)} mỗi ván${Q ? ` (trước ${nf(Q.kinds[k].n / Q.n, 2)})` : ''}</div></div><a class="btn" href="#luyen-tap" data-kind="${k}">Luyện</a></div>`).join('') || '<p>Không có.</p>'}</div>
  <div class="band two"><div><h2>Độ chính xác</h2><p class="mut">Mỗi chấm là một ván, đường là trung bình 5 ván. Bấm để mở ván.</p><svg id="cA" role="img" aria-label="Độ chính xác từng ván"></svg></div><div><h2>Điểm xếp hạng</h2><p class="mut">Sau mỗi ván trong khoảng đang chọn${cls === 'all' ? ' (gộp nhiều loại cờ)' : ''}.</p><svg id="cR" role="img" aria-label="Điểm xếp hạng"></svg></div></div>
  <div class="band two"><div><h2>Giai đoạn nào yếu</h2><p class="mut">Giá trị mất trung bình mỗi nước, tính bằng tốt.</p><div class="bars">${Object.keys(PH).map(p => { const v = S.ph[p][0] ? S.ph[p][1] / S.ph[p][0] : 0; return meter(PH[p], v, pm, nf(v / 100, 2)); }).join('')}</div><p class="mut" style="margin-top:12px">Sai lầm: ${S.ph.o[2]} ở khai cuộc, ${S.ph.m[2]} ở trung cuộc, ${S.ph.e[2]} ở tàn cuộc.</p></div>
    <div><h2>Dùng thời gian</h2><p>${S.fast != null ? `<b>${Math.round(S.fast * 100)}%</b> sai lầm được đi trong dưới 5 giây.` : 'Không có dữ liệu đồng hồ.'} ${S.left != null ? `Khi thua ván 10 phút, bạn còn trung bình <b>${mmss(S.left)}</b> trên đồng hồ.` : ''}</p><p>Cách thua: ${Object.entries(S.how).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${v} do ${HOW[k] || 'lý do khác'}`).join(', ') || 'không có ván thua'}.</p>${S.thrown.length ? `<p>Ván để tuột gần đây: ${S.thrown.slice(0, 4).map(g => `<a href="#van-${esc(g.id)}">${esc(g.oppName)}</a>`).join(', ')}.</p>` : ''}</div></div>
  <div class="band"><h2>Kết quả theo tình huống</h2><div class="leg"><span><i class="W"></i>Thắng</span><span><i class="D"></i>Hòa</span><span><i class="L"></i>Thua</span><span>Số bên phải: tỉ lệ thắng / số ván</span></div><div class="two"><div class="bars">${wdl('Cầm Trắng', S.color.w)}${wdl('Cầm Đen', S.color.b)}${wdl('Đối thủ hơn 50+ điểm', S.opp.up)}${wdl('Ngang điểm', S.opp.eq)}${wdl('Đối thủ kém 50+ điểm', S.opp.dn)}</div><div class="bars">${wdl('Nhập thành trong 10 nước', S.cas.early)}${wdl('Nhập thành muộn hơn', S.cas.late)}${wdl('Không nhập thành', S.cas.no)}</div></div></div>
  <div class="band"><h2>Khai cuộc hay gặp</h2><table class="stack"><thead><tr><th>Khai cuộc</th><th>Cầm</th><th class="num">Thắng–hòa–thua</th><th class="num">Thế cờ sau 10 nước</th></tr></thead><tbody>${op.map(o => `<tr><td data-l="Khai cuộc">${esc(o.name)}</td><td data-l="Cầm">${o.me === 'w' ? 'Trắng' : 'Đen'}</td><td class="num" data-l="T–H–B">${o.r.join('–')}</td><td class="num" data-l="Sau 10 nước">${o.na ? evText(o.adv / o.na) : '–'}</td></tr>`).join('')}</tbody></table><p class="mut" style="margin-top:8px">Số dương là bạn đang hơn, tính bằng tốt.</p></div></div>`;
  if (worst) { const c = fenAt(worst.g, worst.e.p), fen = c.fen(), m = c.move(worst.e.mv); new Board($('heroB'), { flip: worst.g.me === 'b' }).set(fen, { arrows: [[worst.g.best[worst.e.p], '#0c8577'], [m.from + m.to, '#d2473f']] }); }
  lineChart($('cA'), old, g => g.x.acc, { fmt: v => nf(v, 0) + '%', dots: true });
  lineChart($('cR'), old, g => g.my, { fmt: v => nf(v, 0) });
}

/* ---------- Ván đấu ---------- */
let gf = 'all', shown = 40;
function vGames() {
  const gs = cur().filter(g => gf === 'all' || (gf === 'thrown' ? g.x.maxAdv >= 300 && g.res !== 'W' : g.res === gf));
  $('v-van-dau').innerHTML = `<div class="in band"><h2>Ván đấu</h2><div class="chips" id="gF">${[['all', 'Tất cả'], ['W', 'Thắng'], ['L', 'Thua'], ['D', 'Hòa'], ['thrown', 'Để tuột thế thắng']].map(([k, t]) => `<button data-k="${k}" aria-pressed="${gf === k}">${t}</button>`).join('')}</div><div class="gl">${gs.slice(0, shown).map(g => { const b = g.x.err.filter(e => e.l === 3).length, m = g.x.err.filter(e => e.l === 2).length; return `<a class="g" href="#van-${esc(g.id)}"><span class="tag ${g.res}">${RES[g.res]}</span><span><b>${esc(g.oppName)}</b> <span class="mut">${g.opp}</span><br><span class="mut">${day(g.end)}, cầm ${g.me === 'w' ? 'Trắng' : 'Đen'}, ${HOW[g.how] || ''}</span></span><span class="mut o">${esc(g.open)}</span><span class="num"><b>${nf(g.x.acc)}%</b></span><span class="e mut">${b ? `<span class="lv3">${b} nghiêm trọng</span>` : ''}${b && m ? '<br>' : ''}${m ? `<span class="lv2">${m} sai lầm</span>` : ''}${!b && !m ? 'Không sai lầm' : ''}</span></a>`; }).join('') || '<p>Không có ván nào khớp.</p>'}</div>${gs.length > shown ? '<div class="row"><button id="more" class="ghost2">Xem thêm</button></div>' : ''}</div>`;
  $('gF').onclick = e => { if (e.target.dataset.k) { gf = e.target.dataset.k; shown = 40; vGames(); } };
  if ($('more')) $('more').onclick = () => { shown += 40; vGames(); };
}

/* ---------- Xem lại ván ---------- */
let rv = null, wantPly = null;
function vGame(id) {
  const g = all.find(g => g.id === id), el = $('v-van');
  if (!g) { el.innerHTML = '<div class="in band"><h2>Không tìm thấy ván này</h2><p><a href="#van-dau">Về danh sách ván</a></p></div>'; return; }
  const san = g.san.split(' '), c = new Chess(), fens = [c.fen()], mvs = [];
  for (const s of san) { mvs.push(c.move(s)); fens.push(c.fen()); }
  const first = g.x.err.find(e => e.l > 1);
  rv = { g, san, fens, mvs, i: Math.min(san.length, wantPly ?? (first ? first.p + 1 : 0)), live: false }; wantPly = null;
  const nm = w => w === g.me ? `<b>${USER}</b> ${g.my}` : `<b>${esc(g.oppName)}</b> ${g.opp}`, top = g.me === 'w' ? 'b' : 'w';
  el.innerHTML = `<div class="in play"><div><div class="pl"><span>${nm(top)}</span><span id="ckT"></span></div><div class="bd"><div class="ev ${g.me === 'b' ? 'flip' : ''}"><i id="evI"></i></div><div id="rB"></div></div><div class="pl"><span>${nm(g.me)}</span><span id="ckB"></span></div>
    <div class="ctl"><button class="ghost2" data-go="0" aria-label="Về đầu ván">Đầu</button><button class="ghost2" data-go="-" aria-label="Nước trước">Lùi</button><button class="ghost2" data-go="+" aria-label="Nước sau">Tiến</button><button data-go="!">Lỗi kế</button></div></div>
    <div><h2>${RES[g.res]} ${g.how ? 'do ' + (HOW[g.how] || 'lý do khác') : ''}</h2><p class="mut">${day(g.end)}, ${esc(g.open)}. Độ chính xác của bạn ${nf(g.x.acc)}%. <a href="${/^https:\/\/www\.chess\.com\//.test(g.url) ? esc(g.url) : '#van-dau'}" target="_blank" rel="noopener">Mở trên chess.com</a></p>
    <svg id="rC" role="img" aria-label="Đánh giá thế cờ qua từng nước"></svg><div class="note" id="rN" aria-live="polite"></div><div class="mv" id="rM">${san.map((s, i) => { const e = g.x.err.find(e => e.p === i); return (i % 2 ? '' : `<span>${i / 2 + 1}.</span>`) + `<button data-i="${i + 1}" class="${e ? 'lv' + e.l : ''}">${esc(s)}${e ? ['', '?!', '?', '??'][e.l] : ''}</button>`; }).join('')}</div></div></div>`;
  rv.board = new Board($('rB'), { flip: g.me === 'b' });
  el.onclick = e => {
    const go = e.target.closest('[data-go]')?.dataset.go, i = e.target.closest('[data-i]')?.dataset.i;
    if (i) step(+i); else if (go === '0') step(0); else if (go === '-') step(rv.i - 1); else if (go === '+') step(rv.i + 1);
    else if (go === '!') { const n = g.x.err.find(e => e.l > 1 && e.p + 1 > rv.i) || g.x.err.find(e => e.l > 1); if (n) step(n.p + 1); }
  };
  const evs = [20, ...g.ev];
  chart($('rC'), (s, w) => {
    const h = 110, X = i => i / (evs.length - 1) * w, Y = v => h * (1 - winPct(g.me === 'w' ? v : -v) / 100);
    s.setAttribute('viewBox', `0 0 ${w} ${h}`); s.style.height = h + 'px'; s.style.cursor = 'pointer';
    s.innerHTML = `<rect width="${w}" height="${h}" fill="var(--soft)"/><path fill="var(--lil)" d="M0 ${h}L${evs.map((v, i) => X(i) + ' ' + Y(v)).join('L')}L${w} ${h}Z"/><line x2="${w}" y1="${h / 2}" y2="${h / 2}" stroke="var(--mut)" stroke-dasharray="3 4"/>${g.x.err.filter(e => e.l > 1).map(e => `<circle cx="${X(e.p + 1)}" cy="${Y(evs[e.p + 1])}" r="5" fill="var(--l${e.l})" stroke="var(--bg)" stroke-width="2"/>`).join('')}<line id="rX" y2="${h}" stroke="var(--ink)" stroke-width="2" x1="${X(rv.i)}" x2="${X(rv.i)}"/>`;
    const at = e => Math.max(0, Math.min(evs.length - 1, Math.round((e.clientX - s.getBoundingClientRect().left) / w * (evs.length - 1))));
    s.onclick = e => step(at(e)); s.onpointermove = e => { const i = at(e); tip(e, i ? `${no(i - 1)} ${esc(san[i - 1])}: ${evText(evs[i])}` : 'Đầu ván'); }; s.onpointerleave = () => tip(); rv.X = X;
  });
  step(rv.i);
}
function step(i) {
  const { g, san, fens, mvs } = rv; i = rv.i = Math.max(0, Math.min(san.length, i));
  const m = mvs[i - 1], e = g.x.err.find(e => e.p === i - 1), ev = i ? g.ev[i - 1] : 20, nb = g.best[i], bad = e && e.l > 1;
  // Với một sai lầm: hiện thế TRƯỚC nước đi, để thấy nước đã đi (đỏ) và nước nên đi (xanh)
  if (bad && !rv.after) rv.board.set(fens[i - 1], { arrows: [[g.best[i - 1], '#0c8577'], [m.from + m.to, '#d2473f']] });
  else rv.board.set(fens[i], { hl: m ? [m.from, m.to] : [], arrows: bad && nb ? [[nb, '#d2473f']] : [] });
  $('evI').style.height = winPct(ev) + '%'; $('rX')?.setAttribute('x1', rv.X(i)); $('rX')?.setAttribute('x2', rv.X(i));
  const ck = w => { for (let j = i - 1; j >= 0; j--) if ((j % 2 === 0) === (w === 'w')) return g.clk[j]; return +g.tc.split('+')[0] || null; };
  $('ckB').textContent = g.clk.length ? mmss(ck(g.me)) : ''; $('ckT').textContent = g.clk.length ? mmss(ck(g.me === 'w' ? 'b' : 'w')) : '';
  let cb = null, bs = ''; if (i && !e && g.best[i - 1]) { cb = new Chess(fens[i - 1]); bs = uciMove(cb, g.best[i - 1])?.san || ''; }
  $('rN').innerHTML = !i ? '<p>Đầu ván. Bấm Tiến, hoặc Lỗi kế để nhảy tới sai lầm.</p>' : `<h3>${no(i - 1)} ${esc(m.san)} <span class="${e ? 'lv' + e.l : 'mut'}">${e ? LV[e.l] : m.color === g.me ? bs === m.san ? 'Nước tốt nhất' : 'Ổn' : 'Đối phương đi'}</span></h3>`
    + (e ? `<p>${e.l > 1 ? KIND[e.k][0] + '. ' : ''}Đánh giá cho bạn từ ${evText(e.a)} xuống ${evText(e.z)}${e.t != null ? `, sau ${e.t} giây suy nghĩ` : ''}.${e.r ? ` Đối phương có thể đáp ${esc(e.r)}.` : ''}${e.b ? ` Nên đi <b>${esc(e.b)}</b>.` : ''}</p>` : `<p>Đánh giá ${evText(ev)} (dương là Trắng hơn).${bs && bs !== m.san ? ` Máy chọn ${esc(bs)}.` : ''}</p>`)
    + `<div class="row">${bad ? `<button class="ghost2" id="nA">${rv.after ? 'Xem trước nước đi' : 'Xem sau nước đi'}</button>` : ''}<button class="ghost2" id="nE">Tính sâu thế này</button>${sample ? '<button class="ghost2" id="nC">Nhờ HLV giải thích</button>' : ''}</div><p id="nO" style="white-space:pre-wrap;margin-top:10px" hidden></p>`;
  if ($('nA')) $('nA').onclick = () => { rv.after = !rv.after; step(i); };
  const out = t => { const o = $('nO'); if (rv.i === i && o) { o.hidden = false; o.textContent = t; } };
  if ($('nE')) $('nE').onclick = async () => {
    const fen = fens[i], show = r => { const c = new Chess(fen), l = []; for (const u of r.pv.slice(0, 8)) { const x = uciMove(c, u); if (!x) break; l.push(x.san); } out(`Sau ${no(i - 1)} ${m.san}: ${evText(r.cp)}, độ sâu ${r.depth}\n${l.join(' ')}`); };
    if (new Chess(fen).isGameOver()) return out('Ván đã kết thúc ở thế này.');
    out('Đang mở máy cờ…'); try { let t = 0; const r = await engine.go(fen, 2500000, r => { if (Date.now() - t > 250) { t = Date.now(); if (rv.i === i && rv.g === g) show(r); } }); if (rv.g === g) show(r); } catch (x) { out(x.message); }
  };
  if ($('nC')) $('nC').onclick = async ev => {
    ev.target.disabled = true; out('HLV đang xem thế cờ…');
    try {
      const pv = (k) => { const c = new Chess(fens[k]), l = []; for (let j = k; j < Math.min(k + 1, g.best.length); j++) { const x = g.best[j] && uciMove(c, g.best[j]); if (x) l.push(x.san); } return l.join(' '); };
      const r1 = await engine.go(fens[i - 1], 600000).catch(() => null), line = r => { if (!r) return ''; const c = new Chess(fens[i - 1]), l = []; for (const u of r.pv.slice(0, 7)) { const x = uciMove(c, u); if (!x) break; l.push(x.san); } return l.join(' '); };
      const over = new Chess(fens[i]).isGameOver(), r2 = over ? null : await engine.go(fens[i], 600000).catch(() => null), l2 = []; if (r2) { const c = new Chess(fens[i]); for (const u of r2.pv.slice(0, 7)) { const x = uciMove(c, u); if (!x) break; l2.push(x.san); } }
      await sample(`Bạn là huấn luyện viên cờ vua, giải thích cho người chơi khoảng ${g.my} điểm chess.com bằng tiếng Việt, xưng "mình", gọi "bạn". Người chơi cầm ${g.me === 'w' ? 'Trắng' : 'Đen'}.
Thế cờ TRƯỚC nước đi (FEN): ${fens[i - 1]}
Bàn cờ:\n${new Chess(fens[i - 1]).ascii()}
Nước đã đi (${m.color === g.me ? 'của người chơi' : 'của đối phương'}): ${m.san}. Đánh giá sau nước này (centipawn, dương là Trắng hơn): ${ev2(g.ev[i - 1])}; trước đó ${ev2(i > 1 ? g.ev[i - 2] : 20)}.
Biến máy đề nghị thay cho nước này: ${line(r1) || pv(i - 1)}
Biến máy tính tiếp sau nước đã đi: ${l2.join(' ') || 'không có'}
Chỉ dựa vào các biến máy ở trên, đừng tự bịa biến khác. Giải thích trong 3 đến 5 câu ngắn, văn bản thường không markdown: ý chính của nước đã đi, vì sao tốt hoặc sai (nêu rõ quân nào, ô nào), nước tốt hơn làm được gì, và một câu hỏi tự kiểm tra để lần sau tránh. Giữ ký hiệu nước đi kiểu Nf3.`, { onText: ({ text }) => out(text) }).then(r => out(r.text));
    } catch (x) { out(aiErr(x)); }
    ev.target.disabled = false;
  };
  const b = $('rM').querySelector('[aria-current]'); b?.removeAttribute('aria-current'); const nbt = $('rM').querySelector(`[data-i="${i}"]`); if (nbt) { nbt.setAttribute('aria-current', 'true'); const M = $('rM'); if (nbt.offsetTop < M.scrollTop || nbt.offsetTop > M.scrollTop + M.clientHeight - 40) M.scrollTop = nbt.offsetTop - 90; }
  rv.after = false;
}
const ev2 = evText;
const aiErr = x => x?.code === 'rate_limited' ? 'Bạn đã dùng hết lượt hỏi AI lúc này. Hãy thử lại sau ít phút.' : x?.code === 'not_granted' ? 'Bạn chưa cho phép trang này hỏi Claude. Bấm lại và chọn cho phép để dùng HLV AI.' : 'HLV chưa trả lời được. Hãy bấm thử lại.';
addEventListener('keydown', e => { if ($('v-van').hidden || !rv || /TEXTAREA|INPUT/.test(e.target.tagName) || $('dlg').open) return; if (e.key === 'ArrowLeft') { e.preventDefault(); step(rv.i - 1); } if (e.key === 'ArrowRight') { e.preventDefault(); step(rv.i + 1); } });

/* ---------- Luyện tập ---------- */
let pk = 'all', pz = null, skip = [];
const key = x => x.g.id + '_' + x.e.p;
const puzzles = () => errs(cur()).filter(x => x.e.a > -300 && x.e.b && (pk === 'all' || x.e.k === pk));
function vPractice(next) {
  const list = puzzles(), done = list.filter(x => prog[key(x)] === 1).length, el = $('v-luyen-tap');
  if (next || !pz || !list.some(x => key(x) === key(pz))) { const todo = list.filter(x => prog[key(x)] !== 1); pz = todo.find(x => !skip.includes(key(x))) || (skip = [], todo[0]) || null; }
  const S = stats(cur());
  el.innerHTML = `<div class="in"><div class="chips" id="pK" style="margin-top:20px"><button data-k="all" aria-pressed="${pk === 'all'}">Mọi loại</button>${rank(S).map(k => `<button data-k="${k}" aria-pressed="${pk === k}">${KIND[k][0]}</button>`).join('')}</div><div class="play" style="padding-top:8px">${pz ? `<div id="pB"></div>` : ''}<div><h2>${pz ? 'Tìm nước tốt hơn' : list.length ? 'Bạn đã giải hết' : 'Không có bài nào'}</h2>
    <p class="mut">Đã giải ${done} trên ${list.length} thế, lấy từ chính sai lầm của bạn trong các ván đang chọn.</p><div class="meter" style="margin-bottom:16px"><i style="width:${list.length ? done / list.length * 100 : 0}%"></i></div>
    ${pz ? `<p>Ván với <b>${esc(pz.g.oppName)}</b> ngày ${day(pz.g.end)}, nước ${no(pz.e.p)} Bạn cầm ${pz.g.me === 'w' ? 'Trắng' : 'Đen'} và đã đi <b>${esc(pz.e.mv)}</b>.</p><div class="note" id="pN" aria-live="polite"><p>Bấm hoặc kéo quân để đi nước của bạn.</p></div><div class="row"><button class="ghost2" id="pH">Gợi ý</button><button class="ghost2" id="pS">Xem đáp án</button><button id="pX">Bài khác</button><a class="btn ghost2" href="#van-${esc(pz.g.id)}" data-ply="${pz.e.p + 1}">Mở ván</a></div>` : `<p>${list.length ? 'Chọn loại lỗi khác, hoặc tăng số ván ở trên để có thêm bài.' : 'Chọn loại lỗi khác hoặc nhiều ván hơn.'}</p>${done ? '<div class="row"><button id="pR">Luyện lại từ đầu</button></div>' : ''}`}</div></div></div>`;
  $('pK').onclick = e => { if (e.target.dataset.k) { pk = e.target.dataset.k; pz = null; skip = []; vPractice(); } };
  if ($('pR')) $('pR').onclick = () => { for (const x of list) delete prog[key(x)]; saveProg(); vPractice(true); };
  if (!pz) return;
  const Z = pz, fen = fenAt(Z.g, Z.e.p).fen(), best = Z.g.best[Z.e.p], say = h => { if (pz === Z && $('pN')) $('pN').innerHTML = h; }; let ended = false, failed = false, busy = false;
  const finish = ok => { ended = true; prog[key(Z)] = ok && !failed ? 1 : 0; saveProg(); $('pX').textContent = 'Bài tiếp theo'; };
  const B = new Board($('pB'), {
    flip: Z.g.me === 'b', onMove: async u => {
      if (ended || busy) return B.set(B.fen, { hl: B.hl, arrows: B.arrows });
      const c = new Chess(fen), m = uciMove(c, u); B.set(c.fen(), { hl: [m.from, m.to] });
      const back = () => setTimeout(() => { if (pz === Z && !ended) B.set(fen); }, 1100);
      if (u === best || c.isCheckmate()) { finish(true); return say(`<h3>Đúng rồi, ${esc(m.san)}</h3><p>${failed ? 'Bài này sẽ quay lại vì bạn chưa tìm ra ngay lần đầu. ' : ''}${KIND[Z.e.k][1]}</p>`); }
      if (m.san === Z.e.mv) { failed = true; say(`<h3>Đó là nước bạn đã đi trong ván</h3><p>${Z.e.r ? `Đối phương đáp ${esc(Z.e.r)}. ` : ''}Thử nước khác.</p>`); return back(); }
      busy = true; say('<p>Máy đang kiểm tra nước này…</p>');
      try {
        const r = c.isGameOver() ? { cp: 0, pv: [] } : await engine.go(c.fen(), 300000), s = Z.g.me === 'w' ? 1 : -1, loss = winPct(Z.e.a) - winPct(r.cp * s); busy = false; if (pz !== Z) return;
        if (loss <= 6) { finish(true); say(`<h3>${esc(m.san)} cũng tốt</h3><p>Máy đánh giá cho bạn ${evText(r.cp * s)}. Nước máy chọn là ${esc(Z.e.b)}.</p>`); }
        else { failed = true; const d = new Chess(c.fen()), x = r.pv[0] && uciMove(d, r.pv[0]); say(`<h3>Chưa đúng</h3><p>Sau ${esc(m.san)}, ${x ? `đối phương có ${esc(x.san)}` : 'thế cờ kém đi'} và đánh giá cho bạn là ${evText(r.cp * s)}. Thử lại.</p>`); back(); }
      } catch (x) { busy = false; say(`<p>${esc(x.message)}</p>`); back(); }
    }
  });
  B.set(fen);
  $('pH').onclick = () => { failed = true; if (!ended) { B.set(fen, { hl: [best.slice(0, 2)] }); say('<p>Quân cần đi đang được tô sáng.</p>'); } };
  $('pS').onclick = () => { failed = true; if (!ended) finish(false); B.set(fen, { arrows: [[best, '#0c8577']] }); say(`<h3>Đáp án: ${esc(Z.e.b)}</h3><p>${KIND[Z.e.k][1]} Bài này sẽ quay lại để bạn thử lần nữa.</p>`); };
  $('pX').onclick = () => { if (prog[key(Z)] !== 1) skip.push(key(Z)); vPractice(true); };
}
let pt; function saveProg() { try { localStorage.setItem('co-tap', JSON.stringify(prog)); } catch {} clearTimeout(pt); pt = setTimeout(() => db?.doc('prog/puzzles').set({ done: prog }).catch(() => {}), 800); }

/* ---------- HLV AI ---------- */
function brief(gs) {
  const S = stats(gs), i = gs.length ? all.filter(g => cls === 'all' || g.cls === cls).indexOf(gs[gs.length - 1]) + 1 : 0, before = pool().slice(i, i + gs.length), Q = before.length >= 5 ? stats(before) : null;
  const sum = S => ({ so_van: S.n, thang_hoa_thua: [S.W, S.D, S.L], do_chinh_xac: +nf(S.acc).replace(',', '.'), sai_lam_nghiem_trong_moi_van: +S.blper.toFixed(2), sai_lam_moi_van: +S.per.toFixed(2), theo_loai: Object.fromEntries(Object.entries(S.kinds).filter(([, v]) => v.n).map(([k, v]) => [k, v.n])), mat_tot_moi_nuoc: Object.fromEntries(Object.keys(PH).map(p => [PH[p], S.ph[p][0] ? +(S.ph[p][1] / S.ph[p][0] / 100).toFixed(2) : null])), sai_lam_theo_giai_doan: { khai: S.ph.o[2], trung: S.ph.m[2], tan: S.ph.e[2] }, tung_co_the_thang: S.won.length, de_tuot: S.thrown.length, ti_le_sai_duoi_5_giay: S.fast && +S.fast.toFixed(2), giay_con_lai_khi_thua_van_10_phut: S.left && Math.round(S.left), cam_trang: S.color.w, cam_den: S.color.b, nhap_thanh_som_muon_khong: [S.cas.early, S.cas.late, S.cas.no], cach_thua: S.how });
  const worst = errs(gs).filter(x => x.e.a > -300).sort((a, b) => b.e.d - a.e.d).slice(0, 24).map(({ g, e }) => ({ ref: g.id + ':' + e.p, ngay: day(g.end), nuoc: no(e.p), da_di: e.mv, nen_di: e.b, doi_phuong_dap: e.r, loai: e.k, giai_doan: PH[e.ph], danh_gia: evText(e.a) + ' -> ' + evText(e.z), giay_nghi: e.t, ket_qua: RES[g.res], fen: fenAt(g, e.p).fen() }));
  return { diem_hien_tai: gs[0]?.my, ky_nay: sum(S), ky_truoc: Q && sum(Q), y_nghia_loai: Object.fromEntries(Object.entries(KIND).map(([k, v]) => [k, v[0]])), khai_cuoc: Object.values(S.open).sort((a, b) => b.r.reduce((x, y) => x + y) - a.r.reduce((x, y) => x + y)).slice(0, 6).map(o => ({ ten: o.name, cam: o.me === 'w' ? 'Trắng' : 'Đen', thang_hoa_thua: o.r, danh_gia_sau_10_nuoc: o.na ? evText(o.adv / o.na) : null })), sai_lam_nang_nhat: worst };
}
let busyC = false;
function vCoach(msg) {
  const el = $('coach'), r = coach?.r, nnew = coach ? pool().filter(g => g.end > coach.last).length : 0, n = cur().length;
  const link = ref => { const [id, p] = String(ref).split(':'), g = all.find(g => g.id === id), e = g?.x.err.find(e => e.p === +p); return e ? `<li><a href="#van-${esc(id)}" data-ply="${+p + 1}">${day(g.end)}, ${no(+p)} ${esc(e.mv)}</a>${e.b ? `, nên đi ${esc(e.b)}` : ''}</li>` : ''; };
  const btn = `<div class="row"><button id="cGo" ${!sample || busyC || !n ? 'disabled' : ''}>${r ? 'Phân tích lại' : 'Phân tích'} ${n} ván ${N ? 'gần nhất' : ''}</button></div>${msg ? `<p class="${busyC ? 'mut' : 'bad'}" id="cM" style="margin-top:10px">${esc(msg)}</p>` : ''}${!sample ? `<p class="mut" style="margin-top:8px">${NO_AI}</p>` : ''}`;
  el.innerHTML = r ? `<p class="mut">Phân tích ngày ${day(coach.at / 1000)} từ ${coach.n} ván.${nnew ? ` <b>Có ${nnew} ván mới từ lần đó.</b>` : ''}</p><p class="lead">${esc(r.ket_luan)}</p><p>${esc(r.tien_bo)}</p>
    <div class="pri">${(r.uu_tien || []).map(u => `<div><h3>${esc(u.tieu_de)}</h3><p>${esc(u.vi_sao)}</p><p><b>Cách sửa:</b> ${esc(u.cach_sua)}</p><ul>${(u.vi_du || []).map(link).join('')}</ul>${KIND[u.loai] ? `<a class="btn ghost2" href="#luyen-tap" data-kind="${esc(u.loai)}">Luyện lỗi này</a>` : ''}</div>`).join('')}</div>
    <div class="two"><div><h2>Điểm mạnh</h2><ul class="pl2">${(r.diem_manh || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul></div><div><h2>Kế hoạch tuần này</h2><ul class="pl2">${(r.ke_hoach || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul><p><b>Mục tiêu:</b> ${esc(r.muc_tieu)}</p></div></div>${btn}`
    : `<p class="lead">HLV đọc các ván của bạn và nói rõ cần sửa gì trước</p><p>Bạn sẽ nhận ba ưu tiên kèm ví dụ từ chính ván của mình, điểm mạnh và kế hoạch một tuần.</p>${btn}`;
  if ($('cGo')) $('cGo').onclick = runCoach;
}
async function runCoach() {
  const gs = cur(); busyC = true; vCoach('HLV đang đọc các ván của bạn, thường mất dưới một phút…');
  try {
    const r = await sample.json(`Bạn là huấn luyện viên cờ vua thẳng thắn và cụ thể. Phân tích người chơi chess.com dưới đây và chỉ rõ nên cải thiện gì trước, dựa trên các ván GẦN NHẤT. Viết tiếng Việt đơn giản, xưng "mình", gọi "bạn", không dùng markdown. Số liệu do Stockfish chấm. Mỗi nhận định phải dựa vào số liệu hoặc ví dụ có trong dữ liệu, không bịa. Khi cỡ mẫu nhỏ, nói vừa phải. So ky_nay với ky_truoc để nói tiến bộ hay thụt lùi. Cách sửa phải là việc làm được, hợp trình độ. Không viết tên mã loại lỗi hay tên trường dữ liệu trong câu chữ.
Trả về đúng một JSON:
{"ket_luan":"một câu dưới 22 từ, nêu vấn đề lớn nhất","tien_bo":"1-2 câu so với kỳ trước, có số","uu_tien":[đúng 3 mục {"tieu_de":"dưới 8 từ","vi_sao":"2-3 câu có số liệu","cach_sua":"1-2 câu","loai":"một mã trong y_nghia_loai hợp nhất","vi_du":["2-3 giá trị ref lấy từ sai_lam_nang_nhat"]}],"diem_manh":["2-3 câu có số liệu"],"ke_hoach":["4-5 việc cụ thể trong tuần, ghi số lượng"],"muc_tieu":"một mục tiêu đo được cho 20 ván tới"}
Dữ liệu:\n${JSON.stringify(brief(gs))}`);
    if (!r?.ket_luan || !Array.isArray(r.uu_tien)) throw {};
    coach = { r, at: Date.now(), n: gs.length, last: gs[0].end }; busyC = false; vCoach();
    db?.doc('coach/latest').set(coach).catch(() => {});
  } catch (x) { busyC = false; vCoach(aiErr(x)); }
}
const chat = [];
$('sug').innerHTML = ['Vì sao tôi để tuột thế thắng?', 'Tôi nên chơi khai cuộc nào?', '15 phút mỗi ngày thì tập gì?'].map(t => `<button type="button">${t}</button>`).join('');
$('sug').onclick = e => { if (e.target.tagName === 'BUTTON') { $('q').value = e.target.textContent; ask(); } };
$('askF').onsubmit = e => { e.preventDefault(); ask(); }; $('q').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); ask(); } };
async function ask() {
  const q = $('q').value.trim(); if (!q || $('askB').disabled) return;
  const add = (c, t) => { const d = document.createElement('div'); d.className = c; d.textContent = t; $('chat').append(d); return d; };
  if (!sample) { add('a', '').innerHTML = NO_AI; return; }
  $('q').value = ''; add('u', q); const d = add('a', 'Đang nghĩ…'); $('askB').disabled = true;
  try {
    const sys = `Bạn là huấn luyện viên cờ vua của người chơi này. Trả lời bằng tiếng Việt đơn giản, xưng "mình", gọi "bạn", văn bản thường không markdown, dưới 150 từ, dựa trên dữ liệu ván đấu dưới đây; nếu dữ liệu không trả lời được thì nói rõ. Không bịa biến cờ. Không viết tên trường dữ liệu hay mã loại lỗi.\nDữ liệu: ${JSON.stringify(brief(cur()))}`;
    const r = await sample([{ role: 'user', content: sys + '\n\nCâu hỏi: ' + (chat[0]?.content ?? q) }, ...chat.slice(1), ...(chat.length ? [{ role: 'user', content: q }] : [])], { cache: false, onText: ({ text }) => { d.textContent = text; } });
    d.textContent = r.text; chat.push({ role: 'user', content: q }, { role: 'assistant', content: r.text }); if (chat.length > 12) chat.splice(0, 2);
  } catch (x) { d.textContent = aiErr(x); $('q').value ||= q; }
  $('askB').disabled = false;
}

/* ---------- Thêm ván ---------- */
$('sync').onclick = () => { if (LOCAL) return autoSync(true); const d = new Date(); $('apiL').href = `https://api.chess.com/pub/player/${USER.toLowerCase()}/games/${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`; $('dlgE').textContent = ''; $('dlg').showModal(); };
$('file').onchange = async e => { const f = e.target.files[0]; if (f) $('paste').value = await f.text(); };
function parseGames(t) {
  t = t.trim(); const a = t.indexOf('{"'), pgn = t.startsWith('[');
  if (!pgn || t.startsWith('[{')) { const j = JSON.parse(t.startsWith('[{') ? t : t.slice(Math.max(0, a))); return Array.isArray(j) ? j : j.games || [j]; }
  return t.split(/\n(?=\[Event )/).map(p => {
    const h = k => (p.match(new RegExp('\\[' + k + ' "([^"]*)"\\]')) || [])[1] || '', r = h('Result'), T = h('Termination').toLowerCase(), tc = h('TimeControl') || '0', s = +tc.split('+')[0] + 40 * (+tc.split('+')[1] || 0);
    const lose = /checkmate/.test(T) ? 'checkmated' : /time/.test(T) ? 'timeout' : /abandon/.test(T) ? 'abandoned' : 'resigned', draw = /stalemate/.test(T) ? 'stalemate' : /repetition/.test(T) ? 'repetition' : /insufficient/.test(T) ? 'insufficient' : 'agreed';
    const pl = c => ({ username: h(c), rating: +h(c + 'Elo') || 0, result: r === '1/2-1/2' ? draw : (r === '1-0') === (c === 'White') ? 'win' : lose });
    const end = Date.parse((h('EndDate') || h('UTCDate') || h('Date')).replace(/\./g, '-') + 'T' + (h('EndTime') || h('UTCTime') || '00:00:00').slice(0, 8) + 'Z') / 1000;
    return { pgn: p, url: h('Link') || 'pgn/' + end, end_time: end || Date.now() / 1000, rules: 'chess', rated: true, time_control: tc, time_class: s < 180 ? 'bullet' : s < 600 ? 'blitz' : 'rapid', eco: h('ECOUrl'), white: pl('White'), black: pl('Black') };
  });
}
let stop = false; $('barX').onclick = () => { stop = true; };
const kk = g => g.oppName.toLowerCase() + '|' + g.san;
const freshOf = gs => { const have = new Set(all.flatMap(g => [g.id, kk(g)])); return gs.filter(g => !have.has(g.id) && !have.has(kk(g))).sort((a, b) => a.end - b.end); };
const convert = gs => gs.map(g => { try { return fromChessCom(g, USER); } catch { return null; } }).filter(Boolean);
$('dlgGo').onclick = () => {
  let gs; try { gs = convert(parseGames($('paste').value)); } catch { $('dlgE').textContent = 'Không đọc được dữ liệu. Hãy sao chép toàn bộ trang chess.com rồi dán lại.'; return; }
  if (!gs.length) { $('dlgE').textContent = `Không có ván nào của ${USER} trong dữ liệu này.`; return; }
  const fresh = freshOf(gs); if (!fresh.length) { $('dlgE').textContent = `Cả ${gs.length} ván này đã có trong app.`; return; }
  $('dlg').close(); $('paste').value = ''; $('file').value = ''; addGames(fresh);
};
let adding = false;
async function addGames(fresh) {
  adding = true; stop = false; $('bar').hidden = false; let ok = 0, unsaved = 0;
  try {
    for (const g of fresh) {
      if (stop) break;
      await annotate(g, fen => engine.go(fen, 100000), (i, n) => { $('barT').textContent = `Đang chấm ván ${ok + 1}/${fresh.length}`; $('barP').value = (ok + i / n) / fresh.length; });
      merge([g]); ok++; try { if (!db) throw 0; await db.doc('games/' + g.id).set(g); } catch { unsaved++; }
    }
    $('barT').textContent = `Đã thêm ${ok} ván.` + (unsaved ? ` ${unsaved} ván chưa lưu được và sẽ mất khi đóng trang.` : '');
  } catch (x) { $('barT').textContent = x.message || 'Không chấm được ván.'; }
  adding = false; $('barP').value = 1; if (!unsaved) setTimeout(() => { if (!adding) $('bar').hidden = true; }, 4000); route();
}
// Bản trên máy: tải thẳng từ chess.com, từ tháng của ván mới nhất đã có
async function autoSync(loud) {
  if (adding) return; adding = true;
  const say = (t, keep) => { if (!loud && !keep) return; $('bar').hidden = false; $('barT').textContent = t; $('barP').value = 0; if (!keep) setTimeout(() => { if (!adding) $('bar').hidden = true; }, 4000); };
  try {
    say('Đang tải ván mới từ chess.com…');
    const get = async u => { const r = await fetch(u); if (!r.ok) throw 0; return r.json(); };
    const from = all.length ? new Date(all[0].end * 1000).toISOString().slice(0, 7).replace('-', '/') : '';
    const { archives } = await get(`https://api.chess.com/pub/player/${USER.toLowerCase()}/games/archives`), gs = [];
    for (const u of archives.filter(u => u.slice(-7) >= from)) gs.push(...(await get(u.replace(/^http:/, 'https:'))).games);
    const fresh = freshOf(convert(gs)); adding = false;
    if (fresh.length) await addGames(fresh); else say('Không có ván mới.');
  } catch { adding = false; say('Không tải được từ chess.com. Hãy kiểm tra mạng rồi bấm “Thêm ván mới”.', true); }
}
const okG = g => g && g.id && g.x && Array.isArray(g.ev) && g.san;
function merge(gs) { const m = new Map(all.map(g => [g.id, g])); for (const g of gs) if (okG(g)) m.set(g.id, g); all = [...m.values()].sort((a, b) => b.end - a.end); }

/* ---------- Điều hướng ---------- */
const V = { 'tong-quan': vOverview, hlv: () => vCoach(), 'luyen-tap': () => vPractice(), 'van-dau': vGames };
function filters() {
  $('fN').innerHTML = [[20, '20 ván'], [50, '50 ván'], [100, '100 ván'], [0, 'Tất cả']].map(([n, t]) => `<button data-n="${n}" aria-pressed="${N === n}">${t}</button>`).join('');
  $('fC').innerHTML = [['rapid', 'Cờ nhanh'], ['blitz', 'Cờ chớp'], ['all', 'Mọi loại']].filter(([c]) => c === 'all' || all.some(g => g.cls === c)).map(([c, t]) => `<button data-c="${c}" aria-pressed="${cls === c}">${t}</button>`).join('');
  $('fT').textContent = all.length ? `${pool().length} ván đã chấm, mới nhất ${day(pool()[0]?.end ?? all[0].end)}` : '';
}
$('filters').onclick = e => { const b = e.target.dataset; if (b.n) N = +b.n; else if (b.c) cls = b.c; else return; try { localStorage.setItem('co-loc', JSON.stringify({ N, cls })); } catch {} pz = null; route(); };
document.addEventListener('click', e => { const a = e.target.closest('a[data-ply],a[data-kind]'); if (!a) return; if (a.dataset.ply) wantPly = +a.dataset.ply; if (a.dataset.kind) { pk = a.dataset.kind; pz = null; skip = []; } });
let last = '';
function route() {
  if (!ready) return; const h = location.hash.slice(1) || 'tong-quan', gm = h.startsWith('van-') && h !== 'van-dau', v = gm ? 'van' : V[h] ? h : 'tong-quan';
  for (const s of document.querySelectorAll('main>section')) s.hidden = s.id !== 'v-' + v;
  document.querySelectorAll('nav a').forEach(a => a.getAttribute('href') === '#' + (gm ? 'van-dau' : v) ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  $('filters').hidden = gm; filters(); $('tip').hidden = true;
  if (gm) { if (last !== h || wantPly != null) vGame(h.slice(4)); } else V[v]();
  if (last !== h) scrollTo(0, 0); last = h;
}
addEventListener('hashchange', route);
let ready = false;
(async () => {
  try {
    const r = await fetch('data/games.json'); if (!r.ok) throw 0; const rd = r.body.getReader(), parts = []; let n = 0;
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; $('loadN').textContent = nf(n / 1024, 0) + ' KB'; }
    merge(JSON.parse(await new Blob(parts).text()));
  } catch { $('load').innerHTML = '<p class="bad">Không tải được dữ liệu ván đấu. Hãy tải lại trang.</p>'; }
  try { prog = JSON.parse(localStorage.getItem('co-tap') || '{}'); } catch {}
  if (all.length) $('load').hidden = true; ready = true; route();
  const use = n => window.claude?.use?.(n).catch(() => null) ?? null;
  use('sample')?.then(s => { sample = s; if (s) { if (!$('v-hlv').hidden && !busyC) vCoach(); if (!$('v-van').hidden && rv) step(rv.i); } });
  db = LOCAL ? localDb : await use('db'); if (!db) return;
  db.collection('games').onSnapshot(s => { const had = new Set(all.map(g => g.id)), gs = s.docs.map(d => d.data()).filter(okG); if (gs.some(g => !had.has(g.id))) { merge(gs); $('load').hidden = true; if ($('v-van').hidden && $('v-luyen-tap').hidden) route(); else filters(); } }, () => {});
  db.doc('coach/latest').onSnapshot(s => { if (s.exists && !busyC) { coach = s.data(); if (!$('v-hlv').hidden) vCoach(); } }, () => {});
  db.doc('prog/puzzles').get().then(s => { if (s.exists) prog = { ...s.data().done, ...prog }; }).catch(() => {});
  if (LOCAL) autoSync(false);
})();
window.claude?.hot?.snapshot?.(() => ({ q: $('q').value })); window.claude?.hot?.ready?.(d => { if (d?.q && !$('q').value) $('q').value = d.q; });
