# TikPrint Live — Impresión Automática para TikTok Live

Aplicación local para tiendas que venden por **TikTok Live** y necesitan imprimir automáticamente un ticket térmico (**58 mm u 80 mm**) con **texto legible + código de barras Code128** cada vez que un cliente comenta un producto válido (por ejemplo: `"zapato negro 39"`).

## Cómo abrir la aplicación

Haz doble clic en **[Iniciar_TikTok_Impresora.bat](Iniciar_TikTok_Impresora.bat)**.
Se iniciará el servidor local y se abrirá automáticamente la aplicación en tu navegador en `http://localhost:3847`.

## Primeros pasos

1. **Configura tus códigos imprimibles** (pestaña **Códigos Imprimibles**):
   - Añade productos uno a uno (`+ Nuevo código`) o crea todas las tallas a la vez (`+ Varias tallas`, ej. `ZAP-NEG` + `36, 37, 38, 39, 40`).
   - Usa el interruptor **Imprimir (ON/OFF)** en cada fila para decidir exactamente qué códigos están activos para imprimirse en el directo actual.
   - Opcionalmente puedes indicar stock disponible (cuando llega a 0 deja de imprimir automáticamente) e importar/exportar desde Excel (`.csv`).

2. **Configura tu impresora térmica** (pestaña **Impresora y Ajustes**):
   - **Térmica Windows (ESC/POS)** *(Recomendado)*: Envía comandos ESC/POS nativos con código de barras Code128 y corte automático a tu impresora USB/Bluetooth/Red instalada en Windows.
   - **Windows Universal (Gráfico / PDF)**: Dibuja el ticket usando el driver gráfico de Windows (compatible con cualquier impresora y útil para pruebas con *Microsoft Print to PDF*).
   - **Impresora de Red (IP / 9100)**: Envío directo ESC/POS por Ethernet/WiFi.
   - **Modo Simulación**: Muestra la vista previa exacta del ticket en pantalla sin gastar papel.
   - Elige **80 mm** o **58 mm**, pulsa **Detectar impresoras**, selecciona tu térmica y pulsa **Imprimir ticket de prueba**.

3. **Conecta tu directo de TikTok** (barra superior):
   - Inicia tu LIVE en TikTok, escribe tu `@usuario` arriba y pulsa **Conectar Directo**.
   - También puedes ensayar en cualquier momento usando la barra de **Prueba rápida** del panel principal escribiendo `zapato negro 39`.

## Estructura del proyecto

- `Iniciar_TikTok_Impresora.bat` — Lanzador rápido de doble clic en Windows.
- `src/server.js` — Servidor Express + WebSocket y flujo de detección/impresión.
- `src/tiktok.js` — Conexión al chat en vivo de TikTok (`tiktok-live-connector`).
- `src/matcher.js` — Motor inteligente de coincidencia de comentarios (ignora tildes/mayúsculas, evita falsos positivos y aplica filtro anti-duplicados).
- `src/escpos.js` — Generador de tickets ESC/POS 58mm/80mm con código de barras Code128 nativo.
- `src/barcode.js` — Codificador Code128-B puro en JavaScript para vista previa SVG y modo gráfico.
- `src/printer.js` + `scripts/win-print.ps1` — Cola secuencial de impresión y soporte nativo Windows Spooler RAW / GDI / TCP 9100.
- `src/store.js` — Almacenamiento persistente en `data/db.json` e importación/exportación CSV.
- `public/` — Interfaz web de control para la tienda.
