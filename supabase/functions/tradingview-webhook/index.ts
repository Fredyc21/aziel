import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, jsonResponse } from "../_shared/http.ts";
import { hashWebhookSecret, webhookEventKey } from "../_shared/webhook.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const webhookSecret = Deno.env.get("TRADINGVIEW_WEBHOOK_SECRET")!;
const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });

function timeframe(value: unknown) {
  const normalized = String(value).toLowerCase();
  return ({ "1": "1m", "1m": "1m", "5": "5m", "5m": "5m", "15": "15m", "15m": "15m" } as Record<string, string>)[normalized] || null;
}

function action(value: unknown) {
  const normalized = String(value).toLowerCase();
  if (["buy", "long", "up"].includes(normalized)) return "buy";
  if (["sell", "short", "down"].includes(normalized)) return "sell";
  return null;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  try {
    const rawBody = await request.text();
    if (rawBody.length > 8192) return jsonResponse({ error: "Request body is too large." }, 413);
    const body = JSON.parse(rawBody);
    if (!body || typeof body !== "object" || typeof body.secret !== "string" ||
        !/^[A-Za-z0-9_-]{43}$/.test(body.secret)) {
      return jsonResponse({ error: "Unauthorized webhook." }, 401);
    }
    const secretHash = await hashWebhookSecret(body.secret);
    const { data: secretRecord, error: secretError } = await admin.from("tradingview_webhook_secrets")
      .select("user_id")
      .eq("secret_hash", secretHash)
      .maybeSingle();
    if (secretError) throw secretError;
    if (!secretRecord) return jsonResponse({ error: "Unauthorized webhook." }, 401);

    const symbol = String(body.symbol || "").toUpperCase().replace(/^COINBASE:/, "").replace("/", "-");
    if (!["BTCUSD", "BTC-USD", "BTCUSDT"].includes(symbol)) return jsonResponse({ error: "Unsupported symbol." }, 400);
    const normalizedInterval = timeframe(body.timeframe ?? body.interval);
    const normalizedAction = action(body.action);
    const price = Number(body.price ?? body.close);
    const sourceDate = typeof body.timestamp === "number"
      ? new Date(body.timestamp)
      : new Date(String(body.timestamp || ""));
    const sourceTimeMs = sourceDate.getTime();
    if (!normalizedInterval || !normalizedAction || !Number.isFinite(price) || price <= 0 ||
        !Number.isFinite(sourceTimeMs) || sourceTimeMs < Date.now() - 7 * 24 * 60 * 60 * 1000 ||
        sourceTimeMs > Date.now() + 5 * 60 * 1000) {
      return jsonResponse({ error: "Invalid alert payload." }, 400);
    }

    const sourceTime = sourceDate.toISOString();
    const key = await webhookEventKey(secretRecord.user_id, [
      symbol,
      normalizedInterval,
      normalizedAction,
      sourceTime,
      String(price),
    ]);
    const { error } = await admin.from("tradingview_events").upsert({
      user_id: secretRecord.user_id,
      event_key: key,
      symbol: "BTC-USD",
      timeframe: normalizedInterval,
      action: normalizedAction,
      price,
      source_time: sourceTime,
    }, { onConflict: "event_key", ignoreDuplicates: true });
    if (error) {
      console.error("Could not store TradingView event:", error);
      return jsonResponse({ error: "Could not store the alert." }, 502);
    }
    return jsonResponse({ accepted: true }, 202);
  } catch (error) {
    console.error("Invalid TradingView webhook request:", error);
    return jsonResponse({ error: "Invalid webhook request." }, 400);
  }
});
