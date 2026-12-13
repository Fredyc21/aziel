"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

function createBackend(configured = true) {
  const calls = [];
  const storage = new Map();
  const response = (body, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => body == null ? "" : JSON.stringify(body),
  });
  const sandbox = {
    window: {
      AZIEL_CONFIG: configured
        ? { supabaseUrl: "https://aziel-test.supabase.co", supabaseAnonKey: "public-anon-key" }
        : { supabaseUrl: "", supabaseAnonKey: "" },
    },
    localStorage: {
      getItem: (key) => storage.get(key) || null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    },
    console: { error() {} },
    fetch: async (url, options) => {
      calls.push({ url, options });
      if (String(url).includes("grant_type=password")) {
        return response({ access_token: "user-access-token", refresh_token: "refresh-token", expires_in: 3600, user: { id: "user-1", email: "test@example.com" } });
      }
      if (String(url).includes("functions/v1")) return response({ signals: [] });
      return response({ id: "user-1", email: "test@example.com" });
    },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve("../supabase.js"), "utf8"), sandbox);
  return { backend: sandbox.window.AzielBackend, calls };
}

test("Supabase function calls require an authenticated session and carry only the public key", async () => {
  const { backend, calls } = createBackend();
  await backend.signIn("test@example.com", "password-123");
  await backend.callFunction("market-signal", { action: "list" });
  const functionRequest = calls.at(-1);
  assert.match(functionRequest.url, /functions\/v1\/market-signal$/);
  assert.equal(functionRequest.options.headers.Authorization, "Bearer user-access-token");
  assert.equal(functionRequest.options.headers.apikey, "public-anon-key");
  assert.equal(functionRequest.options.headers["service-role"], undefined);
});

test("Supabase integration remains disabled without public project configuration", async () => {
  const { backend } = createBackend(false);
  assert.equal(backend.isConfigured(), false);
  await assert.rejects(backend.callFunction("market-signal", { action: "list" }), /no está configurado/i);
});
