'use strict';
// 用語
//   section : EPUB の1ファイル(章など)
//   unit    : 画面に出す単位。文章の section 1つ、または固定ページ 1〜2枚の見開き
//   screen  : 1回のページ送りで進む1画面(見開きなら2ページ分)
//   locator : {s: section番号, o: 章の先頭からの文字数}。文字サイズや窓の大きさが変わってもずれない

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

// ---------- アプリ本体(C#)との通信 ----------
const host = window.chrome.webview;
const waiting = new Map();
let rpcId = 0;
const send = (type, data = {}) => host.postMessage({ type, ...data });
const rpc = (type, data = {}, files) => new Promise((ok, ng) => {
  const id = ++rpcId;
  waiting.set(id, { ok, ng });
  const msg = { type, rpc: id, ...data };
  files ? host.postMessageWithAdditionalObjects(msg, files) : host.postMessage(msg);
});
host.addEventListener('message', ({ data: m }) => {
  if (m.ev === 'open') return openBook(m.path);
  const w = waiting.get(m.rpc);
  waiting.delete(m.rpc);
  if (w) m.error ? w.ng(new Error(m.error)) : w.ok(m.result);
});
window.addEventListener('error', e => send('log', { text: `${e.message} ${e.filename}:${e.lineno}` }));
window.addEventListener('unhandledrejection', e => send('log', { text: String(e.reason?.stack || e.reason) }));

// ---------- 言語 ----------
let lang = { code: 'en', text: {}, list: [] };
const T = (key, value) => (lang.text[key] ?? key).replace('{0}', value ?? '');
function applyLang(pack) {
  lang = pack;
  document.documentElement.lang = lang.code;
  document.documentElement.dir = lang.rtl ? 'rtl' : 'ltr';
  for (const e of document.querySelectorAll('[data-t]')) e.textContent = T(e.dataset.t);
  for (const e of document.querySelectorAll('[data-ph]')) e.placeholder = T(e.dataset.ph);
  for (const e of document.querySelectorAll('[data-title]')) {
    const [key, shortcut] = e.dataset.title.split('|');
    e.title = T(key) + (shortcut ? ` (${shortcut})` : '');
    e.setAttribute('aria-label', T(key));
  }
  $('lang').replaceChildren(el('option', { value: '', textContent: `${T('langAuto')} (${lang.auto})` }), ...lang.list.map(l => el('option', { value: l.code, textContent: l.name })));
  $('lang').value = settings.lang || '';
}
const tocLabel = t => t.page ? (t.page === 1 ? T('firstPage') : T('page', t.page)) : t.label || T('untitled');

let toastTimer;
const hideToast = () => $('toast').classList.remove('show');
function toast(text, ms = 2200) {
  $('toast').textContent = text;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, ms);
}

// ---------- 状態 ----------
let settings = { theme: 'light', spread: 'auto', font: '', margin: '1', scale: 1, side: true, tab: 'toc', flip: false, flipStyle: 'pinch', tint: false, group: true, lang: '' };
let book = null;          // 開いている本
let rtl = false;          // 右から左へ進む本か
let units = [], unitOf = [];
let cur = { u: 0, l: 0 }; // 表示中の unit と、その中の screen 番号
let anchor = { s: 0, o: 0 };
let folds = [], marks = [], history = [];
let W = 0, H = 0, spread = false;
let epoch = 0;            // レイアウトが変わるたびに増える。古い処理の結果を捨てるために使う
let measured = [];        // section ごとの { n, starts, frags }
const measureCache = new Map();
const pool = new Map();   // unit番号 -> { view, ready }

// ---------- 章の表示 ----------
// 標準の書体は、表示言語に合った漢字の形のものを選ぶ
const CJK_FONT = { ja: ['"Yu Mincho","YuMincho","MS Mincho"', '"Yu Gothic","YuGothic","Meiryo"'], 'zh-Hans': ['"SimSun"', '"Microsoft YaHei"'], 'zh-Hant': ['"PMingLiU"', '"Microsoft JhengHei"'], ko: ['"Batang"', '"Malgun Gothic"'] };
const PRESET_FONT = {
  get serif() { return (CJK_FONT[lang.code]?.[0] || 'Georgia,"Times New Roman","Yu Mincho"') + ',serif'; },
  get sans() { return (CJK_FONT[lang.code]?.[1] || '"Segoe UI","Yu Gothic"') + ',sans-serif'; },
};

const cssName = name => `"${name.replace(/["\\\n;{}]/g, '')}"`;
// 名前だけの指定では太さ違いのフォントが認識されないことがあるので、固有名(local)で1つずつ特定する
const faceCss = (id, faces) => (faces || []).map(f =>
  `@font-face{font-family:${cssName(id)};src:${f.local.map(n => `local(${cssName(n)})`).join()};font-weight:${f.bold ? 700 : 400};font-style:${f.italic ? 'italic' : 'normal'}}`).join('');
// ほかのPCへ記録を移すなどしてフォントが見つからないときは、明朝で表示する
const bookFont = () => PRESET_FONT[settings.font] || `"reader-font",${cssName(settings.font)},${PRESET_FONT.serif}`;

function makeFrame(parent, w, h) {
  // スクリプトは許可しない(allow-scripts を付けない)。本の中のプログラムは動かない
  const f = el('iframe', { tabIndex: -1 });
  f.setAttribute('sandbox', 'allow-same-origin');
  f.setAttribute('scrolling', 'no');
  f.style.width = w + 'px';
  f.style.height = h + 'px';
  parent.append(f);
  return f;
}

async function loadFrame(f, url) {
  const done = new Promise(r => f.addEventListener('load', r, { once: true }));
  f.src = url;
  await Promise.race([done, sleep(15000)]);
  const doc = f.contentDocument;
  if (!doc?.body) throw new Error(T('eBroken'));
  return doc;
}

function addStyle(doc, css) {
  const s = doc.createElementNS('http://www.w3.org/1999/xhtml', 'style');
  s.textContent = css;
  doc.documentElement.append(s);
}

const newView = cls => { const v = el('div', { className: 'view' + cls }); v.style.visibility = 'hidden'; return v; };
const addTint = v => v.append(el('div', { className: 'tint' }));

const themeCss = () => {
  if (settings.theme === 'paper' || settings.theme === 'warm') return 'html,body,body *{background-color:transparent!important}';
  const c = { dark: ['#cdd3d5', '#7cc3d6'] }[settings.theme];
  return c ? `html,body,body *{color:${c[0]}!important;background-color:transparent!important;border-color:currentColor!important}body a,body a *{color:${c[1]}!important}` : '';
};

const SINGLE_CSS = `html,body{margin:0!important;padding:0!important;width:100%!important;height:100%!important;overflow:hidden!important;background:none!important}
img,body svg:not(svg svg){position:fixed!important;inset:0!important;width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;min-width:0!important;min-height:0!important;margin:0!important;padding:0!important;border:0!important;object-fit:contain!important}`;

/** 文章の章。CSS の段組みで、行の途中で切れないようにページへ分割する */
class TextView {
  constructor(unit, parent) {
    this.s = unit.secs[0];
    this.k = unit.k;
    this.el = newView(this.k === 2 ? ' two' : '');
    parent.append(this.el);
  }

