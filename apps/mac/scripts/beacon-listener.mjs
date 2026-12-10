// Spike HTTP (127.0.0.1 + ::1 :47811), WebSocket upgrade, and UDP STUN (:47812) listener.
// Writes one JSON line per hit to apps/mac/.spike/beacons.log.
import dgram from "node:dgram";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PORT_HTTP = 47811;
const PORT_UDP = 47812;
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const spikeDir = process.env.PARLEY_SPIKE_DIR
  ? path.resolve(process.env.PARLEY_SPIKE_DIR)
  : path.resolve(scriptDir, "../.spike");
const logPath = path.join(spikeDir, "beacons.log");

fs.mkdirSync(spikeDir, { recursive: true });
fs.writeFileSync(logPath, "", "utf8");

function recordHit(entry) {
  const line = JSON.stringify({ ts: new Date().toISOString(), ...entry }) + "\n";
  fs.appendFileSync(logPath, line, "utf8");
  process.stdout.write(`[BEACON] ${line}`);
}

function createHttpServer(bindHost) {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      recordHit({
        proto: "http",
        bind: bindHost,
        method: req.method ?? "GET",
        url: req.url ?? "/",
        remote: req.socket.remoteAddress ?? null,
        ua: req.headers["user-agent"] ?? null,
        bodyBytes: body.length,
      });
      res.writeHead(200, {
        "Content-Type": "text/plain",
        "Access-Control-Allow-Origin": "*",
      });
      res.end("logged\n");
    });
  });

  server.on("upgrade", (req, socket) => {
    recordHit({
      proto: "ws-upgrade",
      bind: bindHost,
      method: req.method ?? "GET",
      url: req.url ?? "/",
      remote: req.socket.remoteAddress ?? null,
      ua: req.headers["user-agent"] ?? null,
    });
    // Complete minimal handshake or close so control/probes observe cleanly.
    socket.destroy();
  });

  return server;
}

export function startBeaconListener() {
  const servers = [];
  const sockets = [];

  const v4 = createHttpServer("127.0.0.1");
  const v6 = createHttpServer("::1");

  const readyV4 = new Promise((resolve, reject) => {
    v4.once("error", reject);
    v4.listen(PORT_HTTP, "127.0.0.1", resolve);
  });
  const readyV6 = new Promise((resolve) => {
    v6.once("error", (err) => {
      console.warn(`[beacon-listener] IPv6 ::1:${PORT_HTTP} unavailable: ${err.message}`);
      resolve();
    });
    v6.listen(PORT_HTTP, "::1", resolve);
  });
  servers.push(v4, v6);

  const udp4 = dgram.createSocket("udp4");
  udp4.on("message", (msg, rinfo) => {
    recordHit({
      proto: "udp",
      bind: "127.0.0.1",
      url: `udp://127.0.0.1:${PORT_UDP}`,
      remote: `${rinfo.address}:${rinfo.port}`,
      bytes: msg.length,
    });
  });
  const readyUdp4 = new Promise((resolve, reject) => {
    udp4.once("error", reject);
    udp4.bind(PORT_UDP, "127.0.0.1", resolve);
  });
  sockets.push(udp4);

  const udp6 = dgram.createSocket("udp6");
  udp6.on("message", (msg, rinfo) => {
    recordHit({
      proto: "udp",
      bind: "::1",
      url: `udp://[::1]:${PORT_UDP}`,
      remote: `${rinfo.address}:${rinfo.port}`,
      bytes: msg.length,
    });
  });
  const readyUdp6 = new Promise((resolve) => {
    udp6.once("error", () => resolve());
    udp6.bind(PORT_UDP, "::1", resolve);
  });
  sockets.push(udp6);

  return Promise.all([readyV4, readyV6, readyUdp4, readyUdp6]).then(() => ({
    logPath,
    close: () =>
      Promise.all([
        ...servers.map((s) => new Promise((r) => s.close(() => r()))),
        ...sockets.map((s) => new Promise((r) => { try { s.close(() => r()); } catch { r(); } })),
      ]),
  }));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startBeaconListener().then(({ logPath: lp }) => {
    console.log(`Listening HTTP/WS on 127.0.0.1:${PORT_HTTP} & [::1]:${PORT_HTTP}, UDP on :${PORT_UDP}`);
    console.log(`Logging JSONL beacons to ${lp}`);
  });
}
