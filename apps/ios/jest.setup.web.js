// Ownership: Jest setup for the web project (jsdom): the globals a browser has and jsdom lacks.
const util = require("node:util");

const win = globalThis.window;

if (typeof globalThis.TextEncoder === "undefined") globalThis.TextEncoder = util.TextEncoder;
if (typeof globalThis.TextDecoder === "undefined") globalThis.TextDecoder = util.TextDecoder;

if (win && typeof win.matchMedia !== "function") {
  win.matchMedia = (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  });
}

// jsdom has media elements but no playback.
if (win && win.HTMLMediaElement) {
  win.HTMLMediaElement.prototype.play = function play() {
    return Promise.resolve();
  };
  win.HTMLMediaElement.prototype.pause = function pause() {};
  win.HTMLMediaElement.prototype.load = function load() {};
}