  // light: めくる動きの予備。表示だけできればよいので、文字の位置は調べない
  async load(light) {
    // 文字サイズは「小さめの画面に組んで拡大表示」で変える。px 指定の本でも確実に効く
    const w = Math.max(this.k, Math.round(W / settings.scale / this.k) * this.k);
    this.scale = W / w;
    const h = Math.floor(H / this.scale);
    this.w = w;
    this.frame = makeFrame(this.el, w, h);
    this.frame.style.transform = `scale(${this.scale})`;
    addTint(this.el);
    const doc = this.doc = await loadFrame(this.frame, book.sections[this.s].url);
    const win = this.frame.contentWindow;

    const mode = e => e && win.getComputedStyle(e).writingMode;
    const only = doc.body.childElementCount === 1 ? doc.body.firstElementChild : null;
    this.vertical = [doc.body, doc.documentElement, only].some(e => (mode(e) || '').startsWith('vertical'));
    this.rtl = this.vertical || rtl;

    const P = w / this.k, m = +settings.margin;
    let mx = Math.round(clamp(P * 0.075, 16, 80) * m);
    const my = Math.round(clamp(h * 0.065, 16, 64) * m);
    if (!this.vertical) mx = Math.max(mx, Math.round((P - 860) / 2)); // 横書きは1行が長くなりすぎないようにする
    const cw = P - 2 * mx, ch = h - 2 * my;
    addStyle(doc, `${settings.font ? faceCss('reader-font', settings.faces) : ''}
html{margin:0!important;padding:0!important;border:0!important;width:auto!important;min-width:0!important;max-width:none!important;height:${h}px!important;min-height:0!important;max-height:none!important;overflow:hidden!important;position:static!important;columns:auto!important;font-size:100%;${this.vertical ? 'writing-mode:vertical-rl!important;' : ''}}
body{display:block!important;position:static!important;float:none!important;box-sizing:border-box!important;margin:0!important;border:0!important;padding:${my}px ${mx}px!important;width:auto!important;min-width:0!important;max-width:none!important;height:${h}px!important;min-height:0!important;max-height:none!important;overflow:visible!important;transform:none!important;column-fill:auto!important;column-rule:0!important;column-width:auto!important;overflow-wrap:break-word;
${this.vertical
    ? `writing-mode:vertical-rl!important;column-count:1!important;column-gap:0!important;column-height:${cw}px!important;column-wrap:wrap!important;row-gap:${2 * mx}px!important`
    : `column-count:${this.k}!important;column-gap:${2 * mx}px!important;${this.rtl ? 'direction:rtl!important' : ''}`}}
${this.rtl && !this.vertical ? 'html{direction:rtl!important}body>*{direction:ltr}' : ''}
img,svg,video{max-width:${cw}px!important;max-height:${ch}px!important;object-fit:contain;break-inside:avoid}
table{max-width:100%}pre{white-space:pre-wrap!important;overflow-wrap:anywhere}
h1,h2,h3,h4,h5,h6{break-after:avoid}
${settings.font ? `body,body *:not(pre):not(code){font-family:${bookFont()}!important}` : ''}
${themeCss()}`);
    void doc.body.offsetWidth; // ここで組版させると、必要なフォントの読み込みが始まる
    await Promise.race([doc.fonts.ready, sleep(4000)]);

    const pages = Math.max(1, Math.ceil(doc.documentElement.scrollWidth / P - 0.03));
    this.n = Math.ceil(pages / this.k);
    // 最後の画面までスクロールできるだけの幅を確保する
    const spacer = doc.createElementNS('http://www.w3.org/1999/xhtml', 'div');
    spacer.style.cssText = `position:absolute!important;top:0!important;${this.rtl ? 'right' : 'left'}:0!important;width:${this.n * w}px!important;height:1px!important;visibility:hidden!important;margin:0!important;padding:0!important`;
    doc.documentElement.append(spacer);
    if (!light) this.index();
  }

  // 文字数 → 画面番号の対応を作る
  index() {
    const { doc } = this, NF = NodeFilter;
    const walk = doc.createTreeWalker(doc.body, NF.SHOW_TEXT | NF.SHOW_ELEMENT, n => {
      if (n.nodeType === 1) return /^(rt|rp|style|script|title)$/i.test(n.localName) ? NF.FILTER_REJECT : /^(img|svg|video)$/i.test(n.localName) ? NF.FILTER_ACCEPT : NF.FILTER_SKIP;
      return n.data.trim() ? NF.FILTER_ACCEPT : NF.FILTER_REJECT;
    });
    this.nodes = [];
    this.len = 0;
    for (let n; (n = walk.nextNode());) {
      if (n.nodeType === 3 ? !n.parentElement.getClientRects().length : !n.getClientRects().length) continue;
      const len = n.nodeType === 3 ? n.length : 1; // 画像は1文字として数える
      this.nodes.push({ n, at: this.len, len });
      this.len += len;
    }
    this.starts = [0];
    for (let i = 1; i < this.n; i++) {
      let lo = this.starts[i - 1], hi = this.len;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        this.screenAt(mid) >= i ? hi = mid : lo = mid + 1;
      }
      this.starts.push(lo);
    }
  }

  nodeAt(o) {
    let lo = 0, hi = this.nodes.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; this.nodes[mid].at <= o ? lo = mid : hi = mid - 1; }
    return lo;
  }

  screenAt(o) {
    const range = this.doc.createRange();
    for (let i = this.nodeAt(o), c = o - (this.nodes[i]?.at ?? 0); i < this.nodes.length; i++, c = 0) {
      const { n, len } = this.nodes[i];
      for (; c < len; c++) {
        let r;
        if (n.nodeType === 3) { range.setStart(n, c); range.setEnd(n, c + 1); r = range.getBoundingClientRect(); } else r = n.getBoundingClientRect();
        if (!r.width && !r.height) continue; // 改行など、表示されない文字
        const x = (r.left + r.right) / 2;
        const sx = this.frame.contentWindow.scrollX;
        return Math.max(0, Math.floor((this.rtl ? this.w - (x + sx) : x + sx) / this.w));
      }
    }
    return this.n - 1;
  }

  offsetOf(frag) {
    const t = this.doc.getElementById(frag) || this.doc.getElementsByName(frag)[0];
    return t ? this.offsetIn(t) : 0;
  }

  // 要素 t の中、またはその後ろで最初に現れる文字の位置
  offsetIn(t) {
    let lo = 0, hi = this.nodes.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1, n = this.nodes[mid].n;
      const after = t.contains(n) || t.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING;
      after ? hi = mid : lo = mid + 1;
    }
    return this.nodes[lo]?.at ?? Math.max(0, this.len - 1);
  }

  excerpt(o, max = 46) {
    let text = '', block = null;
    for (let i = this.nodeAt(o), c = o - (this.nodes[i]?.at ?? 0); i < this.nodes.length && text.length < max; i++, c = 0)
      if (this.nodes[i].n.nodeType === 3) {
        const own = this.nodes[i].n.parentElement.closest('p,div,li,td,h1,h2,h3,h4,h5,h6');
        text += (block && own !== block ? ' ' : '') + this.nodes[i].n.data.slice(c).replace(/\s+/g, ' '); // 見出しと本文がくっつかないようにする
        block = own;
      }
    return text.trim().slice(0, max);
  }

  info() {
    const frags = {};
    for (const t of book.flat) if (t.s === this.s && t.frag) frags[t.frag] = this.offsetOf(t.frag);
    const info = { n: this.n, starts: this.starts, frags };
    if (book.auto) Object.assign(info, { heads: findHeads(this), first: this.excerpt(0, 20) });
    return info;
  }

  scroll(local) { this.frame.contentWindow.scrollTo((this.rtl ? -1 : 1) * local * this.w, 0); }
  render(local) {
    const c = clamp(local, 0, this.n - 1);
    this.scroll(this.rtl === rtl ? c : Math.round(c)); // 文字の流れと逆向きに送る設定のときは、途中の動きを省く
    place(this.el, local - c);
  }
  destroy() { this.el.remove(); }
}

