'use strict';

const {
  app,
  BrowserWindow,
  ipcMain,
  globalShortcut,
  Tray,
  Menu,
  nativeImage,
  clipboard,
  shell,
  screen,
  session
} = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const QRCode = require('qrcode');

const engines = require('./engines');
const { EDGE_VOICES, VOLC_VOICES_20, VOLC_VOICES_10 } = require('./voices');
const { createRemoteServer, getLanAddresses } = require('./remote-server');
const { ensureDir, readJson, writeJson, safeUnlink, deepMerge } = require('./store');

app.setName('QingYuTTS');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const IS_MAC = process.platform === 'darwin';
const IS_WIN = process.platform === 'win32';
// 开发模式：electron . --dev（或环境变量 QY_DEV=1）时启用开发者工具快捷键与日志输出。
const DEV_MODE = process.argv.includes('--dev') || process.env.QY_DEV === '1';

const DEFAULT_CONFIG = {
  engine: 'edge', // 'volc' | 'edge' | 'system'
  edgeVoice: 'zh-CN-XiaoyiNeural',
  systemVoice: '',
  speed: 1,
  outputDevice: 'default',
  outputPicked: false,
  proxy: '',
  overlayAutoHide: true,
  overlayOpacity: 0.7,
  shortcuts: {
    quickInput: 'CommandOrControl+Shift+Space',
    speakClipboard: 'CommandOrControl+Shift+B',
    stop: 'CommandOrControl+Shift+X'
  },
  volc: {
    mode: 'v3', // 'v3' 新版 API Key | 'v1' 旧版 AppID + Access Token
    apiKey: '',
    resourceId: 'seed-tts-2.0',
    speaker: 'zh_female_vv_uranus_bigtts',
    v1AppId: '',
    v1Token: '',
    v1Cluster: 'volcano_tts',
    v1Voice: 'zh_female_shuangkuaisisi_moon_bigtts',
    baseUrl: ''
  },
  remote: {
    enabled: true,
    port: 8765
  }
};

const SHORTCUT_ACTIONS = ['quickInput', 'speakClipboard', 'stop'];
const DATA_DIR = app.getPath('userData');
const AUDIO_DIR = path.join(DATA_DIR, 'audio');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const PHRASES_FILE = path.join(DATA_DIR, 'phrases.json');

let config = structuredClone(DEFAULT_CONFIG);
let phrases = [];
let mainWindow = null;
let playerWindow = null;
let overlayWindow = null;
let tray = null;
let isQuitting = false;
let systemVoicesCache = null;
let shortcutStatus = {};
const registered = {};
let ipcReady = false;

let playState = { playing: false, synthesizing: false, text: '', engine: '', voiceLabel: '' };
let activeToken = 0;
let tokenSeq = 0;
let stopEpoch = 0;

let remoteServer = null;
let remoteConfiguredPort = 0;
let remoteQueue = Promise.resolve();
let qrCache = { url: '', dataUrl: '' };

// ---------------------------------------------------------------- data helpers

function initStorage() {
  ensureDir(DATA_DIR);
  ensureDir(AUDIO_DIR);
  const raw = readJson(CONFIG_FILE, {});
  config = deepMerge(structuredClone(DEFAULT_CONFIG), raw && typeof raw === 'object' ? raw : {});
  normalizeConfig();
  saveConfig();
  phrases = readJson(PHRASES_FILE, []);
  if (!Array.isArray(phrases)) phrases = [];
  cleanupAudio(0);
}

function normalizeConfig() {
  if (!['volc', 'edge', 'system'].includes(config.engine)) config.engine = 'edge';
  config.speed = Math.min(2, Math.max(0.5, Number(config.speed) || 1));
  config.overlayOpacity = Math.min(0.95, Math.max(0.35, Number(config.overlayOpacity) || 0.7));
  config.overlayAutoHide = config.overlayAutoHide !== false;

  const dv = DEFAULT_CONFIG.volc;
  if (!config.volc || typeof config.volc !== 'object') config.volc = structuredClone(dv);
  const v = config.volc;
  v.mode = v.mode === 'v1' ? 'v1' : 'v3';
  for (const k of ['apiKey', 'v1AppId', 'v1Token', 'v1Cluster', 'v1Voice', 'speaker', 'baseUrl']) {
    if (typeof v[k] !== 'string') v[k] = dv[k];
  }
  if (!['seed-tts-2.0', 'seed-tts-1.0', 'seed-tts-1.0-concurr'].includes(v.resourceId)) v.resourceId = 'seed-tts-2.0';
  if (!v.v1Cluster.trim()) v.v1Cluster = 'volcano_tts';

  if (!config.remote || typeof config.remote !== 'object') config.remote = { ...DEFAULT_CONFIG.remote };
  config.remote.enabled = config.remote.enabled !== false;
  const port = parseInt(config.remote.port, 10);
  config.remote.port = Number.isFinite(port) && port >= 1024 && port <= 65535 ? port : 8765;

  if (!config.shortcuts || typeof config.shortcuts !== 'object') config.shortcuts = { ...DEFAULT_CONFIG.shortcuts };
  for (const action of SHORTCUT_ACTIONS) {
    if (typeof config.shortcuts[action] !== 'string') config.shortcuts[action] = DEFAULT_CONFIG.shortcuts[action];
  }

  if (!config.outputDevice) config.outputDevice = 'default';
  config.outputPicked = config.outputPicked === true;
  if (typeof config.proxy !== 'string') config.proxy = '';
}

