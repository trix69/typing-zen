// Signing in shows that it is busy (user's request, 2026-12-22): the provider's answer is held back, and meanwhile the
// tapped button shows a spinner and "Signing in with Google…", the name box and every sign-in button are locked, and a
// second tap opens nothing. Then success, a closed window, a failure and the time limit each end it cleanly.
// node signin.js base storageKey
const { chromium } = require('playwright');
const base = process.argv[2], KEY = process.argv[3];
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/firebase-';

// A fake Firebase whose Google window answers only when the test says so: window.__answer.ok(user | null) or .no(error).
const FAKE = {
  app: `export function initializeApp(c, name = "[DEFAULT]") { return { name }; }`,
  auth: `
const auths = {};
export function getAuth(app) { return auths[app.name] || (auths[app.name] = { name: app.name, currentUser: null }); }
export function onAuthStateChanged(a, cb) { setTimeout(() => cb(a.currentUser)); return () => {}; }
export class GoogleAuthProvider { setCustomParameters() {} static credential(t) { return { t }; } }
export class OAuthProvider { credential(x) { return x; } }
export async function signInWithPopup(a) {
  window.__popups = (window.__popups || 0) + 1;
  const u = await new Promise((ok, no) => { window.__answer = { ok, no }; });
  if (!u) throw { code: "auth/popup-closed-by-user" };
  a.currentUser = u;
  return { user: u };
}
export async function signInWithCredential(a, c) { throw { code: "auth/unused" }; }
export async function updateCurrentUser(a, u) { a.currentUser = u; }
export async function signOut(a) { a.currentUser = null; }`,
  firestore: `
export const getFirestore = () => ({});
export const doc = (p, ...s) => ({ path: s.join("/") });
export const collection = (p, ...s) => ({ path: s.join("/") });
export const where = () => ({});
export const query = (c) => c;
export const Timestamp = { fromMillis: (m) => ({ __ts: m }) };
export const serverTimestamp = () => ({});
export async function getDoc() { return { exists: () => false, data: () => undefined }; }
export async function getDocs() { return { docs: [] }; }
export function writeBatch() { return { set() {}, delete() {}, commit: async () => null }; }`,
};
const LUKE = { uid: 'g-luke', email: 'luke@example.com', displayName: 'luke smith' };

