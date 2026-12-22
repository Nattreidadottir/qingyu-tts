'use strict';

// Volcengine / Doubao (豆包语音合成大模型) TTS adapters.
// - v3: 新版控制台 API Key (or 旧版 AppID + Access Token) -> HTTP Chunked NDJSON stream, supports 2.0 & 1.0 voices.
// - v1: 旧版 AppID + Access Token + Cluster -> single JSON response (base64 audio), supports 1.0 voices only.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DEFAULT_BASE = 'https://openspeech.bytedance.com';

function baseOf(volc) {
  const raw = String((volc && volc.baseUrl) || '').trim();
  const base = (raw || DEFAULT_BASE).replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(base)) throw new Error('VOLC_BAD_URL');
  return base;
}

function speedRateForV3(speed) {
  const pct = Math.round((Number(speed || 1) - 1) * 100);
  return Math.max(-50, Math.min(100, pct));
}

// Incrementally pull complete JSON objects out of a chunked stream.
// Handles NDJSON, concatenated JSON objects and arbitrary whitespace between them.
function extractObjects(buffer) {
  const objects = [];
  let idx = 0;
  const n = buffer.length;
  while (idx < n) {
    while (idx < n && /\s/.test(buffer[idx])) idx++;
    if (idx >= n) break;
    if (buffer[idx] !== '{') {
      const next = buffer.indexOf('{', idx);
      if (next === -1) {
        idx = n;
        break;
      }
      idx = next;
    }
    let depth = 0;
    let inStr = false;
    let esc = false;
    let end = -1;
    for (let i = idx; i < n; i++) {
      const ch = buffer[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
      } else if (ch === '"') {
        inStr = true;
      } else if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    if (end === -1) break;
    const slice = buffer.slice(idx, end);
    try {
      objects.push(JSON.parse(slice));
    } catch (err) {
      const e = new Error('VOLC_BAD_STREAM');
      e.detail = slice.slice(0, 120);
      throw e;
    }
    idx = end;
  }
  return { objects, rest: buffer.slice(idx) };
}

function makeHttpError(status, detail) {
  const e = new Error(`VOLC_HTTP_${status}`);
  e.detail = String(detail || '').slice(0, 300);
  return e;
}

async function synthesizeV3({ text, voice, speed, outDir, baseName, volc }) {
  const apiKey = String(volc.apiKey || '').trim();
  const appId = String(volc.v1AppId || '').trim();
  const accessToken = String(volc.v1Token || '').trim();
  if (!apiKey && !(appId && accessToken)) throw new Error('VOLC_CONFIG_INVALID');
  if (!voice) throw new Error('VOLC_NO_VOICE');

  const url = `${baseOf(volc)}/api/v3/tts/unidirectional`;
  const headers = {
    'Content-Type': 'application/json',
    'X-Api-Resource-Id': String(volc.resourceId || 'seed-tts-2.0').trim() || 'seed-tts-2.0',
    'X-Api-Request-Id': crypto.randomUUID()
  };
  if (apiKey) headers['X-Api-Key'] = apiKey;
  else {
    headers['X-Api-App-Id'] = appId;
    headers['X-Api-Access-Key'] = accessToken;
  }

  const body = {
    user: { uid: 'qingyu-tts' },
    req_params: {
      text,
      speaker: voice,
      audio_params: {
        format: 'mp3',
        sample_rate: 24000,
        speech_rate: speedRateForV3(speed)
      }
    }
  };

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000)
    });
  } catch (err) {
    const e = new Error('VOLC_UNREACHABLE');
    e.detail = String((err && err.message) || err);
    throw e;
  }

  if (!res.ok) {
    let detail = '';
    try {
      detail = await res.text();
    } catch (err) {
      /* ignore */
    }
    throw makeHttpError(res.status, detail);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let raw = '';
  let doneFlag = false;
  let errorInfo = null;
  let usage = null;
  const audioChunks = [];

  const handle = (obj) => {
    if (!obj || typeof obj !== 'object') return;
    if (obj.code === 20000000) {
      doneFlag = true;
      if (obj.usage) usage = obj.usage;
      return;
    }
    if (typeof obj.data === 'string' && obj.data.length > 0) {
      audioChunks.push(Buffer.from(obj.data, 'base64'));
      return;
    }
    if (obj.code !== undefined && obj.code !== 0 && obj.code !== null) {
      errorInfo = { code: obj.code, message: String(obj.message || '') };
    }
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    raw += decoder.decode(value, { stream: true });
    const { objects, rest } = extractObjects(raw);
    raw = rest;
    for (const obj of objects) handle(obj);
    if (raw.length > 4 * 1024 * 1024) throw new Error('VOLC_BAD_STREAM');
  }
  raw += decoder.decode();
  if (raw.trim()) {
    const { objects } = extractObjects(raw);
    for (const obj of objects) handle(obj);
  }

  if (errorInfo && audioChunks.length === 0) {
    const e = new Error('VOLC_API');
    e.code = errorInfo.code;
    e.detail = errorInfo.message;
    throw e;
  }
  if (audioChunks.length === 0) throw new Error('VOLC_NO_AUDIO');

  const outPath = path.join(outDir, `${baseName}.mp3`);
  fs.writeFileSync(outPath, Buffer.concat(audioChunks));
  return { filePath: outPath, ext: 'mp3', usage, done: doneFlag };
}