function saveConfig() {
  writeJson(CONFIG_FILE, config);
}

function savePhrases() {
  writeJson(PHRASES_FILE, phrases);
}

function cleanupAudio(keepLatest) {
  try {
    const files = fs
      .readdirSync(AUDIO_DIR)
      .map((name) => ({ name, file: path.join(AUDIO_DIR, name) }))
      .filter((x) => {
        try {
          return fs.statSync(x.file).isFile();
        } catch (err) {
          return false;
        }
      })
      .sort((a, b) => {
        try {
          return fs.statSync(b.file).mtimeMs - fs.statSync(a.file).mtimeMs;
        } catch (err) {
          return 0;
        }
      });
    files.slice(Math.max(0, keepLatest)).forEach((x) => safeUnlink(x.file));
  } catch (err) {
    /* ignore */
  }
}

function broadcast(channel, payload) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      try {
        win.webContents.send(channel, payload);
      } catch (err) {
        /* ignore */
      }
    }
  }
}

// ---------------------------------------------------------------- voice labels

function edgeVoiceLabel(id) {
  const v = EDGE_VOICES.find((x) => x.id === id);
  return v ? `${v.name} · ${v.desc}` : String(id || '');
}

function volcVoiceLabel(speaker) {
  const item = [...VOLC_VOICES_20, ...VOLC_VOICES_10].find((v) => v.id === speaker);
  return item ? `${item.name} · ${item.desc}` : speaker || '豆包音色';
}

function systemVoiceLabel(id) {
  const v = (systemVoicesCache || []).find((x) => x.id === id);
  return v ? `${v.name}${v.locale ? ` · ${v.locale}` : ''}` : id || '系统默认音色';
}

function resolveSystemVoiceId() {
  const list = systemVoicesCache || [];
  const saved = config.systemVoice;
  if (saved && list.some((v) => v.id === saved)) return saved;
  const ting = list.find((v) => /^Tingting/i.test(v.id));
  if (ting) return ting.id;
  const zh = list.find((v) => v.locale === 'zh-CN');
  return (zh || list[0] || {}).id || '';
}

function volcSpeaker() {
  const v = config.volc;
  return v.mode === 'v1' ? String(v.v1Voice || '').trim() : String(v.speaker || '').trim();
}

function volcCredsReady() {
  const v = config.volc;
  if (v.mode === 'v1') {
    return !!(String(v.v1AppId).trim() && String(v.v1Token).trim() && String(v.v1Voice).trim());
  }
  const hasKey = String(v.apiKey).trim() || (String(v.v1AppId).trim() && String(v.v1Token).trim());
  return !!(hasKey && String(v.speaker).trim());
}

function volcMissingMessage() {
  const v = config.volc;
  if (v.mode === 'v1') {
    if (!String(v.v1AppId).trim() || !String(v.v1Token).trim()) return '请填写旧版控制台的 AppID 与 Access Token';
    if (!String(v.v1Voice).trim()) return '请填写音色 ID';
  } else {
    if (!String(v.apiKey).trim() && !(String(v.v1AppId).trim() && String(v.v1Token).trim())) {
      return '请填写新版控制台的 API Key（或旧版 AppID + Access Token）';
    }
    if (!String(v.speaker).trim()) return '请填写音色 ID';
  }
  return '请检查豆包 / 火山引擎配置';
}

function engineLabel(engine) {
  if (engine === 'volc') return '豆包语音';
  if (engine === 'edge') return 'Edge 语音';
  if (engine === 'system') return '系统语音';
  return '语音';
}

