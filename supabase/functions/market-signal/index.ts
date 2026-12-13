import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeaders, jsonResponse } from "../_shared/http.ts";
import { calculate, expiryCandle, intervals, parseCandles, type Interval } from "../_shared/market.ts";
import { generateWebhookSecret, hashWebhookSecret } from "../_shared/webhook.ts";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } });

async function getCoinbaseCandles(interval: Interval, start?: number, end?: number) {
  const params = new URLSearchParams({ granularity: String(intervals[interval].seconds) });
  if (start != null) params.set("start", new Date(start).toISOString());
  if (end != null) params.set("end", new Date(end).toISOString());
  const response = await fetch(`https://api.exchange.coinbase.com/products/BTC-USD/candles?${params}`, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error(`Coinbase returned ${response.status}.`);
  return parseCandles(await response.json(), interval);
}

async function settleUserSignals(userId: string) {
  const { data: pending, error } = await admin.from("signals")
    .select("id,timeframe,source_candle_time,expiry_candle_time,reference_price,direction")
    .eq("user_id", userId)
    .eq("result", "pending")
    .limit(100);
  if (error) throw error;

  const due = (pending || []).filter((signal) => {
    const interval = signal.timeframe as Interval;
    return Date.now() >= new Date(signal.expiry_candle_time).getTime() + intervals[interval].milliseconds;
  });
  for (const interval of Object.keys(intervals) as Interval[]) {
    const sorted = due.filter((signal) => signal.timeframe === interval)
      .sort((left, right) => Date.parse(left.expiry_candle_time) - Date.parse(right.expiry_candle_time));
    let chunk: typeof sorted = [];
    const chunks: typeof sorted[] = [];
    for (const signal of sorted) {
      if (chunk.length && Date.parse(signal.expiry_candle_time) - Date.parse(chunk[0].expiry_candle_time) >
          intervals[interval].milliseconds * 299) {
        chunks.push(chunk);
        chunk = [];
      }
      chunk.push(signal);
    }
    if (chunk.length) chunks.push(chunk);

    for (const group of chunks) {
      try {
        const start = Date.parse(group[0].expiry_candle_time);
        const lastExpiry = Date.parse(group[group.length - 1].expiry_candle_time);
        const candles = await getCoinbaseCandles(interval, start, lastExpiry + intervals[interval].milliseconds);
        for (const signal of group) {
          const expiryTime = Date.parse(signal.expiry_candle_time);
          const candle = expiryCandle(candles, expiryTime);
          const result = candle
            ? signal.direction === "buy"
              ? candle.close > Number(signal.reference_price) ? "win" : "loss"
              : candle.close < Number(signal.reference_price) ? "win" : "loss"
            : candles.some((item) => item.time > expiryTime) ? "unverified" : null;
          if (!result) continue;

          const update = result === "unverified"
            ? { result, evaluated_price: null, evaluated_candle_time: null }
            : { result, evaluated_price: candle!.close, evaluated_candle_time: new Date(candle!.time).toISOString() };
          const { error: updateError } = await admin.from("signals").update(update)
            .eq("id", signal.id).eq("user_id", userId).eq("result", "pending");
          if (updateError) throw updateError;
        }
      } catch (error) {
        console.error("Could not verify expired signals:", error);
      }
    }
  }
}

async function observeSignal(userId: string, interval: Interval) {
  const candles = (await getCoinbaseCandles(interval)).filter((candle) => candle.closeTime <= Date.now());
  if (candles.length < 200) throw new Error("Coinbase returned fewer than 200 closed candles.");
  const latest = candles[candles.length - 1];
  const analysis = calculate(candles);
  if (analysis.direction === "wait") return null;

  const signal = {
    user_id: userId,
    symbol: "BTC-USD",
    timeframe: interval,
    direction: analysis.direction,
    source_candle_time: new Date(latest.time).toISOString(),
    reference_price: latest.close,
    expiry_candle_time: new Date(latest.time + intervals[interval].milliseconds * 5).toISOString(),
    result: "pending",
  };
  const { error: insertError } = await admin.from("signals").upsert(signal, {
    onConflict: "user_id,timeframe,source_candle_time",
    ignoreDuplicates: true,
  });
  if (insertError) throw insertError;

  const { data, error } = await admin.from("signals").select("*")
    .eq("user_id", userId)
    .eq("timeframe", interval)
    .eq("source_candle_time", signal.source_candle_time)
    .single();
  if (error) throw error;
  return data;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return jsonResponse({ error: "Authentication required." }, 401);
  const userClient = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: authorization } },
  });
  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user) return jsonResponse({ error: "Invalid session." }, 401);

  try {
    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return jsonResponse({ error: "Invalid request body." }, 400);
    }
    if (body.action === "create-webhook-secret") {
      const secret = generateWebhookSecret();
      const secretHash = await hashWebhookSecret(secret);
      const { error } = await admin.from("tradingview_webhook_secrets").upsert({
        user_id: authData.user.id,
        secret_hash: secretHash,
      }, { onConflict: "user_id" });
      if (error) throw error;
      return jsonResponse({ secret });
    }
    if (body.action === "observe") {
      if (!Object.hasOwn(intervals, body.interval)) return jsonResponse({ error: "Unsupported interval." }, 400);
      const signal = await observeSignal(authData.user.id, body.interval as Interval);
      return jsonResponse({ signal });
    }
    if (body.action === "list" || body.action === "settle") {
      await settleUserSignals(authData.user.id);
      const { data, error } = await admin.from("signals").select("*")
        .eq("user_id", authData.user.id)
        .order("created_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      const { data: tradingViewEvents, error: alertsError } = await admin.from("tradingview_events")
        .select("symbol,timeframe,action,price,source_time,received_at")
        .eq("user_id", authData.user.id)
        .order("received_at", { ascending: false })
        .limit(10);
      if (alertsError) throw alertsError;
      return jsonResponse({ signals: data, tradingViewEvents });
    }
    return jsonResponse({ error: "Unsupported action." }, 400);
  } catch (error) {
    console.error("Signal history request failed:", error);
    return jsonResponse({ error: "The signal history request could not be completed." }, 502);
  }
});
