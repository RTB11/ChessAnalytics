// Phần tính toán dùng chung: máy chủ phân tích (node) và trang web đều gọi tệp này.
import { Chess } from './chess.js';

export const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const MATE = 10000; // ev: centipawn theo phía Trắng; chiếu hết trong n nước = ±(10000 - n)
const isMate = e => Math.abs(e) > 9000;
export const winPct = cp => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1000, Math.min(1000, cp)))) - 1);
const moveAcc = d => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * d) - 3.1669));
export const evText = e => isMate(e) ? (e < 0 ? '-' : '') + 'M' + (MATE - Math.abs(e)) : (e > 0 ? '+' : '') + (e / 100).toFixed(1);

// chess.com JSON -> bản ghi gọn, chưa có đánh giá của máy
const HOW = { checkmated: 'mate', resigned: 'resign', timeout: 'time', abandoned: 'abandon', stalemate: 'stalemate', repetition: 'repetition', agreed: 'agreed', insufficient: 'insufficient', '50move': 'fifty', timevsinsufficient: 'timeinsuf' };
export function fromChessCom(g, user) {
  if (g.rules !== 'chess' || !g.pgn) return null;
  const u = user.toLowerCase(), me = g.white.username.toLowerCase() === u ? 'w' : g.black.username.toLowerCase() === u ? 'b' : null;
  if (!me) return null;
  const a = me === 'w' ? g.white : g.black, b = me === 'w' ? g.black : g.white;
  const tag = k => (g.pgn.match(new RegExp('\\[' + k + ' "([^"]*)"\\]')) || [])[1];
  const c = new Chess();
  try { c.loadPgn(g.pgn.replace(/\{[^}]*\}/g, '')); } catch { return null; }
  const san = c.history();
  if (!san.length || (tag('SetUp') === '1')) return null;
  const clk = [...g.pgn.matchAll(/%clk (\d+):(\d+):([\d.]+)/g)].map(m => Math.round(+m[1] * 3600 + +m[2] * 60 + +m[3]));
  const res = a.result === 'win' ? 'W' : b.result === 'win' ? 'L' : 'D';
  return {
    id: String(g.url.split('/').pop()), url: g.url, end: g.end_time, cls: g.time_class, tc: g.time_control, rated: !!g.rated,
    me, my: a.rating, opp: b.rating, oppName: b.username, res, how: HOW[res === 'W' ? b.result : a.result] || 'other',
    eco: tag('ECO') || '', open: opening(tag('ECOUrl') || g.eco || ''), san: san.join(' '), clk: clk.length === san.length ? clk : [],
  };
}
// "…/openings/Queens-Pawn-Opening-Chigorin-Variation-3...Nf6" -> tên họ khai cuộc
export function opening(url) {
  const s = decodeURIComponent(url.split('/').pop() || '').replace(/-?\d+\..*$/, '').replace(/-/g, ' ').replace(/\b(Queen|King|Bishop|Alekhine|Bird|Petrov|Philidor|Owen|Van t Kruij|Scandinavian Defense: King)s (?=[A-Z])/g, "$1's ").trim();
  if (!s) return 'Không rõ';
  const m = s.match(/^(.*?\b(?:Opening|Defense|Game|Gambit|Attack|System|Countergambit)\b)/);
  return m ? m[1] : s;
}
const material = c => { let w = 0, b = 0, big = 0; for (const r of c.board()) for (const p of r) if (p) { p.color === 'w' ? w += VAL[p.type] : b += VAL[p.type]; if (p.type !== 'p') big += VAL[p.type]; } return { w, b, big }; };