function currentTarget(engineOverride, voiceOverride) {
  const engine = ['volc', 'edge', 'system'].includes(engineOverride) ? engineOverride : config.engine;
  let voice = '';
  let voiceLabel = '';
  if (engine === 'edge') {
    voice = voiceOverride || config.edgeVoice || 'zh-CN-XiaoyiNeural';
    voiceLabel = edgeVoiceLabel(voice);
  } else if (engine === 'system') {
    voice = voiceOverride !== undefined && voiceOverride !== null && voiceOverride !== '' ? voiceOverride : resolveSystemVoiceId();
    voiceLabel = voice ? systemVoiceLabel(voice) : '系统语音';
  } else {
    voice = voiceOverride || volcSpeaker();
    voiceLabel = volcVoiceLabel(voice);
  }
  return { engine, voice, voiceLabel };
}

// ---------------------------------------------------------------- errors

function friendlyError(engine, err) {
  const raw = String((err && err.message) || err || '未知错误');
  const detail = String((err && err.detail) || '').trim();
  if (engine === 'edge') {
    if (/429/.test(raw)) return 'Edge 语音服务繁忙（429 限流），请稍后重试或换一个音色';
    if (/403/.test(raw)) return 'Edge 语音服务拒绝请求（403），可改用豆包语音或系统语音';
    if (/EMPTY_AUDIO/.test(raw)) return 'Edge 语音服务没有返回音频，请换一个音色重试';
    if (/timeout|ETIMEDOUT|ENOTFOUND|ECONNREFUSED|ECONNRESET|socket hang up|fetch failed/i.test(raw)) {
      return '无法连接 Edge 语音服务，请检查网络，或改用豆包语音';
    }
    return `Edge 语音合成失败：${raw}`;
  }
  if (engine === 'system') {
    if (/UNSUPPORTED_PLATFORM/.test(raw)) return '当前系统暂不支持本地系统语音，请使用豆包语音或 Edge 语音';
    if (/NO_SYSTEM_VOICE/.test(raw)) return '没有找到可用的系统语音，请在设置中更换系统音色';
    if (/EMPTY_AUDIO/.test(raw)) return '系统语音没有生成音频，请更换音色后重试';
    if (/ENOENT/.test(raw)) return '调用系统语音组件失败，请确认系统组件完整';
    return `系统语音合成失败：${raw}`;
  }
  if (engine === 'volc') {
    if (/VOLC_CONFIG_INVALID/.test(raw)) return '请先在设置中填写火山引擎凭证（新版 API Key，或旧版 AppID + Access Token）';
    if (/VOLC_NO_VOICE/.test(raw)) return '请先在设置中填写豆包音色 ID';
    if (/VOLC_BAD_URL/.test(raw)) return '火山引擎服务地址无效，请检查设置';
    if (/VOLC_UNREACHABLE/.test(raw)) {
      return `无法连接火山引擎服务，请检查网络${detail ? `（${detail.slice(0, 60)}）` : ''}`;
    }
    const httpMatch = raw.match(/VOLC_HTTP_(\d+)/);
    if (httpMatch) {
      const status = Number(httpMatch[1]);
      if (status === 401 || status === 403) {
        return `火山引擎鉴权失败（${status}）：请检查 API Key / Access Token 是否正确、是否已开通语音合成服务`;
      }
      if (status === 429) return '火山引擎请求过于频繁（429），请稍后重试';
      if (status === 404) return '火山引擎接口地址不存在（404），请检查服务地址';
      if (detail) return `火山引擎返回 HTTP ${status}：${detail.slice(0, 120)}`;
      return `火山引擎返回 HTTP ${status}`;
    }
    if (/VOLC_API/.test(raw)) {
      const code = err && err.code;
      if (/speaker permission|permission denied|not authorized|unauthorized/i.test(detail)) {
        return `音色未授权（${code}）：请确认控制台已开通对应版本与音色「${volcSpeaker()}」`;
      }
      if (/quota|concurrency|exceeded/i.test(detail)) return `火山引擎额度或并发超限（${code}）：${detail.slice(0, 100)}`;
      if (/exceed max limit|text.*limit/i.test(detail)) return '文本超出火山引擎长度限制，请分段播报';
      return `火山引擎返回错误（${code}${detail ? '：' + detail.slice(0, 140) : ''}）`;
    }
    if (/VOLC_NO_AUDIO|EMPTY_AUDIO/.test(raw)) return '火山引擎没有返回音频，请检查音色 ID 与资源版本是否匹配';
    if (/VOLC_BAD_STREAM/.test(raw)) return '火山引擎返回了无法解析的数据';
    return `豆包语音合成失败：${raw.slice(0, 140)}`;
  }
  return raw;
}

