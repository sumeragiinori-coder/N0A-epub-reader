// 進む向きの手動切り替え: 本ごとに記憶し、操作・シークバー・見開き・めくる動きが向きに従う
(async () => {
  const B = '__BOOKS__', fails = [], R = {};
  const ok = (n, c, i) => { if (!c) fails.push(n + ' ' + JSON.stringify(i ?? '')); };
  const idle = async () => { await sleep(60); while (busy || press || (book && !book.exact)) await sleep(20); };
  const g = () => units[cur.u].g + cur.l;
  const click = async fx => { const r = hit.getBoundingClientRect(); for (const t of ['pointerdown', 'pointerup']) hit.dispatchEvent(new PointerEvent(t, { clientX: r.left + r.width * fx, clientY: r.top + r.height * .97, pointerId: 1, button: 0, bubbles: true })); await idle(); };
  const pick = async v => { document.querySelector(`[name=dir][value="${v}"]`).click(); await idle(); };
  try {
    while (!lang.auto) await sleep(20);
    hit.setPointerCapture = () => {};
    for (const [n, auto] of [['manga2.epub', true], ['yoko.epub', false], ['tate.epub', true]]) {
      await openBook(B + '/' + n); await idle(); ok(n + ' 自動', rtl === auto && document.querySelector('[name=dir]:checked').value === '');
      await goGlobal(4); await idle(); toggleFold(); const keep = { ...anchor };
      for (const want of [!auto, auto]) {
        await pick(want ? 'rtl' : 'ltr'); ok(n + ' 切り替え', rtl === want && document.body.classList.contains('rtl') === want);
        ok(n + ' 位置と折り目を維持', onScreen(keep) && folds.some(onScreen), [anchor, keep]);
        for (const flip of [false, true]) {
          settings.flip = flip; const a = g(); await click(want ? .2 : .8); ok(`${n} ${want} 次へ`, g() === a + 1, [a, g()]); await click(want ? .8 : .2); ok(`${n} ${want} 前へ`, g() === a, [a, g()]);
        }
        await goGlobal(0); await idle(); const t = track.getBoundingClientRect(), th = $('thumb').getBoundingClientRect(); ok(`${n} ${want} シークバーの先頭`, Math.abs((th.left + th.right) / 2 - (want ? t.right : t.left)) < 3);
        if (n === 'manga2.epub') { await goGlobal(1); await idle(); const f = pool.get(cur.u).view; ok('漫画の左右 ' + want, JSON.stringify(units[cur.u].secs) === '[1,2]' && f.rects.length === 2); $('settings').classList.add('open'); await sleep(300); await rpc('shot', { name: 'dir_' + want }); $('settings').classList.remove('open'); }
        await goLoc(keep); await idle();
      }
      await pick(auto ? 'ltr' : 'rtl');
    }
    await openBook(B + '/manga.epub'); await idle(); ok('ほかの本に影響しない', rtl && !book.dirPref);
    await openBook(B + '/manga2.epub'); await idle(); ok('本ごとに記憶', !rtl && book.dirPref === 'ltr');
    await pick(''); ok('自動に戻す', rtl); await goHome(); await idle(); await openBook(B + '/manga2.epub'); await idle(); ok('自動も記憶', rtl && !book.dirPref);
  } catch (e) { fails.push('例外 ' + e.stack); }
  send('done', { result: { fails, R } });
})();
