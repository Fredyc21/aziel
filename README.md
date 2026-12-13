# AZIEL 3.6

Panel estático de análisis técnico de BTC/USD para GitHub Pages.

## Desarrollo y pruebas

Sirve el directorio con `python3 -m http.server 8000` y visita `http://localhost:8000`. Ejecuta las pruebas automáticas con `node --test tests/*.test.js`.

## Datos y análisis

La aplicación consulta el ticker, estadísticas de 24 horas y velas públicas BTC-USD de Coinbase Exchange (`api.exchange.coinbase.com`), sin claves. La fuente opera en Estados Unidos; no se ejecutan operaciones. Los precios se obtienen directamente y nunca se sustituyen con datos de muestra.

- Velas de 1, 5 y 15 minutos; gráfica Canvas sin bibliotecas externas/CDN.
- EMA 200 con inicialización SMA, RSI de Wilder (14), volumen relativo a las 20 velas anteriores y extremos de máximo/mínimo de las últimas 50 velas cerradas.
- `SUBE` exige precio sobre EMA 200, RSI entre 50 y menos de 70 y volumen relativo >= 1. `BAJA` exige precio bajo EMA 200, RSI > 30 y <= 50 y volumen relativo >= 1. En otro caso, `ESPERAR`.
- El registro evalúa únicamente el cierre de la vela que abre exactamente cinco intervalos después de la vela de señal. Si no se puede recuperar esa vela exacta, la señal queda pendiente o no verificable y se excluye de efectividad.
- El avance de validación prerelease cuenta señales reales observadas y evaluadas hacia 30; no incluye datos de prueba, señales históricas importadas ni porcentajes no calculables. Completar la prueba exige mantener la aplicación conectada hasta reunir 30 resultados verificables.

## Publicación y servicios pendientes

El workflow `.github/workflows/pages.yml` despliega después de un push a `main`. Configura **Settings → Pages → Build and deployment → Source: GitHub Actions**.

La app pública no puede recibir webhooks de TradingView ni sincronizar historial entre dispositivos sin un backend persistente. El proveedor de backend aún debe seleccionarse y configurarse antes de habilitar esas funciones. La aplicación es informativa, no es asesoría financiera y no ejecuta órdenes.