// ---------------------------------------------------------------- synthesize & play

async function performSpeak({ text: rawText, engine: engineIn, voice: voiceIn, speed: speedIn, source }) {
  const text = String(rawText || '').trim();
  if (!text) return { ok: false, error: '请输入要播报的文字' };
  if (text.length > 2000) return { ok: false, error: `文字过长（${text.length} 字），请控制在 2000 字以内` };
  if (activeToken !== 0) return { ok: false, error: '上一条还在合成中，请稍候…' };

  const target = currentTarget(engineIn, voiceIn);
  if (target.engine === 'volc') {
    if (!volcCredsReady()) return { ok: false, error: `请先在「设置 → 豆包 / 火山引擎」完成配置：${volcMissingMessage()}` };
    if (!target.voice) return { ok: false, error: '请先在设置中填写豆包音色 ID' };
  }

  const speed = Math.min(2, Math.max(0.5, Number(speedIn || config.speed || 1)));
  const epoch = stopEpoch;
  const token = ++tokenSeq;
  activeToken = token;

  // Stop whatever is playing in every window before starting a new utterance.
  broadcast('player:stop');
  playState = {
    playing: false,
    synthesizing: true,
    text: text.slice(0, 120),
    engine: target.engine,
    voiceLabel: target.voiceLabel
  };
  broadcast('player:state', playState);

  const baseName = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  try {
    const result = await engines.synthesize(target.engine, {
      text,
      voice: target.voice,
      speed,
      outDir: AUDIO_DIR,
      baseName,
      config
    });
    if (epoch !== stopEpoch) {
      safeUnlink(result.filePath);
      if (activeToken === token) activeToken = 0;
      if (playState.synthesizing) {
        playState = { ...playState, synthesizing: false };
        broadcast('player:state', playState);
      }
      return { ok: false, cancelled: true, error: '已停止' };
    }
    cleanupAudio(6);
    if (activeToken === token) activeToken = 0;
    const url = pathToFileURL(result.filePath).href;
    playState = { ...playState, synthesizing: false };
    broadcast('player:state', playState);
    broadcast('player:play', {
      url,
      text: text.slice(0, 300),
      engine: target.engine,
      voiceLabel: target.voiceLabel
    });
    return { ok: true, url, engine: target.engine, voiceLabel: target.voiceLabel, ext: result.ext, source: source || 'local' };
  } catch (err) {
    for (const ext of ['mp3', 'wav', 'ogg', 'm4a', 'webm']) safeUnlink(path.join(AUDIO_DIR, `${baseName}.${ext}`));
    if (activeToken === token) activeToken = 0;
    playState = { ...playState, synthesizing: false, playing: false };
    broadcast('player:state', playState);
    return { ok: false, error: friendlyError(target.engine, err) };
  }
}

function stopAllPlayback() {
  stopEpoch++;
  activeToken = 0;
  playState = { ...playState, playing: false, synthesizing: false };
  broadcast('player:stop');
  broadcast('player:state', playState);
  return { ok: true };
}

// ---------------------------------------------------------------- shortcuts

function shortcutHandler(action) {
  return () => {
    if (action === 'quickInput') showOverlay();
    else if (action === 'speakClipboard') speakClipboard();
    else if (action === 'stop') stopAllPlayback();
  };
}

function registerAllShortcuts() {
  shortcutStatus = {};
  for (const action of SHORTCUT_ACTIONS) {
    const accel = config.shortcuts[action];
    let ok = false;
    if (accel) {
      try {
        ok = globalShortcut.register(accel, shortcutHandler(action));
      } catch (err) {
        ok = false;
      }
    }
    registered[action] = ok ? accel : null;
    shortcutStatus[action] = ok ? { ok: true } : { ok: false, error: '快捷键被占用或无效' };
  }
}

