'use strict';

const { sanitizeBarcodeText } = require('./barcode');

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

/**
 * Mapa de caracteres españoles a CP858 (Euro + acentos + ñ + ¿¡),
 * que es la tabla más universal en impresoras térmicas de tickets en Europa/España.
 */
const CP858_MAP = {
  'Ç': 0x80, 'ü': 0x81, 'é': 0x82, 'â': 0x83, 'ä': 0x84, 'à': 0x85,
  'ç': 0x87, 'ê': 0x88, 'ë': 0x89, 'è': 0x8a, 'ï': 0x8b, 'î': 0x8c,
  'ì': 0x8d, 'Ä': 0x8e, 'É': 0x90, 'ô': 0x93, 'ö': 0x94, 'ò': 0x95,
  'û': 0x96, 'ù': 0x97, 'Ö': 0x99, 'Ü': 0x9a, 'á': 0xa0, 'í': 0xa1,
  'ó': 0xa2, 'ú': 0xa3, 'ñ': 0xa4, 'Ñ': 0xa5, 'ª': 0xa6, 'º': 0xa7,
  '¿': 0xa8, '¡': 0xad, 'Á': 0xb5, 'Í': 0xd6, 'Ó': 0xe0, 'Ú': 0xe9,
  '€': 0xd5
};

function encodeTextCP858(str) {
  const bytes = [];
  for (const ch of String(str || '')) {
    const code = ch.charCodeAt(0);
    if (code >= 0x20 && code <= 0x7e) {
      bytes.push(code);
    } else if (CP858_MAP[ch] !== undefined) {
      bytes.push(CP858_MAP[ch]);
    } else if (ch === '\n') {
      bytes.push(LF);
    } else {
      // Fallback: strip diacritics or emit '?'
      const fallback = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      if (fallback.length === 1 && fallback.charCodeAt(0) >= 0x20 && fallback.charCodeAt(0) <= 0x7e) {
        bytes.push(fallback.charCodeAt(0));
      } else {
        bytes.push(0x20);
      }
    }
  }
  return Buffer.from(bytes);
}

