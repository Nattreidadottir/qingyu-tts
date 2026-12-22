'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

let cachedVoices = null;

function scoreLocale(locale) {
  const l = String(locale || '').toLowerCase();
  if (l === 'zh-cn' || l === 'zh_cn') return 0;
  if (l.startsWith('zh')) return 1;
  if (l.startsWith('en')) return 2;
  if (l.startsWith('ja')) return 3;
  if (l.startsWith('ko')) return 4;
  return 9;
}

async function listVoices(force) {
  if (cachedVoices && !force) return cachedVoices;
  let voices = [];
  if (process.platform === 'darwin') {
    try {
      const { stdout } = await execFileAsync('/usr/bin/say', ['-v', '?'], { maxBuffer: 2 * 1024 * 1024 });
      const seen = new Set();
      for (const line of stdout.split('\n')) {
        const m = line.match(/^(.+?)\s+([a-z]{2,3}[_-][A-Za-z]{2,3})\s+#\s*(.*)$/);
        if (!m) continue;
        const name = m[1].trim();
        const locale = m[2].replace('_', '-');
        if (seen.has(name)) continue;
        seen.add(name);
        if (scoreLocale(locale) > 4) continue;
        voices.push({ id: name, name, locale, sample: m[3].trim() });
      }
      if (!voices.length) throw new Error('NO_VOICES');
    } catch (err) {
      voices = [{ id: 'Tingting', name: 'Tingting', locale: 'zh-CN', sample: '你好，我叫婷婷。' }];
    }
  } else if (process.platform === 'win32') {
    try {
      const script =
        "Add-Type -AssemblyName System.Speech; " +
        '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; ' +
        '$s.GetInstalledVoices() | ForEach-Object { $i = $_.VoiceInfo; Write-Output ($i.Name + "|" + $i.Culture.Name + "|" + $i.Gender) }';
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        { timeout: 15000, windowsHide: true }
      );
      voices = stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line) => {
          const [name, locale, gender] = line.split('|');
          return { id: name, name, locale: (locale || 'zh-CN').replace('_', '-'), sample: gender || '' };
        });
    } catch (err) {
      voices = [];
    }
  }
  voices.sort((a, b) => {
    const diff = scoreLocale(a.locale) - scoreLocale(b.locale);
    if (diff !== 0) return diff;
    return String(a.name).localeCompare(String(b.name));
  });
  cachedVoices = voices;
  return voices;
}

async function synthesize({ text, voice, speed, outDir, baseName }) {
  if (!['darwin', 'win32'].includes(process.platform)) throw new Error('UNSUPPORTED_PLATFORM');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qy-say-'));
  const txtFile = path.join(tmpDir, 'text.txt');
  fs.writeFileSync(txtFile, text, 'utf8');
  try {
    if (process.platform === 'darwin') {
      const voices = await listVoices();
      const chosen = voices.some((v) => v.id === voice)
        ? voice
        : ((voices.find((v) => /^Tingting/i.test(v.id)) || voices.find((v) => v.locale === 'zh-CN') || voices[0]) || {})
            .id;
      if (!chosen) throw new Error('NO_SYSTEM_VOICE');
      const aiff = path.join(tmpDir, 'speech.aiff');
      const wav = path.join(outDir, `${baseName}.wav`);
      const wpm = Math.max(90, Math.min(380, Math.round(180 * Number(speed || 1))));
      await execFileAsync('/usr/bin/say', ['-v', chosen, '-r', String(wpm), '-f', txtFile, '-o', aiff], {
        timeout: 60000
      });
      await execFileAsync('/usr/bin/afconvert', ['-f', 'WAVE', '-d', 'LEI16@22050', aiff, wav], {
        timeout: 30000
      });
      if (!fs.existsSync(wav) || fs.statSync(wav).size < 400) throw new Error('EMPTY_AUDIO');
      return { filePath: wav, ext: 'wav' };
    }

    // win32: use Windows SAPI through PowerShell (System.Speech)
    const wav = path.join(outDir, `${baseName}.wav`);
    const script = [
      "$ErrorActionPreference = 'Stop'",
      'Add-Type -AssemblyName System.Speech',
      '$text = [IO.File]::ReadAllText($env:QY_TEXT_FILE, [Text.Encoding]::UTF8)',
      '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
      'if ($env:QY_VOICE) { try { $s.SelectVoice($env:QY_VOICE) } catch {} }',
      '$s.Rate = [Math]::Max(-10, [Math]::Min(10, [int]$env:QY_RATE))',
      '$s.SetOutputToWaveFile($env:QY_OUT_FILE)',
      '$s.Speak($text)',
      '$s.Dispose()'
    ].join('\r\n');
    const ps1 = path.join(tmpDir, 'speak.ps1');
    fs.writeFileSync(ps1, '\uFEFF' + script, 'utf8');
    const env = {
      ...process.env,
      QY_TEXT_FILE: txtFile,
      QY_OUT_FILE: wav,
      QY_VOICE: voice || '',
      QY_RATE: String(Math.round((Number(speed || 1) - 1) * 10))
    };
    await execFileAsync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1], {
      timeout: 60000,
      env,
      windowsHide: true
    });
    if (!fs.existsSync(wav) || fs.statSync(wav).size < 400) throw new Error('EMPTY_AUDIO');
    return { filePath: wav, ext: 'wav' };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (err) {
      /* ignore */
    }
  }
}

module.exports = { listVoices, synthesize };
