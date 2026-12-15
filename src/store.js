'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');

const DEFAULT_SETTINGS = {
  storeName: 'MI TIENDA LIVE',
  storeSubtitle: 'Pedido TikTok Live',
  tiktokUsername: '',
  signApiKey: '',
  autoPrint: true,
  autoReconnect: true,
  cooldownSeconds: 60,
  matchCodeDirectly: true,
  flexibleWordOrder: true,
  playSound: true,
  printer: {
    mode: 'simulation', // 'windows-raw' | 'windows-gdi' | 'network' | 'simulation'
    printerName: '',
    paperWidth: 80, // 58 | 80
    networkHost: '192.168.1.100',
    networkPort: 9100,
    cutPaper: true,
    openDrawer: false,
    copies: 1,
    showComment: true,
    showPrice: true,
    barcodeHeight: 64
  }
};

const SAMPLE_PRODUCTS = [
  {
    id: 'prod-sample-1',
    code: 'ZAP-NEG-39',
    name: 'Zapato Negro',
    variant: 'Talla 39',
    price: '29.90 €',
    keywords: ['zapato negro 39', 'negro 39'],
    stock: 10,
    enabled: true,
    createdAt: new Date().toISOString()
  },
  {
    id: 'prod-sample-2',
    code: 'ZAP-NEG-40',
    name: 'Zapato Negro',
    variant: 'Talla 40',
    price: '29.90 €',
    keywords: ['zapato negro 40', 'negro 40'],
    stock: 8,
    enabled: true,
    createdAt: new Date().toISOString()
  },
  {
    id: 'prod-sample-3',
    code: 'BOL-MAR-01',
    name: 'Bolso Piel Marrón',
    variant: 'Única',
    price: '34.50 €',
    keywords: ['bolso marron', 'bolso piel marron'],
    stock: 5,
    enabled: false,
    createdAt: new Date().toISOString()
  }
];

function deepMerge(target, source) {
  const out = { ...target };
  if (!source || typeof source !== 'object') return out;
  for (const key of Object.keys(source)) {
    const val = source[key];
    if (val && typeof val === 'object' && !Array.isArray(val) && target[key] && typeof target[key] === 'object') {
      out[key] = deepMerge(target[key], val);
    } else if (val !== undefined) {
      out[key] = val;
    }
  }
  return out;
}

class Store {
  constructor(dbPath = DB_PATH) {
    this.dbPath = dbPath;
    this.state = {
      settings: deepMerge({}, DEFAULT_SETTINGS),
      products: [],
      orders: [],
      orderCounter: 0
    };
    this.load();
  }

  load() {
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    if (!fs.existsSync(this.dbPath)) {
      this.state = {
        settings: deepMerge({}, DEFAULT_SETTINGS),
        products: SAMPLE_PRODUCTS.map((p) => ({ ...p, keywords: [...p.keywords] })),
        orders: [],
        orderCounter: 0
      };
      this.save();
      return;
    }
    try {
      const raw = fs.readFileSync(this.dbPath, 'utf8');
      const parsed = JSON.parse(raw);
      this.state = {
        settings: deepMerge(DEFAULT_SETTINGS, parsed.settings || {}),
        products: Array.isArray(parsed.products) ? parsed.products : [],
        orders: Array.isArray(parsed.orders) ? parsed.orders : [],
        orderCounter: Number.isInteger(parsed.orderCounter) ? parsed.orderCounter : 0
      };
    } catch (err) {
      console.error('[Store] Error leyendo db.json, restaurando valores por defecto:', err.message);
      this.state = {
        settings: deepMerge({}, DEFAULT_SETTINGS),
        products: SAMPLE_PRODUCTS.map((p) => ({ ...p, keywords: [...p.keywords] })),
        orders: [],
        orderCounter: 0
      };
      this.save();
    }
  }

