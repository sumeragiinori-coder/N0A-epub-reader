'use strict';
// ページをめくる動き。「つまむ」(paintPinch)と「親指で送る」(paintThumb)の2種類。
//
// つまむ: 紙の角が動いた先と元の角の垂直二等分線が「折れ線」になる。折れ線の手前は今のページ、
// 向こう側は裏返った紙(次のページ)、めくれて空いた所には下のページが見える。
//
// 親指で送る: 反らせて押さえていた紙が、離すとひとりでにめくれる。紙を「綴じ目側」と「先の側」の2枚の板とみなし、
// その境目(反りの山)を外の端から綴じ目へ走らせる。先の側が常に先に倒れるので、しなって見える。
//
// 同じ画面を左右別々に動かすため、見開きでは1画面につき章の表示を2つ使う。
// その予備(spares)は、ページが落ち着いている間に裏で用意しておく。

const spares = new Map(); // unit番号 -> [{ view, ok, ready }]
let spareRun = 0;
let flipping = null;      // { dir, a: [view...], b: [view...] }  a=手前の画面、b=先の画面

const fx = Object.fromEntries(['under', 'cast', 'tone', 'back', 'shade'].map(n => [n, el('div', { className: 'fx ' + n })]));
fx.fold = el('div', { className: 'fold' });
fx.shade.append(fx.fold);
$('pages').append(fx.under, fx.cast, fx.tone, fx.back, fx.shade);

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

// 左右の反転(flip)をまとめて扱う道具。形はすべて「左のページを右へめくる」向きで計算する
function tools(flip) {
  const mx = x => flip ? W - x : x, ma = t => flip ? Math.PI - t : t;
  const clip = poly => poly.length ? `polygon(${poly.map(([x, y]) => `${mx(x).toFixed(2)}px ${y.toFixed(2)}px`).join()})` : 'polygon(0 0,0 0,0 0)';
  return {
    show: (e, z, poly, transform = 'none') => Object.assign(e.style, { visibility: 'visible', zIndex: z, willChange: 'transform', clipPath: poly ? clip(poly) : 'none', transform }),
    strip: (e, x, y, angle, w, opacity, h = 3 * H) => Object.assign(e.style, {
      visibility: 'visible', width: w + 'px', height: h + 'px', opacity,
      transform: `translate(${mx(x)}px,${y - h / 2}px) rotate(${ma(angle)}rad)`,
    }),
  };
}
const box = (x1, x2) => [[x1, 0], [x2, 0], [x2, H], [x1, H]];