/** 固定ページ(漫画・表紙・挿絵)。1枚または見開き2枚を画面に収める */
class ImageView {
  constructor(unit, parent) {
    this.secs = unit.secs;
    this.solo = unit.solo;                                  // 1枚だけのとき、本の中では左右どちらのページか(-1=左, 1=右)
    this.n = 1;
    this.starts = [0];
    this.el = newView('');
    parent.append(this.el);
  }

  async load() {
    const pages = this.secs.map(s => {
      const { fixed, w, h, image } = book.sections[s];
      const size = w && h ? [w, h] : fixed && !image ? [1200, 1600] : [Math.round(W), Math.round(H)];
      return { s, image, w: size[0], h: size[1] };
    });
    if (rtl) pages.reverse();
    // 見開きの2枚は、綴じ目がいつも画面の中央に来るように並べる
    const height = Math.min(H, ...pages.map(p => W / pages.length * p.h / p.w));
    let x = W / 2 - height * pages[0].w / pages[0].h / (pages.length === 1 ? 2 : 1);
    this.rects = [];
    await Promise.all(pages.map(async p => {
      const f = makeFrame(this.el, p.w, p.h), z = height / p.h;
      f.style.transform = `translate(${x}px,${(H - height) / 2}px) scale(${z})`;
      this.rects.push({ x, y: (H - height) / 2, w: p.w * z, h: height });
      x += p.w * z;
      const doc = await loadFrame(f, book.sections[p.s].url);
      addStyle(doc, p.image ? SINGLE_CSS : 'html,body{margin:0;overflow:hidden!important}');
      if (p.image) for (const svg of doc.querySelectorAll('svg')) if (svg.getAttribute('preserveAspectRatio') === 'none') svg.removeAttribute('preserveAspectRatio');
    }));
    addTint(this.el);
  }
  offsetOf() { return 0; }
  excerpt() { return ''; }
  info() { return { n: 1, starts: [0], frags: {} }; }
  scroll() {}
  render(local) { place(this.el, local); }
  destroy() { this.el.remove(); }
}

function place(e, off) {
  const visible = Math.abs(off) < 0.9999;
  e.style.visibility = visible ? 'visible' : 'hidden';
  if (visible) e.style.transform = `translateX(${off * W * (rtl ? -1 : 1)}px)`;
}

const makeView = (unit, parent) => new (unit.image ? ImageView : TextView)(unit, parent);

// ---------- 本の構成 ----------
function buildUnits() {
  spread = settings.spread === 'auto' ? W > H * 1.15 : settings.spread === '2';
  units = [];
  unitOf = [];
  const side1 = rtl ? 1 : -1; // 見開きで先に読む側
  const push = (secs, image, solo = -side1) => {
    for (const s of secs) unitOf[s] = units.length;
    units.push({ secs, image, solo, k: image ? secs.length : spread ? 2 : 1 });
  };
  const first = rtl ? 'right' : 'left';
  let wait = -1;
  const flush = () => { if (wait >= 0) push([wait], true, side1); wait = -1; };
  book.sections.forEach((sec, i) => {
    if (!sec.fixed) { flush(); return push([i], sec.image); }
    const alone = !spread || sec.side === 'center' || sec.w > sec.h || (i === 0 && sec.side !== first);
    if (alone) { flush(); return push([i], true); }
    if (sec.side === first) { flush(); wait = i; } else if (wait >= 0) { push([wait, i], true); wait = -1; } else if (sec.side) push([i], true); else wait = i;
  });
  flush();
}

const unitInfo = u => units[u].image ? { n: 1, starts: [0], frags: {} } : measured[units[u].secs[0]];
let perScreen = 0;
function count(u) {
  const m = unitInfo(u);
  return m ? m.n : Math.max(1, Math.round(book.sections[units[u].secs[0]].len / perScreen));
}
function refreshTotals() {
  let len = 0, n = 0;
  measured.forEach((m, s) => { if (m && book.sections[s].len > 300) { len += book.sections[s].len; n += m.n; } });
  perScreen = n ? len / n : Math.max(80, W * H / (600 * settings.scale ** 2));
  let g = 0, p = 1;
  units.forEach((u, i) => { u.g = g; u.p = p; const c = count(i); g += c; p += c * u.k; });
  book.screens = g;
  book.pages = p - 1;
  book.exact = units.every((_, i) => unitInfo(i));
}

const localOf = (u, o) => {
  const st = unitInfo(u)?.starts;
  if (!st) return Math.min(count(u) - 1, Math.floor(o / Math.max(1, book.sections[units[u].secs[0]].len) * count(u)));
  let i = st.length - 1;
  while (i > 0 && st[i] > o) i--;
  return i;
};
const locate = loc => { const u = unitOf[loc.s] ?? 0; return { u, l: localOf(u, loc.o) }; };
const globalOf = loc => { const { u, l } = locate(loc); return units[u].g + l; };
const locatorAt = (u, l) => ({ s: units[u].secs[0], o: unitInfo(u)?.starts[l] ?? 0 });
const fromGlobal = g => {
  let u = units.findIndex((x, i) => g < x.g + count(i));
  if (u < 0) u = units.length - 1;
  return { u, l: clamp(g - units[u].g, 0, count(u) - 1) };
};
const pageText = (u, l) => {
  const a = units[u].p + l * units[u].k;
  return units[u].k === 2 ? `${a}–${a + 1}` : `${a}`;
};
const tocLoc = t => ({ s: t.s, o: t.o ?? (t.frag ? measured[t.s]?.frags[t.frag] ?? 0 : 0) });
function chapterAt(u, l) {
  let hit = -1;
  const g = units[u].g + l;
  book.flat.forEach((t, i) => { if (t.s >= 0 && globalOf(tocLoc(t)) <= g) hit = i; });
  return hit;
}

// 全ページ数を出すため、裏で1章ずつ組んで数える
async function measureAll() {
  const my = epoch, b = book;
  for (let s = 0; s < b.sections.length; s++) {
    if (my !== epoch || b !== book) return;
    if (units[unitOf[s]].image || measured[s]) continue;
    while (busy > 0 || press) { await sleep(60); if (my !== epoch || b !== book) return; }
    const v = makeView(units[unitOf[s]], $('probe'));
    try {
      await v.load();
      if (my !== epoch || b !== book) return;
      measured[s] = v.info();
    } catch (e) {
      if (my !== epoch || b !== book) return;
      measured[s] = { n: 1, starts: [0], frags: {} };
      send('log', { text: `計測失敗 ${b.sections[s].path}: ${e.message}` });
    } finally { v.destroy(); }
    refreshTotals();
    refreshToc(false);
    updateSeek();
    await sleep(0);
  }
  if (my !== epoch || b !== book) return;
  refreshTotals();
  refreshToc(true);
  updateUi();
  save();
}

