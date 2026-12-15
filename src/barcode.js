'use strict';

/**
 * Pure JavaScript Code 128 (Set B) barcode encoder.
 * Produces an authentic, scannable Code128 binary module string and SVG markup.
 */

const CODE128_PATTERNS = [
  '11011001100', '11001101100', '11001100110', '10010011000', '10010001100',
  '10001001100', '10011001000', '10011000100', '10001100100', '11001001000',
  '11001000100', '11000100100', '10110011100', '10011011100', '10011001110',
  '10111001100', '10011101100', '10011100110', '11001110010', '11001011100',
  '11001001110', '11011100100', '11001110100', '11101101110', '11101001100',
  '11100101100', '11100100110', '11101100100', '11100110100', '11100110010',
  '11011011000', '11011000110', '11000110110', '10100011000', '10001011000',
  '10001000110', '10110001000', '10001101000', '10001100010', '11010001000',
  '11000101000', '11000100010', '10110111000', '10110001110', '10001101110',
  '10111011000', '10111000110', '10001110110', '11101110110', '11010001110',
  '11000101110', '11011101000', '11011100010', '11011101110', '11101011000',
  '11101000110', '11100010110', '11101101000', '11101100010', '11100011010',
  '11101111010', '11001000010', '11110001010', '10100110000', '10100001100',
  '10010110000', '10010000110', '10000101100', '10000100110', '10110010000',
  '10110000100', '10011010000', '10011000010', '10000110100', '10000110010',
  '11000010010', '11001010000', '11110111010', '11000010100', '10001111010',
  '10100111100', '10010111100', '10010011110', '10111100100', '10011110100',
  '10011110010', '11110100100', '11110010100', '11110010010', '11011011110',
  '11011110110', '11110110110', '10101111000', '10100011110', '10001011110',
  '10111101000', '10111100010', '11110101000', '11110100010', '10111011110',
  '10111101110', '11101011110', '11110101110', '11010000100', '11010010000',
  '11010011100', '1100011101011'
];

const START_B = 104;
const STOP_CODE = 106;

function sanitizeBarcodeText(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '')
    .trim()
    .slice(0, 32) || 'SIN-CODIGO';
}

function encodeCode128B(rawText) {
  const text = sanitizeBarcodeText(rawText);
  const values = [START_B];
  let checksum = START_B;

  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i) - 32;
    const safeCode = code >= 0 && code <= 94 ? code : 0;
    values.push(safeCode);
    checksum += safeCode * (i + 1);
  }

  values.push(checksum % 103);
  values.push(STOP_CODE);

  const modules = values.map((v) => CODE128_PATTERNS[v]).join('');
  return { text, modules };
}

function renderCode128Svg(rawText, options = {}) {
  const { height = 56, barWidth = 2, quietZone = 10, showText = true } = options;
  const { text, modules } = encodeCode128B(rawText);
  const totalWidth = (modules.length + quietZone * 2) * barWidth;
  const textArea = showText ? 18 : 0;
  const totalHeight = height + textArea;

  let rects = '';
  let i = 0;
  while (i < modules.length) {
    if (modules[i] === '1') {
      let run = 1;
      while (i + run < modules.length && modules[i + run] === '1') {
        run++;
      }
      const x = (quietZone + i) * barWidth;
      const w = run * barWidth;
      rects += `<rect x="${x}" y="0" width="${w}" height="${height}" fill="#111"/>`;
      i += run;
    } else {
      i++;
    }
  }

  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const label = showText
    ? `<text x="${totalWidth / 2}" y="${height + 14}" text-anchor="middle" font-family="monospace" font-size="13" font-weight="700" fill="#111">${escaped}</text>`
    : '';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalWidth} ${totalHeight}" width="100%" height="${totalHeight}" preserveAspectRatio="xMidYMid meet"><rect width="100%" height="100%" fill="#fff"/>${rects}${label}</svg>`;
}

module.exports = {
  sanitizeBarcodeText,
  encodeCode128B,
  renderCode128Svg
};
