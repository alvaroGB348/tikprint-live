'use strict';

/**
 * Normaliza un texto español para comparación robusta:
 * - minúsculas
 * - elimina tildes y diéresis (incluyendo ñ -> n para evitar errores de teclado)
 * - sustituye puntuación/emojis por espacios
 * - colapsa espacios múltiples
 */
function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function tokenize(text) {
  const norm = normalizeText(text);
  return norm ? norm.split(' ') : [];
}

/**
 * Comprueba si una palabra clave coincide con un comentario.
 * - Si flexibleWordOrder=true: todas las palabras de la clave deben aparecer como tokens completos en el comentario (en cualquier orden).
 *   Ej: clave "zapato negro 39" coincide con "Quiero el zapato negro talla 39!" y con "39 zapato negro", pero NO con "zapato negro 390".
 * - Si flexibleWordOrder=false: la secuencia de palabras exacta debe aparecer como subsecuencia contigua de tokens.
 */
function keywordMatchesComment(commentTokens, commentNormalized, keyword, flexibleWordOrder = true) {
  const kwNorm = normalizeText(keyword);
  if (!kwNorm) return null;
  const kwTokens = kwNorm.split(' ');

  if (flexibleWordOrder) {
    const tokenSet = new Set(commentTokens);
    for (const tk of kwTokens) {
      if (!tokenSet.has(tk)) return null;
    }
    return {
      matchedKeyword: keyword,
      tokenCount: kwTokens.length,
      charLength: kwNorm.length
    };
  }

  // Exact contiguous token phrase match
  const paddedComment = ` ${commentNormalized} `;
  const paddedKw = ` ${kwNorm} `;
  if (paddedComment.includes(paddedKw)) {
    return {
      matchedKeyword: keyword,
      tokenCount: kwTokens.length,
      charLength: kwNorm.length
    };
  }
  return null;
}

/**
 * Busca el mejor producto activo que coincida con un comentario.
 * Prioriza:
 * 1) Mayor número de palabras coincidentes (más específico, ej. "zapato negro 39" gana sobre "zapato negro")
 * 2) Mayor longitud de texto coincidente
 */
function findBestMatch(comment, products, options = {}) {
  const {
    flexibleWordOrder = true,
    matchCodeDirectly = true,
    includeDisabled = false
  } = options;

  const commentNormalized = normalizeText(comment);
  if (!commentNormalized) return null;
  const commentTokens = commentNormalized.split(' ');

  let best = null;

  for (const product of products) {
    if (!includeDisabled && !product.enabled) continue;

    const candidates = Array.isArray(product.keywords) ? [...product.keywords] : [];
    if (matchCodeDirectly && product.code) {
      candidates.push(product.code);
    }

    for (const kw of candidates) {
      const m = keywordMatchesComment(commentTokens, commentNormalized, kw, flexibleWordOrder);
      if (!m) continue;

      const score = m.tokenCount * 1000 + m.charLength;
      if (!best || score > best.score) {
        best = {
          product,
          matchedKeyword: m.matchedKeyword,
          score
        };
      }
    }
  }

  return best;
}

/**
 * Control anti-spam por (usuario + producto) para evitar que alguien
 * que repita el mismo comentario 5 veces seguidas imprima 5 tickets.
 */
class CooldownTracker {
  constructor() {
    this.map = new Map();
  }

  isBlocked(username, productId, cooldownSeconds) {
    if (!cooldownSeconds || cooldownSeconds <= 0) return false;
    const key = `${String(username || '').toLowerCase()}::${productId}`;
    const lastTs = this.map.get(key);
    if (!lastTs) return false;
    const elapsed = (Date.now() - lastTs) / 1000;
    return elapsed < cooldownSeconds;
  }

  remainingSeconds(username, productId, cooldownSeconds) {
    if (!cooldownSeconds || cooldownSeconds <= 0) return 0;
    const key = `${String(username || '').toLowerCase()}::${productId}`;
    const lastTs = this.map.get(key);
    if (!lastTs) return 0;
    const rem = cooldownSeconds - (Date.now() - lastTs) / 1000;
    return rem > 0 ? Math.ceil(rem) : 0;
  }

  record(username, productId) {
    const key = `${String(username || '').toLowerCase()}::${productId}`;
    this.map.set(key, Date.now());
  }

  clear() {
    this.map.clear();
  }
}

module.exports = {
  normalizeText,
  tokenize,
  keywordMatchesComment,
  findBestMatch,
  CooldownTracker
};