// ---------- ページ移動 ----------
let busy = 0, chain = Promise.resolve();
// 移動の処理は必ず1つずつ順番に行う。連打しても飛ばない・戻らない
function enqueue(fn) {
  busy++;
  chain = chain.then(fn).catch(e => { send('log', { text: String(e.stack || e) }); toast(e.message); }).finally(() => { busy--; });
  return chain;
}

async function ensure(u) {
  let p = pool.get(u);
  if (!p) {
    const view = makeView(units[u], $('pages'));
    p = { view, ok: false };
    p.ready = view.load().then(() => {
      p.ok = true;
      if (pool.get(u) === p && !view.secs && !measured[view.s]) { measured[view.s] = view.info(); refreshTotals(); }
    });
    pool.set(u, p);
  }
  try { await p.ready; } catch (e) {
    if (pool.get(u) === p) pool.delete(u);
    p.view.destroy();
    throw e;
  }
  return p.view;
}

function dropViews() {
  dropSpares();
  for (const p of pool.values()) p.view.destroy();
  pool.clear();
}

// f: いまの画面から何画面ぶん動いているか(-1〜1)
function render(f = 0) {
  for (const [u, p] of pool) {
    if (!p.ok) continue;
    if (u === cur.u) p.view.render(cur.l + f);
    else if (u === cur.u + 1) p.view.render(cur.l + f - count(cur.u));
    else if (u === cur.u - 1) p.view.render(cur.l + f + p.view.n);
    else p.view.el.style.visibility = 'hidden';
  }
}

function settle(keepAnchor) {
  if (wrapFrom && (cur.u !== units.length - 1 || cur.l !== count(cur.u) - 1)) { wrapFrom = 0; hideToast(); }
  if (!keepAnchor) anchor = locatorAt(cur.u, cur.l);
  for (const [u, p] of pool) if (Math.abs(u - cur.u) > 1) { p.view.destroy(); pool.delete(u); }
  render();
  updateUi();
  save();
  const near = [cur.u + 1, cur.u - 1].filter(u => units[u]).map(u => ensure(u).then(() => { if (!busy && !press) render(); }, () => {}));
  Promise.all(near).then(() => prepareSpares());
}

async function show(u, pickLocal, keepAnchor) {
  const slow = setTimeout(() => { $('loading').hidden = false; }, 250);
  try {
    const v = await ensure(u);
    cur = { u, l: clamp(pickLocal(v), 0, v.n - 1) };
    setZoom(1);
    settle(keepAnchor);
  } finally { clearTimeout(slow); $('loading').hidden = true; }
}

let dragF = 0;
// 最後のページでもう一度送ると最初へ戻る。連打や押しっぱなしの勢いでは戻らないように、案内を出してから少し間を置いた操作だけを数える
let wrapFrom = 0;
const turn = (dir, held) => { const asked = performance.now(); return enqueue(async () => {
  if (!book) return;
  const inside = cur.l + dir >= 0 && cur.l + dir < count(cur.u);
  const target = inside ? cur.u : cur.u + dir;
  if (!units[target]) {
    await animate(dragF, 0);
    if (dir < 0) return toast(T('firstPage'), 1200);
    if (wrapFrom && !held && asked > wrapFrom + 450 && asked < wrapFrom + 8000) {
      wrapFrom = 0;
      hideToast();
      remember();
      return show(0, () => 0);
    }
    if (!wrapFrom || asked >= wrapFrom + 8000) wrapFrom = performance.now();
    return toast(T('lastPage'), 8000);
  }
  const v = await ensure(target);
  if (settings.flip && zoom === 1 && flipping?.dir !== dir && busy < 2) {
    if (!startFlip(dir)?.enough) { await Promise.race([prepareSpares(true), sleep(280)]); startFlip(dir); }
  }
  await animate(dragF, dir);
  cur = { u: target, l: inside ? cur.l + dir : dir > 0 ? 0 : v.n - 1 };
  if (zoom > 1) setPan(panX, 0);
  settle();
}); };

async function animate(from, to) {
  dragF = 0;
  // めくる動きは自分でスイッチを入れて使うものなので、Windows の「アニメーション効果」がオフでも動かす
  if ((flipping || !matchMedia('(prefers-reduced-motion: reduce)').matches) && !document.hidden) {
    const t0 = performance.now(), ms = (!flipping ? 190 : settings.flipStyle === 'thumb' ? 450 : 680) * Math.max(0.4, Math.abs(to - from));
    const ease = flipping && to ? flipEase(from) : t => 1 - (1 - t) ** 3;
    for (let t = 0; t < 1 && busy < 2;) {
      await Promise.race([new Promise(requestAnimationFrame), sleep(100)]);
      t = Math.min(1, (performance.now() - t0) / ms);
      paint(from + (to - from) * ease(t));
    }
  }
  if (flipping) endFlip();
  render(to);
}

const remember = () => { history.push({ ...anchor }); if (history.length > 50) history.shift(); };
const goLoc = (loc, rec = true) => enqueue(async () => {
  if (!book) return;
  if (rec) remember();
  const u = unitOf[loc.s] ?? 0;
  await show(u, () => localOf(u, loc.o));
});
const goFrag = (s, frag) => enqueue(async () => {
  if (!book) return;
  remember();
  const u = unitOf[s];
  await show(u, v => frag ? localOf(u, v.offsetOf(frag)) : 0);
});
const goGlobal = g => enqueue(async () => {
  if (!book) return;
  const { u, l } = fromGlobal(clamp(g, 0, book.screens - 1)), n = count(u);
  if (u === cur.u && l === cur.l) return;
  remember();
  await show(u, v => v.n === n ? l : Math.round(l * v.n / n)); // 未計測の章は割合で合わせる
});
const goBack = () => { const loc = history.pop(); if (loc) goLoc(loc, false); };

// ---------- 組み直し(窓の大きさ・文字サイズ・設定の変更) ----------
function relayout() {
  return enqueue(async () => {
    if (!book) return;
    epoch++;
    dropViews();
    $('probe').replaceChildren();
    W = $('stage').clientWidth;
    H = $('stage').clientHeight;
    if (!W || !H) return;
    buildUnits();
    const key = [W, H, settings.scale, settings.spread, settings.font, settings.margin].join();
    if (!measureCache.has(key)) {
      if (measureCache.size > 5) measureCache.delete(measureCache.keys().next().value);
      measureCache.set(key, []);
    }
    measured = measureCache.get(key);
    refreshTotals();
    const u = unitOf[anchor.s] ?? 0;
    // 読んでいた文字の位置(anchor)は動かさない。何度サイズを変えても元の場所に戻れる
    await show(u, () => localOf(u, anchor.o), true);
    measureAll();
  });
}
let resizeTimer;
new ResizeObserver(() => {
  if (!book || ($('stage').clientWidth === W && $('stage').clientHeight === H)) return;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(relayout, 140);
}).observe($('stage'));