function setShortcut(action, accel) {
  if (!SHORTCUT_ACTIONS.includes(action)) return { ok: false, error: '未知功能' };
  if (!accel || typeof accel !== 'string') return { ok: false, error: '快捷键不能为空' };
  const other = SHORTCUT_ACTIONS.find((a) => a !== action && config.shortcuts[a] === accel);
  if (other) return { ok: false, error: '该组合键已分配给其他功能' };
  const old = config.shortcuts[action];
  if (old === accel && registered[action]) return { ok: true, status: shortcutStatus };
  if (registered[action]) {
    try {
      globalShortcut.unregister(registered[action]);
    } catch (err) {
      /* ignore */
    }
    registered[action] = null;
  }
  let ok = false;
  try {
    ok = globalShortcut.register(accel, shortcutHandler(action));
  } catch (err) {
    ok = false;
  }
  if (!ok) {
    let restored = false;
    if (old) {
      try {
        restored = globalShortcut.register(old, shortcutHandler(action));
      } catch (err) {
        restored = false;
      }
      if (restored) registered[action] = old;
    }
    shortcutStatus = {
      ...shortcutStatus,
      [action]: { ok: false, error: restored ? '新组合键不可用，已保留原快捷键' : '快捷键被占用或无效' }
    };
    broadcast('shortcut:status', shortcutStatus);
    return { ok: false, error: restored ? '新组合键不可用，已保留原快捷键' : '快捷键被系统或其他应用占用' };
  }
  registered[action] = accel;
  config.shortcuts[action] = accel;
  saveConfig();
  shortcutStatus = { ...shortcutStatus, [action]: { ok: true } };
  broadcast('config:changed', config);
  broadcast('shortcut:status', shortcutStatus);
  return { ok: true, status: shortcutStatus };
}

function resetShortcuts() {
  for (const action of SHORTCUT_ACTIONS) {
    if (registered[action]) {
      try {
        globalShortcut.unregister(registered[action]);
      } catch (err) {
        /* ignore */
      }
      registered[action] = null;
    }
  }
  config.shortcuts = { ...DEFAULT_CONFIG.shortcuts };
  saveConfig();
  registerAllShortcuts();
  broadcast('config:changed', config);
  broadcast('shortcut:status', shortcutStatus);
  return { ok: true, status: shortcutStatus, shortcuts: config.shortcuts };
}

function speakClipboard() {
  const text = String(clipboard.readText() || '').trim();
  if (!text) {
    broadcast('app:toast', { type: 'warn', message: '剪贴板里没有可朗读的文字' });
    return;
  }
  performSpeak({ text, source: 'clipboard' }).then((res) => {
    if (res && !res.ok && !res.cancelled) {
      broadcast('app:toast', { type: 'error', message: res.error || '播报失败' });
    }
  });
}

// ---------------------------------------------------------------- LAN remote

async function getRemoteInfo() {
  const enabled = !!(config.remote && config.remote.enabled);
  const running = !!(remoteServer && remoteServer.running);
  const port = running ? remoteServer.port : 0;
  const addresses = running ? getLanAddresses().map((a) => a.address) : [];
  const urls = addresses.map((ip) => `http://${ip}:${port}`);
  const url = urls[0] || '';
  let qr = '';
  if (url) {
    if (qrCache.url === url && qrCache.dataUrl) qr = qrCache.dataUrl;
    else {
      try {
        qr = await QRCode.toDataURL(url, {
          errorCorrectionLevel: 'M',
          margin: 1,
          width: 260,
          color: { dark: '#0b0e13ff', light: '#ffffffff' }
        });
        qrCache = { url, dataUrl: qr };
      } catch (err) {
        qr = '';
      }
    }
  }
  return {
    enabled,
    running,
    port,
    configuredPort: config.remote.port,
    addresses,
    urls,
    url,
    qr,
    error: remoteServer ? remoteServer.error || '' : '',
    actualPortDiffers: running && port !== config.remote.port
  };
}

function remoteHandlers() {
  return {
    getState: async () => {
      await ensureSystemVoices(false);
      const target = currentTarget();
      return {
        ok: true,
        version: app.getVersion(),
        engine: target.engine,
        engineLabel: engineLabel(target.engine),
        voiceLabel: target.voiceLabel,
        phrases: phrases.map((p) => p.text),
        playing: { ...playState }
      };
    },
    speak: async (payload) => {
      const p = payload || {};
      return performSpeak({ text: p.text, engine: p.engine, voice: p.voice, speed: p.speed, source: 'remote' });
    },
    stop: async () => stopAllPlayback()
  };
}

async function configureRemoteNow() {
  const want = !!(config.remote && config.remote.enabled);
  const wantedPort = config.remote.port;

  if (remoteServer && (!want || remoteConfiguredPort !== wantedPort)) {
    await remoteServer.stop();
    remoteServer = null;
    remoteConfiguredPort = 0;
  }
  if (want && (!remoteServer || (!remoteServer.running && remoteServer.error))) {
    if (!remoteServer) remoteServer = createRemoteServer({ preferredPort: wantedPort, ...remoteHandlers() });
    await remoteServer.start();
    remoteConfiguredPort = wantedPort;
  }
  broadcast('remote:changed', await getRemoteInfo());
}

function scheduleRemoteConfigure() {
  remoteQueue = remoteQueue.then(() => configureRemoteNow()).catch((err) => {
    console.error('[remote] configure failed:', err);
  });
  return remoteQueue;
}

