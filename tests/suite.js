// アプリ内で実行する検証。__BOOKS__ はサンプルのフォルダ
(async () => {
  const B = '__BOOKS__', R = {}, fails = [];
  const ok = (name, cond, info) => { if (!cond) fails.push(name + ' ' + JSON.stringify(info ?? '')); };
  const shot = name => rpc('shot', { name });
  const until = async (f, ms = 40000) => { const t = performance.now(); while (!f()) { if (performance.now() - t > ms) throw new Error('待機切れ ' + f); await sleep(30); } };
  const idle = () => until(() => !busy);
  const open = async n => { const t = performance.now(); await openBook(B + '/' + n); await idle(); if (!book) return; R[n + '_表示ms'] = Math.round(performance.now() - t); await until(() => book.exact); await idle(); R[n + '_計測ms'] = Math.round(performance.now() - t); await sleep(150); };
  const ptr = (type, x, y, t = hit) => t.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, pointerId: 1, bubbles: true, button: 0 }));
  hit.setPointerCapture = track.setPointerCapture = () => {};
  const at = (fx, fy = .5) => { const r = hit.getBoundingClientRect(); return [r.left + r.width * fx, r.top + r.height * fy]; };
  const click = async fx => { ptr('pointerdown', ...at(fx, .97)); ptr('pointerup', ...at(fx, .97)); await idle(); };
  const drag = async (a, b) => { ptr('pointerdown', ...at(a)); for (let i = 1; i <= 5; i++) { ptr('pointermove', ...at(a + (b - a) * i / 5)); await sleep(16); } ptr('pointerup', ...at(b)); await idle(); };
  const g = () => units[cur.u].g + cur.l;

  // 全画面ぶんの文字を調べ、ページの枠からはみ出す・欠ける・重複する行がないかを確かめる
  async function audit(label) {
    let cut = 0, rects = 0, ex = [];
    const order = [];
    for (let u = 0; u < units.length; u++) {
      if (units[u].image) continue;
      const v = makeView(units[u], $('probe'));
      await v.load();
      const P = v.w / v.k, H2 = v.frame.clientHeight, rg = v.doc.createRange();
      for (const { n } of v.nodes) {
        if (n.nodeType === 3) rg.selectNodeContents(n);
        for (const r of n.nodeType === 3 ? rg.getClientRects() : [n.getBoundingClientRect()]) {
          if (r.width < 2 || r.height < 2) continue;
          rects++;
          const a = v.rtl ? v.w - r.right : r.left, b = v.rtl ? v.w - r.left : r.right, p = Math.floor((a + b) / 2 / P);
          if (a < p * P - 1 || b > (p + 1) * P + 1 || r.top < -1 || r.bottom > H2 + 1 || p >= v.n * v.k) { cut++; if (ex.length < 3) ex.push([u, n.data?.slice(0, 20) || n.localName, [a, b, r.top, r.bottom].map(Math.round), P, H2]); }
        }
      }
      for (let i = 1; i < v.starts.length; i++) if (v.starts[i] < v.starts[i - 1]) order.push([u, i]);
      v.destroy();
    }
    ok('文字切れ ' + label, !cut && !order.length, { cut, rects, ex, order });
    R['行数 ' + label] = rects;
  }

  try {
    // エラー処理
    await open('broken.epub'); ok('壊れた本の案内', !book && /読み込めません/.test($('toast').textContent), $('toast').textContent);
    await open('drm.epub'); ok('DRMの案内', !book && /コピー保護/.test($('toast').textContent), $('toast').textContent);

    { const t = performance.now(); await openBook(B + '/evil.epub'); await idle(); R.細工した本ms = Math.round(performance.now() - t); ok('細工した本', book && book.sections.length === 5 && R.細工した本ms < 10000, R); await goHome(); await idle(); }

    // 縦書き
    await open('tate.epub');
    ok('縦書きは右から左', rtl); ok('目次の数', book.flat.length === 17, book.flat.length);
    ok('表紙は先頭', g() === 0); R.縦書きページ数 = book.pages;
    await shot('1_cover');
    await click(.2); ok('左クリックで次へ', g() === 1, g());
    await click(.2); await click(.8); ok('右クリック側で戻る', g() === 1, g());
    await drag(.3, .7); ok('右へドラッグで次へ', g() === 2, g());
    await drag(.7, .3); ok('左へドラッグで戻る', g() === 1, g());
    await drag(.5, .53); await sleep(50); ok('少しのドラッグは戻る', g() <= 2, g());
    await goGlobal(1); await shot('2_tate');
    { // 章の最初のページにあるリンクを押す
      const v = pool.get(cur.u).view, a = v.doc.getElementById('jump'), q = a.getClientRects()[0], f = v.frame.getBoundingClientRect();
      const x = f.left + (q.left + q.right) / 2 * v.scale, y = f.top + (q.top + q.bottom) / 2 * v.scale;
      ptr('pointerdown', x, y); ptr('pointerup', x, y); await idle();
      const t = book.flat.find(t => t.s === 3 && t.frag);
      ok('本文リンク', cur.u === 3 && onScreen(tocLoc(t)) && cur.l > 0, cur);
      ok('目次の現在地', $('toc').children[chapterAt(cur.u, cur.l)].classList.contains('active'));
      await shot('3_link');
      goBack(); await idle(); ok('元の位置へ', g() === 1, g());
    }
    // 連打
    const g0 = g(); for (let i = 0; i < 25; i++) turn(1); await idle(); ok('25連打で25画面', g() === g0 + 25, [g0, g()]);
    for (let i = 0; i < 25; i++) turn(-1); await idle(); ok('25連打で戻る', g() === g0, g());
    // 端から端まで
    { let seen = 0; await goGlobal(0); while (g() < book.screens - 1) { const b = g(); turn(1); turn(1); await idle(); seen++; if (g() <= b) break; } ok('最後まで到達', g() === book.screens - 1, [g(), book.screens]); await shot('4_colophon'); turn(1); await idle(); ok('最後で止まる', g() === book.screens - 1); }
    // シーク
    { const r = track.getBoundingClientRect(), x = r.right - r.width * .5;
      ptr('pointerdown', x, r.top + 25, track); ptr('pointerup', x, r.top + 25, track); await idle();
      ok('シーク中央', Math.abs(g() / (book.screens - 1) - .5) < .02, g() / book.screens); }
    toggleFold(); toggleMark();
    track.dispatchEvent(new MouseEvent('contextmenu', { clientX: track.getBoundingClientRect().right - track.clientWidth * .2, clientY: 5, bubbles: true, cancelable: true }));
    ok('折り目2つ', folds.length === 2 && $('folds').children.length === 2, folds); ok('ブックマーク', marks.length === 1 && marks[0].text.length > 10, marks);
    settings.tab = 'marks'; updateUi(); await sleep(250); await shot('5_marks');
    // サイズを変えても位置がずれない
    const keep = { ...anchor }, text = pool.get(cur.u).view.excerpt(anchor.o, 12);
    for (const [w, h] of [[700, 900], [1500, 700], [900, 600], [1180, 800]]) { await rpc('size', { w, h }); await sleep(400); await idle(); ok(`位置維持 ${w}`, onScreen(keep) && onScreen(marks[0]) && onScreen(folds.find(f => f.s === keep.s && f.o === keep.o)), [cur, keep]); if (w === 700) await shot('6_narrow'); }
    for (const z of [2, .6, 1.5, 1]) { setScale(z); await idle(); ok(`文字${z}倍で位置維持`, onScreen(keep)); await until(() => book.exact); await idle(); if (z === 2) await shot('7_big'); await audit('縦書き 文字' + z); }
    ok('基準の文字は同じ', pool.get(cur.u).view.excerpt(anchor.o, 12) === text && anchor.o === keep.o);
    settings.spread = '1'; settings.margin = '0.5'; await relayout(); await audit('縦書き 1ページ 狭い'); settings.margin = '1.7'; settings.font = 'sans'; await relayout(); await audit('縦書き 広い ゴシック');
    settings.spread = 'auto'; settings.margin = '1'; settings.font = ''; settings.theme = 'dark'; applySettings(); await relayout(); await sleep(100); await shot('8_dark'); settings.theme = 'light'; applySettings(); settings.tab = 'toc'; await relayout();
    // ページ拡大
    setZoom(2.5, 300, 200); await sleep(150); await shot('9_zoom'); { const p = panX; const b = g(); await drag(.5, .4); ok('拡大中のドラッグは移動', panX !== p && g() === b); } setZoom(1);
    $('settings').classList.add('open'); await sleep(350); await shot('10_settings'); $('settings').classList.remove('open');

    // 横書き
    await open('yoko.epub');
    ok('横書きは左から右', !rtl); ok('NCX目次', book.flat.length === 6 && book.flat[0].label.includes('Chapter'), book.flat.map(t => t.label));
    await click(.8); ok('右クリックで次へ', g() === 1, g()); await drag(.7, .3); ok('左へドラッグで次へ', g() === 2, g()); await goGlobal(0); await shot('11_yoko');
    await goFrag(3, ''); ok('Shift_JIS', pool.get(cur.u).view.doc.body.textContent.includes('日本語の章'));
    await goFrag(2, ''); ok('壊れたXHTMLも表示', pool.get(cur.u).view.doc.body.textContent.includes('[3-39]') && pool.get(cur.u).view.n > 2);
    await goFrag(1, ''); ok('本のスクリプトは動かない', !window.HACKED && document.title !== 'HACKED' && pool.get(cur.u).view.doc.body.textContent.includes('Chapter 2'));
    await audit('横書き 見開き'); settings.spread = '1'; await relayout(); await audit('横書き 1ページ'); settings.spread = 'auto'; await relayout();

    // 漫画
    for (const n of ['manga.epub', 'manga2.epub']) {
      await open(n);
      ok(n + ' 固定扱い', units.every(u => u.image) && rtl, units.length); ok(n + ' ページ数', book.pages === 24, book.pages);
      ok(n + ' 見開き', JSON.stringify(units.slice(0, 3).map(u => u.secs)) === '[[0],[1,2],[3,4]]', units.map(u => u.secs));
      ok(n + ' 横長は単独', units.some(u => u.secs.length === 1 && u.secs[0] === 9));
      turn(1); await idle(); await sleep(150); await shot('12_' + n);
    }
    await goLoc({ s: 9, o: 0 }); await sleep(100); await shot('13_wide');

    // 記録: 開き直しと、表示エンジンの強制終了からの復帰準備
    await open('tate.epub'); ok('開き直しで復元', folds.length === 2 && marks.length === 1 && anchor.s === keep.s && anchor.o === keep.o, { anchor, keep });
    await goHome(); await idle(); await sleep(200); await shot('14_home');
  } catch (e) { fails.push('例外 ' + e.stack); }
  send('done', { result: { fails, R } });
})();