  save() {
    const dir = path.dirname(this.dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${this.dbPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.dbPath);
  }

  getSettings() {
    return this.state.settings;
  }

  updateSettings(patch) {
    this.state.settings = deepMerge(this.state.settings, patch);
    this.save();
    return this.state.settings;
  }

  getProducts() {
    return this.state.products;
  }

  getProductById(id) {
    return this.state.products.find((p) => p.id === id) || null;
  }

  sanitizeProductInput(input, existing = null) {
    const code = String(input.code ?? existing?.code ?? '').trim().toUpperCase();
    const name = String(input.name ?? existing?.name ?? '').trim();
    const variant = String(input.variant ?? existing?.variant ?? '').trim();
    const price = String(input.price ?? existing?.price ?? '').trim();

    let keywords = existing?.keywords || [];
    if (input.keywords !== undefined) {
      if (Array.isArray(input.keywords)) {
        keywords = input.keywords.map((k) => String(k).trim()).filter(Boolean);
      } else {
        keywords = String(input.keywords)
          .split(/[,;\n]+/)
          .map((k) => k.trim())
          .filter(Boolean);
      }
    }

    let stock = existing ? existing.stock : null;
    if (input.stock !== undefined) {
      if (input.stock === '' || input.stock === null) {
        stock = null;
      } else {
        const parsed = Number(input.stock);
        stock = Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : null;
      }
    }

    const enabled = input.enabled !== undefined ? Boolean(input.enabled) : (existing ? existing.enabled : true);

    return { code, name, variant, price, keywords, stock, enabled };
  }

  addProduct(input) {
    const data = this.sanitizeProductInput(input);
    if (!data.code) throw new Error('El código del producto es obligatorio.');
    if (!data.name) throw new Error('El nombre del producto es obligatorio.');
    if (data.keywords.length === 0) {
      data.keywords = [[data.name, data.variant].filter(Boolean).join(' ').toLowerCase()];
    }

    const product = {
      id: `prod-${crypto.randomUUID().slice(0, 8)}`,
      ...data,
      createdAt: new Date().toISOString()
    };
    this.state.products.unshift(product);
    this.save();
    return product;
  }

  addBulkVariants({ baseCode, name, price, variants, stock, enabled = true, extraKeywords = '' }) {
    const cleanBase = String(baseCode || '').trim().toUpperCase();
    const cleanName = String(name || '').trim();
    if (!cleanBase || !cleanName) {
      throw new Error('Código base y nombre son obligatorios.');
    }
    const variantList = String(variants || '')
      .split(/[,;\n]+/)
      .map((v) => v.trim())
      .filter(Boolean);
    if (variantList.length === 0) {
      throw new Error('Introduce al menos una talla o variante (ej. 37, 38, 39, 40).');
    }

    const extraList = String(extraKeywords || '')
      .split(/[,;\n]+/)
      .map((k) => k.trim())
      .filter(Boolean);

    const created = [];
    for (const v of variantList) {
      const safeSuffix = v
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '')
        .toUpperCase();
      const code = `${cleanBase}-${safeSuffix || v.toUpperCase()}`;
      const kwSet = new Set([`${cleanName.toLowerCase()} ${v.toLowerCase()}`]);
      for (const extra of extraList) {
        kwSet.add(`${extra.toLowerCase()} ${v.toLowerCase()}`);
      }
      const product = this.addProduct({
        code,
        name: cleanName,
        variant: v,
        price: price || '',
        keywords: Array.from(kwSet),
        stock: stock === '' || stock === undefined ? null : stock,
        enabled
      });
      created.push(product);
    }
    return created;
  }

  updateProduct(id, patch) {
    const idx = this.state.products.findIndex((p) => p.id === id);
    if (idx === -1) throw new Error('Producto no encontrado.');
    const existing = this.state.products[idx];
    const data = this.sanitizeProductInput(patch, existing);
    if (!data.code) throw new Error('El código del producto es obligatorio.');
    if (!data.name) throw new Error('El nombre del producto es obligatorio.');
    this.state.products[idx] = {
      ...existing,
      ...data,
      updatedAt: new Date().toISOString()
    };
    this.save();
    return this.state.products[idx];
  }

  deleteProduct(id) {
    const idx = this.state.products.findIndex((p) => p.id === id);
    if (idx === -1) return false;
    this.state.products.splice(idx, 1);
    this.save();
    return true;
  }

  setAllProductsEnabled(enabled) {
    for (const p of this.state.products) {
      p.enabled = Boolean(enabled);
    }
    this.save();
    return this.state.products;
  }

  decrementStock(productId) {
    const product = this.getProductById(productId);
    if (!product) return null;
    if (product.stock === null || product.stock === undefined) return product;
    if (product.stock > 0) {
      product.stock -= 1;
      this.save();
    }
    return product;
  }

