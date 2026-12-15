'use strict';

const state = {
  settings: null,
  products: [],
  orders: [],
  recentComments: [],
  tiktok: { status: 'disconnected', username: '', viewerCount: 0, lastError: '' },
  latestPreview: null,
  latestOrderId: null,
  printers: [],
  productFilter: 'all',
  productSearch: '',
  orderSearch: ''
};

// --- Helpers ---

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Error HTTP ${res.status}`);
  }
  return data;
}

function showToast(message, level = 'ok') {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${level}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s';
    setTimeout(() => el.remove(), 260);
  }, 4200);
}

function playDing() {
  if (!state.settings?.playSound) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.26);
  } catch (_) {}
}

// --- Tabs ---

function switchTab(tabName) {
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });
  if (tabName === 'settings' && state.printers.length === 0) {
    loadWindowsPrinters();
  }
}

document.querySelectorAll('.nav-tab').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

document.getElementById('printerQuickBtn').addEventListener('click', () => switchTab('settings'));

// --- Rendering ---

function renderTopbarAndKpis() {
  const s = state.settings;
  if (!s) return;

  document.getElementById('storeNameBadge').textContent = s.storeName || 'MI TIENDA LIVE';

  const autoBtn = document.getElementById('autoPrintToggle');
  const autoLabel = document.getElementById('autoPrintLabel');
  if (s.autoPrint) {
    autoBtn.classList.add('active');
    autoBtn.classList.remove('paused');
    autoLabel.textContent = 'Auto-Impresión: ACTIVA';
  } else {
    autoBtn.classList.remove('active');
    autoBtn.classList.add('paused');
    autoLabel.textContent = 'Auto-Impresión: PAUSADA';
  }

  const p = s.printer || {};
  const widthText = `${p.paperWidth || 80}mm`;
  let printerText = `Simulación · ${widthText}`;
  if (p.mode === 'windows-raw') printerText = `${p.printerName || 'Sin impresora'} (RAW) · ${widthText}`;
  else if (p.mode === 'windows-gdi') printerText = `${p.printerName || 'Sin impresora'} (Win) · ${widthText}`;
  else if (p.mode === 'network') printerText = `${p.networkHost || 'Red'}:${p.networkPort || 9100} · ${widthText}`;
  document.getElementById('printerQuickText').textContent = printerText;
  document.getElementById('previewWidthLabel').textContent = `Formato ${widthText} · Texto + Código de barras`;

  const activeCount = state.products.filter((pr) => pr.enabled).length;
  document.getElementById('activeProductsBadge').textContent = String(activeCount);
  document.getElementById('ordersCountBadge').textContent = String(state.orders.length);
  document.getElementById('kpiOrders').textContent = String(state.orders.length);
  document.getElementById('kpiActiveProducts').textContent = `${activeCount} / ${state.products.length}`;
  document.getElementById('kpiViewers').textContent = String(state.tiktok.viewerCount || 0);
  document.getElementById('kpiLastCode').textContent = state.orders[0]?.code || '—';
}

function renderTikTokStatus() {
  const tk = state.tiktok;
  const pill = document.getElementById('tiktokStatusPill');
  const text = document.getElementById('tiktokStatusText');
  const connectBtn = document.getElementById('connectBtn');
  const disconnectBtn = document.getElementById('disconnectBtn');
  const banner = document.getElementById('tiktokErrorBanner');

  pill.className = `status-pill status-${tk.status || 'disconnected'}`;
  if (tk.status === 'connected') {
    text.textContent = `EN DIRECTO · @${tk.username} (${tk.viewerCount || 0})`;
    connectBtn.classList.add('hidden');
    disconnectBtn.classList.remove('hidden');
    banner.classList.add('hidden');
  } else if (tk.status === 'connecting') {
    text.textContent = `Conectando a @${tk.username}...`;
    connectBtn.disabled = true;
    connectBtn.textContent = 'Conectando...';
    disconnectBtn.classList.add('hidden');
    banner.classList.add('hidden');
  } else if (tk.status === 'error') {
    text.textContent = 'Error de conexión';
    connectBtn.classList.remove('hidden');
    connectBtn.disabled = false;
    connectBtn.textContent = 'Conectar Directo';
    disconnectBtn.classList.add('hidden');
    if (tk.lastError) {
      banner.textContent = tk.lastError;
      banner.classList.remove('hidden');
    }
  } else {
    text.textContent = 'Desconectado';
    connectBtn.classList.remove('hidden');
    connectBtn.disabled = false;
    connectBtn.textContent = 'Conectar Directo';
    disconnectBtn.classList.add('hidden');
    if (tk.lastError) {
      banner.textContent = tk.lastError;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  }
  document.getElementById('kpiViewers').textContent = String(tk.viewerCount || 0);
}

function renderCommentFeed() {
  const feed = document.getElementById('commentFeed');
  if (!state.recentComments.length) {
    feed.innerHTML = `<div class="empty-state">Conecta tu cuenta de TikTok en la barra superior o usa la barra de <strong>Prueba rápida</strong> para simular un comentario como <code>zapato negro 39</code>.</div>`;
    return;
  }

  feed.innerHTML = state.recentComments
    .map((c) => {
      const outcomeBadge =
        c.outcome === 'printed'
          ? `<span class="pill pill-printed">IMPRESO · ${escapeHtml(c.matchedCode)}</span>`
          : c.outcome === 'simulated'
            ? `<span class="pill pill-simulated">SIMULADO · ${escapeHtml(c.matchedCode)}</span>`
            : c.outcome === 'error'
              ? `<span class="pill pill-error">ERROR</span>`
              : c.matchedCode
                ? `<span class="pill">${escapeHtml(c.matchedCode)}</span>`
                : '';

      return `
        <div class="comment-item outcome-${escapeHtml(c.outcome || 'ignored')}">
          <div>
            <div class="comment-meta">
              <span class="comment-user">@${escapeHtml(c.username)}</span>
              <span>${escapeHtml(c.timeLocal || '')}</span>
              ${c.source === 'simulator' ? '<span class="source-tag">Prueba</span>' : ''}
            </div>
            <div class="comment-text">${escapeHtml(c.comment)}</div>
            ${c.note ? `<div class="comment-note">${escapeHtml(c.note)}</div>` : ''}
          </div>
          <div>${outcomeBadge}</div>
        </div>
      `;
    })
    .join('');
}

function renderTicketPreview(preview, orderId = null) {
  const paper = document.getElementById('ticketPaper');
  const reprintBtn = document.getElementById('reprintLastBtn');
  const paperWidth = Number(preview?.paperWidth || state.settings?.printer?.paperWidth || 80);
  paper.className = `ticket-paper paper-${paperWidth === 58 ? '58' : '80'}`;

  if (!preview) {
    reprintBtn.classList.add('hidden');
    paper.innerHTML = `<div class="ticket-empty">Aquí verás exactamente el ticket con su código de barras cada vez que alguien comente un producto válido.</div>`;
    return;
  }

  state.latestPreview = preview;
  if (orderId) {
    state.latestOrderId = orderId;
    reprintBtn.classList.remove('hidden');
  } else {
    reprintBtn.classList.add('hidden');
  }

  const metaParts = [preview.variant, preview.showPrice !== false ? preview.price : ''].filter(Boolean);
  const ticketNum = `#${String(preview.orderNumber || 0).padStart(3, '0')}`;

  paper.innerHTML = `
    <div class="tk-center">
      <div class="tk-store">${escapeHtml((preview.storeName || 'MI TIENDA LIVE').toUpperCase())}</div>
      ${preview.storeSubtitle ? `<div class="tk-sub">${escapeHtml(preview.storeSubtitle)}</div>` : ''}
    </div>
    <hr class="tk-hr" />
    <div class="tk-meta">
      <span>PEDIDO ${escapeHtml(ticketNum)}</span>
      <span>${escapeHtml(preview.createdAtLocal || '')}</span>
    </div>
    <hr class="tk-hr" />
    <div class="tk-center">
      <div class="tk-code">${escapeHtml((preview.code || '').toUpperCase())}</div>
      <div class="tk-name">${escapeHtml(preview.productName || '')}</div>
      ${metaParts.length ? `<div class="tk-variant">${escapeHtml(metaParts.join(' · '))}</div>` : ''}
      <div class="tk-barcode">${preview.barcodeSvg || ''}</div>
    </div>
    <hr class="tk-hr" />
    <div class="tk-buyer">TIKTOK: @${escapeHtml(String(preview.username || '').replace(/^@/, ''))}</div>
    ${preview.nickname && preview.nickname !== preview.username ? `<div class="tk-comment">Nombre: ${escapeHtml(preview.nickname)}</div>` : ''}
    ${preview.showComment !== false && preview.comment ? `<div class="tk-comment">Comentario: "${escapeHtml(preview.comment)}"</div>` : ''}
  `;
}

