# AZIEL 3.6

Panel de análisis técnico de BTC/USDT, construido como sitio estático y preparado para GitHub Pages.

## Desarrollo local

Abre `index.html` desde un servidor estático local (por ejemplo, `python3 -m http.server 8000`) y visita `http://localhost:8000`. La aplicación obtiene ticker y velas en vivo de la API pública de Binance. Se requiere conexión a Internet para los datos y las dependencias CDN.

## Publicación en GitHub Pages

El workflow `.github/workflows/pages.yml` publica el contenido del repositorio al hacer push a `main`. En la configuración del repositorio, selecciona **Settings → Pages → Build and deployment → Source: GitHub Actions**. La URL se mostrará en el entorno `github-pages` al finalizar el despliegue.

## Qué calcula

- Velas de 1, 5 y 15 minutos, EMA 200, RSI de 14 periodos, volumen relativo a 20 velas y extremos de las últimas 50 velas cerradas.
- `SUBE` requiere cierre sobre EMA 200, RSI de 50 a menos de 70 y volumen superior al promedio. `BAJA` requiere cierre bajo EMA 200, RSI mayor de 30 y hasta 50 y volumen superior al promedio. Si no se cumplen todas las condiciones, muestra `ESPERAR`.
- Una posible reversión se señala cuando coinciden RSI extremo y una vela en dirección opuesta al movimiento extendido. No confirma una reversión.
- Las señales direccionales se guardan en el almacenamiento local del navegador y se evalúan contra el cierre de la quinta vela posterior. Aciertos y fallos solo se calculan para señales observadas por el dispositivo; no se importan resultados históricos ni se presentan porcentajes sin operaciones evaluadas.

## Integración y limitaciones

La fuente actual es la API pública de Binance, sin claves ni operaciones. La app solo ofrece información; no es asesoría financiera y no ejecuta órdenes. GitHub Pages es hosting estático y no puede recibir webhooks entrantes de TradingView; para esa integración hace falta un servicio backend. El registro de señales reside en el navegador actual y no se sincroniza entre dispositivos.
