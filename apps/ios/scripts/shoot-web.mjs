#!/usr/bin/env node
/**
 * Ownership: Takes web-export screenshots of the demo app with a private headless Chrome over CDP (its own port, its own profile).
 * Usage: node apps/ios/scripts/shoot-web.mjs <profileDir> <outDir> <baseUrl> <name=path?query> ...
 *   e.g. room=/room/demo-main?demo=1   (theme=dark|light is appended for each theme; shots are 393 x 852 at 2x with the iPhone's
 *   54 / 34 safe-area insets emulated, since a desktop Chrome has none)
 * Env: WIDTH=393 HEIGHT=852 THEMES=dark,light  WAIT=ms  ACTIONS="js to run before the shot"
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const [profile, outDir, base, ...shots] = process.argv.slice(2);
if (!profile || !outDir || !base || shots.length === 0) throw new Error("usage: shoot-web.mjs <profileDir> <outDir> <baseUrl> name=path ...");
const port = 9400 + Math.floor(Math.random() * 500);
mkdirSync(profile, { recursive: true });
mkdirSync(outDir, { recursive: true });
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--disable-extensions", "about:blank"], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
let id = 0;
const pending = new Map();
const send = (method, params = {}, sessionId) =>
  new Promise((res, rej) => {
    const i = ++id;
    pending.set(i, { res, rej });
    ws.send(JSON.stringify({ id: i, method, params, sessionId }));
  });
try {
  let info;
  for (let i = 0; i < 50 && !info; i++) {
    await sleep(200);
    try {
      info = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    } catch {
      /* not up yet */
    }
  }
  ws = new WebSocket(info.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) p.rej(new Error(m.error.message));
      else p.res(m.result);
    }
  });
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  const S = (m, p) => send(m, p, sessionId);
  await S("Page.enable");
  await S("Emulation.setDeviceMetricsOverride", { width: Number(process.env.WIDTH ?? 393), height: Number(process.env.HEIGHT ?? 852), deviceScaleFactor: 2, mobile: false });
  await S("Emulation.setSafeAreaInsetsOverride", { insets: { top: 54, bottom: 34, left: 0, right: 0 } }).catch(() => undefined);
  const ev = async (expr) => (await S("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
  for (const theme of (process.env.THEMES ?? "dark,light").split(",")) {
    for (const spec of shots) {
      const eq = spec.indexOf("=");
      const name = spec.slice(0, eq);
      const rest = spec.slice(eq + 1);
      const url = `${base}${rest}${rest.includes("?") ? "&" : "?"}theme=${theme}`;
      await S("Page.navigate", { url });
      await sleep(Number(process.env.WAIT ?? 2600));
      await ev("document.fonts.ready.then(()=>1)");
      if (process.env.ACTIONS) {
        await ev(process.env.ACTIONS);
        await sleep(700);
      }
      const { data } = await S("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      const file = path.join(outDir, `${name}-${theme}.png`);
      writeFileSync(file, Buffer.from(data, "base64"));
      console.log("shot", file);
    }
  }
} finally {
  chrome.kill();
}
