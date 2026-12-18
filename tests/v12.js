// 1.2.0 の機能: 書架、自動目次、章の区切り、最終ページからの折り返し、紙の色、めくる動き
(async () => {
  const B = '__BOOKS__', R = {}, fails = [];
  const ok = (n, c, i) => { if (!c) fails.push(n + ' ' + JSON.stringify(i ?? '')); };
  const idle = async () => { await sleep(60); while (busy || press || (book && !book.exact)) await sleep(20); };
  const open = async n => { await openBook(B + '/' + n); await idle(); await idle(); };
  const shot = name => rpc('shot', { name });
  const g = () => units[cur.u].g + cur.l;
  const spareReady = async () => { const t = performance.now(); while (!startFlip(1)) { if (performance.now() - t > 8000) throw new Error('めくる準備ができない ' + JSON.stringify([...spares].map(([u, l]) => [u, l.map(p => p.ok)]))); await sleep(30); } endFlip(); render(0); };
  try {
    // 自動目次
    for (const [n, want] of [['notoc_h.epub', ['第1章 旅', 'その1の二', '第2章 旅', 'その2の二', '第3章 旅', 'その3の二', '第4章 旅', 'その4の二']], ['notoc_p.epub', ['プロローグ', '第一章 出発', '第二章 山の中', '雨の夜', '第三章', 'あとがき']], ['notoc_none.epub', null]]) {
      await open(n);
      const got = book.flat.map(t => t.label); R[n] = got;
      ok(n + ' 自動目次', want ? JSON.stringify(got) === JSON.stringify(want) : got.length === 3 && got[0].startsWith('1番目'), got);
      ok(n + ' 目次欄', $('toc').children.length === got.length && !$('tocNote').hidden);
      if (n === 'notoc_p.epub') { await shot('a_autotoc'); $('toc').children[3].click(); await idle(); const v = pool.get(cur.u).view, a = v.starts[cur.l], b = v.starts[cur.l + 1] ?? v.len; ok('自動目次から移動', book.flat[3].o >= a && book.flat[3].o < b && cur.u === 2, cur); ok('現在地', $('toc').children[chapterAt(cur.u, cur.l)].classList.contains('active')); }
      ok(n + ' 区切り', $('ticks').children.length >= got.length - 2, $('ticks').children.length);
    }
    const saved = book.flat.length; await open('tate.epub'); await open('notoc_none.epub'); ok('自動目次の保存', book.tocDone && book.flat.length === saved);
    await open('manga.epub'); R.漫画の目次 = book.flat.map(t => t.label);

    // 折り返し
    await open('tate.epub'); const last = book.screens - 1;
    await goGlobal(last); for (let i = 0; i < 10; i++) turn(1); await idle(); ok('連打では戻らない', g() === last, g()); ok('案内', /もう一度/.test($('toast').textContent) && $('toast').classList.contains('show'));
    await shot('b_last'); await sleep(500); turn(1, true); await idle(); ok('押しっぱなしでは戻らない', g() === last);
    turn(1); await idle(); ok('もう一度で最初へ', g() === 0, g()); goBack(); await idle(); ok('元の位置へ戻れる', g() === last, g());
    turn(1); await idle(); turn(-1); await idle(); await sleep(500); turn(1); await idle(); turn(1); await idle(); ok('いったん離れたら数え直し', g() === last, g());

    // めくる動き
    $('flip').click(); ok('スイッチ', settings.flip);
    for (const [n, sp] of [['tate.epub', 'auto'], ['yoko.epub', 'auto'], ['tate.epub', '1'], ['manga.epub', 'auto']]) {
      const id = n.split('.')[0] + '_' + sp;
      settings.spread = sp; await open(n); await relayout(); await idle(); await goGlobal(3); await idle(); await spareReady();
      ok(id + ' 準備', !!startFlip(1));
      for (const f of [.2, .5, .8]) { paint(f); await sleep(60); await shot(`c_${id}_${f * 10}`); }
      endFlip(); render(0); await sleep(50);
      const times = []; let on = true; (function tick(t) { times.push(t); if (on) requestAnimationFrame(tick); })(performance.now());
      const t0 = performance.now(); let used = false; const p = turn(1); while (busy) { used ||= !!flipping; await new Promise(requestAnimationFrame); } await p; on = false;
      const d = times.slice(1).map((t, i) => t - times[i]);
      R[id] = { ms: Math.round(performance.now() - t0), コマ数: d.length, 最長ms: Math.round(Math.max(...d)) };
      ok(id + ' めくれた', used && g() === 4 && !flipping, [used, g()]);
      await idle(); turn(-1); await idle(); ok(id + ' 戻れた', g() === 3, g());
      const v = pool.get(cur.u).view; ok(id + ' 後始末', v.el.style.clipPath === '' && v.el.style.visibility === 'visible' && [...document.querySelectorAll('#pages > *')].filter(e => getComputedStyle(e).visibility === 'visible').length === 1);
      for (let i = 0; i < 15; i++) turn(1); await idle(); ok(id + ' 連打', g() === Math.min(18, book.screens - 1), g());
      if (book.screens > 20) { await goLoc({ s: units[3].secs[0], o: 0 }); await idle(); await idle(); const a = g(); turn(-1); await idle(); ok(id + ' 章をまたいで戻る', g() === a - 1, [a, g()]); turn(1); await idle(); ok(id + ' 章をまたいで進む', g() === a); }
    }
    // ドラッグ
    settings.spread = 'auto'; await open('tate.epub'); await relayout(); await idle(); await goGlobal(5); await idle(); await spareReady();
    hit.setPointerCapture = () => {}; const r = hit.getBoundingClientRect(), pt = (type, x) => hit.dispatchEvent(new PointerEvent(type, { clientX: r.left + r.width * x, clientY: r.top + r.height * .9, pointerId: 1, bubbles: true, button: 0 }));
    pt('pointerdown', .1); pt('pointermove', .2); pt('pointermove', .5); ok('ドラッグでめくれる', flipping?.dir === 1); await sleep(60); await shot('d_drag'); pt('pointermove', .05); ok('逆へ引くと前のページ', flipping?.dir === -1); pt('pointermove', .6); pt('pointerup', .6); await idle(); ok('離すと次へ', g() === 6, g());
    $('flip').click(); await idle(); ok('オフで予備を片付ける', !settings.flip && spares.size === 0);

    // 紙の色
    for (const [t, tint] of [['paper', false], ['paper', true], ['warm', true], ['dark', true]]) {
      settings.theme = t; settings.tint = tint; applySettings(); await relayout(); await idle(); await goGlobal(t === 'warm' ? 5 : 0); await idle(); await sleep(100); await shot(`e_${t}_${tint}`);
    }
    await open('manga.epub'); settings.theme = 'paper'; applySettings(); await relayout(); turn(1); await idle(); await sleep(100); await shot('e_manga'); settings.theme = 'warm'; applySettings(); await relayout(); await goGlobal(5); await open('tate.epub'); await goGlobal(5); await idle(); await sleep(100); await shot('e_warm_text'); settings.theme = 'light'; settings.tint = false; applySettings(); await relayout();
    // 書架
    settings.tab = 'shelf'; updateUi(); await loadSideShelf(); await sleep(150); ok('書架リスト', $('sideShelf').children.length === 6 && $('sideShelf').querySelectorAll('.now').length === 1, $('sideShelf').children.length); await shot('f_shelf');
    [...$('sideShelf').querySelectorAll('.book')].find(b => b.title.endsWith('yoko.epub')).click(); await idle(); ok('書架から開く', book.title === '横書きの本');
    await goHome(); await idle(); await sleep(200); await shot('g_home');
  } catch (e) { fails.push('例外 ' + e.stack); }
  send('done', { result: { fails, R } });
})();