function renderProductsTable() {
  const tbody = document.getElementById('productsTableBody');
  const q = state.productSearch.trim().toLowerCase();

  const filtered = state.products.filter((p) => {
    if (state.productFilter === 'enabled' && !p.enabled) return false;
    if (state.productFilter === 'disabled' && p.enabled) return false;
    if (!q) return true;
    const hay = `${p.code} ${p.name} ${p.variant || ''} ${(p.keywords || []).join(' ')}`.toLowerCase();
    return hay.includes(q);
  });

  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="6" class="empty-state">No hay códigos que coincidan. Pulsa <strong>+ Nuevo código</strong> o <strong>+ Varias tallas</strong> para añadir tus productos.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((p) => {
      const kws = (p.keywords || [])
        .map((k) => `<span class="kw-chip">${escapeHtml(k)}</span>`)
        .join('');
      const stockText =
        p.stock === null || p.stock === undefined
          ? '<span class="stock-badge">Ilimitado</span>'
          : `<span class="stock-badge ${p.stock <= 0 ? 'stock-zero' : ''}">${p.stock} uds</span>`;

      return `
        <tr class="${p.enabled ? '' : 'row-disabled'}">
          <td>
            <label class="toggle" title="${p.enabled ? 'Activo: se imprime automáticamente' : 'Desactivado: no se imprimirá'}">
              <input type="checkbox" data-toggle-prod="${escapeHtml(p.id)}" ${p.enabled ? 'checked' : ''} />
              <span class="toggle-slider"></span>
            </label>
          </td>
          <td><span class="code-badge">${escapeHtml(p.code)}</span></td>
          <td>
            <div><strong>${escapeHtml(p.name)}</strong></div>
            <div class="card-hint">${escapeHtml([p.variant, p.price].filter(Boolean).join(' · '))}</div>
          </td>
          <td><div class="kw-list">${kws}</div></td>
          <td>${stockText}</td>
          <td class="text-right">
            <button type="button" class="btn btn-ghost btn-sm" data-sim-prod="${escapeHtml(p.id)}" title="Simular un comentario para este producto">Probar</button>
            <button type="button" class="btn btn-secondary btn-sm" data-edit-prod="${escapeHtml(p.id)}">Editar</button>
            <button type="button" class="btn btn-danger btn-sm" data-del-prod="${escapeHtml(p.id)}">Borrar</button>
          </td>
        </tr>
      `;
    })
    .join('');
}

