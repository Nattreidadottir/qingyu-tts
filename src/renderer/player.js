'use strict';

/* global window, Audio */

// Hidden audio kernel: plays synthesized clips to the configured output device
// (virtual microphone) and reports playback state to the main process.
const P = {
  config: { outputDevice: 'default' },
  audio: new Audio(),
  current: null
};

function report(playing) {
  try {
    window.qy.reportPlayerState({ playing: !!playing });
  } catch (err) {
    /* ignore */
  }
}

function applySink() {
  const sink = (P.config && P.config.outputDevice) || 'default';
  if (typeof P.audio.setSinkId !== 'function') return Promise.resolve();
  return P.audio.setSinkId(sink === 'default' ? '' : sink).catch(() => {});
}

async function play(data) {
  if (!data || !data.url) return;
  try {
    P.audio.pause();
  } catch (err) {
    /* ignore */
  }
  P.current = data;
  P.audio.src = data.url;
  await applySink();
  try {
    await P.audio.play();
  } catch (err) {
    report(false);
  }
}

P.audio.addEventListener('play', () => report(true));
P.audio.addEventListener('pause', () => {
  if (!P.audio.ended) report(false);
});
P.audio.addEventListener('ended', () => report(false));
P.audio.addEventListener('error', () => {
  if (P.current) report(false);
});

window.qy.on('player:play', (data) => {
  play(data);
});

window.qy.on('player:stop', () => {
  try {
    P.audio.pause();
    P.audio.currentTime = 0;
  } catch (err) {
    /* ignore */
  }
  report(false);
});

window.qy.on('config:changed', (cfg) => {
  if (!cfg) return;
  P.config = cfg;
  applySink();
});

(async () => {
  try {
    const st = await window.qy.getState();
    P.config = (st && st.config) || P.config;
    await applySink();
  } catch (err) {
    /* ignore */
  }
})();
