(() => {
  "use strict";

  const API = "https://api.exchange.coinbase.com";
  const HISTORY_KEY = "aziel36.signal-history.v1";
  const INTERVAL_MS = { "1m": 60_000, "5m": 300_000, "15m": 900_000 };
  const GRANULARITY_SECONDS = { "1m": 60, "5m": 300, "15m": 900 };
  const MAX_HISTORY = 100;
  const state = { interval: "1m", candles: [], chart: null, chartContext: null, chartData: null, pointerIndex: null, history: [], historyError: false, reversalKey: "", refreshTimer: null, requestId: 0, controller: null };
  const $ = (id) => document.getElementById(id);
  const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
  const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 });
  const { ema, rsi, levels, volumeRatio, parseCoinbaseCandles, findExpiryCandle, signalId, reversal, signal: calculateSignal } = window.AzielAnalysis;

  function loadHistory() {
    try {
      const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
      const loaded = Array.isArray(saved) ? saved.filter((item) =>
        item && typeof item.id === "string" && ["buy", "sell"].includes(item.direction) &&
        Object.hasOwn(INTERVAL_MS, item.interval) && Number.isFinite(item.createdAt) &&
        Number.isFinite(item.referencePrice) && Number.isFinite(item.candleTime) &&
        Number.isFinite(item.expiryCandleTime ?? item.evaluationAt) &&
        ["pending", "win", "loss", "unverified"].includes(item.result)
      ).map((item) => {
        if (Number.isFinite(item.expiryCandleTime)) return item;
        return { ...item, id: signalId(item.interval, item.candleTime), expiryCandleTime: item.evaluationAt, result: "unverified", evaluatedPrice: null };
      }) : [];
      state.history = [...new Map(loaded.map((item) => [item.id, item])).values()].slice(0, MAX_HISTORY);
    } catch (error) {
      console.error("No se pudo leer el historial local:", error);
      state.history = [];
      state.historyError = true;
    }
  }

  function saveHistory() {
    try {
      localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history.slice(0, MAX_HISTORY)));
    } catch (error) {
      console.error("No se pudo guardar el historial local:", error);
      state.historyError = true;
      renderHistory();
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
    const indicator = document.querySelector(".live-pill");
    indicator.classList.toggle("offline", !connected);
    indicator.textContent = connected ? "EN VIVO" : "SIN DATOS";
  }

  function invalidateLiveData(reason) {
    const banner = $("signal-banner");
    banner.classList.remove("buy", "sell");
    $("signal-icon").textContent = "—";
    $("signal-label").textContent = "ESPERAR";
    $("signal-timeframe").textContent = `· ${state.interval.toUpperCase()}`;
    $("signal-detail").textContent = reason;
    for (const id of ["live-price", "high-24h", "low-24h", "volume-24h", "ema-value", "rsi-value", "volume-value", "support-value", "resistance-value"]) $(id).textContent = "—";
    $("price-change").textContent = "Sin datos";
    $("price-change").className = "price-change";
    $("last-updated").textContent = "Sin datos";
    for (const id of ["ema-state", "rsi-state", "volume-state"]) {
      $(id).textContent = "Sin datos";
      $(id).className = "";
    }
    state.candles = [];
    state.chartData = null;
    state.pointerIndex = null;
    $("reversal-alert").className = "reversal-content";
    $("reversal-alert").innerHTML = '<span class="reversal-icon">⌁</span><div><strong>Sin datos actuales</strong><p>La alerta anterior se invalidó al perder conexión.</p></div>';
    $("alert-count").textContent = "0";
    if (state.chartContext && state.chart) {
      state.chartContext.clearRect(0, 0, state.chart.width, state.chart.height);
      state.chartContext.fillStyle = "#101115";
      state.chartContext.fillRect(0, 0, state.chart.width, state.chart.height);
    }
    showChartMessage("Datos no disponibles.");
  }

  function initChart() {
    const canvas = $("chart");
    const context = canvas.getContext("2d");
    if (!context) {
      showChartMessage("Este navegador no puede dibujar la gráfica.");
      return;
    }
    state.chart = canvas;
    state.chartContext = context;
    canvas.addEventListener("pointermove", (event) => {
      const bounds = canvas.getBoundingClientRect();
      const plotWidth = bounds.width - 76;
      state.pointerIndex = Math.max(0, Math.min(state.chartData?.candles.length - 1 || 0,
        Math.floor(((event.clientX - bounds.left - 8) / plotWidth) * (state.chartData?.candles.length || 1))));
      drawChart();
    });
    canvas.addEventListener("pointerleave", () => { state.pointerIndex = null; drawChart(); });
    new ResizeObserver(drawChart).observe(canvas);
  }

  async function fetchJson(url, signal) {
    const response = await fetch(url, { signal, cache: "no-store", headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(`Coinbase respondió ${response.status}`);
    return response.json();
  }

  function fetchCandles(interval, signal, startTime, endTime) {
    const params = new URLSearchParams({ granularity: String(GRANULARITY_SECONDS[interval]) });
    if (startTime != null) params.set("start", new Date(startTime).toISOString());
    if (endTime != null) params.set("end", new Date(endTime).toISOString());
    return fetchJson(`${API}/products/BTC-USD/candles?${params}`, signal);
  }

  function formatPrice(value) {
    return currency.format(value);
  }

  function drawChart() {
    if (!state.chart || !state.chartContext) return;
    const canvas = state.chart;
    const context = state.chartContext;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const pixelRatio = window.devicePixelRatio || 1;
    if (!width || !height) return;
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.fillStyle = "#101115";
    context.fillRect(0, 0, width, height);
    const data = state.chartData;
    if (!data || !data.candles.length) return;

    const { candles, emaValues, levels: priceLevels } = data;
    const left = 8;
    const right = width - 72;
    const top = 10;
    const bottom = height - 58;
    const plotWidth = right - left;
    const plotHeight = bottom - top;
    const volumeTop = bottom + 12;
    const volumeHeight = height - volumeTop - 18;
    const visibleValues = candles.flatMap((candle, index) =>
      [candle.high, candle.low, emaValues[index]].filter(Number.isFinite));
    visibleValues.push(priceLevels.support, priceLevels.resistance);
    let min = Math.min(...visibleValues);
    let max = Math.max(...visibleValues);
    const padding = (max - min || max * 0.001) * 0.08;
    min -= padding;
    max += padding;
    const y = (price) => top + ((max - price) / (max - min)) * plotHeight;
    const slot = plotWidth / candles.length;
    const bodyWidth = Math.max(1, Math.min(7, slot * 0.68));
    const maxVolume = Math.max(...candles.map((candle) => candle.volume), 1);

    context.font = "9px ui-monospace, monospace";
    context.textBaseline = "middle";
    for (let index = 0; index <= 4; index++) {
      const gridY = top + (plotHeight / 4) * index;
      const value = max - ((max - min) / 4) * index;
      context.strokeStyle = "#1d1e23";
      context.beginPath();
      context.moveTo(left, gridY);
      context.lineTo(right, gridY);
      context.stroke();
      context.fillStyle = "#898a90";
      context.fillText(formatPrice(value), right + 5, gridY);
    }

    for (const [price, color, label] of [[priceLevels.support, "#4fc391", "S"], [priceLevels.resistance, "#ef7379", "R"]]) {
      const lineY = y(price);
      context.strokeStyle = color;
      context.setLineDash([4, 4]);
      context.beginPath();
      context.moveTo(left, lineY);
      context.lineTo(right, lineY);
      context.stroke();
      context.setLineDash([]);
      context.fillStyle = color;
      context.fillText(`${label} ${formatPrice(price)}`, left + 3, lineY - 7);
    }

    candles.forEach((candle, index) => {
      const centerX = left + slot * (index + 0.5);
      const bullish = candle.close >= candle.open;
      const color = bullish ? "#4fc391" : "#ef7379";
      context.strokeStyle = color;
      context.fillStyle = color;
      context.beginPath();
      context.moveTo(centerX, y(candle.high));
      context.lineTo(centerX, y(candle.low));
      context.stroke();
      const bodyTop = y(Math.max(candle.open, candle.close));
      const bodyHeight = Math.max(1, Math.abs(y(candle.open) - y(candle.close)));
      context.fillRect(centerX - bodyWidth / 2, bodyTop, bodyWidth, bodyHeight);
      context.globalAlpha = 0.35;
      context.fillRect(centerX - bodyWidth / 2, volumeTop + volumeHeight * (1 - candle.volume / maxVolume), bodyWidth, volumeHeight * candle.volume / maxVolume);
      context.globalAlpha = 1;
    });

    context.strokeStyle = "#d7b46a";
    context.lineWidth = 1.5;
    context.beginPath();
    let started = false;
    emaValues.forEach((value, index) => {
      if (!Number.isFinite(value)) return;
      const x = left + slot * (index + 0.5);
      if (!started) { context.moveTo(x, y(value)); started = true; }
      else context.lineTo(x, y(value));
    });
    if (started) context.stroke();

    const labelIndexes = [0, Math.floor(candles.length / 3), Math.floor((candles.length * 2) / 3), candles.length - 1];
    context.fillStyle = "#898a90";
    context.textBaseline = "alphabetic";
    labelIndexes.forEach((index) => {
      const date = new Date(candles[index].time);
      const label = date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
      context.fillText(label, left + slot * index, height - 3);
    });

    if (Number.isInteger(state.pointerIndex)) {
      const index = Math.min(state.pointerIndex, candles.length - 1);
      const candle = candles[index];
      const centerX = left + slot * (index + 0.5);
      context.strokeStyle = "#77777e";
      context.setLineDash([2, 3]);
      context.beginPath();
      context.moveTo(centerX, top);
      context.lineTo(centerX, bottom);
      context.stroke();
      context.setLineDash([]);
      context.fillStyle = "#ece9e1";
      context.fillText(`O ${formatPrice(candle.open)}  H ${formatPrice(candle.high)}  L ${formatPrice(candle.low)}  C ${formatPrice(candle.close)}`, left, 9);
    }
    $("chart-message").classList.add("hidden");
  }

  function renderChart(candles, emaValues, priceLevels) {
    state.chartData = { candles, emaValues, levels: priceLevels };
    drawChart();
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
    $("volume-state").className = Number.isFinite(volumeRatio) ? volumeRatio >= 1 ? "positive" : "negative" : "";
  }

  function updateReversal(rsiValue, candle) {
    const direction = reversal(rsiValue, candle);
    const container = $("reversal-alert");
    if (!direction) {
      container.className = "reversal-content";
      container.innerHTML = '<span class="reversal-icon">⌁</span><div><strong>Sin alerta activa</strong><p>Se notificará si el RSI alcanza una zona extrema junto con una vela de giro.</p></div>';
      $("alert-count").textContent = "0";
      state.reversalKey = "";
      return;
    }
    const key = `${state.interval}:${direction}:${candle.time}`;
    container.className = `reversal-content alert-${direction}`;
    const isUp = direction === "up";
    container.innerHTML = `<span class="reversal-icon">${isUp ? "↑" : "↓"}</span><div><strong>Posible reversión ${isUp ? "alcista" : "bajista"}</strong><p>RSI en ${rsiValue.toFixed(1)} con vela ${isUp ? "alcista" : "bajista"} en ${state.interval}. Confirmación no garantizada.</p></div>`;
    $("alert-count").textContent = "1";
    if (key !== state.reversalKey && "Notification" in window && Notification.permission === "granted") {
      new Notification("AZIEL 3.6 · Posible reversión", { body: `RSI ${rsiValue.toFixed(1)} · ${state.interval} · ${isUp ? "alcista" : "bajista"}` });
    }
    state.reversalKey = key;
  }

  function recordSignal(signal, candle) {
    if (signal.direction === "wait") return;
    const id = signalId(state.interval, candle.time);
    if (state.history.some((item) => item.id === id)) return;
    state.history.unshift({
      id,
      interval: state.interval,
      candleTime: candle.time,
      createdAt: candle.closeTime,
      expiryCandleTime: candle.time + INTERVAL_MS[state.interval] * 5,
      referencePrice: candle.close,
      direction: signal.direction,
      result: "pending",
      evaluatedPrice: null,
      provider: "coinbase",
      symbol: "BTC-USD",
    });
    state.history = state.history.slice(0, MAX_HISTORY);
    saveHistory();
    renderHistory();
  }

  function applyEvaluation(signal, candle) {
    signal.evaluatedPrice = candle.close;
    signal.evaluatedAt = candle.time;
    signal.result = signal.direction === "buy"
      ? candle.close > signal.referencePrice ? "win" : "loss"
      : candle.close < signal.referencePrice ? "win" : "loss";
  }

  async function settleSignals(candles, interval, abortSignal) {
    let changed = false;
    const now = Date.now();
    const pending = state.history.filter((item) => item.result === "pending" &&
      now >= item.expiryCandleTime + INTERVAL_MS[item.interval]);

    for (const item of pending.filter((entry) => entry.interval === interval)) {
      const evaluation = findExpiryCandle(candles, item.expiryCandleTime, now);
      if (evaluation) {
        applyEvaluation(item, evaluation);
        changed = true;
      }
    }

    const intervals = [...new Set(pending.filter((item) =>
      item.interval !== interval || !candles.some((candle) => candle.time === item.expiryCandleTime)
    ).map((item) => item.interval))];
    for (const pendingInterval of intervals) {
      const unresolved = pending.filter((item) => item.interval === pendingInterval &&
        (pendingInterval !== interval || !candles.some((candle) => candle.time === item.expiryCandleTime)));
      const sorted = unresolved.sort((left, right) => left.expiryCandleTime - right.expiryCandleTime);
      let chunk = [];
      for (const item of sorted) {
        if (chunk.length && item.expiryCandleTime - chunk[0].expiryCandleTime > INTERVAL_MS[pendingInterval] * 299) {
          changed = await settleExpiryChunk(chunk, pendingInterval, abortSignal) || changed;
          chunk = [];
        }
        chunk.push(item);
      }
      if (chunk.length) changed = await settleExpiryChunk(chunk, pendingInterval, abortSignal) || changed;
    }

    if (changed) {
      saveHistory();
      renderHistory();
    }
  }

  async function settleExpiryChunk(items, interval, abortSignal) {
    const start = items[0].expiryCandleTime;
    const end = items[items.length - 1].expiryCandleTime + INTERVAL_MS[interval];
    const raw = await fetchCandles(interval, abortSignal, start, end);
    const exactCandles = parseCoinbaseCandles(raw, INTERVAL_MS[interval]);
    let changed = false;
    for (const item of items) {
      const evaluation = findExpiryCandle(exactCandles, item.expiryCandleTime);
      if (evaluation) {
        applyEvaluation(item, evaluation);
        changed = true;
      } else if (exactCandles.some((candle) => candle.time > item.expiryCandleTime)) {
        item.result = "unverified";
        item.evaluatedPrice = null;
        changed = true;
      }
    }
    return changed;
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
    $("validation-progress").textContent = `Validación previa a publicación: ${Math.min(completed, 30)}/30 señales reales evaluadas.`;
    $("history-error").hidden = !state.historyError;
    const body = $("history-body");
    body.replaceChildren(...state.history.slice(0, 8).map((item) => {
      const row = document.createElement("tr");
      const date = new Date(item.createdAt).toLocaleString("es", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "short" });
      const resultLabel = item.result === "pending" ? "PENDIENTE" : item.result === "win" ? "ACIERTO" : item.result === "loss" ? "FALLO" : "NO VERIFICABLE";
      const resultClass = item.result === "pending" || item.result === "unverified" ? "result-pending" : item.result === "win" ? "result-win" : "result-loss";
      row.innerHTML = `<td>${date} · ${item.interval}</td><td class="${item.direction === "buy" ? "result-win" : "result-loss"}">${item.direction === "buy" ? "SUBE" : "BAJA"}</td><td>${formatPrice(item.referencePrice)}</td><td class="${resultClass}">${resultLabel}${item.evaluatedPrice ? ` · ${formatPrice(item.evaluatedPrice)}` : ""}</td>`;
      return row;
    }));
    $("empty-history").style.display = state.history.length ? "none" : "block";
  }

  function updateOverview(ticker, stats) {
    const price = Number(ticker.price);
    const openingPrice = Number(stats.open);
    const high = Number(stats.high);
    const low = Number(stats.low);
    const volume = Number(stats.volume);
    if (![price, openingPrice, high, low, volume].every(Number.isFinite) ||
        price <= 0 || openingPrice <= 0 || low <= 0 || high < low || volume < 0) {
      throw new Error("Coinbase devolvió datos de ticker o estadísticas inválidos.");
    }
    const change = ((price - openingPrice) / openingPrice) * 100;
    $("live-price").textContent = formatPrice(price);
    $("price-change").textContent = `${change >= 0 ? "+" : ""}${change.toFixed(2)}% 24 h`;
    $("price-change").className = `price-change ${change >= 0 ? "positive" : "negative"}`;
    $("high-24h").textContent = formatPrice(high);
    $("low-24h").textContent = formatPrice(low);
    $("volume-24h").textContent = `${compact.format(volume)} BTC`;
    $("last-updated").textContent = new Date().toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  async function refresh(force = false) {
    if (state.controller && !force) return;
    const requestId = ++state.requestId;
    state.controller?.abort();
    const controller = new AbortController();
    state.controller = controller;
    const interval = state.interval;
    const timeout = window.setTimeout(() => controller.abort(new DOMException("Market data request timed out.", "TimeoutError")), 12_000);
    try {
      const [rawCandles, ticker, stats] = await Promise.all([
        fetchCandles(interval, controller.signal),
        fetchJson(`${API}/products/BTC-USD/ticker`, controller.signal),
        fetchJson(`${API}/products/BTC-USD/stats`, controller.signal),
      ]);
      if (requestId !== state.requestId || interval !== state.interval) return;
      const candles = parseCoinbaseCandles(rawCandles, INTERVAL_MS[interval]);
      const closed = candles.filter((item) => item.closeTime <= Date.now());
      if (closed.length < 20) throw new Error("Coinbase no devolvió suficientes velas cerradas.");
      state.candles = closed;
      const closes = closed.map((item) => item.close);
      const emaValues = ema(closes, 200);
      const ema200 = emaValues[emaValues.length - 1];
      const rsiValue = rsi(closes);
      const candle = closed[closed.length - 1];
      const priceLevels = levels(closed, 50);
      const relativeVolume = volumeRatio(closed, 20);
      const signal = calculateSignal(candle.close, ema200, rsiValue, relativeVolume);
      renderChart(closed, emaValues, priceLevels);
      renderSignal(signal, candle, ema200, rsiValue, relativeVolume);
      $("support-value").textContent = formatPrice(priceLevels.support);
      $("resistance-value").textContent = formatPrice(priceLevels.resistance);
      updateReversal(rsiValue, candle);
      recordSignal(signal, candle);
      updateOverview(ticker, stats);
      setConnection(true, "EN VIVO");
      try {
        await settleSignals(closed, interval, controller.signal);
      } catch (error) {
        if (error.name === "AbortError") return;
        console.error("No se pudieron verificar algunas señales vencidas:", error);
      }
    } catch (error) {
      if (error.name === "AbortError" || requestId !== state.requestId) return;
      console.error("No se pudieron actualizar los datos de mercado:", error);
      setConnection(false, "SIN CONEXIÓN");
      invalidateLiveData("Conexión perdida. La señal anterior quedó invalidada; se reintentará automáticamente.");
    } finally {
      window.clearTimeout(timeout);
      if (state.controller === controller) state.controller = null;
    }
  }

  function selectInterval(interval) {
    if (!INTERVAL_MS[interval] || interval === state.interval) return;
    state.interval = interval;
    document.querySelectorAll(".timeframe").forEach((button) => button.classList.toggle("active", button.dataset.interval === interval));
    setConnection(false, "ACTUALIZANDO");
    invalidateLiveData(`Cargando datos reales para ${interval.toUpperCase()}; la señal anterior fue descartada.`);
    refresh(true);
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