// ---------------------------------------------------------------- dev helpers

function attachDevTools(win, label) {
  if (!win || !win.webContents) return;
  const wc = win.webContents;
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const key = String(input.key || '').toLowerCase();
    const mod = input.control || input.meta;
    if (key === 'f12' || (mod && input.shift && key === 'i')) {
      event.preventDefault();
      if (wc.isDevToolsOpened()) wc.closeDevTools();
      else wc.openDevTools({ mode: 'detach' });
    } else if (mod && !input.alt && key === 'r') {
      event.preventDefault();
      if (input.shift) wc.reloadIgnoringCache();
      else wc.reload();
    }
  });
  // 把渲染进程的警告/错误同步打印到启动终端，方便在 Windows 终端里直接看到。
  wc.on('console-message', (...args) => {
    const ev = args[0];
    let level;
    let message;
    let line = 0;
    let source = '';
    if (ev && typeof ev === 'object' && 'message' in ev) {
      level = ev.level;
      message = ev.message;
      line = ev.lineNumber;
      source = ev.sourceId;
    } else {
      level = args[1];
      message = args[2];
      line = args[3];
      source = args[4];
    }
    if (level === 'warning' || level === 'error' || level === 2 || level === 3) {
      console.log(`[${label}:${level}] ${message}${source ? ` (${source}:${line})` : ''}`);
    }
  });
}

// ---------------------------------------------------------------- windows

// Hidden window that owns audio playback. Keeping it separate from the visible UI windows
// means playback (and the LAN remote) keeps working even if the main window is hidden/closed.
function createPlayerWindow() {
  if (playerWindow && !playerWindow.isDestroyed()) return;
  playerWindow = new BrowserWindow({
    width: 200,
    height: 120,
    show: false,
    skipTaskbar: true,
    focusable: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  playerWindow.loadFile(path.join(__dirname, '..', 'renderer', 'player.html'));
  playerWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
    }
  });
  playerWindow.on('closed', () => {
    playerWindow = null;
  });
  playerWindow.webContents.on('render-process-gone', () => {
    if (!isQuitting) {
      playerWindow = null;
      setTimeout(() => {
        if (!isQuitting) createPlayerWindow();
      }, 400);
    }
  });
}

function createMainWindow() {
  const options = {
    width: 1120,
    height: 750,
    minWidth: 920,
    minHeight: 620,
    show: false,
    title: '轻语 TTS',
    backgroundColor: '#0d1015',
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false
    }
  };
  if (IS_MAC) {
    options.titleBarStyle = 'hiddenInset';
    options.trafficLightPosition = { x: 20, y: 19 };
  } else if (IS_WIN) {
    options.titleBarStyle = 'hidden';
    options.titleBarOverlay = { color: '#0d1015', symbolColor: '#c8d0dc', height: 54 };
  }
  mainWindow = new BrowserWindow(options);
  if (DEV_MODE) attachDevTools(mainWindow, '主界面');
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    if (DEV_MODE) mainWindow.webContents.openDevTools({ mode: 'detach' });
  });
  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function createOverlayWindow() {
  overlayWindow = new BrowserWindow({
    width: 600,
    height: 360,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    hasShadow: false,
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false
    }
  });
  if (DEV_MODE) attachDevTools(overlayWindow, '浮窗');
  overlayWindow.setAlwaysOnTop(true, 'floating');
  if (IS_MAC) overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWindow.loadFile(path.join(__dirname, '..', 'renderer', 'overlay.html'));
  overlayWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      overlayWindow.hide();
    }
  });
  overlayWindow.on('blur', () => {
    if (!config.overlayAutoHide || process.env.QY_NO_AUTOHIDE) return;
    setTimeout(() => {
      if (overlayWindow && !overlayWindow.isDestroyed() && overlayWindow.isVisible() && !overlayWindow.isFocused()) {
        overlayWindow.hide();
      }
    }, 140);
  });
}

function showOverlay() {
  if (!overlayWindow || overlayWindow.isDestroyed()) return;
  try {
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    const area = display.workArea;
    const [w, h] = overlayWindow.getSize();
    const x = Math.round(area.x + (area.width - w) / 2);
    const y = Math.round(area.y + Math.max(20, area.height * 0.13));
    overlayWindow.setPosition(x, y);
  } catch (err) {
    /* ignore */
  }
  overlayWindow.show();
  overlayWindow.focus();
  overlayWindow.setAlwaysOnTop(true, 'floating');
  if (overlayWindow.webContents) overlayWindow.webContents.send('overlay:shown');
}