/** f: -1〜1。見開きで戻るときは、左右と役割を入れ替えて「反対側の紙を送る」動きにする */
function paintThumb({ a, b }, f) {
  const swap = spread && f < 0, [from, to] = swap ? [b, a] : [a, b], flip = swap ? rtl : !rtl;
  const g = Math.min(0.9995, Math.max(0.0005, swap ? -f : f > 0 ? f : 1 + f));
  const P = spread ? W / 2 : W, D = 2.6 * W, off = spread ? P : 0, { show, strip } = tools(flip);
  const bend = Math.min(1, g / 0.58), rest = Math.max(0, (g - 0.58) / 0.42);
  const c = P * (1 - bend ** 1.25);                                             // 綴じ目から反りの山までの長さ
  const t1 = Math.PI / 2 * bend ** 0.85;                                        // 綴じ目側の角度
  const t2 = Math.PI * (0.52 + 0.17 * bend + 0.31 * (1 - (1 - rest) ** 1.6));   // 先の側の角度(いつも裏が見える)
  const peak = [P - c * Math.cos(t1), c * Math.sin(t1)];
  const tip = [peak[0] - (P - c) * Math.cos(t2), peak[1] + (P - c) * Math.sin(t2)];
  // x' = a*x + tx, z' = k*x + tz の板を、画面の中央から見た遠近つきで置く
  const plane = (p, k, tx, tz) => {
    if (flip) { tx = W - p * W - tx; tz += k * W; k = -k; }
    return `translate(${W / 2}px,${H / 2}px) perspective(${D}px) translate(${-W / 2}px,${-H / 2}px) matrix3d(${[p, 0, k, 0, 0, 1, 0, 0, 0, 0, 1, 0, tx, 0, tz, 1].map(v => +v.toFixed(5)).join()})`;
  };
  const seen = ([x, z]) => W / 2 + (x - W / 2) * D / (D - z);                   // 画面上の横位置

  for (const e of allViews()) e.style.visibility = 'hidden';
  show(to[0].el, 1, spread ? box(0, P) : null);
  if (spread) show(from[1].el, 1, box(P, W));
  const front = plane(Math.cos(t1), -Math.sin(t1), P * (1 - Math.cos(t1)), P * Math.sin(t1));
  if (c > 0.5) {
    show(from[0].el, 3, box(P - c, P), front);
    show(fx.tone, 3, box(P - c, P), front);
    fx.tone.style.opacity = 0.34 * Math.sin(t1);
  } else fx.tone.style.visibility = 'hidden';
  const p = -Math.cos(t2), k = Math.sin(t2);
  const back = plane(p, k, peak[0] - (c + off) * p, peak[1] - (c + off) * k), part = box(off + c, off + P);
  if (spread) { show(to[1].el, 5, part, back); fx.back.style.visibility = 'hidden'; } else show(fx.back, 5, part, back);
  show(fx.shade, 6, part, back);
  const air = Math.sin(Math.PI * g);
  strip(fx.fold, off + c, H / 2, 0, Math.max(24, P * 0.5), 0.35 + 0.65 * air);
  // 持ち上がった紙が、左右のページに落とす影
  fx.under.style.zIndex = 2;
  strip(fx.under, Math.min(seen(peak), P), H / 2, Math.PI, P * 0.22 * air + 4, 0.8 * air);
  fx.cast.style.zIndex = 4;
  strip(fx.cast, Math.max(seen(tip), seen(peak)), H / 2, 0, P * 0.2 * air + 4, 0.7 * air);
}

/** g: 手前の画面(0)から先の画面(1)までの進み具合。*/
function paintPinch({ a, b }, g) {
  g = Math.min(0.9995, Math.max(0.0005, g));
  const P = spread ? W / 2 : W, flip = !rtl;
  const lift = 0.36 * P * Math.sqrt(g * (1 - g));          // 角を少し持ち上げて、折れ線を斜めにする
  const d = [2 * P * g, -lift], len = Math.hypot(...d);
  const [nx, ny] = [d[0] / len, d[1] / len], m = [d[0] / 2, H + d[1] / 2];
  const side = p => (p[0] - m[0]) * nx + (p[1] - m[1]) * ny;
  const page = box(0, P), { show, strip } = tools(flip);

  for (const e of allViews()) e.style.visibility = 'hidden';
  show(b[0].el, 1, spread ? page : null);                                              // 下に見えてくるページ
  if (spread) show(a[1].el, 1, box(P, W));                      // 動かない側のページ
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
  if (flipping && f && Math.abs(f) < 1 && Math.sign(f) === flipping.dir) return settings.flipStyle === 'thumb' ? paintThumb(flipping, f) : paintPinch(flipping, f > 0 ? f : 1 + f);
  if (flipping) endFlip();
  render(f);
}

/** 親指で押さえている間の反り具合。引いても少し反るだけで、離すまではめくれない */
const holdBack = f => settings.flipStyle === 'thumb' && flipping ? Math.sign(f) * 0.24 * (1 - Math.exp(-5 * Math.abs(f))) : f;

/** 時間(0〜1)から進み具合(0〜1)を求める */
function flipEase(from) {
  if (settings.flipStyle !== 'thumb') return from ? t => 1 - (1 - t) ** 3 : t => t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2;
  const go = t => 1 - (1 - t) ** 2.4;
  if (from) return go;
  return t => t < 0.26 ? 0.13 * Math.sin(t / 0.26 * Math.PI / 2) : 0.13 + 0.87 * go((t - 0.26) / 0.74); // 反らせて、離す
}
