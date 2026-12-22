// Dev-only helper: screenshot a URL at a given viewport with a hidden Electron window.
// Usage: electron --no-sandbox --disable-gpu scripts/shot_remote.js <url> <out.png> [--w=390] [--h=844]
const { app, BrowserWindow } = require('electron');
const fs = require('fs');

const args = process.argv.slice(2);
const url = args.find((a) => /^https?:\/\//.test(a));
const out = args.find((a) => /\.png$/i.test(a));
const wArg = args.find((a) => a.startsWith('--w='));
const hArg = args.find((a) => a.startsWith('--h='));
const width = wArg ? parseInt(wArg.slice(4), 10) : 390;
const height = hArg ? parseInt(hArg.slice(4), 10) : 844;

if (!url || !out) {
  console.error('usage: shot_remote.js <url> <out.png> [--w=390] [--h=844]');
  process.exit(1);
}

app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('force-device-scale-factor', '2');

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width,
    height,
    show: false,
    frame: false,
    backgroundColor: '#080b11',
    webPreferences: { offscreen: false }
  });
  try {
    await win.loadURL(url);
  } catch (err) {
    console.error('load failed', err.message);
    app.exit(1);
    return;
  }
  await new Promise((r) => setTimeout(r, 1700));
  const img = await win.webContents.capturePage();
  fs.writeFileSync(out, img.toPNG());
  console.log('shot', out, JSON.stringify(img.getSize()));
  app.quit();
});