// ---------- 本を開く・閉じる ----------
const openBook = path => enqueue(async () => {
  if (!path) return;
  let b;
  toast(T('loading'), 20000);
  try { b = await rpc('open', { path }); } catch (e) { toast(e.message, 7000); return; }
  hideToast();
  closeViews();
  book = b;
  book.flat = [];
  (function walk(list, depth) { for (const t of list) { book.flat.push(Object.assign(t, { depth })); walk(t.children, depth + 1); } })(b.toc, 0);
  const st = b.state || {};
  // 目次がない、または1項目しかない本は、見出しから自動で作る。一度作ったら保存しておく
  book.auto = book.flat.filter(t => t.s >= 0).length < 2;
  book.tocDone = !book.auto || !!st.autoToc;
  if (book.auto) book.flat = st.autoToc || [];
  folds = st.folds || [];
  marks = st.marks || [];
  anchor = b.sections[st.pos?.s] ? st.pos : { s: 0, o: 0 };
  document.body.classList.remove('home');
  $('title').textContent = b.author ? `${b.title} — ${b.author}` : b.title;
  W = $('stage').clientWidth;
  H = $('stage').clientHeight;
  book.autoRtl = b.dir === 'rtl' || await looksVertical();
  book.dirPref = st.dir || '';
  applyDirection();
  buildToc();
  loadSideShelf();
  relayout();
});

// 進む向き。手動で選んだ向き(本ごとに記憶)があれば、それを優先する
function applyDirection() {
  rtl = book.dirPref ? book.dirPref === 'rtl' : book.autoRtl;
  document.body.classList.toggle('rtl', rtl);
  applySettings();
}
function setDirection(value) {
  if (!book) return;
  book.dirPref = value;
  applyDirection();
  measureCache.clear(); // 見開きの組み方が変わるので、数え直す
  relayout();
}

// 進む向きの指定がない本は、一番長い章を実際に組んで縦書きかどうかで決める
async function looksVertical() {
  const i = book.sections.reduce((m, s, j) => s.fixed || s.image ? m : m < 0 || s.len > book.sections[m].len ? j : m, -1);
  if (i < 0) return false;
  rtl = false;
  const v = new TextView({ secs: [i], k: 1 }, $('probe'));
  try { await v.load(); return v.vertical; } catch { return false; } finally { v.destroy(); }
}

function closeViews() {
  $('tip').hidden = true;
  save();
  epoch++;
  dropViews();
  $('probe').replaceChildren();
  measureCache.clear();
  measured = [];
  history = [];
  wrapFrom = 0;
  hideToast();
  book = null;
}
const goHome = () => enqueue(async () => {
  closeViews();
  if (document.body.classList.contains('full')) toggleFull();
  document.body.classList.add('home');
  $('title').textContent = T('library');
  showStatus();
  buildShelf($('shelf'), await rpc('close'));
});

function save() {
  if (!book || !units.length) return;
  const g = units[cur.u] ? units[cur.u].g + cur.l : 0;
  const progress = book.screens > 1 ? Math.round(g / (book.screens - 1) * 100) : 100;
  send('save', { id: book.id, state: { title: book.title, pos: anchor, progress, pages: book.exact ? book.pages : undefined, dir: book.dirPref || undefined, folds, marks, autoToc: book.auto && book.tocDone ? book.flat : undefined } });
}
const saveSettings = () => send('settings', { value: settings });

// ---------- 折り目とブックマーク ----------
const onScreen = loc => { const p = locate(loc); return p.u === cur.u && p.l === cur.l; };
const sortLocs = list => list.sort((a, b) => a.s - b.s || a.o - b.o);
function toggleFold() {
  const rest = folds.filter(f => !onScreen(f));
  folds = rest.length < folds.length ? rest : sortLocs([...folds, { ...anchorHere() }]);
  updateUi();
  save();
}
const anchorHere = () => onScreen(anchor) ? anchor : locatorAt(cur.u, cur.l);
function toggleMark() {
  const rest = marks.filter(m => !onScreen(m));
  if (rest.length < marks.length) { marks = rest; toast(T('markRemoved'), 1200); } else {
    const loc = anchorHere(), t = book.flat[chapterAt(cur.u, cur.l)];
    marks = sortLocs([...marks, { s: loc.s, o: loc.o, chapter: t ? tocLabel(t) : book.title, text: pool.get(cur.u)?.view.excerpt(loc.o) || '', note: '', at: new Date().toISOString() }]);
    toast(T('markAdded'), 1200);
  }
  updateUi();
  save();
}

// ---------- 画面の更新 ----------
const posCss = g => `${(rtl ? 1 - g : g) * 100}%`;
const ratio = g => book.screens > 1 ? g / (book.screens - 1) : 0;

function updateSeek() {
  if (!book || !units[cur.u]) return;
  const g = units[cur.u].g + cur.l, r = ratio(g);
  if (!seeking) $('thumb').style.left = posCss(r);
  Object.assign($('fill').style, { width: r * 100 + '%', left: rtl ? 'auto' : 0, right: rtl ? 0 : 'auto' });
  $('count').textContent = `${pageText(cur.u, cur.l)} / ${book.exact ? '' : '≈ '}${book.pages}`;
  $('track').setAttribute('aria-valuemax', book.screens);
  $('track').setAttribute('aria-valuenow', g + 1);
  $('track').setAttribute('aria-valuetext', $('count').textContent);
  updateChapters(g);
  $('folds').replaceChildren(...folds.map(f => {
    const p = locate(f);
    const b = el('button', { title: `${T('fold')}: ${T('page', pageText(p.u, p.l))} — ${T('unfold')}` });
    b.style.left = posCss(ratio(units[p.u].g + p.l));
    b.onclick = () => goLoc(f);
    b.oncontextmenu = e => { e.preventDefault(); e.stopPropagation(); folds = folds.filter(x => x !== f); updateUi(); save(); };
    return b;
  }));
}

// シークバーに重ねる目次の区切りと、その下の章の名前
let chapterKey = '';
function updateChapters(g) {
  const width = track.clientWidth, list = book.flat.filter(t => t.s >= 0).map(t => ({ t, g: globalOf(tocLoc(t)) }));
  const top = list.length ? Math.min(...list.map(x => x.t.depth)) : 0, tops = list.filter(x => x.t.depth === top);
  const key = [width, rtl, lang.code, book.screens, book.id, ...list.map(x => x.g + x.t.label)].join();
  if (key !== chapterKey) {
    chapterKey = key;
    $('ticks').replaceChildren(...list.filter(x => x.g > 0).map(x => {
      const i = el('i', { className: x.t.depth > top ? 'sub' : '' });
      i.style.left = posCss(ratio(x.g));
      return i;
    }));
    $('chaps').replaceChildren(...tops.flatMap((x, i) => {
      const a = ratio(x.g), b = i + 1 < tops.length ? ratio(tops[i + 1].g) : 1, w = (b - a) * width;
      if (w < 36) return []; // 狭くて読めない区切りは、名前を出さない(マウスを乗せると案内に出る)
      const e = el('button', { textContent: tocLabel(x.t), title: tocLabel(x.t) });
      e.tabIndex = -1;
      e.dataset.from = x.g;
      e.dataset.to = i + 1 < tops.length ? tops[i + 1].g : Infinity;
      Object.assign(e.style, { left: posCss(rtl ? b : a), width: w - 2 + 'px' });
      e.onclick = () => goToc(x.t);
      return [e];
    }));
  }
  for (const e of $('chaps').children) e.classList.toggle('on', g >= +e.dataset.from && g < +e.dataset.to);
}

function showStatus() {
  const ready = !book || book.exact;
  $('status').replaceChildren(el('span', { className: 'dot' + (ready ? ' on' : '') }), T(ready ? 'ready' : 'counting'));
  $('homeBtn').classList.toggle('active', !book);
  $('homeBtn').textContent = T(book ? 'closeBook' : 'library');
  $('side').classList.toggle('hidden', !settings.side);
}

