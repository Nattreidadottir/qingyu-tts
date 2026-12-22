'use strict';

// Tiny LAN HTTP server embedded in the desktop app. It serves the remote control page
// for phones / other computers on the same Wi-Fi and exposes a JSON API.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PAGE_PATH = path.join(__dirname, '..', 'remote', 'remote.html');

function isPrivate(ip) {
  return /^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip);
}

function getLanAddresses() {
  const list = [];
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const info of ifaces[name] || []) {
      if (info && info.family === 'IPv4' && !info.internal && !String(info.address).startsWith('169.254.')) {
        list.push({ iface: name, address: info.address, private: isPrivate(info.address) });
      }
    }
  }
  const score = (a) => {
    const name = String(a.iface || '');
    let s = a.private ? 10 : 0;
    // 常见真实网卡：macOS en0/en1、Linux wlan0/eth0、Windows WLAN / Wi-Fi / Ethernet / 以太网
    if (/^(en0|en1|eth0|eth1|wlan0|wlp\w*|wlan|wi-?fi|ethernet)$/i.test(name)) s += 3;
    if (/^(以太网|本地连接|无线网络连接)/.test(name)) s += 3;
    // 虚拟网卡 / 隧道 / 代理：Windows 上的 vEthernet(WSL/Hyper-V)、VMware、VirtualBox、VPN 等
    if (/(utun|tun\d|tap|docker|bridge|vbox|vmnet|hyper-v|vethernet|wsl|virtualbox|vmware|wireguard|tailscale|zerotier|clash|mihomo|radmin|hamachi|bluetooth|蓝牙|^zt|^wg)/i.test(name)) {
      s -= 8;
    }
    if (/^192\.168\./.test(a.address)) s += 1;
    return s;
  };
  list.sort((a, b) => score(b) - score(a));
  return list;
}

function createRemoteServer({ preferredPort, getState, speak, stop }) {
  let server = null;
  let port = 0;
  let error = '';

  function sendJson(res, status, obj) {
    try {
      const body = JSON.stringify(obj);
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(body)
      });
      res.end(body);
    } catch (err) {
      /* ignore */
    }
  }

  function readBody(req, limit = 20000) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > limit) {
          reject(new Error('TOO_LARGE'));
          try {
            req.destroy();
          } catch (err) {
            /* ignore */
          }
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  async function handle(req, res) {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        let html = '';
        try {
          html = fs.readFileSync(PAGE_PATH, 'utf8');
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('remote page missing');
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store'
        });
        res.end(html);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/state') {
        const st = await getState();
        sendJson(res, 200, st);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/speak') {
        let raw = '';
        try {
          raw = await readBody(req);
        } catch (err) {
          sendJson(res, 413, { ok: false, error: '请求内容过大' });
          return;
        }
        let data = {};
        try {
          data = JSON.parse(raw || '{}');
        } catch (err) {
          sendJson(res, 400, { ok: false, error: '请求格式错误' });
          return;
        }
        const out = await speak(data || {});
        sendJson(res, 200, out);
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/stop') {
        const out = await stop();
        sendJson(res, 200, out || { ok: true });
        return;
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { Allow: 'GET, POST, OPTIONS' });
        res.end();
        return;
      }
      sendJson(res, 404, { ok: false, error: 'not found' });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: String((err && err.message) || err) });
    }
  }

  async function start() {
    if (server) return;
    error = '';
    const startPort = Math.min(65535, Math.max(1024, Number(preferredPort) || 8765));
    for (let i = 0; i <= 20 && startPort + i <= 65535; i++) {
      const p = startPort + i;
      const attempt = await new Promise((resolve) => {
        const s = http.createServer(handle);
        const onError = (err) => {
          s.removeListener('listening', onListening);
          resolve({ err });
        };
        const onListening = () => {
          s.removeListener('error', onError);
          resolve({ server: s, port: p });
        };
        s.once('error', onError);
        s.once('listening', onListening);
        s.listen(p, '0.0.0.0');
      });
      if (attempt.server) {
        server = attempt.server;
        port = attempt.port;
        error = '';
        server.on('error', (err) => {
          error = err.code || err.message;
        });
        break;
      }
      if (attempt.err && attempt.err.code === 'EADDRINUSE') continue;
      error = attempt.err ? attempt.err.code || attempt.err.message : '启动失败';
      break;
    }
    if (!server && !error) error = '没有可用端口';
  }

  async function close() {
    const s = server;
    server = null;
    port = 0;
    if (!s) return;
    await new Promise((resolve) => {
      try {
        s.close(() => resolve());
      } catch (err) {
        resolve();
      }
      // close() waits for keep-alive sockets; make sure it resolves promptly.
      setTimeout(resolve, 600);
    });
  }

  return {
    start,
    stop: close,
    get port() {
      return port;
    },
    get running() {
      return !!server;
    },
    get error() {
      return error;
    }
  };
}

module.exports = { createRemoteServer, getLanAddresses };
