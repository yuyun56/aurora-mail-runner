// Procedural WebAudio for Aurora Mail Runner: engine hum, wind, chimes and
// thuds are all synthesised — no audio files, no network. Everything is
// created lazily on the first user gesture so the page stays silent (and
// autoplay-policy clean) until the player actually starts flying.

let ctx = null;
let master = null;
let engineOsc = null;
let engineGain = null;
let windGain = null;
let muted = false;

function ensureContext() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.55;
  master.connect(ctx.destination);

  // Engine: a low sawtooth through a muffling low-pass, pitch follows throttle.
  engineOsc = ctx.createOscillator();
  engineOsc.type = 'sawtooth';
  engineOsc.frequency.value = 62;
  const engineFilter = ctx.createBiquadFilter();
  engineFilter.type = 'lowpass';
  engineFilter.frequency.value = 420;
  engineGain = ctx.createGain();
  engineGain.gain.value = 0;
  engineOsc.connect(engineFilter).connect(engineGain).connect(master);
  engineOsc.start();

  // Wind: looped filtered noise, louder the faster you fly.
  const len = ctx.sampleRate * 2;
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const noise = ctx.createBufferSource();
  noise.buffer = buffer;
  noise.loop = true;
  const windFilter = ctx.createBiquadFilter();
  windFilter.type = 'bandpass';
  windFilter.frequency.value = 700;
  windFilter.Q.value = 0.6;
  windGain = ctx.createGain();
  windGain.gain.value = 0;
  noise.connect(windFilter).connect(windGain).connect(master);
  noise.start();
  return ctx;
}

/** Call from a click / keypress handler. Safe to call repeatedly. */
export function unlockAudio() {
  const c = ensureContext();
  if (c && c.state === 'suspended') c.resume();
}

/** Continuous flight sound. throttle 0..1, speed01 0..1, flying = engine on. */
export function flightSound(throttle, speed01, flying) {
  if (!ctx) return;
  const t = ctx.currentTime;
  engineOsc.frequency.setTargetAtTime(52 + throttle * 58, t, 0.12);
  engineGain.gain.setTargetAtTime(flying ? 0.05 + throttle * 0.05 : 0, t, 0.15);
  windGain.gain.setTargetAtTime(flying ? speed01 * speed01 * 0.11 : 0, t, 0.2);
}

function tone(freq, dur, type, vol, when = 0, slideTo = null) {
  if (!ctx) return;
  const t0 = ctx.currentTime + when;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(vol, t0 + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

/** Two-note post-office chime for threading a delivery ring. */
export function ringChime(perfect) {
  tone(880, 0.35, 'sine', 0.16);
  tone(1318, 0.5, 'sine', 0.14, 0.09);
  if (perfect) tone(1760, 0.65, 'sine', 0.12, 0.18);
}

/** Parcel leaving the bay: a soft descending whistle. */
export function dropWhistle() {
  tone(1200, 0.7, 'sine', 0.05, 0, 420);
}

/** Parcel landing on snow: low thump, brighter when it hits the pad. */
export function parcelThump(onPad) {
  tone(onPad ? 220 : 120, 0.28, 'triangle', 0.22, 0, 55);
  if (onPad) {
    tone(1046, 0.4, 'sine', 0.12, 0.05);
    tone(1568, 0.55, 'sine', 0.1, 0.14);
  }
}

/** Scraping a treetop / hard warning buzz. */
export function scrapeBuzz() {
  tone(140, 0.22, 'square', 0.07, 0, 90);
}

/** Short fanfare arpeggio for the final landing. */
export function landingFanfare() {
  [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.55, 'triangle', 0.14, i * 0.13));
}

export function toggleMute() {
  muted = !muted;
  if (master) master.gain.value = muted ? 0 : 0.55;
  return muted;
}
