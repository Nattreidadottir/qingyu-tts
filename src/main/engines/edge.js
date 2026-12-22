'use strict';

const fs = require('fs');
const path = require('path');
const { EdgeTTS } = require('node-edge-tts');

function langOf(voice) {
  const parts = String(voice || '').split('-');
  return parts.length >= 2 ? `${parts[0]}-${parts[1]}` : 'zh-CN';
}

function rateOf(speed) {
  const pct = Math.round((Number(speed || 1) - 1) * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

async function synthOnce({ text, voice, speed, outPath, proxy }) {
  const options = {
    voice,
    lang: langOf(voice),
    rate: rateOf(speed),
    pitch: '+0Hz',
    volume: '+0%',
    outputFormat: 'audio-24khz-48kbitrate-mono-mp3',
    timeout: 30000
  };
  if (proxy) options.proxy = proxy;
  const tts = new EdgeTTS(options);
  await tts.ttsPromise(text, outPath);
  let size = 0;
  try {
    size = fs.statSync(outPath).size;
  } catch (err) {
    size = 0;
  }
  if (size < 400) throw new Error('EMPTY_AUDIO');
}

async function synthesize({ text, voice, speed, outDir, baseName, config }) {
  const outPath = path.join(outDir, `${baseName}.mp3`);
  const args = {
    text,
    voice: voice || 'zh-CN-XiaoyiNeural',
    speed,
    outPath,
    proxy: String((config && config.proxy) || '').trim()
  };
  try {
    await synthOnce(args);
  } catch (err) {
    const msg = String((err && err.message) || err);
    // Edge 服务偶发 429 限流或空响应，稍等后重试一次
    if (/429|too many requests/i.test(msg) || /EMPTY_AUDIO/.test(msg)) {
      try {
        fs.unlinkSync(outPath);
      } catch (e) {
        /* ignore */
      }
      await new Promise((resolve) => setTimeout(resolve, 1200));
      await synthOnce(args);
    } else {
      throw err;
    }
  }
  return { filePath: outPath, ext: 'mp3' };
}

module.exports = { synthesize, langOf, rateOf };