function updateUi() {
  if (!book || !units[cur.u]) return;
  updateSeek();
  const folded = folds.some(onScreen);
  $('foldBtn').classList.toggle('on', folded);
  $('ear').classList.toggle('on', folded);
  $('markBtn').classList.toggle('on', marks.some(onScreen));
  $('backBtn').hidden = !history.length;
  showStatus();
  for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', b.dataset.tab === settings.tab);
  $('sideShelf').hidden = settings.tab !== 'shelf';
  $('toc').hidden = settings.tab !== 'toc';
  $('tocNote').hidden = settings.tab !== 'toc' || !book.auto;
  $('tocNote').textContent = T(book.tocDone ? 'tocAuto' : 'tocSearching');
  $('marks').hidden = settings.tab !== 'marks';

  const now = chapterAt(cur.u, cur.l);
  [...$('toc').children].forEach((b, i) => {
    const t = book.flat[i], on = i === now;
    if (t.s >= 0) { const p = locate(tocLoc(t)); b.lastChild.textContent = units[p.u].p + p.l * units[p.u].k; }
    if (on && !b.classList.contains('active')) b.scrollIntoView({ block: 'nearest' });
    b.classList.toggle('active', on);
  });
  if (!$('marks').contains(document.activeElement)) buildMarks();
}

// 自動目次は、章の計測が進むのに合わせて増えていく
function refreshToc(done) {
  if (!book.auto || book.tocDone) return;
  const list = assembleToc(book.sections, measured, done);
  if (list.length === book.flat.length && !done) return;
  book.flat = list;
  book.tocDone = done;
  buildToc();
  if (!done) updateUi();
}

function buildToc() {
  $('toc').replaceChildren(...book.flat.map(t => {
    const b = el('button', { className: 'item toc', disabled: t.s < 0 }, el('span', { textContent: tocLabel(t) }), el('em'));
    b.style.paddingInlineStart = 10 + t.depth * 14 + 'px';
    b.onclick = () => goToc(t);
    return b;
  }));
}

const goToc = t => t.o == null ? goFrag(t.s, t.frag) : goLoc({ s: t.s, o: t.o });

function buildMarks() {
  if (!marks.length) return $('marks').replaceChildren(el('div', { className: 'none', textContent: T('noMarks') }));
  $('marks').replaceChildren(...marks.map(m => {
    const p = locate(m);
    const go = el('button', {}, el('b', { textContent: m.chapter }), ' ', el('em', { textContent: T('page', pageText(p.u, p.l)) }), el('p', { textContent: m.text }));
    go.onclick = () => goLoc(m);
    const note = el('input', { value: m.note || '', placeholder: T('note') });
    note.setAttribute('aria-label', T('note'));
    note.oninput = () => { m.note = note.value; save(); };
    const del = el('button', { textContent: T('delete') });
    del.onclick = () => { marks = marks.filter(x => x !== m); del.blur(); updateUi(); save(); };
    return el('div', { className: 'mark' }, go, el('div', { className: 'ops' }, note, del));
  }));
}

