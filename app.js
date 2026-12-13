(() => {
  "use strict";

  const API = "https://api.binance.com/api/v3";
  const HISTORY_KEY = "aziel36.signal-history.v1";
  const INTERVAL_MS = { "1m": 60_000, "5m": 300_000, "15m": 900_000 };
  const MAX_HISTORY = 100;
  const state = { interval: "1m", candles: [], chart: null, candleSeries: null, emaSeries: null, volumeSeries: null, levelLines: [], history: [], reversalKey: "", refreshTimer: null };
  const $ = (id) => document.getElementById(id);
  const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
  const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });

  function loadHistory() {
    try {
      const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
      state.history = Array.isArray(saved) ? saved.filter((item) =>
        item && typeof item.id === "string" && ["buy", "sell"].includes(item.direction) &&
        Object.hasOwn(INTERVAL_MS, item.interval) && Number.isFinite(item.createdAt) &&
        Number.isFinite(item.referencePrice) && Number.isFinite(item.evaluationAt) &&
        ["pending", "win", "loss"].includes(item.result)
      ).slice(0, MAX_HISTORY) : [];
    } catch (error) {
      console.error("No se pudo leer el historial local:", error);
      state.history = [];
    }
  }

  function saveHistory() {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history.slice(0, MAX_HISTORY)));
    } catch (error) {
      console.error("No se pudo guardar el historial local:", error);
      showChartMessage("El almacenamiento local no está disponible; el historial no persistirá.");
    }
  }

  function showChartMessage(message) {
    $("chart-message").textContent = message;
    $("chart-message").classList.remove("hidden");
  }

  function setConnection(connected, message) {
    const status = document.querySelector(".market-status");
    status.classList.toggle("offline", !connected);
    $("connection-label").textContent = message;
  }

  function initChart() {
    if (!window.LightweightCharts) {
      showChartMessage("No se pudo cargar la biblioteca de gráficas. Comprueba tu conexión.");
      return;
    }
    const chartEl = $("chart");
    state.chart = LightweightCharts.createChart(chartEl, {
      width: chartEl.clientWidth,
      height: chartEl.clientHeight,
      layout: { background: { color: "#101115" }, textColor: "#898a90", fontFamily: "ui-monospace, monospace", fontSize: 10 },
      grid: { vertLines: { color: "#1d1e23" }, horzLines: { color: "#1d1e23" } },
      rightPriceScale: { borderColor: "#292a30" },
      timeScale: { borderColor: "#292a30", timeVisible: true, secondsVisible: false },
      crosshair: { vertLine: { color: "#55545a" }, horzLine: { color: "#55545a" } },
    });
    state.candleSeries = state.chart.addCandlestickSeries({
      upColor: "#4fc391", downColor: "#ef7379", borderUpColor: "#4fc391", borderDownColor: "#ef7379",
      wickUpColor: "#4fc391", wickDownColor: "#ef7379",
    });
    state.emaSeries = state.chart.addLineSeries({ color: "#d7b46a", lineWidth: 2, priceLineVisible: false, lastValueVisible: true });
    state.volumeSeries = state.chart.addHistogramSeries({
      priceFormat: { type: "volume" }, priceScaleId: "", lastValueVisible: false, priceLineVisible: false,
    });
    state.volumeSeries.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    new ResizeObserver(() => state.chart.applyOptions({ width: chartEl.clientWidth, height: chartEl.clientHeight })).observe(chartEl);
  }

  async function fetchJson(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Binance respondió ${response.status}`);
    return response.json();
  }

  function ema(values, period) {
    if (values.length < period) return [];
    const multiplier = 2 / (period + 1);
    let current = values.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
    const result = values.map((value, index) => {
      if (index < period - 1) return null;
      if (index === period - 1) return current;
      current = (value - current) * multiplier + current;
      return current;
    });
    return result;
  }

  function rsi(values, period = 14) {
    if (values.length <= period) return null;
    let gains = 0;
    let losses = 0;
    for (let i = 1; i <= period; i++) {
      const delta = values[i] - values[i - 1];
      gains += Math.max(delta, 0);
      losses += Math.max(-delta, 0);
    }
    let averageGain = gains / period;
    let averageLoss = losses / period;
    for (let i = period + 1; i < values.length; i++) {
      const delta = values[i] - values[i - 1];
      averageGain = (averageGain * (period - 1) + Math.max(delta, 0)) / period;
      averageLoss = (averageLoss * (period - 1) + Math.max(-delta, 0)) / period;
    }
    if (averageLoss === 0) return averageGain === 0 ? 50 : 100;
    return 100 - 100 / (1 + averageGain / averageLoss);
  }

  function formatPrice(value) {
    return currency.format(value);
  }

  function renderChart(candles, emaValues, levels) {
    if (!state.chart) return;
    const chartCandles = candles.map((candle) => ({
      time: Math.floor(candle.time / 1000), open: candle.open, high: candle.high, low: candle.low, close: candle.close,
    }));
    state.candleSeries.setData(chartCandles);
    state.emaSeries.setData(candles.flatMap((candle, index) =>
      emaValues[index] == null ? [] : [{ time: Math.floor(candle.time / 1000), value: emaValues[index] }]
    ));
    state.volumeSeries.setData(candles.map((candle) => ({
      time: Math.floor(candle.time / 1000), value: candle.volume,
      color: candle.close >= candle.open ? "rgba(79,195,145,.32)" : "rgba(239,115,121,.32)",
    })));
    state.levelLines.forEach((line) => state.candleSeries.removePriceLine(line));
    state.levelLines = [
      state.candleSeries.createPriceLine({ price: levels.support, color: "#4fc391", lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: "S" }),
      state.candleSeries.createPriceLine({ price: levels.resistance, color: "#ef7379", lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: "R" }),
    ];
    state.chart.timeScale().fitContent();
    $("chart-message").classList.add("hidden");
  }

  function getSignal(close, ema200, rsiValue, volumeRatio) {
    if (ema200 == null || rsiValue == null) return { direction: "wait", reason: "Se requieren al menos 200 velas cerradas para calcular EMA 200." };
    if (close > ema200 && rsiValue >= 50 && rsiValue < 70 && volumeRatio >= 1) {
      return { direction: "buy", reason: "Precio sobre EMA 200, RSI con impulso alcista y volumen superior al promedio de 20 velas." };
    }
    if (close < ema200 && rsiValue > 30 && rsiValue <= 50 && volumeRatio >= 1) {
      return { direction: "sell", reason: "Precio bajo EMA 200, RSI con impulso bajista y volumen superior al promedio de 20 velas." };
    }
    return { direction: "wait", reason: "Las condiciones de tendencia, RSI y volumen no coinciden para una señal direccional." };
  }

  function renderSignal(signal, candle, ema200, rsiValue, volumeRatio) {
    const banner = $("signal-banner");
    banner.classList.remove("buy", "sell");
    if (signal.direction !== "wait") banner.classList.add(signal.direction);
    $("signal-icon").textContent = signal.direction === "buy" ? "↑" : signal.direction === "sell" ? "↓" : "—";
    $("signal-label").textContent = signal.direction === "buy" ? "SUBE" : signal.direction === "sell" ? "BAJA" : "ESPERAR";
    $("signal-timeframe").textContent = `· ${state.interval.toUpperCase()}`;
    $("signal-detail").textContent = `${signal.reason} Cierre analizado: ${formatPrice(candle.close)}.`;
    $("ema-value").textContent = ema200 == null ? "Datos insuficientes" : formatPrice(ema200);
    $("ema-state").textContent = ema200 == null ? "Mínimo 200 velas" : candle.close >= ema200 ? "Precio sobre EMA" : "Precio bajo EMA";
    $("ema-state").className = ema200 == null ? "" : candle.close >= ema200 ? "positive" : "negative";
    $("rsi-value").textContent = rsiValue == null ? "—" : rsiValue.toFixed(1);
    $("rsi-state").textContent = rsiValue == null ? "Datos insuficientes" : rsiValue >= 70 ? "Sobrecompra" : rsiValue <= 30 ? "Sobreventa" : "Zona neutral";
    $("rsi-state").className = rsiValue == null ? "" : rsiValue >= 70 ? "negative" : rsiValue <= 30 ? "positive" : "";
    $("volume-value").textContent = Number.isFinite(volumeRatio) ? `${volumeRatio.toFixed(2)}×` : "—";
    $("volume-state").textContent = Number.isFinite(volumeRatio) ? volumeRatio >= 1 ? "Sobre promedio" : "Bajo promedio" : "Datos insuficientes";
    $("volume-state").className = volumeRatio >= 1 ? "positive" : "negative";
  }

  function updateReversal(rsiValue, candle) {
    const reversalUp = rsiValue <= 30 && candle.close > candle.open;
    const reversalDown = rsiValue >= 70 && candle.close < candle.open;
    const container = $("reversal-alert");
    if (!reversalUp && !reversalDown) {
      container.className = "reversal-content";
      container.innerHTML = '<span class="reversal-icon">⌁</span><div><strong>Sin alerta activa</strong><p>Se notificará si el RSI alcanza una zona extrema junto con una vela de giro.</p></div>';
      $("alert-count").textContent = "0";
      state.reversalKey = "";
      return;
    }
    const direction = reversalUp ? "up" : "down";
    const key = `${direction}:${candle.time}`;
    container.className = `reversal-content alert-${direction}`;
    container.innerHTML = `<span class="reversal-icon">${reversalUp ? "↑" : "↓"}</span><div><strong>Posible reversión ${reversalUp ? "alcista" : "bajista"}</strong><p>RSI en ${rsiValue.toFixed(1)} con vela ${reversalUp ? "alcista" : "bajista"} en ${state.interval}. Confirmación no garantizada.</p></div>`;
    $("alert-count").textContent = "1";
    if (key !== state.reversalKey && "Notification" in window && Notification.permission === "granted") {
      new Notification("AZIEL 3.6 · Posible reversión", { body: `RSI ${rsiValue.toFixed(1)} · ${state.interval} · ${reversalUp ? "alcista" : "bajista"}` });
    }
    state.reversalKey = key;
  }

  function recordSignal(signal, candle) {
    if (signal.direction === "wait") return;
    if (state.history.some((item) => item.id === `${state.interval}-${candle.time}-${signal.direction}`)) return;
    state.history.unshift({
      id: `${state.interval}-${candle.time}-${signal.direction}`,
      interval: state.interval,
      candleTime: candle.time,
      createdAt: Date.now(),
      evaluationAt: candle.time + INTERVAL_MS[state.interval] * 5,
      referencePrice: candle.close,
      direction: signal.direction,
      result: "pending",
      evaluatedPrice: null,
    });
    state.history = state.history.slice(0, MAX_HISTORY);
    saveHistory();
    renderHistory();
  }

  function settleSignals(candles) {
    let changed = false;
    for (const signal of state.history) {
      if (signal.result !== "pending" || signal.interval !== state.interval) continue;
      const evaluation = candles.find((candle) => candle.time >= signal.evaluationAt);
      if (!evaluation) continue;
      signal.evaluatedPrice = evaluation.close;
      signal.evaluatedAt = evaluation.time;
      signal.result = signal.direction === "buy"
        ? evaluation.close > signal.referencePrice ? "win" : "loss"
        : evaluation.close < signal.referencePrice ? "win" : "loss";
      changed = true;
    }
    if (changed) {
      saveHistory();
      renderHistory();
    }
  }

  function renderHistory() {
    const wins = state.history.filter((item) => item.result === "win").length;
    const losses = state.history.filter((item) => item.result === "loss").length;
    const pending = state.history.filter((item) => item.result === "pending").length;
    const completed = wins + losses;
    $("wins-count").textContent = wins;
    $("losses-count").textContent = losses;
    $("pending-count").textContent = pending;
    $("win-rate").textContent = completed ? `${((wins / completed) * 100).toFixed(1)}%` : "—";
    const body = $("history-body");
    body.replaceChildren(...state.history.slice(0, 8).map((item) => {
      const row = document.createElement("tr");
      const date = new Date(item.createdAt).toLocaleString("es", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short" });
      const resultLabel = item.result === "pending" ? "PENDIENTE" : item.result === "win" ? "ACIERTO" : "FALLO";
      const resultClass = item.result === "pending" ? "result-pending" : item.result === "win" ? "result-win" : "result-loss";
      row.innerHTML = `<td>${date} · ${item.interval}</td><td class="${item.direction === "buy" ? "result-win" : "result-loss"}">${item.direction === "buy" ? "SUBE" : "BAJA"}</td><td>${formatPrice(item.referencePrice)}</td><td class="${resultClass}">${resultLabel}${item.evaluatedPrice ? ` · ${formatPrice(item.evaluatedPrice)}` : ""}</td>`;
      return row;
    }));
    $("empty-history").style.display = state.history.length ? "none" : "block";
  }

  function updateOverview(ticker) {
    const price = Number(ticker.lastPrice);
    const change = Number(ticker.priceChangePercent);
    $("live-price").textContent = formatPrice(price);
    $("price-change").textContent = `${change >= 0 ? "+" : ""}${change.toFixed(2)}% 24 h`;
    $("price-change").className = `price-change ${change >= 0 ? "positive" : "negative"}`;
    $("high-24h").textContent = formatPrice(Number(ticker.highPrice));
    $("low-24h").textContent = formatPrice(Number(ticker.lowPrice));
    $("volume-24h").textContent = `${compact.format(Number(ticker.volume))} BTC`;
    $("last-updated").textContent = new Date().toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  async function refresh() {
    try {
      const [rawCandles, ticker] = await Promise.all([
        fetchJson(`${API}/klines?symbol=BTCUSDT&interval=${state.interval}&limit=300`),
        fetchJson(`${API}/ticker/24hr?symbol=BTCUSDT`),
      ]);
      const candles = rawCandles.map((item) => ({
        time: Number(item[0]), open: Number(item[1]), high: Number(item[2]), low: Number(item[3]),
        close: Number(item[4]), volume: Number(item[5]), closeTime: Number(item[6]),
      }));
      const closed = candles.filter((item) => item.closeTime < Date.now());
      if (closed.length < 20) throw new Error("Binance no devolvió suficientes velas cerradas.");
      state.candles = closed;
      const closes = closed.map((item) => item.close);
      const emaValues = ema(closes, 200);
      const ema200 = emaValues[emaValues.length - 1];
      const rsiValue = rsi(closes);
      const candle = closed[closed.length - 1];
      const recent = closed.slice(-50);
      const levels = {
        support: Math.min(...recent.map((item) => item.low)),
        resistance: Math.max(...recent.map((item) => item.high)),
      };
      const averageVolume = closed.slice(-21, -1).reduce((sum, item) => sum + item.volume, 0) / 20;
      const volumeRatio = averageVolume > 0 ? candle.volume / averageVolume : NaN;
      const signal = getSignal(candle.close, ema200, rsiValue, volumeRatio);
      renderChart(closed, emaValues, levels);
      renderSignal(signal, candle, ema200, rsiValue, volumeRatio);
      updateReversal(rsiValue, candle);
      recordSignal(signal, candle);
      settleSignals(closed);
      updateOverview(ticker);
      setConnection(true, "EN VIVO");
    } catch (error) {
      console.error("No se pudieron actualizar los datos de mercado:", error);
      setConnection(false, "SIN CONEXIÓN");
      if (!state.candles.length) showChartMessage("No se pudieron cargar datos. Comprueba tu conexión y vuelve a intentar.");
      $("signal-detail").textContent = "No se pudo actualizar el análisis. Se reintentará automáticamente.";
    }
  }

  function selectInterval(interval) {
    if (!INTERVAL_MS[interval] || interval === state.interval) return;
    state.interval = interval;
    document.querySelectorAll(".timeframe").forEach((button) => button.classList.toggle("active", button.dataset.interval === interval));
    showChartMessage("Actualizando intervalo…");
    refresh();
  }

  function setupNotifications() {
    const button = $("notification-button");
    if (!("Notification" in window)) {
      button.textContent = "No disponible";
      button.disabled = true;
      return;
    }
    if (Notification.permission === "granted") button.textContent = "Activadas";
    button.addEventListener("click", async () => {
      const permission = await Notification.requestPermission();
      button.textContent = permission === "granted" ? "Activadas" : "No permitidas";
    });
  }

  loadHistory();
  renderHistory();
  initChart();
  setupNotifications();
  document.querySelectorAll(".timeframe").forEach((button) => button.addEventListener("click", () => selectInterval(button.dataset.interval)));
  refresh();
  state.refreshTimer = window.setInterval(refresh, 15_000);
})();
