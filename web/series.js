// 題名から巻数を取り除き、同じ名前の本をまとめる
const VOL_DIGITS = '一二三四五六七八九';
// 「12」「2.5」「1-3」「十二」「II」を数にする。範囲は先頭の巻で並べる
function volumeNumber(s) {
  if (/^\d/.test(s)) return parseFloat(s);
  const r = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'].indexOf(s.toUpperCase());
  if (r >= 0) return r + 1;
  const [a, b] = s.includes('十') ? s.split('十') : ['', s];
  return (s.includes('十') ? (a ? VOL_DIGITS.indexOf(a) + 1 : 1) * 10 : 0) + VOL_DIGITS.indexOf(b || ' ') + 1;
}
const VOL_NUM = String.raw`(\d{1,3}(?:\.\d)?)(?:[-~〜]\d{1,3})?`, VOL_KANJI = '([一二三四五六七八九]?十?[一二三四五六七八九]?)';
const VOLUMES = [
  // 巻を示す言葉が付いた数。後ろに副題が続いてもよい
  new RegExp(String.raw`[(\[【]?(?:(?<!全)第\s*|(?<![全\d.\-~〜]))${VOL_NUM}\s*[巻冊集](?=$|[\s)\]】:・「『\-])`),
  new RegExp(String.raw`[(\[【]?第\s*${VOL_KANJI}\s*[巻冊集](?=$|[\s)\]】:・「『\-])`),
  new RegExp(String.raw`(?<![a-z])(?:volume|vol|book|tome|band|tomo|#)\s*\.?\s*${VOL_NUM}(?![\d.])`, 'i'),
  new RegExp(String.raw`[(\[【]\s*${VOL_NUM}\s*[)\]】]`),
  // 数だけ。英数字の名前の一部と区別するため、末尾か、日本語の名前と副題の間に限る
  new RegExp(String.raw`(?:(?<=[^\x00-\x7f])|(?<=[\s:!?)\]】]))${VOL_NUM}$`),
  new RegExp(String.raw`(?<=[^\x00-\x7f]\s*)${VOL_NUM}(?=[\s:「『(])`),
  /(?<=\s)(I{1,3}|IV|VI{0,3}|IX|XI{0,2})$/,
  /(?:[(\[【\s]\s*)([上中下前後])(?:\s*[巻編])?\s*[)\]】]?(?=$|\s)/,
  /([上中下前後])[巻編](?=$|[\s)\]】])/,
];
const PARTS = { 上: 1, 前: 1, 中: 2, 下: 3, 後: 3 };

// 長さを変えずに全角の英数字と記号を半角にする(元の題名から名前を切り出すため)
const half = s => s.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/　/g, ' ')
  .replace(/[Ⅰ-Ⅻ]+$/, r => r.length === 1 ? String(r.charCodeAt(0) - 0x215f).slice(0, 1 + (r > 'Ⅸ')) : r);

function seriesOf(title) {
  const raw = title.slice(0, 300).trim();
  // 末尾の(レーベル名)などは、その前に巻数があるときだけ外す
  const tails = [raw];
  for (let t = raw, m; tails.length < 4 && (m = t.match(/[(（\[［【][^()（）\[\]［］【】]*[)）\]］】]$/)); ) tails.push(t = t.slice(0, m.index).trimEnd());
  for (const t of tails) {
    const s = half(t);
    for (const re of VOLUMES) {
      const m = s.match(re);
      if (!m?.[1]) continue;
      const name = t.slice(0, m.index).replace(/[\s　,、:：\-–—~〜・(（\[［【]+$/, '');
      if (seriesKey(name)) return { name, key: seriesKey(name), no: PARTS[m[1]] ?? volumeNumber(m[1]) };
    }
  }
  return { name: raw, key: seriesKey(raw), no: 1 };
}
const seriesKey = s => s.replace(/^【[^】]*】/, '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');

// 並びは最近読んだ順のまま、同じ名前の本を最初に出てくる位置へ集める。1冊だけなら本のまま返す
function groupBooks(list) {
  const map = new Map();
  for (const x of list) {
    const s = seriesOf(x.title), k = s.key || x.id;
    if (!map.has(k)) map.set(k, { key: k, items: [] });
    map.get(k).items.push({ x, ...s });
  }
  return [...map.values()].map(({ key, items }) => {
    if (items.length === 1) return { book: items[0].x };
    const recent = items[0].x;
    items.sort((a, b) => a.no - b.no || a.x.title.localeCompare(b.x.title, undefined, { numeric: true }));
    return { key, name: items[0].name, recent, books: items.map(i => i.x) };
  });
}
