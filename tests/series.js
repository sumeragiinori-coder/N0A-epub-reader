// 同じ名前の本のグループ化: 題名の判定、並び、開閉、設定、書架から外したとき、サイドバー
(async () => {
  const B = '__BOOKS__', R = {}, fails = [];
  const ok = (n, c, i) => { if (!c) fails.push(n + ' ' + JSON.stringify(i ?? '')); };
  const idle = async () => { await sleep(60); while (busy || press || (book && !book.exact)) await sleep(20); };
  const shown = ul => [...ul.children].filter(l => !l.hidden).map(l => (l.classList.contains('group') ? '+' : l.classList.contains('vol') ? '-' : '') + l.querySelector('b').textContent);
  const same = (n, a, b) => ok(n, JSON.stringify(a) === JSON.stringify(b), a);
  const until = async f => { for (let i = 0; i < 200 && !f(); i++) await sleep(20); ok('待機 ' + f, f()); };
  try {
    while (!lang.auto) await sleep(20);
    settings.lang = 'ja'; await changeLang();
    const title = (t, name, no) => { const r = seriesOf(t); ok('判定 ' + t, r.name === name && r.no === no, r); };
    for (const [t, no] of [['猫の旅 1', 1], ['猫の旅　２', 2], ['猫の旅3', 3], ['猫の旅 第4巻', 4], ['猫の旅（５）', 5], ['猫の旅 (6) (ねこコミックス)', 6], ['猫の旅 第十二巻', 12], ['猫の旅 Vol.8', 8], ['猫の旅 9 出会いの町', 9], ['猫の旅 上', 1], ['猫の旅 下巻', 3], ['猫の旅Ⅱ', 2], ['猫の旅 1-3巻', 1], ['猫の旅 第3巻 【電子限定特典付き】', 3], ['猫の旅', 1]]) title(t, '猫の旅', no);
    for (const t of ['1984', '年上', 'Top 10 Books', 'Windows 2000', '猫の旅 全3巻', 'Python3', '猫の旅 (新装版)', '3月のライオン', '入門 第3版', '第3巻']) title(t, t, 1);
    title('Dune Vol. 3: Fire', 'Dune', 3); title('3月のライオン 5', '3月のライオン', 5);

    for (const n of ['s10', 's2', 'yoko', 's1', 'same_a', 'same_b']) { await openBook(`${B}/${n}.epub`); await idle(); }
    await goHome(); await idle(); const ul = $('shelf');
    same('閉じた状態', shown(ul), ['+同じ題名の本', '+猫の旅', '横書きの本']);
    const g = [...ul.querySelectorAll('.group .book')].find(b => /猫の旅/.test(b.textContent)); ok('冊数', g.textContent.includes('3冊'));
    await sleep(300); await rpc('shot', { name: 'series_closed' });
    g.click(); same('開くと巻数順', shown(ul), ['+同じ題名の本', '+猫の旅', '-猫の旅 1', '-猫の旅 第2巻 出会いの町', '-猫の旅 10', '横書きの本']);
    await sleep(300); await rpc('shot', { name: 'series_open' });
    g.click(); ok('閉じる', shown(ul).length === 3); g.click();
    $('group').click(); await until(() => !ul.querySelector('.group')); ok('オフは最近読んだ順', shown(ul)[0] === '同じ題名の本' && shown(ul).length === 6, shown(ul));
    $('group').click(); await until(() => ul.querySelector('.group')); ok('開閉の状態を維持', shown(ul).length === 6, shown(ul));

    [...ul.querySelectorAll('.vol .book')].find(b => /第2巻/.test(b.textContent)).click(); await until(() => book); await idle(); ok('中の本を開く', book.title === '猫の旅 第2巻 出会いの町');
    groupOpen.clear(); document.querySelector('[data-tab=shelf]').click(); const side = $('sideShelf'); await until(() => side.querySelector('.now.vol'));
    same('サイドバーは読書中のグループだけ開く', shown(side), ['+猫の旅', '-猫の旅 1', '-猫の旅 第2巻 出会いの町', '-猫の旅 10', '+同じ題名の本', '横書きの本']);
    for (const b of side.querySelectorAll('.book')) if (b.offsetParent) ok('はみ出し', b.scrollWidth <= b.clientWidth + 1, b.textContent);
    await sleep(300); await rpc('shot', { name: 'series_side' });
    await goHome(); await idle(); const twin = [...ul.children].filter(l => l.classList.contains('vol') && /同じ題名/.test(l.textContent));
    twin[0].querySelector('.del').click(); await until(() => ul.querySelectorAll('.group').length === 1); ok('1冊だけになれば本に戻る', shown(ul).includes('同じ題名の本'), shown(ul));
    settings.lang = 'ar'; await changeLang(); await until(() => ul.querySelector('.group')); ul.querySelector('.group .book').click(); await sleep(300); await rpc('shot', { name: 'series_ar' });
  } catch (e) { fails.push('例外 ' + e.stack); }
  send('done', { result: { fails, R } });
})();
