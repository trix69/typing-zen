// Sign in with Apple on the website (2026-12-05): the page goes to Apple, Apple posts the answer to the board Worker's
// /apple (the real Worker code runs here), and the Worker sends it back to the page in the address.
// node apple.js base storageKey collection
const path = require('path');
const { chromium, webkit } = require('playwright');
const base = process.argv[2], KEY = process.argv[3], COL = process.argv[4] || 'typingZen.users';
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const SDK = 'https://www.gstatic.com/firebasejs/10.12.2/firebase-';
const WORKER = 'https://typing-zen-board.trix69.workers.dev';
const FAKE = {
  app: `export function initializeApp(c, name = "[DEFAULT]") { return { name }; }`,
  auth: `
const key = (a) => (a.name === "[DEFAULT]" ? "fakeAuth" : "fakeAuth:" + a.name);
const auths = {};
export function getAuth(app) {
  if (!auths[app.name]) { const a = { name: app.name, user: JSON.parse(localStorage.getItem(key(app)) || "null") }; Object.defineProperty(a, "currentUser", { get() { return a.user; } }); auths[app.name] = a; }
  return auths[app.name];
}
const setUser = (a, u) => { a.user = u ? JSON.parse(JSON.stringify(u)) : null; if (u) localStorage.setItem(key(a), JSON.stringify(u)); else localStorage.removeItem(key(a)); return a.user; };
export function onAuthStateChanged(a, cb) { setTimeout(() => cb(a.user)); return () => {}; }
export class GoogleAuthProvider { setCustomParameters() {} static credential(t) { return { t }; } }
export class OAuthProvider { constructor(id) { this.id = id; } credential(o) { return { id: this.id, ...o }; } }
const hex = async (s) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))), (b) => b.toString(16).padStart(2, "0")).join("");
// The fake ID token is base64 JSON { uid, email, nonce }: as Firebase does, the raw nonce's SHA-256 must match.
export async function signInWithCredential(a, c) {
  window.__creds = (window.__creds || 0) + 1;
  const t = JSON.parse(atob(c.idToken));
  if (c.id !== "apple.com" || t.nonce !== await hex(c.rawNonce || "")) throw { code: "auth/invalid-credential" };
  return { user: setUser(a, { uid: t.uid, email: t.email, displayName: null, providerData: [{ providerId: "apple.com" }] }) };
}
export async function updateProfile(u, p) { if (!Object.values(auths).some((a) => a.user === u)) throw { code: "auth/user-signed-out" }; window.__named = p.displayName; u.displayName = p.displayName; } // only a signed-in user
export async function updateCurrentUser(a, u) { setUser(a, u); }
export async function signOut(a) { setUser(a, null); }`,
  firestore: `
const call = (op, a) => window.__fakeDb(op, a);
const join = (p, s) => (p && p.path ? p.path + "/" : "") + s.join("/");
export const getFirestore = () => ({});
export const doc = (p, ...s) => ({ path: join(p, s) });
export const collection = (p, ...s) => ({ path: join(p, s) });
export const where = (f, op, v) => ({ f, op, v });
export const query = (c, ...w) => ({ path: c.path, w });
export const Timestamp = { fromMillis: (m) => ({ __ts: m }) };
export const serverTimestamp = () => ({ __server: true });
export async function getDoc(r) { const d = await call("get", r.path); return { exists: () => !!d, data: () => d || undefined }; }
export async function getDocs(q) { return { docs: [] }; }
export function writeBatch() { const ops = []; return { set: (r, d) => ops.push(["set", r.path, d]), delete: (r) => ops.push(["del", r.path]), commit: () => call("commit", ops) }; }`,
};
const db = {};
function fakeDb(op, a) {
  if (op === 'get') return db[a] ? JSON.parse(JSON.stringify(db[a])) : null;
  if (op === 'commit') for (const [o, p, d] of a) { if (o === 'del') delete db[p]; else db[p] = JSON.parse(JSON.stringify(d)); }
  return null;
}
(async () => {
  const { handle } = await import(path.join(__dirname, '../worker/src/index.js'));
  for (const [ename, engine] of [['chromium', chromium], ['webkit', webkit]]) {
    for (const k of Object.keys(db)) delete db[k];
    const b = await engine.launch();
    const errs = [];
    // answer: 'name' (first sign-in, name shared), 'noname', 'cancel', 'badnonce', 'badstate'
    async function device(acct, answer = 'name') {
      const ctx = await b.newContext({ viewport: { width: 1180, height: 820 }, serviceWorkers: 'block' });
      ctx.apple = []; ctx.back = [];
      await ctx.addInitScript(() => { speechSynthesis.speak = () => {}; });
      await ctx.exposeFunction('__fakeDb', fakeDb);
      for (const n of Object.keys(FAKE)) await ctx.route(SDK + n + '.js', (r) => r.fulfill({ contentType: 'text/javascript', body: FAKE[n] }));
      // Apple's page: posts its answer (form_post) to the return URL, as Apple does.
      await ctx.route('https://appleid.apple.com/**', (r) => {
        const q = new URL(r.request().url()).searchParams; ctx.apple.push(Object.fromEntries(q));
        const f = { state: answer === 'badstate' ? 'live.' + '0'.repeat(32) : q.get('state') };
        if (answer === 'cancel') f.error = 'user_cancelled_authorize';
        else {
          f.code = 'c0de';
          f.id_token = Buffer.from(JSON.stringify({ ...acct, nonce: answer === 'badnonce' ? 'x' : q.get('nonce') })).toString('base64');
          if (answer === 'name') f.user = JSON.stringify({ name: { firstName: 'Lucy', lastName: 'Apple' }, email: acct.email });
        }
        const inputs = Object.entries(f).map(([k, v]) => `<input type="hidden" name="${k}" value='${v.replace(/'/g, '&#39;')}'>`).join('');
        r.fulfill({ contentType: 'text/html', body: `<form method="post" action="${q.get('redirect_uri')}">${inputs}</form><script>document.forms[0].submit()</script>` });
      });
      // The Worker: /apple runs the real code; its fixed live address is swapped for the local page under test.
      await ctx.route(WORKER + '/**', async (r) => {
        const rq = r.request();
        if (new URL(rq.url()).pathname !== '/apple') return r.fulfill({ contentType: 'application/json', body: '{"rows":[]}', headers: { 'Access-Control-Allow-Origin': '*' } });
        const res = await handle(new Request(rq.url(), { method: 'POST', headers: { 'Content-Type': rq.headers()['content-type'], Origin: 'https://appleid.apple.com' }, body: rq.postData() }), {});
        const loc = res.headers.get('Location') || '';
        ctx.back.push({ status: res.status, loc });
        // (Playwright can't answer with a redirect: the same address, followed by a script.)
        r.fulfill({ status: res.status === 303 ? 200 : res.status, contentType: 'text/html', body: loc ? `<script>location.replace(${JSON.stringify(base + loc.slice(loc.indexOf('#')))})</script>` : 'bad' });
      });
      const p = await ctx.newPage();
      p.on('pageerror', (e) => errs.push(e.message));
      await p.goto(base); await p.waitForTimeout(500);
      return { ctx, p };
    }
    const vis = (p, s) => p.isVisible(s);
    const T = (m) => `${ename}: ${m}`;
    const start = async (D) => { await D.p.click('#appleNew'); await D.p.click('#gContinue'); await D.p.waitForTimeout(3000); };

    // 1. A new Apple account, name shared: to Apple, through the Worker, back with the name filled in and locked.
    const A = await device({ uid: 'a-new', email: 'x1@privaterelay.appleid.com' });
    ok(await vis(A.p, '#appleNew') && await vis(A.p, '#googleNew'), T('website shows both Google and Apple'));
    ok((await A.p.$eval('meta[name="apple-itunes-app"]', (m) => m.content).catch(() => '')) === 'app-id=6843231060', T('Safari banner points to the App Store app'));
    await A.p.click('#appleNew');
    ok((await A.p.innerText('#gTitle')).trim() === 'Sign in with Apple' && await vis(A.p, '#gTextApple') && !(await vis(A.p, '#gText')), T('Apple reminder first'));
    await A.p.click('#gContinue'); await A.p.waitForTimeout(1000);
    // WebKit's first load is slow: wait until the page is back here with the name in (not on Apple's or the Worker's page).
    await A.p.waitForFunction(() => { const n = document.querySelector('#newName'); return !!(n && n.value); }, null, { timeout: 20000, polling: 250 }).catch(() => {});
    const q = A.ctx.apple[0] || {};
    ok(A.ctx.apple.length === 1 && q.client_id === 'io.github.trix69.typingzen.web' && q.redirect_uri === WORKER + '/apple'
      && q.response_mode === 'form_post' && q.response_type === 'code id_token' && q.scope === 'name email', T(`Apple request ${JSON.stringify(q)}`));
    ok(/^(live|test)\.[0-9a-f]{32}$/.test(q.state) && /^[0-9a-f]{64}$/.test(q.nonce), T('state and hashed nonce'));
    ok(A.ctx.back[0] && A.ctx.back[0].status === 303 && /^https:\/\/trix69\.github\.io\/typing-zen(-test)?\/#apple=1&/.test(A.ctx.back[0].loc), T(`Worker sends it back to the live page (${A.ctx.back[0] && A.ctx.back[0].loc.slice(0, 50)})`));
    ok((await A.p.inputValue('#newName')) === 'Lucy Apple' && await A.p.$eval('#newName', (e) => e.readOnly), T(`name from Apple, locked: "${await A.p.inputValue('#newName')}"`));
    ok(/Apple ID/.test(await A.p.textContent('#googleAsText')), T(`"${await A.p.textContent('#googleAsText')}"`));
    ok(!(await A.p.evaluate(() => location.hash)) && !(await A.p.evaluate(() => localStorage.getItem('typingZen.google'))), T('token gone from the address, pending sign-in cleared'));
    await A.p.click('#newYear button[data-year="Y4"]'); await A.p.click('#newForm [type=submit]'); await A.p.waitForTimeout(5000);
    const sa = await A.p.evaluate((K) => JSON.parse(localStorage.getItem(K)), KEY); const ua = sa.users[sa.current] || {};
    ok(await vis(A.p, '#home') && db[`${COL}/a-new`] && ua.google && ua.google.provider === 'apple' && ua.name === 'Lucy Apple', T(`home, synced, marked as Apple (${JSON.stringify(ua.google)})`));
    await A.p.click('#settingsBtn'); await A.p.waitForTimeout(800);
    const note = await A.p.textContent('#syncNote');
    ok(/with Apple \(x1@privaterelay\.appleid\.com\)/.test(note), T(`Settings: "${note}"`));
    ok(/Delete my synced data/.test(await A.p.innerText('#eraseBtn')), T(`erase button: "${await A.p.innerText('#eraseBtn')}"`));
    await A.ctx.close();

    // 2. Name hidden (or a later sign-in): signed in, the name is typed.
    const B = await device({ uid: 'a-hid', email: 'x2@privaterelay.appleid.com' }, 'noname');
    await start(B);
    ok(!(await B.p.$eval('#newName', (e) => e.readOnly)) && (await B.p.inputValue('#newName')) === '' && /Signed in with Apple\. Apple shares your name only the first time/.test(await B.p.textContent('#googleAsText')), T('no name from Apple: typed'));
    ok((await B.p.textContent('#googleUndo')).trim() === "Don't sign in with Apple", T(`the way out reads "Don't sign in with Apple" ("${(await B.p.textContent('#googleUndo')).trim()}")`));
    await B.p.fill('#newName', 'Kim'); await B.p.click('#newYear button[data-year="Y2"]'); await B.p.click('#newForm [type=submit]'); await B.p.waitForTimeout(4000);
    const sb = await B.p.evaluate((K) => JSON.parse(localStorage.getItem(K)), KEY); const ub = sb.users[sb.current] || {};
    ok(await vis(B.p, '#home') && ub.name === 'Kim' && ub.google && ub.google.uid === 'a-hid', T(`typed name kept with the Apple account (${ub.name})`));
    ok(await B.p.evaluate(() => window.__named) === 'Kim', T('the typed name becomes the account\'s name (Hermes R95.1)'));
    await B.ctx.close();
    // 2a. "Don't sign in with Apple" leaves Apple: the plain form, its button back to "Type a name instead" wording.
    const B1 = await device({ uid: 'a-out', email: 'x3@privaterelay.appleid.com' }, 'noname');
    await start(B1);
    await B1.p.click('#googleUndo'); await B1.p.waitForTimeout(200);
    ok(await B1.p.isHidden('#googleAs') && !(await B1.p.$eval('#newName', (e) => e.readOnly)) && await B1.p.evaluate(() => document.activeElement.id) === 'newName'
      && (await B1.p.textContent('#googleUndo')).trim() === 'Type a name instead', T("Don't sign in with Apple: back to the plain form"));
    await B1.p.fill('#newName', 'Out'); await B1.p.click('#newYear button[data-year="Y2"]'); await B1.p.click('#newForm [type=submit]'); await B1.p.waitForTimeout(1500);
    const so = await B1.p.evaluate((K) => JSON.parse(localStorage.getItem(K)), KEY); const uo = so.users[so.current] || {};
    ok(uo.name === 'Out' && !uo.google, T('the user made after it is a typed name, not Apple'));
    await B1.ctx.close();
    // 2b. Another device, the account saved but nameless (typed before 1.25; the fake forgets names): the name is
    // asked for, not taken from the relay address, and the saved year comes with it.
    ok(!!db[`${COL}/a-hid`], T('the account is saved'));
    const B2 = await device({ uid: 'a-hid', email: 'x2@privaterelay.appleid.com' }, 'noname');
    await start(B2);
    ok(await vis(B2.p, '#newName') && !(await B2.p.$eval('#newName', (e) => e.readOnly)) && (await B2.p.inputValue('#newName')) === ''
      && await B2.p.getAttribute('#newYear button[data-year="Y2"]', 'aria-checked') === 'true', T('second device: name asked, saved year chosen'));
    await B2.p.fill('#newName', 'Kim'); await B2.p.click('#newForm [type=submit]'); await B2.p.waitForTimeout(3000);
    const sb2 = await B2.p.evaluate((K) => JSON.parse(localStorage.getItem(K)), KEY); const ub2 = sb2.users[sb2.current] || {};
    ok(await vis(B2.p, '#home') && ub2.name === 'Kim' && ub2.year === 'Y2' && ub2.google && ub2.google.uid === 'a-hid' && Object.keys(sb2.users).length === 1,
      T(`second device: "${ub2.name}", ${ub2.year}, one user`));
    await B2.ctx.close();

    // 3. Cancelled at Apple: back on the form, no error, nobody signed in.
    const C = await device({ uid: 'a-x' }, 'cancel');
    await start(C);
    ok(await vis(C.p, '#googleNewRow') && !(await C.p.textContent('#googleErr')).trim() && !(await C.p.evaluate(() => window.__creds)), T('cancel: form again, no error'));
    ok(!(await C.p.evaluate(() => location.hash)), T('cancel: address cleaned'));
    await C.ctx.close();

    // 4. A token for another nonce is refused, with an Apple message.
    const D = await device({ uid: 'a-bad', email: 'b@example.com' }, 'badnonce');
    await start(D);
    ok(/Couldn't sign in with Apple/.test(await D.p.textContent('#googleErr')), T(`wrong nonce: "${await D.p.textContent('#googleErr')}"`));
    await D.ctx.close();

    // 5. An answer whose state isn't the one this page saved is ignored.
    const E = await device({ uid: 'a-evil', email: 'e@example.com' }, 'badstate');
    await start(E);
    ok(!(await E.p.evaluate(() => window.__creds)) && !(await E.p.evaluate(() => location.hash)), T('wrong state: not used, address cleaned'));
    await E.ctx.close();

    ok(!errs.length, T(`no page errors ${errs.join(' | ')}`));
    await b.close();
  }
})();
