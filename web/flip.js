'use strict';
// ページをめくる動き。「つまむ」(paintPinch)と「親指で送る」(paintThumb)の2種類。
//
// つまむ: 紙の角が動いた先と元の角の垂直二等分線が「折れ線」になる。折れ線の手前は今のページ、
// 向こう側は裏返った紙(次のページ)、めくれて空いた所には下のページが見える。
//
// 親指で送る: 本を反らせると、先端を親指で押さえられた紙は中央が弓なりに盛り上がる。離すとその力で中央から飛び出し、
// 先端は引っぱられて遅れる。真ん中を少し過ぎると勢いが尽き、今度は先端側が勢いと重力で先に倒れる。
// 曲がった紙は、細い帯(最大6本)に分けて少しずつ角度を変えて描く。
//
// 同じ画面を部分ごとに動かすため、1画面につき章の表示をいくつも使う。
// その予備(spares)は、ページが落ち着いている間に裏で用意しておく。

const spares = new Map(); // unit番号 -> [{ view, ok, ready }]
let spareRun = 0;
let flipping = null;      // { dir, a: [view...], b: [view...] }  a=手前の画面、b=先の画面

const fx = Object.fromEntries(['under', 'cast', 'back', 'shade'].map(n => [n, el('div', { className: 'fx ' + n })]));
fx.fold = el('div', { className: 'fold' });
fx.shade.append(fx.fold);
const MAX_BANDS = 6;
const tones = Array.from({ length: MAX_BANDS }, () => el('div', { className: 'fx tone' }));
const blanks = Array.from({ length: MAX_BANDS }, () => el('div', { className: 'fx back' }));
$('pages').append(fx.under, fx.cast, fx.back, fx.shade, ...tones, ...blanks);

// 帯の数。とても長い章では減らして、準備が重くならないようにする
function bandsFor(u) {
  if (settings.flipStyle !== 'thumb') return 1;
  const len = units[u].image ? 0 : book.sections[units[u].secs[0]].len;
  return len < 50000 ? MAX_BANDS : len < 120000 ? 4 : len < 300000 ? 2 : 1;
}

function wantedSpares() {
  const want = new Map();
  if (!settings.flip || !book || !units[cur.u]) return want;
  // 見開き: 1画面につき「動かない面+帯の数」。片面: めくる側(手前の画面)だけ帯の数、下のページは1つ
  const own = bandsFor(cur.u);
  want.set(cur.u, spread ? (count(cur.u) > 1 ? 2 * own + 1 : own) : count(cur.u) > 1 ? own : own - 1);
  for (const u of [cur.u + 1, cur.u - 1]) if (units[u]) want.set(u, spread ? bandsFor(u) : u < cur.u ? bandsFor(u) - 1 : 0);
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
      const batch = Array.from({ length: Math.min(4, n - list.length) }, () => {
        const p = { view: makeView(units[u], $('pages')), ok: false };
        p.ready = p.view.load(true).then(() => { p.ok = true; }, () => { if (list.includes(p)) list.splice(list.indexOf(p), 1); p.view.destroy(); });
        list.push(p);
        return p.ready;
      });
      await Promise.all(batch);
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
  const a = ready(A.u), b = A.u === B.u ? a.splice(Math.max(need, spread ? a.length >> 1 : a.length - 1)) : ready(B.u);
  if (a.length < need || b.length < need) return null;
  for (const v of a) v.scroll(A.l);
  for (const v of b) v.scroll(B.l);
  const bands = spread ? Math.min(a.length, b.length) - 1 : a.length;
  return flipping = { dir, a, b, enough: settings.flipStyle !== 'thumb' || bands >= Math.min(4, bandsFor(A.u), bandsFor(B.u)) };
}

