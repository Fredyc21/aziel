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

## Supabase, TradingView e historial sincronizado

El proyecto incluye una migración con RLS y dos Edge Functions. `market-signal` valida la sesión, vuelve a calcular la señal con velas Coinbase en el servidor, guarda una sola señal por vela y liquida solo con la vela exacta de vencimiento. `tradingview-webhook` valida secretos individuales de alta entropía (solo se conserva su hash), guarda alertas idempotentes con propietario y devuelve a cada cuenta únicamente sus propios eventos. El historial sincronizado es privado por usuario autenticado; no se mezclan las cuentas ni se dan permisos directos para insertar o cambiar resultados.

Para activar la sincronización, crea un proyecto Supabase, habilita Email Auth y añade las variables públicas de repositorio `AZIEL_SUPABASE_URL` y `AZIEL_SUPABASE_ANON_KEY`. GitHub Actions las inyecta en el artefacto de Pages. Configura también en Supabase la URL publicada como Site URL y redirect permitido. La clave anon es pública y está restringida por RLS; nunca configures la service-role key en GitHub Pages ni en el navegador.

Con Supabase CLI vinculado al proyecto, aplica la migración con `supabase db push` y despliega `supabase/functions/market-signal` y `supabase/functions/tradingview-webhook`. Tras iniciar sesión en AZIEL, genera un secreto individual desde el panel de cuenta y colócalo en el mensaje JSON de TradingView junto a `{{ticker}}`, `{{interval}}`, `{{strategy.order.action}}`, `{{close}}` y `{{timenow}}`. El secreto se muestra una sola vez; si se pierde, rótalo desde la cuenta. Cada secreto queda asociado a una sola cuenta y los eventos no se comparten entre usuarios. No guardes el secreto en el repositorio. La recepción y sincronización no estarán activas hasta completar la configuración y desplegar las funciones.

## Publicación y validación pendiente

El workflow `.github/workflows/pages.yml` despliega después de un push a `main`. Configura **Settings → Pages → Build and deployment → Source: GitHub Actions**.

La verificación de conectividad de Coinbase desde Nueva York, el despliegue de Supabase y la validación con al menos 30 señales reales verificables siguen pendientes. Hasta entonces no se acredita un porcentaje de efectividad. La aplicación es informativa, no es asesoría financiera y no ejecuta órdenes.
