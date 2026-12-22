'use strict';

/* global window, document */

const $ = (sel, root = document) => root.querySelector(sel);

const O = {
  state: null,
  busy: false,
  player: { playing: false, synthesizing: false },
  errorTimer: null
};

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

function normalizeConfig(cfg) {
  const c = cfg || {};
  if (!['volc', 'edge', 'system'].includes(c.engine)) c.engine = 'edge';
  if (!c.volc || typeof c.volc !== 'object') c.volc = {};
  if (!c.shortcuts) c.shortcuts = {};
  return c;
}

function applyOpacity(cfg) {
  const v = Math.min(0.95, Math.max(0.35, Number(cfg && cfg.overlayOpacity) || 0.7));
  document.documentElement.style.setProperty('--ov-alpha', v.toFixed(2));
}

function volcSpeakerFor(cfg) {
  const v = cfg.volc || {};
  return v.mode === 'v1' ? String(v.v1Voice || '').trim() : String(v.speaker || '').trim();
}

function volcListFor(cfg) {
  const v = cfg.volc || {};
  if (v.mode === 'v1') return (O.state && O.state.volcVoices && O.state.volcVoices.v10) || [];
  const res = String(v.resourceId || '');
  const vv = (O.state && O.state.volcVoices) || { v20: [], v10: [] };
  return res.startsWith('seed-tts-1.0') ? vv.v10 : vv.v20;
}

function resolveSystemVoice() {
  const st = O.state || {};
  const list = st.systemVoices || [];
  if (!list.length) return '';
  const saved = st.config.systemVoice;
  if (saved && list.some((v) => v.id === saved)) return saved;
  const ting = list.find((v) => /^Tingting/i.test(v.id));
  if (ting) return ting.id;
  const zh = list.find((v) => v.locale === 'zh-CN');
  return (zh || list[0]).id;
}

function showError(message) {
  const el = $('#ovError');
  if (!el) return;
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(O.errorTimer);
  O.errorTimer = setTimeout(() => el.classList.add('hidden'), 5200);
}

function hideError() {
  const el = $('#ovError');
  if (el) el.classList.add('hidden');
  clearTimeout(O.errorTimer);
}

function renderVoices() {
  const st = O.state;
  if (!st) return;
  const cfg = st.config;
  const sel = $('#ovVoice');
  const prev = sel.value;
  sel.innerHTML = '';

  const addGroup = (label, engine, items) => {
    if (!items.length) return;
    const og = document.createElement('optgroup');
    og.label = label;
    items.forEach((it) => {
      const o = document.createElement('option');
      o.value = `${engine}::${it.value}`;
      o.textContent = it.label;
      og.appendChild(o);
    });
    sel.appendChild(og);
  };

  // 豆包语音
  const vv = st.volcVoices || { v20: [], v10: [] };
  const volcList = volcListFor(cfg);
  const curVolc = volcSpeakerFor(cfg);
  const volcItems = [];
  if (curVolc && !volcList.some((v) => v.id === curVolc)) {
    volcItems.push({ value: curVolc, label: `豆包 · 当前 ${curVolc}` });
  }
  volcList.forEach((v) => volcItems.push({ value: v.id, label: `豆包 · ${v.name}（${v.desc}）` }));
  if (vv && volcItems.length) addGroup('豆包语音', 'volc', volcItems);

  // Edge
  addGroup(
    'Edge 语音',
    'edge',
    (st.edgeVoices || []).map((v) => ({ value: v.id, label: `Edge · ${v.name}（${v.desc}）` }))
  );

  // 系统
  addGroup(
    '系统语音',
    'system',
    (st.systemVoices || []).map((v) => ({ value: v.id, label: `系统 · ${v.name}` }))
  );

  let current = '';
  if (cfg.engine === 'volc') current = `volc::${curVolc}`;
  else if (cfg.engine === 'edge') current = `edge::${cfg.edgeVoice || ''}`;
  else current = `system::${resolveSystemVoice()}`;

  const has = (val) => Array.from(sel.options).some((o) => o.value === val);
  if (has(current)) sel.value = current;
  else if (has(prev)) sel.value = prev;
  else if (sel.options.length) sel.selectedIndex = 0;
}

function renderPhrases() {
  const box = $('#ovPhrases');
  const list = ((O.state && O.state.phrases) || []).slice(0, 12);
  if (!list.length) {
    box.innerHTML = '<span class="ov-chip-empty">暂无常用语 · 在主界面「常用语」中添加</span>';
    return;
  }
  box.innerHTML = list
    .map((p) => `<button class="ov-chip" data-phrase-id="${esc(p.id)}" title="点击直接播报">${esc(p.text)}</button>`)
    .join('');
}

