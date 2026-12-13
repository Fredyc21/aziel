"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const AzielAnalysis = require("../analysis.js");

function createHarness() {
  const elements = new Map();
  const calls = [];
  const buttons = ["1m", "5m", "15m"].map((interval) => makeElement(`button-${interval}`, { interval }));
  const state = { fail: false, delayInterval: null, timer: null, candleDrawCalls: 0, errors: [] };

  function makeElement(id, dataset = {}) {
    const classes = new Set();
    const listeners = {};
    const element = {
      id, dataset, textContent: "", innerHTML: "", className: "", hidden: false, disabled: false,
      style: {}, children: [], listeners, clientWidth: 900, clientHeight: 290,
      classList: {
        add: (...names) => names.forEach((name) => classes.add(name)),
        remove: (...names) => names.forEach((name) => classes.delete(name)),
        toggle: (name, force) => {
          const enabled = force === undefined ? !classes.has(name) : force;
          if (enabled) classes.add(name); else classes.delete(name);
          return enabled;
        },
        contains: (name) => classes.has(name),
      },
      addEventListener: (name, callback) => { listeners[name] = callback; },
      replaceChildren: (...children) => { element.children = children; },
      querySelectorAll: () => [],
      getBoundingClientRect: () => ({ left: 0, width: element.clientWidth }),
      getContext: () => context,
    };
    elements.set(id, element);
    return element;
  }

  const context = new Proxy({}, {
    get(target, property) {
      if (property === "fillRect" || property === "stroke" || property === "fillText") {
        return () => { state.candleDrawCalls++; };
      }
      if (property === "setTransform" || property === "clearRect" || property === "beginPath" ||
          property === "moveTo" || property === "lineTo" || property === "setLineDash") return () => {};
      return target[property];
    },
    set(target, property, value) { target[property] = value; return true; },
  });

  const document = {
    getElementById: (id) => elements.get(id) || makeElement(id),
    createElement: (tag) => makeElement(tag),
    querySelector: (selector) => makeElement(selector),
    querySelectorAll: (selector) => selector === ".timeframe" ? buttons : [],
  };
  const localStorageData = new Map();
  const localStorage = {
    getItem: (key) => localStorageData.get(key) || null,
    setItem: (key, value) => localStorageData.set(key, value),
  };
  const window = {
    AzielAnalysis,
    AzielBackend: { isConfigured: () => false, isSignedIn: () => false },
    devicePixelRatio: 1,
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: (callback) => { state.timer = callback; return 1; },
  };
  const sandbox = {
    window, document, localStorage, console: { error: (...args) => state.errors.push(args.map((value) => value?.message || String(value))) },
    ResizeObserver: class { observe() {} },
    AbortController, DOMException, URLSearchParams,
    fetch: async (input, options = {}) => {
      const url = new URL(input);
      calls.push(url);
      if (state.fail) throw new TypeError("network unavailable");
      if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      let payload;
      if (url.pathname.endsWith("/candles")) {
        const seconds = Number(url.searchParams.get("granularity"));
        const interval = seconds === 60 ? "1m" : seconds === 300 ? "5m" : "15m";
        const delay = state.delayInterval === interval;
        if (delay) {
          await new Promise((resolve, reject) => {
            const timeout = setTimeout(resolve, 25);
            options.signal?.addEventListener("abort", () => {
              clearTimeout(timeout);
              reject(new DOMException("Aborted", "AbortError"));
            }, { once: true });
          });
        }
        payload = makeCandles(seconds);
      } else if (url.pathname.endsWith("/ticker")) {
        payload = { price: "1061" };
      } else {
        payload = { open: "1000", high: "1100", low: "900", volume: "123.4" };
      }
      return { ok: true, status: 200, json: async () => payload };
    },
  };

  for (const id of [
    "signal-banner", "signal-icon", "signal-label", "signal-timeframe", "signal-detail", "ema-value",
    "ema-state", "rsi-value", "rsi-state", "volume-value", "volume-state", "chart", "chart-message",
    "support-value", "resistance-value", "reversal-alert", "alert-count", "history-body", "empty-history",
    "wins-count", "losses-count", "pending-count", "win-rate", "validation-progress", "history-error",
    "live-price", "price-change", "last-updated", "high-24h", "low-24h", "volume-24h",
    "sync-form", "sync-state", "sync-description", "sync-signout", "sync-password", "history-scope",
  ]) document.getElementById(id);
  const marketStatus = makeElement(".market-status");
  const livePill = makeElement(".live-pill");
  document.querySelector = (selector) => selector === ".market-status" ? marketStatus : livePill;
  buttons.forEach((button) => { button.click = () => button.listeners.click(); });

  vm.runInNewContext(fs.readFileSync(require.resolve("../app.js"), "utf8"), sandbox);

  return {
    elements, buttons, calls, state,
    async waitFor(predicate) {
      for (let attempt = 0; attempt < 30; attempt++) {
        if (predicate()) return;
        await new Promise((resolve) => setImmediate(resolve));
      }
      assert.fail(`App did not reach expected state: ${JSON.stringify(state.errors)}`);
    },
    async refresh() { await state.timer(); },
  };
}

