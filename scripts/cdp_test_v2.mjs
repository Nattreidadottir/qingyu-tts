// End-to-end smoke test for QingYu TTS v0.2.0.
// Dev app must be running with --remote-debugging-port=9333.
// A local mock Volcengine server (port 18889) exercises the V3 NDJSON and V1 JSON adapters without real credentials.
import fs from 'node:fs';
import http from 'node:http';
import { execSync } from 'node:child_process';

const PORT = 9333;
const OUT = '/tmp/qy_v2e';
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mp3Path = '/tmp/qy_edge_zh-CN-XiaoyiNeural.mp3';
const mp3 = fs.readFileSync(mp3Path);

// ---------------------------------------------------------------- mock Volcengine
const mockLog = [];
const mock = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (d) => chunks.push(d));
  req.on('end', () => {
    const raw = Buffer.concat(chunks).toString('utf8');
    const entry = {
      url: req.url,
      apiKey: req.headers['x-api-key'] || '',
      resourceId: req.headers['x-api-resource-id'] || '',
      requestId: req.headers['x-api-request-id'] || '',
      auth: req.headers['authorization'] || '',
      body: raw.slice(0, 400)
    };
    mockLog.push(entry);

    if (req.url === '/api/v3/tts/unidirectional') {
      if (entry.apiKey === 'bad-key') {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 401, message: 'unauthorized' }));
        return;
      }
      if (entry.apiKey === 'deny-key') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 45000000, message: 'speaker permission denied' }) + '\n');
        return;
      }
      let parsed = {};
      try {
        parsed = JSON.parse(raw);
      } catch (e) {
        /* ignore */
      }
      entry.speaker = parsed && parsed.req_params && parsed.req_params.speaker;
      entry.speechRate = parsed && parsed.req_params && parsed.req_params.audio_params && parsed.req_params.audio_params.speech_rate;
      res.writeHead(200, { 'content-type': 'application/json', 'Transfer-Encoding': 'chunked' });
      const b64 = mp3.toString('base64');
      const half = Math.floor(b64.length / 2);
      const line1 = JSON.stringify({ code: 0, message: '', data: b64.slice(0, half) });
      const line2 = JSON.stringify({ code: 0, message: '', data: b64.slice(half) });
      const end = JSON.stringify({ code: 20000000, message: 'ok', data: null, usage: { text_words: 8 } });
      const parts = [line1.slice(0, 17), line1.slice(17) + '\n' + line2.slice(0, 23), line2.slice(23) + '\n' + end + '\n'];
      let i = 0;
      const send = () => {
        if (i >= parts.length) {
          res.end();
          return;
        }
        res.write(parts[i++]);
        setTimeout(send, 12);
      };
      send();
      return;
    }

    if (req.url === '/api/v1/tts') {
      if (entry.auth !== 'Bearer;tok') {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ code: 401, message: 'auth failed' }));
        return;
      }
      let parsed = {};
      try {
        parsed = JSON.parse(raw);
      } catch (e) {
        /* ignore */
      }
      entry.appid = parsed && parsed.app && parsed.app.appid;
      entry.cluster = parsed && parsed.app && parsed.app.cluster;
      entry.voiceType = parsed && parsed.audio && parsed.audio.voice_type;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ code: 3000, message: 'Success', sequence: '0', data: mp3.toString('base64') }));
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
});
await new Promise((r) => mock.listen(18889, '127.0.0.1', r));

// ---------------------------------------------------------------- CDP
async function getTargets() {
  const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  return r.json();
}
class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 0;
    this.pending = new Map();
  }
  async connect() {
    await new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', () => reject(new Error('ws error')));
      this.ws.addEventListener('close', () => {
        for (const { reject } of this.pending.values()) reject(new Error('ws closed'));
        this.pending.clear();
      });
      this.ws.addEventListener('message', (ev) => {
        let msg;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) reject(new Error(JSON.stringify(msg.error)));
          else resolve(msg.result);
        }
      });
    });
    return this;
  }
  send(method, params = {}) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (e) {
        reject(e);
      }
    });
  }
  async evaluate(expression, awaitPromise = true) {
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
    if (res.exceptionDetails) {
      throw new Error('eval exception: ' + JSON.stringify(res.exceptionDetails.exception?.description || res.exceptionDetails.text));
    }
    return res.result ? res.result.value : undefined;
  }
  async screenshot(file) {
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(res.data, 'base64'));
    console.log('  screenshot ->', file);
  }
}

