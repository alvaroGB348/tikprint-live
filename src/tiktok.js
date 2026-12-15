'use strict';

const EventEmitter = require('events');
const crypto = require('crypto');

function cleanTikTokUsername(raw) {
  let s = String(raw || '').trim();
  const urlMatch = s.match(/tiktok\.com\/@([a-zA-Z0-9._-]+)/i);
  if (urlMatch) return urlMatch[1];
  s = s.replace(/^@+/, '').split(/[/?#\s]/)[0];
  return s.trim();
}

function friendlyTikTokError(err, username) {
  const msg = String(err?.message || err || '');
  const name = String(err?.name || '');
  if (name === 'UserOfflineError' || /offline|not live|room_id|isn't online/i.test(msg)) {
    return `La cuenta @${username} no está en directo ahora mismo. Inicia tu LIVE en TikTok y vuelve a pulsar Conectar.`;
  }
  if (name === 'SignatureRateLimitError' || /rate limit|429/i.test(msg)) {
    return 'Límite temporal del servidor de firma de TikTok. Espera unos segundos o añade una API Key gratuita de EulerStream en Configuración.';
  }
  if (name === 'InvalidUniqueIdError') {
    return `El usuario "@${username}" no parece válido. Revisa el nombre de usuario de TikTok.`;
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|fetch failed|network/i.test(msg)) {
    return 'No se pudo conectar a internet / TikTok. Comprueba tu conexión e inténtalo de nuevo.';
  }
  return `No se pudo conectar al directo de @${username}: ${msg}`;
}

class TikTokManager extends EventEmitter {
  constructor() {
    super();
    this.connection = null;
    this.modulePromise = null;
    this.status = 'disconnected'; // 'disconnected' | 'connecting' | 'connected' | 'error'
    this.username = '';
    this.roomId = '';
    this.viewerCount = 0;
    this.lastError = '';
    this.manualDisconnect = false;
    this.reconnectTimer = null;
    this.lastOptions = {};
  }

  getStatus() {
    return {
      status: this.status,
      username: this.username,
      roomId: this.roomId,
      viewerCount: this.viewerCount,
      lastError: this.lastError
    };
  }

  async _loadLib() {
    if (!this.modulePromise) {
      this.modulePromise = import('tiktok-live-connector');
    }
    return this.modulePromise;
  }

  _emitStatus() {
    this.emit('status', this.getStatus());
  }

  _clearReconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  async disconnect() {
    this.manualDisconnect = true;
    this._clearReconnect();
    const conn = this.connection;
    this.connection = null;
    if (conn) {
      try {
        await conn.disconnect();
      } catch (_) {}
    }
    this.status = 'disconnected';
    this.roomId = '';
    this.viewerCount = 0;
    this.lastError = '';
    this._emitStatus();
  }

  async connect(rawUsername, options = {}) {
    const username = cleanTikTokUsername(rawUsername);
    if (!username) {
      throw new Error('Escribe tu usuario de TikTok (por ejemplo: mitienda).');
    }

    await this.disconnect();
    this.manualDisconnect = false;
    this.username = username;
    this.lastOptions = options;
    this.status = 'connecting';
    this.lastError = '';
    this._emitStatus();

    const { TikTokLiveConnection, WebcastEvent, ControlEvent } = await this._loadLib();

    const connOptions = {
      processInitialData: false,
      fetchRoomInfoOnConnect: true,
      enableExtendedGiftInfo: false
    };
    if (options.signApiKey && String(options.signApiKey).trim()) {
      connOptions.apiKey = String(options.signApiKey).trim();
    }

    const conn = new TikTokLiveConnection(username, connOptions);
    this.connection = conn;

    const chatEventName = WebcastEvent?.CHAT || 'chat';
    const roomUserEventName = WebcastEvent?.ROOM_USER || 'roomUser';
    const streamEndEventName = WebcastEvent?.STREAM_END || 'streamEnd';
    const disconnectedEventName = ControlEvent?.DISCONNECTED || 'disconnected';
    const errorEventName = ControlEvent?.ERROR || 'error';

    conn.on(chatEventName, (data) => {
      if (this.connection !== conn) return;
      const userObj = data?.user || {};
      const uniqueId = userObj.uniqueId || data?.uniqueId || 'usuario';
      const nickname = userObj.nickname || data?.nickname || uniqueId;
      const commentText = String(data?.comment || '').trim();
      if (!commentText) return;

      this.emit('comment', {
        id: `cmt-${crypto.randomUUID().slice(0, 8)}`,
        username: uniqueId,
        nickname,
        comment: commentText,
        timestamp: new Date().toISOString(),
        source: 'tiktok'
      });
    });

    conn.on(roomUserEventName, (data) => {
      if (this.connection !== conn) return;
      const count = Number(data?.viewerCount ?? data?.mTotalUser ?? 0);
      if (Number.isFinite(count)) {
        this.viewerCount = count;
        this._emitStatus();
      }
    });

    conn.on(streamEndEventName, () => {
      if (this.connection !== conn) return;
      this.status = 'disconnected';
      this.lastError = 'El directo de TikTok ha finalizado.';
      this._emitStatus();
    });

    conn.on(disconnectedEventName, () => {
      if (this.connection !== conn) return;
      if (this.manualDisconnect) return;
      this.status = 'disconnected';
      this._emitStatus();

      if (this.lastOptions.autoReconnect) {
        this._clearReconnect();
        this.reconnectTimer = setTimeout(() => {
          if (!this.manualDisconnect && this.status !== 'connected') {
            this.connect(this.username, this.lastOptions).catch(() => {});
          }
        }, 6000);
      }
    });

    conn.on(errorEventName, (err) => {
      if (this.connection !== conn) return;
      console.error('[TikTokLive] Error de conexión:', err?.message || err);
    });

    try {
      const state = await conn.connect();
      if (this.connection !== conn) return this.getStatus();
      this.status = 'connected';
      this.roomId = String(state?.roomId || conn.roomId || '');
      this.lastError = '';
      this._emitStatus();
      return this.getStatus();
    } catch (err) {
      if (this.connection === conn) {
        this.connection = null;
      }
      const friendly = friendlyTikTokError(err, username);
      this.status = 'error';
      this.lastError = friendly;
      this._emitStatus();
      throw new Error(friendly);
    }
  }
}

module.exports = { TikTokManager, cleanTikTokUsername };
