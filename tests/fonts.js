// 全フォントの選択と、マウスの戻る・進むボタンを確かめる
(async () => {
  const R = {}, fails = [];
  const ok = (n, c, i) => { if (!c) fails.push(n + ' ' + JSON.stringify(i ?? '')); };
  const idle = async () => { await sleep(80); while (busy || press || (book && !book.exact)) await sleep(20); };
  const cdp = (method, args) => rpc('cdp', { method, args });
  const g = () => units[cur.u].g + cur.l;
  const side = async button => { for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x: 700, y: 400, button, buttons: type === 'mousePressed' ? (button === 'back' ? 8 : 16) : 0, clickCount: 1 }); await idle(); };
  const click = async e => { const r = e.getBoundingClientRect(); for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x: r.left + 20, y: r.top + r.height / 2, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }); await idle(); };
  try {
    for (const n of ['tate.epub', 'yoko.epub']) {
      await openBook('__BOOKS__/' + n); await idle();
      await side('forward'); await side('forward'); ok(n + ' 進むボタンで次へ', g() === 2, g());
      await side('back'); ok(n + ' 戻るボタンで前へ', g() === 1, g());
      for (const [k, want] of [['ArrowRight', 2], ['ArrowLeft', 1]]) { for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: k === 'ArrowLeft' ? 37 : 39, modifiers: 1 }); await idle(); ok(n + ' Alt+' + k, g() === want, g()); }
    }
    await side('back'); await side('back'); ok('先頭で止まり、本は開いたまま', g() === 0 && !!book, g());

    await openBook('__BOOKS__/tate.epub'); await idle(); await goGlobal(10); await idle();
    const keep = { ...anchor };
    await click($('setBtn')); await sleep(300);
    const list = await rpc('fonts'); R.フォント数 = list.length;
ok('一覧に全フォントが並ぶ', list.length > 50 && $('fonts').children.length === list.length + 3, $('fonts').children.length);
    // 全フォントを1つずつ実際に読み込む
    const bad = [];
    for (const f of list) for (const x of f.faces) {
      try { await new FontFace('t', x.local.map(n => `local(${cssName(n)})`).join()).load(); } catch { bad.push([f.label, ...x.local]); }
    }
    R.読み込めないフォント = bad;
    for (const n of ['Arial Black', 'Gill Sans Ultra Bold', 'Yu Gothic Light', 'Segoe UI Semibold']) if (!list.some(f => f.name === n)) (R.このPCにない ??= []).push(n);
    R.日本語名の数 = list.filter(f => f.label !== f.name).length;
    const pick = [...$('fonts').children].find(b => b.dataset.font === 'Meiryo') || $('fonts').children[4];
    $('fontFind').focus(); await cdp('Input.insertText', { text: pick.textContent.slice(0, 3) }); await sleep(100);
    ok('名前で絞り込み', !pick.hidden && [...$('fonts').children].filter(b => !b.hidden).length < list.length, pick.textContent);
    await rpc('shot', { name: 'f1' });
    pick.scrollIntoView({ block: 'center' }); await click(pick);
    const v = pool.get(cur.u).view;
    ok('本文に反映', v.frame.contentWindow.getComputedStyle(v.doc.querySelector('p')).fontFamily.includes(pick.dataset.font), v.frame.contentWindow.getComputedStyle(v.doc.querySelector('p')).fontFamily);
    ok('本文用に読み込まれた', [...v.doc.fonts].some(f => f.family.includes('reader-font') && f.status === 'loaded'), [...v.doc.fonts].map(f => [f.family, f.status]));
    ok('設定が保存される', settings.font === pick.dataset.font); ok('位置は維持', anchor.s === keep.s && anchor.o === keep.o); ok('選択の表示', pick.getAttribute('aria-selected') === 'true');
    $('fontFind').value = ''; $('fontFind').dispatchEvent(new Event('input')); await sleep(200); await rpc('shot', { name: 'f2' });
  } catch (e) { fails.push('例外 ' + e.stack); }
  send('done', { result: { fails, R } });
})();
