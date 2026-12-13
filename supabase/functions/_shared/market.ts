export const intervals = {
  "1m": { milliseconds: 60_000, seconds: 60 },
  "5m": { milliseconds: 300_000, seconds: 300 },
  "15m": { milliseconds: 900_000, seconds: 900 },
} as const;

export type Interval = keyof typeof intervals;
export type Candle = {
  time: number;
  closeTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export function parseCandles(rows: unknown, interval: Interval): Candle[] {
  if (!Array.isArray(rows)) throw new Error("Coinbase returned an invalid candle response.");
  const parsed = rows.map((row: unknown) => {
    if (!Array.isArray(row) || row.length < 6) throw new Error("Coinbase returned a malformed candle.");
    const [seconds, low, high, open, close, volume] = row.map(Number);
    if (![seconds, low, high, open, close, volume].every(Number.isFinite) ||
        !Number.isInteger(seconds) || seconds <= 0 || low <= 0 || low > high ||
        open < low || open > high || close < low || close > high || volume < 0) {
      throw new Error("Coinbase returned invalid OHLCV values.");
    }
    return {
      time: seconds * 1000,
      closeTime: (seconds * 1000) + intervals[interval].milliseconds,
      open,
      high,
      low,
      close,
      volume,
    };
  });
  return [...new Map(parsed.map((candle) => [candle.time, candle])).values()]
    .sort((left, right) => left.time - right.time);
}

export function calculate(candles: Candle[]) {
  const closes = candles.map((candle) => candle.close);
  let ema200: number | null = null;
  if (closes.length >= 200) {
    let current = closes.slice(0, 200).reduce((sum, value) => sum + value, 0) / 200;
    const multiplier = 2 / 201;
    for (const value of closes.slice(200)) current = (value - current) * multiplier + current;
    ema200 = current;
  }

  let rsi: number | null = null;
  if (closes.length > 14) {
    let gain = 0;
    let loss = 0;
    for (let index = 1; index <= 14; index++) {
      const delta = closes[index] - closes[index - 1];
      gain += Math.max(delta, 0);
      loss += Math.max(-delta, 0);
    }
    gain /= 14;
    loss /= 14;
    for (let index = 15; index < closes.length; index++) {
      const delta = closes[index] - closes[index - 1];
      gain = (gain * 13 + Math.max(delta, 0)) / 14;
      loss = (loss * 13 + Math.max(-delta, 0)) / 14;
    }
    rsi = loss === 0 ? gain === 0 ? 50 : 100 : 100 - 100 / (1 + gain / loss);
  }

  const latest = candles[candles.length - 1];
  const previous = candles.slice(-21, -1);
  const averageVolume = previous.length === 20
    ? previous.reduce((sum, candle) => sum + candle.volume, 0) / 20
    : 0;
  const relativeVolume = averageVolume > 0 ? latest.volume / averageVolume : null;
  const direction = ema200 == null || rsi == null || relativeVolume == null
    ? "wait"
    : latest.close > ema200 && rsi >= 50 && rsi < 70 && relativeVolume >= 1
      ? "buy"
      : latest.close < ema200 && rsi > 30 && rsi <= 50 && relativeVolume >= 1
        ? "sell"
        : "wait";
  return { ema200, rsi, relativeVolume, direction };
}

export function expiryCandle(candles: Candle[], expectedTime: number, now = Date.now()) {
  return candles.find((candle) => candle.time === expectedTime && candle.closeTime <= now) || null;
}
