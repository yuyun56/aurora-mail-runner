// Aurora Mail Runner — a night mail flight over a snowy mountain valley.
//
// You fly the last post plane of the evening under the aurora: thread the
// glowing delivery rings strung down the valley, drop parcels onto the lit
// ice pads beside the villages, then land on the final ice runway before the
// clock runs out. Pure Canvas2D, no libraries, no network: terrain, plane,
// instruments and snowfall are all drawn from code, and every sound is
// synthesised in audio.js.
//
// Controls: mouse or arrow keys / A,D steer, Up/Down climb and dive,
// W/S throttle, Space drops a parcel, P pauses, R restarts, M mutes.

import {
  unlockAudio, flightSound, ringChime, dropWhistle,
  parcelThump, scrapeBuzz, landingFanfare, toggleMute,
} from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');

let W = 1280;
let H = 720;
let DPR = 1;
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
window.addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------- utilities
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;

// Small deterministic RNG so the valley is the same every flight (and every
// screenshot), while still feeling hand-scattered.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Smooth 1-D value noise for ridge lines and the frozen river's wander.
function makeNoise(seed, cells) {
  const rand = mulberry32(seed);
  const table = Array.from({ length: cells + 1 }, () => rand());
  return (x) => {
    const wrapped = ((x % cells) + cells) % cells;
    const i = Math.floor(wrapped);
    const f = wrapped - i;
    const smooth = f * f * (3 - 2 * f);
    return lerp(table[i], table[i + 1], smooth);
  };
}
const ridgeNoiseL = makeNoise(7101, 64);
const ridgeNoiseR = makeNoise(9203, 64);
const riverNoise = makeNoise(3313, 32);

// ------------------------------------------------------------------- course
// The valley runs 9,200 m from the home strip to the far ice runway.
// Rings hang over the valley floor; three villages wait for a parcel each.
const COURSE_LENGTH = 9200;
const RINGS = [];
{
  const rand = mulberry32(20261221);
  for (let i = 0; i < 11; i++) {
    RINGS.push({
      dist: 750 + i * 720,
      x: Math.round((rand() * 2 - 1) * 78),
      alt: Math.round(95 + rand() * 130),
      radius: 27,
      state: 'open', // open | hit | perfect | missed
    });
  }
}
const PADS = [
  { dist: 2450, x: -52, name: 'KIRUNA VILLAGE', state: 'waiting' },
  { dist: 5050, x: 58, name: 'LAKE HUT POST', state: 'waiting' },
  { dist: 7650, x: -40, name: 'NORTH LIGHT CAMP', state: 'waiting' },
];
const RUNWAY = { dist: COURSE_LENGTH, x: 0, length: 620, width: 46 };

// Pine forest, village cabins and stars, all pre-scattered once.
const TREES = [];
{
  const rand = mulberry32(555);
  for (let d = 120; d < COURSE_LENGTH + 900; d += 26 + rand() * 30) {
    const side = rand() < 0.5 ? -1 : 1;
    TREES.push({ dist: d, x: side * (118 + rand() * 120), h: 13 + rand() * 12 });
    if (rand() < 0.55) TREES.push({ dist: d + 14, x: -side * (125 + rand() * 110), h: 12 + rand() * 12 });
  }
}
const CABINS = [];
{
  const rand = mulberry32(777);
  for (const pad of PADS) {
    for (let i = 0; i < 9; i++) {
      CABINS.push({
        dist: pad.dist + (rand() * 2 - 1) * 260,
        x: pad.x + (rand() < 0.5 ? -1 : 1) * (42 + rand() * 55),
        w: 12 + rand() * 8,
        lit: rand() < 0.85,
      });
    }
  }
}
const STARS = [];
{
  const rand = mulberry32(99);
  for (let i = 0; i < 340; i++) {
    STARS.push({ x: rand(), y: rand() * 0.52, r: 0.5 + rand() * 1.5, tw: rand() * TAU });
  }
}

// -------------------------------------------------------------------- state
const plane = {};
let mode = 'title'; // title | flying | paused | landed | crashed | timeout
let score = 0;
let parcelsLeft = 4;
let hull = 100;
let timeLeft = 170;
let message = '';
let messageUntil = 0;
let elapsed = 0;
let shake = 0;
let muted = false;
const fallingParcels = [];
const particles = [];
const snowflakes = [];
{
  const rand = mulberry32(4242);
  for (let i = 0; i < 170; i++) {
    snowflakes.push({ x: rand(), y: rand(), z: 0.25 + rand() * 0.75, drift: rand() * TAU });
  }
}

function resetFlight() {
  plane.dist = 0;
  plane.x = 0;
  plane.alt = 165;
  plane.speed = 46;          // m/s, shown as knots on the HUD
  plane.throttle = 0.62;
  plane.bank = 0;            // radians, + = right wing down
  plane.pitch = 0;           // radians, + = nose up
  plane.heading = 42;        // degrees, the valley runs north-east
  plane.vy = 0;
  score = 0;
  parcelsLeft = 4;
  hull = 100;
  timeLeft = 170;
  elapsed = 0;
  shake = 0;
  fallingParcels.length = 0;
  particles.length = 0;
  for (const ring of RINGS) ring.state = 'open';
  for (const pad of PADS) pad.state = 'waiting';
  showMessage('THREAD THE RINGS · DROP THE POST · LAND ON THE ICE', 4.2);
  setStatus('Flight started. Thread the glowing rings and drop parcels on the lit ice pads.');
}

function showMessage(text, seconds = 2.6) {
  message = text;
  messageUntil = elapsed + seconds;
}
function setStatus(text) {
  if (statusEl) statusEl.textContent = text;
}

// -------------------------------------------------------------------- input
const keys = new Set();
const mouse = { x: 0.5, y: 0.5, active: false, seen: false };

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  unlockAudio();
  if (k === 'enter' && mode !== 'flying' && mode !== 'paused') startFlight();
  else if ((k === 'p' || k === 'escape') && (mode === 'flying' || mode === 'paused')) {
    mode = mode === 'flying' ? 'paused' : 'flying';
    setStatus(mode === 'paused' ? 'Paused.' : 'Flying.');
  } else if (k === 'r' && mode !== 'title') startFlight();
  else if (k === 'm') { muted = toggleMute(); showMessage(muted ? 'SOUND OFF' : 'SOUND ON', 1.2); }
  else if (k === ' ' && mode === 'flying' && !e.repeat) dropParcel();
  keys.add(k);
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
canvas.addEventListener('pointermove', (e) => {
  mouse.x = e.clientX / W;
  mouse.y = e.clientY / H;
  mouse.active = true;
  mouse.seen = true;
});
canvas.addEventListener('pointerdown', (e) => {
  unlockAudio();
  mouse.x = e.clientX / W;
  mouse.y = e.clientY / H;
  mouse.active = true;
  mouse.seen = true;
  if (mode === 'title' || mode === 'landed' || mode === 'crashed' || mode === 'timeout') startFlight();
  else if (mode === 'flying') dropParcel();
});
canvas.addEventListener('pointerleave', () => { mouse.active = false; });

function startFlight() {
  unlockAudio();
  resetFlight();
  mode = 'flying';
}

// ------------------------------------------------------------------ parcels
function dropParcel() {
  if (parcelsLeft <= 0) {
    showMessage('PARCEL BAY EMPTY', 1.6);
    return;
  }
  parcelsLeft--;
  fallingParcels.push({
    dist: plane.dist, x: plane.x, alt: plane.alt - 4,
    vDist: plane.speed, vAlt: plane.vy, sway: Math.random() * TAU,
  });
  dropWhistle();
  showMessage(`PARCEL AWAY · ${parcelsLeft} LEFT IN THE BAY`, 1.8);
}

function burst(x, y, colour, count = 26, power = 130) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * TAU;
    const v = (0.3 + Math.random() * 0.7) * power;
    particles.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 30,
      life: 0.9 + Math.random() * 0.7, age: 0, colour,
      r: 1.5 + Math.random() * 2.6,
    });
  }
}