// 書架のリスト。左に表紙、右に本の情報。同じ名前の本は1件にまとめ、押すと下に開く
const groupOpen = new Map(); // 手で開閉したグループ。触っていなければ、読んでいる本のグループだけ開く
function buildShelf(ul, list) {
  if (ul === $('shelf')) $('empty').hidden = list.length > 0;
  const day = t => new Date(t).toLocaleDateString(lang.code + '-u-ca-gregory', { year: 'numeric', month: 'numeric', day: 'numeric' });
  const line = (...parts) => { const t = parts.filter(Boolean).join('・'); return t ? [el('small', { textContent: t, title: t })] : []; };
  const coverOf = x => el('span', { className: 'cover' }, x.cover ? el('img', { src: `/cover/${x.id}.jpg`, alt: '' }) : el('span', { textContent: x.title }));
  const item = x => {
    const done = el('i');
    done.style.width = (x.progress || 0) + '%';
    const info = el('span', { className: 'info' }, el('b', { textContent: x.title }), ...line(x.author), ...line(x.publisher),
      ...line(x.pages && T('pages', x.pages), x.size && (x.size < 1e6 ? `${Math.ceil(x.size / 1e3)}KB` : `${(x.size / 1e6).toFixed(1)}MB`)),
      el('span', { className: 'bar' }, done), ...line(x.progress ? `${x.progress}%` : T('unread'), x.last && T('readOn', day(x.last))));
    const b = el('button', { className: 'book', title: x.path }, coverOf(x), info);
    b.onclick = () => { if (book?.id !== x.id) openBook(x.path); };
    const del = el('button', { className: 'del iconbtn', title: T('remove'), innerHTML: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>' });
    del.setAttribute('aria-label', T('remove'));
    del.onclick = async () => buildShelf(ul, await rpc('forget', { id: x.id }));
    return el('li', { className: book?.id === x.id ? 'now' : '' }, b, del);
  };
  const group = ({ key, name, recent, books }) => {
    const items = books.map(item), authors = new Set(books.map(x => x.author));
    items.forEach(li => li.classList.add('vol'));
    const b = el('button', { className: 'book' }, coverOf(books[0]), el('span', { className: 'info' }, el('b', { textContent: name }), ...line(authors.size === 1 && books[0].author),
      ...line(T('books', books.length)), ...line(recent.last && T('readOn', day(recent.last)))), el('span', { className: 'chev', innerHTML: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>' }));
    const show = on => { b.setAttribute('aria-expanded', on); items.forEach(li => { li.hidden = !on; }); };
    b.onclick = () => { const on = b.getAttribute('aria-expanded') !== 'true'; groupOpen.set(key, on); show(on); };
    show(groupOpen.get(key) ?? books.some(x => x.id === book?.id));
    return [el('li', { className: 'group' + (books.some(x => x.id === book?.id) ? ' now' : '') }, b), ...items];
  };
  ul.replaceChildren(...settings.group ? groupBooks(list).flatMap(x => x.book ? [item(x.book)] : group(x)) : list.map(item));
}
const loadSideShelf = async () => buildShelf($('sideShelf'), await rpc('library'));
const refreshShelf = async () => book ? loadSideShelf() : buildShelf($('shelf'), await rpc('library'));

// ---------- 拡大 ----------
let zoom = 1, panX = 0, panY = 0;
function setPan(x, y) {
  panX = clamp(x, W * (1 - zoom), 0);
  panY = clamp(y, H * (1 - zoom), 0);
  $('pages').style.transform = zoom === 1 ? '' : `translate(${panX}px,${panY}px) scale(${zoom})`;
}
function setZoom(z, x = W / 2, y = H / 2) {
  z = clamp(Math.abs(z - 1) < 0.04 ? 1 : z, 1, 5);
  const r = z / zoom;
  zoom = z;
  setPan(x - (x - panX) * r, y - (y - panY) * r);
  $('zoomVal').textContent = Math.round(z * 100) + '%';
  $('hit').classList.toggle('zoomed', z > 1);
}
function setScale(v) {
  settings.scale = clamp(Math.round(v * 10) / 10, 0.5, 3);
  saveSettings();
  applySettings();
  relayout();
}

// ---------- マウス・タッチ ----------
let press = null;
const hit = $('hit');

function linkAt(x, y) {
  for (const f of pool.get(cur.u)?.view.el.querySelectorAll('iframe') || []) {
    const r = f.getBoundingClientRect();
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
    const z = r.width / f.clientWidth;
    return f.contentDocument?.elementFromPoint((x - r.left) / z, (y - r.top) / z)?.closest('a[href],a[*|href]') || null;
  }
  return null;
}
function follow(a) {
  const raw = a.getAttribute('href') || a.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '';
  let url;
  try { url = new URL(raw, a.baseURI); } catch { return; }
  const base = location.origin + book.base;
  if (!url.href.startsWith(base)) { if (/^(https?|mailto):$/.test(url.protocol)) send('external', { url: url.href }); return; }
  const path = decodeURIComponent(url.href.slice(base.length).split(/[?#]/)[0]);
  const s = book.sections.findIndex(x => x.path.toLowerCase() === path.toLowerCase());
  if (s >= 0) goFrag(s, decodeURIComponent(url.hash.slice(1)));
}

hit.addEventListener('pointerdown', e => {
  if (e.button || !book) return;
  if (innerWidth <= 720 && settings.side) return actions.side(); // 狭い画面では、外側を押すとサイドバーを閉じる
  hit.setPointerCapture(e.pointerId);
  press = { x: e.clientX, y: e.clientY, px: panX, py: panY, t: performance.now(), moved: false };
});
hit.addEventListener('pointermove', e => {
  if (!press) return hit.classList.toggle('link', !!linkAt(e.clientX, e.clientY));
  const dx = e.clientX - press.x, dy = e.clientY - press.y;
  if (!press.moved && Math.hypot(dx, dy) < 6) return;
  press.moved = true;
  hit.classList.add('drag');
  if (zoom > 1) return setPan(press.px + dx, press.py + dy);
  if (busy) return;
  let f = dx / W * (rtl ? 1 : -1);
  const end = f > 0 ? cur.u === units.length - 1 && cur.l === count(cur.u) - 1 : cur.u === 0 && cur.l === 0;
  if (end) f *= 0.2;
  if (f && !end && flipping?.dir !== Math.sign(f)) { if (flipping) endFlip(); startFlip(Math.sign(f)); }
  paint(dragF = end ? f : holdBack(clamp(f, -1, 1)));
});
function release(e, cancel) {
  if (!press) return;
  const p = press, dx = e.clientX - p.x;
  press = null;
  hit.classList.remove('drag');
  if (cancel) { dragF = 0; return paint(0); }
  if (!p.moved) {
    const a = linkAt(e.clientX, e.clientY);
    if (a) return follow(a);
    const left = e.clientX - hit.getBoundingClientRect().left < W / 2;
    return turn(left === rtl ? 1 : -1);
  }
  if (zoom > 1 || busy) { dragF = 0; return; }
  const speed = Math.abs(dx) / (performance.now() - p.t);
  const need = flipping && settings.flipStyle === 'thumb' ? 30 : W * 0.12; // 親指で送る動きは、少しずらして離すだけでめくれる
  if (Math.abs(dx) > need || (Math.abs(dx) > 24 && speed > 0.4)) turn((dx > 0) === rtl ? 1 : -1);
  else enqueue(() => animate(dragF, 0));
}
hit.addEventListener('pointerup', e => release(e, false));
hit.addEventListener('pointercancel', e => release(e, true));

let wheelAt = 0;
$('stage').addEventListener('wheel', e => {
  e.preventDefault();
  if (!book || !e.deltaY && !e.deltaX) return;
  const r = hit.getBoundingClientRect();
  if (e.ctrlKey) return setZoom(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX - r.left, e.clientY - r.top);
  if (zoom > 1) return setPan(panX - e.deltaX, panY - e.deltaY);
  const now = performance.now();
  if (now - wheelAt < 110 || busy > 1) return;
  wheelAt = now;
  turn((e.deltaY || (rtl ? -e.deltaX : e.deltaX)) > 0 ? 1 : -1);
}, { passive: false });
addEventListener('wheel', e => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });

// ---------- シークバー ----------
let seeking = false;
const track = $('track');
function seekAt(e) {
  const r = track.getBoundingClientRect();
  const x = clamp((e.clientX - r.left) / r.width, 0, 1);
  return Math.round((rtl ? 1 - x : x) * (book.screens - 1));
}
function showTip(e) {
  const g = seekAt(e), { u, l } = fromGlobal(g), t = book.flat[chapterAt(u, l)];
  $('tip').textContent = `${T('page', pageText(u, l))}${t ? '  ' + tocLabel(t) : ''}`;
  $('tip').hidden = false;
  const r = $('seek').getBoundingClientRect(), half = $('tip').offsetWidth / 2 + 6;
  $('tip').style.left = clamp(e.clientX - r.left, half, r.width - half) + 'px';
  return g;
}
track.addEventListener('pointerdown', e => {
  if (e.button || !book || e.target.closest('#folds button,#chaps button')) return;
  track.setPointerCapture(e.pointerId);
  seeking = true;
  $('thumb').style.left = posCss(ratio(showTip(e)));
});
track.addEventListener('pointermove', e => {
  if (!book) return;
  const g = showTip(e);
  if (seeking) $('thumb').style.left = posCss(ratio(g));
});
track.addEventListener('pointerup', e => {
  if (!seeking) return;
  seeking = false;
  $('tip').hidden = true;
  goGlobal(seekAt(e)).then(updateSeek);
});
track.addEventListener('pointercancel', () => { seeking = false; $('tip').hidden = true; updateSeek(); });
track.addEventListener('pointerleave', () => { if (!seeking) $('tip').hidden = true; });
// シークバーの右クリックで、そのページへ移動せずに折り目を付ける
track.addEventListener('contextmenu', e => {
  e.preventDefault();
  if (!book) return;
  const { u, l } = fromGlobal(seekAt(e));
  if (!unitInfo(u)) return toast(T('wait'));
  const loc = locatorAt(u, l);
  if (!folds.some(f => { const p = locate(f); return p.u === u && p.l === l; })) folds = sortLocs([...folds, loc]);
  updateUi();
  save();
});

// ---------- ボタンとキーボード ----------
function toggleFull() {
  const on = document.body.classList.toggle('full');
  document.activeElement?.blur();
  send('fullscreen', { on });
}
const actions = {
  open: async () => openBook(await rpc('dialog')),
  home: () => { if (book) goHome(); }, back: goBack, fold: toggleFold, mark: toggleMark, full: toggleFull,
  side: () => { settings.side = !settings.side; saveSettings(); showStatus(); },
  zoomIn: () => setZoom(zoom * 1.25), zoomOut: () => setZoom(zoom / 1.25), zoomReset: () => setZoom(1),
  settings: () => { if ($('settings').classList.toggle('open')) loadFonts(); },
};
// 書体の一覧。設定を開くたびに取り直すので、後から入れたフォントも出る
let fontKey = '';
async function loadFonts() {
  const fonts = await rpc('fonts') || [];
  const key = JSON.stringify(fonts);
  if (key === fontKey) return;
  fontKey = key;
  const all = [{ name: '', label: T('fontBook') }, { name: 'serif', label: T('serif') }, { name: 'sans', label: T('sans') }, ...fonts];
  $('fontFaces').textContent = fonts.map((f, i) => faceCss('list-' + i, f.faces)).join('\n');
  $('fonts').replaceChildren(...all.map((f, i) => {
    const b = el('button', { type: 'button', textContent: f.label, title: f.label });
    b.setAttribute('role', 'option');
    b.dataset.font = f.name;
    // 見本を兼ねて、名前をそのフォントで表示する
    b.style.fontFamily = f.name ? `${PRESET_FONT[f.name] || `"list-${i - 3}"`},var(--font)` : '';
    b.onclick = () => { settings.font = f.name; settings.faces = f.faces; saveSettings(); applySettings(); relayout(); };
    return b;
  }));
  filterFonts();
  applySettings();
  $('fonts').querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
}
function filterFonts() {
  const q = $('fontFind').value.normalize('NFKC').toLowerCase().trim();
  for (const b of $('fonts').children) b.hidden = !`${b.textContent} ${b.dataset.font}`.normalize('NFKC').toLowerCase().includes(q);
}
$('fontFind').addEventListener('input', filterFonts);

document.addEventListener('click', e => {
  const b = e.target.closest('[data-act],[data-tab]');
  if (!e.target.closest('#settings,#setBtn')) $('settings').classList.remove('open');
  if (!b) return;
  if (b.dataset.tab) { settings.tab = b.dataset.tab; saveSettings(); updateUi(); if (settings.tab === 'shelf') loadSideShelf(); } else actions[b.dataset.act]();
  if (e.detail) b.blur(); // クリック後のスペースキーがボタンに取られないようにする
});
async function changeLang() {
  applyLang(await rpc('lang', { value: settings.lang }));
  fontKey = '';
  await loadFonts();
  applySettings();
  showStatus();
  if (!book) { $('title').textContent = T('library'); return refreshShelf(); }
  buildToc();
  updateUi();
  refreshShelf();
}
$('settings').addEventListener('change', e => {
  if (e.target.id === 'fontFind') return;
  if (e.target.id === 'lang') { settings.lang = e.target.value; saveSettings(); return changeLang(); }
  if (e.target.id === 'tint') { settings.tint = e.target.checked; saveSettings(); return applySettings(); }
  if (e.target.id === 'group') { settings.group = e.target.checked; saveSettings(); return refreshShelf(); }
  if (e.target.name === 'dir') return setDirection(e.target.value);
  if (e.target.id === 'scale') return setScale(+e.target.value);
  settings[e.target.name] = e.target.value;
  saveSettings();
  applySettings();
  relayout();
});
$('flip').addEventListener('change', () => { settings.flip = $('flip').checked; $('flip').blur(); saveSettings(); applySettings(); prepareSpares(); });
$('flipStyle').addEventListener('change', e => { settings.flipStyle = e.target.value; e.target.blur(); saveSettings(); prepareSpares(); });
$('scale').addEventListener('input', () => { $('scaleVal').textContent = Math.round($('scale').value * 100) + '%'; });
$('settings').addEventListener('submit', e => e.preventDefault());
function applySettings() {
  if (settings.theme === 'sepia') settings.theme = 'warm'; // 1.1 までの設定
  document.body.dataset.paper = settings.theme;
  document.body.toggleAttribute('data-tint', settings.tint);
  $('flip').checked = settings.flip;
  $('flipStyle').hidden = !settings.flip;
  $('tint').checked = settings.tint;
  $('group').checked = settings.group;
  $('scale').value = settings.scale;
  $('scaleVal').textContent = Math.round(settings.scale * 100) + '%';
  let label = { '': T('fontBook'), serif: T('serif'), sans: T('sans') }[settings.font] || settings.font;
  for (const b of $('fonts').children) {
    const on = b.dataset.font === settings.font;
    b.setAttribute('aria-selected', on);
    if (on) label = b.textContent;
  }
  $('fontVal').textContent = label;
  for (const i of document.querySelectorAll('.seg [type=radio]')) i.checked = (i.name === 'dir' ? book?.dirPref ?? '' : settings[i.name]) === i.value;
}

// マウスの「戻る」「進む」ボタン: 戻る=前のページ、進む=次のページ(本の進む向きによらない)
for (const type of ['mousedown', 'mouseup', 'auxclick']) addEventListener(type, e => {
  if (e.button !== 3 && e.button !== 4) return;
  e.preventDefault();
  if (type === 'mousedown' && book && !press) turn(e.button === 4 ? 1 : -1);
}, true);

document.addEventListener('keydown', e => {
  // マウスの設定ソフトによっては、戻る・進むボタンがキー入力として届く
  const page = { BrowserBack: -1, BrowserForward: 1 }[e.key] || (e.altKey && { ArrowLeft: -1, ArrowRight: 1 }[e.key]);
  if (page) { e.preventDefault(); if (book && !(e.repeat && busy > 1)) turn(page, e.repeat); return; }
  if (e.target.matches('input:not([type=radio],[type=range])')) { if (e.key === 'Enter' || e.key === 'Escape') e.target.blur(); return; }
  if (e.ctrlKey) {
    const a = { o: 'open', '+': 'zoomIn', ';': 'zoomIn', '=': 'zoomIn', '-': 'zoomOut', 0: 'zoomReset' }[e.key.toLowerCase()];
    if (a && (a === 'open' || book)) { e.preventDefault(); actions[a](); }
    return;
  }
  if (!book || e.altKey || (e.target.matches('input') && e.key !== 'Escape')) return;
  if (e.key === ' ' && e.target.closest('button')) return;
  const run = {
    ArrowLeft: () => turn(rtl ? 1 : -1, e.repeat), ArrowRight: () => turn(rtl ? -1 : 1, e.repeat),
    ArrowDown: () => turn(1, e.repeat), PageDown: () => turn(1, e.repeat), ArrowUp: () => turn(-1), PageUp: () => turn(-1),
    ' ': () => turn(e.shiftKey ? -1 : 1, e.repeat), Home: () => goGlobal(0), End: () => goGlobal(book.screens - 1),
    f: toggleFold, b: toggleMark, t: actions.side, F11: toggleFull, Backspace: goBack,
    Escape: () => { if ($('settings').classList.contains('open')) $('settings').classList.remove('open'); else if (zoom > 1) setZoom(1); else if (document.body.classList.contains('full')) toggleFull(); },
  }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (!run || (e.repeat && busy > 1)) return;
  e.preventDefault();
  run();
});
document.addEventListener('mousemove', e => {
  const c = document.body.classList;
  if (!c.contains('full')) return;
  c.toggle('peekTop', e.clientY < (c.contains('peekTop') ? 50 : 6));
  c.toggle('peekBottom', e.clientY > innerHeight - (c.contains('peekBottom') ? 52 : 6));
});
document.addEventListener('contextmenu', e => { if (!e.target.matches('input')) e.preventDefault(); });

// ファイルのドロップ
let dragDepth = 0;
const hasFile = e => e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', e => { if (hasFile(e)) { dragDepth++; $('drop').hidden = false; } });
addEventListener('dragleave', e => { if (hasFile(e) && --dragDepth <= 0) { dragDepth = 0; $('drop').hidden = true; } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', async e => {
  e.preventDefault();
  dragDepth = 0;
  $('drop').hidden = true;
  if (e.dataTransfer.files.length) openBook(await rpc('drop', {}, e.dataTransfer.files));
});

// ---------- 起動 ----------
rpc('init').then(r => {
  Object.assign(settings, r.settings);
  applyLang(r.lang);
  applySettings();
  $('title').textContent = T('library');
  showStatus();
  buildShelf($('shelf'), r.library);
  if (r.start) openBook(r.start);
});
