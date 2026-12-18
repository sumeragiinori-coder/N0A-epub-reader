// 本物の入力(マウス・キー・ドロップ)と、表示エンジンの強制終了からの復帰、大きな本を確かめる
(async () => {
  const B = '__BOOKS__', R = {}, fails = [];
  const ok = (n, c, i) => { if (!c) fails.push(n + ' ' + JSON.stringify(i ?? '')); };
  const until = async (f, ms = 60000) => { const t = performance.now(); while (!f()) { if (performance.now() - t > ms) throw new Error('待機切れ ' + f); await sleep(20); } };
  const idle = async () => { await sleep(60); await until(() => !busy && !press); };
  const cdp = (method, args) => rpc('cdp', { method, args });
  const mouse = (type, x, y, o = {}) => cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...o });
  const key = async (key, code, vk) => { for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk }); await idle(); };
  const g = () => units[cur.u].g + cur.l;
  const at = fx => { const r = hit.getBoundingClientRect(); return [r.left + r.width * fx, r.top + r.height * .96]; };
  const click = async (x, y) => { await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y); await idle(); };
  const drag = async (a, b) => { await mouse('mousePressed', ...at(a)); for (let i = 1; i <= 6; i++) await mouse('mouseMoved', ...at(a + (b - a) * i / 6)); await mouse('mouseReleased', ...at(b)); await idle(); };
  const finish = () => send('done', { result: { fails, R } });
  try {
    if (localStorage.phase === 'crashed') { // 再読み込み後
      await until(() => book && book.exact); await idle();
      const w = JSON.parse(localStorage.want); localStorage.clear();
      fails.push(...w.fails); Object.assign(R, w.R);
      ok('強制終了から同じ本・位置・目印に復帰', anchor.s === w.a.s && anchor.o === w.a.o && folds.length === w.f && marks.length === w.m, { anchor, w });
      R.復帰 = 'した';
      return finish();
    }
    const files = [B + '/tate.epub'].map(f => f.replaceAll('/', '\\'));
    for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp('Input.dispatchDragEvent', { type, x: 600, y: 400, data: { items: [], files, dragOperationsMask: 1 } });
    await until(() => book && book.exact, 15000); await idle(); R.ドロップ = book.title;
    await click(...at(.2)); ok('クリックで次', g() === 1, g());
    await click(...at(.8)); ok('クリックで前', g() === 0, g());
    await drag(.3, .7); ok('ドラッグで次', g() === 1, g()); await drag(.3, .7); ok('ドラッグで次2', g() === 2, g()); await drag(.7, .3); ok('ドラッグで前', g() === 1, g());
    await key('ArrowLeft', 'ArrowLeft', 37); ok('←キーで次', g() === 2, g()); await key('PageUp', 'PageUp', 33); ok('PageUpで前', g() === 1, g());
    await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 600, y: 400, deltaX: 0, deltaY: 120 }); await idle(); ok('ホイールで次', g() === 2, g());
    await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 600, y: 400, deltaX: 0, deltaY: -120, modifiers: 2 }); await idle(); ok('Ctrl+ホイールで拡大', zoom > 1 && g() === 2, zoom); setZoom(1);
    { const e = $('ear').getBoundingClientRect(); await click(e.left + 10, e.top + 10); ok('角のクリックで折り目', folds.length === 1 && g() === 2, folds); }
    { const t = track.getBoundingClientRect(); await mouse('mousePressed', t.right - 5, t.top + 25); await mouse('mouseMoved', t.left + t.width * .3, t.top + 25); ok('シーク中の案内', !$('tip').hidden && /ページ/.test($('tip').textContent)); await rpc('shot', { name: 'i1_seek' }); await mouse('mouseReleased', t.left + t.width * .3, t.top + 25); await idle(); ok('シークで移動', Math.abs(g() / (book.screens - 1) - .7) < .02, g());
      const x = t.left + t.width * .6; await mouse('mousePressed', x, t.top + 25, { button: 'right', buttons: 2 }); await mouse('mouseReleased', x, t.top + 25, { button: 'right' }); await idle(); ok('右クリックで折り目', folds.length === 2, folds); }
    { const f = $('folds').children[0].getBoundingClientRect(); await click(f.left + 8, f.top + 7); ok('折り目クリックで移動', g() === 2, g()); }
    await key('b', 'KeyB', 66); ok('Bキー', marks.length === 1);
    settings.tab = 'marks'; updateUi(); { const n = document.querySelector('.mark input').getBoundingClientRect(); await click(n.left + 20, n.top + 8); await cdp('Input.insertText', { text: '大事な場面' }); await key('Enter', 'Enter', 13); ok('メモ', marks[0].note === '大事な場面', marks); }
    { const b = document.querySelectorAll('#toc button')[4]; settings.tab = 'toc'; updateUi(); const r = b.getBoundingClientRect(); await click(r.left + 20, r.top + 10); ok('目次クリック', cur.u === 3 && cur.l === 0, cur); }
    await key('F11', 'F11', 122); await sleep(500); await idle(); ok('全画面', innerWidth === screen.width && innerHeight === screen.height, [innerWidth, innerHeight]); ok('全画面で位置維持', cur.u === 3 && cur.l === 0, cur); await rpc('shot', { name: 'i2_full' }); await key('Escape', 'Escape', 27); await sleep(500); await idle(); ok('全画面解除', innerWidth < screen.width);

    for (const n of ['big.epub', 'bigmanga.epub']) {
      const t = performance.now(); await openBook(B + '/' + n); await idle(); await until(() => units.length && pool.get(cur.u)?.ok); R[n + ' 表示ms'] = Math.round(performance.now() - t);
      let worst = 0; for (let i = 0; i < 12; i++) { const a = performance.now(); await turn(1); worst = Math.max(worst, performance.now() - a); } R[n + ' 最も遅いページ送りms'] = Math.round(worst); ok(n + ' 計測中も送れる', g() === 12, g());
      await until(() => book.exact, 180000); R[n + ' 全計測ms'] = Math.round(performance.now() - t); R[n + ' ページ'] = book.pages;
      const a = performance.now(); await goGlobal(Math.floor(book.screens * .8)); R[n + ' 遠くへ移動ms'] = Math.round(performance.now() - a);
    }
    await openBook(B + '/tate.epub'); await idle(); ok('戻っても記録あり', folds.length === 2 && marks[0]?.note === '大事な場面');
    await goGlobal(40); await idle(); await sleep(1200);
    Object.assign(localStorage, { phase: 'crashed', want: JSON.stringify({ a: anchor, f: folds.length, m: marks.length, fails, R }) });
    send('cdp', { method: 'Page.crash', args: {} });
  } catch (e) { fails.push('例外 ' + e.stack); finish(); }
})();
