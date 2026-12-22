'use strict';

/* global window, document, navigator, requestAnimationFrame */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const ENGINES = {
  volc: { label: '豆包语音' },
  edge: { label: 'Edge 语音' },
  system: { label: '系统语音' }
};

const S = {
  config: null,
  phrases: [],
  edgeVoices: [],
  systemVoices: [],
  volcVoices: { v20: [], v10: [] },
  shortcutStatus: {},
  remote: null,
  remoteWaiting: false,
  player: { playing: false, synthesizing: false, text: '', engine: '', voiceLabel: '' },
  platform: 'darwin',
  version: '0.2.0',
  dataDir: '',
  devices: { outputs: [] },
  editingPhraseId: null,
  editDraft: '',
  focusEdit: false,
  volcTesting: false,
  localBusy: false
};

let mainEventsBound = false;

// ------------------------------------------------------------------ utils

function esc(value) {
  return String(value === undefined || value === null ? '' : value).replace(/[&<>"']/g, (ch) => {
    switch (ch) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      case "'":
        return '&#39;';
      default:
        return ch;
    }
  });
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function fmtSpeed(value) {
  return `${Number(value).toFixed(2).replace(/\.?0+$/, '')}×`;
}

function fmtDateTime(ts) {
  const d = new Date(ts || Date.now());
  const now = new Date();
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return `今天 ${hm}`;
  const yest = new Date(now.getTime() - 86400000);
  if (d.getFullYear() === yest.getFullYear() && d.getMonth() === yest.getMonth() && d.getDate() === yest.getDate()) {
    return `昨天 ${hm}`;
  }
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`;
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

function localeLabel(locale) {
  const l = String(locale || '').replace('_', '-');
  const map = {
    'zh-CN': '中文（普通话）',
    'zh-TW': '中文（台湾）',
    'zh-HK': '粤语（香港）',
    'en-US': '英语（美国）',
    'en-GB': '英语（英国）',
    'en-AU': '英语（澳大利亚）',
    'en-IE': '英语（爱尔兰）',
    'en-IN': '英语（印度）',
    'en-ZA': '英语（南非）',
    'ja-JP': '日语',
    'ko-KR': '韩语'
  };
  if (map[l]) return map[l];
  if (l.startsWith('zh')) return `中文（${l}）`;
  return l || '其他';
}

function humanAccel(accel) {
  if (!accel) return '未设置';
  const isMac = S.platform === 'darwin';
  const parts = String(accel)
    .split('+')
    .map((p) => {
      if (p === 'CommandOrControl') return isMac ? '⌘' : 'Ctrl';
      if (p === 'Command' || p === 'Cmd' || p === 'Super' || p === 'Meta') return isMac ? '⌘' : 'Win';
      if (p === 'Control' || p === 'Ctrl') return isMac ? '⌃' : 'Ctrl';
      if (p === 'Shift') return isMac ? '⇧' : 'Shift';
      if (p === 'Alt' || p === 'Option') return isMac ? '⌥' : 'Alt';
      if (p === 'Space') return 'Space';
      if (p === 'Return' || p === 'Enter') return '⏎';
      if (p === 'Up') return '↑';
      if (p === 'Down') return '↓';
      if (p === 'Left') return '←';
      if (p === 'Right') return '→';
      if (p === 'Backspace') return '⌫';
      if (p === 'Delete') return '⌦';
      return p;
    });
  return parts.join(isMac ? '' : '+');
}

function normalizeKeyFromEvent(e) {
  const code = e.code || '';
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-2])$/.test(code)) return code;
  const map = {
    Space: 'Space',
    Enter: 'Return',
    NumpadEnter: 'Return',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    Home: 'Home',
    End: 'End',
    PageUp: 'PageUp',
    PageDown: 'PageDown',
    Comma: ',',
    Period: '.',
    Slash: '/',
    Semicolon: ';',
    Minus: '-',
    Equal: '=',
    BracketLeft: '[',
    BracketRight: ']',
    Backslash: '\\\\',
    Quote: "'"
  };
  return map[code] || null;
}

function paintRange(el, ratio) {
  if (!el) return;
  const pct = Math.max(0, Math.min(1, Number(ratio) || 0)) * 100;
  el.style.background = `linear-gradient(to right, #6d8bff 0%, #8c68ff ${pct}%, rgba(255,255,255,0.12) ${pct}%)`;
}

function toast(message, type = 'info') {
  const layer = $('#toastLayer');
  if (!layer) return;
  while (layer.children.length >= 3) layer.removeChild(layer.firstElementChild);
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<span class="toast-icon"></span><span>${esc(message)}</span>`;
  layer.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  const ms = type === 'error' ? 4800 : type === 'warn' ? 3600 : 2600;
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 260);
  }, ms);
}

// ------------------------------------------------------------------ config helpers

function normalizeClientConfig() {
  const c = S.config;
  if (!c) return;
  if (!['volc', 'edge', 'system'].includes(c.engine)) c.engine = 'edge';
  if (!c.volc || typeof c.volc !== 'object') c.volc = {};
  if (!['v3', 'v1'].includes(c.volc.mode)) c.volc.mode = 'v3';
  if (!c.volc.resourceId) c.volc.resourceId = 'seed-tts-2.0';
  if (!c.remote || typeof c.remote !== 'object') c.remote = { enabled: true, port: 8765 };
  if (!c.shortcuts || typeof c.shortcuts !== 'object') c.shortcuts = {};
  c.speed = Math.min(1.5, Math.max(0.5, Number(c.speed) || 1));
  c.overlayOpacity = Math.min(0.95, Math.max(0.35, Number(c.overlayOpacity) || 0.7));
  if (!c.outputDevice) c.outputDevice = 'default';
}

function volcCredsReady(cfg) {
  const v = (cfg && cfg.volc) || {};
  if (v.mode === 'v1') {
    return !!(String(v.v1AppId || '').trim() && String(v.v1Token || '').trim() && String(v.v1Voice || '').trim());
  }
  const hasKey = String(v.apiKey || '').trim() || (String(v.v1AppId || '').trim() && String(v.v1Token || '').trim());
  return !!(hasKey && String(v.speaker || '').trim());
}

function volcSpeakerFor(cfg) {
  const v = cfg.volc || {};
  return v.mode === 'v1' ? String(v.v1Voice || '').trim() : String(v.speaker || '').trim();
}

function volcListFor(cfg) {
  const v = cfg.volc || {};
  if (v.mode === 'v1') return S.volcVoices.v10 || [];
  return String(v.resourceId || '').startsWith('seed-tts-1.0') ? S.volcVoices.v10 || [] : S.volcVoices.v20 || [];
}

function ensureVolcVoice(cfg) {
  const v = cfg.volc;
  if (!v) return;
  if (String(v.mode) === 'v1') {
    if (!String(v.v1Voice || '').trim()) v.v1Voice = (S.volcVoices.v10[0] || {}).id || 'zh_female_shuangkuaisisi_moon_bigtts';
  } else if (!String(v.speaker || '').trim()) {
    v.speaker = (volcListFor(cfg)[0] || {}).id || 'zh_female_vv_uranus_bigtts';
  }
}

function resolveSystemVoice() {
  const list = S.systemVoices || [];
  if (!list.length) return '';
  const saved = S.config && S.config.systemVoice;
  if (saved && list.some((v) => v.id === saved)) return saved;
  const ting = list.find((v) => /^Tingting/i.test(v.id));
  if (ting) return ting.id;
  const zh = list.find((v) => v.locale === 'zh-CN');
  return (zh || list[0]).id;
}

function currentVoiceFor(engine) {
  if (engine === 'edge') return S.config.edgeVoice || 'zh-CN-XiaoyiNeural';
  if (engine === 'system') return resolveSystemVoice();
  return volcSpeakerFor(S.config);
}

function isBusy() {
  return !!(S.localBusy || (S.player && S.player.synthesizing));
}

function setTextIfIdle(sel, value) {
  const el = $(sel);
  if (!el || document.activeElement === el) return;
  if (el.value !== value) el.value = value;
}

function setSelectIfIdle(sel, value) {
  const el = $(sel);
  if (!el || document.activeElement === el) return;
  if (el.value !== value) el.value = value;
}

// ------------------------------------------------------------------ output device helpers

function cleanDeviceLabel(label) {
  return String(label || '')
    .replace(/^Default\s*-\s*/i, '')
    .trim();
}

function deviceById(deviceId) {
  return (S.devices.outputs || []).find((d) => d.deviceId === deviceId) || null;
}

function outputDisplayName(value) {
  const v = value || 'default';
  if (v === 'default') {
    const def = (S.devices.outputs || []).find((d) => d.deviceId === 'default');
    return def ? cleanDeviceLabel(def.label) : '系统默认输出';
  }
  const d = deviceById(v);
  return d ? cleanDeviceLabel(d.label) : '未知输出设备';
}

function isVirtualLabel(label) {
  return /blackhole|cable\s*input|vb-audio|voicemeeter|virtual|loopback/i.test(String(label || ''));
}

function findVirtualOutput() {
  return (S.devices.outputs || []).find((d) => d.deviceId !== 'default' && isVirtualLabel(d.label)) || null;
}

function isUsingVirtual() {
  const v = S.config && S.config.outputDevice;
  if (!v || v === 'default') return false;
  const d = deviceById(v);
  return !!(d && isVirtualLabel(d.label));
}

async function maybeAutoPickVirtual() {
  if (!S.config || S.config.outputPicked) return;
  const virt = findVirtualOutput();
  if (virt && S.config.outputDevice !== virt.deviceId) {
    S.config.outputDevice = virt.deviceId;
    try {
      await window.qy.setConfig({ outputDevice: virt.deviceId });
      renderOutputUI();
    } catch (err) {
      /* ignore */
    }
  }
}

// ------------------------------------------------------------------ rendering: engine & voice

function renderEngineControls() {
  const c = S.config;
  if (!c) return;
  const engine = c.engine;

  $$('#engineSeg .seg-btn').forEach((btn) => btn.classList.toggle('active', btn.dataset.engine === engine));

  renderVoiceSelect();

  const speed = Number(c.speed);
  const range = $('#speedRange');
  if (document.activeElement !== range) range.value = String(speed);
  $('#speedValue').textContent = fmtSpeed(speed);
  paintRange(range, (speed - 0.5) / (1.5 - 0.5));

  const qi = humanAccel(c.shortcuts && c.shortcuts.quickInput);
  $('#quickInputHint').textContent = qi;
  $('#hintOverlay').textContent = qi;
  $('#hintClipboard').textContent = humanAccel(c.shortcuts && c.shortcuts.speakClipboard);
}

function renderVoiceSelect() {
  const sel = $('#voiceSelect');
  const engine = S.config.engine;
  sel.innerHTML = '';
  if (engine === 'edge') {
    const groups = {};
    S.edgeVoices.forEach((v) => {
      if (!groups[v.locale]) groups[v.locale] = [];
      groups[v.locale].push(v);
    });
    Object.keys(groups).forEach((loc) => {
      const og = document.createElement('optgroup');
      og.label = localeLabel(loc);
      groups[loc].forEach((v) => {
        const o = document.createElement('option');
        o.value = v.id;
        o.textContent = `${v.name} · ${v.desc}`;
        og.appendChild(o);
      });
      sel.appendChild(og);
    });
    sel.value = S.config.edgeVoice;
  } else if (engine === 'system') {
    if (!S.systemVoices.length) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = '未找到系统语音';
      sel.appendChild(o);
    } else {
      const groups = {};
      S.systemVoices.forEach((v) => {
        if (!groups[v.locale]) groups[v.locale] = [];
        groups[v.locale].push(v);
      });
      Object.keys(groups).forEach((loc) => {
        const og = document.createElement('optgroup');
        og.label = localeLabel(loc);
        groups[loc].forEach((v) => {
          const o = document.createElement('option');
          o.value = v.id;
          o.textContent = v.name;
          og.appendChild(o);
        });
        sel.appendChild(og);
      });
      sel.value = resolveSystemVoice();
    }
  } else {
    const list = volcListFor(S.config);
    const current = volcSpeakerFor(S.config);
    const og = document.createElement('optgroup');
    og.label = S.config.volc.mode === 'v1' ? '豆包语音 · 旧版 V1 接口' : `豆包语音 · ${String(S.config.volc.resourceId).startsWith('seed-tts-2.0') ? '2.0' : '1.0'} 音色`;
    if (current && !list.some((v) => v.id === current)) {
      const o = document.createElement('option');
      o.value = current;
      o.textContent = `当前：${current}`;
      og.appendChild(o);
    }
    list.forEach((v) => {
      const o = document.createElement('option');
      o.value = v.id;
      o.textContent = `${v.name} · ${v.desc}`;
      og.appendChild(o);
    });
    if (!og.children.length) {
      const o = document.createElement('option');
      o.value = '';
      o.textContent = '请先在设置中填写音色 ID';
      og.appendChild(o);
    }
    sel.appendChild(og);
    sel.value = current || (list[0] ? list[0].id : '');
  }
}

function renderOutputUI() {
  if (!S.config) return;
  const target = outputDisplayName(S.config.outputDevice);
  const virtual = findVirtualOutput();
  const usingVirtual = isUsingVirtual();

  const dot = $('#outDot');
  dot.className = `engine-dot ${usingVirtual ? 'virtual' : ''}`;
  $('#outMiniTitle').textContent = usingVirtual ? '输出 · 虚拟麦克风' : '输出设备';
  $('#outMiniSub').textContent = target;

  const subtitle = $('#synthSubtitle');
  if (usingVirtual) subtitle.textContent = `合成后直接送入 ${target}，在语翼软件里把麦克风选为它即可。`;
  else subtitle.textContent = `当前输出到「${target}」，如需送入语翼软件请在设置里改用虚拟麦克风。`;

  const hint = $('#virtualHint');
  if (hint) {
    hint.textContent = usingVirtual
      ? `正在使用虚拟麦克风：${target}`
      : virtual
        ? `当前：${target}`
        : '未检测到虚拟声卡，可先安装 BlackHole（macOS）或 VB-Cable（Windows）';
  }
  const note = $('#virtualDeviceNote');
  if (note) {
    note.textContent = virtual ? `检测到虚拟麦克风：${cleanDeviceLabel(virtual.label)}` : '';
  }
  const btn = $('#btnUseVirtual');
  if (btn) {
    const show = !!(virtual && (!usingVirtual || S.config.outputDevice !== virtual.deviceId));
    btn.classList.toggle('hidden', !show);
  }

  const sel = $('#outputDeviceSelect');
  if (sel && document.activeElement !== sel) {
    const val = S.config.outputDevice || 'default';
    if (!Array.from(sel.options).some((o) => o.value === val)) {
      const o = document.createElement('option');
      o.value = val;
      o.textContent = `${val}（当前不可用）`;
      sel.appendChild(o);
    }
    sel.value = val;
  }
}

// ------------------------------------------------------------------ rendering: settings

function setCheck(sel, val) {
  const el = $(sel);
  if (el && el.checked !== !!val) el.checked = !!val;
}

function renderVolcDatalists() {
  const v = S.config.volc || {};
  const v3List = volcListFor({ volc: { mode: 'v3', resourceId: v.resourceId } });
  const dl = $('#volcVoiceList');
  if (dl) dl.innerHTML = v3List.map((x) => `<option value="${esc(x.id)}">${esc(`${x.name} · ${x.desc}`)}</option>`).join('');
  const dl1 = $('#volcVoiceListV1');
  if (dl1) dl1.innerHTML = (S.volcVoices.v10 || []).map((x) => `<option value="${esc(x.id)}">${esc(`${x.name} · ${x.desc}`)}</option>`).join('');
}

function renderSettingsVolc() {
  const v = S.config.volc || {};
  const mode = v.mode === 'v1' ? 'v1' : 'v3';
  setSelectIfIdle('#volcMode', mode);
  setTextIfIdle('#volcBaseUrl', v.baseUrl || '');
  setTextIfIdle('#volcApiKey', v.apiKey || '');
  setSelectIfIdle('#volcResource', v.resourceId || 'seed-tts-2.0');
  setTextIfIdle('#volcSpeaker', v.speaker || '');
  setTextIfIdle('#volcV1AppId', v.v1AppId || '');
  setTextIfIdle('#volcV1Token', v.v1Token || '');
  setTextIfIdle('#volcV1Cluster', v.v1Cluster || 'volcano_tts');
  setTextIfIdle('#volcV1Voice', v.v1Voice || '');
  $('#volcV3Fields').classList.toggle('hidden', mode !== 'v3');
  $('#volcV1Fields').classList.toggle('hidden', mode !== 'v1');
  renderVolcDatalists();
}

function renderShortcutRows() {
  $$('.hotkey-input').forEach((inp) => {
    if (document.activeElement === inp) return;
    const action = inp.dataset.action;
    const accel = S.config && S.config.shortcuts ? S.config.shortcuts[action] : '';
    inp.value = humanAccel(accel);
    inp.classList.remove('capturing', 'invalid');
  });
  $$('.hotkey-status').forEach((el) => {
    const action = el.dataset.statusFor;
    const st = S.shortcutStatus && S.shortcutStatus[action];
    if (!st) {
      el.textContent = '';
      el.className = 'hotkey-status';
      return;
    }
    el.textContent = st.ok ? '已生效' : '未生效';
    el.title = st.ok ? '' : st.error || '';
    el.className = `hotkey-status ${st.ok ? 'ok' : 'err'}`;
  });
}

function syncSettingsFields() {
  const c = S.config;
  if (!c) return;
  renderSettingsVolc();
  setCheck('#overlayAutoHide', c.overlayAutoHide !== false);
  setCheck('#remoteEnabled', !!(c.remote && c.remote.enabled));
  const range = $('#opacityRange');
  const opacityPct = Math.round(Number(c.overlayOpacity || 0.7) * 100);
  if (document.activeElement !== range && Number(range.value) !== opacityPct) range.value = String(opacityPct);
  $('#opacityValue').textContent = `${opacityPct}%`;
  paintRange(range, (opacityPct - 35) / (95 - 35));
  setTextIfIdle('#proxyInput', c.proxy || '');

  const portInput = $('#remotePort');
  if (document.activeElement !== portInput) portInput.value = String((c.remote && c.remote.port) || 8765);
  renderShortcutRows();
}

// ------------------------------------------------------------------ rendering: remote

function renderRemote() {
  const info = S.remote || { enabled: false, running: false };
  const waiting = S.remoteWaiting;
  const mini = $('#remoteMini');
  const panel = $('#remotePanel');

  if (mini) {
    if (info.running && info.url) {
      mini.innerHTML =
        `<img class="remote-mini-qr" src="${esc(info.qr || '')}" alt="遥控二维码">` +
        `<div class="remote-mini-info"><div class="remote-url">${esc(info.url)}</div>` +
        `<div class="remote-meta">手机扫码，或在同一 Wi-Fi 下用浏览器打开</div>` +
        `<div class="remote-mini-actions"><button class="ghost-btn" data-remote-act="copy">复制地址</button><button class="ghost-btn" data-remote-act="open">在浏览器打开</button></div></div>`;
    } else if (info.enabled && waiting) {
      mini.innerHTML = '<div class="empty-inline">遥控服务正在启动…</div>';
    } else if (info.enabled) {
      mini.innerHTML = `<div class="empty-inline">遥控服务未就绪：${esc(info.error || '请稍候重试')} <button class="link-btn" data-goto="settings">查看设置</button></div>`;
    } else {
      mini.innerHTML = '<div class="empty-inline">遥控页面未开启，去「设置 → 局域网遥控」打开。</div>';
    }
  }

  if (panel) {
    if (!info.enabled) {
      panel.innerHTML = '<div class="empty-inline">遥控页面已关闭。打开开关后这里会出现访问地址和二维码。</div>';
    } else if (waiting) {
      panel.innerHTML = '<div class="empty-inline">正在重启遥控服务…</div>';
    } else if (info.running && info.url) {
      const extras = (info.urls || []).slice(1);
      panel.innerHTML =
        `<div class="remote-panel-body"><img class="remote-qr" src="${esc(info.qr || '')}" alt="遥控二维码"><div class="remote-panel-info">` +
        `<div class="remote-url">${esc(info.url)}</div>` +
        `<div class="remote-meta">手机扫码，或在同一 Wi-Fi 下用浏览器打开这个地址</div>` +
        (info.actualPortDiffers ? `<div class="remote-meta remote-warn">端口 ${esc(info.configuredPort)} 被占用，已改用 ${esc(info.port)}</div>` : '') +
        `<div class="remote-actions"><button class="ghost-btn" data-remote-act="copy">复制地址</button><button class="ghost-btn" data-remote-act="open">在浏览器打开</button></div>` +
        (extras.length ? `<div class="remote-extra">其他可用地址：${extras.map(esc).join('、')}</div>` : '') +
        `</div></div>`;
    } else {
      panel.innerHTML = `<div class="remote-error">遥控页面启动失败：${esc(info.error || '未知错误')}</div>`;
    }
  }
}

// ------------------------------------------------------------------ rendering: phrases & misc

function renderSynthPhrases() {
  const box = $('#synthPhrases');
  if (!box) return;
  const list = (S.phrases || []).slice(0, 6);
  if (!list.length) {
    box.innerHTML = '<div class="empty-inline">还没有常用语，<button class="link-btn" data-goto="phrases">去添加</button></div>';
    return;
  }
  box.innerHTML = list.map((p) => `<button class="chip" data-speak-phrase-id="${esc(p.id)}" title="点击直接播报">${esc(p.text)}</button>`).join('');
}

function renderPhrases() {
  const list = $('#phrasesList');
  if (!list) return;
  if (!S.phrases.length) {
    list.innerHTML =
      '<div class="empty"><div class="empty-title">还没有常用语</div><div>添加后会同步出现在浮窗和手机遥控页</div></div>';
    return;
  }
  list.innerHTML = S.phrases
    .map((p) => {
      if (S.editingPhraseId === p.id) {
        return (
          `<div class="phrase-item editing" data-phrase-id="${esc(p.id)}">` +
          `<div class="phrase-content"><textarea class="phrase-edit-area" data-edit-area spellcheck="false" maxlength="500">${esc(S.editDraft)}</textarea>` +
          `<div class="phrase-edit-actions"><button class="primary-btn" data-act="save">保存</button><button class="ghost-btn" data-act="cancel">取消</button></div></div>` +
          `</div>`
        );
      }
      return (
        `<div class="phrase-item" data-phrase-id="${esc(p.id)}">` +
        `<div class="phrase-content"><div class="phrase-text">${esc(p.text)}</div><div class="phrase-date">添加于 ${esc(fmtDateTime(p.createdAt))}</div></div>` +
        `<div class="phrase-actions"><button class="phrase-act speak" data-act="speak">播报</button><button class="phrase-act" data-act="edit">编辑</button><button class="phrase-act danger" data-act="delete">删除</button></div>` +
        `</div>`
      );
    })
    .join('');

  const area = $('.phrase-edit-area', list);
  if (area) {
    area.focus();
    if (S.focusEdit) {
      S.focusEdit = false;
      try {
        area.setSelectionRange(area.value.length, area.value.length);
      } catch (err) {
        /* ignore */
      }
    }
  }
}

function updateCounts() {
  const pc = $('#phrasesCount');
  if (pc) pc.textContent = String(S.phrases.length);
}

function updateCharCount() {
  const input = $('#ttsInput');
  $('#charCount').textContent = `${input.value.length} / 2000`;
}

function renderStatic() {
  const ver = `v${S.version || '0.2.0'}`;
  const vt = $('#versionText');
  const av = $('#aboutVersion');
  if (vt) vt.textContent = ver;
  if (av) av.textContent = ver;
}

function renderPlayerStatus() {
  const status = $('#outputStatus');
  if (!status) return;
  const busy = isBusy();
  const playing = !!(S.player && S.player.playing && !busy);
  status.classList.toggle('idle', !busy && !playing);
  status.classList.toggle('synth', busy);
  status.classList.toggle('playing', playing);
  const text = $('#outputStatusText');
  if (busy) text.textContent = '合成中…';
  else if (playing) text.textContent = `正在输出 → ${outputDisplayName(S.config.outputDevice)}`;
  else text.textContent = '就绪';

  const stopBtn = $('#btnStopPlayback');
  if (stopBtn) stopBtn.classList.toggle('hidden', !(busy || playing));

  const btn = $('#btnSpeak');
  btn.classList.toggle('loading', busy);
  btn.disabled = busy;
  $('#btnSpeakText').textContent = busy ? '合成中…' : '播报';
}

// ------------------------------------------------------------------ actions

async function speakText(rawText) {
  const text = String(rawText === undefined || rawText === null ? $('#ttsInput').value : rawText).trim();
  if (!text) {
    toast('请输入要播报的文字', 'warn');
    $('#ttsInput').focus();
    return;
  }
  if (text.length > 2000) {
    toast('文字过长，请控制在 2000 字以内', 'warn');
    return;
  }
  if (isBusy()) {
    toast('正在合成，请稍候…', 'warn');
    return;
  }
  if (S.config.engine === 'volc' && !volcCredsReady(S.config)) {
    toast('请先在「设置 → 豆包 / 火山引擎 TTS」填写凭证并测试', 'warn');
    switchPage('settings');
    return;
  }
  const engine = S.config.engine;
  const voice = currentVoiceFor(engine);
  S.localBusy = true;
  renderPlayerStatus();
  try {
    const res = await window.qy.synthesize({ text, engine, voice, speed: Number(S.config.speed) });
    if (!res || !res.ok) {
      if (!(res && res.cancelled)) toast((res && res.error) || '播报失败', 'error');
    }
  } catch (err) {
    toast('播报失败：' + ((err && err.message) || err), 'error');
  } finally {
    S.localBusy = false;
    renderPlayerStatus();
  }
}

async function stopPlayback() {
  try {
    await window.qy.stop();
  } catch (err) {
    /* ignore */
  }
}

async function selectEngine(engine) {
  if (!ENGINES[engine] || isBusy()) return;
  if (S.config.engine === engine) return;
  if (engine === 'volc' && !volcCredsReady(S.config)) {
    toast('请先在设置中填写豆包 / 火山引擎凭证，并点击「保存并测试」', 'warn');
    switchPage('settings');
    return;
  }
  const patch = { engine };
  S.config.engine = engine;
  if (engine === 'system') {
    const v = resolveSystemVoice();
    if (v && S.config.systemVoice !== v) {
      S.config.systemVoice = v;
      patch.systemVoice = v;
    }
  }
  if (engine === 'volc') ensureVolcVoice(S.config);
  renderConfigDependentUI();
  await window.qy.setConfig(patch);
}

async function onVoiceChange() {
  const engine = S.config.engine;
  const voice = $('#voiceSelect').value;
  if (!voice) return;
  if (engine === 'edge') {
    S.config.edgeVoice = voice;
    await window.qy.setConfig({ edgeVoice: voice });
  } else if (engine === 'system') {
    S.config.systemVoice = voice;
    await window.qy.setConfig({ systemVoice: voice });
  } else {
    const key = S.config.volc.mode === 'v1' ? 'v1Voice' : 'speaker';
    S.config.volc[key] = voice;
    await window.qy.setConfig({ volc: { [key]: voice } });
  }
}

// ------------------------------------------------------------------ phrases

async function addPhrase() {
  const input = $('#phraseNewInput');
  const text = input.value.trim();
  if (!text) {
    toast('请输入常用语内容', 'warn');
    input.focus();
    return;
  }
  const res = await window.qy.addPhrase(text);
  if (!res || !res.ok) {
    toast((res && res.error) || '添加失败', 'error');
    return;
  }
  input.value = '';
  S.phrases = res.phrases || S.phrases;
  renderPhrases();
  renderSynthPhrases();
  updateCounts();
  toast('已添加常用语', 'success');
}

function bindPhrases() {
  $('#btnAddPhrase').addEventListener('click', addPhrase);
  $('#phraseNewInput').addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (!e.isComposing) addPhrase();
    }
  });

  $('#phrasesList').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const itemEl = e.target.closest('[data-phrase-id]');
    if (!itemEl) return;
    const id = itemEl.dataset.phraseId;
    const act = btn.dataset.act;
    const phrase = S.phrases.find((p) => p.id === id);
    if (act === 'speak') {
      if (phrase) speakText(phrase.text);
    } else if (act === 'edit') {
      S.editingPhraseId = id;
      S.editDraft = phrase ? phrase.text : '';
      S.focusEdit = true;
      renderPhrases();
    } else if (act === 'cancel') {
      S.editingPhraseId = null;
      S.editDraft = '';
      renderPhrases();
    } else if (act === 'save') {
      const text = S.editDraft.trim();
      if (!text) {
        toast('常用语不能为空', 'warn');
        return;
      }
      const res = await window.qy.updatePhrase(id, text);
      if (res && res.ok) {
        S.phrases = res.phrases || S.phrases;
        S.editingPhraseId = null;
        S.editDraft = '';
        renderPhrases();
        renderSynthPhrases();
        updateCounts();
        toast('已保存', 'success');
      } else {
        toast((res && res.error) || '保存失败', 'error');
      }
    } else if (act === 'delete') {
      const res = await window.qy.removePhrase(id);
      if (res && res.ok) {
        S.phrases = res.phrases || S.phrases;
        if (S.editingPhraseId === id) {
          S.editingPhraseId = null;
          S.editDraft = '';
        }
        renderPhrases();
        renderSynthPhrases();
        updateCounts();
        toast('已删除常用语', 'info');
      }
    }
  });

  $('#phrasesList').addEventListener('input', (e) => {
    if (e.target && e.target.matches && e.target.matches('[data-edit-area]')) {
      S.editDraft = e.target.value;
    }
  });
}

// ------------------------------------------------------------------ devices

async function refreshDevices(notify) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const outputs = devices.filter((d) => d.kind === 'audiooutput');
    S.devices = { outputs };

    const outSel = $('#outputDeviceSelect');
    if (outSel) {
      const prev = (S.config && S.config.outputDevice) || 'default';
      outSel.innerHTML =
        '<option value="default">系统默认输出</option>' +
        outputs
          .filter((d) => d.deviceId !== 'default')
          .map((d, i) => `<option value="${esc(d.deviceId)}">${esc(cleanDeviceLabel(d.label) || `扬声器 ${i + 1}`)}</option>`)
          .join('');
      if (prev !== 'default' && !Array.from(outSel.options).some((o) => o.value === prev)) {
        const o = document.createElement('option');
        o.value = prev;
        o.textContent = `${prev}（当前不可用）`;
        outSel.appendChild(o);
      }
      if (document.activeElement !== outSel) outSel.value = prev;
    }

    await maybeAutoPickVirtual();
    renderOutputUI();
    if (notify) toast(`已刷新输出设备：共 ${outputs.length} 个`, 'info');
  } catch (err) {
    if (notify) toast('读取输出设备失败：' + ((err && err.message) || err), 'error');
  }
}

// ------------------------------------------------------------------ volc settings

function collectVolcForm() {
  return {
    mode: $('#volcMode').value === 'v1' ? 'v1' : 'v3',
    apiKey: $('#volcApiKey').value.trim(),
    resourceId: $('#volcResource').value,
    speaker: $('#volcSpeaker').value.trim(),
    v1AppId: $('#volcV1AppId').value.trim(),
    v1Token: $('#volcV1Token').value.trim(),
    v1Cluster: $('#volcV1Cluster').value.trim() || 'volcano_tts',
    v1Voice: $('#volcV1Voice').value.trim(),
    baseUrl: $('#volcBaseUrl').value.trim()
  };
}

async function saveVolcForm(extra) {
  const form = collectVolcForm();
  if (form.mode === 'v3' && !form.speaker) {
    form.speaker = (S.volcVoices.v20[0] || {}).id || 'zh_female_vv_uranus_bigtts';
  }
  if (form.mode === 'v1' && !form.v1Voice) {
    form.v1Voice = (S.volcVoices.v10[0] || {}).id || 'zh_female_shuangkuaisisi_moon_bigtts';
  }
  S.config.volc = { ...(S.config.volc || {}), ...form };
  renderConfigDependentUI();
  const payload = { volc: form };
  if (extra && typeof extra === 'object') Object.assign(payload, extra);
  return window.qy.setConfig(payload);
}

async function testVolc() {
  if (S.volcTesting) return;
  S.volcTesting = true;
  const btn = $('#btnVolcTest');
  const out = $('#volcTestResult');
  btn.disabled = true;
  btn.textContent = '测试中…';
  out.className = 'test-result';
  out.textContent = '正在请求豆包语音接口…';
  try {
    await saveVolcForm();
    const res = await window.qy.volcTest();
    if (res && res.ok) {
      out.className = 'test-result ok';
      out.textContent = res.message || '连接成功';
      if (S.config.engine !== 'volc') {
        S.config.engine = 'volc';
        ensureVolcVoice(S.config);
        await window.qy.setConfig({ engine: 'volc' });
      }
      toast('豆包语音连接成功，已切换为豆包语音', 'success');
    } else {
      out.className = 'test-result err';
      out.textContent = (res && res.error) || '测试失败';
    }
  } catch (err) {
    out.className = 'test-result err';
    out.textContent = '测试失败：' + ((err && err.message) || err);
  } finally {
    S.volcTesting = false;
    btn.disabled = false;
    btn.textContent = '保存并测试';
  }
}

function bindVolcSettings() {
  const textIds = ['volcApiKey', 'volcSpeaker', 'volcV1AppId', 'volcV1Token', 'volcV1Cluster', 'volcV1Voice', 'volcBaseUrl'];
  textIds.forEach((id) => {
    const el = $(`#${id}`);
    if (el) el.addEventListener('change', () => saveVolcForm().catch(() => {}));
  });
  $('#volcMode').addEventListener('change', () => {
    saveVolcForm().catch(() => {});
  });
  $('#volcResource').addEventListener('change', () => {
    const res = $('#volcResource').value;
    const list = String(res).startsWith('seed-tts-1.0') ? S.volcVoices.v10 : S.volcVoices.v20;
    const other = String(res).startsWith('seed-tts-1.0') ? S.volcVoices.v20 : S.volcVoices.v10;
    const cur = $('#volcSpeaker').value.trim();
    if ((!cur || other.some((v) => v.id === cur)) && list[0]) {
      $('#volcSpeaker').value = list[0].id;
    }
    saveVolcForm().catch(() => {});
  });
  $('#btnVolcTest').addEventListener('click', testVolc);
}