// ------------------------------------------------------------------- update
function update(dt) {
  elapsed += dt;

  // Snow always falls, even behind the title screen.
  for (const flake of snowflakes) {
    flake.y += dt * 0.045 * flake.z * (mode === 'flying' ? 2.4 : 1);
    flake.x += Math.sin(elapsed * 0.9 + flake.drift) * dt * 0.008;
    if (flake.y > 1.02) { flake.y = -0.02; flake.x = Math.random(); }
    if (flake.x > 1.02) flake.x -= 1.04;
    if (flake.x < -0.02) flake.x += 1.04;
  }
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.age += dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += 160 * dt;
    if (p.age > p.life) particles.splice(i, 1);
  }

  if (mode === 'title') {
    // Gentle autopilot drift so the title sits over a living valley.
    plane.dist = (plane.dist || 0) + 34 * dt;
    if (plane.dist > 4200) plane.dist = 300;
    plane.x = Math.sin(elapsed * 0.16) * 34;
    plane.alt = 175 + Math.sin(elapsed * 0.22) * 22;
    plane.bank = Math.cos(elapsed * 0.16) * 0.16;
    plane.pitch = Math.cos(elapsed * 0.22) * 0.05;
    plane.speed = 48;
    plane.throttle = 0.6;
    plane.heading = 42 + Math.cos(elapsed * 0.16) * 7;
    flightSound(0.6, 0.5, false);
    return;
  }
  if (mode !== 'flying') {
    flightSound(0, 0, false);
    return;
  }

  timeLeft -= dt;
  if (timeLeft <= 0) {
    timeLeft = 0;
    mode = 'timeout';
    setStatus(`Out of time. Final score ${score}.`);
    return;
  }

  // Steering: keys win while held, otherwise the mouse aims the plane.
  let bankTarget = 0;
  let pitchTarget = 0;
  if (keys.has('arrowleft') || keys.has('a')) bankTarget -= 0.78;
  if (keys.has('arrowright') || keys.has('d')) bankTarget += 0.78;
  if (keys.has('arrowup')) pitchTarget += 0.34;
  if (keys.has('arrowdown')) pitchTarget -= 0.38;
  if (bankTarget === 0 && pitchTarget === 0 && mouse.active) {
    bankTarget = clamp((mouse.x - 0.5) * 2.1, -0.85, 0.85);
    pitchTarget = clamp((0.46 - mouse.y) * 1.05, -0.42, 0.4);
  }
  plane.bank = lerp(plane.bank, bankTarget, 1 - Math.exp(-dt * 3.4));
  plane.pitch = lerp(plane.pitch, pitchTarget, 1 - Math.exp(-dt * 2.8));

  if (keys.has('w') || keys.has('shift')) plane.throttle = clamp(plane.throttle + dt * 0.55, 0.12, 1);
  if (keys.has('s') || keys.has('control')) plane.throttle = clamp(plane.throttle - dt * 0.55, 0.12, 1);

  // Speed settles where throttle and pitch balance; diving gains, climbing bleeds.
  const cruise = 26 + plane.throttle * 52;
  plane.speed = clamp(plane.speed + ((cruise - plane.speed) * 0.35 - plane.pitch * 26) * dt, 21, 84);
  if (plane.speed < 27) { // stall buffet: nose drops, plane shudders
    plane.pitch = lerp(plane.pitch, -0.3, dt * 1.6);
    shake = Math.max(shake, 2.2);
  }

  // A lazy crosswind pushes the plane sideways in gusts.
  const gust = Math.sin(elapsed * 0.45) + Math.sin(elapsed * 1.31) * 0.55;
  plane.x += (Math.sin(plane.bank) * plane.speed * 0.62 + gust * 2.6) * dt;
  plane.heading = 42 + plane.bank * 46;
  plane.vy = Math.sin(plane.pitch) * plane.speed * 0.92;
  plane.alt += plane.vy * dt;
  plane.dist += Math.cos(plane.bank * 0.55) * plane.speed * dt;

  // Valley walls: straying into the ridges scrapes the hull and pushes back.
  const wallX = 168;
  if (Math.abs(plane.x) > wallX) {
    plane.x = Math.sign(plane.x) * wallX;
    if (plane.alt < 235) {
      hull -= 26 * dt;
      shake = Math.max(shake, 5);
      if (Math.random() < dt * 3) scrapeBuzz();
      showMessage('RIDGE! PULL BACK TO THE VALLEY', 1.1);
    }
  }
  plane.alt = Math.min(plane.alt, 430);

  // Ground contact: gentle + slow + over the runway = landing; else crash,
  // with a forgiving scrape band just above the snow.
  const overRunway = plane.dist > RUNWAY.dist - 40 && plane.dist < RUNWAY.dist + RUNWAY.length
    && Math.abs(plane.x - RUNWAY.x) < RUNWAY.width;
  if (plane.alt <= 3) {
    if (overRunway && plane.speed < 58 && plane.vy > -9) {
      const bonus = Math.round(hull) * 4 + Math.round(timeLeft) * 6 + parcelsLeft * 60;
      score += 1200 + bonus;
      mode = 'landed';
      landingFanfare();
      burst(W / 2, H * 0.6, '#ffd76a', 60, 220);
      setStatus(`Landed on the ice runway. Final score ${score}.`);
    } else if (plane.vy < -13 || plane.speed > 66) {
      mode = 'crashed';
      shake = 14;
      scrapeBuzz();
      setStatus(`Crashed in the snow. Final score ${score}.`);
    } else {
      plane.alt = 3;
      hull -= 30 * dt;
      shake = Math.max(shake, 6);
      showMessage(overRunway ? 'TOO FAST — GO AROUND OR SLOW DOWN' : 'SCRAPING THE SNOW — CLIMB!', 1.2);
    }
  }
  if (hull <= 0) {
    hull = 0;
    mode = 'crashed';
    setStatus(`The plane came apart. Final score ${score}.`);
  }
  if (plane.dist > RUNWAY.dist + RUNWAY.length + 700 && mode === 'flying') {
    showMessage('YOU OVERSHOT THE RUNWAY — TURN BACK IS IMPOSSIBLE, LAND ANYWHERE GENTLY', 3);
    plane.dist = RUNWAY.dist + RUNWAY.length + 700;
    timeLeft = Math.min(timeLeft, 12);
  }

  // Rings: judged at the moment the plane crosses the ring's plane.
  for (const ring of RINGS) {
    if (ring.state !== 'open') continue;
    if (plane.dist >= ring.dist) {
      const dx = plane.x - ring.x;
      const dAlt = plane.alt - ring.alt;
      const off = Math.hypot(dx, dAlt);
      const p = project(ring.x, ring.alt, ring.dist);
      if (off < ring.radius * 0.42) {
        ring.state = 'perfect';
        score += 350;
        ringChime(true);
        burst(p.x, p.y, '#7dffce', 42, 180);
        showMessage('PERFECT THREAD +350', 2.2);
      } else if (off < ring.radius) {
        ring.state = 'hit';
        score += 200;
        ringChime(false);
        burst(p.x, p.y, '#ffd76a', 30, 150);
        showMessage('RING THREADED +200', 2.2);
      } else {
        ring.state = 'missed';
        showMessage('RING MISSED', 1.6);
      }
    }
  }

  // Falling parcels drift forward, sway under their little parachutes and
  // are scored by how close they land to a waiting village pad.
  for (let i = fallingParcels.length - 1; i >= 0; i--) {
    const parcel = fallingParcels[i];
    parcel.vAlt = Math.max(parcel.vAlt - 22 * dt, -13);
    parcel.alt += parcel.vAlt * dt;
    parcel.dist += parcel.vDist * dt;
    parcel.vDist = Math.max(parcel.vDist - 26 * dt, 6);
    parcel.x += Math.sin(elapsed * 2.1 + parcel.sway) * 3.2 * dt;
    if (parcel.alt <= 0) {
      fallingParcels.splice(i, 1);
      let best = null;
      let bestOff = Infinity;
      for (const pad of PADS) {
        if (pad.state !== 'waiting') continue;
        const off = Math.hypot(parcel.x - pad.x, (parcel.dist - pad.dist) * 0.55);
        if (off < bestOff) { bestOff = off; best = pad; }
      }
      const p = project(parcel.x, 0, parcel.dist);
      if (best && bestOff < 34) {
        const pts = Math.round(600 - bestOff * 9);
        best.state = 'delivered';
        score += pts;
        parcelThump(true);
        burst(p.x, p.y, '#ffd76a', 44, 170);
        showMessage(`POST DELIVERED TO ${best.name} +${pts}`, 3);
        setStatus(`Parcel delivered to ${best.name}. Score ${score}.`);
      } else {
        score += 25;
        parcelThump(false);
        burst(p.x, p.y, '#cfe6ff', 22, 110);
        showMessage(best ? `PARCEL IN THE SNOW, ${Math.round(bestOff)} M FROM ${best.name} +25` : 'PARCEL IN THE SNOW +25', 2.6);
      }
    }
  }

  shake = Math.max(0, shake - dt * 16);
  flightSound(plane.throttle, clamp((plane.speed - 21) / 63, 0, 1), true);
}