function renderOrdersTable() {
  const tbody = document.getElementById('ordersTableBody');
  const q = state.orderSearch.trim().toLowerCase();

  const filtered = state.orders.filter((o) => {
    if (!q) return true;
    const hay = `${o.orderNumber} ${o.username} ${o.code} ${o.productName} ${o.comment}`.toLowerCase();
    return hay.includes(q);
  });

  if (!filtered.length) {
    tbody.innerHTML = `<tr><td colspan="8" class="empty-state">Todavía no se ha impreso ningún ticket en este directo.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered
    .map((o) => {
      const statusPill =
        o.status === 'printed'
          ? '<span class="pill pill-printed">Impreso</span>'
          : o.status === 'simulated'
            ? '<span class="pill pill-simulated">Simulado</span>'
            : `<span class="pill pill-error" title="${escapeHtml(o.error || '')}">Error</span>`;

      return `
        <tr>
          <td><strong>#${String(o.orderNumber).padStart(3, '0')}</strong></td>
          <td>${escapeHtml(o.createdAtLocal || '')}</td>
          <td><strong>@${escapeHtml(o.username)}</strong></td>
          <td><span class="code-badge">${escapeHtml(o.code)}</span></td>
          <td>${escapeHtml([o.productName, o.variant].filter(Boolean).join(' · '))}</td>
          <td>${escapeHtml(o.comment)}</td>
          <td>${statusPill}</td>
          <td class="text-right">
            <button type="button" class="btn btn-secondary btn-sm" data-reprint-order="${escapeHtml(o.id)}">Reimprimir</button>
          </td>
        </tr>
      `;
    })
    .join('');
}

function populateSettingsForm() {
  const s = state.settings;
  if (!s) return;
  const p = s.printer || {};

  document.getElementById('tiktokUsernameInput').value = s.tiktokUsername || '';
  document.getElementById('storeName').value = s.storeName || '';
  document.getElementById('storeSubtitle').value = s.storeSubtitle || '';
  document.getElementById('cooldownSeconds').value = s.cooldownSeconds ?? 60;
  document.getElementById('flexibleWordOrder').checked = s.flexibleWordOrder !== false;
  document.getElementById('matchCodeDirectly').checked = s.matchCodeDirectly !== false;
  document.getElementById('playSound').checked = s.playSound !== false;
  document.getElementById('autoReconnect').checked = s.autoReconnect !== false;
  document.getElementById('signApiKey').value = s.signApiKey || '';

  const mode = p.mode || 'simulation';
  document.querySelectorAll('input[name="printerMode"]').forEach((radio) => {
    radio.checked = radio.value === mode;
    radio.closest('.mode-card').classList.toggle('selected', radio.checked);
  });
  updatePrinterModeVisibility(mode);

  document.getElementById('networkHost').value = p.networkHost || '192.168.1.100';
  document.getElementById('networkPort').value = p.networkPort || 9100;
  document.getElementById('paperWidth').value = String(p.paperWidth || 80);
  document.getElementById('printCopies').value = p.copies || 1;
  document.getElementById('cutPaper').checked = p.cutPaper !== false;
  document.getElementById('showComment').checked = p.showComment !== false;
  document.getElementById('showPrice').checked = p.showPrice !== false;
  document.getElementById('openDrawer').checked = Boolean(p.openDrawer);

  renderPrinterSelect();
}

function updatePrinterModeVisibility(mode) {
  const showWin = mode === 'windows-raw' || mode === 'windows-gdi';
  const showNet = mode === 'network';
  document.getElementById('windowsPrinterFields').classList.toggle('hidden', !showWin);
  document.getElementById('networkPrinterFields').classList.toggle('hidden', !showNet);
}

function renderPrinterSelect() {
  const select = document.getElementById('printerNameSelect');
  const current = state.settings?.printer?.printerName || '';
  const names = state.printers.map((p) => p.name);
  const options = [];

  if (!names.length) {
    options.push(`<option value="${escapeHtml(current)}">${current ? escapeHtml(current) : 'Pulsa "Detectar impresoras"...'}</option>`);
  } else {
    options.push('<option value="">-- Selecciona tu impresora térmica --</option>');
    for (const pr of state.printers) {
      const label = `${pr.name}${pr.isDefault ? ' (Predeterminada)' : ''}${pr.portName ? ` [${pr.portName}]` : ''}`;
      options.push(`<option value="${escapeHtml(pr.name)}" ${pr.name === current ? 'selected' : ''}>${escapeHtml(label)}</option>`);
    }
    if (current && !names.includes(current)) {
      options.push(`<option value="${escapeHtml(current)}" selected>${escapeHtml(current)} (Guardada)</option>`);
    }
  }
  select.innerHTML = options.join('');
}

async function loadWindowsPrinters() {
  const btn = document.getElementById('refreshPrintersBtn');
  btn.disabled = true;
  btn.textContent = 'Detectando...';
  try {
    const data = await api('/api/printers');
    state.printers = data.printers || [];
    renderPrinterSelect();
    showToast(`Detectadas ${state.printers.length} impresoras en Windows.`, 'ok');
  } catch (err) {
    showToast(`No se pudieron listar impresoras: ${err.message}`, 'warn');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Detectar impresoras';
  }
}

// --- Event Listeners ---

// TikTok Connect / Disconnect
document.getElementById('tiktokConnectForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = document.getElementById('tiktokUsernameInput').value.trim();
  if (!username) {
    showToast('Escribe tu usuario de TikTok primero.', 'warn');
    return;
  }
  try {
    const st = await api('/api/tiktok/connect', {
      method: 'POST',
      body: JSON.stringify({ username })
    });
    state.tiktok = st;
    renderTikTokStatus();
    showToast(`Conectado al directo de @${st.username}`, 'ok');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

document.getElementById('disconnectBtn').addEventListener('click', async () => {
  try {
    const st = await api('/api/tiktok/disconnect', { method: 'POST' });
    state.tiktok = st;
    renderTikTokStatus();
    showToast('Desconectado del directo.', 'ok');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// Auto-Print Toggle
document.getElementById('autoPrintToggle').addEventListener('click', async () => {
  if (!state.settings) return;
  const nextVal = !state.settings.autoPrint;
  try {
    state.settings = await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify({ autoPrint: nextVal })
    });
    renderTopbarAndKpis();
    showToast(nextVal ? 'Impresión automática ACTIVADA.' : 'Impresión automática PAUSADA.', nextVal ? 'ok' : 'warn');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// Simulator Form
document.getElementById('simForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = document.getElementById('simUser').value.trim() || 'cliente_prueba';
  const commentEl = document.getElementById('simComment');
  const comment = commentEl.value.trim();
  if (!comment) return;
  try {
    await api('/api/simulate-comment', {
      method: 'POST',
      body: JSON.stringify({ username, comment, bypassCooldown: false })
    });
    commentEl.value = '';
  } catch (err) {
    showToast(err.message, 'error');
  }
});

document.getElementById('clearFeedBtn').addEventListener('click', () => {
  state.recentComments = [];
  renderCommentFeed();
});

// Test Print buttons
async function triggerTestPrint() {
  try {
    const res = await api('/api/printers/test', { method: 'POST' });
    if (res.preview) {
      renderTicketPreview(res.preview, null);
    }
    showToast(
      res.simulated
        ? 'Vista previa de ticket de prueba generada (estás en Modo Simulación).'
        : 'Ticket de prueba enviado a la impresora térmica.',
      'ok'
    );
  } catch (err) {
    showToast(`Error imprimiendo prueba: ${err.message}`, 'error');
  }
}

document.getElementById('testPrintBtn').addEventListener('click', triggerTestPrint);
document.getElementById('testPrintFromLiveBtn').addEventListener('click', triggerTestPrint);

document.getElementById('reprintLastBtn').addEventListener('click', async () => {
  if (!state.latestOrderId) return;
  try {
    await api(`/api/orders/${state.latestOrderId}/reprint`, { method: 'POST' });
    showToast('Ticket reimpreso correctamente.', 'ok');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// Products Table Delegation
document.getElementById('productsTableBody').addEventListener('change', async (e) => {
  const id = e.target.dataset.toggleProd;
  if (!id) return;
  try {
    await api(`/api/products/${id}`, {
      method: 'PUT',
      body: JSON.stringify({ enabled: e.target.checked })
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
});

document.getElementById('productsTableBody').addEventListener('click', async (e) => {
  const editId = e.target.dataset.editProd;
  const delId = e.target.dataset.delProd;
  const simId = e.target.dataset.simProd;

  if (editId) {
    const prod = state.products.find((p) => p.id === editId);
    if (prod) openProductModal(prod);
  } else if (delId) {
    const prod = state.products.find((p) => p.id === delId);
    if (!prod || !confirm(`¿Eliminar el código ${prod.code} (${prod.name})?`)) return;
    try {
      await api(`/api/products/${delId}`, { method: 'DELETE' });
      showToast(`Código ${prod.code} eliminado.`, 'ok');
    } catch (err) {
      showToast(err.message, 'error');
    }
  } else if (simId) {
    const prod = state.products.find((p) => p.id === simId);
    if (!prod) return;
    if (!prod.enabled) {
      showToast(`Activa primero el interruptor de ${prod.code} para probarlo.`, 'warn');
      return;
    }
    const sampleComment = (prod.keywords && prod.keywords[0]) || prod.code;
    try {
      await api('/api/simulate-comment', {
        method: 'POST',
        body: JSON.stringify({ username: 'prueba_tienda', comment: sampleComment, bypassCooldown: true })
      });
      switchTab('live');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }
});

// Product Filters & Search
document.getElementById('productSearch').addEventListener('input', (e) => {
  state.productSearch = e.target.value;
  renderProductsTable();
});

document.querySelectorAll('.filter-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.filter-pill').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.productFilter = btn.dataset.filter;
    renderProductsTable();
  });
});

document.getElementById('enableAllBtn').addEventListener('click', async () => {
  await api('/api/products/toggle-all', { method: 'POST', body: JSON.stringify({ enabled: true }) });
  showToast('Todos los códigos han sido activados.', 'ok');
});

document.getElementById('disableAllBtn').addEventListener('click', async () => {
  await api('/api/products/toggle-all', { method: 'POST', body: JSON.stringify({ enabled: false }) });
  showToast('Todos los códigos han sido desactivados.', 'warn');
});

// Modals
function openModal(id) {
  document.getElementById(id).classList.remove('hidden');
}

function closeModal(id) {
  document.getElementById(id).classList.add('hidden');
}

document.querySelectorAll('[data-close-modal]').forEach((el) => {
  el.addEventListener('click', () => closeModal(el.dataset.closeModal));
});

function openProductModal(prod = null) {
  document.getElementById('productModalTitle').textContent = prod ? `Editar ${prod.code}` : 'Nuevo código imprimible';
  document.getElementById('prodId').value = prod?.id || '';
  document.getElementById('prodCode').value = prod?.code || '';
  document.getElementById('prodName').value = prod?.name || '';
  document.getElementById('prodVariant').value = prod?.variant || '';
  document.getElementById('prodPrice').value = prod?.price || '';
  document.getElementById('prodKeywords').value = (prod?.keywords || []).join(', ');
  document.getElementById('prodStock').value = prod?.stock ?? '';
  document.getElementById('prodEnabled').checked = prod ? Boolean(prod.enabled) : true;
  openModal('productModal');
  document.getElementById('prodCode').focus();
}

document.getElementById('newProductBtn').addEventListener('click', () => openProductModal(null));

document.getElementById('productForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const id = document.getElementById('prodId').value;
  const payload = {
    code: document.getElementById('prodCode').value,
    name: document.getElementById('prodName').value,
    variant: document.getElementById('prodVariant').value,
    price: document.getElementById('prodPrice').value,
    keywords: document.getElementById('prodKeywords').value,
    stock: document.getElementById('prodStock').value,
    enabled: document.getElementById('prodEnabled').checked
  };
  try {
    if (id) {
      await api(`/api/products/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
      showToast(`Código ${payload.code.toUpperCase()} actualizado.`, 'ok');
    } else {
      await api('/api/products', { method: 'POST', body: JSON.stringify(payload) });
      showToast(`Código ${payload.code.toUpperCase()} creado.`, 'ok');
    }
    closeModal('productModal');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// Bulk Variants Modal
document.getElementById('bulkVariantsBtn').addEventListener('click', () => {
  document.getElementById('bulkForm').reset();
  openModal('bulkModal');
  document.getElementById('bulkBaseCode').focus();
});

document.getElementById('bulkForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const payload = {
    baseCode: document.getElementById('bulkBaseCode').value,
    name: document.getElementById('bulkName').value,
    price: document.getElementById('bulkPrice').value,
    variants: document.getElementById('bulkVariants').value,
    extraKeywords: document.getElementById('bulkExtraKeywords').value,
    stock: document.getElementById('bulkStock').value,
    enabled: true
  };
  try {
    const res = await api('/api/products/bulk', { method: 'POST', body: JSON.stringify(payload) });
    closeModal('bulkModal');
    showToast(`Se crearon ${res.count} códigos automáticamente.`, 'ok');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// CSV Import
document.getElementById('importCsvBtn').addEventListener('click', () => {
  document.getElementById('csvFileInput').click();
});

document.getElementById('csvFileInput').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const res = await api('/api/products/import-csv', {
      method: 'POST',
      body: JSON.stringify({ csv: text })
    });
    showToast(`Importados ${res.count} códigos desde CSV.`, 'ok');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    e.target.value = '';
  }
});

