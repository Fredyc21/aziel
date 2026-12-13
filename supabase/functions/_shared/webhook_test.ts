import { generateWebhookSecret, hashWebhookSecret, webhookEventKey } from "./webhook.ts";

Deno.test("webhook secrets are random, URL-safe, and stored as one-way hashes", async () => {
  const first = generateWebhookSecret();
  const second = generateWebhookSecret();
  if (!/^[A-Za-z0-9_-]{43}$/.test(first) || first === second) {
    throw new Error("Generated webhook secrets are invalid or repeated.");
  }
  const hash = await hashWebhookSecret(first);
  if (!/^[a-f0-9]{64}$/.test(hash) || hash === first || hash !== await hashWebhookSecret(first)) {
    throw new Error("Webhook secret hashing is invalid.");
  }
});

Deno.test("webhook event idempotency keys are isolated by account", async () => {
  const fields = ["BTC-USD", "1m", "buy", "2026-01-01T00:00:00.000Z", "100"];
  const first = await webhookEventKey("user-a", fields);
  const duplicate = await webhookEventKey("user-a", fields);
  const otherUser = await webhookEventKey("user-b", fields);
  if (first !== duplicate || first === otherUser) {
    throw new Error("Webhook event keys are not idempotent and owner-scoped.");
  }
});