async function synthesizeV1({ text, voice, speed, outDir, baseName, volc }) {
  const appId = String(volc.v1AppId || '').trim();
  const token = String(volc.v1Token || '').trim();
  const cluster = String(volc.v1Cluster || '').trim() || 'volcano_tts';
  if (!appId || !token) throw new Error('VOLC_CONFIG_INVALID');
  if (!voice) throw new Error('VOLC_NO_VOICE');

  const url = `${baseOf(volc)}/api/v1/tts`;
  const body = {
    app: { appid: appId, token, cluster },
    user: { uid: 'qingyu-tts' },
    audio: {
      voice_type: voice,
      encoding: 'mp3',
      speed_ratio: Math.min(3, Math.max(0.2, Number(speed || 1))),
      volume_ratio: 1.0,
      pitch_ratio: 1.0
    },
    request: {
      reqid: crypto.randomUUID(),
      text,
      text_type: 'plain',
      operation: 'query'
    }
  };

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer;${token}`
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60000)
    });
  } catch (err) {
    const e = new Error('VOLC_UNREACHABLE');
    e.detail = String((err && err.message) || err);
    throw e;
  }

  const rawText = await res.text();
  let json = null;
  try {
    json = JSON.parse(rawText);
  } catch (err) {
    /* not json */
  }
  if (!res.ok) {
    const detail = json && json.message ? json.message : rawText;
    throw makeHttpError(res.status, detail);
  }
  if (!json) throw makeHttpError(res.status, rawText);
  if (Number(json.code) !== 3000) {
    const e = new Error('VOLC_API');
    e.code = json.code;
    e.detail = String(json.message || rawText);
    throw e;
  }
  if (!json.data) throw new Error('VOLC_NO_AUDIO');
  const buf = Buffer.from(json.data, 'base64');
  if (!buf.length) throw new Error('VOLC_NO_AUDIO');
  const outPath = path.join(outDir, `${baseName}.mp3`);
  fs.writeFileSync(outPath, buf);
  return { filePath: outPath, ext: 'mp3' };
}

async function synthesize({ text, voice, speed, outDir, baseName, config }) {
  const volc = (config && config.volc) || {};
  if (volc.mode === 'v1') return synthesizeV1({ text, voice, speed, outDir, baseName, volc });
  return synthesizeV3({ text, voice, speed, outDir, baseName, volc });
}

module.exports = { synthesize, extractObjects, speedRateForV3 };
