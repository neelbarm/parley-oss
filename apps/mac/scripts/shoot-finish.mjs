// Shots of FINISH on the Mac at 1440 x 900, 2x, dark and light, from the demo build served by `pnpm mac:web` (or vite on another port):
// the create sheet with a finish line, the room card's chip, the reader's finish line in all three states, and Send it back prefilled.
// Each shot checks the screen is the state it claims before it is captured, and fails otherwise. Method: as shoot-council.mjs.
// Usage: node apps/mac/scripts/shoot-finish.mjs <empty profile dir> [base url]   -> docs/shots/finish/
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, "../../../docs/shots/finish");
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
const GOAL = encodeURIComponent("Plan four days in Lisbon in March: where to stay, what to book ahead, and a budget in one table.");
const LINES = ["Under 1,500 euros for two, before flights", "Sintra and the Friday dinner booked ahead", "A rainy-day plan"];
// Types the owner's lines through the sheet's own "Add a line" button and React's input setter, as the owner would.
const TYPE_LINES = `(async()=>{const wait=(ms)=>new Promise(s=>setTimeout(s,ms)); const set=(el,v)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,v); el.dispatchEvent(new Event('input',{bubbles:true}));}; const lines=${JSON.stringify(LINES)}; for (let i=0;i<lines.length;i++){ const add=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Add a line'); add.click(); await wait(150); set(document.querySelector('input[aria-label="Done when, line '+(i+1)+'"]'), lines[i]); await wait(100);} document.activeElement && document.activeElement.blur(); document.querySelector('.task-done')?.scrollIntoView({block:'center'}); await wait(300); return 1})()`;
const READER_OK = `(()=>{const rows=[...document.querySelectorAll('[data-testid=finish-line] li')]; return rows.map(r=>r.dataset.state).join()==='met,unmet,unchecked' && rows.every(r=>r.querySelector('svg')) && document.querySelectorAll('[data-testid=finish-note]').length===2})()`;

// [name, query, prepare (page script, run before the check), check (page script that must return true)]
const shots = [
  [
    "create-sheet",
    `tasks=on&newtask=1&goal=${GOAL}`,
    TYPE_LINES,
    `(()=>{const g=document.querySelector('[role=group][aria-labelledby=new-task-done]'); const v=[...g.querySelectorAll('input')].map(i=>i.value); return v.length===3 && v.join('|')===${JSON.stringify(LINES.join("|"))} && !!g.querySelector('.task-done-add')})()`,
  ],
  [
    "reader",
    "tasks=on,review&task=1&full=1",
    null,
    READER_OK,
  ],
  [
    "send-back",
    "tasks=on,review&task=1&full=1",
    `(async()=>{const b=[...document.querySelectorAll('.rd-foot-row button')].find(x=>x.textContent.trim()==='Send it back'); b.click(); await new Promise(s=>setTimeout(s,300)); document.activeElement && document.activeElement.blur(); return 1})()`,
    `(()=>/^Not met yet: “Sintra and the Friday dinner booked ahead”\\. Not checked: “A rainy-day plan”\\.$/.test(document.querySelector('input[aria-label="What should change"]')?.value||''))()`,
  ],
  [
    "card",
    "state=empty&tasks=on,review",
    `(async()=>{const c=document.querySelector('[data-task-state]'); c && c.scrollIntoView({block:'center'}); await new Promise(s=>setTimeout(s,300)); return 1})()`,
    `(()=>{const c=document.querySelector('[data-testid=finish-chip]'); return !!c && c.textContent==='1 of 3 done'})()`,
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
