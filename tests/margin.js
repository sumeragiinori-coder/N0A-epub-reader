// 余白をめくらないこと: 画像の範囲だけが動き、下に次のページが見え、始めと終わりが静止画とつながる
(async () => {
  const B = '__BOOKS__', R = {}, fails = [];
  const ok = (n, c, i) => { if (!c) fails.push(n + ' ' + JSON.stringify(i ?? '')); };
  const idle = async () => { await sleep(60); while (busy || press || (book && !book.exact)) await sleep(20); };
  const g = () => units[cur.u].g + cur.l;
  const shot = n => rpc('shot', { name: n });
  const ready = async dir => { const t = performance.now(); prepareSpares(); while (!startFlip(dir)?.enough) { if (performance.now() - t > 8000) throw new Error('準備できない'); await sleep(20); } };
  // 見えている部品それぞれの、切り抜き後の四角を調べる
  const seen = () => [...document.querySelectorAll('#pages > *')].filter(e => getComputedStyle(e).visibility === 'visible' && +e.style.opacity > 0.01).map(e => {
    const pts = e.style.clipPath.match(/polygon\((.*)\)/)[1].split(',').map(p => p.trim().split(' ').map(parseFloat)), ys = pts.map(p => p[1]), xs = pts.map(p => p[0]);
    return { cls: e.className, x1: Math.min(...xs), x2: Math.max(...xs), y1: Math.min(...ys), y2: Math.max(...ys), z: +e.style.zIndex, el: e };
  });
  try {
    settings.side = false; showStatus();
    for (const [w, h, name] of [[1500, 640, '横長'], [760, 900, '縦長']]) {
      await rpc('size', { w, h }); await sleep(400); await idle();
      for (const style of ['thumb', 'pinch']) for (const sp of ['2', '1']) {
        Object.assign(settings, { flip: true, flipStyle: style, spread: sp }); applySettings();
        await openBook(B + '/manga.epub'); await idle(); await relayout(); await idle();
        const id = `${name}_${style}_${sp}`;
        for (const [at, dir, what] of [[3, 1, '途中'], [3, -1, '戻る'], [0, 1, '表紙'], [1, -1, '表紙へ'], [sp === '2' ? 4 : 8, 1, '横長へ'], [book.screens - 2, 1, '最後へ']]) {
          await goGlobal(at); await idle(); await ready(dir);
          const A = sheet(flipping.a[0]), Z = sheet(flipping.b[0]), rs = [A[-1], A[1], Z[-1], Z[1]].filter(Boolean), top = Math.min(...rs.map(r => r.y)), bottom = Math.max(...rs.map(r => r.y + r.h));
          for (const f of [.03, .3, .6, .97]) {
            paint(f * dir);
            const s = seen();
            ok(`${id} ${what} ${f} 上下の余白は動かない`, s.every(e => e.y1 >= top - 2 && e.y2 <= bottom + 2) || style === 'pinch' && s.filter(e => e.cls.includes('view')).every(e => e.y1 >= top - 2 && e.y2 <= bottom + 2), s.map(e => [e.cls, e.y1, e.y2, top, bottom]));
            ok(`${id} ${what} ${f} 左右の余白は動かない`, s.filter(e => e.cls.startsWith('view')).every(e => { const v = [...flipping.a, ...flipping.b].find(v => v.el === e.el), q = sheet(v), xs = [q[-1], q[1]].filter(Boolean); return e.x1 >= Math.min(...xs.map(r => r.x)) - 2 && e.x2 <= Math.max(...xs.map(r => r.x + r.w)) + 2; }));
            if ((f === .3 || f === .6) && name === '横長') { await sleep(40); await shot(`m_${style}_${sp}_${what}_${f * 10}`); }
          }
          endFlip(); render(0);
        }
        await goGlobal(0); await idle(); const t = performance.now(); while (g() < book.screens - 1) { const b = g(); await turn(1); await sleep(30); if (g() !== b + 1) { ok(id + ' 通し送り', false, [b, g()]); break; } } R[id + ' 通しms/画面'] = Math.round((performance.now() - t) / (book.screens - 1));
        for (let i = 0; i < 5; i++) await turn(-1); await idle(); ok(id + ' 戻り', g() === book.screens - 6, g());
        ok(id + ' 後始末', [...document.querySelectorAll('#pages > *')].filter(e => getComputedStyle(e).visibility === 'visible').length === 1);
      }
    }
    // 文章の本に挟まる表紙
    await rpc('size', { w: 1180, h: 800 }); await sleep(400); settings.spread = 'auto'; settings.flipStyle = 'thumb'; await openBook(B + '/tate.epub'); await idle(); await relayout(); await idle(); await goGlobal(0); await idle(); await ready(1);
    for (const f of [.1, .3, .6, .9]) { paint(f); await sleep(40); await shot('m_tate_cover_' + f * 10); } endFlip(); render(0);
  } catch (e) { fails.push('例外 ' + e.stack); }
  send('done', { result: { fails: fails.slice(0, 12), R, 不合格数: fails.length } });
})();