  nextOrderNumber() {
    this.state.orderCounter += 1;
    this.save();
    return this.state.orderCounter;
  }

  addOrder(order) {
    this.state.orders.unshift(order);
    if (this.state.orders.length > 500) {
      this.state.orders = this.state.orders.slice(0, 500);
    }
    this.save();
    return order;
  }

  updateOrder(id, patch) {
    const idx = this.state.orders.findIndex((o) => o.id === id);
    if (idx === -1) return null;
    this.state.orders[idx] = { ...this.state.orders[idx], ...patch };
    this.save();
    return this.state.orders[idx];
  }

  getOrders() {
    return this.state.orders;
  }

  getOrderById(id) {
    return this.state.orders.find((o) => o.id === id) || null;
  }

  clearOrders() {
    this.state.orders = [];
    this.state.orderCounter = 0;
    this.save();
  }

  importProductsCsv(csvText) {
    const lines = String(csvText || '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) throw new Error('El archivo CSV está vacío.');

    const delimiter = lines[0].includes(';') ? ';' : ',';
    const parseLine = (line) => {
      const cells = [];
      let current = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') {
            current += '"';
            i++;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (ch === delimiter && !inQuotes) {
          cells.push(current.trim());
          current = '';
        } else {
          current += ch;
        }
      }
      cells.push(current.trim());
      return cells;
    };

    const firstRow = parseLine(lines[0]).map((c) => c.toLowerCase());
    const hasHeader =
      firstRow.some((c) => c.includes('codigo') || c.includes('código') || c === 'code') &&
      firstRow.some((c) => c.includes('nombre') || c === 'name');

    const startIndex = hasHeader ? 1 : 0;
    const imported = [];

    for (let i = startIndex; i < lines.length; i++) {
      const cols = parseLine(lines[i]);
      if (cols.length < 2) continue;
      const [code, name, variant = '', price = '', keywordsRaw = '', stockRaw = '', enabledRaw = 'si'] = cols;
      if (!code || !name) continue;
      const keywords = keywordsRaw
        ? keywordsRaw.split('|').map((k) => k.trim()).filter(Boolean)
        : [[name, variant].filter(Boolean).join(' ').toLowerCase()];
      const enabled = !['no', 'false', '0', 'off'].includes(String(enabledRaw).trim().toLowerCase());
      const stock = stockRaw === '' || stockRaw.toLowerCase() === 'ilimitado' ? null : Number(stockRaw);

      const existing = this.state.products.find((p) => p.code.toUpperCase() === code.trim().toUpperCase());
      if (existing) {
        imported.push(this.updateProduct(existing.id, { code, name, variant, price, keywords, stock, enabled }));
      } else {
        imported.push(this.addProduct({ code, name, variant, price, keywords, stock, enabled }));
      }
    }

    return imported;
  }

  exportProductsCsv() {
    const header = 'codigo;nombre;variante;precio;palabras_clave;stock;activo';
    const escapeCell = (val) => {
      const s = String(val ?? '');
      if (s.includes(';') || s.includes('"') || s.includes('\n')) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    };
    const rows = this.state.products.map((p) =>
      [
        p.code,
        p.name,
        p.variant || '',
        p.price || '',
        (p.keywords || []).join(' | '),
        p.stock === null || p.stock === undefined ? '' : p.stock,
        p.enabled ? 'si' : 'no'
      ]
        .map(escapeCell)
        .join(';')
    );
    return '\uFEFF' + [header, ...rows].join('\r\n');
  }

  exportOrdersCsv() {
    const header = 'ticket;fecha_hora;usuario_tiktok;apodo;codigo;producto;variante;precio;comentario;estado';
    const escapeCell = (val) => {
      const s = String(val ?? '');
      if (s.includes(';') || s.includes('"') || s.includes('\n')) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    };
    const rows = this.state.orders.map((o) =>
      [
        `#${String(o.orderNumber).padStart(3, '0')}`,
        o.createdAtLocal || o.createdAt,
        `@${o.username}`,
        o.nickname || '',
        o.code,
        o.productName,
        o.variant || '',
        o.price || '',
        o.comment,
        o.status
      ]
        .map(escapeCell)
        .join(';')
    );
    return '\uFEFF' + [header, ...rows].join('\r\n');
  }
}

module.exports = { Store, DEFAULT_SETTINGS };
