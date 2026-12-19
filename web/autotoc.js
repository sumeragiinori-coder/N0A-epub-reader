'use strict';
// 目次のない本のための自動目次。
// 1. 見出しタグ(h1〜h6)  2. 「第◯章」「プロローグ」などの行、見出し用の class、目立って大きい短い行
// 3. どちらもなければ、ファイルの区切りごとの書き出し。画像だけの本は10ページごと

const NUM = '[0-9０-９一二三四五六七八九十百千〇零壱弐参]';
const CHAPTER = new RegExp(`^(第\\s*${NUM}+\\s*[章節话話部編篇幕回巻卷节夜場集]|その${NUM}+|[序終]章|[序終]幕|序文|序$|プロローグ|エピローグ|まえがき|はじめに|前書き|あとがき|後書き|おわりに|解説|間章|幕間|番外編|付録|奥付|[楔引]子|尾声|后记|後記|제\\s*\\d+\\s*[장화부권]|프롤로그|에필로그|(cap[ií]tulo|chapitre|kapitel|capitolo|hoofdstuk|rozdzia[łl]|kapitola|fejezet|capitolul|bölüm|bab|chương|luku|глава|розділ|часть|частина|κεφάλαιο|الفصل|פרק|فصل|अध्याय|บทที่)\\s+[\\divxlc]+(?=$|[\\s.:：])|(chapter|part|section|book)\\s*[\\divxlc]+\\b|(prologue|epilogue|preface|foreword|introduction|afterword|appendix|conclusion)\\b)`, 'i');
const ONLY_NUM = new RegExp(`^[（(〔\\[]?${NUM}{1,4}[）)〕\\].．、]?$`);
const HEAD_CLASS = /midashi|heading|chapter|(^|[-_\s])(title|subtitle|head)([-_\s\d]|$)/i;
const HEAD_MAX = 60;

// ルビの読みを除いた文字
function plainText(e) {
  const c = e.cloneNode(true);
  for (const r of c.querySelectorAll('rt,rp,script,style')) r.remove();
  return (c.textContent.trim() || [...c.querySelectorAll('img[alt]')].map(i => i.alt).join(' ')).replace(/\s+/g, ' ').trim();
}

/** 1つの章から見出しを探す。戻り値は [{ label, depth, o }] */
function findHeads(view) {
  const { doc } = view, win = view.frame.contentWindow;
  const item = (e, label, depth) => ({ label: label.slice(0, HEAD_MAX), depth, o: view.offsetIn(e) });

  const tags = [...doc.querySelectorAll('h1,h2,h3,h4,h5,h6')].map(e => [e, plainText(e)]).filter(([, t]) => t);
  if (tags.length) {
    const levels = [...new Set(tags.map(([e]) => e.localName))].sort();
    return tags.map(([e, t]) => item(e, t, Math.min(2, levels.indexOf(e.localName))));
  }

  const size = e => parseFloat(win.getComputedStyle(e).fontSize);
  const lines = [...doc.querySelectorAll('p,div,dt,li,center,td')].filter(e => e.textContent.length <= HEAD_MAX * 2 && !e.querySelector('p,div,dl,ul,ol,table,a[href]') && !e.closest('a[href]'));
  const long = [...doc.querySelectorAll('p,div')].find(e => e.textContent.length > 80 && !e.querySelector('p,div'));
  const normal = long ? size(long) : size(doc.body);
  const start = plainText(doc.body).slice(0, HEAD_MAX);
  const found = [];
  for (const e of lines) {
    const t = plainText(e);
    if (!t || t.length > HEAD_MAX) continue;
    const big = size(e.querySelector('span,b,strong,font') || e) >= normal * 1.25 || size(e) >= normal * 1.25;
    const marked = HEAD_CLASS.test(`${e.className} ${e.firstElementChild?.className || ''}`);
    const ok = (CHAPTER.test(t) && t.length <= 40 && !/[。」]$/.test(t)) || ((big || marked) && t.length <= 40) || (ONLY_NUM.test(t) && (big || marked || start.startsWith(t)));
    if (ok) found.push(item(e, t, 0));
  }
  // 見出しが4つ以上すき間なく続くのは、本の中の目次ページなので除く
  const run = found.map((h, i) => i + 1 < found.length && found[i + 1].o - h.o < 50);
  return found.filter((_, i) => {
    let a = i, b = i;
    while (a > 0 && run[a - 1]) a--;
    while (run[b]) b++;
    return b - a < 3;
  }).slice(0, 300);
}

/** 計測できた章から目次を組み立てる。done: 全部の章を計測し終えた */
function assembleToc(sections, measured, done) {
  const list = sections.flatMap((_, s) => (measured[s]?.heads || []).map(h => ({ ...h, s, frag: '' })));
  if (!done || list.length >= 2) return list;
  if (sections.every(s => s.image || s.fixed)) {
    return sections.flatMap((_, s) => s === 0 || (s + 1) % 10 === 0 ? [{ label: '', page: s + 1, depth: 0, s, o: 0, frag: '' }] : []);
  }
  return sections.flatMap((sec, s) => sec.len > 0 && measured[s]?.first ? [{ label: measured[s].first + '…', depth: 0, s, o: 0, frag: '' }] : []);
}
