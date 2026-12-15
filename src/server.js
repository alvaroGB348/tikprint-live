'use strict';

const http = require('http');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer } = require('ws');
const { Store } = require('./store');
const { findBestMatch, CooldownTracker } = require('./matcher');
const { PrinterService } = require('./printer');
const { TikTokManager } = require('./tiktok');

const PORT = Number(process.env.PORT) || 3847;

function formatLocalTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function createApp(options = {}) {
  const store = options.store || new Store();
  const printer = options.printer || new PrinterService();
  const tiktok = options.tiktok || new TikTokManager();
  const cooldown = new CooldownTracker();

  const recentComments = [];
  const wsClients = new Set();

  function broadcast(type, payload) {
    const msg = JSON.stringify({ type, payload });
    for (const client of wsClients) {
      if (client.readyState === 1) {
        try {
          client.send(msg);
        } catch (_) {}
      }
    }
  }

  function pushCommentFeed(entry) {
    recentComments.unshift(entry);
    if (recentComments.length > 150) {
      recentComments.length = 150;
    }
    broadcast('comment', entry);
  }

  async function processIncomingComment(incoming) {
    const settings = store.getSettings();
    const products = store.getProducts();
    const match = findBestMatch(incoming.comment, products, {
      flexibleWordOrder: settings.flexibleWordOrder !== false,
      matchCodeDirectly: settings.matchCodeDirectly !== false,
      includeDisabled: false
    });

    const feedEntry = {
      id: incoming.id || `cmt-${crypto.randomUUID().slice(0, 8)}`,
      username: incoming.username || 'usuario',
      nickname: incoming.nickname || incoming.username || 'usuario',
      comment: incoming.comment,
      timestamp: incoming.timestamp || new Date().toISOString(),
      timeLocal: formatLocalTimestamp(new Date()),
      source: incoming.source || 'tiktok',
      matched: false,
      matchedCode: null,
      matchedKeyword: null,
      outcome: 'ignored', // 'printed' | 'simulated' | 'paused' | 'cooldown' | 'out_of_stock' | 'error' | 'ignored'
      note: ''
    };

    if (!match) {
      pushCommentFeed(feedEntry);
      return { comment: feedEntry, order: null };
    }

    const { product, matchedKeyword } = match;
    feedEntry.matched = true;
    feedEntry.matchedCode = product.code;
    feedEntry.matchedKeyword = matchedKeyword;

    // Check if auto-print is paused
    if (!settings.autoPrint) {
      feedEntry.outcome = 'paused';
      feedEntry.note = 'Impresión automática pausada';
      pushCommentFeed(feedEntry);
      return { comment: feedEntry, order: null };
    }

    // Check stock
    if (product.stock !== null && product.stock !== undefined && product.stock <= 0) {
      feedEntry.outcome = 'out_of_stock';
      feedEntry.note = `Sin stock para ${product.code}`;
      pushCommentFeed(feedEntry);
      broadcast('toast', { level: 'warn', message: `Sin stock: ${product.code} pedido por @${feedEntry.username}` });
      return { comment: feedEntry, order: null };
    }

    // Check anti-spam cooldown (only for live comments or when enabled)
    const cooldownSec = Number(settings.cooldownSeconds) || 0;
    if (!incoming.bypassCooldown && cooldown.isBlocked(feedEntry.username, product.id, cooldownSec)) {
      const rem = cooldown.remainingSeconds(feedEntry.username, product.id, cooldownSec);
      feedEntry.outcome = 'cooldown';
      feedEntry.note = `Anti-duplicado (${rem}s restantes)`;
      pushCommentFeed(feedEntry);
      return { comment: feedEntry, order: null };
    }

    cooldown.record(feedEntry.username, product.id);
    if (product.stock !== null && product.stock !== undefined) {
      store.decrementStock(product.id);
      broadcast('products', store.getProducts());
    }

    const now = new Date();
    const orderNumber = store.nextOrderNumber();
    const orderBase = {
      id: `ord-${crypto.randomUUID().slice(0, 8)}`,
      orderNumber,
      productId: product.id,
      code: product.code,
      productName: product.name,
      variant: product.variant || '',
      price: product.price || '',
      matchedKeyword,
      username: feedEntry.username,
      nickname: feedEntry.nickname,
      comment: feedEntry.comment,
      source: feedEntry.source,
      createdAt: now.toISOString(),
      createdAtLocal: formatLocalTimestamp(now),
      status: 'printing',
      printMode: settings.printer?.mode || 'simulation',
      error: ''
    };

    const preview = printer.buildPreview(orderBase, settings);
    const savedOrder = store.addOrder({ ...orderBase, barcodeSvg: preview.barcodeSvg });

    try {
      const result = await printer.enqueuePrint(orderBase, settings);
      const finalStatus = result.simulated ? 'simulated' : 'printed';
      const updated = store.updateOrder(savedOrder.id, {
        status: finalStatus,
        printMode: result.mode,
        error: ''
      });
      feedEntry.outcome = finalStatus;
      feedEntry.note = result.simulated
        ? `Ticket #${String(orderNumber).padStart(3, '0')} simulado (${product.code})`
        : `Ticket #${String(orderNumber).padStart(3, '0')} enviado a impresora (${product.code})`;
      pushCommentFeed(feedEntry);
      broadcast('order', { order: updated, preview: result.preview });
      return { comment: feedEntry, order: updated, preview: result.preview };
    } catch (err) {
      const updated = store.updateOrder(savedOrder.id, {
        status: 'error',
        error: err.message
      });
      feedEntry.outcome = 'error';
      feedEntry.note = `Error al imprimir: ${err.message}`;
      pushCommentFeed(feedEntry);
      broadcast('order', { order: updated, preview });
      broadcast('toast', { level: 'error', message: `Error imprimiendo #${orderNumber}: ${err.message}` });
      return { comment: feedEntry, order: updated, preview };
    }
  }

  tiktok.on('status', (st) => broadcast('tiktok_status', st));
  tiktok.on('comment', (cmt) => {
    processIncomingComment(cmt).catch((err) => {
      console.error('[Server] Error procesando comentario:', err);
    });
  });

  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  // --- API Routes ---

  app.get('/api/state', (req, res) => {
    const settings = store.getSettings();
    const products = store.getProducts();
    const orders = store.getOrders();
    const latestOrder = orders[0] || null;
    const latestPreview = latestOrder ? printer.buildPreview(latestOrder, settings) : null;
    res.json({
      settings,
      products,
      orders,
      recentComments,
      tiktok: tiktok.getStatus(),
      latestPreview
    });
  });

  app.put('/api/settings', (req, res) => {
    try {
      const updated = store.updateSettings(req.body || {});
      broadcast('settings', updated);
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/printers', async (req, res) => {
    try {
      const printers = await printer.listWindowsPrinters();
      res.json({ printers });
    } catch (err) {
      res.status(500).json({ error: err.message, printers: [] });
    }
  });

  app.post('/api/printers/test', async (req, res) => {
    try {
      const settings = store.getSettings();
      const sampleProduct = store.getProducts().find((p) => p.enabled) || store.getProducts()[0];
      const testTicket = {
        id: 'test-ticket',
        orderNumber: 0,
        code: sampleProduct?.code || 'ZAP-NEG-39',
        productName: sampleProduct?.name || 'Zapato Negro (PRUEBA)',
        variant: sampleProduct?.variant || 'Talla 39',
        price: sampleProduct?.price || '29.90 €',
        username: 'cliente_prueba',
        nickname: 'Prueba de Impresora',
        comment: 'zapato negro 39',
        createdAt: new Date().toISOString(),
        createdAtLocal: formatLocalTimestamp(new Date())
      };
      const result = await printer.enqueuePrint(testTicket, settings);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // Products
  app.get('/api/products', (req, res) => {
    res.json(store.getProducts());
  });

  app.post('/api/products', (req, res) => {
    try {
      const created = store.addProduct(req.body || {});
      broadcast('products', store.getProducts());
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/products/bulk', (req, res) => {
    try {
      const created = store.addBulkVariants(req.body || {});
      broadcast('products', store.getProducts());
      res.status(201).json({ count: created.length, products: created });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/products/toggle-all', (req, res) => {
    try {
      const enabled = Boolean(req.body?.enabled);
      const products = store.setAllProductsEnabled(enabled);
      broadcast('products', products);
      res.json(products);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.post('/api/products/import-csv', (req, res) => {
    try {
      const imported = store.importProductsCsv(req.body?.csv || '');
      broadcast('products', store.getProducts());
      res.json({ count: imported.length, products: store.getProducts() });
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.get('/api/products/export-csv', (req, res) => {
    const csv = store.exportProductsCsv();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="catalogo-tikprint.csv"');
    res.send(csv);
  });

  app.put('/api/products/:id', (req, res) => {
    try {
      const updated = store.updateProduct(req.params.id, req.body || {});
      broadcast('products', store.getProducts());
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err.message });
    }
  });

  app.delete('/api/products/:id', (req, res) => {
    const deleted = store.deleteProduct(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Producto no encontrado.' });
    broadcast('products', store.getProducts());
    res.json({ ok: true });
  });

  // Orders & history
  app.get('/api/orders', (req, res) => {
    res.json(store.getOrders());
  });

  app.get('/api/orders/export-csv', (req, res) => {
    const csv = store.exportOrdersCsv();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="pedidos-tiktok-live.csv"');
    res.send(csv);
  });

  app.post('/api/orders/:id/reprint', async (req, res) => {
    const order = store.getOrderById(req.params.id);
    if (!order) return res.status(404).json({ error: 'Pedido no encontrado.' });
    const settings = store.getSettings();
    try {
      const result = await printer.enqueuePrint(order, settings);
      const updated = store.updateOrder(order.id, {
        status: result.simulated ? 'simulated' : 'printed',
        error: ''
      });
      broadcast('order', { order: updated, preview: result.preview, isReprint: true });
      res.json({ ok: true, order: updated, preview: result.preview });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.delete('/api/orders', (req, res) => {
    store.clearOrders();
    cooldown.clear();
    broadcast('orders_cleared', {});
    res.json({ ok: true });
  });

  // TikTok Live connection
  app.post('/api/tiktok/connect', async (req, res) => {
    try {
      const settings = store.getSettings();
      const username = req.body?.username || settings.tiktokUsername;
      if (req.body?.username) {
        store.updateSettings({ tiktokUsername: req.body.username });
        broadcast('settings', store.getSettings());
      }
      const st = await tiktok.connect(username, {
        signApiKey: settings.signApiKey,
        autoReconnect: settings.autoReconnect
      });
      res.json(st);
    } catch (err) {
      res.status(400).json({ error: err.message, status: tiktok.getStatus() });
    }
  });

  app.post('/api/tiktok/disconnect', async (req, res) => {
    await tiktok.disconnect();
    res.json(tiktok.getStatus());
  });

  // Comment Simulator (runs the exact live pipeline)
  app.post('/api/simulate-comment', async (req, res) => {
    try {
      const username = String(req.body?.username || 'maria_compras').trim().replace(/^@/, '') || 'maria_compras';
      const comment = String(req.body?.comment || '').trim();
      const bypassCooldown = Boolean(req.body?.bypassCooldown);
      if (!comment) {
        return res.status(400).json({ error: 'Escribe un comentario para probar (ej. "zapato negro 39").' });
      }
      const result = await processIncomingComment({
        username,
        nickname: req.body?.nickname || username,
        comment,
        source: 'simulator',
        bypassCooldown
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server });

  wss.on('connection', (ws) => {
    wsClients.add(ws);
    ws.on('close', () => wsClients.delete(ws));
  });

  return { app, server, wss, store, printer, tiktok, processIncomingComment };
}

if (require.main === module) {
  const { server } = createApp();
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`\n==================================================`);
    console.log(`  TikPrint Live iniciado en http://localhost:${PORT}`);
    console.log(`==================================================\n`);
  });
}

module.exports = { createApp };
