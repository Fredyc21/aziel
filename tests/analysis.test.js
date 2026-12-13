"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { ema, rsi, levels, volumeRatio, parseCoinbaseCandles, findExpiryCandle, reversal, signal } = require("../analysis.js");

test("EMA seeds with the first-period simple average and smooths later values", () => {
  assert.deepEqual(ema([1, 2, 3, 4, 5], 3), [null, null, 2, 3, 4]);
  assert.deepEqual(ema([1, 2], 3), []);
});

test("RSI handles sustained gains, losses, and a flat market", () => {
  assert.equal(rsi(Array.from({ length: 15 }, (_, index) => index)), 100);
  assert.equal(rsi(Array.from({ length: 15 }, (_, index) => 15 - index)), 0);
  assert.equal(rsi(Array(15).fill(10)), 50);
  assert.equal(rsi([1, 2, 3], 14), null);
});

test("support and resistance use only the selected trailing lookback", () => {
  const candles = [
    { low: 1, high: 100 },
    { low: 9, high: 12 },
    { low: 8, high: 13 },
  ];
  assert.deepEqual(levels(candles, 2), { support: 8, resistance: 13 });
});

test("relative volume compares the latest candle with the previous period", () => {
  const candles = Array.from({ length: 21 }, (_, index) => ({ volume: index === 20 ? 40 : 2 }));
  assert.equal(volumeRatio(candles, 20), 20);
  assert.equal(volumeRatio(candles.slice(0, 20), 20), null);
});

test("Coinbase candles are validated, de-duplicated, and sorted chronologically", () => {
  const candles = parseCoinbaseCandles([
    [120, "9", "12", "10", "11", "2"],
    [60, "8", "11", "9", "10", "3"],
    [120, "9", "12", "10", "11", "2"],
  ], 60_000);
  assert.deepEqual(candles.map(({ time, closeTime }) => [time, closeTime]), [[60_000, 120_000], [120_000, 180_000]]);
  assert.throws(() => parseCoinbaseCandles([[60, "12", "9", "10", "11", "2"]], 60_000), RangeError);
});

test("signal expiry accepts only the exact, fully closed expiry candle", () => {
  const candles = [
    { time: 60_000, closeTime: 120_000, close: 10 },
    { time: 120_000, closeTime: 180_000, close: 12 },
  ];
  assert.equal(findExpiryCandle(candles, 60_000, 120_000).close, 10);
  assert.equal(findExpiryCandle(candles, 60_000, 119_999), null);
  assert.equal(findExpiryCandle(candles, 90_000, 180_000), null);
});

test("directional signals require all trend, RSI, and volume conditions", () => {
  assert.equal(signal(101, 100, 50, 1).direction, "buy");
  assert.equal(signal(99, 100, 50, 1).direction, "sell");
  assert.equal(signal(101, 100, 70, 1).direction, "wait");
  assert.equal(signal(99, 100, 30, 1).direction, "wait");
  assert.equal(signal(101, 100, 60, 0.9).direction, "wait");
  assert.equal(signal(101, null, null, null).direction, "wait");
});

test("reversal alerts require extreme RSI and an opposing candle", () => {
  assert.equal(reversal(30, { open: 10, close: 11 }), "up");
  assert.equal(reversal(70, { open: 11, close: 10 }), "down");
  assert.equal(reversal(30.1, { open: 10, close: 11 }), null);
  assert.equal(reversal(70, { open: 10, close: 11 }), null);
  assert.equal(reversal(null, { open: 10, close: 11 }), null);
});