function hideOverlay() {
  if (overlayWindow && !overlayWindow.isDestroyed()) overlayWindow.hide();
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) createMainWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
}

function quitApp() {
  isQuitting = true;
  app.quit();
}

// ---------------------------------------------------------------- tray & menu

function createTray() {
  const iconName = IS_MAC ? 'trayTemplate.png' : 'tray.png';
  let img = nativeImage.createFromPath(path.join(__dirname, '..', '..', 'assets', iconName));
  if (IS_MAC) img.setTemplateImage(true);
  if (img.isEmpty()) img = nativeImage.createEmpty();
  tray = new Tray(img);
  tray.setToolTip('轻语 TTS');
  const menu = Menu.buildFromTemplate([
    { label: '打开主界面', click: () => showMainWindow() },
    { label: '快速输入', click: () => showOverlay() },
    { label: '朗读剪贴板', click: () => speakClipboard() },
    { type: 'separator' },
    { label: '停止播报', click: () => stopAllPlayback() },
    { type: 'separator' },
    { label: '退出轻语 TTS', click: () => quitApp() }
  ]);
  tray.setContextMenu(menu);
  if (!IS_MAC) tray.on('click', () => showMainWindow());
}

function buildAppMenu() {
  if (!IS_MAC) {
    Menu.setApplicationMenu(null);
    return;
  }
  const template = [
    {
      label: '轻语 TTS',
      submenu: [
        { role: 'about', label: '关于轻语 TTS' },
        { type: 'separator' },
        { role: 'hide', label: '隐藏轻语 TTS' },
        { role: 'hideOthers', label: '隐藏其他' },
        { role: 'unhide', label: '全部显示' },
        { type: 'separator' },
        { label: '退出轻语 TTS', accelerator: 'Command+Q', click: () => quitApp() }
      ]
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' }
      ]
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'close', label: '关闭窗口' }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------- state

async function ensureSystemVoices(force) {
  if (systemVoicesCache && !force) return systemVoicesCache;
  try {
    systemVoicesCache = await engines.listSystemVoices(!!force);
  } catch (err) {
    systemVoicesCache = [];
  }
  return systemVoicesCache;
}

async function stateSnapshot() {
  await ensureSystemVoices(false);
  return {
    config,
    phrases,
    edgeVoices: EDGE_VOICES,
    systemVoices: systemVoicesCache || [],
    volcVoices: { v20: VOLC_VOICES_20, v10: VOLC_VOICES_10 },
    shortcutStatus,
    remote: await getRemoteInfo(),
    player: playState,
    platform: process.platform,
    version: app.getVersion(),
    dataDir: DATA_DIR
  };
}

// ---------------------------------------------------------------- IPC

function setupIpc() {
  if (ipcReady) return;
  ipcReady = true;

  ipcMain.handle('app:get-state', async () => stateSnapshot());

  ipcMain.handle('tts:synthesize', async (_event, payload) => {
    const p = payload && typeof payload === 'object' ? payload : {};
    return performSpeak({ text: p.text, engine: p.engine, voice: p.voice, speed: p.speed, source: 'local' });
  });

  ipcMain.handle('tts:stop', async () => stopAllPlayback());

  ipcMain.on('player:state', (event, st) => {
    if (!st || typeof st !== 'object') return;
    playState = { ...playState, playing: !!st.playing };
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed() || win.webContents === event.sender) continue;
      try {
        win.webContents.send('player:state', playState);
      } catch (err) {
        /* ignore */
      }
    }
  });

  ipcMain.handle('config:set', async (_event, patch) => {
    if (!patch || typeof patch !== 'object') return config;
    const prevRemote = JSON.stringify(config.remote);
    const clean = { ...patch };
    delete clean.shortcuts;
    config = deepMerge(config, clean);
    normalizeConfig();
    saveConfig();
    broadcast('config:changed', config);
    if (JSON.stringify(config.remote) !== prevRemote) scheduleRemoteConfigure();
    return config;
  });

  ipcMain.handle('shortcut:set', (_event, payload) => {
    const { action, accel } = payload || {};
    return setShortcut(action, accel);
  });

  ipcMain.handle('shortcut:reset', () => resetShortcuts());

  ipcMain.handle('phrases:add', (_event, text) => {
    const t = String(text || '').trim();
    if (!t) return { ok: false, error: '常用语不能为空' };
    if (t.length > 500) return { ok: false, error: '常用语过长（最多 500 字）' };
    phrases.unshift({ id: crypto.randomUUID(), text: t, createdAt: Date.now() });
    savePhrases();
    broadcast('phrases:changed', phrases);
    return { ok: true, phrases };
  });

  ipcMain.handle('phrases:update', (_event, payload) => {
    const { id, text } = payload || {};
    const t = String(text || '').trim();
    if (!t) return { ok: false, error: '常用语不能为空' };
    const target = phrases.find((p) => p.id === id);
    if (!target) return { ok: false, error: '常用语不存在' };
    target.text = t.slice(0, 500);
    savePhrases();
    broadcast('phrases:changed', phrases);
    return { ok: true, phrases };
  });

  ipcMain.handle('phrases:remove', (_event, id) => {
    phrases = phrases.filter((p) => p.id !== id);
    savePhrases();
    broadcast('phrases:changed', phrases);
    return { ok: true, phrases };
  });

  ipcMain.handle('volc:test', async () => {
    if (!volcCredsReady()) return { ok: false, error: volcMissingMessage() };
    const target = currentTarget('volc');
    if (!target.voice) return { ok: false, error: '请填写音色 ID' };
    const baseName = `volc-test-${Date.now()}`;
    try {
      const result = await engines.synthesize('volc', {
        text: '你好，这是轻语 TTS 的豆包语音合成测试。',
        voice: target.voice,
        speed: 1,
        outDir: AUDIO_DIR,
        baseName,
        config
      });
      const size = fs.statSync(result.filePath).size;
      safeUnlink(result.filePath);
      return { ok: true, message: `连接成功，返回音频 ${(size / 1024).toFixed(1)} KB · ${target.voiceLabel}` };
    } catch (err) {
      for (const ext of ['mp3', 'wav', 'ogg', 'm4a']) safeUnlink(path.join(AUDIO_DIR, `${baseName}.${ext}`));
      return { ok: false, error: friendlyError('volc', err) };
    }
  });

  ipcMain.handle('remote:info', async () => getRemoteInfo());

  ipcMain.handle('remote:open', async (_event, targetUrl) => {
    const info = await getRemoteInfo();
    const url = typeof targetUrl === 'string' && /^http:\/\/[^/]+/.test(targetUrl) ? targetUrl : info.url;
    if (!url) return { ok: false, error: '遥控服务未开启' };
    await shell.openExternal(url);
    return { ok: true };
  });

  ipcMain.handle('app:copy', (_event, text) => {
    clipboard.writeText(String(text || ''));
    return { ok: true };
  });

  ipcMain.handle('app:open-data-dir', async () => {
    await shell.openPath(DATA_DIR);
    return { ok: true };
  });

  ipcMain.on('overlay:show', () => showOverlay());
  ipcMain.on('overlay:hide', () => hideOverlay());
}

