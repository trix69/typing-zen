// The automatic update check (2026-11-03): asked on opening when the site has a newer release, Update / Later,
// never during a round, once per release per visit, and Settings > Automatic update check turns it off.
// version.json is replaced through route interception, so the site's real files are never changed.
const { chromium } = require('playwright');
const base = process.argv[2], KEY = process.argv[3];
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const NEWER = JSON.stringify({ version: '99.0', build: 'ffffffffff', appstore: '1.0' });
const STORE = JSON.stringify({ version: '99.0', build: 'ffffffffff', appstore: '99.1' });
(async () => {
  const b = await chromium.launch();
  const open = async (opts = {}) => {
    const ctx = await b.newContext({ viewport: { width: 1180, height: 820 }, serviceWorkers: 'block' });
    await ctx.addInitScript(([K, off, lang, fresh]) => {
      speechSynthesis.speak = () => {};
      if (!sessionStorage.done) {
        sessionStorage.done = 1;
        if (!fresh) localStorage.setItem(K, JSON.stringify({ current: 'u1', lang, users: { u1: { id: 'u1', name: 'Luke', year: 'Y3', lang } } }));
        if (off) localStorage.setItem('typingZen.autoUpd', 'off');
      }
    }, [KEY, !!opts.off, opts.lang || 'en', !!opts.fresh]);
    // The app: answers {storeVersion} like the Swift lookup with opts.apple ('' = lookup failed; 'silent' = an old
    // build that ignores the message), and records what it was asked.
    if (opts.ios) await ctx.addInitScript(([apple, slow]) => {
      window.TZiOSApp = true; window.__asked = [];
      window.webkit = { messageHandlers: { tz: { postMessage(m) {
        window.__asked.push(m);
        if (m && 'storeVersion' in m && apple !== 'silent') setTimeout(() => window.TZStoreVersion && window.TZStoreVersion(apple), slow || 50);
      } } } };
    }, [opts.apple === undefined ? '' : opts.apple, opts.slow || 0]);
    if (opts.ver) await ctx.addInitScript((v) => document.addEventListener('DOMContentLoaded', () => { document.querySelector('#appVersion').textContent = v; }), opts.ver);
    const p = await ctx.newPage(), errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    let hits = 0, release;
    const gate = opts.gate ? new Promise((r) => (release = r)) : null;
    if (opts.down) await p.route(/version\.json/, (r) => { hits++; r.abort(); });
    else if (opts.newer || opts.store || opts.json) await p.route(/version\.json/, async (r) => { hits++; if (gate) await gate; r.fulfill({ contentType: 'application/json', body: opts.json ? JSON.stringify(opts.json) : opts.store ? STORE : NEWER }); });
    else await p.route(/version\.json/, (r) => { hits++; r.continue(); });
    await p.goto(base);
    return { ctx, p, errs, hits: () => hits, release: () => release && release() };
  };
  const shown = (p) => p.isVisible('#updSheet');

  // 1. A newer release on the welcome screen: asked, Update focused, Tab stays inside, Esc closes.
  let { ctx, p, errs, hits } = await open({ newer: true });
  ok(!(await shown(p)), 'not asked straight away');
  await p.waitForTimeout(2500);
  ok(await shown(p), 'asked about 1.5 s after opening');
  ok(/Version 99\.0 is ready\. Update now\?/.test(await p.textContent('#updMsg')), 'message: ' + await p.textContent('#updMsg'));
  ok(await p.evaluate(() => document.activeElement.id) === 'updNow', 'Update has the focus');
  for (let i = 0; i < 4; i++) await p.keyboard.press('Tab');
  ok(await p.evaluate(() => !!document.activeElement.closest('#updSheet')), 'Tab stays in the question');
  await p.keyboard.press('Escape');
  ok(!(await shown(p)), 'Esc closes it');
  ok(await p.isVisible('#welcome'), 'still on the welcome screen');
  const before = hits();
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await p.waitForTimeout(800);
  ok(hits() === before && !(await shown(p)), 'coming back within 6 hours: not checked or asked again');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await ctx.close();

  // 2. Later closes it and keeps the page; clicking outside also closes it.
  ({ ctx, p, errs } = await open({ newer: true }));
  await p.waitForTimeout(2500);
  await p.click('#updLater');
  ok(!(await shown(p)) && await p.isVisible('#welcome'), 'Later closes it and stays');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await ctx.close();

  // 3. Update reloads with the new version in the address (no offline copy here).
  ({ ctx, p, errs } = await open({ newer: true }));
  await p.waitForTimeout(2500);
  await Promise.all([p.waitForNavigation(), p.click('#updNow')]);
  ok(/\?v=ffffffffff$/.test(p.url()), 'Update opens the new version: ' + p.url().replace(base, ''));
  await ctx.close();

  // 4. The same version on the site: never asked.
  ({ ctx, p, errs } = await open());
  await p.waitForTimeout(2500);
  ok(!(await shown(p)), 'same version: not asked');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await ctx.close();

  // 5. During a round it waits, and asks once back home.
  let rel;
  ({ ctx, p, errs, release: rel } = await open({ newer: true, gate: true }));
  await p.click('#continueBtn'); await p.click('.mode[data-mode="spell"]'); await p.click('#lenChoices button');
  await p.waitForTimeout(300);
  ok(await p.isVisible('#play'), 'in a Spelling Bee round');
  rel(); await p.waitForTimeout(2500);
  ok(!(await shown(p)), 'not asked during the round');
  await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  ok(await p.isVisible('#home'), 'back home');
  await p.waitForTimeout(5500);
  ok(await shown(p), 'asked once back home');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await ctx.close();

  // 6. Settings: On by default; Off is kept, and then nothing is asked.
  ({ ctx, p, errs } = await open());
  await p.click('#welcomeSettingsBtn');
  ok(await p.getAttribute('#segUpd [data-upd="on"]', 'aria-checked') === 'true', 'Settings: Automatic update check On by default');
  await p.click('#segUpd [data-upd="off"]');
  ok(await p.evaluate(() => localStorage.getItem('typingZen.autoUpd')) === 'off', 'Off is saved for this device');
  ok(await p.getAttribute('#segUpd [data-upd="off"]', 'aria-checked') === 'true', 'Off shown as chosen');
  await ctx.close();
  ({ ctx, p, errs, hits } = await open({ newer: true, off: true }));
  await p.waitForTimeout(2500);
  ok(!(await shown(p)) && hits() === 0, 'turned off: not checked or asked');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await ctx.close();

  // 7. Support: the coffee link, and its QR code beside it on a computer only.
  ({ ctx, p, errs } = await open());
  await p.click('#welcomeSettingsBtn');
  ok(await p.getAttribute('#coffeeLink', 'href') === 'https://buymeacoffee.com/trinks', 'Buy me a coffee links to buymeacoffee.com/trinks');
  ok(await p.getAttribute('#coffeeLink', 'target') === '_blank', 'opens in a new tab');
  ok(await p.isVisible('.support-qr') && await p.evaluate(() => document.querySelector('.support-qr').naturalWidth) === 300, 'QR code shown on a computer and loaded');
  await p.setViewportSize({ width: 390, height: 844 });
  ok(!(await p.isVisible('.support-qr')), 'no QR code on a phone-sized screen');
  await ctx.close();

  // 8. Danish.
  ({ ctx, p, errs } = await open({ newer: true, lang: 'da' }));
  await p.waitForTimeout(2500);
  ok(await p.textContent('#updTitle') === 'Ny version' && /er klar/.test(await p.textContent('#updMsg')), 'Danish question: ' + await p.textContent('#updMsg'));
  ok(await p.textContent('#updNow') === 'Opdater' && await p.textContent('#updLater') === 'Senere', 'Danish buttons');
  await p.keyboard.press('Escape');
  await p.click('#welcomeSettingsBtn');
  ok(await p.textContent('#lblUpd') === 'Automatisk opdateringstjek' && /Giv mig en kop kaffe/.test(await p.textContent('#coffeeLink')), 'Danish Settings labels');
  ok(await p.getAttribute('.support-qr', 'alt') === 'QR-kode til buymeacoffee.com/trinks', 'Danish QR description');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await ctx.close();

  // 9. A first visit with a name half typed: not asked while typing (Hermes R76.1); asked once the box is left empty.
  ({ ctx, p, errs } = await open({ newer: true, fresh: true }));
  await p.waitForTimeout(500);
  await p.click('#newName'); await p.keyboard.type('Lu');
  await p.waitForTimeout(2000);
  ok(!(await shown(p)), 'not asked while a name is being typed');
  await p.keyboard.type('ke');
  ok(await p.inputValue('#newName') === 'Luke' && await p.evaluate(() => document.activeElement.id) === 'newName', 'the name keeps every letter and the caret');
  await p.fill('#newName', ''); await p.evaluate(() => document.activeElement.blur());
  await p.waitForTimeout(5500);
  ok(await shown(p), 'asked once the name box is empty and left');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await ctx.close();

  // 10. Name typed and a year chosen, then a pause (Hermes R76.3): not asked; Enter joins; asked on home after.
  ({ ctx, p, errs } = await open({ newer: true, fresh: true }));
  await p.waitForTimeout(500);
  await p.click('#newName'); await p.keyboard.type('Luke');
  await p.click('#newYear button[data-year="Y4"]');
  await p.waitForTimeout(6000);
  ok(!(await shown(p)), 'name and year filled, focus on the year: not asked');
  await p.keyboard.press('Enter'); await p.waitForTimeout(500);
  ok(await p.isVisible('#home') && !/\?v=/.test(p.url()), 'Enter joins (home, no reload)');
  await p.waitForTimeout(6000);
  ok(await shown(p), 'asked on home after joining');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await ctx.close();
  // 11. Clicked into the empty name box, then a pause (Hermes R76.4): not asked; the name then types in full.
  ({ ctx, p, errs } = await open({ newer: true, fresh: true }));
  await p.waitForTimeout(300);
  await p.click('#newName'); await p.waitForTimeout(2500);
  ok(!(await shown(p)) && await p.evaluate(() => document.activeElement.id) === 'newName', 'caret in the empty name box: not asked');
  await p.keyboard.type('Luke', { delay: 60 });
  ok(await p.inputValue('#newName') === 'Luke', 'the name types in full');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await ctx.close();

  // 12. Settings > Check for updates asks too (user's request, 2026-11-12): no reload until Update; Later keeps
  // this build and says it is ready; Check again asks again; with the automatic check Off it still asks.
  for (const off of [false, true]) {
    const T = (m) => `manual check, automatic ${off ? 'Off' : 'On'}: ${m}`;
    ({ ctx, p, errs } = await open({ newer: true, off }));
    const url0 = p.url(), ver0 = await p.textContent('#appVersion');
    await p.click('#welcomeSettingsBtn'); await p.waitForTimeout(300);
    await p.click('#verBtn'); await p.waitForTimeout(800);
    ok(await shown(p), T('the question appears over Settings'));
    ok(p.url() === url0 && await p.textContent('#appVersion') === ver0, T(`no reload (${p.url().replace(base, '/') || '/'}, version ${ver0})`));
    await p.click('#updLater'); await p.waitForTimeout(300);
    ok(!(await shown(p)) && /99\.0 is ready/.test(await p.textContent('#verMsg')), T(`Later: "${await p.textContent('#verMsg')}"`));
    await p.waitForTimeout(6000); // the automatic check's 5 s retry has had its chance
    ok(!(await shown(p)), T('not asked again by itself after Later'));
    await p.click('#verBtn'); await p.waitForTimeout(800);
    ok(await shown(p), T('Check again asks again'));
    if (off) {
      await Promise.all([p.waitForNavigation({ timeout: 10000 }), p.click('#updNow')]);
      ok(/\?v=ffffffffff$/.test(p.url()), T('Update installs it: ' + p.url().replace(base, '')));
    }
    ok(!errs.length, T('no errors ' + errs.join('|')));
    await ctx.close();
  }
  // 14. Update (user's request, 2026-12-06): the window stays with "Updating…" and a 0-100 % bar, no buttons, Esc and
  // clicking outside don't close it, and the page reloads only once the bar is full.
  ({ ctx, p, errs } = await open({ newer: true }));
  await p.waitForTimeout(2500);
  ok((await p.$$eval('.upd-row button', (bs) => bs.map((x) => x.id))).join() === 'updLater,updNow', 'Later and Update side by side, Later first');
  ok(await p.isVisible('#updNote') && !(await p.isVisible('#updProg')), 'note shown, no bar before Update');
  await p.evaluate(() => { window.__pcts = []; new MutationObserver(() => window.__pcts.push(document.querySelector('#updPct').textContent)).observe(document.querySelector('#updPct'), { childList: true, characterData: true, subtree: true }); addEventListener('beforeunload', () => sessionStorage.setItem('pcts', window.__pcts.join(','))); });
  const nav = p.waitForNavigation();
  await p.click('#updNow'); await p.waitForTimeout(150);
  ok(await p.textContent('#updTitle') === 'Updating…' && /Version 99\.0/.test(await p.textContent('#updMsg')), 'title "Updating…", ' + await p.textContent('#updMsg'));
  ok(await p.isVisible('#updProg') && !(await p.isVisible('#updNow')) && !(await p.isVisible('#updLater')) && !(await p.isVisible('#updNote')), 'progress bar instead of the buttons');
  await p.keyboard.press('Escape'); await p.mouse.click(5, 5);
  ok(await shown(p), 'Esc and clicking outside leave it open');
  await nav;
  const pcts = (await p.evaluate(() => sessionStorage.getItem('pcts')) || '').split(',');
  ok(pcts[pcts.length - 1] === '100%' && pcts.length > 10, `bar counted up to 100% before the reload (${pcts.length} steps, last ${pcts[pcts.length - 1]})`);
  ok(/\?v=ffffffffff$/.test(p.url()), 'then opens the new version');
  await ctx.close();

  // 15. Danish wording.
  ({ ctx, p, errs } = await open({ newer: true, lang: 'da' }));
  await p.waitForTimeout(2500);
  ok(await p.textContent('#updNote') === 'Dine fremskridt og indstillinger bevares.', 'Danish note: ' + await p.textContent('#updNote'));
  ok(await p.getAttribute('#updBar', 'aria-label') === 'Opdaterer', 'Danish progress bar label: ' + await p.getAttribute('#updBar', 'aria-label'));
  await ctx.close();

  // 16. The iPhone/iPad app: asks only when the App Store has a newer version (version.json "appstore"), and Update
  // opens the App Store page; Settings > Check for updates does the same.
  ({ ctx, p, errs } = await open({ newer: true, ios: true }));
  await p.waitForTimeout(2500);
  ok(!(await shown(p)), 'app: a newer website but not on the App Store yet: not asked');
  await p.click('#welcomeSettingsBtn'); await p.waitForTimeout(300);
  await p.click('#verBtn'); await p.waitForTimeout(800);
  ok(await p.textContent('#verMsg') === 'Up to date' && !(await shown(p)), 'app: manual check says "' + await p.textContent('#verMsg') + '"');
  await ctx.close();
  ({ ctx, p, errs } = await open({ store: true, ios: true }));
  await p.waitForTimeout(2500);
  ok(await shown(p) && await p.textContent('#updMsg') === 'Version 99.1 is available.', 'app: asked: ' + await p.textContent('#updMsg'));
  ok(await p.textContent('#updNow') === 'Update on the App Store', 'app: button "' + await p.textContent('#updNow') + '"');
  await p.click('#updNow'); await p.waitForTimeout(800);
  ok(!(await shown(p)) && !(await p.isVisible('#updProg')), 'app: Update closes the window, no progress bar (the App Store updates it)');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  ok(JSON.stringify(await p.evaluate(() => window.__asked.find((m) => 'storeVersion' in m))) === '{"storeVersion":"6843231060"}', 'app: asked Apple about Typing Zen (id 6843231060)');
  await ctx.close();

  // 17. Apple's lookup (2026-12-07, like Violin Toolkit's): the higher of Apple's answer and version.json's wins.
  const appAsk = async (opts, want, what) => {
    ({ ctx, p, errs } = await open({ ios: true, ...opts }));
    await p.waitForTimeout(opts.wait || 2500);
    const m = (await shown(p)) ? await p.textContent('#updMsg') : null;
    ok(m === (want ? `Version ${want} is available.` : null), `app: ${what}: ${m || 'not asked'}`);
    ok(!errs.length, 'no errors ' + errs.join('|'));
    await ctx.close();
  };
  await appAsk({ newer: true, apple: '99.2' }, '99.2', 'Apple has 99.2, version.json still 1.0');
  await appAsk({ store: true, apple: '1.0' }, '99.1', 'Apple lags (1.0), version.json says 99.1');
  await appAsk({ store: true, apple: '99.3' }, '99.3', 'both newer: the higher (Apple 99.3, site 99.1)');
  await appAsk({ down: true, apple: '99.2' }, '99.2', 'site unreachable, Apple 99.2');
  await appAsk({ newer: true, apple: '1.0' }, null, 'Apple and site both older');
  await appAsk({ store: true, apple: 'silent', wait: 14500 }, '99.1', 'a build without the lookup: version.json after 12 s');
  ({ ctx, p, errs } = await open({ ios: true, down: true, apple: '' }));
  await p.click('#welcomeSettingsBtn'); await p.waitForTimeout(300);
  await p.click('#verBtn'); await p.waitForTimeout(1500);
  ok(/Can't check/.test(await p.textContent('#verMsg')) && !(await shown(p)), 'app: nothing answers: "' + await p.textContent('#verMsg') + '"');
  await ctx.close();

  // 18. A test build's own version "1.24-test" is 1.24, not 1.0 (Hermes R99.1): an older App Store version is not offered.
  await appAsk({ ver: '1.24-test', json: { version: '1.24-test', appstore: '1.23' }, apple: '1.23' }, null, '1.24-test page, App Store 1.23');
  await appAsk({ ver: '1.24-test', json: { version: '1.24-test', appstore: '1.25' }, apple: '' }, '1.25', '1.24-test page, App Store 1.25');
  // Two asks at once (the automatic one and Check for updates, Apple answering after 3 s): both finish (R103).
  ({ ctx, p, errs } = await open({ ios: true, store: true, apple: '99.1', slow: 3000 }));
  await p.click('#welcomeSettingsBtn'); await p.waitForTimeout(1900);
  await p.click('#verBtn'); await p.waitForTimeout(4000);
  const asks = await p.evaluate(() => window.__asked.filter((m) => 'storeVersion' in m).length);
  ok(asks === 2 && await shown(p) && await p.textContent('#updMsg') === 'Version 99.1 is available.', `app: two asks (${asks}), one window`);
  ok(await p.textContent('#verMsg') === 'Version 99.1 available', 'app: Check for updates says "' + await p.textContent('#verMsg') + '" (Violin Toolkit\'s wording)');
  await p.click('#updLater'); await p.waitForTimeout(10000);
  ok(!(await shown(p)), 'app: after Later, the first ask finishing does not ask again');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await ctx.close();

  // 13. Up to date, and offline: the old messages, no question.
  ({ ctx, p, errs } = await open({}));
  await p.click('#welcomeSettingsBtn'); await p.waitForTimeout(300);
  await p.click('#verBtn'); await p.waitForTimeout(800);
  ok(await p.textContent('#verMsg') === 'Up to date' && !(await shown(p)), 'manual check, same version: "Up to date", no question');
  await ctx.setOffline(true);
  await p.click('#verBtn'); await p.waitForTimeout(800);
  ok(await p.textContent('#verMsg') === "Can't check while offline" && !(await shown(p)), 'manual check offline: "' + await p.textContent('#verMsg') + '", no question');
  ok(!errs.length, 'no errors ' + errs.join('|'));
  await ctx.close();
  await b.close();
})();