(async () => {
  const b = await chromium.launch();
  const errs = [];
  const ctx = await b.newContext({ viewport: { width: 1180, height: 820 } });
  await ctx.addInitScript(() => { speechSynthesis.speak = () => {}; });
  for (const n of Object.keys(FAKE)) await ctx.route(SDK + n + '.js', (r) => r.fulfill({ contentType: 'text/javascript', body: FAKE[n] }));
  await ctx.route(/\/app\.js(\?|$)/, async (r) => {
    const res = await r.fetch(); let js = await res.text();
    js = js.replace('const FIREBASE = null;', 'const FIREBASE = { apiKey: "x", projectId: "fake" };');
    js = js.replace('const SIGN_WINDOW_MS = 180000', 'const SIGN_WINDOW_MS = 2000'); // the time limit, shortened
    r.fulfill({ response: res, body: js });
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/version\.json|Failed to load resource/.test(m.text())) errs.push(m.text()); });
  await p.goto(base); await p.waitForTimeout(400);
  if (await p.isVisible('#ppAccept')) { await p.click('#ppAccept'); await p.waitForTimeout(200); }
  const state = () => p.evaluate(() => {
    const g = document.querySelector('#googleNew'), lab = g.querySelector('.signing-label');
    const on = (s) => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0; };
    return {
      busy: g.classList.contains('signing'), ariaBusy: g.getAttribute('aria-busy'),
      hint: lab ? lab.textContent : '', spinner: on('#googleNew .spinner'), logo: on('#googleNew .g-logo'),
      name: document.querySelector('#newName').disabled, apple: document.querySelector('#appleNew').disabled,
      google: g.disabled, start: document.querySelector('#newForm [type=submit]').disabled,
      err: document.querySelector('#googleErr').hidden ? '' : document.querySelector('#googleErr').textContent,
      popups: window.__popups || 0, focus: document.activeElement && document.activeElement.id,
    };
  });
  const tap = async () => { await p.click('#googleNew'); await p.click('#gContinue'); await p.waitForTimeout(400); };
  const unlocked = (s) => !s.busy && !s.name && !s.apple && !s.google && !s.start && !s.hint && s.ariaBusy === null;

  // 1. While Google's window is open (its answer held back): the hint, the spinner, everything locked.
  ok(await p.isVisible('#googleNew'), 'Sign in with Google is on the new-user form');
  await tap();
  let s = await state();
  ok(s.busy && s.ariaBusy === 'true', 'the tapped button is marked busy (aria-busy)');
  ok(s.hint === 'Signing in with Google…', `the hint shows on that button: "${s.hint}"`);
  ok(s.spinner && !s.logo, 'a spinner shows in place of the logo');
  ok(s.name && s.apple && s.google && s.start, `name box, Apple, Google and Let's start locked (${s.name}/${s.apple}/${s.google}/${s.start})`);
  await p.type('#newName', 'Hacker', { timeout: 500 }).catch(() => {});
  ok((await p.inputValue('#newName')) === '', 'typing into the locked name box changes nothing');
  // Enter on the chosen year mustn't make a typed-name user while the sign-in runs (Hermes R108.1).
  await p.evaluate(() => { document.querySelector('#newName').value = 'Kim'; });
  await p.click('#newYear button[data-year="Y3"]'); await p.focus('#newYear button[data-year="Y3"]'); await p.keyboard.press('Enter'); await p.waitForTimeout(300);
  const made = await p.evaluate(() => Object.keys(localStorage).filter((k) => /^typingZen\.v2/.test(k)).map((k) => Object.keys((JSON.parse(localStorage[k]) || {}).users || {}).length).reduce((a, b) => a + b, 0));
  ok(made === 0 && await p.isHidden('#home'), `Enter on the year while signing in makes no user (${made} users, Home ${await p.isVisible('#home') ? 'shown' : 'hidden'})`);
  await p.evaluate(() => { document.querySelector('#newName').value = ''; });
  await p.click('#googleNew', { force: true, timeout: 500 }).catch(() => {});
  await p.click('#appleNew', { force: true, timeout: 500 }).catch(() => {});
  await p.waitForTimeout(200);
  s = await state();
  ok(s.popups === 1 && await p.isHidden('#gSheet'), `a second tap opens nothing (${s.popups} window, no sheet)`);

  // 2. Google answers: the lock and the hint go, and the name comes from Google.
  await p.evaluate((u) => window.__answer.ok(u), LUKE); await p.waitForTimeout(400);
  s = await state();
  ok(!s.busy && !s.hint && !s.apple && !s.start && s.ariaBusy === null, 'success: the hint is gone and the buttons unlocked');
  ok((await p.inputValue('#newName')) === 'Luke smith' && !s.name, `success: name from Google, box no longer disabled ("${await p.inputValue('#newName')}")`);
  await p.click('#googleUndo'); await p.waitForTimeout(200);

  // 3. The window is closed: no message, everything unlocked, focus back on the button.
  await tap();
  ok((await state()).busy, 'second try: busy again');
  await p.evaluate(() => window.__answer.ok(null)); await p.waitForTimeout(400);
  s = await state();
  ok(unlocked(s) && !s.err, `window closed: unlocked, no message (err "${s.err}")`);
  ok(s.focus === 'googleNew', `window closed: focus back on the button (${s.focus})`);

  // 4. A failure: a plain message, everything unlocked.
  await tap();
  await p.evaluate(() => window.__answer.no({ code: 'auth/network-request-failed' })); await p.waitForTimeout(400);
  s = await state();
  ok(unlocked(s), 'failure: unlocked');
  ok(/Couldn't sign in with Google/i.test(s.err), `failure: a plain message ("${s.err}")`);

  // 5. No answer at all: the time limit ends it with a message (shortened to 2 s here).
  await tap();
  s = await state();
  ok(s.busy && !s.err, 'time limit: busy, and the last message cleared');
  await p.waitForTimeout(2200);
  s = await state();
  ok(unlocked(s), 'time limit: unlocked when the time is up');
  ok(s.err === 'Signing in took too long. Please try again.', `time limit: message "${s.err}"`);
  await p.evaluate((u) => window.__answer.ok(u), LUKE); await p.waitForTimeout(400); // a late answer is ignored
  s = await state();
  ok(unlocked(s) && (await p.inputValue('#newName')) === '' && s.err !== '', 'time limit: a late answer changes nothing');

  // 6. Danish: the hint in Danish.
  await p.goto(base + '#da'); await p.reload(); await p.waitForTimeout(500);
  await tap();
  s = await state();
  ok(s.hint === 'Logger ind med Google…' && s.name, `Danish hint: "${s.hint}"`);
  await p.evaluate(() => window.__answer.ok(null)); await p.waitForTimeout(400);
  ok(unlocked(await state()), 'Danish: unlocked after the window closed');

  ok(errs.length === 0, `no page errors (${errs.join(' | ')})`);
  await b.close();
})();
