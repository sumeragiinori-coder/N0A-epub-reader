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

// 影。外側の枠で範囲を区切り、中の帯を動かす
const fx = Object.fromEntries(['under', 'cast', 'shade'].map(n => [n, el('div', { className: 'fx ' + n }, el('div'))]));
const MAX_BANDS = 6;
const tones = Array.from({ length: MAX_BANDS }, () => el('div', { className: 'fx tone' }));
const blanks = Array.from({ length: MAX_BANDS }, () => el('div', { className: 'fx back' }));
$('pages').append(fx.under, fx.cast, fx.shade, ...tones, ...blanks);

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
  for (const e of [...Object.values(fx).flatMap(e => [e, e.firstChild]), ...tones, ...blanks]) e.style.visibility = 'hidden';
}
function endFlip() {
  flipping = null;
  hideFx();
  for (const e of allViews()) { e.style.clipPath = e.style.zIndex = e.style.willChange = e.style.opacity = ''; e.style.visibility = 'hidden'; }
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

const poly2css = poly => poly.length ? `polygon(${poly.map(([x, y]) => `${x.toFixed(2)}px ${y.toFixed(2)}px`).join()})` : 'polygon(0 0,0 0,0 0)';
const lay = (e, z, poly, transform = 'none', opacity = 1) => Object.assign(e.style, { visibility: 'visible', zIndex: z, willChange: 'transform', clipPath: poly2css(poly), transform, opacity });
const strip = (e, x, y, angle, w, opacity, h = 3 * H) => Object.assign(e.style, {
  visibility: 'visible', width: w + 'px', height: h + 'px', opacity,
  transform: `translate(${x}px,${y - h / 2}px) rotate(${angle}rad)`,
});
const box = (x1, x2, y1, y2) => [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];

// ---------- 紙の範囲 ----------
/**
 * その画面に写っている紙。{ spine: 綴じ目のx, [-1]: 左の紙, [1]: 右の紙 }
 * 漫画・表紙・挿絵などの画像のページは、画像の範囲だけを紙とみなす(まわりの余白はめくらない)。
 * 1枚だけのページは、本の中で左右どちらにあるページかを決めて、その綴じ目側を軸にする。
 */
function sheet(view) {
  const both = (x, y, w, h) => ({ spine: W / 2, [-1]: { x, y, w: W / 2 - x, h }, 1: { x: W / 2, y, w: x + w - W / 2, h } });
  const one = (side, x, y, w, h) => ({ spine: side < 0 ? x + w : x, [side]: { x, y, w, h } });
  const inner = rtl ? -1 : 1;
  if (!view.rects) return spread ? both(0, 0, W, H) : one(inner, 0, 0, W, H);
  const [r, r2] = view.rects;
  if (r2) return { spine: r2.x, [-1]: r, 1: r2 };
  if (!spread) return one(inner, r.x, r.y, r.w, r.h);
  return r.w > r.h ? both(r.x, r.y, r.w, r.h) : one(view.solo, r.x, r.y, r.w, r.h);
}

/**
 * 紙を1枚めくる場面。from から to へ、はじめ q 側(-1=左, 1=右)にある紙が反対側へ移る。
 * 綴じ目の位置が画面によって違うとき(表紙→見開きなど)は、めくりながらなめらかに移す。
 */
function scene(from, to, q, g) {
  const F = sheet(from[0]), T = sheet(to[0]), S = F.spine + (T.spine - F.spine) * g * g * (3 - 2 * g);
  const any = F[q] || T[-q] || F[-q] || T[q];
  // 紙の片面。r は綴じ目からの長さで、画面の座標では X = bind + side * r。相手のページがない面は白紙にする
  const face = (s, side, views, fade) => {
    const r = s[side];
    return r ? { w: r.w, y: r.y, h: r.h, bind: s.spine, side, opacity: 1, els: views.map(v => v.el) }
      : { w: any.w, y: any.y, h: any.h, bind: 0, side: 1, opacity: fade, els: blanks };
  };
  const bands = views => spread ? views.slice(1) : views;
  const front = face(F, q, bands(from), Math.min(1, g * 5)), back = face(T, -q, bands(to), Math.min(1, (1 - g) * 5));
  const y = Math.min(front.y, back.y), h = Math.max(front.y + front.h, back.y + back.h) - y;

  for (const e of allViews()) e.style.visibility = 'hidden';
  hideFx();
  // 動かないページ: めくれた下に見えてくる次のページと、反対側の今のページ
  // 表紙と本文のように大きさが違うときは、はみ出す部分が急に現れたり消えたりしないよう、薄くしながらつなぐ
  const hides = (a, b) => a && a.w > b.w - 2 && a.h > b.h - 2;
  for (const [s, side, v, over, t] of [[T, q, to[0], F[q], g], [F, -q, from[0], T[-q], 1 - g]]) {
    const r = s[side];
    if (r) lay(v.el, 1, box(r.x, r.x + r.w, r.y, r.y + r.h), `translateX(${S - s.spine}px)`, hides(over, r) ? 1 : Math.min(1, t * 4));
  }
  return { front, back, S, P: Math.max(front.w, back.w), y, h };
}
/** 綴じ目からの長さ r と高さ y を、面 f が描かれている座標にする */
const onFace = (f, poly) => poly.map(([r, y]) => [f.bind + f.side * r, y]);
/** 影の置き場。紙の範囲の外(余白)へははみ出さない */
const shadowArea = (e, z, s) => lay(e, z, box(s.S - s.P, s.S + s.P, s.y, s.y + s.h));

const rad = Math.PI / 180;
/** 進み具合 g での紙の形。[全体の傾き, 曲がり] (度)。曲がりが正なら先端が遅れ、負なら先端が先行する */
function pose(g) {
  if (g < 0.2) return [0, 50 * (g / 0.2) ** 0.6];                                          // 先端を押さえられて、中央が盛り上がる
  const v = (g - 0.2) / 0.5, w = (g - 0.7) / 0.3;
  if (v < 1) return [108 * v, 50 * Math.cos(Math.PI / 2 * v) + 20 * Math.sin(Math.PI * v)]; // 中央から飛び出し、先端が遅れる
  return [108 + 72 * w, -44 * Math.sin(Math.PI * w ** 0.85)];                               // 勢いが尽き、先端から倒れる
}

/** 親指で送る。f: -1〜1。戻るときは、反対側にある紙を送る動きにする */
function paintThumb({ a, b }, f) {
  const backward = f < 0, g = clamp(Math.abs(f), 0.0005, 0.9995), D = 2.6 * W;
  const q = (rtl ? -1 : 1) * (backward ? -1 : 1);
  const s = scene(...(backward ? [b, a] : [a, b]), q, g), { front, back, S, P } = s;

  const N = Math.min(front.els.length, back.els.length, MAX_BANDS), L = P / N, [lean, bow] = pose(g).map(x => x * rad);
  const angle = t => lean + bow * (1 - 2 * t);              // 綴じ目(t=0)から先端(t=1)までの、紙の向き
  const seen = (x, z) => W / 2 + (x - W / 2) * D / (D - z); // 画面上の横位置
  const points = [[S, 0]], bands = [];
  for (let j = 0; j < N; j++) {
    const t = angle((j + 0.5) / N), dx = q * Math.cos(t), dz = Math.sin(t), [x, z] = points[j];
    points.push([x + L * dx, z + L * dz]);
    const facing = (seen(...points[j + 1]) - seen(x, z)) * q > 0; // 表が見えているか
    bands.push({ j, x, z, dx, dz, face: facing ? front : back, height: z + L * dz / 2 });
  }
  const put = (b, bind, side) => {
    const r0 = b.j * L, p = side * b.dx, k = side * b.dz;
    return `translate(${W / 2}px,${H / 2}px) perspective(${D}px) translate(${-W / 2}px,${-H / 2}px) matrix3d(${[p, 0, k, 0, 0, 1, 0, 0, 0, 0, 1, 0, b.x - r0 * b.dx - bind * p, 0, b.z - r0 * b.dz - bind * k, 1].map(v => +v.toFixed(5)).join()})`;
  };
  // 立っているところほど暗くする。隣の帯と濃さをつなげて、なめらかな丸みに見せる
  const dark = x => { const t = angle(x); return ((t < 0 ? 0.13 : 0.3) * Math.abs(Math.sin(t)) ** 1.5).toFixed(3); };
  bands.sort((m, n) => m.height - n.height).forEach((b, i) => {
    const c = b.face, r1 = Math.max(0, b.j * L - 0.6), r2 = Math.min(c.w, (b.j + 1) * L + 0.6);
    if (r1 >= r2) return;
    const part = box(r1, r2, c.y, c.y + c.h), tone = tones[b.j];
    lay(c.els[b.j], 4 + i * 2, onFace(c, part), put(b, c.bind, c.side), c.opacity);
    lay(tone, 5 + i * 2, part, put(b, 0, 1), c.opacity);
    tone.style.background = `linear-gradient(90deg, rgba(31,42,61,${dark(b.j / N)}) ${b.j * L}px, rgba(31,42,61,${dark((b.j + 1) / N)}) ${(b.j + 1) * L}px)`;
  });

  // 紙の影: 左右それぞれ、いちばん張り出した所から外へ落ちる
  for (const [e, to] of [[fx.under, q], [fx.cast, -q]]) {
    const far = points.reduce((m, n) => (seen(...n) - seen(...m)) * to > 0 ? n : m);
    shadowArea(e, 2, s);
    strip(e.firstChild, seen(...far), H / 2, to < 0 ? Math.PI : 0, 5 + far[1] * 0.45, Math.min(0.8, 0.25 + far[1] / P));
  }
}

/** つまむ。g: 手前の画面(0)から先の画面(1)までの進み具合。計算は、左のページ(幅P・高さh)の左下の角を右へ引く向きで行う */
function paintPinch({ a, b }, g) {
  g = clamp(g, 0.0005, 0.9995);
  const q = rtl ? -1 : 1, s = scene(a, b, q, g), { front, back, S, P, y: y0, h } = s;
  const d = [2 * P * g, -0.36 * P * Math.sqrt(g * (1 - g))], len = Math.hypot(...d);   // 角の動き。少し持ち上げて折れ線を斜めにする
  const [nx, ny] = [d[0] / len, d[1] / len], m = [d[0] / 2, h + d[1] / 2];
  const side = p => (p[0] - m[0]) * nx + (p[1] - m[1]) * ny;
  const turn = p => { const k = side(p); return [p[0] - 2 * k * nx, p[1] - 2 * k * ny]; }; // 折れ線での折り返し
  const real = ([x, y]) => [S + q * (P - x), y0 + y];
  const faceBox = f => box(P - f.w, P, f.y - y0, f.y - y0 + f.h), toR = poly => poly.map(([x, y]) => [P - x, y0 + y]);

  lay(front.els[0], 3, onFace(front, toR(cut(faceBox(front), side))), `translateX(${front.side === q ? S - front.bind : 0}px)${front.side === q ? '' : ` matrix(${q},0,0,1,${S},0)`}`, front.opacity);
  // 紙の裏: 面の座標を折り返した先へ写す変換を、3点の行き先から求める
  const at = (bind, sd) => (X, Y) => real(turn([P - (X - bind) * sd, Y - y0]));
  const matrix = f => { const o = f(0, 0), i = f(1, 0), j = f(0, 1); return `matrix(${[i[0] - o[0], i[1] - o[1], j[0] - o[0], j[1] - o[1], ...o].map(v => +v.toFixed(5)).join()})`; };
  const part = toR(cut(faceBox(back), p => -side(p)));
  lay(back.els[0], 5, onFace(back, part), matrix(at(back.bind, back.side)), back.opacity);
  lay(fx.shade, 6, part, matrix(at(0, 1)), back.opacity);

  const bend = 2 * Math.sqrt(g * (1 - g));
  strip(fx.shade.firstChild, P - m[0], y0 + m[1], Math.atan2(-ny, nx), Math.max(30, P * 0.34 * bend), 1);
  // 折れ線のすぐ外(下のページ)に落ちる影
  shadowArea(fx.under, 2, s);
  strip(fx.under.firstChild, ...real(m), Math.atan2(-ny, q * nx), P * 0.16 * bend + 6, 0.9 * bend);
  // 紙の端から先に落ちる影
  const top = Math.min(h, ...cut(box(0, P, 0, h), p => -side(p)).filter(p => p[0] < 0.01).map(p => p[1]));
  shadowArea(fx.cast, 4, s);
  strip(fx.cast.firstChild, ...real(turn([0, (top + h) / 2])), Math.atan2(2 * nx * ny, -q * (2 * nx * nx - 1)), P * 0.1 * bend + 4, 0.75 * bend, h - top);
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
