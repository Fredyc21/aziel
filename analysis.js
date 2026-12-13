((root) => {
  "use strict";

  function ema(values, period) {
    if (!Number.isInteger(period) || period < 1 || values.length < period) return [];
    const multiplier = 2 / (period + 1);
    let current = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
    return values.map((value, index) => {
      if (index < period - 1) return null;
      if (index === period - 1) return current;
      current = (value - current) * multiplier + current;
      return current;
    });
  }

  function rsi(values, period = 14) {
    if (!Number.isInteger(period) || period < 1 || values.length <= period) return null;
    let gains = 0;
    let losses = 0;
    for (let index = 1; index <= period; index++) {
      const delta = values[index] - values[index - 1];
      gains += Math.max(delta, 0);
      losses += Math.max(-delta, 0);
    }
    let averageGain = gains / period;
    let averageLoss = losses / period;
    for (let index = period + 1; index < values.length; index++) {
      const delta = values[index] - values[index - 1];
      averageGain = (averageGain * (period - 1) + Math.max(delta, 0)) / period;
      averageLoss = (averageLoss * (period - 1) + Math.max(-delta, 0)) / period;
    }
    if (averageLoss === 0) return averageGain === 0 ? 50 : 100;
    return 100 - 100 / (1 + averageGain / averageLoss);
  }

  function levels(candles, lookback = 50) {
    if (!candles.length) return null;
    const sample = candles.slice(-lookback);
    return {
      support: Math.min(...sample.map((candle) => candle.low)),
      resistance: Math.max(...sample.map((candle) => candle.high)),
    };
  }

  function volumeRatio(candles, period = 20) {
    if (candles.length <= period) return null;
    const preceding = candles.slice(-period - 1, -1);
    const average = preceding.reduce((sum, candle) => sum + candle.volume, 0) / period;
    return average > 0 ? candles[candles.length - 1].volume / average : null;
  }

  function parseCoinbaseCandles(rows, durationMs) {
    if (!Array.isArray(rows) || !Number.isFinite(durationMs) || durationMs <= 0) {
      throw new TypeError("Invalid Coinbase candle response.");
    }
    const parsed = rows.map((row) => {
      if (!Array.isArray(row) || row.length < 6) throw new TypeError("Malformed Coinbase candle.");
      const [seconds, low, high, open, close, volume] = row.map(Number);
      if (![seconds, low, high, open, close, volume].every(Number.isFinite)) {
        throw new TypeError("Coinbase candle contains non-finite values.");
      }
      if (!Number.isInteger(seconds) || seconds <= 0 || low <= 0 || low > high ||
          open < low || open > high || close < low || close > high || volume < 0) {
        throw new RangeError("Coinbase candle is outside its valid OHLCV range.");
      }
      return { time: seconds * 1000, low, high, open, close, volume, closeTime: (seconds * 1000) + durationMs };
    });
    const unique = new Map(parsed.map((candle) => [candle.time, candle]));
    return [...unique.values()].sort((left, right) => left.time - right.time);
  }

  function findExpiryCandle(candles, expiryCandleTime, now = Date.now()) {
    return candles.find((candle) => candle.time === expiryCandleTime && candle.closeTime <= now) || null;
  }

  function signalId(interval, candleTime) {
    return `${interval}-${candleTime}`;
  }

  function reversal(rsiValue, candle) {
    if (!Number.isFinite(rsiValue) || !candle) return null;
    if (rsiValue <= 30 && candle.close > candle.open) return "up";
    if (rsiValue >= 70 && candle.close < candle.open) return "down";
    return null;
  }

  function signal(close, ema200, rsiValue, relativeVolume) {
    if (![close, ema200, rsiValue, relativeVolume].every(Number.isFinite)) {
      return { direction: "wait", reason: "Datos insuficientes para calcular una señal." };
    }
    if (close > ema200 && rsiValue >= 50 && rsiValue < 70 && relativeVolume >= 1) {
      return { direction: "buy", reason: "Precio sobre EMA 200, RSI con impulso alcista y volumen superior al promedio de 20 velas." };
    }
    if (close < ema200 && rsiValue > 30 && rsiValue <= 50 && relativeVolume >= 1) {
      return { direction: "sell", reason: "Precio bajo EMA 200, RSI con impulso bajista y volumen superior al promedio de 20 velas." };
    }
    return { direction: "wait", reason: "Las condiciones de tendencia, RSI y volumen no coinciden para una señal direccional." };
  }

  const analysis = { ema, rsi, levels, volumeRatio, parseCoinbaseCandles, findExpiryCandle, signalId, reversal, signal };
  if (typeof module !== "undefined" && module.exports) module.exports = analysis;
  else root.AzielAnalysis = analysis;
})(globalThis);