function wrapText(text, maxCols) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines = [];
  let line = '';
  for (const word of words) {
    if (!line) {
      if (word.length <= maxCols) {
        line = word;
      } else {
        for (let i = 0; i < word.length; i += maxCols) {
          lines.push(word.slice(i, i + maxCols));
        }
      }
    } else if (line.length + 1 + word.length <= maxCols) {
      line += ' ' + word;
    } else {
      lines.push(line);
      if (word.length <= maxCols) {
        line = word;
      } else {
        for (let i = 0; i < word.length; i += maxCols) {
          lines.push(word.slice(i, i + maxCols));
        }
        line = '';
      }
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Construye el buffer completo de comandos ESC/POS para impresora térmica 58mm u 80mm.
 */
function buildTicketEscPos(ticket, settings) {
  const printerCfg = settings.printer || {};
  const paperWidth = Number(printerCfg.paperWidth) === 58 ? 58 : 80;
  const cols = paperWidth === 58 ? 32 : 48;
  const sep = '-'.repeat(cols);
  const dblSep = '='.repeat(cols);

  const chunks = [];
  const push = (...arr) => chunks.push(Buffer.from(arr));
  const line = (txt = '') => {
    chunks.push(encodeTextCP858(txt));
    push(LF);
  };
  const align = (mode) => push(ESC, 0x61, mode); // 0=left, 1=center, 2=right
  const bold = (on) => push(ESC, 0x45, on ? 1 : 0);
  const size = (w, h) => push(GS, 0x21, ((w & 0x07) << 4) | (h & 0x07));

  // Reset printer + Select CP858 (table 19 on Epson/standard ESC/POS)
  push(ESC, 0x40);
  push(ESC, 0x74, 19);

  // Store header
  align(1);
  bold(true);
  size(1, 0); // double width if fits, else normal
  if ((settings.storeName || 'MI TIENDA LIVE').length > cols / 2) {
    size(0, 1); // double height
  }
  line((settings.storeName || 'MI TIENDA LIVE').toUpperCase());
  size(0, 0);
  bold(false);
  if (settings.storeSubtitle) {
    line(settings.storeSubtitle);
  }
  line(dblSep);

  // Ticket number & timestamp
  align(0);
  bold(true);
  const ticketNum = `#${String(ticket.orderNumber || 0).padStart(3, '0')}`;
  const timeStr = ticket.createdAtLocal || new Date().toLocaleString('es-ES');
  const spaces = Math.max(1, cols - ticketNum.length - timeStr.length);
  if (ticketNum.length + 1 + timeStr.length <= cols) {
    line(`${ticketNum}${' '.repeat(spaces)}${timeStr}`);
  } else {
    line(`PEDIDO ${ticketNum}`);
    line(timeStr);
  }
  bold(false);
  line(sep);

  // PRODUCT CODE (Big, centered, unmistakable)
  align(1);
  bold(true);
  const codeText = String(ticket.code || '').toUpperCase();
  if (codeText.length <= cols / 2) {
    size(1, 1); // 2x width, 2x height
  } else {
    size(0, 1); // 1x width, 2x height
  }
  line(codeText);
  size(0, 0);
  bold(false);

  // Product Name & Variant
  bold(true);
  for (const l of wrapText(ticket.productName || '', cols)) {
    line(l);
  }
  bold(false);

  const metaParts = [];
  if (ticket.variant) metaParts.push(ticket.variant);
  if (printerCfg.showPrice !== false && ticket.price) metaParts.push(ticket.price);
  if (metaParts.length > 0) {
    for (const l of wrapText(metaParts.join(' | '), cols)) {
      line(l);
    }
  }
  push(LF);

  // Native ESC/POS Code128 Barcode
  const barcodeData = sanitizeBarcodeText(codeText);
  const barcodeHeight = Math.max(36, Math.min(120, Number(printerCfg.barcodeHeight) || 64));
  // Auto module width so barcode fits 58mm or 80mm cleanly
  const moduleWidth = paperWidth === 58 ? (barcodeData.length > 10 ? 1 : 2) : (barcodeData.length > 16 ? 1 : 2);

  align(1);
  push(GS, 0x48, 2); // HRI below barcode
  push(GS, 0x66, 0); // Font A for HRI
  push(GS, 0x68, barcodeHeight); // Barcode height in dots
  push(GS, 0x77, moduleWidth); // Module width (1..6)

  const code128Payload = Buffer.from(`{B${barcodeData}`, 'ascii');
  push(GS, 0x6b, 73, code128Payload.length);
  chunks.push(code128Payload);
  push(LF);

  // Buyer section
  align(0);
  line(sep);
  bold(true);
  const userHandle = `@${String(ticket.username || 'cliente').replace(/^@/, '')}`;
  line(`TIKTOK: ${userHandle}`);
  bold(false);
  if (ticket.nickname && ticket.nickname.toLowerCase() !== String(ticket.username || '').toLowerCase()) {
    for (const l of wrapText(`Nombre: ${ticket.nickname}`, cols)) {
      line(l);
    }
  }
  if (printerCfg.showComment !== false && ticket.comment) {
    for (const l of wrapText(`Comentario: "${ticket.comment}"`, cols)) {
      line(l);
    }
  }
  line(dblSep);

  // Feed before cut
  push(LF, LF, LF);

  if (printerCfg.openDrawer) {
    push(ESC, 0x70, 0x00, 0x19, 0xfa);
  }

  if (printerCfg.cutPaper !== false) {
    push(GS, 0x56, 66, 3); // Partial cut with feed
  }

  return Buffer.concat(chunks);
}

module.exports = {
  buildTicketEscPos,
  wrapText,
  encodeTextCP858
};
