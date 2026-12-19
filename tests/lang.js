// 全言語の表示: 訳し漏れ、日本語の残り、文字のはみ出し、切り替え後の動作、PC の言語の判別
(async () => {
  const B = '__BOOKS__', R = {}, fails = [];
  const ok = (n, c, i) => { if (!c) fails.push(n + ' ' + JSON.stringify(i ?? '')); };
  const idle = async () => { await sleep(50); while (busy || press || (book && !book.exact)) await sleep(20); };
  try {
    while (!lang.auto) await sleep(20); // 起動の完了を待つ
    R.このPC = [lang.code, lang.auto];
    for (const [tags, want] of [[['ja'], 'ja'], [['en-GB', 'ja'], 'en'], [['zh-Hans-CN'], 'zh-Hans'], [['zh-CN'], 'zh-Hans'], [['zh-TW'], 'zh-Hant'], [['zh-Hant-HK'], 'zh-Hant'], [['pt-BR'], 'pt'], [['nn-NO'], 'nb'], [['sw-KE', 'fr-FR'], 'fr'], [['sw-KE'], 'en'], [[], 'en'], [['ES-mx'], 'es'], [['fa-IR'], 'fa']]) ok('判別 ' + tags, await rpc('match', { tags }) === want, await rpc('match', { tags }));
    const keys = Object.keys(lang.text), ja = { ...lang.text };
    await openBook(B + '/notoc_h.epub'); await idle(); toggleMark(); toggleFold(); await idle();
    Object.assign(settings, { flip: true, side: true }); $('settings').classList.add('open'); await loadFonts();
    const codes = lang.list.map(l => l.code); ok('30言語', codes.length === 30, codes);
    for (const code of codes) {
      $('lang').value = code; $('lang').dispatchEvent(new Event('change', { bubbles: true }));
      for (let i = 0; lang.code !== code && i < 200; i++) await sleep(10);
      await sleep(120); await idle();
      ok(code + ' 項目', keys.every(k => lang.text[k]) && Object.keys(lang.text).length === keys.length);
      for (const tab of ['shelf', 'toc', 'marks']) {
        settings.tab = tab; updateUi(); await sleep(60);
        if (code !== 'ja' && !code.startsWith('zh')) {
          const c = document.body.cloneNode(true); for (const x of c.querySelectorAll('#toast,#tip,.cover,#fonts,#lang,#pages,#probe,#toc span,#title,.shelf b,.shelf small:not(:last-child),.mark b,.mark p,#chaps,script,#fontVal')) x.remove();
          const left = c.textContent.match(/[ぁ-んァ-ヶ一-龥]{2,}/g); ok(`${code} ${tab} 日本語の残り`, !left, left);
        }
        // はみ出し: 省略記号で切れている所と、枠からあふれている所
        for (const e of document.querySelectorAll('#side .primary,#side .item:not(.toc),.tabs button,#side .switch span,#flipStyle span,.tool span,#status,#settings label,#settings .seg span,#settings h2,#homeBtn'))
          if (e.offsetParent && (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline')) ok(`${code} ${tab} はみ出し`, false, [e.id || e.dataset.t || e.className, e.textContent.trim().slice(0, 30), e.scrollWidth, e.clientWidth]);
      }
      const top = $('top'), kids = [...top.querySelectorAll('button')].filter(b => b.offsetParent).map(b => b.getBoundingClientRect()), t = top.getBoundingClientRect();
      ok(code + ' 上のバー', kids.every(k => k.left >= t.left - 1 && k.right <= t.right + 1));
      ok(code + ' 向き', document.documentElement.dir === (['ar', 'he', 'fa'].includes(code) ? 'rtl' : 'ltr'));
      settings.tab = 'toc'; updateUi(); await sleep(300); await rpc('shot', { name: 'L_' + code });
      const a = units[cur.u].g + cur.l; await turn(1); await idle(); ok(code + ' ページ送り', units[cur.u].g + cur.l === a + 1); await turn(-1); await idle();
    }
    $('settings').classList.remove('open');
    for (const code of ['ar', 'de']) { settings.lang = code; await changeLang(); await goHome(); await idle(); await sleep(300); await rpc('shot', { name: 'H_' + code }); if (code === 'ar') { settings.side = false; showStatus(); await sleep(300); ok('ar サイドバーを隠す', $('main').clientWidth === innerWidth, $('main').clientWidth); settings.side = true; showStatus(); await sleep(250); } await openBook(B + '/notoc_h.epub'); await idle(); }
    await openBook(B + '/drm.epub'); await idle(); ok('ドイツ語のエラー文', /DRM/.test($('toast').textContent) && /kopiergeschützt/.test($('toast').textContent), $('toast').textContent);
    settings.lang = ''; await changeLang(); ok('自動に戻す', lang.code === R.このPC[0] && JSON.stringify(lang.text) === JSON.stringify(ja));
  } catch (e) { fails.push('例外 ' + e.stack); }
  send('done', { result: { fails: fails.slice(0, 60), 不合格数: fails.length, R } });
})();
