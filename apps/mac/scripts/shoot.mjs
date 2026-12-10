#!/usr/bin/env node
/**
 * Ownership: dev-only screenshot tool for the Mac UI. Drives a private headless Chrome over CDP (own random port 9400-9900,
 * own throwaway profile) against the Vite dev server and writes 1440 x 900 @2x PNGs.
 * Usage: node apps/mac/scripts/shoot.mjs <profileDir> <outDir> <baseUrl> "name=/?demo=1::js to run first" ...
 *   Each shot is taken for every theme in THEMES (default dark,light) as <name>-<theme>.png. The text after "::" is evaluated in
 *   the page before the shot (click things with e.g. [...document.querySelectorAll('button')].find(b=>b.textContent.includes('X')).click()).
 * Env: WIDTH=1440 HEIGHT=900 THEMES=dark,light WAIT=ms ACTIONWAIT=ms
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const [profile, outDir, base, ...shots] = process.argv.slice(2);
if (!profile || !outDir || !base || shots.length === 0) throw new Error("usage: shoot.mjs <profileDir> <outDir> <baseUrl> name=path[::js] ...");
const port = 9400 + Math.floor(Math.random() * 500);
mkdirSync(profile, { recursive: true });
mkdirSync(outDir, { recursive: true });
const chrome = spawn(
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--hide-scrollbars", "about:blank"],
  { stdio: "ignore" },
);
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
  await S("Emulation.setDeviceMetricsOverride", { width: Number(process.env.WIDTH ?? 1440), height: Number(process.env.HEIGHT ?? 900), deviceScaleFactor: 2, mobile: false });
  const ev = async (expr) => (await S("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
  for (const theme of (process.env.THEMES ?? "dark,light").split(",")) {
    await S("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
    for (const spec of shots) {
      const eq = spec.indexOf("=");
      const name = spec.slice(0, eq);
      const [rest, js] = spec.slice(eq + 1).split("::");
      const url = `${base}${rest}${rest.includes("?") ? "&" : "?"}theme=${theme}`;
      await S("Page.navigate", { url });
      await sleep(Number(process.env.WAIT ?? 2200));
      await ev("document.fonts.ready.then(()=>1)");
      await ev("document.documentElement.setAttribute('data-shots','')"); // lets the shot-only hover rules apply
      if (js) {
        const r = await ev(`(async()=>{try{${js}}catch(e){return 'ERR '+e.message}})()`);
        if (typeof r === "string" && r.startsWith("ERR")) console.log("action", name, r);
        await sleep(Number(process.env.ACTIONWAIT ?? 800));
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
process.exit(0);
