// Shots of the Mac council (TM3) at 1440 x 900, 2x, dark and light, from the demo build served by `pnpm mac:web` (or vite on another
// port). Each shot checks the screen is the state it claims before it is captured, and fails otherwise (no shot of the wrong round).
// Method: a private headless Chrome over CDP, as shoot-present.mjs; no dependency.
// Usage: node apps/mac/scripts/shoot-council.mjs <empty profile dir> [base url]   -> docs/shots/council-mac/
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, "../../../docs/shots/council-mac");
const profile = process.argv[2];
const base = process.argv[3] ?? "http://127.0.0.1:5173/";
if (!profile) throw new Error("profile dir required");
mkdirSync(profile, { recursive: true });
mkdirSync(out, { recursive: true });
const port = 9400 + Math.floor(Math.random() * 500);
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--disable-extensions", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
let id = 0;
const pending = new Map();
const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
const GOAL = encodeURIComponent("Which NAS backup tool should I use for nightly encrypted backups from this Mac?");

// [name, query, prepare (page script, run before the check), check (page script that must return true)]
const shots = [
  [
    "start-sheet",
    `tasks=on&newtask=1&goal=${GOAL}`,
    `(async()=>{const r=[...document.querySelectorAll('[role=radio]')].find(b=>b.textContent.trim()==='Council'); r && r.click(); await new Promise(s=>setTimeout(s,400)); return 1})()`,
    `(()=>{const r=[...document.querySelectorAll('[role=radio]')].find(b=>b.textContent.trim()==='Council'); const l=document.querySelector('label[for=new-task-goal]'); return !!r && r.getAttribute('aria-checked')==='true' && l && l.textContent.trim()==='Question' && /A council of \\d takes exactly \\d+ turns/.test(document.querySelector('[data-testid=task-meaning]').textContent)})()`,
  ],
  [
    "council-round1",
    "tasks=on,council1&task=1&full=1",
    null,
    `(()=>{const s=(p)=>document.querySelector('[data-testid=council-state-'+p+']')?.textContent||''; return /^2 of 3 in .*left$/.test(s(1)) && s(2)==='Not open yet' && s(3)==='Not open yet' && /Duet still out/.test(document.querySelector('[aria-label="Round 1 roll-call"]').textContent)})()`,
  ],
  [
    "council-round2",
    "tasks=on,council2&task=1&full=1",
    null,
    `(()=>{const s=(p)=>document.querySelector('[data-testid=council-state-'+p+']')?.textContent||''; return s(1)==='2 of 3 in Closed' && /^1 of 2 in .*left$/.test(s(2)) && s(3)==='Not open yet' && /Duet was absent/.test(document.querySelector('[data-testid=council-absent-1]')?.textContent||'')})()`,
  ],
  [
    "council-round3",
    "tasks=on,council3&task=1&full=1",
    `(async()=>{document.querySelector('.council-round[data-phase="3"]')?.scrollIntoView({block:'end'}); await new Promise(s=>setTimeout(s,300)); return 1})()`,
    `(()=>{const s=(p)=>document.querySelector('[data-testid=council-state-'+p+']')?.textContent||''; return s(1)==='2 of 3 in Closed' && s(2)==='2 of 2 in Closed' && /^0 of 1 in .*left$/.test(s(3))})()`,
  ],
  [
    "council-verdict",
    "tasks=on,council-review&task=1&full=1",
    null,
    `(()=>!!document.querySelector('[data-testid=task-result]') && !!document.querySelector('[data-testid=council-how]'))()`,
  ],
  [
    "council-verdict-how",
    "tasks=on,council-review&task=1&full=1",
    `(async()=>{document.querySelector('[data-testid=council-how]').scrollIntoView({block:'center'}); await new Promise(s=>setTimeout(s,300)); return 1})()`,
    `(()=>{const h=document.querySelector('[data-testid=council-how]'); const r=h.getBoundingClientRect(); return r.top>=0 && r.bottom<=innerHeight && h.querySelectorAll('li').length===3})()`,
  ],
  [
    "council-card",
    "state=empty&tasks=on,council2",
    `(async()=>{const c=document.querySelector('[data-task-state]'); c && c.scrollIntoView({block:'center'}); await new Promise(s=>setTimeout(s,300)); return 1})()`,
    `(()=>{const c=document.querySelector('[data-task-state]'); return !!c && c.querySelector('.task-now')?.textContent==='Round 2 of 3 · critiques · 1 of 2 in' && (c.textContent.match(/Round 2 of 3/g)||[]).length===1})()`,
  ],
];

try {
  let info;
  for (let i = 0; i < 50 && !info; i++) { await sleep(200); try { info = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { /* not up yet */ } }
  ws = new WebSocket(info.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result); } });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  await S("Page.enable");
  const ev = async (expr) => (await S("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
  const only = process.env.SHOT_ONLY ?? null;
  for (const [name, q, prepare, check] of shots) {
    if (only && name !== only) continue;
    for (const [theme, param] of [["dark", "night"], ["light", "day"]]) {
      await S("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
      await S("Page.navigate", { url: `${base}?demo=1&frozen=1&theme=${param}&${q}` });
      await sleep(2000);
      await ev(`Promise.all([[400,'14px "Inter"'],[500,'14px "Inter"'],[600,'14px "Inter"'],[500,'40px "Newsreader"']].map(([w,f])=>document.fonts.load(w+' '+f)).concat([document.fonts.ready])).then(()=>1)`);
      if (prepare) await ev(prepare);
      await sleep(500);
      if (!(await ev(check))) throw new Error(`not the state it claims: ${name} ${theme}`);
      const { data } = await S("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      writeFileSync(path.join(out, `${name}-${theme}.png`), Buffer.from(data, "base64"));
      console.log("shot", name, theme);
    }
  }
} finally { try { if (ws) ws.close(); } catch { /* closed */ } chrome.kill("SIGTERM"); }