let targets = [];
for (let i = 0; i < 60; i++) {
  try {
    targets = await getTargets();
    if (targets.some((t) => t.url.endsWith('/index.html')) && targets.some((t) => t.url.endsWith('/player.html'))) break;
  } catch (e) {
    /* wait */
  }
  await sleep(300);
}
const mt = targets.find((t) => t.url.endsWith('/index.html'));
const pt = targets.find((t) => t.url.endsWith('/player.html'));
if (!mt || !pt) {
  console.error('missing targets', targets.map((t) => t.url));
  process.exit(1);
}
const main = await new CDP(mt.webSocketDebuggerUrl).connect();
const player = await new CDP(pt.webSocketDebuggerUrl).connect();
await sleep(1500);
await player.evaluate(`P.audio.volume = 0.15; 'ok'`);
const pState = async () =>
  JSON.parse(
    await player.evaluate(
      `JSON.stringify({ paused:P.audio.paused, time:+P.audio.currentTime.toFixed(2), sink:String(P.audio.sinkId||'').slice(0,10), current:P.current && P.current.text, err: P.audio.error ? P.audio.error.code : null })`
    )
  );

// 1) initial
let r = await main.evaluate(
  `JSON.stringify({ version:S.version, engine:S.config.engine, out:S.config.outputDevice, outName:outputDisplayName(S.config.outputDevice), usingVirtual:isUsingVirtual(), virt:(findVirtualOutput()||{}).label, shortcuts:S.shortcutStatus, opacity:S.config.overlayOpacity, remote:S.remote && { running:S.remote.running, port:S.remote.port, url:S.remote.url, error:S.remote.error }, phrases:S.phrases.length, player:S.player })`
);
console.log('initial:', r);
await main.screenshot(`${OUT}/01_main_initial.png`);

// 2) Edge synth -> player kernel
await main.evaluate(`(async()=>{ const input=document.querySelector('#ttsInput'); input.value='你好，我是轻语，这是一段虚拟麦克风输出测试。'; input.dispatchEvent(new Event('input')); await speakText(); return 'sent'; })()`);
await sleep(1300);
r = await main.evaluate(
  `JSON.stringify({ playing:S.player.playing, synth:S.player.synthesizing, status:document.querySelector('#outputStatusText').textContent, statusCls:document.querySelector('#outputStatus').className, toast:document.querySelector('#toastLayer').innerText })`
);
console.log('edge synth ui:', r);
console.log('edge synth player:', JSON.stringify(await pState()));
await main.screenshot(`${OUT}/02_main_playing.png`);