function makeCandles(granularity) {
  const durationMs = granularity * 1000;
  const latest = Math.floor(Date.now() / durationMs) * durationMs - durationMs;
  let price = 1000;
  return Array.from({ length: 300 }, (_, index) => {
    if (index) price += [1, 1, 1, -1, -1][(index - 1) % 5];
    const time = Math.floor((latest - (299 - index) * durationMs) / 1000);
    const open = index ? 1000 + Array.from({ length: index }, (_, offset) => [1, 1, 1, -1, -1][offset % 5]).reduce((sum, step) => sum + step, 0) : 1000;
    return [time, String(Math.min(open, price) - 0.25), String(Math.max(open, price) + 0.25),
      String(open), String(price), String(index === 299 ? 200 : 100)];
  });
}

test("app renders real-source payloads and deduplicates a closed-candle signal", async () => {
  const app = createHarness();
  await app.waitFor(() => app.elements.get("connection-label")?.textContent === "EN VIVO");
  assert.equal(app.elements.get("live-price").textContent, "$1,061.00");
  assert.equal(app.elements.get("signal-label").textContent, "SUBE");
  assert.notEqual(app.elements.get("support-value").textContent, "—");
  assert.notEqual(app.elements.get("resistance-value").textContent, "—");
  assert.ok(app.state.candleDrawCalls > 100);
  await app.refresh();
  assert.equal(app.elements.get("history-body").children.length, 1);
});

test("a failed refresh clears the old signal and price instead of presenting stale data", async () => {
  const app = createHarness();
  await app.waitFor(() => app.elements.get("connection-label")?.textContent === "EN VIVO");
  app.state.fail = true;
  await app.refresh();
  assert.equal(app.elements.get("connection-label").textContent, "SIN CONEXIÓN");
  assert.equal(app.elements.get("signal-label").textContent, "ESPERAR");
  assert.equal(app.elements.get("signal-banner").classList.contains("buy"), false);
  assert.equal(app.elements.get("live-price").textContent, "—");
});

test("changing interval aborts the older request and renders only the selected interval", async () => {
  const app = createHarness();
  await app.waitFor(() => app.elements.get("connection-label")?.textContent === "EN VIVO");
  app.state.delayInterval = "5m";
  app.buttons[1].click();
  await new Promise((resolve) => setImmediate(resolve));
  app.buttons[2].click();
  await app.waitFor(() => app.elements.get("connection-label")?.textContent === "EN VIVO" &&
    app.elements.get("signal-timeframe")?.textContent === "· 15M");
  assert.equal(app.buttons[2].classList.contains("active"), true);
  assert.equal(app.elements.get("signal-label").textContent, "SUBE");
});