// ---------------------------------------------------------------- lifecycle

app.on('second-instance', () => showMainWindow());

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (remoteServer) {
    try {
      remoteServer.stop();
    } catch (err) {
      /* ignore */
    }
  }
});

app.on('window-all-closed', () => {
  // Tray app: keep running until the user explicitly quits.
});

app.whenReady().then(async () => {
  app.setAboutPanelOptions({
    applicationName: '轻语 TTS',
    applicationVersion: app.getVersion(),
    copyright: '豆包语音 / Edge 语音 → 虚拟麦克风'
  });
  if (IS_WIN) app.setAppUserModelId('com.qingyu.tts');

  initStorage();
  setupIpc();

  try {
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => {
      callback(['media', 'audioCapture', 'speaker-selection'].includes(permission));
    });
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => {
      return ['media', 'audioCapture', 'speaker-selection'].includes(permission);
    });
  } catch (err) {
    /* ignore */
  }

  await ensureSystemVoices(false);
  buildAppMenu();
  createPlayerWindow();
  createMainWindow();
  createOverlayWindow();
  createTray();
  registerAllShortcuts();
  await scheduleRemoteConfigure();

  if (DEV_MODE) {
    const remoteInfo = await getRemoteInfo();
    console.log(`[轻语 TTS] 开发模式已启用 · v${app.getVersion()} · ${process.platform}`);
    console.log(`[轻语 TTS] 数据目录：${DATA_DIR}`);
    console.log(`[轻语 TTS] 局域网遥控：${remoteInfo.running ? remoteInfo.url || `端口 ${remoteInfo.port}` : '未启动'}`);
    console.log('[轻语 TTS] 快捷键：F12 / Ctrl+Shift+I 开发者工具，Ctrl+R 刷新，Ctrl+Shift+R 强制刷新');
  }

  app.on('activate', () => showMainWindow());
});

app.on('open-file', (event) => {
  event.preventDefault();
});
