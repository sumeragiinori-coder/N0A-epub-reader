// ページ送りの動き(Windows の「アニメーション効果」がオンの場合)を確かめる
(async () => {
  const fails = [], R = { 動きを減らす設定: matchMedia('(prefers-reduced-motion: reduce)').matches };
  const ok = (n, c, i) => { if (!c) fails.push(n + ' ' + JSON.stringify(i ?? '')); };
  try {
    await rpc('cdp', { method: 'Emulation.setEmulatedMedia', args: { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] } });
    for (const [n, dir] of [['tate.epub', 1], ['yoko.epub', -1]]) {
      await openBook('__BOOKS__/' + n); while (busy || !book.exact) await sleep(30);
      await goGlobal(2);
      const t = performance.now(), p = turn(1), xs = [];
      let shot;
      while (busy) { const v = pool.get(cur.u).view; xs.push(v.frame.contentWindow.scrollX / v.w); if (!shot && xs.length === 5) shot = rpc('shot', { name: 'm_' + n }); await new Promise(requestAnimationFrame); }
      await p; await shot;
      R[n] = { ms: Math.round(performance.now() - t), コマ数: xs.length };
      ok(n + ' 途中のコマがある', new Set(xs.map(x => x.toFixed(2))).size > 4, xs);
      ok(n + ' 一方向に動く', xs.every((x, i) => !i || (x - xs[i - 1]) * dir <= 0.001), xs);
      const a = units[cur.u].g + cur.l; for (let i = 0; i < 20; i++) turn(1); while (busy) await sleep(10); ok(n + ' 連打', units[cur.u].g + cur.l === a + 20);
    }
  } catch (e) { fails.push(e.stack); }
  send('done', { result: { fails, R } });
})();