function currentSelection() {
  const val = $('#ovVoice').value || '';
  const idx = val.indexOf('::');
  if (idx < 0) return { engine: 'edge', voice: '' };
  return { engine: val.slice(0, idx), voice: val.slice(idx + 2) };
}

function updateSpeakBtn() {
  const busy = O.busy || !!(O.player && O.player.synthesizing);
  const btn = $('#ovSpeak');
  btn.disabled = busy;
  btn.classList.toggle('loading', busy);
  $('#ovSpeakText').textContent = busy ? '合成中…' : '播报';
  $('#ovVoice').disabled = O.busy;
}

function updateStopBtn() {
  const show = !!(O.player && (O.player.playing || O.player.synthesizing));
  $('#ovStop').classList.toggle('hidden', !show);
}

async function speak(rawText) {
  const fromInput = rawText === undefined || rawText === null;
  const input = $('#ovInput');
  const text = String(fromInput ? input.value : rawText).trim();
  if (!text) {
    input.focus();
    return;
  }
  if (O.busy || (O.player && O.player.synthesizing)) return;
  hideError();
  const sel = currentSelection();
  const cfg = O.state.config;
  O.busy = true;
  updateSpeakBtn();
  try {
    const res = await window.qy.synthesize({
      text,
      engine: sel.engine,
      voice: sel.voice,
      speed: Number(cfg.speed) || 1
    });
    if (!res || !res.ok) {
      if (!(res && res.cancelled)) showError((res && res.error) || '播报失败');
    } else if (fromInput) {
      input.value = '';
    }
  } catch (err) {
    showError('播报失败：' + ((err && err.message) || err));
  } finally {
    O.busy = false;
    updateSpeakBtn();
  }
}

async function refreshState() {
  try {
    const st = await window.qy.getState();
    O.state = st;
    O.state.config = normalizeConfig(st.config);
    O.player = st.player || O.player;
    applyOpacity(O.state.config);
    renderVoices();
    renderPhrases();
    updateSpeakBtn();
    updateStopBtn();
  } catch (err) {
    showError('读取配置失败');
  }
}

async function onVoiceChange() {
  const sel = currentSelection();
  if (!sel.voice && sel.engine !== 'volc') return;
  const patch = { engine: sel.engine };
  if (sel.engine === 'edge') patch.edgeVoice = sel.voice;
  if (sel.engine === 'system') patch.systemVoice = sel.voice;
  if (sel.engine === 'volc' && sel.voice) {
    const key = O.state && O.state.config.volc.mode === 'v1' ? 'v1Voice' : 'speaker';
    patch.volc = { [key]: sel.voice };
  }
  if (O.state && O.state.config) {
    O.state.config.engine = sel.engine;
    if (sel.engine === 'edge') O.state.config.edgeVoice = sel.voice;
    if (sel.engine === 'system') O.state.config.systemVoice = sel.voice;
    if (sel.engine === 'volc' && sel.voice) {
      const key = O.state.config.volc.mode === 'v1' ? 'v1Voice' : 'speaker';
      O.state.config.volc[key] = sel.voice;
    }
  }
  updateSpeakBtn();
  try {
    await window.qy.setConfig(patch);
  } catch (err) {
    /* ignore */
  }
}

function bindEvents() {
  const input = $('#ovInput');
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      if (e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      speak();
    }
  });

  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        window.qy.hideOverlay();
      }
    },
    true
  );

  $('#ovSpeak').addEventListener('click', () => speak());
  $('#ovStop').addEventListener('click', () => {
    window.qy.stop();
  });
  $('#ovVoice').addEventListener('change', onVoiceChange);

  $('#ovPhrases').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-phrase-id]');
    if (!chip || !O.state) return;
    const phrase = (O.state.phrases || []).find((p) => p.id === chip.dataset.phraseId);
    if (phrase) speak(phrase.text);
  });

  window.qy.on('overlay:shown', async () => {
    input.value = '';
    hideError();
    await refreshState();
    input.focus();
  });

  window.qy.on('config:changed', (cfg) => {
    if (!O.state || !cfg) return;
    O.state.config = normalizeConfig(cfg);
    applyOpacity(O.state.config);
    renderVoices();
  });

  window.qy.on('phrases:changed', (list) => {
    if (!O.state) return;
    O.state.phrases = Array.isArray(list) ? list : [];
    renderPhrases();
  });

  window.qy.on('player:state', (st) => {
    if (!st) return;
    O.player = { ...O.player, ...st };
    updateSpeakBtn();
    updateStopBtn();
  });

  window.qy.on('player:stop', () => {
    O.player.playing = false;
    updateStopBtn();
  });

  window.qy.on('app:toast', (data) => {
    if (data && data.message) showError(data.message);
  });
}

document.addEventListener('DOMContentLoaded', async () => {
  bindEvents();
  await refreshState();
  $('#ovInput').focus();
});
