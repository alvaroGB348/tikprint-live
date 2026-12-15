'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const { Store } = require('../src/store');
const { findBestMatch, CooldownTracker, normalizeText } = require('../src/matcher');
const { encodeCode128B, renderCode128Svg } = require('../src/barcode');
const { buildTicketEscPos } = require('../src/escpos');
const { createApp } = require('../src/server');

function httpRequest(port, method, urlPath, body = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: payload
          ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
          : {}
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, json: JSON.parse(data), raw: data });
          } catch (_) {
            resolve({ status: res.statusCode, json: null, raw: data });
          }
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function runTests() {
  console.log('1. Probando normalización y motor de coincidencias...');
  assert.strictEqual(normalizeText('¡Zapato  Negro, 39!'), 'zapato negro 39');
  assert.strictEqual(normalizeText('Bolso Marrón Niña'), 'bolso marron nina');

  const sampleProducts = [
    { id: '1', code: 'ZAP-NEG', name: 'Zapato Negro', keywords: ['zapato negro'], enabled: true },
    { id: '2', code: 'ZAP-NEG-39', name: 'Zapato Negro 39', keywords: ['zapato negro 39', 'negro 39'], enabled: true },
    { id: '3', code: 'BOL-MAR-01', name: 'Bolso Marrón', keywords: ['bolso marron'], enabled: false }
  ];

  // Exact/natural comment match -> must pick more specific ZAP-NEG-39 over ZAP-NEG
  const m1 = findBestMatch('Hola quiero un zapato negro 39 porfa!!', sampleProducts);
  assert.strictEqual(m1.product.code, 'ZAP-NEG-39');

  // Flexible word order
  const m2 = findBestMatch('me pido el 39 zapato negro', sampleProducts, { flexibleWordOrder: true });
  assert.strictEqual(m2.product.code, 'ZAP-NEG-39');

  // No false positive on 390
  const m3 = findBestMatch('zapato negro 390', sampleProducts);
  assert.strictEqual(m3.product.code, 'ZAP-NEG');

  // Disabled product must NOT match
  const m4 = findBestMatch('quiero bolso marrón', sampleProducts);
  assert.strictEqual(m4, null);

  // Direct code match
  const m5 = findBestMatch('Quiero ZAP-NEG-39', sampleProducts, { matchCodeDirectly: true });
  assert.strictEqual(m5.product.code, 'ZAP-NEG-39');

  // Cooldown tracker
  const cd = new CooldownTracker();
  assert.strictEqual(cd.isBlocked('ana', '2', 60), false);
  cd.record('ana', '2');
  assert.strictEqual(cd.isBlocked('ANA', '2', 60), true);
  assert.strictEqual(cd.isBlocked('pedro', '2', 60), false);
  console.log('   OK');

  console.log('2. Probando generador de código de barras Code128-B...');
  const bc = encodeCode128B('ZAP-NEG-39');
  assert.strictEqual(bc.text, 'ZAP-NEG-39');
  assert.ok(bc.modules.startsWith('11010010000'), 'Debe empezar con patrón Start B');
  assert.ok(bc.modules.endsWith('1100011101011'), 'Debe terminar con patrón Stop');
  const svg = renderCode128Svg('ZAP-NEG-39');
  assert.ok(svg.includes('<svg') && svg.includes('ZAP-NEG-39'));
  console.log('   OK');

  console.log('3. Probando generador ESC/POS (58mm y 80mm)...');
  const testTicket = {
    orderNumber: 7,
    code: 'ZAP-NEG-39',
    productName: 'Zapato Negro',
    variant: 'Talla 39',
    price: '29.90 €',
    username: 'maria_live',
    nickname: 'María',
    comment: 'quiero zapato negro 39!',
    createdAtLocal: '14/12/2026 18:45:00'
  };
  const buf80 = buildTicketEscPos(testTicket, {
    storeName: 'TIENDA ESPAÑA',
    storeSubtitle: 'Pedido TikTok Live',
    printer: { paperWidth: 80, cutPaper: true, showComment: true, showPrice: true }
  });
  const buf58 = buildTicketEscPos(testTicket, {
    storeName: 'TIENDA ESPAÑA',
    printer: { paperWidth: 58, cutPaper: true }
  });
  assert.ok(Buffer.isBuffer(buf80) && buf80.length > 100);
  assert.ok(Buffer.isBuffer(buf58) && buf58.length > 100);
  // Check ESC @ init, GS k 73 Code128, and GS V cut bytes
  assert.strictEqual(buf80[0], 0x1b);
  assert.strictEqual(buf80[1], 0x40);
  assert.ok(buf80.includes(Buffer.from([0x1d, 0x6b, 73])), 'Debe contener comando nativo Code128 ESC/POS');
  assert.ok(buf80.includes(Buffer.from([0x1d, 0x56, 66, 3])), 'Debe contener comando de corte de papel');
  assert.ok(buf80.includes(Buffer.from('{BZAP-NEG-39', 'ascii')), 'Debe incluir carga Code128-B');
  console.log('   OK');

  console.log('4. Probando Store (tallas en bloque + CSV)...');
  const tmpDb = path.join(os.tmpdir(), `tikprint-test-${Date.now()}.json`);
  const store = new Store(tmpDb);
  const created = store.addBulkVariants({
    baseCode: 'BOTA-MAR',
    name: 'Bota Marrón',
    price: '45.00 €',
    variants: '37, 38, 39',
    extraKeywords: 'bota',
    stock: 2
  });
  assert.strictEqual(created.length, 3);
  assert.strictEqual(created[2].code, 'BOTA-MAR-39');
  assert.ok(created[2].keywords.includes('bota marrón 39'));
  assert.ok(created[2].keywords.includes('bota 39'));

  const csvOut = store.exportProductsCsv();
  assert.ok(csvOut.includes('BOTA-MAR-39'));
  const reimported = store.importProductsCsv(csvOut);
  assert.ok(reimported.length >= 3);
  console.log('   OK');

  console.log('5. Probando servidor HTTP + flujo completo de comentario simulado...');
  const { server } = createApp({ store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const stateRes = await httpRequest(port, 'GET', '/api/state');
    assert.strictEqual(stateRes.status, 200);
    assert.strictEqual(stateRes.json.settings.autoPrint, true);

    // 1st valid comment -> must simulate print & decrement stock (2 -> 1)
    const sim1 = await httpRequest(port, 'POST', '/api/simulate-comment', {
      username: 'elena_tk',
      comment: 'Quiero una bota marron 39 por favor'
    });
    assert.strictEqual(sim1.status, 200);
    assert.strictEqual(sim1.json.order.code, 'BOTA-MAR-39');
    assert.strictEqual(sim1.json.order.status, 'simulated');
    assert.ok(sim1.json.preview.barcodeSvg.includes('<svg'));

    // 2nd identical comment from same user -> must be blocked by cooldown
    const sim2 = await httpRequest(port, 'POST', '/api/simulate-comment', {
      username: 'elena_tk',
      comment: 'bota marron 39'
    });
    assert.strictEqual(sim2.status, 200);
    assert.strictEqual(sim2.json.order, null);
    assert.strictEqual(sim2.json.comment.outcome, 'cooldown');

    // Different user buys last unit -> stock 1 -> 0
    const sim3 = await httpRequest(port, 'POST', '/api/simulate-comment', {
      username: 'carlos_tk',
      comment: 'bota 39'
    });
    assert.strictEqual(sim3.status, 200);
    assert.strictEqual(sim3.json.order.code, 'BOTA-MAR-39');

    // 3rd user tries when stock is 0 -> out_of_stock
    const sim4 = await httpRequest(port, 'POST', '/api/simulate-comment', {
      username: 'sofia_tk',
      comment: 'bota marron 39'
    });
    assert.strictEqual(sim4.status, 200);
    assert.strictEqual(sim4.json.order, null);
    assert.strictEqual(sim4.json.comment.outcome, 'out_of_stock');

    // Reprint endpoint
    const rep = await httpRequest(port, 'POST', `/api/orders/${sim1.json.order.id}/reprint`);
    assert.strictEqual(rep.status, 200);
    assert.strictEqual(rep.json.ok, true);

    // Test print endpoint
    const testPr = await httpRequest(port, 'POST', '/api/printers/test');
    assert.strictEqual(testPr.status, 200);
    assert.strictEqual(testPr.json.ok, true);

    // Serve HTML frontend
    const htmlRes = await httpRequest(port, 'GET', '/');
    assert.strictEqual(htmlRes.status, 200);
    assert.ok(htmlRes.raw.includes('TikPrint Live'));
  } finally {
    server.close();
    try { fs.unlinkSync(tmpDb); } catch (_) {}
  }

  console.log('   OK');
  console.log('\nTodas las pruebas pasaron correctamente.');
}

runTests().catch((err) => {
  console.error('\nERROR EN PRUEBAS:', err);
  process.exit(1);
});