const allViews = () => [...pool.values(), ...[...spares.values()].flat()].map(p => p.view.el);
function hideFx() {
  for (const e of [...Object.values(fx), ...tones, ...blanks]) e.style.visibility = 'hidden';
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

const rad = Math.PI / 180;
/** 進み具合 g での紙の形。[全体の傾き, 曲がり] (度)。曲がりが正なら先端が遅れ、負なら先端が先行する */
function pose(g) {
  if (g < 0.2) return [0, 50 * (g / 0.2) ** 0.6];                                          // 先端を押さえられて、中央が盛り上がる
  const v = (g - 0.2) / 0.5, w = (g - 0.7) / 0.3;
  if (v < 1) return [108 * v, 50 * Math.cos(Math.PI / 2 * v) + 20 * Math.sin(Math.PI * v)]; // 中央から飛び出し、先端が遅れる
  return [108 + 72 * w, -44 * Math.sin(Math.PI * w ** 0.85)];                               // 勢いが尽き、先端から倒れる
}

/** f: -1〜1。戻るときは、反対側にある紙を送る動きにする */
function paintThumb({ a, b }, f) {
  const backward = f < 0, g = Math.min(0.9995, Math.max(0.0005, Math.abs(f)));
  const P = spread ? W / 2 : W, S = spread || rtl ? P : 0, D = 2.6 * W;
  const q = (rtl ? -1 : 1) * (backward ? -1 : 1);           // 紙がはじめにある側(綴じ目から見て -1=左, 1=右)
  const side = x => x < 0 ? box(S - P, S) : box(S, S + P);
  const { show, strip } = tools(false);
  for (const e of allViews()) e.style.visibility = 'hidden';
  hideFx();

  // 紙の表と裏に何を描くか。片面表示では、綴じ目の外に出る面は白紙になる
  let front, back;
  if (spread) {
    const [from, to] = backward ? [b, a] : [a, b];
    show(to[0].el, 1, side(q));
    show(from[0].el, 1, side(-q));
    front = from.slice(1).map(v => v.el);
    back = to.slice(1).map(v => v.el);
  } else {
    show(b[0].el, 1, null);
    front = backward ? blanks : a.map(v => v.el);
    back = backward ? a.map(v => v.el) : blanks;
  }

  const N = Math.min(front.length, back.length, MAX_BANDS), L = P / N, [lean, bow] = pose(g).map(x => x * rad);
  const angle = s => lean + bow * (1 - 2 * s);              // 綴じ目(s=0)から先端(s=1)までの、紙の向き
  const seen = (x, z) => W / 2 + (x - W / 2) * D / (D - z); // 画面上の横位置
  const points = [[S, 0]], bands = [];
  for (let j = 0; j < N; j++) {
    const t = angle((j + 0.5) / N), dx = q * Math.cos(t), dz = Math.sin(t), [x, z] = points[j];
    points.push([x + L * dx, z + L * dz]);
    const facing = (seen(...points[j + 1]) - seen(x, z)) * q > 0; // 表が見えているか
    bands.push({ j, x, z, dx, dz, facing, height: z + L * dz / 2 });
  }
  // X = x0 + e*r (r: 綴じ目からの長さ) で描かれた面を、帯 b の位置へ置く
  const put = (b, x0, e) => {
    const r0 = b.j * L, p = e * b.dx, k = e * b.dz;
    return `translate(${W / 2}px,${H / 2}px) perspective(${D}px) translate(${-W / 2}px,${-H / 2}px) matrix3d(${[p, 0, k, 0, 0, 1, 0, 0, 0, 0, 1, 0, b.x - r0 * b.dx - x0 * p, 0, b.z - r0 * b.dz - x0 * k, 1].map(v => +v.toFixed(5)).join()})`;
  };
  // 立っているところほど暗くする。隣の帯と濃さをつなげて、なめらかな丸みに見せる
  const dark = s => { const t = angle(s); return ((t < 0 ? 0.13 : 0.3) * Math.abs(Math.sin(t)) ** 1.5).toFixed(3); };
  bands.sort((m, n) => m.height - n.height).forEach((b, i) => {
    const blank = (b.facing ? front : back) === blanks, e = blank ? 1 : b.facing ? q : -q, x0 = blank ? 0 : S;
    const r1 = Math.max(0, b.j * L - 0.6), r2 = Math.min(P, (b.j + 1) * L + 0.6);
    show((b.facing ? front : back)[b.j], 4 + i * 2, box(...[x0 + e * r1, x0 + e * r2].sort((m, n) => m - n)), put(b, x0, e));
    show(tones[b.j], 5 + i * 2, box(r1, r2), put(b, 0, 1));
    tones[b.j].style.background = `linear-gradient(90deg, rgba(31,42,61,${dark(b.j / N)}) ${b.j * L}px, rgba(31,42,61,${dark((b.j + 1) / N)}) ${(b.j + 1) * L}px)`;
  });

  // 紙の影: 左右それぞれ、いちばん張り出した所から外へ落ちる
  for (const [e, to] of [[fx.under, q], [fx.cast, -q]]) {
    const far = points.reduce((m, n) => (seen(...n) - seen(...m)) * to > 0 ? n : m);
    e.style.zIndex = 2;
    strip(e, seen(...far), H / 2, to < 0 ? Math.PI : 0, 5 + far[1] * 0.45, Math.min(0.8, 0.25 + far[1] / P));
  }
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

/** 親指で押さえている間の反り具合。どれだけ引いても、離すまではめくれない */
const holdBack = f => settings.flipStyle === 'thumb' && flipping ? Math.sign(f) * 0.19 * (1 - Math.exp(-6 * Math.abs(f))) : f;

/** 時間(0〜1)から進み具合(0〜1)を求める */
function flipEase(from) {
  if (settings.flipStyle !== 'thumb') return from ? t => 1 - (1 - t) ** 3 : t => t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2;
  from = Math.abs(from);
  // 反らせる → 離した瞬間がいちばん速い → 真ん中でわずかに緩むだけで、勢いのまま倒れ込む
  const HOLD = 0.35, fly = u => (0.8 * u + 0.8 * (1 - (1 - u) ** 3) / 3 + 0.1 * u ** 3) / (0.9 + 0.8 / 3);
  const path = t => t < HOLD ? 0.2 * (1 - (1 - t / HOLD) ** 2) : 0.2 + 0.8 * fly((t - HOLD) / (1 - HOLD));
  const t0 = HOLD * (1 - Math.sqrt(1 - Math.min(1, from / 0.2)));
  return t => (path(t0 + (1 - t0) * t) - from) / (1 - from);
}