// ------------------------------------------------------------------ hotkeys

function initHotkeyInputs() {
  $$('.hotkey-input').forEach((inp) => {
    inp.addEventListener('focus', () => {
      inp.dataset.capturing = '1';
      inp.classList.add('capturing');
      inp.classList.remove('invalid');
      inp.value = '请按下新的组合键…';
    });
    inp.addEventListener('blur', () => {
      inp.dataset.capturing = '';
      inp.classList.remove('capturing');
      renderShortcutRows();
    });
    inp.addEventListener('keydown', async (e) => {
      if (inp.dataset.capturing !== '1') return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        inp.blur();
        return;
      }
      if (['Control', 'Shift', 'Alt', 'Meta', 'CapsLock', 'OS'].includes(e.key)) {
        const mods = [];
        if (e.metaKey || e.ctrlKey) mods.push(S.platform === 'darwin' ? '⌘' : 'Ctrl');
        if (e.altKey) mods.push(S.platform === 'darwin' ? '⌥' : 'Alt');
        if (e.shiftKey) mods.push(S.platform === 'darwin' ? '⇧' : 'Shift');
        if (mods.length) inp.value = `${mods.join(S.platform === 'darwin' ? '' : '+')} + …`;
        return;
      }
      const key = normalizeKeyFromEvent(e);
      if (!key) return;
      const mods = [];
      if (e.metaKey || e.ctrlKey) mods.push('CommandOrControl');
      if (e.altKey) mods.push('Alt');
      if (e.shiftKey) mods.push('Shift');
      if (!mods.length && !/^F([1-9]|1[0-2])$/.test(key)) {
        inp.value = '需要包含 ⌘/Ctrl/Alt/Shift';
        inp.classList.add('invalid');
        return;
      }
      const accel = [...mods, key].join('+');
      inp.value = humanAccel(accel);
      const action = inp.dataset.action;
      try {
        const res = await window.qy.setShortcut(action, accel);
        if (res && res.ok) {
          S.config.shortcuts[action] = accel;
          if (res.status) S.shortcutStatus = res.status;
          renderShortcutRows();
          inp.blur();
          toast('快捷键已更新', 'success');
        } else {
          inp.classList.add('invalid');
          inp.value = (res && res.error) || '设置失败';
          setTimeout(() => {
            if (document.activeElement === inp) inp.blur();
            renderShortcutRows();
          }, 1500);
        }
      } catch (err) {
        inp.classList.add('invalid');
        inp.value = '设置失败';
      }
    });
  });
}