// Orders Table Actions
document.getElementById('orderSearch').addEventListener('input', (e) => {
  state.orderSearch = e.target.value;
  renderOrdersTable();
});

document.getElementById('ordersTableBody').addEventListener('click', async (e) => {
  const id = e.target.dataset.reprintOrder;
  if (!id) return;
  try {
    const res = await api(`/api/orders/${id}/reprint`, { method: 'POST' });
    if (res.preview) renderTicketPreview(res.preview, res.order?.id);
    showToast('Ticket reimpreso correctamente.', 'ok');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

document.getElementById('clearOrdersBtn').addEventListener('click', async () => {
  if (!confirm('¿Vaciar todo el historial de tickets y reiniciar el contador a #001?')) return;
  await api('/api/orders', { method: 'DELETE' });
  showToast('Historial reiniciado.', 'ok');
});

// Settings Form
document.getElementById('printerModeGrid').addEventListener('change', (e) => {
  if (e.target.name !== 'printerMode') return;
  document.querySelectorAll('.mode-card').forEach((card) => {
    card.classList.toggle('selected', card.querySelector('input').checked);
  });
  updatePrinterModeVisibility(e.target.value);
});

document.getElementById('refreshPrintersBtn').addEventListener('click', loadWindowsPrinters);

document.getElementById('settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const selectedMode = document.querySelector('input[name="printerMode"]:checked')?.value || 'simulation';
  const payload = {
    storeName: document.getElementById('storeName').value.trim() || 'MI TIENDA LIVE',
    storeSubtitle: document.getElementById('storeSubtitle').value.trim(),
    cooldownSeconds: Number(document.getElementById('cooldownSeconds').value) || 0,
    flexibleWordOrder: document.getElementById('flexibleWordOrder').checked,
    matchCodeDirectly: document.getElementById('matchCodeDirectly').checked,
    playSound: document.getElementById('playSound').checked,
    autoReconnect: document.getElementById('autoReconnect').checked,
    signApiKey: document.getElementById('signApiKey').value.trim(),
    printer: {
      mode: selectedMode,
      printerName: document.getElementById('printerNameSelect').value,
      paperWidth: Number(document.getElementById('paperWidth').value) === 58 ? 58 : 80,
      networkHost: document.getElementById('networkHost').value.trim(),
      networkPort: Number(document.getElementById('networkPort').value) || 9100,
      copies: Number(document.getElementById('printCopies').value) || 1,
      cutPaper: document.getElementById('cutPaper').checked,
      showComment: document.getElementById('showComment').checked,
      showPrice: document.getElementById('showPrice').checked,
      openDrawer: document.getElementById('openDrawer').checked
    }
  };
  try {
    state.settings = await api('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload)
    });
    renderTopbarAndKpis();
    if (state.latestPreview) {
      state.latestPreview.paperWidth = state.settings.printer.paperWidth;
      state.latestPreview.storeName = state.settings.storeName;
      state.latestPreview.storeSubtitle = state.settings.storeSubtitle;
      renderTicketPreview(state.latestPreview, state.latestOrderId);
    }
    showToast('Configuración guardada correctamente.', 'ok');
  } catch (err) {
    showToast(err.message, 'error');
  }
});

// --- WebSocket Real-Time Updates ---

function connectWebSocket() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${location.host}`);

  ws.onmessage = (event) => {
    try {
      const { type, payload } = JSON.parse(event.data);
      if (type === 'comment') {
        state.recentComments.unshift(payload);
        if (state.recentComments.length > 150) state.recentComments.length = 150;
        renderCommentFeed();
      } else if (type === 'order') {
        const { order, preview, isReprint } = payload;
        const idx = state.orders.findIndex((o) => o.id === order.id);
        if (idx >= 0) state.orders[idx] = order;
        else state.orders.unshift(order);
        renderOrdersTable();
        renderTopbarAndKpis();
        if (preview) renderTicketPreview(preview, order.id);
        if (!isReprint && (order.status === 'printed' || order.status === 'simulated')) {
          playDing();
        }
      } else if (type === 'products') {
        state.products = payload;
        renderProductsTable();
        renderTopbarAndKpis();
      } else if (type === 'settings') {
        state.settings = payload;
        renderTopbarAndKpis();
        populateSettingsForm();
      } else if (type === 'tiktok_status') {
        state.tiktok = payload;
        renderTikTokStatus();
      } else if (type === 'orders_cleared') {
        state.orders = [];
        renderOrdersTable();
        renderTopbarAndKpis();
        renderTicketPreview(null, null);
      } else if (type === 'toast') {
        showToast(payload.message, payload.level || 'ok');
      }
    } catch (_) {}
  };

  ws.onclose = () => {
    setTimeout(connectWebSocket, 2500);
  };
}

// --- Boot ---

async function boot() {
  try {
    const data = await api('/api/state');
    state.settings = data.settings;
    state.products = data.products || [];
    state.orders = data.orders || [];
    state.recentComments = data.recentComments || [];
    state.tiktok = data.tiktok || state.tiktok;
    state.latestPreview = data.latestPreview || null;
    state.latestOrderId = state.orders[0]?.id || null;

    populateSettingsForm();
    renderTopbarAndKpis();
    renderTikTokStatus();
    renderCommentFeed();
    renderProductsTable();
    renderOrdersTable();
    renderTicketPreview(state.latestPreview, state.latestOrderId);
    connectWebSocket();
  } catch (err) {
    showToast(`Error cargando aplicación: ${err.message}`, 'error');
  }
}

boot();
