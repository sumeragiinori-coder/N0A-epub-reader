'use strict';
// ページをめくる動き。
// 紙の角が動いた先と元の角の垂直二等分線が「折れ線」になる。折れ線の手前は今のページ、
// 向こう側は裏返った紙(次のページ)、めくれて空いた所には下のページが見える。
//
// 同じ画面を左右別々に動かすため、見開きでは1画面につき章の表示を2つ使う。
// その予備(spares)は、ページが落ち着いている間に裏で用意しておく。

const spares = new Map(); // unit番号 -> [{ view, ok, ready }]
let spareRun = 0;
let flipping = null;      // { dir, a: [view...], b: [view...] }  a=手前の画面、b=先の画面

const fx = Object.fromEntries(['under', 'cast', 'back', 'shade'].map(n => [n, el('div', { className: 'fx ' + n })]));
fx.fold = el('div', { className: 'fold' });
fx.shade.append(fx.fold);
$('pages').append(fx.under, fx.cast, fx.back, fx.shade);

function wantedSpares() {
  const want = new Map();
  if (!settings.flip || !book || !units[cur.u]) return want;
  const half = spread ? 1 : 0;
  want.set(cur.u, count(cur.u) > 1 ? 1 + 2 * half : half);
  for (const u of [cur.u + 1, cur.u - 1]) if (units[u]) want.set(u, half);
  return want;
}

async function prepareSpares(now) {
  const run = ++spareRun;
  while (!now && (busy || press)) { await sleep(40); if (run !== spareRun) return; }
  const want = wantedSpares(), made = [];
  for (const [u, list] of spares) {
    while (list.length > (want.get(u) || 0)) list.pop().view.destroy();
    if (!list.length) spares.delete(u);
  }
  for (const [u, n] of want) {
    if (!spares.has(u)) spares.set(u, []);
    const list = spares.get(u);
    while (list.length < n) {
      const p = { view: makeView(units[u], $('pages')), ok: false };
      list.push(p);
      p.ready = p.view.load().then(() => { p.ok = true; }, () => { if (list.includes(p)) list.splice(list.indexOf(p), 1); p.view.destroy(); });
      await p.ready;
      if (run !== spareRun) return;
    }
    made.push(...list.map(p => p.ready));
  }
  await Promise.all(made);
}

function dropSpares() {
  spareRun++;
  for (const list of spares.values()) for (const p of list) p.view.destroy();
  spares.clear();
  flipping = null;
  hideFx();
}

/** めくる準備ができていれば flipping を設定する。できていなければ null のまま(ふつうの送り方になる) */
function startFlip(dir) {
  flipping = null;
  if (!settings.flip || zoom !== 1) return null;
  const here = { ...cur };
  let there = { u: cur.u, l: cur.l + dir };
  if (there.l < 0 || there.l >= count(cur.u)) {
    if (!units[cur.u + dir]) return null;
    there = { u: cur.u + dir, l: dir > 0 ? 0 : count(cur.u + dir) - 1 };
  }
  const [A, B] = dir > 0 ? [here, there] : [there, here];
  const need = spread ? 2 : 1;
  const ready = u => [pool.get(u), ...(spares.get(u) || [])].filter(p => p?.ok).map(p => p.view);
  const a = ready(A.u), b = A.u === B.u ? a.splice(need) : ready(B.u);
  if (a.length < need || b.length < need) return null;
  for (const v of a) v.scroll(A.l);
  for (const v of b) v.scroll(B.l);
  return flipping = { dir, a, b };
}

const allViews = () => [...pool.values(), ...[...spares.values()].flat()].map(p => p.view.el);
function hideFx() {
  for (const e of Object.values(fx)) e.style.visibility = 'hidden';
}
function endFlip() {
  flipping = null;
  hideFx();
  for (const e of allViews()) { e.style.clipPath = e.style.zIndex = e.style.willChange = ''; e.style.visibility = 'hidden'; }
}

// 多角形を、side(p) >= 0 の側だけに切り取る
function cut(poly, side) {
  const out = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length], a = side(p), b = side(q);
    if (a >= 0) out.push(p);
    if ((a < 0) !== (b < 0)) { const t = a / (a - b); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  });
  return out;
}