// --------------------------------------------------------------- projection
// Chase camera: focal-length perspective down the valley. Objects ahead get
// screen x/y and a pixels-per-metre scale; behind-camera objects return null.
function horizonY() {
  return H * 0.445 - plane.pitch * H * 0.34;
}
function project(x, alt, dist) {
  const dz = dist - plane.dist;
  if (dz < -30) return null;
  const f = (H * 1.28) / (dz + 46);
  return {
    x: W / 2 + (x - plane.x) * f - plane.bank * H * 0.045,
    y: horizonY() + (plane.alt - alt) * f,
    f,
    dz,
  };
}
function riverXAt(dist) {
  return (riverNoise(dist / 1500) - 0.5) * 118;
}
function ridgeAltAt(noise, dist) {
  return 118 + noise(dist / 620) * 168 + noise(dist / 173) * 42;
}

// ------------------------------------------------------------------ drawing
function drawSky() {
  const horizon = horizonY();
  const sky = ctx.createLinearGradient(0, 0, 0, horizon + 60);
  sky.addColorStop(0, '#02061a');
  sky.addColorStop(0.45, '#0a1a3e');
  sky.addColorStop(0.8, '#173a63');
  sky.addColorStop(1, '#2b5a7d');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, horizon + 62);

  // Stars, twinkling gently, drifting a touch against the bank.
  for (const star of STARS) {
    const sx = ((star.x - plane.bank * 0.012) % 1 + 1) % 1 * W;
    const sy = star.y * H + plane.pitch * H * 0.12;
    if (sy > horizon - 6) continue;
    const a = 0.35 + 0.55 * (0.5 + 0.5 * Math.sin(elapsed * 1.7 + star.tw));
    ctx.fillStyle = `rgba(220,235,255,${a.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(sx, sy, star.r, 0, TAU);
    ctx.fill();
  }

  drawAurora(horizon);
  drawMoon(horizon);
}

function drawAurora(horizon) {
  // Three translucent curtains, each a waving ribbon with vertical rays.
  const curtains = [
    { base: 0.08, amp: 46, hue: '64,255,170', alpha: 0.52, speed: 0.32, phase: 0 },
    { base: 0.15, amp: 58, hue: '80,220,255', alpha: 0.38, speed: 0.23, phase: 2.1 },
    { base: 0.045, amp: 34, hue: '190,120,255', alpha: 0.26, speed: 0.41, phase: 4.4 },
  ];
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const c of curtains) {
    const top = [];
    const bottom = [];
    for (let i = 0; i <= 48; i++) {
      const u = i / 48;
      const x = u * (W + 240) - 120;
      const wave = Math.sin(u * 5.2 + elapsed * c.speed + c.phase) * c.amp
        + Math.sin(u * 11.7 - elapsed * c.speed * 1.6 + c.phase) * c.amp * 0.36;
      const y = H * c.base + wave + plane.pitch * H * 0.1;
      top.push([x, y]);
      bottom.push([x, y + H * 0.21 + Math.sin(u * 7.3 + elapsed * c.speed) * 22]);
    }
    const grad = ctx.createLinearGradient(0, H * c.base - 40, 0, H * c.base + H * 0.3);
    grad.addColorStop(0, `rgba(${c.hue},0)`);
    grad.addColorStop(0.35, `rgba(${c.hue},${c.alpha})`);
    grad.addColorStop(1, `rgba(${c.hue},0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(top[0][0], top[0][1]);
    for (const [x, y] of top) ctx.lineTo(x, y);
    for (let i = bottom.length - 1; i >= 0; i--) ctx.lineTo(bottom[i][0], bottom[i][1]);
    ctx.closePath();
    ctx.fill();
    // Fine vertical rays inside the curtain.
    ctx.strokeStyle = `rgba(${c.hue},${c.alpha * 0.5})`;
    ctx.lineWidth = 1.4;
    for (let i = 0; i <= 48; i += 2) {
      const shimmer = 0.5 + 0.5 * Math.sin(elapsed * 2.2 + i * 0.9 + c.phase);
      ctx.globalAlpha = 0.25 + shimmer * 0.55;
      ctx.beginPath();
      ctx.moveTo(top[i][0], top[i][1] + 8);
      ctx.lineTo(bottom[i][0] + 14, bottom[i][1] - 6);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();
  void horizon;
}

function drawMoon(horizon) {
  const mx = W * 0.83 - plane.bank * 26;
  const my = H * 0.14 + plane.pitch * H * 0.1;
  if (my > horizon) return;
  const glow = ctx.createRadialGradient(mx, my, 8, mx, my, 120);
  glow.addColorStop(0, 'rgba(235,242,255,0.5)');
  glow.addColorStop(1, 'rgba(235,242,255,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(mx, my, 120, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#eef3ff';
  ctx.beginPath();
  ctx.arc(mx, my, 30, 0, TAU);
  ctx.fill();
  ctx.fillStyle = 'rgba(170,188,220,0.55)';
  for (const [dx, dy, r] of [[-9, -6, 6], [8, 4, 8], [-2, 12, 5], [13, -11, 4]]) {
    ctx.beginPath();
    ctx.arc(mx + dx, my + dy, r, 0, TAU);
    ctx.fill();
  }
}

// Distant snow peaks on the horizon, two parallax layers.
function drawFarPeaks() {
  const horizon = horizonY();
  const layers = [
    { seed: 11, base: 0.115, colour: '#2c5484', snow: '#b9d4f2', par: 14 },
    { seed: 23, base: 0.075, colour: '#1e4066', snow: '#d7e9fb', par: 30 },
  ];
  for (const layer of layers) {
    const noise = makeNoise(layer.seed, 40);
    const offset = plane.dist * 0.004 + plane.x * layer.par * 0.01;
    ctx.beginPath();
    ctx.moveTo(-40, horizon + 4);
    const peaks = [];
    for (let i = 0; i <= 40; i++) {
      const u = i / 40;
      const x = u * (W + 80) - 40;
      const hgt = (0.3 + noise(u * 9 + offset)) * H * layer.base * 1.55;
      peaks.push([x, horizon + 4 - hgt]);
      ctx.lineTo(x, horizon + 4 - hgt);
    }
    ctx.lineTo(W + 40, horizon + 4);
    ctx.closePath();
    ctx.fillStyle = layer.colour;
    ctx.fill();
    // Snow caps on the taller summits.
    ctx.fillStyle = layer.snow;
    for (let i = 1; i < peaks.length - 1; i++) {
      const [x, y] = peaks[i];
      if (y < peaks[i - 1][1] && y < peaks[i + 1][1] && horizon - y > H * 0.09) {
        const s = 15 + (horizon - y) * 0.12;
        ctx.beginPath();
        ctx.moveTo(x - s, y + s * 0.95);
        ctx.lineTo(x, y);
        ctx.lineTo(x + s, y + s * 0.95);
        ctx.lineTo(x + s * 0.35, y + s * 0.62);
        ctx.lineTo(x, y + s * 0.85);
        ctx.lineTo(x - s * 0.4, y + s * 0.6);
        ctx.closePath();
        ctx.fill();
      }
    }
  }
}

// The valley floor: snow fields in perspective bands, a winding frozen
// river catching the aurora, and the two forested ridges closing the sides.
function drawGround() {
  const horizon = horizonY();
  const ground = ctx.createLinearGradient(0, horizon, 0, H);
  ground.addColorStop(0, '#8fb4d8');
  ground.addColorStop(0.35, '#c3d9ef');
  ground.addColorStop(1, '#e8f2fc');
  ctx.fillStyle = ground;
  ctx.fillRect(0, horizon, W, H - horizon);

  // Transverse snow-field bands rushing underneath give the speed cue.
  const band = 90;
  const firstBand = Math.floor(plane.dist / band) * band;
  for (let d = firstBand + band * 16; d > firstBand - band; d -= band) {
    const near = project(0, 0, d);
    const far = project(0, 0, d + band);
    if (!near || !far) continue;
    if (Math.round(d / band) % 2 === 0) {
      ctx.fillStyle = 'rgba(120,160,205,0.20)';
      ctx.fillRect(0, far.y, W, Math.max(1, near.y - far.y));
    }
  }

  drawRiver();
  drawRidge(-1, ridgeNoiseL, '#2b4c72', '#dcecf9');
  drawRidge(1, ridgeNoiseR, '#234264', '#cfe4f7');
}

function drawRiver() {
  // Frozen river: a pale glassy ribbon with aurora reflections.
  const steps = [];
  for (let dz = 1500; dz >= -60; dz -= 60) {
    const dist = plane.dist + dz;
    const c = project(riverXAt(dist), 0, dist);
    if (c) steps.push({ c, half: 17 * c.f });
  }
  if (steps.length < 2) return;
  const ribbon = (scale) => {
    ctx.beginPath();
    steps.forEach((s, i) => {
      const x = s.c.x - s.half * scale;
      if (i === 0) ctx.moveTo(x, s.c.y); else ctx.lineTo(x, s.c.y);
    });
    for (let i = steps.length - 1; i >= 0; i--) {
      ctx.lineTo(steps[i].c.x + steps[i].half * scale, steps[i].c.y);
    }
    ctx.closePath();
  };
  ribbon(1);
  const grad = ctx.createLinearGradient(0, horizonY(), 0, H);
  grad.addColorStop(0, '#a8d8f0');
  grad.addColorStop(1, '#dff4ff');
  ctx.fillStyle = grad;
  ctx.fill();
  ribbon(0.45);
  ctx.fillStyle = 'rgba(90,255,190,0.16)';
  ctx.fill();
}

function drawRidge(side, noise, rockColour, snowColour) {
  // One valley wall as a projected strip: crest line up top, forest slope
  // running down to the valley floor.
  const crest = [];
  const foot = [];
  for (let dz = 1600; dz >= -80; dz -= 55) {
    const dist = plane.dist + dz;
    const alt = ridgeAltAt(noise, dist);
    const top = project(side * 440, alt, dist);
    const low = project(side * 190, 0, dist);
    if (top && low) { crest.push(top); foot.push(low); }
  }
  if (crest.length < 2) return;
  ctx.beginPath();
  crest.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  for (let i = foot.length - 1; i >= 0; i--) ctx.lineTo(foot[i].x, foot[i].y);
  ctx.closePath();
  const grad = ctx.createLinearGradient(0, horizonY() - H * 0.2, 0, H);
  grad.addColorStop(0, rockColour);
  grad.addColorStop(1, '#18334f');
  ctx.fillStyle = grad;
  ctx.fill();
  // Snow along the crest.
  ctx.beginPath();
  crest.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  for (let i = crest.length - 1; i >= 0; i--) {
    ctx.lineTo(crest[i].x - side * 26 * crest[i].f * 0.14, crest[i].y + 30 * crest[i].f * 0.14 + 4);
  }
  ctx.closePath();
  ctx.fillStyle = snowColour;
  ctx.globalAlpha = 0.92;
  ctx.fill();
  ctx.globalAlpha = 1;
}

function drawTree(p, hMetres) {
  if (!p) return;
  const h = hMetres * p.f;
  if (h < 3 || p.y < horizonY() - 4) return;
  const w = h * 0.34;
  ctx.fillStyle = 'rgba(10,32,38,0.92)';
  for (let tier = 0; tier < 3; tier++) {
    const ty = p.y - h * (tier * 0.27);
    const tw = w * (1 - tier * 0.26);
    ctx.beginPath();
    ctx.moveTo(p.x - tw, ty);
    ctx.lineTo(p.x, ty - h * 0.48);
    ctx.lineTo(p.x + tw, ty);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(230,242,255,0.75)';
  ctx.beginPath();
  ctx.moveTo(p.x - w * 0.2, p.y - h * 0.88);
  ctx.lineTo(p.x, p.y - h * 1.02);
  ctx.lineTo(p.x + w * 0.2, p.y - h * 0.88);
  ctx.closePath();
  ctx.fill();
}

function drawCabin(p, widthMetres, lit) {
  if (!p) return;
  const w = widthMetres * p.f;
  if (w < 4) return;
  const h = w * 0.52;
  ctx.fillStyle = '#3a2a22';
  ctx.fillRect(p.x - w / 2, p.y - h, w, h);
  ctx.fillStyle = '#e9f3fd';
  ctx.beginPath();
  ctx.moveTo(p.x - w * 0.62, p.y - h);
  ctx.lineTo(p.x, p.y - h * 1.75);
  ctx.lineTo(p.x + w * 0.62, p.y - h);
  ctx.closePath();
  ctx.fill();
  if (lit) {
    ctx.fillStyle = '#ffca6a';
    ctx.fillRect(p.x - w * 0.16, p.y - h * 0.68, w * 0.32, h * 0.4);
    const glow = ctx.createRadialGradient(p.x, p.y - h * 0.5, 1, p.x, p.y - h * 0.5, w * 0.9);
    glow.addColorStop(0, 'rgba(255,190,90,0.4)');
    glow.addColorStop(1, 'rgba(255,190,90,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(p.x, p.y - h * 0.5, w * 0.9, 0, TAU);
    ctx.fill();
  }
}

// A lit ice pad (parcel target) or the final runway, drawn in perspective
// with edge lights and a painted centre mark.
function drawPad(dist, x, length, width, colour, label, done) {
  const corners = [
    project(x - width / 2, 0, dist - length / 2),
    project(x + width / 2, 0, dist - length / 2),
    project(x + width / 2, 0, dist + length / 2),
    project(x - width / 2, 0, dist + length / 2),
  ];
  if (corners.some((c) => !c)) return;
  ctx.beginPath();
  corners.forEach((c, i) => (i === 0 ? ctx.moveTo(c.x, c.y) : ctx.lineTo(c.x, c.y)));
  ctx.closePath();
  ctx.fillStyle = done ? 'rgba(70,220,160,0.5)' : 'rgba(38,74,120,0.82)';
  ctx.fill();
  ctx.strokeStyle = colour;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  // Edge lights.
  const blink = 0.65 + 0.35 * Math.sin(elapsed * 4);
  for (let i = 0; i <= 6; i++) {
    const d = dist - length / 2 + (length * i) / 6;
    for (const sx of [x - width / 2, x + width / 2]) {
      const p = project(sx, 0, d);
      if (!p) continue;
      ctx.fillStyle = `rgba(255,205,100,${blink.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, clamp(1.1 * p.f, 1.6, 7), 0, TAU);
      ctx.fill();
    }
  }
  // Centre cross / threshold bars.
  const centre = project(x, 0, dist);
  if (centre && centre.f > 0.25) {
    const s = clamp(9 * centre.f, 4, 60);
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = clamp(1.2 * centre.f, 1.5, 6);
    ctx.beginPath();
    ctx.moveTo(centre.x - s, centre.y);
    ctx.lineTo(centre.x + s, centre.y);
    ctx.moveTo(centre.x, centre.y - s * 0.45);
    ctx.lineTo(centre.x, centre.y + s * 0.45);
    ctx.stroke();
    if (label && centre.dz < 1150 && centre.dz > 60) {
      ctx.font = `700 ${clamp(7.5 * centre.f, 11, 30)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(6,20,40,0.55)';
      const tw = ctx.measureText(label).width;
      ctx.fillRect(centre.x - tw / 2 - 8, centre.y - s - 34, tw + 16, 24);
      ctx.fillStyle = '#ffe9b0';
      ctx.fillText(label, centre.x, centre.y - s - 17);
    }
  }
}

function drawRing(ring, isNext) {
  const p = project(ring.x, ring.alt, ring.dist);
  if (!p || p.dz > 1700 || p.dz < -20) return;
  const r = ring.radius * p.f;
  if (r < 4) return;
  const squash = 0.94; // near-circular: you fly straight through it
  const pulse = isNext ? 1 + Math.sin(elapsed * 5) * 0.045 : 1;
  const colours = {
    open: isNext ? '#ffd76a' : 'rgba(140,220,255,0.75)',
    hit: 'rgba(120,255,190,0.35)',
    perfect: 'rgba(125,255,206,0.5)',
    missed: 'rgba(150,160,180,0.28)',
  };
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.scale(1, squash);
  if (isNext) {
    const glow = ctx.createRadialGradient(0, 0, r * 0.7, 0, 0, r * 1.5);
    glow.addColorStop(0, 'rgba(255,205,90,0)');
    glow.addColorStop(0.75, 'rgba(255,205,90,0.28)');
    glow.addColorStop(1, 'rgba(255,205,90,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.5 * pulse, 0, TAU);
    ctx.fill();
  }
  ctx.strokeStyle = colours[ring.state];
  ctx.lineWidth = clamp(2.6 * p.f, 2.5, 15);
  ctx.beginPath();
  ctx.arc(0, 0, r * pulse, 0, TAU);
  ctx.stroke();
  // Ring lamps around the hoop.
  const lamps = 14;
  for (let i = 0; i < lamps; i++) {
    const a = (i / lamps) * TAU + elapsed * (isNext ? 0.7 : 0.12);
    const lx = Math.cos(a) * r * pulse;
    const ly = Math.sin(a) * r * pulse;
    ctx.fillStyle = ring.state === 'open' ? '#fff3c4' : colours[ring.state];
    ctx.beginPath();
    ctx.arc(lx, ly, clamp(1.5 * p.f, 1.6, 7), 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function drawParcel(parcel) {
  const p = project(parcel.x, parcel.alt, parcel.dist);
  if (!p) return;
  const s = clamp(3.4 * p.f, 5, 46);
  // Parachute canopy.
  ctx.fillStyle = '#e2543e';
  ctx.beginPath();
  ctx.arc(p.x, p.y - s * 1.15, s * 0.95, Math.PI, TAU);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#f6ead2';
  ctx.beginPath();
  ctx.arc(p.x, p.y - s * 1.15, s * 0.5, Math.PI, TAU);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(240,240,230,0.85)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(p.x - s * 0.9, p.y - s * 1.15);
  ctx.lineTo(p.x, p.y - s * 0.25);
  ctx.moveTo(p.x + s * 0.9, p.y - s * 1.15);
  ctx.lineTo(p.x, p.y - s * 0.25);
  ctx.stroke();
  // The parcel itself, string and a red post stripe.
  ctx.fillStyle = '#c89b62';
  ctx.fillRect(p.x - s * 0.42, p.y - s * 0.25, s * 0.84, s * 0.7);
  ctx.fillStyle = '#b03a2a';
  ctx.fillRect(p.x - s * 0.42, p.y + s * 0.02, s * 0.84, s * 0.16);
}

// The mail plane from behind and slightly above: cream fuselage, red wings,
// a spinning prop blur at the nose, lit cockpit and blinking nav lights.
function drawPlane() {
  const cx = W / 2;
  const cy = H * 0.615 - plane.pitch * H * 0.055 + Math.sin(elapsed * 7) * 1.6;
  const s = Math.min(W, H) / 720 * 0.8; // scale unit
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(plane.bank * 0.82);
  ctx.scale(s, s);

  // Landing-light beam reaching forward into the snow.
  const beam = ctx.createLinearGradient(0, -60, 0, -430);
  beam.addColorStop(0, 'rgba(255,240,190,0.20)');
  beam.addColorStop(1, 'rgba(255,240,190,0)');
  ctx.fillStyle = beam;
  ctx.beginPath();
  ctx.moveTo(-16, -70);
  ctx.lineTo(-120, -430);
  ctx.lineTo(120, -430);
  ctx.lineTo(16, -70);
  ctx.closePath();
  ctx.fill();

  // Exhaust wisps trailing from the cowling.
  for (let i = 0; i < 5; i++) {
    const t = ((elapsed * 2.4 + i / 5) % 1);
    ctx.fillStyle = `rgba(200,215,235,${(0.16 * (1 - t)).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc((i % 2 ? -1 : 1) * (14 + t * 26), 6 + t * 120, 7 + t * 22, 0, TAU);
    ctx.fill();
  }

  // Main wing (behind fuselage), red with cream tips and a post stripe.
  const wing = (side) => {
    ctx.beginPath();
    ctx.moveTo(side * 18, -34);
    ctx.lineTo(side * 238, 6);
    ctx.quadraticCurveTo(side * 252, 12, side * 244, 26);
    ctx.lineTo(side * 30, 34);
    ctx.closePath();
    const g = ctx.createLinearGradient(0, -40, 0, 40);
    g.addColorStop(0, '#d84a35');
    g.addColorStop(1, '#9e2b1e');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = 'rgba(60,12,8,0.55)';
    ctx.lineWidth = 2;
    ctx.stroke();
    // Cream tip + roundel.
    ctx.beginPath();
    ctx.moveTo(side * 196, -3);
    ctx.lineTo(side * 238, 6);
    ctx.quadraticCurveTo(side * 252, 12, side * 244, 26);
    ctx.lineTo(side * 198, 22);
    ctx.closePath();
    ctx.fillStyle = '#f3e5c8';
    ctx.fill();
    ctx.fillStyle = '#20507e';
    ctx.beginPath();
    ctx.arc(side * 158, 8, 17, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#f3e5c8';
    ctx.beginPath();
    ctx.arc(side * 158, 8, 10, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#d84a35';
    ctx.beginPath();
    ctx.arc(side * 158, 8, 4.5, 0, TAU);
    ctx.fill();
    // Aileron hinge line.
    ctx.strokeStyle = 'rgba(70,16,10,0.5)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(side * 60, 26);
    ctx.lineTo(side * 232, 20);
    ctx.stroke();
  };
  wing(-1);
  wing(1);

  // Tailplane.
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 8, 118);
    ctx.lineTo(side * 92, 142);
    ctx.quadraticCurveTo(side * 100, 146, side * 94, 156);
    ctx.lineTo(side * 10, 148);
    ctx.closePath();
    ctx.fillStyle = '#c23d2b';
    ctx.fill();
    ctx.strokeStyle = 'rgba(60,12,8,0.5)';
    ctx.stroke();
  }

  // Fuselage: nose up-screen, tapering to the tail.
  const body = ctx.createLinearGradient(-34, 0, 34, 0);
  body.addColorStop(0, '#cdbb96');
  body.addColorStop(0.32, '#f6ead0');
  body.addColorStop(0.62, '#efe0c0');
  body.addColorStop(1, '#b7a37e');
  ctx.beginPath();
  ctx.moveTo(0, -128);
  ctx.quadraticCurveTo(30, -118, 33, -66);
  ctx.quadraticCurveTo(34, 10, 22, 92);
  ctx.quadraticCurveTo(14, 138, 0, 150);
  ctx.quadraticCurveTo(-14, 138, -22, 92);
  ctx.quadraticCurveTo(-34, 10, -33, -66);
  ctx.quadraticCurveTo(-30, -118, 0, -128);
  ctx.closePath();
  ctx.fillStyle = body;
  ctx.fill();
  ctx.strokeStyle = 'rgba(90,70,40,0.55)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Red cheatline down the spine and the word MAIL.
  ctx.fillStyle = '#c23d2b';
  ctx.beginPath();
  ctx.moveTo(-7, -96);
  ctx.lineTo(7, -96);
  ctx.lineTo(5, 132);
  ctx.quadraticCurveTo(0, 142, -5, 132);
  ctx.closePath();
  ctx.fill();
  ctx.font = '800 15px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#f6ead0';
  'MAIL'.split('').forEach((letter, i) => ctx.fillText(letter, 0, 34 + i * 21));

  // Engine cowling + spinning prop blur at the nose.
  ctx.fillStyle = '#8e2f22';
  ctx.beginPath();
  ctx.ellipse(0, -112, 25, 22, 0, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = 'rgba(240,240,235,0.4)';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.ellipse(0, -126, 74, 13, 0, 0, TAU);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(240,240,235,0.18)';
  ctx.lineWidth = 16;
  ctx.beginPath();
  ctx.ellipse(0, -126, 66, 10, 0, 0, TAU);
  ctx.stroke();
  const propA = elapsed * 46;
  ctx.strokeStyle = 'rgba(50,42,36,0.75)';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(Math.cos(propA) * -72, -126 + Math.sin(propA) * -11);
  ctx.lineTo(Math.cos(propA) * 72, -126 + Math.sin(propA) * 11);
  ctx.stroke();
  ctx.fillStyle = '#e8dcc0';
  ctx.beginPath();
  ctx.arc(0, -126, 9, 0, TAU);
  ctx.fill();

  // Cockpit canopy, warmly lit, pilot silhouette inside.
  const canopy = ctx.createLinearGradient(0, -88, 0, -18);
  canopy.addColorStop(0, '#ffe2a8');
  canopy.addColorStop(0.55, '#c98d4e');
  canopy.addColorStop(1, '#7a5326');
  ctx.beginPath();
  ctx.ellipse(0, -52, 19, 38, 0, 0, TAU);
  ctx.fillStyle = canopy;
  ctx.fill();
  ctx.strokeStyle = 'rgba(70,48,20,0.7)';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  ctx.fillStyle = 'rgba(52,34,22,0.92)';
  ctx.beginPath();
  ctx.arc(0, -40, 10.5, 0, TAU); // head
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(0, -20, 13, 12, 0, 0, TAU); // shoulders
  ctx.fill();
  ctx.fillStyle = '#d84a35'; // scarf
  ctx.fillRect(-11, -31, 22, 6);
  ctx.beginPath();
  ctx.moveTo(8, -27);
  ctx.quadraticCurveTo(30 + Math.sin(elapsed * 9) * 5, -6, 20, 16);
  ctx.lineTo(9, 8);
  ctx.closePath();
  ctx.fill();
  // Canopy frame bars.
  ctx.strokeStyle = 'rgba(70,48,20,0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-18, -52);
  ctx.lineTo(18, -52);
  ctx.moveTo(0, -90);
  ctx.lineTo(0, -14);
  ctx.stroke();

  // Parcel bay doors under the rear fuselage.
  ctx.fillStyle = '#a68f66';
  ctx.fillRect(-15, 96, 30, 26);
  ctx.strokeStyle = 'rgba(90,70,40,0.6)';
  ctx.strokeRect(-15, 96, 30, 26);
  ctx.beginPath();
  ctx.moveTo(0, 96);
  ctx.lineTo(0, 122);
  ctx.stroke();

  // Vertical fin with a gold star.
  ctx.beginPath();
  ctx.moveTo(-4, 104);
  ctx.quadraticCurveTo(0, 66, 6, 96);
  ctx.lineTo(7, 142);
  ctx.lineTo(-5, 142);
  ctx.closePath();
  ctx.fillStyle = '#c23d2b';
  ctx.fill();
  ctx.fillStyle = '#ffd76a';
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? 9 : 3.8;
    const x = 1 + Math.cos(a) * r;
    const y = 118 + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();

  // Navigation lights: red left, green right, white tail strobe.
  const blink = (elapsed % 1.1) < 0.14;
  const light = (x, y, colour, r) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r * 4);
    g.addColorStop(0, colour);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r * 4, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(x, y, r * 0.55, 0, TAU);
    ctx.fill();
  };
  light(-246, 16, 'rgba(255,60,50,0.85)', 5);
  light(246, 16, 'rgba(60,255,140,0.85)', 5);
  if (blink) light(0, 150, 'rgba(255,255,255,0.95)', 6);

  ctx.restore();
}

// Next objective: nearest open ring, waiting pad, then the runway.
function nextObjective() {
  for (const ring of RINGS) {
    if (ring.state === 'open' && ring.dist > plane.dist - 10) {
      return { kind: 'RING', x: ring.x, alt: ring.alt, dist: ring.dist };
    }
  }
  for (const pad of PADS) {
    if (pad.state === 'waiting' && pad.dist > plane.dist - 260) {
      return { kind: pad.name, x: pad.x, alt: 6, dist: pad.dist };
    }
  }
  return { kind: 'ICE RUNWAY — LAND SLOW + GENTLE', x: RUNWAY.x, alt: 4, dist: RUNWAY.dist + 160 };
}

function drawWorld() {
  ctx.save();
  if (shake > 0.1) {
    ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
  }
  drawSky();
  drawFarPeaks();
  drawGround();

  const objective = nextObjective();
  const nextRing = RINGS.find((r) => r.state === 'open');

  // Ground dressing far-to-near so nearer trees overlap correctly.
  const dressing = [];
  for (const tree of TREES) {
    const dz = tree.dist - plane.dist;
    if (dz > -60 && dz < 1350) dressing.push({ dz, draw: () => drawTree(project(tree.x, 0, tree.dist), tree.h) });
  }
  for (const cabin of CABINS) {
    const dz = cabin.dist - plane.dist;
    if (dz > -60 && dz < 1350) dressing.push({ dz, draw: () => drawCabin(project(cabin.x, 0, cabin.dist), cabin.w, cabin.lit) });
  }
  dressing.sort((a, b) => b.dz - a.dz);
  for (const item of dressing) item.draw();

  for (const pad of PADS) {
    if (pad.dist - plane.dist > -500 && pad.dist - plane.dist < 1800) {
      drawPad(pad.dist, pad.x, 190, 64, pad.state === 'delivered' ? '#5ee0a8' : '#ffd76a',
        pad.state === 'delivered' ? `${pad.name} ✓` : pad.name, pad.state === 'delivered');
    }
  }
  if (RUNWAY.dist - plane.dist < 2200) {
    drawPad(RUNWAY.dist + RUNWAY.length / 2, RUNWAY.x, RUNWAY.length, RUNWAY.width,
      '#8fe3ff', 'ICE RUNWAY', false);
    // Approach light gantry at the threshold.
    const thr = project(RUNWAY.x, 0, RUNWAY.dist);
    if (thr && thr.dz > 0 && thr.dz < 1600) {
      for (let i = -3; i <= 3; i++) {
        const p = project(RUNWAY.x + i * 11, 0, RUNWAY.dist - 26 - Math.abs(i) * 4);
        if (!p) continue;
        ctx.fillStyle = '#cfeeff';
        ctx.beginPath();
        ctx.arc(p.x, p.y, clamp(1.3 * p.f, 1.6, 8), 0, TAU);
        ctx.fill();
      }
    }
  }

  // Rings far-to-near, then parcels, then the plane on top.
  const visibleRings = RINGS
    .filter((r) => r.dist - plane.dist > -40 && r.dist - plane.dist < 1700)
    .sort((a, b) => b.dist - a.dist);
  for (const ring of visibleRings) drawRing(ring, ring === nextRing);
  for (const parcel of fallingParcels) drawParcel(parcel);

  drawPlane();

  // Objective marker: a diamond on the target, clamped to the screen edge
  // with an arrow when the target is off-frame.
  if (mode === 'flying') {
    const p = project(objective.x, objective.alt, objective.dist);
    if (p) {
      const mx = clamp(p.x, 46, W - 46);
      const my = clamp(p.y, 86, H - 190);
      const offFrame = mx !== p.x || my !== p.y;
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(Math.PI / 4);
      ctx.strokeStyle = '#ffd76a';
      ctx.lineWidth = 2.6;
      const ms = 11 + Math.sin(elapsed * 5) * 2;
      ctx.strokeRect(-ms / 2, -ms / 2, ms, ms);
      ctx.restore();
      if (offFrame) {
        const ang = Math.atan2(p.y - my, p.x - mx);
        ctx.save();
        ctx.translate(mx + Math.cos(ang) * 24, my + Math.sin(ang) * 24);
        ctx.rotate(ang);
        ctx.fillStyle = '#ffd76a';
        ctx.beginPath();
        ctx.moveTo(10, 0);
        ctx.lineTo(-6, -7);
        ctx.lineTo(-6, 7);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
  }

  // Snowfall in front of everything, streaked by speed.
  ctx.strokeStyle = 'rgba(240,248,255,0.75)';
  ctx.lineCap = 'round';
  const streak = mode === 'flying' ? clamp(plane.speed * 0.16, 4, 15) : 3;
  for (const flake of snowflakes) {
    const x = flake.x * W;
    const y = flake.y * H;
    ctx.lineWidth = flake.z * 2.4;
    ctx.globalAlpha = 0.25 + flake.z * 0.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - plane.bank * 9 * flake.z, y + streak * flake.z);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  for (const p of particles) {
    ctx.globalAlpha = clamp(1 - p.age / p.life, 0, 1);
    ctx.fillStyle = p.colour;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

// ---------------------------------------------------------------------- HUD
function panel(x, y, w, h, r = 12) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = 'rgba(7,18,36,0.72)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(140,200,255,0.4)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
}

function gauge(cx, cy, r, label, valueText, fraction, colour, dangerBelow = -1) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fillStyle = '#0a1a30';
  ctx.fill();
  ctx.strokeStyle = 'rgba(160,210,255,0.65)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // Tick ring.
  for (let i = 0; i <= 10; i++) {
    const a = Math.PI * 0.75 + (i / 10) * Math.PI * 1.5;
    const inner = i % 5 === 0 ? r * 0.76 : r * 0.85;
    ctx.strokeStyle = 'rgba(210,232,255,0.8)';
    ctx.lineWidth = i % 5 === 0 ? 2.4 : 1.3;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * r * 0.94, cy + Math.sin(a) * r * 0.94);
    ctx.stroke();
  }
  if (dangerBelow >= 0) {
    ctx.strokeStyle = 'rgba(255,90,80,0.9)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.9, Math.PI * 0.75, Math.PI * 0.75 + dangerBelow * Math.PI * 1.5);
    ctx.stroke();
  }
  const needleA = Math.PI * 0.75 + clamp(fraction, 0, 1) * Math.PI * 1.5;
  ctx.strokeStyle = colour;
  ctx.lineWidth = 3.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - Math.cos(needleA) * r * 0.18, cy - Math.sin(needleA) * r * 0.18);
  ctx.lineTo(cx + Math.cos(needleA) * r * 0.8, cy + Math.sin(needleA) * r * 0.8);
  ctx.stroke();
  ctx.fillStyle = '#eaf4ff';
  ctx.beginPath();
  ctx.arc(cx, cy, 4.5, 0, TAU);
  ctx.fill();
  ctx.textAlign = 'center';
  ctx.font = '700 11px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(170,210,250,0.95)';
  ctx.fillText(label, cx, cy + r * 0.52);
  ctx.font = '800 17px system-ui, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(valueText, cx, cy + r * 0.52 + 19);
}

function artificialHorizon(cx, cy, r) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(-plane.bank);
  const pitchPx = plane.pitch * r * 1.5;
  ctx.fillStyle = '#2e6ea8';
  ctx.fillRect(-r * 1.6, -r * 1.6 + pitchPx, r * 3.2, r * 1.6);
  ctx.fillStyle = '#7a5a34';
  ctx.fillRect(-r * 1.6, pitchPx, r * 3.2, r * 1.6);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(-r * 1.6, pitchPx - 1.4, r * 3.2, 2.8);
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 1.6;
  for (const step of [-2, -1, 1, 2]) {
    const y = pitchPx + step * r * 0.3;
    const wdt = step % 2 === 0 ? r * 0.42 : r * 0.26;
    ctx.beginPath();
    ctx.moveTo(-wdt, y);
    ctx.lineTo(wdt, y);
    ctx.stroke();
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.strokeStyle = 'rgba(160,210,255,0.65)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // Fixed aircraft symbol.
  ctx.strokeStyle = '#ffd76a';
  ctx.lineWidth = 3.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.55, cy);
  ctx.lineTo(cx - r * 0.16, cy);
  ctx.lineTo(cx, cy + r * 0.14);
  ctx.lineTo(cx + r * 0.16, cy);
  ctx.lineTo(cx + r * 0.55, cy);
  ctx.stroke();
  // (caption omitted: the V/S readout sits under this gauge)
}

function drawCompass() {
  const w = Math.min(460, W * 0.44);
  const x = W / 2 - w / 2;
  panel(x, 14, w, 46, 10);
  const heading = ((plane.heading % 360) + 360) % 360;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x + 4, 16, w - 8, 42, 8);
  ctx.clip();
  ctx.textAlign = 'center';
  for (let deg = Math.floor((heading - 70) / 10) * 10; deg <= heading + 70; deg += 10) {
    const shown = ((deg % 360) + 360) % 360;
    const px = W / 2 + (deg - heading) * (w / 150);
    const cardinal = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' }[shown];
    ctx.fillStyle = cardinal ? '#ffd76a' : 'rgba(200,226,255,0.85)';
    ctx.font = cardinal ? '800 16px system-ui, sans-serif' : '600 12px system-ui, sans-serif';
    ctx.fillText(cardinal || String(shown / 10).padStart(2, '0'), px, 42);
    ctx.fillRect(px - 1, 48, 2, shown % 30 === 0 ? 9 : 5);
  }
  ctx.restore();
  // Centre caret + digital heading.
  ctx.fillStyle = '#ffd76a';
  ctx.beginPath();
  ctx.moveTo(W / 2 - 8, 14);
  ctx.lineTo(W / 2 + 8, 14);
  ctx.lineTo(W / 2, 26);
  ctx.closePath();
  ctx.fill();
  ctx.font = '800 15px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(`HDG ${String(Math.round(heading)).padStart(3, '0')}°`, W / 2, 82);
}

function drawHUD() {
  const altFt = Math.max(0, Math.round(plane.alt * 3.281));
  const speedKt = Math.round(plane.speed * 1.944);
  drawCompass();

  // Score block, top left.
  panel(16, 14, 218, 104);
  ctx.textAlign = 'left';
  ctx.font = '700 12px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(170,210,250,0.95)';
  ctx.fillText('SCORE', 32, 38);
  ctx.font = '800 32px system-ui, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(String(score), 32, 72);
  const ringsDone = RINGS.filter((r) => r.state === 'hit' || r.state === 'perfect').length;
  const padsDone = PADS.filter((p) => p.state === 'delivered').length;
  ctx.font = '600 14px system-ui, sans-serif';
  ctx.fillStyle = '#ffe9b0';
  ctx.fillText(`◯ rings ${ringsDone}/${RINGS.length}   ✉ post ${padsDone}/${PADS.length}`, 32, 98);

  // Clock + parcels + hull, top right.
  panel(W - 234, 14, 218, 104);
  const mins = Math.floor(timeLeft / 60);
  const secs = Math.floor(timeLeft % 60);
  ctx.textAlign = 'right';
  ctx.font = '700 12px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(170,210,250,0.95)';
  ctx.fillText('TIME TO LAST POST', W - 32, 38);
  ctx.font = '800 32px system-ui, sans-serif';
  ctx.fillStyle = timeLeft < 30 ? '#ff8a7a' : '#ffffff';
  ctx.fillText(`${mins}:${String(secs).padStart(2, '0')}`, W - 32, 72);
  ctx.font = '600 14px system-ui, sans-serif';
  ctx.fillStyle = '#ffe9b0';
  ctx.fillText(`parcels ${parcelsLeft}/4  ·  hull ${Math.round(hull)}%`, W - 32, 98);

  // Objective line under the compass.
  const objective = nextObjective();
  const toGo = Math.max(0, Math.round(objective.dist - plane.dist));
  ctx.textAlign = 'center';
  ctx.font = '700 15px system-ui, sans-serif';
  const label = `◆ ${objective.kind} · ${toGo} m`;
  const tw = ctx.measureText(label).width;
  panel(W / 2 - tw / 2 - 14, 92, tw + 28, 30, 9);
  ctx.fillStyle = '#ffe9b0';
  ctx.fillText(label, W / 2, 113);

  // Altitude tape (left) and speed tape (right), flight-sim style.
  drawTape(26, H * 0.3, H * 0.34, altFt, 200, 'ALT FT', (v) => String(v));
  drawTape(W - 92, H * 0.3, H * 0.34, speedKt, 20, 'SPD KT', (v) => String(v));

  // Instrument panel along the bottom: lit gauges like a real cockpit.
  const panelW = Math.min(640, W * 0.72);
  const panelX = W / 2 - panelW / 2;
  const panelY = H - 138;
  panel(panelX, panelY, panelW, 126, 16);
  const gy = panelY + 58;
  const spread = panelW / 4;
  gauge(panelX + spread * 0.5, gy, 44, 'ALTIMETER', `${altFt} ft`, clamp(plane.alt / 430, 0, 1), '#8fe3ff');
  artificialHorizon(panelX + spread * 1.5, gy, 44);
  gauge(panelX + spread * 2.5, gy, 44, 'AIRSPEED', `${speedKt} kt`, clamp((plane.speed - 15) / 75, 0, 1), '#ffd76a', 0.16);
  gauge(panelX + spread * 3.5, gy, 44, 'THROTTLE', `${Math.round(plane.throttle * 100)}%`, plane.throttle, '#7dffce');
  // Vertical-speed readout tucked under the attitude ball.
  ctx.textAlign = 'center';
  ctx.font = '700 13px system-ui, sans-serif';
  ctx.fillStyle = plane.vy < -11 ? '#ff8a7a' : 'rgba(200,226,255,0.95)';
  const vs = Math.round(plane.vy * 196.85);
  ctx.fillText(`V/S ${vs >= 0 ? '+' : ''}${vs} fpm`, panelX + spread * 1.5, panelY + 118);

  // Centre message banner.
  if (message && elapsed < messageUntil && mode === 'flying') {
    ctx.font = '800 21px system-ui, sans-serif';
    const mw = ctx.measureText(message).width;
    panel(W / 2 - mw / 2 - 18, H * 0.2, mw + 36, 42, 11);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#fff3c4';
    ctx.fillText(message, W / 2, H * 0.2 + 28);
  }

  // Stall warning.
  if (mode === 'flying' && plane.speed < 28) {
    ctx.textAlign = 'center';
    ctx.font = '800 20px system-ui, sans-serif';
    ctx.fillStyle = (elapsed % 0.7) < 0.45 ? '#ff8a7a' : 'rgba(255,138,122,0.35)';
    ctx.fillText('⚠ STALL — NOSE DOWN / THROTTLE UP', W / 2, H * 0.31);
  }
}

function drawTape(x, y, h, value, step, label, format) {
  panel(x, y, 66, h, 10);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x + 3, y + 3, 60, h - 6, 8);
  ctx.clip();
  ctx.textAlign = 'center';
  const pxPerUnit = h / (step * 4.4);
  const first = Math.floor((value - step * 2.4) / step) * step;
  for (let v = first; v <= value + step * 2.4; v += step) {
    if (v < 0) continue;
    const py = y + h / 2 - (v - value) * pxPerUnit;
    ctx.fillStyle = 'rgba(200,226,255,0.9)';
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.fillText(format(v), x + 33, py + 4);
    ctx.fillRect(x + 6, py - 1, 9, 2);
    ctx.fillRect(x + 51, py - 1, 9, 2);
  }
  ctx.restore();
  // Centre value window.
  ctx.beginPath();
  ctx.roundRect(x - 4, y + h / 2 - 16, 74, 32, 7);
  ctx.fillStyle = '#ffd76a';
  ctx.fill();
  ctx.textAlign = 'center';
  ctx.font = '800 18px system-ui, sans-serif';
  ctx.fillStyle = '#1c2c10';
  ctx.fillText(format(Math.round(value)), x + 33, y + h / 2 + 6);
  ctx.font = '700 11px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(170,210,250,0.95)';
  ctx.fillText(label, x + 33, y - 8);
}

// ------------------------------------------------------------------ screens
function bigTitle(text, y, size, colour) {
  ctx.textAlign = 'center';
  ctx.font = `900 ${size}px system-ui, sans-serif`;
  ctx.fillStyle = 'rgba(4,12,28,0.65)';
  ctx.fillText(text, W / 2 + 3, y + 4);
  ctx.fillStyle = colour;
  ctx.fillText(text, W / 2, y);
}

function drawTitle() {
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, 'rgba(3,8,24,0.42)');
  grad.addColorStop(0.55, 'rgba(3,8,24,0.08)');
  grad.addColorStop(1, 'rgba(3,8,24,0.55)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  bigTitle('AURORA MAIL RUNNER', H * 0.2, Math.min(76, W * 0.062), '#ffffff');
  ctx.textAlign = 'center';
  ctx.font = '600 21px system-ui, sans-serif';
  ctx.fillStyle = '#ffe9b0';
  ctx.fillText('The last post flight of the night — rings, parcels and an ice runway under the northern lights', W / 2, H * 0.2 + 42);

  const bw = Math.min(760, W * 0.86);
  panel(W / 2 - bw / 2, H * 0.66, bw, 196, 16);
  ctx.font = '600 18px system-ui, sans-serif';
  ctx.fillStyle = '#eaf4ff';
  const lines = [
    '🖱  Mouse or ← → ↑ ↓  steer the plane        W / S  throttle',
    'SPACE or click  drop a parcel (lead the pad — it drifts forward!)',
    'Thread gold rings +200 · centre them for +350 · deliver post up to +600',
    'Land slow and gentle on the ice runway before the clock runs out',
    'P pause · R restart · M mute',
  ];
  lines.forEach((line, i) => ctx.fillText(line, W / 2, H * 0.66 + 40 + i * 28));
  const pulse = 0.72 + 0.28 * Math.sin(elapsed * 3.4);
  ctx.font = '800 25px system-ui, sans-serif';
  ctx.fillStyle = `rgba(255,215,106,${pulse.toFixed(3)})`;
  ctx.fillText('PRESS ENTER OR CLICK TO TAKE OFF', W / 2, H * 0.66 + 184);
}

function drawEndScreen() {
  ctx.fillStyle = 'rgba(3,8,24,0.55)';
  ctx.fillRect(0, 0, W, H);
  const titles = {
    landed: ['✉ POST DELIVERED — YOU LANDED!', '#7dffce'],
    crashed: ['💥 DOWN IN THE SNOW', '#ff8a7a'],
    timeout: ['🌌 THE AURORA FADES — OUT OF TIME', '#ffd76a'],
  };
  const [title, colour] = titles[mode];
  bigTitle(title, H * 0.3, Math.min(52, W * 0.045), colour);
  const ringsDone = RINGS.filter((r) => r.state === 'hit' || r.state === 'perfect').length;
  const perfect = RINGS.filter((r) => r.state === 'perfect').length;
  const padsDone = PADS.filter((p) => p.state === 'delivered').length;
  const bw = Math.min(560, W * 0.84);
  panel(W / 2 - bw / 2, H * 0.38, bw, 218, 16);
  ctx.textAlign = 'center';
  ctx.font = '700 15px system-ui, sans-serif';
  ctx.fillStyle = 'rgba(170,210,250,0.95)';
  ctx.fillText('FINAL SCORE', W / 2, H * 0.38 + 44);
  ctx.font = '900 58px system-ui, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(String(score), W / 2, H * 0.38 + 104);
  ctx.font = '600 18px system-ui, sans-serif';
  ctx.fillStyle = '#ffe9b0';
  ctx.fillText(`Rings threaded ${ringsDone}/${RINGS.length} (${perfect} perfect)`, W / 2, H * 0.38 + 144);
  ctx.fillText(`Villages supplied ${padsDone}/${PADS.length} · Hull ${Math.round(hull)}% · Parcels left ${parcelsLeft}`, W / 2, H * 0.38 + 176);
  const pulse = 0.72 + 0.28 * Math.sin(elapsed * 3.4);
  ctx.font = '800 23px system-ui, sans-serif';
  ctx.fillStyle = `rgba(255,215,106,${pulse.toFixed(3)})`;
  ctx.fillText('PRESS ENTER OR CLICK TO FLY AGAIN', W / 2, H * 0.38 + 252);
}

function drawPaused() {
  ctx.fillStyle = 'rgba(3,8,24,0.5)';
  ctx.fillRect(0, 0, W, H);
  bigTitle('⏸ PAUSED', H * 0.42, 54, '#ffffff');
  ctx.textAlign = 'center';
  ctx.font = '600 20px system-ui, sans-serif';
  ctx.fillStyle = '#ffe9b0';
  ctx.fillText('P or Esc to resume · R to restart · M to mute', W / 2, H * 0.42 + 46);
}

function draw() {
  drawWorld();
  if (mode === 'title') drawTitle();
  else {
    drawHUD();
    if (mode === 'paused') drawPaused();
    if (mode === 'landed' || mode === 'crashed' || mode === 'timeout') drawEndScreen();
  }
}

// ------------------------------------------------------- screenshot presets
// ?shot=title|ring|drop|runway stages a representative moment of real
// gameplay (same code paths, fixed state) so screenshots are reproducible.
function stageShot(name) {
  resetFlight();
  mode = 'flying';
  elapsed = 6.4;
  if (name === 'title') {
    mode = 'title';
    plane.dist = 1500;
    plane.x = -18;
    plane.alt = 185;
    plane.bank = 0.14;
    plane.pitch = 0.03;
    plane.speed = 50;
    plane.heading = 48;
  } else if (name === 'ring') {
    const ring = RINGS[2];
    plane.dist = ring.dist - 255;
    plane.x = ring.x - 26;
    plane.alt = ring.alt + 14;
    plane.bank = 0.3;
    plane.pitch = -0.04;
    plane.speed = 55;
    plane.throttle = 0.72;
    plane.heading = 56;
    plane.vy = -3;
    score = 750;
    timeLeft = 138;
    RINGS[0].state = 'perfect';
    RINGS[1].state = 'hit';
    showMessage('RING THREADED +200', 99);
  } else if (name === 'drop') {
    const pad = PADS[1];
    plane.dist = pad.dist - 430;
    plane.x = pad.x - 58;
    plane.alt = 128;
    plane.bank = -0.22;
    plane.pitch = 0.05;
    plane.speed = 47;
    plane.throttle = 0.58;
    plane.heading = 32;
    plane.vy = 2;
    score = 2180;
    timeLeft = 96;
    parcelsLeft = 2;
    PADS[0].state = 'delivered';
    for (let i = 0; i < 5; i++) RINGS[i].state = i % 2 ? 'hit' : 'perfect';
    fallingParcels.push({
      dist: pad.dist - 255, x: pad.x - 20, alt: 60,
      vDist: 18, vAlt: -12, sway: 1.2,
    });
    showMessage(`POST DELIVERED TO ${PADS[0].name} +540`, 99);
  } else if (name === 'runway') {
    plane.dist = RUNWAY.dist - 430;
    plane.x = 30;
    plane.alt = 54;
    plane.bank = 0.18;
    plane.pitch = -0.07;
    plane.speed = 39;
    plane.throttle = 0.34;
    plane.heading = 47;
    plane.vy = -4;
    score = 3960;
    timeLeft = 41;
    parcelsLeft = 1;
    hull = 92;
    for (const pad of PADS) pad.state = 'delivered';
    RINGS.forEach((r, i) => { r.state = i === 7 ? 'missed' : (i % 3 ? 'hit' : 'perfect'); });
    showMessage('FINAL APPROACH — SLOW AND GENTLE', 99);
  }
}

// --------------------------------------------------------------------- loop
resetFlight();
mode = 'title';
const shot = new URLSearchParams(window.location.search).get('shot');
if (shot) stageShot(shot);

let lastTime = performance.now();
// Paint one frame synchronously so the valley is on screen the instant the
// page loads, before the first animation-frame callback arrives.
draw();
function frame(now) {
  const dt = clamp((now - lastTime) / 1000, 0, 0.05);
  lastTime = now;
  if (!shot) update(dt);
  else elapsed += dt; // staged shots still animate aurora, lights and snow
  draw();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