// ------------------------------------------------------------------ events

function switchPage(page) {
  if (!['synth', 'phrases', 'settings'].includes(page)) return;
  $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.page === page));
  $$('.page').forEach((sec) => sec.classList.toggle('active', sec.id === `page-${page}`));
}

function renderConfigDependentUI() {
  if (!S.config) return;
  normalizeClientConfig();
  renderEngineControls();
  renderOutputUI();
  syncSettingsFields();
  renderRemote();
  renderSynthPhrases();
  renderPlayerStatus();
  updateCharCount();
}

function bindSettings() {
  bindVolcSettings();

  const opacityRange = $('#opacityRange');
  opacityRange.addEventListener('input', () => {
    const val = Number(opacityRange.value);
    S.config.overlayOpacity = val / 100;
    $('#opacityValue').textContent = `${val}%`;
    paintRange(opacityRange, (val - 35) / (95 - 35));
  });
  opacityRange.addEventListener('change', () => {
    window.qy.setConfig({ overlayOpacity: Number(opacityRange.value) / 100 }).catch(() => {});
  });

  $('#overlayAutoHide').addEventListener('change', (e) => {
    S.config.overlayAutoHide = e.target.checked;
    window.qy.setConfig({ overlayAutoHide: e.target.checked }).catch(() => {});
  });

  $('#btnPreviewOverlay').addEventListener('click', () => window.qy.showOverlay());

  $('#proxyInput').addEventListener('change', (e) => {
    const value = e.target.value.trim();
    S.config.proxy = value;
    window.qy.setConfig({ proxy: value }).catch(() => {});
  });

  $('#outputDeviceSelect').addEventListener('change', async (e) => {
    const value = e.target.value || 'default';
    S.config.outputDevice = value;
    S.config.outputPicked = true;
    renderOutputUI();
    await window.qy.setConfig({ outputDevice: value, outputPicked: true });
    renderOutputUI();
    toast(value === 'default' ? '已切换为系统默认输出' : `已切换输出：${outputDisplayName(value)}`, 'success');
  });

  $('#btnUseVirtual').addEventListener('click', async () => {
    const virt = findVirtualOutput();
    if (!virt) return;
    S.config.outputDevice = virt.deviceId;
    S.config.outputPicked = true;
    await window.qy.setConfig({ outputDevice: virt.deviceId, outputPicked: true });
    renderOutputUI();
    toast(`已选用虚拟麦克风：${cleanDeviceLabel(virt.label)}`, 'success');
  });

  $('#remoteEnabled').addEventListener('change', async (e) => {
    const enabled = e.target.checked;
    S.config.remote = { ...(S.config.remote || {}), enabled };
    S.remoteWaiting = true;
    if (S.remote) {
      S.remote = { ...S.remote, enabled, running: enabled ? S.remote.running : false };
    }
    renderRemote();
    await window.qy.setConfig({ remote: { enabled } });
    toast(enabled ? '正在启动遥控页面…' : '遥控页面已关闭', 'info');
  });

  const portInput = $('#remotePort');
  const applyPort = async () => {
    let val = parseInt(portInput.value, 10);
    if (!Number.isFinite(val) || val < 1024 || val > 65535) {
      val = (S.config.remote && S.config.remote.port) || 8765;
      portInput.value = String(val);
      toast('端口需在 1024–65535 之间', 'warn');
      return;
    }
    if (S.config.remote && S.config.remote.port === val) return;
    S.config.remote = { ...(S.config.remote || {}), port: val };
    S.remoteWaiting = true;
    if (S.remote) S.remote = { ...S.remote, running: false };
    renderRemote();
    await window.qy.setConfig({ remote: { port: val } });
  };
  portInput.addEventListener('change', () => {
    applyPort().catch(() => {});
  });

  $('#btnResetShortcuts').addEventListener('click', async () => {
    try {
      const res = await window.qy.resetShortcuts();
      if (res && res.ok) {
        S.config.shortcuts = res.shortcuts || S.config.shortcuts;
        S.shortcutStatus = res.status || S.shortcutStatus;
        renderConfigDependentUI();
        toast('已恢复默认快捷键', 'success');
      }
    } catch (err) {
      toast('恢复默认快捷键失败', 'error');
    }
  });

  initHotkeyInputs();
}

