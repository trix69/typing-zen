// Get the iPhone app (2026-12-06, like Violin Toolkit's): next to View stats on iPhone/iPad browsers other than Safari
// (Safari shows Apple's banner from the apple-itunes-app meta); never on a computer, in Safari, or in the app.
const { chromium } = require('playwright');
const base = process.argv[2], KEY = process.argv[3];
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const UA = {
  iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  iphoneWeChat: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.50(0x1800322c) NetType/WIFI Language/en',
  ipadFirefox: 'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};
(async () => {
  const b = await chromium.launch();
  const open = async (ua, opts = {}) => {
    const ctx = await b.newContext({ userAgent: UA[ua], viewport: { width: 390, height: 844 } });
    await ctx.addInitScript(([K, lang, app]) => {
      speechSynthesis.speak = () => {};
      if (!localStorage.getItem(K)) localStorage.setItem(K, JSON.stringify({ current: 'u1', lang, users: { u1: { id: 'u1', name: 'Sam', year: 'Y3', lang } } }));
      localStorage.setItem('typingZen.autoUpd', 'off');
      if (app) { window.TZiOSApp = true; window.webkit = { messageHandlers: { tz: { postMessage() {} } } }; }
    }, [KEY, opts.lang || 'en', !!opts.app]);
    const p = await ctx.newPage(), errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(base); await p.waitForTimeout(600);
    if (await p.isVisible('#continueBtn')) { await p.click('#continueBtn'); await p.waitForTimeout(300); }
    return { ctx, p, errs };
  };
  const seen = async (p) => (await p.isVisible('#getApp')) ? (await p.innerText('#getApp')).trim() : null;
  for (const [ua, want, lang] of [['iphoneChrome', 'Get the iPhone app'], ['iphoneWeChat', 'Get the iPhone app'], ['ipadFirefox', 'Get the iPad app'],
    ['iphoneChrome', 'Hent iPhone-appen', 'da'], ['ipadFirefox', 'Hent iPad-appen', 'da'], ['iphoneSafari', null], ['mac', null]]) {
    const { ctx, p, errs } = await open(ua, { lang });
    ok(await p.isVisible('#home'), `${ua}${lang ? ' (' + lang + ')' : ''}: on the home screen`);
    const s = await seen(p);
    ok(s === want, `${ua}${lang ? ' (' + lang + ')' : ''}: ${want ? `"${want}"` : 'no button'} (${s === null ? 'none' : `"${s}"`})`);
    if (want) {
      const a = await p.$eval('#getApp', (el) => ({ href: el.href, target: el.target, row: !!el.closest('.today-row'), h: el.getBoundingClientRect().height }));
      ok(a.href === 'https://apps.apple.com/app/id6843231060' && a.target === '_blank' && a.row, `${ua}: App Store link in the today row (${a.href})`);
      const sb = await p.$eval('#statsBtn', (el) => el.getBoundingClientRect().height);
      ok(Math.abs(a.h - sb) <= 2, `${ua}: same height as View stats (${a.h.toFixed(1)} / ${sb.toFixed(1)})`);
      if (!lang) { // the keyboard focus ring is the app's 3px accent, as View stats' (Hermes R101.1)
        await p.focus('#statsBtn'); await p.keyboard.press('Tab');
        const ring = await p.evaluate(() => { const c = getComputedStyle(document.querySelector('#getApp'));
          return { id: document.activeElement.id, a: c.outlineStyle + ' ' + c.outlineWidth + ' ' + c.outlineColor }; });
        ok(ring.id === 'getApp' && /^solid 3px/.test(ring.a), `${ua}: focus ring "${ring.a}"`);
      }
    }
    ok(!errs.length, `${ua}: no errors ${errs.join('|')}`);
    await ctx.close();
  }
  const { ctx, p } = await open('iphoneChrome', { app: true });
  ok((await seen(p)) === null, 'the iPhone app itself: no button');
  await ctx.close();
  await b.close();
})();