// 3) remote API
const info = JSON.parse(await main.evaluate(`JSON.stringify(S.remote)`));
console.log('remote info:', JSON.stringify({ running: info.running, port: info.port, urls: info.urls, error: info.error, actualPortDiffers: info.actualPortDiffers }));
const base = `http://127.0.0.1:${info.port}`;
const htmlRes = await fetch(`${base}/`);
const html = await htmlRes.text();
console.log('remote page:', htmlRes.status, 'bytes', html.length, 'hasTitle', html.includes('轻语播报'), 'hasInput', html.includes('id="input"'));
const st1 = await (await fetch(`${base}/api/state`)).json();
console.log('remote state:', JSON.stringify({ engine: st1.engineLabel, voice: st1.voiceLabel, phrases: st1.phrases.length, playing: st1.playing && st1.playing.playing }));
const speakRes = await (await fetch(`${base}/api/speak`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: '手机遥控播报测试' }) })).json();
console.log('remote speak:', JSON.stringify({ ok: speakRes.ok, engine: speakRes.engine, voice: speakRes.voiceLabel, error: speakRes.error }));
await sleep(900);
const st2 = await (await fetch(`${base}/api/state`)).json();
r = await main.evaluate(`JSON.stringify({ playing:S.player.playing, status:document.querySelector('#outputStatusText').textContent })`);
console.log('remote playing:', JSON.stringify({ remote: st2.playing && st2.playing.playing, mainUi: JSON.parse(r), player: await pState() }));
const stopRes = await (await fetch(`${base}/api/stop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).json();
await sleep(400);
console.log('remote stop:', JSON.stringify({ ok: stopRes.ok, player: await pState() }));
if (info.urls && info.urls[0]) {
  try {
    const lan = await fetch(`${info.urls[0]}/api/state`);
    console.log('LAN url reachable:', info.urls[0], lan.status);
  } catch (e) {
    console.log('LAN url check failed:', info.urls[0], String(e.message || e));
  }
}

// 4) Volcengine mock tests
console.log('--- volcengine mock tests ---');
await main.evaluate(`(async()=>{ await window.qy.setConfig({ volc: { mode:'v3', apiKey:'test-key', resourceId:'seed-tts-2.0', speaker:'zh_female_vv_uranus_bigtts', v1AppId:'', v1Token:'', v1Cluster:'volcano_tts', baseUrl:'http://127.0.0.1:18889' } }); await new Promise(r=>setTimeout(r,300)); return 'ok'; })()`);
r = await main.evaluate(`(async()=> JSON.stringify(await window.qy.volcTest()))()`);
console.log('v3 test success:', r);
let lastV3 = mockLog[mockLog.length - 1];
console.log('mock saw v3:', JSON.stringify({ url: lastV3.url, apiKey: lastV3.apiKey, resourceId: lastV3.resourceId, hasRequestId: !!lastV3.requestId, speaker: lastV3.speaker, speechRate: lastV3.speechRate }));

await main.evaluate(`(async()=>{ await window.qy.setConfig({ engine:'volc' }); await new Promise(r=>setTimeout(r,350)); return 'ok'; })()`);
await main.evaluate(`(async()=>{ await speakText('豆包模拟接口测试'); return 'sent'; })()`);
await sleep(1300);
r = await main.evaluate(`JSON.stringify({ engine:S.config.engine, voice:document.querySelector('#voiceSelect').value, playing:S.player.playing, status:document.querySelector('#outputStatusText').textContent, toast:document.querySelector('#toastLayer').innerText })`);
console.log('volc speak ui:', r, 'player:', JSON.stringify(await pState()));
await main.screenshot(`${OUT}/03_main_volc.png`);

await main.evaluate(`(async()=>{ await window.qy.setConfig({ volc: { apiKey:'bad-key' } }); await new Promise(r=>setTimeout(r,250)); return 'ok'; })()`);
console.log('v3 http 401:', await main.evaluate(`(async()=> JSON.stringify(await window.qy.volcTest()))()`));
await main.evaluate(`(async()=>{ await window.qy.setConfig({ volc: { apiKey:'deny-key' } }); await new Promise(r=>setTimeout(r,250)); return 'ok'; })()`);
console.log('v3 code 45000000:', await main.evaluate(`(async()=> JSON.stringify(await window.qy.volcTest()))()`));

await main.evaluate(`(async()=>{ await window.qy.setConfig({ volc: { mode:'v1', apiKey:'', v1AppId:'app1', v1Token:'tok', v1Cluster:'volcano_tts', v1Voice:'zh_female_shuangkuaisisi_moon_bigtts', baseUrl:'http://127.0.0.1:18889' } }); await new Promise(r=>setTimeout(r,300)); return 'ok'; })()`);
console.log('v1 test success:', await main.evaluate(`(async()=> JSON.stringify(await window.qy.volcTest()))()`));
const lastV1 = mockLog[mockLog.length - 1];
console.log('mock saw v1:', JSON.stringify({ url: lastV1.url, auth: lastV1.auth, appid: lastV1.appid, cluster: lastV1.cluster, voiceType: lastV1.voiceType }));
await main.evaluate(`(async()=>{ await window.qy.setConfig({ volc: { v1Token:'wrong' } }); await new Promise(r=>setTimeout(r,250)); return 'ok'; })()`);
console.log('v1 http 401:', await main.evaluate(`(async()=> JSON.stringify(await window.qy.volcTest()))()`));

// restore mock v3 for settings screenshot
await main.evaluate(`(async()=>{ await window.qy.setConfig({ volc: { mode:'v3', apiKey:'test-key', resourceId:'seed-tts-2.0', speaker:'zh_female_vv_uranus_bigtts', v1AppId:'', v1Token:'', v1Cluster:'volcano_tts', baseUrl:'http://127.0.0.1:18889' }, engine:'volc' }); await new Promise(r=>setTimeout(r,350)); return 'ok'; })()`);
await main.evaluate(`(async()=>{ await window.qy.volcTest(); return 'ok'; })()`);

// 5) pages & screenshots
await main.evaluate(`(async()=>{ switchPage('settings'); await new Promise(r=>setTimeout(r,300)); document.querySelector('.content').scrollTop = 0; return 'ok'; })()`);
await sleep(350);
await main.screenshot(`${OUT}/04_settings_top.png`);
await main.evaluate(`(async()=>{ document.querySelector('#remotePanel').scrollIntoView({ block:'center' }); return 'ok'; })()`);
await sleep(350);
await main.screenshot(`${OUT}/05_settings_remote.png`);
await main.evaluate(`(async()=>{ document.querySelector('.content').scrollTop = document.querySelector('.content').scrollHeight; return 'ok'; })()`);
await sleep(350);
await main.screenshot(`${OUT}/06_settings_bottom.png`);
await main.evaluate(`(async()=>{ switchPage('phrases'); await new Promise(r=>setTimeout(r,250)); return 'ok'; })()`);
await main.screenshot(`${OUT}/07_phrases.png`);
await main.evaluate(`(async()=>{ switchPage('synth'); await new Promise(r=>setTimeout(r,250)); return 'ok'; })()`);

// 6) overlay
await main.evaluate(`(async()=>{ window.qy.showOverlay(); return 'ok'; })()`);
await sleep(900);
const targets2 = await getTargets();
const ot = targets2.find((t) => t.url.endsWith('/overlay.html'));
if (ot) {
  const overlay = await new CDP(ot.webSocketDebuggerUrl).connect();
  await sleep(500);
  const ov = await overlay.evaluate(`JSON.stringify({ focused: document.activeElement && document.activeElement.id, voice: document.querySelector('#ovVoice').value, options: document.querySelector('#ovVoice').options.length, chips: document.querySelectorAll('#ovPhrases .ov-chip').length, alpha: getComputedStyle(document.documentElement).getPropertyValue('--ov-alpha').trim(), bg: getComputedStyle(document.querySelector('.ov-panel')).backgroundColor })`);
  console.log('overlay state:', ov);
  await overlay.screenshot(`${OUT}/08_overlay.png`);
  try {
    execSync(`screencapture -x ${OUT}/09_overlay_screen.png`);
    console.log('  screenshot ->', `${OUT}/09_overlay_screen.png`);
  } catch (e) {
    console.log('screencapture failed');
  }
  await overlay.evaluate(`(()=>{ const i=document.querySelector('#ovInput'); i.value='半透明浮窗播报测试'; i.dispatchEvent(new Event('input')); return 'ok'; })()`);
  await overlay.evaluate(`speak().then(()=> 'done').catch(e=> String(e))`);
  await sleep(1300);
  const ovAfter = await overlay.evaluate(`JSON.stringify({ inputCleared: document.querySelector('#ovInput').value === '', errHidden: document.querySelector('#ovError').classList.contains('hidden'), err: document.querySelector('#ovError').innerText, stopHidden: document.querySelector('#ovStop').classList.contains('hidden') })`);
  const mainAfter = await main.evaluate(`JSON.stringify({ status:document.querySelector('#outputStatusText').textContent, playing:S.player.playing })`);
  console.log('overlay speak:', ovAfter, 'main:', mainAfter, 'player:', JSON.stringify(await pState()));
  await overlay.screenshot(`${OUT}/10_overlay_after.png`);
  await main.evaluate(`(async()=>{ await window.qy.setConfig({ overlayOpacity: 0.5 }); await new Promise(r=>setTimeout(r,350)); return 'ok'; })()`);
  console.log('overlay bg after opacity=0.5:', await overlay.evaluate(`getComputedStyle(document.querySelector('.ov-panel')).backgroundColor`));
  await main.evaluate(`(async()=>{ await window.qy.setConfig({ overlayOpacity: 0.7 }); return 'ok'; })()`);
  await main.evaluate(`(async()=>{ window.qy.hideOverlay(); return 'ok'; })()`);
} else {
  console.log('!! overlay target missing');
}

// 7) remote while main window is closed/hidden: player kernel must keep working
console.log('--- hidden/closed main window remote test ---');
await fetch(`${base}/api/stop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
await sleep(300);
await main.evaluate(`(()=>{ setTimeout(()=>{ window.close(); }, 80); return 'closing'; })()`);
await sleep(900);
const targets3 = await getTargets();
console.log('targets after main window.close():', targets3.map((t) => t.url.split('/').pop()).join(', '));
const res = await (await fetch(`${base}/api/speak`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: '主窗口关闭后的遥控播报测试' }) })).json();
await sleep(1000);
const st3 = await (await fetch(`${base}/api/state`)).json();
console.log('remote speak after main closed:', JSON.stringify({ ok: res.ok, error: res.error, statePlaying: st3.playing && { playing: st3.playing.playing, text: st3.playing.text }, player: await pState() }));
await fetch(`${base}/api/stop`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
await sleep(300);
console.log('after remote stop:', JSON.stringify(await pState()));

mock.close();
console.log('DONE');
process.exit(0);