function bindEvents() {
  $$('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchPage(btn.dataset.page));
  });

  document.addEventListener('click', async (e) => {
    const goto = e.target.closest && e.target.closest('[data-goto]');
    if (goto) {
      switchPage(goto.dataset.goto);
      return;
    }
    const actEl = e.target.closest && e.target.closest('[data-remote-act]');
    if (actEl) {
      const info = S.remote || {};
      if (!info.url) return;
      if (actEl.dataset.remoteAct === 'copy') {
        const res = await window.qy.copyText(info.url);
        if (res && res.ok) toast('已复制遥控地址', 'success');
      } else if (actEl.dataset.remoteAct === 'open') {
        await window.qy.openRemote(info.url);
      }
    }
  });

  const ttsInput = $('#ttsInput');
  ttsInput.addEventListener('input', updateCharCount);
  ttsInput.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (!e.isComposing) speakText();
    }
  });
  $('#btnSpeak').addEventListener('click', () => speakText());
  $('#btnStopPlayback').addEventListener('click', stopPlayback);
  $('#btnOpenOverlay').addEventListener('click', () => window.qy.showOverlay());

  $('#engineSeg').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (btn && btn.dataset.engine) selectEngine(btn.dataset.engine);
  });
  $('#voiceSelect').addEventListener('change', onVoiceChange);

  const range = $('#speedRange');
  range.addEventListener('input', () => {
    const val = Number(range.value);
    S.config.speed = val;
    $('#speedValue').textContent = fmtSpeed(val);
    paintRange(range, (val - 0.5) / (1.5 - 0.5));
  });
  range.addEventListener('change', () => {
    window.qy.setConfig({ speed: Number(range.value) }).catch(() => {});
  });

  $('#synthPhrases').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-speak-phrase-id]');
    if (chip) {
      const p = S.phrases.find((x) => x.id === chip.dataset.speakPhraseId);
      if (p) speakText(p.text);
    }
  });

  bindPhrases();
  bindSettings();
}