// Đổi quân tĩnh: bên đang đi lời bao nhiêu nếu ăn trên ô sq bằng quân rẻ nhất
function see(c, sq) {
  const x = c.moves({ verbose: true }).filter(m => m.to === sq && m.captured).sort((a, b) => VAL[a.piece] - VAL[b.piece])[0];
  if (!x) return 0;
  c.move(x); const v = VAL[x.captured] - see(c, sq); c.undo();
  return Math.max(0, v);
}
export const uciMove = (c, u) => { try { return c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { return null; } };

// Tính độ chính xác và từng sai lầm của người chơi. g cần ev[] (sau mỗi nước) và best[] (nước tốt nhất trước mỗi nước, thêm 1 phần tử cuối)
export function derive(g) {
  const san = g.san.split(' '), c = new Chess(), s = g.me === 'w' ? 1 : -1, base = +(g.tc.split('+')[0]) || 0, inc = +(g.tc.split('+')[1] || 0);
  const accs = [], err = [], ph = { o: [0, 0], m: [0, 0], e: [0, 0] };
  let castle = 0, maxAdv = -1e5, minAdv = 1e5, adv10 = null, spent = 0, n = 0;
  for (let i = 0; i < san.length; i++) {
    const mine = c.turn() === g.me, no = (i >> 1) + 1;
    const phase = no <= 12 ? 'o' : material(c).big <= 26 ? 'e' : 'm';
    const before = (i ? g.ev[i - 1] : 20) * s, after = g.ev[i] * s;
    let bestM = null, bestSan = '';
    if (mine && g.best[i]) { bestM = uciMove(c, g.best[i]); if (bestM) { bestSan = bestM.san; c.undo(); } }
    const matBefore = mine ? material(c) : null;
    const mv = c.move(san[i]);
    if (mine) {
      n++;
      if (mv.isKingsideCastle?.() || mv.isQueensideCastle?.()) castle = no;
      const drop = bestM && bestM.san === mv.san ? 0 : Math.max(0, winPct(before) - winPct(after));
      accs.push(moveAcc(drop));
      ph[phase][0]++; ph[phase][1] += Math.max(0, Math.min(1000, before) - Math.max(-1000, Math.min(1000, after)));
      const prevClk = i >= 2 ? g.clk[i - 2] : base, think = g.clk.length ? Math.max(0, prevClk - g.clk[i] + inc) : null;
      if (think !== null) spent += think;
      if (drop >= 10) {
        const lvl = drop >= 30 ? 3 : drop >= 20 ? 2 : 1;
        let k = 'tactic', reply = '';
        const r = g.best[i + 1] ? uciMove(c, g.best[i + 1]) : null;
        if (r) {
          reply = r.san;
          if (r.captured) {
            const net = VAL[r.captured] - see(c, r.to) - (mv.captured ? VAL[mv.captured] : 0);
            if (net >= 1) k = r.to === mv.to ? 'hungMoved' : 'hungOther';
          }
          c.undo();
        }
        if (c.isStalemate()) k = 'stalemate';
        else if (isMate(after) && after < 0 && !(isMate(before) && before < 0)) k = 'mate';
        else if (!k.startsWith('hung') && isMate(before) && before > 0 && !(isMate(after) && after > 0)) k = 'missedMate';
        else if (k === 'tactic' && bestM?.captured && bestM.san !== mv.san) k = 'missedCapture';
        const d = matBefore[g.me] - matBefore[g.me === 'w' ? 'b' : 'w'];
        err.push({ p: i, l: lvl, k, ph: phase, d: Math.round(drop), mv: mv.san, b: bestSan, r: reply, a: Math.round(before), z: Math.round(after), t: think, m: d });
      }
    }
    const adv = g.ev[i] * s;
    maxAdv = Math.max(maxAdv, adv); minAdv = Math.min(minAdv, adv);
    if (i === 19) adv10 = adv;
  }
  const mean = accs.reduce((a, b) => a + b, 0) / (accs.length || 1), har = accs.length / accs.reduce((a, b) => a + 1 / Math.max(b, 1), 0);
  return { acc: accs.length ? Math.round((mean + har) * 5) / 10 : null, n, err, ph, castle, maxAdv, minAdv, adv10, left: g.clk.length ? g.clk.filter((_, i) => (i % 2 === 0) === (g.me === 'w')).pop() ?? base : null, base, spent };
}

// Gọi máy cho cả ván. go(fen) -> {cp (phía Trắng), best}
export async function annotate(g, go, onStep) {
  const c = new Chess(), san = g.san.split(' '), ev = [], best = [];
  for (let i = 0; i <= san.length; i++) {
    if (c.isGameOver()) { if (i) ev.push(c.isCheckmate() ? (c.turn() === 'w' ? -MATE : MATE) : 0); best.push(''); }
    else { const r = await go(c.fen()); if (i) ev.push(r.cp); best.push(r.best); }
    if (i < san.length) c.move(san[i]);
    onStep?.(i, san.length);
  }
  g.ev = ev; g.best = best; g.x = derive(g);
  return g;
}
// Đọc dòng "info … score …" của Stockfish
export function parseInfo(line, turn) {
  const m = line.match(/ depth (\d+).*? score (cp|mate) (-?\d+)(?!.*bound).* pv (.+)/);
  if (!m) return null;
  let v = +m[3]; if (m[2] === 'mate') v = v > 0 ? MATE - v : -MATE - v;
  return { depth: +m[1], cp: turn === 'w' ? v : -v, pv: m[4].split(' ') };
}
export function fenAt(g, ply) { const c = new Chess(), s = g.san.split(' '); for (let i = 0; i < ply; i++) c.move(s[i]); return c; }
