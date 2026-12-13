import { calculate, expiryCandle, parseCandles } from "./market.ts";

Deno.test("server calculation matches the live signal rules", () => {
  let price = 1000;
  const candles = Array.from({ length: 300 }, (_, index) => {
    if (index) price += [1, 1, 1, -1, -1][(index - 1) % 5];
    return {
      time: index * 60_000,
      closeTime: (index + 1) * 60_000,
      open: index === 0 ? 1000 : 1000 + Array.from({ length: index }, (_, offset) => [1, 1, 1, -1, -1][offset % 5]).reduce((sum, step) => sum + step, 0),
      high: Math.max(price, 1000) + 1,
      low: Math.min(price, 1000) - 1,
      close: price,
      volume: index === 299 ? 200 : 100,
    };
  });
  const result = calculate(candles);
  if (result.direction !== "buy" || result.relativeVolume !== 2 || result.rsi == null || result.rsi < 50 || result.rsi >= 70) {
    throw new Error(`Unexpected server analysis result: ${JSON.stringify(result)}`);
  }
});

Deno.test("server candle parser validates, sorts, and verifies exact expiry", () => {
  const candles = parseCandles([
    [120, "9", "12", "10", "11", "2"],
    [60, "8", "11", "9", "10", "3"],
  ], "1m");
  if (candles[0].time !== 60_000 || candles[1].time !== 120_000) {
    throw new Error("Coinbase candles were not sorted chronologically.");
  }
  if (expiryCandle(candles, 60_000, 120_000)?.close !== 10 ||
      expiryCandle(candles, 90_000, 180_000) !== null ||
      expiryCandle(candles, 120_000, 179_999) !== null) {
    throw new Error("Expiry evaluation did not use the exact closed candle.");
  }
});

Deno.test("server candle parser rejects invalid OHLCV data", () => {
  let rejected = false;
  try {
    parseCandles([[60, "12", "9", "10", "11", "2"]], "1m");
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error("Invalid OHLCV data was accepted.");
});
