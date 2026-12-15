'use strict';

const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { execFile } = require('child_process');
const { buildTicketEscPos } = require('./escpos');
const { encodeCode128B, renderCode128Svg } = require('./barcode');

const WIN_PRINT_SCRIPT = path.join(__dirname, '..', 'scripts', 'win-print.ps1');

function runPowerShell(args, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', WIN_PRINT_SCRIPT, ...args],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          const msg = (stderr || stdout || err.message || 'Error ejecutando impresión en Windows').trim();
          return reject(new Error(msg));
        }
        resolve(String(stdout || '').trim());
      }
    );
  });
}

function sendTcpRaw(host, port, buffer, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const socket = new net.Socket();
    let settled = false;
    const done = (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve();
    };
    socket.setTimeout(timeoutMs);
    socket.on('timeout', () => done(new Error(`Tiempo de espera agotado conectando a ${host}:${port}`)));
    socket.on('error', (err) => done(new Error(`Error de red con impresora (${host}:${port}): ${err.message}`)));
    socket.connect(Number(port) || 9100, host, () => {
      socket.write(buffer, () => {
        socket.end(() => done(null));
      });
    });
  });
}

class PrinterService {
  constructor() {
    this.queue = Promise.resolve();
  }

  async listWindowsPrinters() {
    if (process.platform !== 'win32') return [];
    const out = await runPowerShell(['-Action', 'list'], 15000);
    if (!out) return [];
    const parsed = JSON.parse(out);
    return Array.isArray(parsed) ? parsed : [parsed];
  }

  buildPreview(ticket, settings) {
    const barcode = encodeCode128B(ticket.code);
    const svg = renderCode128Svg(ticket.code, {
      height: 54,
      barWidth: 2,
      quietZone: 8,
      showText: true
    });
    return {
      ...ticket,
      storeName: settings.storeName || 'MI TIENDA LIVE',
      storeSubtitle: settings.storeSubtitle || '',
      paperWidth: Number(settings.printer?.paperWidth) === 58 ? 58 : 80,
      showComment: settings.printer?.showComment !== false,
      showPrice: settings.printer?.showPrice !== false,
      barcodeText: barcode.text,
      barcodeModules: barcode.modules,
      barcodeSvg: svg
    };
  }

  /**
   * Encola un trabajo de impresión para evitar solapamientos cuando llegan varios pedidos a la vez.
   */
  enqueuePrint(ticket, settings) {
    const job = this.queue.then(() => this._printNow(ticket, settings));
    // Mantener la cola viva aunque falle un trabajo
    this.queue = job.catch(() => {});
    return job;
  }

  async _printNow(ticket, settings) {
    const printerCfg = settings.printer || {};
    const mode = printerCfg.mode || 'simulation';
    const copies = Math.max(1, Math.min(5, Number(printerCfg.copies) || 1));
    const preview = this.buildPreview(ticket, settings);

    if (mode === 'simulation') {
      return { ok: true, mode: 'simulation', simulated: true, preview };
    }

    if (mode === 'network') {
      if (!printerCfg.networkHost) {
        throw new Error('Configura la dirección IP de la impresora de red.');
      }
      const escposBuffer = buildTicketEscPos(ticket, settings);
      for (let c = 0; c < copies; c++) {
        await sendTcpRaw(printerCfg.networkHost, printerCfg.networkPort || 9100, escposBuffer);
      }
      return { ok: true, mode: 'network', simulated: false, preview };
    }

    if (mode === 'windows-raw') {
      if (!printerCfg.printerName) {
        throw new Error('Selecciona una impresora de Windows en la configuración.');
      }
      const escposBuffer = buildTicketEscPos(ticket, settings);
      const tmpFile = path.join(os.tmpdir(), `tikprint-raw-${Date.now()}-${Math.random().toString(16).slice(2)}.bin`);
      fs.writeFileSync(tmpFile, escposBuffer);
      try {
        for (let c = 0; c < copies; c++) {
          await runPowerShell(['-Action', 'raw', '-PrinterName', printerCfg.printerName, '-DataFile', tmpFile]);
        }
      } finally {
        try { fs.unlinkSync(tmpFile); } catch (_) {}
      }
      return { ok: true, mode: 'windows-raw', simulated: false, preview };
    }

    if (mode === 'windows-gdi') {
      if (!printerCfg.printerName) {
        throw new Error('Selecciona una impresora de Windows en la configuración.');
      }
      const tmpFile = path.join(os.tmpdir(), `tikprint-gdi-${Date.now()}-${Math.random().toString(16).slice(2)}.json`);
      fs.writeFileSync(tmpFile, JSON.stringify(preview), 'utf8');
      try {
        for (let c = 0; c < copies; c++) {
          await runPowerShell(['-Action', 'gdi', '-PrinterName', printerCfg.printerName, '-JsonFile', tmpFile]);
        }
      } finally {
        try { fs.unlinkSync(tmpFile); } catch (_) {}
      }
      return { ok: true, mode: 'windows-gdi', simulated: false, preview };
    }

    throw new Error(`Modo de impresión desconocido: ${mode}`);
  }
}

module.exports = { PrinterService };