/** g: 手前の画面(0)から先の画面(1)までの進み具合。座標は「左のページを右へめくる」形で計算し、逆向きの本は左右を反転する */
function paintFlip({ a, b }, g) {
  g = Math.min(0.9995, Math.max(0.0005, g));
  const P = spread ? W / 2 : W, flip = !rtl;
  const lift = 0.36 * P * Math.sqrt(g * (1 - g));          // 角を少し持ち上げて、折れ線を斜めにする
  const d = [2 * P * g, -lift], len = Math.hypot(...d);
  const [nx, ny] = [d[0] / len, d[1] / len], m = [d[0] / 2, H + d[1] / 2];
  const side = p => (p[0] - m[0]) * nx + (p[1] - m[1]) * ny;
  const page = [[0, 0], [P, 0], [P, H], [0, H]];
  const mx = x => flip ? W - x : x, ma = t => flip ? Math.PI - t : t;
  const clip = poly => poly.length ? `polygon(${poly.map(([x, y]) => `${mx(x).toFixed(2)}px ${y.toFixed(2)}px`).join()})` : 'polygon(0 0,0 0,0 0)';
  const show = (e, z, poly, transform = 'none') => Object.assign(e.style, { visibility: 'visible', zIndex: z, willChange: 'transform', clipPath: poly ? clip(poly) : 'none', transform });
  const strip = (e, x, y, angle, w, opacity, h = 3 * H) => Object.assign(e.style, {
    visibility: 'visible', width: w + 'px', height: h + 'px', opacity,
    transform: `translate(${mx(x)}px,${y - h / 2}px) rotate(${ma(angle)}rad)`,
  });

  for (const e of allViews()) e.style.visibility = 'hidden';
  show(b[0].el, 1, spread ? page : null);                                              // 下に見えてくるページ
  if (spread) show(a[1].el, 1, [[P, 0], [W, 0], [W, H], [P, H]]);                      // 動かない側のページ
  show(a[0].el, 3, cut(page, side));                                                   // めくられている紙の表

  // 紙の裏: 折れ線での反転と、裏表の反転を合わせた回転
  const k = side([P, 0]), off = spread ? P : 0;
  let M = [2 * nx * nx - 1, 2 * nx * ny, -2 * nx * ny, 1 - 2 * ny * ny];
  let tx = P - 2 * k * nx - M[0] * off, ty = -2 * k * ny - M[1] * off;
  if (flip) { tx = W - M[0] * W - tx; ty += M[1] * W; M = [M[0], -M[1], -M[2], M[3]]; }
  const transform = `matrix(${[...M, tx, ty].join()})`;
  const back = cut(page, p => -side(p)).map(([x, y]) => [off + P - x, y]);
  if (spread) { show(b[1].el, 5, back, transform); fx.back.style.visibility = 'hidden'; } else show(fx.back, 5, back, transform);
  show(fx.shade, 6, back, transform);

  const bend = 2 * Math.sqrt(g * (1 - g));
  strip(fx.fold, off + P - m[0], m[1], Math.atan2(-ny, nx), Math.max(30, P * 0.34 * bend), 1);
  // 折れ線のすぐ外(下のページ)に落ちる影
  fx.under.style.zIndex = 2;
  strip(fx.under, m[0], m[1], Math.atan2(-ny, -nx), P * 0.16 * bend + 6, 0.9 * bend);
  // 紙の端から先に落ちる影
  const edge = cut(page, p => -side(p)).filter(p => p[0] < 0.01).map(p => p[1]), top = Math.min(H, ...edge);
  const mid = (top + H) / 2, s = side([0, mid]);
  fx.cast.style.zIndex = 4;
  strip(fx.cast, -2 * s * nx, mid - 2 * s * ny, Math.atan2(2 * nx * ny, 2 * nx * nx - 1), P * 0.1 * bend + 4, 0.75 * bend, H - top);
}

/** f: いまの画面から何画面ぶん動いているか(-1〜1) */
function paint(f) {
  if (flipping && f && Math.abs(f) < 1 && Math.sign(f) === flipping.dir) return paintFlip(flipping, f > 0 ? f : 1 + f);
  if (flipping) endFlip();
  render(f);
}
