// 「親指で送る」動き: 見た目の静止画、進む・戻る、押さえて離す操作、後始末
(async () => {
  const B = '__BOOKS__', R = {}, fails = [];
  const ok = (n, c, i) => { if (!c) fails.push(n + ' ' + JSON.stringify(i ?? '')); };
  const idle = async () => { await sleep(60); while (busy || press || (book && !book.exact)) await sleep(20); };
  const g = () => units[cur.u].g + cur.l;
  const ready = async dir => { await prepareSpares(); const t = performance.now(); while (!startFlip(dir)?.enough) { if (performance.now() - t > 8000) throw new Error('準備できない'); await sleep(30); } };
  const clean = id => ok(id + ' 後始末', [...document.querySelectorAll('#pages *')].filter(e => e.parentElement.id === 'pages' && getComputedStyle(e).visibility === 'visible').length === 1 && [...document.querySelectorAll('.fx,.fx > div')].every(e => getComputedStyle(e).visibility === 'hidden'));
  try {
    // 紙の動きの順番: 前半は中央が先・先端が遅れ、後半は先端が先。先端は紙面より下に潜らない
    for (let x = 0.02; x < 1; x += 0.02) {
      const [lean, bow] = pose(x), tipHeight = Math.sin(lean * rad) * (bow ? Math.sin(bow * rad) / (bow * rad) : 1);
      ok('形 ' + x.toFixed(2), (x < 0.66 ? bow > 0 : x > 0.72 ? bow < 0 : true) && tipHeight > -0.001, [lean, bow]);
    }
    settings.flipStyle = 'thumb'; { const e = flipEase(0), v = [.36, .5, .65, .8, .97].map(t => +((e(t + .01) - e(t)) * 100).toFixed(2)); R.速さの移り変わり = v; ok('離した直後が最も速く、途中でも6割以上を保つ', Math.max(...v) === v[0] && Math.min(...v) > v[0] * .6, v); } settings.flipStyle = 'pinch';
    $('flip').click(); ok('選択欄が出る', !$('flipStyle').hidden);
    $('flipStyle').querySelector('[value=thumb]').click(); ok('選べる', settings.flipStyle === 'thumb');
    for (const [n, sp] of [['tate.epub', 'auto'], ['yoko.epub', 'auto'], ['tate.epub', '1'], ['manga.epub', 'auto']]) {
      const id = n.split('.')[0] + '_' + sp;
      settings.spread = sp; await openBook(B + '/' + n); await idle(); await relayout(); await idle(); await goGlobal(3); await idle();
      for (const dir of [1, -1]) {
        await ready(dir);
        for (const f of id === 'tate_auto' || dir === 1 ? [.1, .2, .35, .5, .65, .75, .85, .95] : [.35]) { paint(f * dir); await sleep(50); await rpc('shot', { name: `t_${id}_${dir}_${Math.round(f * 100)}` }); }
        endFlip(); render(0);
      }
      await sleep(60); clean(id + ' 静止画'); await prepareSpares(); await ready(1); R[id + ' 帯'] = Math.min(MAX_BANDS, flipping.a.length - (spread ? 1 : 0)); ok(id + ' 帯の数', R[id + ' 帯'] >= 4, R[id + ' 帯']); endFlip(); render(0);
      const times = []; let on = true, used = 0; (function tick(t) { times.push(t); used += !!flipping; if (on) requestAnimationFrame(tick); })(performance.now());
      const t0 = performance.now(); await turn(1); on = false; const d = times.slice(1).map((t, i) => t - times[i]);
      R[id] = { ms: Math.round(performance.now() - t0), コマ数: d.length, 最長ms: Math.round(Math.max(...d)) };
      await idle(); ok(id + ' 進む', g() === 4 && used > 5, [g(), used]); turn(-1); await idle(); ok(id + ' 戻る', g() === 3, g()); clean(id);
      for (let i = 0; i < 8; i++) turn(1); await idle(); ok(id + ' 連打', g() === 11, g()); clean(id + ' 連打');
    }
    settings.spread = 'auto'; await openBook(B + '/tate.epub'); await idle(); await relayout(); await idle(); await goGlobal(5); await idle(); await ready(1); endFlip(); render(0);
    hit.setPointerCapture = () => {}; const r = hit.getBoundingClientRect(), pt = (type, x) => hit.dispatchEvent(new PointerEvent(type, { clientX: r.left + r.width * x, clientY: r.top + r.height * .9, pointerId: 1, bubbles: true, button: 0 }));
    pt('pointerdown', .05); pt('pointermove', .1); pt('pointermove', .6); ok('押さえている間は反るだけ', flipping && dragF > .1 && dragF < .2, dragF); await sleep(80); ok('離すまでめくれない', g() === 5); await rpc('shot', { name: 't_hold' });
    pt('pointermove', .11); pt('pointerup', .11); await idle(); ok('少しずらして離すとめくれる', g() === 6, g()); clean('押さえて離す');
    pt('pointerdown', .9); pt('pointermove', .8); ok('戻る側も反る', flipping?.dir === -1 && dragF < 0); pt('pointerup', .8); await idle(); ok('戻る側も離すとめくれる', g() === 5, g());
    pt('pointerdown', .3); pt('pointermove', .32); await sleep(300); pt('pointermove', .301); pt('pointerup', .301); await idle(); ok('元に戻せばめくれない', g() === 5, g()); clean('やめたとき');
    for (const n of ['big.epub', 'bigmanga.epub']) { // 章が変わった直後、めくる準備が整うまでの時間
      await openBook(B + '/' + n); await idle(); await goGlobal(Math.floor(book.screens / 2)); await idle(); dropSpares(); const t = performance.now(); while (!startFlip(1)?.enough) { if (performance.now() - t > 8000) throw new Error('準備できない ' + n); if (!spares.size) prepareSpares(); await sleep(10); } endFlip(); render(0); R[n + ' 準備ms'] = Math.round(performance.now() - t);
      const s0 = g(), times = []; let on = true; (function tick(x) { times.push(x); if (on) requestAnimationFrame(tick); })(performance.now()); const t1 = performance.now(); await turn(1); on = false;
      R[n] = { ms: Math.round(performance.now() - t1), コマ数: times.length, 最長ms: Math.round(Math.max(...times.slice(1).map((x, i) => x - times[i]))) }; ok(n + ' 進む', g() === s0 + 1); const t2 = performance.now(); await turn(1); await turn(1); R[n + ' 続けて2回ms'] = Math.round(performance.now() - t2); ok(n + ' 続けて進む', g() === s0 + 3);
    }
    await openBook(B + '/tate.epub'); await idle();
    settings.theme = 'paper'; applySettings(); await relayout(); await idle(); await ready(1); paint(.45); await sleep(60); await rpc('shot', { name: 't_paper' }); endFlip(); render(0);
  } catch (e) { fails.push('例外 ' + e.stack); }
  send('done', { result: { fails, R } });
})();
