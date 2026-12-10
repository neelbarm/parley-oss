// Shots of the Mac result reader at 1440 x 900, 2x, dark and light, from the demo build served by `pnpm mac:web`.
// Method: a private headless Chrome over CDP (same as design/directions/v6/present/shoot.mjs); no dependency.
// Usage: node apps/mac/scripts/shoot-present.mjs <empty profile dir> [base url]   -> docs/shots/present-mac/
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, "../../../docs/shots/present-mac");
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
  const shots = [
    ["room", "state=empty&tasks=on,nas&task=1"],
    ["reader", "tasks=on,nas&task=1&full=1"],
  ];
  for (const [name, q] of shots) for (const [theme, param] of [["dark", "night"], ["light", "day"]]) {
    await S("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
    await S("Page.navigate", { url: `${base}?demo=1&frozen=1&theme=${param}&${q}` });
    await sleep(1800);
    await ev(`Promise.all([[400,'14px "Inter"'],[500,'14px "Inter"'],[600,'14px "Inter"'],[500,'40px "Newsreader"']].map(([w,f])=>document.fonts.load(w+' '+f)).concat([document.fonts.ready])).then(()=>1)`);
    if (!(await ev(`[...document.fonts].some(f=>f.family.replace(/"/g,'')==='Newsreader'&&f.status==='loaded')`))) throw new Error("font not loaded: Newsreader");
    await sleep(600);
    const { data } = await S("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    writeFileSync(path.join(out, `${name}-${theme}.png`), Buffer.from(data, "base64"));
    console.log("shot", name, theme);
  }
} finally { try { if (ws) ws.close(); } catch { /* closed */ } chrome.kill("SIGTERM"); }
