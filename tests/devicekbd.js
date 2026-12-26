// Typing with the phone's own keyboard (the hidden #typer box): each letter counts once, whichever way the device
// sends it (user's report, 2026-12-22: an iPhone scored 56% in Word Garden typed without a slip, every word listed
// to practise again: its keydown was counted, and then the same letter in the box once more).
//   ios      keydown with the letter, nothing in the box
//   ios2     keydown with the letter, and the letter in the box too (the reported iPhone)
//   android  keydown "Unidentified", the letter only in the box
//   ctrlv    Ctrl/Cmd+V, then the whole word pasted (Hermes R113.1: the shortcut's letter isn't a typed letter)
//   paste    the first letter as a keydown, then the rest in one box-only event, like a paste or dictation (Hermes R111.1)
// node devicekbd.js base storageKey
const { chromium } = require('playwright');
const base = process.argv[2], KEY = process.argv[3];
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };

(async () => {
  const b = await chromium.launch(); const errs = [];
  for (const how of ['ios', 'ios2', 'android', 'paste', 'ctrlv']) {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await ctx.addInitScript(([K, v]) => { speechSynthesis.speak = (u) => setTimeout(() => u.onend && u.onend(), 5); localStorage.setItem(K, JSON.stringify(v)); },
      [KEY, { current: 'u', users: { u: { name: 'Luke', year: 'Y2', bucket: 'Y2', lang: 'en', id: 'u', sessions: [] } } }]);
    const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(how + ': ' + e.message));
    await p.goto(base); await p.waitForTimeout(300);
    await p.click('#continueBtn'); await p.waitForTimeout(200);
    await p.click('.mode[data-mode="words"]'); await p.waitForTimeout(500);
    ok(await p.evaluate(() => document.querySelector('#play').classList.contains('native') && document.activeElement.id === 'typer'), `${how}: the device keyboard is up (#typer focused)`);
    let words = 0;
    for (let i = 0; i < 12 && await p.isVisible('#play'); i++) {
      const word = (await p.textContent('#line')).trim();
      await p.evaluate(([w, how]) => {
        const box = document.querySelector('#typer');
        if (how === 'ctrlv') {
          box.dispatchEvent(new KeyboardEvent('keydown', { key: w[0], ctrlKey: true, metaKey: true, bubbles: true, cancelable: true }));
          return new Promise((r) => setTimeout(() => { box.value = w; box.dispatchEvent(new InputEvent('input', { bubbles: true, data: w, inputType: 'insertFromPaste' })); r(); }, 20));
        }
        if (how === 'paste') {
          box.dispatchEvent(new KeyboardEvent('keydown', { key: w[0], bubbles: true, cancelable: true }));
          return new Promise((r) => setTimeout(() => { box.value = w.slice(1); box.dispatchEvent(new InputEvent('input', { bubbles: true, data: w.slice(1), inputType: 'insertFromPaste' })); r(); }, 400));
        }
        for (const ch of w) {
          const kd = new KeyboardEvent('keydown', { key: how === 'android' ? 'Unidentified' : ch, bubbles: true, cancelable: true });
          box.dispatchEvent(kd);
          if (how === 'android' || how === 'ios2') { box.value += ch; box.dispatchEvent(new InputEvent('input', { bubbles: true, data: ch, inputType: 'insertText' })); }
        }
      }, [word, how]);
      words++;
      await p.waitForTimeout(1700);
    }
    await p.waitForSelector('#results:not([hidden])', { timeout: 5000 }).catch(() => {});
    const acc = (await p.textContent('#resAcc').catch(() => '')).trim();
    const again = await p.$$eval('#results .chip, #results .chips span', (l) => l.length).catch(() => -1);
    const tricky = await p.evaluate((K) => Object.keys(JSON.parse(localStorage.getItem(K)).users.u.tricky || {}).length, KEY);
    ok(await p.isVisible('#results') && words === 10, `${how}: a round of 10 words typed (${words})`);
    ok(acc === '100%', `${how}: accuracy ${acc}`);
    ok(tricky === 0, `${how}: no word to practise again (${tricky} tricky)`);
    await ctx.close();
  }
  ok(!errs.length, 'no page errors ' + errs.join(' | '));
  await b.close();
})();
