import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, jsonResponse } from "../_shared/http.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const webhookSecret = Deno.env.get("TRADINGVIEW_WEBHOOK_SECRET")!;
const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });

function constantTimeEqual(left: string, right: string) {
  const leftBytes = new TextEncoder().encode(left);
  const rightBytes = new TextEncoder().encode(right);
  if (leftBytes.length !== rightBytes.length) return false;
  let mismatch = 0;
  for (let index = 0; index < leftBytes.length; index++) mismatch |= leftBytes[index] ^ rightBytes[index];
  return mismatch === 0;
}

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

async function eventKey(fields: string[]) {
  const bytes = new TextEncoder().encode(fields.join("|"));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);
  if (!webhookSecret) return jsonResponse({ error: "Webhook is not configured." }, 503);

  try {
    const body = await request.json();
    if (typeof body.secret !== "string" || !constantTimeEqual(body.secret, webhookSecret)) {
      return jsonResponse({ error: "Unauthorized webhook." }, 401);
    }

    const symbol = String(body.symbol || "").toUpperCase().replace(/^COINBASE:/, "").replace("/", "-");
    if (!["BTCUSD", "BTC-USD", "BTCUSDT"].includes(symbol)) return jsonResponse({ error: "Unsupported symbol." }, 400);
    const normalizedInterval = timeframe(body.timeframe ?? body.interval);
    const normalizedAction = action(body.action);
    const price = Number(body.price ?? body.close);
    const sourceDate = typeof body.timestamp === "number"
      ? new Date(body.timestamp)
      : new Date(String(body.timestamp || ""));
    if (!normalizedInterval || !normalizedAction || !Number.isFinite(price) || price <= 0 ||
        !Number.isFinite(sourceDate.getTime())) {
      return jsonResponse({ error: "Invalid alert payload." }, 400);
    }

    const sourceTime = sourceDate.toISOString();
    const key = await eventKey([symbol, normalizedInterval, normalizedAction, sourceTime, String(price)]);
    const { error } = await admin.from("tradingview_events").upsert({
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
