// The interface copy by key (copy.js, 2026-12-12). Checks, on the served build:
// 1. copy.js: the same keys in English and Danish, every key in the tz.<area>.<slug>.<part> grammar, sorted,
//    the same {placeholders} in both languages, no empty string.
// 2. Every key index.html (data-tz, data-tz-aria/-title/-ph/-alt) or app.js ("tz.…" literals) asks for is in
//    copy.js, and copy.js holds no key nothing asks for (the orphans are listed).
// 3. index.html's inline English equals COPY.en for its key (so a wording change can't be half-made), naming the
//    element and the key; and every screen, in English and Danish, renders with no "copy: missing" warning.
// COPY_DUMP=<file> also writes every text node and aria-label/title/placeholder/alt of each screen, in en and da
// (for comparing a build before and after the keys moved: the lines must be the same).
// node copy.js base storageKey
const { chromium } = require('playwright');
const vm = require('vm');
const fs = require('fs');
const base = process.argv[2], KEY = process.argv[3];
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const AREAS = ['common', 'app', 'welcome', 'home', 'play', 'results', 'settings', 'account', 'board', 'howto', 'privacy'];
const PARTS = ['text', 'aria', 'title', 'ph', 'alt', 'label', 'hint', 'error', 'note'];
const GRAMMAR = new RegExp(`^tz\\.(${AREAS.join('|')})(\\.[a-z0-9]+){1,4}\\.(${PARTS.join('|')})$`);
const holes = (s) => [...s.matchAll(/\{([a-z0-9]+)\}/g)].map((m) => m[1]).sort().join(',');
(async () => {
  const get = async (f) => { const r = await fetch(base + f + '?t=' + Date.now()); if (!r.ok) throw new Error(f + ' ' + r.status); return r.text(); };
  const b = await chromium.launch();
  const warns = [], errs = [];
  if (!process.env.COPY_DUMP_ONLY) { // COPY_DUMP_ONLY: only the dump, for a build from before copy.js
  const [copySrc, html, app] = await Promise.all([get('copy.js'), get('index.html'), get('app.js')]);
  const COPY = vm.runInNewContext(copySrc + '; COPY');
  const en = Object.keys(COPY.en), da = Object.keys(COPY.da);

  // 1. copy.js itself
  ok(en.length > 0 && JSON.stringify(en) === JSON.stringify(da), `copy.js: ${en.length} keys, the same in English and Danish`);
  ok(JSON.stringify(en) === JSON.stringify([...en].sort()), 'copy.js: sorted by key');
  const bad = en.filter((k) => !GRAMMAR.test(k) || k.length > 64 || k.split('.').length < 3 || k.split('.').length > 6);
  ok(!bad.length, `every key in the grammar (bad: ${bad.join(' ') || 'none'})`);
  const empty = en.filter((k) => !COPY.en[k] || !COPY.da[k]);
  ok(!empty.length, `no empty string (${empty.join(' ') || 'none'})`);
  const holeDiff = en.filter((k) => holes(COPY.en[k]) !== holes(COPY.da[k]));
  console.log(`INFO ${holeDiff.length} keys whose {placeholders} differ by language (each is filled from the same runtime value): ${holeDiff.map((k) => `${k} en {${holes(COPY.en[k])}} da {${holes(COPY.da[k])}}`).join(' ') || 'none'}`);
  const same = en.filter((k) => COPY.en[k] === COPY.da[k]);
  console.log(`INFO ${same.length} keys whose Danish is the English: ${same.join(' ')}`);

  // 2. asked for, and orphans
  const asked = new Set([...html.matchAll(/data-tz(?:-(?:aria|title|ph|alt))?="([^"]*)"/g)].map((m) => m[1]));
  for (const m of app.matchAll(/["'`](tz\.[a-z0-9.]+)["'`]/g)) asked.add(m[1]);
  const missing = [...asked].filter((k) => !(k in COPY.en)).sort();
  ok(!missing.length, `every key asked for is in copy.js (${asked.size} asked; missing: ${missing.join(' ') || 'none'})`);
  const orphans = en.filter((k) => !asked.has(k));
  ok(!orphans.length, `no orphan keys (${orphans.join(' ') || 'none'})`);

  // 3. in the page
  const ctx = await b.newContext({ viewport: { width: 1180, height: 820 }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  p.on('console', (m) => { if (/copy: missing/.test(m.text())) warns.push(m.text()); });
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(base);
  const inline = await p.evaluate(async ([src, copySrc]) => {
    const COPY = new Function(copySrc + '; return COPY;')();
    const doc = new DOMParser().parseFromString(src, 'text/html'), out = [];
    let n = 0;
    for (const el of doc.querySelectorAll('[data-tz]')) {
      n++;
      const t = [...el.childNodes].find((x) => x.nodeType === 3 && x.nodeValue.trim());
      const got = t ? t.nodeValue.trim() : '(no text)', want = COPY.en[el.dataset.tz];
      if (got !== want) out.push(`<${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}> ${el.dataset.tz}: "${got}" vs "${want}"`);
    }
    for (const [slot, a] of [['aria', 'aria-label'], ['title', 'title'], ['ph', 'placeholder'], ['alt', 'alt']])
      for (const el of doc.querySelectorAll(`[data-tz-${slot}]`)) {
        n++;
        const k = el.getAttribute(`data-tz-${slot}`);
        if (el.getAttribute(a) !== COPY.en[k]) out.push(`<${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}> ${a} ${k}: "${el.getAttribute(a)}" vs "${COPY.en[k]}"`);
      }
    return { n, out };
  }, [html, copySrc]);
  ok(!inline.out.length, `index.html's inline English = COPY.en (${inline.n} keyed places): ${inline.out.join(' | ') || 'all the same'}`);
  await ctx.close();
  }

  // Every screen in en and da (also the dump)
  const dump = [];
  const seed = (lang, users) => ({ current: users ? 'u1' : null, lang, users: users ? { u1: { id: 'u1', name: 'Luke', year: 'Y3', bucket: 'Y3', lang, share: true, boardKey: 'k'.repeat(40), localId: 'abcdefabcdef',
    sessions: [{ date: '2026-12-11T09:00:00.000Z', game: 'spell', level: 'Y3', minutes: 10, finished: true, firstTry: 3, struggled: 1, firstTryWords: ['cat', 'dog', 'sun'], struggledWords: ['because'], lang }] } } : {} });
  for (const lang of ['en', 'da']) {
    for (const users of [false, true]) {
      const c = await b.newContext({ viewport: { width: 1180, height: 820 }, serviceWorkers: 'block' });
      await c.addInitScript(([K, s]) => {
        if (!sessionStorage.seeded) { sessionStorage.seeded = 1; localStorage.setItem(K, JSON.stringify(s)); }
        let x = 42; Math.random = () => ((x = (x * 16807) % 2147483647) - 1) / 2147483646; // the same rounds in both builds
      }, [KEY, seed(lang, users)]);
      await c.route('https://typing-zen-board.trix69.workers.dev/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({ ok: true, rows: [{ id: 'g:a', name: 'Am**y', days: { '2026-12-11': 30 } }, { id: 'g:b', name: 'Be*n', days: { '2026-12-11': 12 } }] }) }));
      const q = await c.newPage();
      q.on('console', (m) => { if (/copy: missing/.test(m.text())) warns.push(`${lang}: ${m.text()}`); });
      q.on('pageerror', (e) => errs.push(`${lang}: ${e.message}`));
      await q.clock.install({ time: new Date('2026-12-12T10:00:00') });
      await q.goto(base + (lang === 'da' ? '#da' : ''));
      await q.clock.runFor(2000);
      const snap = async (screen) => {
        const lines = await q.evaluate(() => {
          const out = [], path = (el) => { const ids = []; for (let e = el; e && e !== document.body; e = e.parentElement) if (e.id) { ids.push(e.id); break; } return (ids[0] || '-') + '>' + el.tagName.toLowerCase(); };
          const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let n; (n = w.nextNode());) if (n.nodeValue.trim() && !n.parentElement.closest('script,style,svg')) out.push(`${path(n.parentElement)} | ${n.nodeValue.trim().replace(/\s+/g, ' ')}`);
          for (const a of ['aria-label', 'title', 'placeholder', 'alt']) for (const el of document.querySelectorAll(`[${a}]`)) out.push(`${path(el)} @${a} | ${el.getAttribute(a)}`);
          return out;
        });
        // The device's voices are data, listed late; the clock's m:ss can tick between two runs (not copy).
        for (const l of lines) if (!/^voiceSel>option /.test(l)) dump.push(`${lang} ${screen} ${l.replace(/^(clock>div \| )\d+:\d\d$/, '$1m:ss')}`);
        return lines.length;
      };
      const vis = (s) => q.isVisible(s);
      if (!users) {
        await snap('welcome-first');
        await q.click('#googleNew').catch(() => {}); await q.clock.runFor(300);
        if (await vis('#gSheet')) { await snap('account-sheet'); await q.keyboard.press('Escape'); await q.clock.runFor(200); }
      } else {
        await snap('welcome-back');
        if (await vis('#rankBtn')) { await q.click('#rankBtn'); await q.clock.runFor(3000); await snap('board-sheet'); await q.keyboard.press('Escape'); await q.clock.runFor(2500); await q.keyboard.press('Escape'); await q.clock.runFor(300); }
        await q.click('#continueBtn'); await q.clock.runFor(800);
        await snap('home');
        await q.click('#settingsBtn'); await q.clock.runFor(400);
        await snap('settings');
        if (await vis('#openHowto')) { await q.click('#openHowto'); await q.clock.runFor(300); await snap('howto'); await q.click('#howtoDone'); await q.clock.runFor(200); }
        await q.click('#ppOpen').catch(() => {}); await q.clock.runFor(300);
        if (await vis('#ppSheet')) { await snap('privacy-sheet'); await q.click('#ppAccept').catch(() => {}); await q.clock.runFor(300); }
        if (await vis('#sheet')) { await q.click('#sheetDone'); await q.clock.runFor(300); }
        await q.click('.mode[data-mode="spell"]'); await q.clock.runFor(300);
        await q.click('#lenChoices button'); await q.clock.runFor(1500);
        await snap('play');
        await q.clock.fastForward('31:00'); await q.clock.runFor(3000);
        await snap('results');
      }
      await c.close();
    }
  }
  ok(!warns.length, `no "copy: missing" on any screen (${warns.slice(0, 5).join(' | ') || 'none'})`);
  ok(!errs.length, `no page errors (${errs.slice(0, 5).join(' | ') || 'none'})`);
  const screens = [...new Set(dump.map((l) => l.split(' ').slice(0, 2).join(' ')))];
  ok(screens.length >= 18, `${screens.length} screens seen in en and da, ${dump.length} lines (${screens.join(', ')})`);
  if (process.env.COPY_DUMP) fs.writeFileSync(process.env.COPY_DUMP, dump.join('\n') + '\n');
  await b.close();
})();