function bindMainEvents() {
  if (mainEventsBound) return;
  mainEventsBound = true;
  window.qy.on('config:changed', (cfg) => {
    if (!cfg) return;
    S.config = cfg;
    normalizeClientConfig();
    renderConfigDependentUI();
  });
  window.qy.on('phrases:changed', (list) => {
    S.phrases = Array.isArray(list) ? list : [];
    renderPhrases();
    renderSynthPhrases();
    updateCounts();
  });
  window.qy.on('remote:changed', (info) => {
    S.remote = info || null;
    S.remoteWaiting = false;
    renderRemote();
  });
  window.qy.on('shortcut:status', (st) => {
    S.shortcutStatus = st || {};
    renderShortcutRows();
  });
  window.qy.on('player:state', (st) => {
    if (!st) return;
    S.player = { ...S.player, ...st };
    renderPlayerStatus();
  });
  window.qy.on('player:play', () => {
    renderPlayerStatus();
  });
  window.qy.on('player:stop', () => {
    S.player.playing = false;
    renderPlayerStatus();
  });
  window.qy.on('app:toast', (data) => {
    if (data && data.message) toast(data.message, data.type === 'warn' ? 'warn' : data.type || 'info');
  });
}

async function init() {
  document.body.classList.add('platform-' + (window.qy && window.qy.platform ? window.qy.platform : 'darwin'));
  bindEvents();
  try {
    const st = await window.qy.getState();
    S.config = st.config;
    normalizeClientConfig();
    S.phrases = Array.isArray(st.phrases) ? st.phrases : [];
    S.edgeVoices = Array.isArray(st.edgeVoices) ? st.edgeVoices : [];
    S.systemVoices = Array.isArray(st.systemVoices) ? st.systemVoices : [];
    S.volcVoices = st.volcVoices || { v20: [], v10: [] };
    S.shortcutStatus = st.shortcutStatus || {};
    S.remote = st.remote || null;
    S.player = st.player || S.player;
    S.platform = st.platform || 'darwin';
    S.version = st.version || '0.2.0';
    S.dataDir = st.dataDir || '';
    ensureVolcVoice(S.config);
    renderStatic();
    renderPhrases();
    updateCounts();
    renderConfigDependentUI();
    await refreshDevices(false);
  } catch (err) {
    toast('初始化失败：' + ((err && err.message) || err), 'error');
  }
  bindMainEvents();
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', () => refreshDevices(false));
  }
}

document.addEventListener('DOMContentLoaded', init);
