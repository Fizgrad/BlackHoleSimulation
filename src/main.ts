import vertSrc from './shaders/fullscreen.vert?raw';
import sceneFragSrc from './shaders/blackhole.frag?raw';
import { createDiskLight, createDiskProgram } from './gl/diskLight';
import bodiesSrc from './shaders/bodies.frag?raw';
import downsampleFragSrc from './shaders/bloom_downsample.frag?raw';
import upsampleFragSrc from './shaders/bloom_upsample.frag?raw';
import compositeFragSrc from './shaders/composite.frag?raw';
import { createGL, createProgram, getUniformLocations } from './gl/program';
import { createFullscreenTriangle } from './gl/quad';
import { createNoiseVolume } from './gl/noise';
import {
  bindRenderTarget,
  checkFloatFBOSupport,
  createRenderTarget,
  resizeRenderTarget,
} from './gl/fbo';
import { advanceOrbit, createOrbitCamera, computeCameraBasis } from './scene/camera';
import { advanceFlight, cockpitView, INNER_LIMIT, launch, observer, setLock, steer, type Flight } from './scene/flight';
import { createPilot } from './scene/pilot';
import { BELT_RADIUS, EPOCH, orbitalRate, orbits, updateOrbits } from './scene/orbits';
import { createCockpit } from './gl/cockpit';
import { createSound } from './audio/sound';
import { progress, record } from './startup';

const canvas = document.getElementById('gl') as HTMLCanvasElement | null;
if (!canvas) throw new Error('canvas#gl not found');

progress(1, 'Connecting to WebGL 2');
await new Promise(requestAnimationFrame);
const gl = createGL(canvas);
checkFloatFBOSupport(gl);
record('WebGL 2 · HDR targets supported');
record(gl.getExtension('KHR_parallel_shader_compile') ? 'Parallel shader compilation' : 'Synchronous shader compilation');

const physics = {
  rs: 1.0,
  diskInner: 3.0,
  diskOuter: 14.0,
  maxSteps: 400,
  dPhi: 0.10,
  orbitSpeed: 0.32, // radians per second at the inner disk edge
};

const pendingPrograms = new Set<string>();
async function linked<T>(name: string, pending: Promise<T>): Promise<T> {
  pendingPrograms.add(name);
  const program = await pending;
  pendingPrograms.delete(name);
  record('Linked · ' + name);
  const remaining = pendingPrograms.size;
  const stage = remaining === 1 ? 'Linking · ' + [...pendingPrograms][0] :
    remaining ? 'Linking shaders · ' + (5 - remaining) + '/5' : 'Building starfield';
  progress(7 - remaining, stage);
  return program;
}
progress(2, 'Compiling shaders');
const compileStart = performance.now();
const programs = Promise.all([
  linked('Geodesic ray tracer', createDiskProgram(gl, sceneFragSrc.replace('#include "bodies.frag"', bodiesSrc), physics)),
  linked('Disk irradiance', createDiskLight(gl, physics)),
  linked('Bloom downsample', createProgram(gl, vertSrc, downsampleFragSrc)),
  linked('Bloom upsample', createProgram(gl, vertSrc, upsampleFragSrc)),
  linked('HDR composite', createProgram(gl, vertSrc, compositeFragSrc)),
]);
gl.flush();
gl.activeTexture(gl.TEXTURE3);
createNoiseVolume(gl);
record('Noise volume uploaded');
const [sceneProgram, diskLight, downsampleProgram, upsampleProgram, compositeProgram] = await programs;
record('Shader batch · ' + Math.round(performance.now() - compileStart) + ' ms');
const bodies = new Float32Array(orbits.length * 4);

const vao = createFullscreenTriangle(gl);

const U = getUniformLocations(gl, sceneProgram, [
  'u_resolution',
  'u_time',
  'u_camPos',
  'u_observer',
  'u_camForward',
  'u_camRight',
  'u_camUp',
  'u_fovTan',
  'u_axisOffset',
  'u_maxSteps',
  'u_dPhi',
  'u_showDisk',
  'u_showPhotonRing',
  'u_showJets',
  'u_showOrbits',
  'u_bodies[0]',
  'u_belt',
  'u_beltLanes',
  'u_galaxyCount',
  'u_diskLight',
  'u_showNebulae',
  'u_galaxyTex',
  'u_galaxyPhotos',
  'u_galaxyCenter[0]',
  'u_galaxyScale[0]',
  'u_galaxyElong[0]',
  'u_galaxyEllip[0]',
] as const);

const Udown = getUniformLocations(gl, downsampleProgram, [
  'u_src',
  'u_srcTexel',
  'u_threshold',
] as const);

const Uup = getUniformLocations(gl, upsampleProgram, [
  'u_src',
  'u_srcTexel',
  'u_radius',
] as const);

const Ucomp = getUniformLocations(gl, compositeProgram, [
  'u_scene',
  'u_bloom',
  'u_bloomStrength',
  'u_exposure',
  'u_cockpit',
  'u_cabinTex',
  'u_panelTex',
  'u_motion',
  'u_boarding',
] as const);

// --- render targets -----------------------------------------------------

const BLOOM_MIPS = 5;
const sceneRT = createRenderTarget(gl, 16, 16);
const bloomMips = Array.from({ length: BLOOM_MIPS }, () =>
  createRenderTarget(gl, 16, 16),
);

const cam = createOrbitCamera();
let needsRender = true;
const cockpit = createCockpit(gl, () => { needsRender = true; });
const pilot = createPilot();
const sound = createSound();
let ship: Flight | null = null;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let boarding = 1;

// --- galaxy textures (real Hubble images) --------------------------------

interface GalaxyData {
  file: string;
  center: [number, number, number];
  scale: number;
  elong: [number, number, number];
  ellip: number;
}

const galaxyList: GalaxyData[] = [
  { file: 'm31.png',     center: [0.55, 0.50, -0.58], scale: 30, elong: [1.0, 0.2, 0.0], ellip: 0.55 },
  { file: 'm51.png',     center: [-0.70, 0.50, -0.40], scale: 50, elong: [0.6, 0.0, 0.8], ellip: 0.40 },
  { file: 'm104.png',    center: [-0.45, -0.25, -0.80], scale: 38, elong: [0.0, 0.8, 0.6], ellip: 0.45 },
  { file: 'm82.png',     center: [0.40, -0.35, -0.75], scale: 45, elong: [0.5, 0.7, 0.0], ellip: 0.45 },
  { file: 'ngc1300.png', center: [-0.55, -0.60, 0.40], scale: 35, elong: [0.9, 0.0, 0.3], ellip: 0.50 },
  { file: 'm87.png',     center: [-0.25, 0.60, 0.68], scale: 55, elong: [0.1, 0.0, 0.9], ellip: 0.35 },
  { file: 'ngc4565.png', center: [0.20, -0.75, 0.55], scale: 42, elong: [0.3, 0.9, 0.0], ellip: 0.50 },
];

function normalize3(v: [number, number, number]): [number, number, number] {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

// Only request files that exist. With a stock checkout all seven galaxies
// are synthesized in the shader, with no image downloads.
const galaxyFiles = Object.keys(import.meta.glob('/public/galaxies/*.png'));
const galaxySize = galaxyFiles.length ? 256 : 1;

async function loadGalaxyTextures(): Promise<void> {
  if (galaxyFiles.length === 0) return;
  const images = await Promise.all(galaxyList.map(async ({ file }) => {
    if (!galaxyFiles.includes(`/public/galaxies/${file}`)) return null;
    const img = new Image();
    img.src = `${import.meta.env.BASE_URL}galaxies/${file}`;
    try {
      await img.decode();
      return img;
    } catch {
      return null;
    }
  }));

  const size = galaxySize;
  const off = document.createElement('canvas');
  off.width = off.height = size;
  const ctx = off.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  gl.activeTexture(gl.TEXTURE2);
  let mask = 0;
  for (const [layer, img] of images.entries()) {
    if (!img) continue;
    const scale = Math.max(size / img.naturalWidth, size / img.naturalHeight);
    const w = img.naturalWidth * scale;
    const h = img.naturalHeight * scale;
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, size, size, 1,
      gl.RGBA, gl.UNSIGNED_BYTE, ctx.getImageData(0, 0, size, size).data);
    mask |= 1 << layer;
  }

  gl.useProgram(sceneProgram);
  gl.uniform1i(U.u_galaxyPhotos, mask);
  needsRender = true;
}

gl.useProgram(sceneProgram);
gl.uniform3fv(U['u_galaxyCenter[0]'], galaxyList.flatMap(g => normalize3(g.center)));
gl.uniform3fv(U['u_galaxyElong[0]'], galaxyList.flatMap(g => normalize3(g.elong)));
gl.uniform1fv(U['u_galaxyScale[0]'], galaxyList.map(g => g.scale));
gl.uniform1fv(U['u_galaxyEllip[0]'], galaxyList.map(g => g.ellip));

// Array samplers must have a complete binding even without any photos.
gl.activeTexture(gl.TEXTURE2);
gl.bindTexture(gl.TEXTURE_2D_ARRAY, gl.createTexture());
gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, galaxySize, galaxySize, galaxyList.length);
gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
gl.uniform1i(U.u_galaxyTex, 2);
void loadGalaxyTextures();
record('Galaxy layers · ' + galaxyList.length);

const DPR_CAP = 1.5;
const MIN_RENDER_SCALE = 0.25;
const MAX_RENDER_SCALE = 1.5;
let renderScale = 1.0;
let maxScale = renderScale;
let scaledMs = 0;
let scaledFrames = 0;
const adaptive = document.querySelector<HTMLInputElement>('#auto-scale')!;

const renderScaleInput = document.querySelector<HTMLInputElement>('#render-scale')!;
const renderScaleValue = document.querySelector<HTMLOutputElement>('#render-scale-value')!;

function updateRenderScaleOutput(w: number, h: number): void {
  const percent = Math.round(renderScale * 100);
  const label = `${percent}% · ${w}×${h}`;
  if (renderScaleValue.value !== label) {
    renderScaleValue.value = label;
  }
}

function resize(): void {
  const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
  const w = Math.max(1, Math.floor(canvas!.clientWidth * dpr * renderScale));
  const h = Math.max(1, Math.floor(canvas!.clientHeight * dpr * renderScale));
  // Keep the pilot's instruments legible even when the adaptive scaler
  // reduces the expensive geodesic pass. Only the final composite is full size.
  const displayScale = ship ? Math.max(1, renderScale) : renderScale;
  const dw = Math.max(1, Math.floor(canvas!.clientWidth * dpr * displayScale));
  const dh = Math.max(1, Math.floor(canvas!.clientHeight * dpr * displayScale));
  if (canvas!.width !== dw || canvas!.height !== dh) {
    canvas!.width = dw;
    canvas!.height = dh;
    needsRender = true;
  }
  if (sceneRT.width !== w || sceneRT.height !== h) needsRender = true;
  updateRenderScaleOutput(w, h);

  resizeTargets(w, h);
}

function resizeTargets(w: number, h: number): void {
  resizeRenderTarget(gl, sceneRT, w, h);
  let mw = w;
  let mh = h;
  for (let i = 0; i < BLOOM_MIPS; i++) {
    mw = Math.max(1, Math.floor(mw / 2));
    mh = Math.max(1, Math.floor(mh / 2));
    resizeRenderTarget(gl, bloomMips[i], mw, mh);
  }
}

// Keep the selected scale as a ceiling. A long measurement window and
// different up/down thresholds avoid chasing occasional slow frames.
function adjustResolution(frameMs: number): void {
  if (!adaptive.checked || paused || frameMs <= 0 || document.hidden) return;
  scaledFrames++;
  scaledMs += Math.min(frameMs, 500);
  if (scaledFrames < 10 || scaledMs < 1200) return;
  const mean = scaledMs / scaledFrames;
  scaledFrames = scaledMs = 0;
  if (mean < 23 || mean > 38) {
    const factor = Math.min(1.15, Math.max(0.60, Math.sqrt(30 / mean)));
    const next = Math.round(renderScale * factor * 20) / 20;
    renderScale = Math.min(maxScale, Math.max(MIN_RENDER_SCALE, next));
  }
}

function setScale(): void {
  const requested = renderScaleInput.valueAsNumber / 100;
  maxScale = Math.min(MAX_RENDER_SCALE, Math.max(MIN_RENDER_SCALE, requested));
  renderScale = maxScale;
  scaledFrames = scaledMs = 0;
  document.getElementById('scale-label')!.textContent = adaptive.checked
    ? `Max ${renderScaleInput.value}%`
    : 'Render scale';
  resize();
}

window.addEventListener('resize', resize);
renderScaleInput.addEventListener('input', setScale);
adaptive.addEventListener('change', setScale);
setScale();

// --- input: orbit + zoom -------------------------------------------------

const target = createOrbitCamera();
const pointers = new Map<number, [number, number]>();
const controls = document.querySelector<HTMLDetailsElement>('#controls')!;
const playback = document.querySelector<HTMLButtonElement>('#playback')!;
const orbit = document.querySelector<HTMLButtonElement>('#orbit')!;
const flightBtn = document.querySelector<HTMLButtonElement>('#flight')!;
const offLimit = document.querySelector<HTMLInputElement>('#off-limit')!;
const descent = document.querySelector<HTMLElement>('#descent')!;
offLimit.checked = false;
offLimit.addEventListener('change', () => {
  if (!ship) return;
  if (offLimit.disabled) return;
  ship.offLimit = offLimit.checked;
  controls.open = false;
  offLimit.blur();
  showFlightStatus();
  needsRender = true;
});
const lockBtn = document.querySelector<HTMLButtonElement>('#lock')!;
const resetBtn = document.querySelector<HTMLButtonElement>('#reset')!;
const fullscreen = document.querySelector<HTMLButtonElement>('#fullscreen')!;
let paused = false;
let orbitStart: typeof cam | null = null;
let orbitTime = 0;

function setOrbit(enabled: boolean): void {
  if (orbitStart) Object.assign(target, cam);
  orbitStart = enabled ? { ...cam } : null;
  orbitTime = 0;
  orbit.setAttribute('aria-pressed', String(enabled));
}

function zoom(factor: number): void {
  // Keep the critical curve visible at the closest camera position.
  target.distance = Math.min(80, Math.max(physics.rs * 6.9, target.distance * factor));
}

function showFlightStatus(): void {
  if (!ship) return;
  const distance = Math.hypot(...ship.pos) / physics.rs;
  const inside = distance <= 1;
  const guarded = ship.offLimit && distance < INNER_LIMIT;
  if (offLimit.disabled !== guarded) offLimit.disabled = guarded;
  if (offLimit.checked !== ship.offLimit) offLimit.checked = ship.offLimit;
  if (descent.hidden === ship.offLimit) descent.hidden = !ship.offLimit;
  const status = !inside ? 'OFF LIMIT  ·  One-way crossing' :
    ship.limit === 'inner' ? 'Model end  ·  Reset or Esc' : 'Inside horizon  ·  No return';
  if (descent.textContent !== status) descent.textContent = status;
  const locked = String(ship.locked);
  if (lockBtn.getAttribute('aria-pressed') !== locked) lockBtn.setAttribute('aria-pressed', locked);
  const cruise = String(ship.cruise);
  if (orbit.getAttribute('aria-pressed') !== cruise) orbit.setAttribute('aria-pressed', cruise);
}

function toggleCockpit(): void {
  const entering = !ship;
  pilot.reset();
  pointers.clear();
  controls.open = false;
  if (entering) {
    setOrbit(false);
    Object.assign(target, cam);
    boarding = reducedMotion.matches || paused ? 1 : 0;
    ship = launch(computeCameraBasis(cam), !reducedMotion.matches);
    void cockpit.load().then(ok => {
      if (!ok && ship) {
        boarding = 1;
        needsRender = true;
        console.warn('Cockpit art unavailable. Free camera controls remain active.');
      }
    });
    showFlightStatus();
  } else {
    if (paused && ship?.offLimit && ship.limit === 'inner') playback.click();
    ship = null;
    boarding = 1;
    setOrbit(false);
  }
  resize();
  document.body.classList.toggle('flying', entering);
  flightBtn.setAttribute('aria-pressed', String(entering));
  flightBtn.title = entering ? 'Exit cockpit (Esc)' : 'Enter cockpit (C)';
  flightBtn.querySelector('span')!.textContent = entering ? 'Exit' : 'Fly';
  orbit.querySelector('span')!.textContent = entering ? 'Cruise' : 'Auto orbit';
  orbit.title = entering ? 'Cruise around black hole' : 'Automatic orbit';
  resetBtn.title = entering ? 'Reset spacecraft' : 'Reset camera';
  resetBtn.setAttribute('aria-label', resetBtn.title);
  needsRender = true;
}

canvas.addEventListener('pointerdown', (e) => {
  controls.open = false;
  pointers.set(e.pointerId, [e.clientX, e.clientY]);
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('lostpointercapture', (e) => pointers.delete(e.pointerId));
canvas.addEventListener('pointerup', (e) => pointers.delete(e.pointerId));
canvas.addEventListener('pointercancel', (e) => pointers.delete(e.pointerId));
canvas.addEventListener('pointermove', (e) => {
  const last = pointers.get(e.pointerId);
  if (!last || (last[0] === e.clientX && last[1] === e.clientY)) return;
  // A tap to wake the fullscreen controls shouldn't interrupt a shot.
  if (orbitStart) setOrbit(false);
  pointers.set(e.pointerId, [e.clientX, e.clientY]);
  if (ship) {
    if (!paused && pointers.size === 1) {
      const scale = Math.PI / Math.max(420, canvas.clientHeight);
      steer(ship, (e.clientX - last[0]) * scale, (last[1] - e.clientY) * scale);
    }
    return;
  }
  if (pointers.size > 1) {
    for (const [id, [x, y]] of pointers) {
      if (id === e.pointerId) continue;
      const distance = Math.hypot(e.clientX - x, e.clientY - y);
      const previous = Math.hypot(last[0] - x, last[1] - y);
      if (distance > 2 && previous > 2) zoom(previous / distance);
      break;
    }
    return;
  }
  target.yaw -= (e.clientX - last[0]) * 0.005;
  target.pitch += (e.clientY - last[1]) * 0.005;
  const limit = Math.PI * 0.49;
  target.pitch = Math.max(-limit, Math.min(limit, target.pitch));
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (ship) return;
  setOrbit(false);
  zoom(Math.exp(e.deltaY * 0.001));
}, { passive: false });

playback.addEventListener('click', () => {
  paused = !paused;
  sound.pause(paused);
  pilot.reset();
  if (ship) needsRender = true; // update the on-board pause indicator
  if (paused) {
    boarding = 1;
    Object.assign(target, cam);
    if (fpsEl) fpsEl.textContent = 'Paused';
  }
  playback.setAttribute('aria-label', paused ? 'Play' : 'Pause');
  playback.title = paused ? 'Play (Space)' : 'Pause (Space)';
});
window.addEventListener('keydown', (e) => {
  if (e.altKey || e.metaKey || e.ctrlKey) return;
  if (e.code === 'Escape' && !e.repeat) {
    if (controls.open) controls.open = false;
    else if (ship) toggleCockpit();
    return;
  }
  if (e.code === 'KeyM' && !e.repeat) sound.toggle();
  if (controls.open && e.target instanceof HTMLInputElement) return;
  if (e.code === 'KeyC' && !e.repeat) toggleCockpit();
  if (ship && e.code === 'KeyL' && !e.repeat) lockBtn.click();
  if (ship && !paused) pilot.keydown(e);
  if (e.code === 'Space' && e.target === document.body) {
    e.preventDefault();
    if (!e.repeat) playback.click();
  }
});
flightBtn.addEventListener('click', toggleCockpit);
// Pointer activation should leave Space available for playback. Keep
// keyboard focus on the button for Tab/Space users.
document.querySelector('.transport')!.addEventListener('click', event => {
  if (event instanceof MouseEvent && event.detail > 0 && event.target instanceof Element) {
    event.target.closest('button')?.blur();
  }
});
flightBtn.addEventListener('pointerenter', cockpit.load);
flightBtn.addEventListener('focus', cockpit.load);
lockBtn.addEventListener('click', () => {
  if (!ship) return;
  setLock(ship, !ship.locked, physics.rs);
  showFlightStatus();
  needsRender = true;
});
orbit.addEventListener('click', () => {
  if (ship) {
    ship.cruise = !ship.cruise;
    if (ship.cruise) {
      setLock(ship, true, physics.rs);
      if (paused) playback.click();
    }
    showFlightStatus();
    needsRender = true;
    return;
  }
  if (paused && !orbitStart) playback.click();
  setOrbit(!orbitStart);
});
resetBtn.addEventListener('click', () => {
  if (ship) {
    if (paused && ship.offLimit && ship.limit === 'inner') playback.click();
    pilot.reset();
    boarding = 1;
    ship = launch(computeCameraBasis(createOrbitCamera()), false);
    showFlightStatus();
    needsRender = true;
    return;
  }
  setOrbit(false);
  Object.assign(target, createOrbitCamera());
  cam.yaw -= Math.round((cam.yaw - target.yaw) / (2 * Math.PI)) * 2 * Math.PI;
});
if (!document.fullscreenEnabled) fullscreen.remove();
fullscreen.addEventListener('click', async () => {
  if (document.fullscreenElement) await document.exitFullscreen();
  else await document.documentElement.requestFullscreen();
});

let idleTimer: number | undefined;
function revealControls(): void {
  window.clearTimeout(idleTimer);
  document.documentElement.classList.remove('idle');
  if (!document.fullscreenElement || controls.open) return;
  idleTimer = window.setTimeout(() => {
    if (!controls.open && !document.querySelector(':focus-visible') && !pointers.size) {
      document.documentElement.classList.add('idle');
    }
  }, 2400);
}
document.addEventListener('fullscreenchange', revealControls);
controls.addEventListener('toggle', revealControls);
for (const event of ['pointermove', 'pointerdown', 'pointerup', 'keydown', 'wheel']) {
  window.addEventListener(event, () => {
    if (document.fullscreenElement) revealControls();
  }, { passive: true });
}

function updateCamera(dt: number): void {
  if (ship) {
    if (paused) return;
    if (cockpit.ready) boarding = Math.min(1, boarding + dt / 0.78);
    const input = pilot.read();
    const count = Math.max(1, Math.ceil(dt * 90));
    for (let i = 0; i < count; i++) advanceFlight(ship, input, dt / count, physics.rs);
    sound.update(cam, physics, features, false, ship, input);
    showFlightStatus();
    if (ship.offLimit && ship.limit === 'inner') playback.click();
    return;
  }
  if (orbitStart && !paused) {
    orbitTime += dt;
    advanceOrbit(target, orbitStart, orbitTime);
  }
  sound.update(cam, physics, features, !!orbitStart, null);
  const delta = Math.max(
    Math.abs(target.yaw - cam.yaw), Math.abs(target.pitch - cam.pitch),
    Math.abs(target.distance - cam.distance), Math.abs(target.roll - cam.roll),
  );
  if (delta === 0) return;
  needsRender = true;
  if (delta < 1e-6) {
    Object.assign(cam, target);
    return;
  }
  const blend = 1 - Math.exp(-dt * 14);
  cam.yaw += (target.yaw - cam.yaw) * blend;
  cam.pitch += (target.pitch - cam.pitch) * blend;
  cam.distance += (target.distance - cam.distance) * blend;
  cam.roll += (target.roll - cam.roll) * blend;
}

// --- one-time uniforms / VAO --------------------------------------------

gl.bindVertexArray(vao);

// Static scene uniforms (set once).
gl.useProgram(sceneProgram);
gl.uniform1i(U.u_maxSteps, physics.maxSteps);
gl.uniform1f(U.u_dPhi, physics.dPhi);
gl.uniform1i(U.u_diskLight, 6);
gl.uniform1i(U.u_beltLanes, 3);
gl.uniform1i(U.u_galaxyCount, galaxyList.length);

// --- render loop ---------------------------------------------------------

function renderScene(t: number, seated: number): void {
  const basis = ship ? cockpitView(ship, physics.rs) : computeCameraBasis(cam);
  const frame = observer(Math.hypot(...basis.pos) / physics.rs, !!ship?.offLimit);
  const inner = physics.diskInner / physics.rs;
  if (features.orbits) {
    updateOrbits(bodies, t, inner, physics.orbitSpeed);
    if (features.disk) diskLight.update(t, bodies);
  }

  bindRenderTarget(gl, sceneRT);
  gl.useProgram(sceneProgram);
  gl.activeTexture(gl.TEXTURE6);
  gl.bindTexture(gl.TEXTURE_2D, diskLight.target.tex);

  gl.uniform2f(U.u_resolution, sceneRT.width, sceneRT.height);
  gl.uniform1f(U.u_time, t);
  gl.uniform3f(U.u_observer, frame.a, frame.b, frame.angle);
  gl.uniform3f(U.u_camPos, basis.pos[0], basis.pos[1], basis.pos[2]);
  gl.uniform3f(U.u_camForward, basis.forward[0], basis.forward[1], basis.forward[2]);
  gl.uniform3f(U.u_camRight, basis.right[0], basis.right[1], basis.right[2]);
  gl.uniform3f(U.u_camUp, basis.up[0], basis.up[1], basis.up[2]);
  // Keep the shadow framed on tall phone screens.
  const aspect = sceneRT.width / sceneRT.height;
  const initialFov = Math.tan(cam.fovY * 0.5);
  const fov = initialFov + (basis.fovTan - initialFov) * seated;
  gl.uniform1f(U.u_fovTan, fov * Math.max(1, 0.92 / aspect));
  gl.uniform1f(U.u_axisOffset, ship ? 0.155 * seated : 0);
  gl.uniform1i(U.u_showDisk, features.disk ? 1 : 0);
  gl.uniform1i(U.u_showPhotonRing, features.photonRing ? 1 : 0);
  gl.uniform1i(U.u_showJets, features.jets ? 1 : 0);
  gl.uniform1i(U.u_showOrbits, features.orbits ? 1 : 0);
  if (features.orbits) {
    gl.uniform4fv(U['u_bodies[0]'], bodies);
    gl.uniform2f(U.u_belt, BELT_RADIUS, (t - EPOCH) * orbitalRate(BELT_RADIUS, inner, physics.orbitSpeed));
  }
  gl.uniform1i(U.u_showNebulae, features.nebulae ? 1 : 0);

  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

const BLOOM_THRESHOLD = 0.85;
const BLOOM_STRENGTH = 0.073;
const EXPOSURE = 0.93;

interface FeatureToggles {
  bloom: boolean;
  disk: boolean;
  photonRing: boolean;
  jets: boolean;
  orbits: boolean;
  nebulae: boolean;
}

const features: FeatureToggles = {
  bloom: true,
  disk: true,
  photonRing: true,
  jets: true,
  orbits: true,
  nebulae: true,
};

function bindToggle(id: string, key: keyof FeatureToggles): void {
  const el = document.getElementById(id) as HTMLInputElement | null;
  if (!el) return;
  el.checked = features[key];
  el.addEventListener('change', () => {
    features[key] = el.checked;
    needsRender = true;
  });
}

bindToggle('toggle-bloom', 'bloom');
bindToggle('toggle-disk', 'disk');
bindToggle('toggle-photon-ring', 'photonRing');
bindToggle('toggle-jets', 'jets');
bindToggle('toggle-orbits', 'orbits');
bindToggle('toggle-nebulae', 'nebulae');

function renderBloom(): void {
  gl.useProgram(downsampleProgram);
  gl.uniform1i(Udown.u_src, 0);

  // Downsample chain. First mip applies bright-pass, others pass-through.
  let srcTex = sceneRT.tex;
  let srcW = sceneRT.width;
  let srcH = sceneRT.height;
  for (let i = 0; i < BLOOM_MIPS; i++) {
    bindRenderTarget(gl, bloomMips[i]);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, srcTex);
    gl.uniform2f(Udown.u_srcTexel, 1.0 / srcW, 1.0 / srcH);
    gl.uniform1f(Udown.u_threshold, i === 0 ? BLOOM_THRESHOLD : -1.0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    srcTex = bloomMips[i].tex;
    srcW = bloomMips[i].width;
    srcH = bloomMips[i].height;
  }

  // Upsample chain (additive blending into the larger mip).
  gl.useProgram(upsampleProgram);
  gl.uniform1i(Uup.u_src, 0);
  gl.uniform1f(Uup.u_radius, Math.max(0.8, Math.min(sceneRT.width, sceneRT.height) / 760));
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  for (let i = BLOOM_MIPS - 1; i > 0; i--) {
    const src = bloomMips[i];
    const dst = bloomMips[i - 1];
    bindRenderTarget(gl, dst);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform2f(Uup.u_srcTexel, 1.0 / src.width, 1.0 / src.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  gl.disable(gl.BLEND);
}

function renderComposite(seated: number): void {
  bindRenderTarget(gl, null, canvas!.width, canvas!.height);
  gl.useProgram(compositeProgram);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, sceneRT.tex);
  gl.uniform1i(Ucomp.u_scene, 0);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, bloomMips[0].tex);
  gl.uniform1i(Ucomp.u_bloom, 1);
  gl.uniform1f(Ucomp.u_bloomStrength, features.bloom ? BLOOM_STRENGTH : 0.0);
  gl.uniform1f(Ucomp.u_exposure, EXPOSURE);
  gl.uniform1i(Ucomp.u_cockpit, ship && cockpit.ready ? 1 : 0);
  if (ship && cockpit.ready) {
    cockpit.update(ship, physics.rs, paused);
    gl.uniform1i(Ucomp.u_cabinTex, 4);
    gl.uniform1i(Ucomp.u_panelTex, 5);
    gl.uniform2f(Ucomp.u_motion, ship.bank, ship.thrust);
    gl.uniform1f(Ucomp.u_boarding, seated);
  }
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

// --- FPS HUD --------------------------------------------------------------

const fpsEl = document.getElementById('fps');
let lastFrameTime = performance.now();
let emaFrameMs = 16.7;
let lastFpsRefresh = 0;

function updateFps(now: number): void {
  const dt = now - lastFrameTime;
  lastFrameTime = now;
  if (dt > 0 && dt < 1000) {
    emaFrameMs += (dt - emaFrameMs) * 0.1;
  }
  if (fpsEl && now - lastFpsRefresh > 250) {
    const fps = 1000 / Math.max(emaFrameMs, 0.01);
    fpsEl.textContent = `${fps.toFixed(0).padStart(3, ' ')} fps  ${emaFrameMs.toFixed(1).padStart(4, ' ')} ms`;
    lastFpsRefresh = now;
  }
}

// --- render loop ----------------------------------------------------------

let simulationTime = EPOCH;

function renderCurrentFrame(seated = boarding * boarding * (3 - 2 * boarding)): void {
  renderScene(simulationTime, seated);
  if (features.bloom) renderBloom();
  renderComposite(seated);
  needsRender = false;
}

function frame(): void {
  const now = performance.now();
  const elapsed = now - lastFrameTime;
  adjustResolution(elapsed);
  resize();
  const dt = Math.min(0.1, elapsed * 0.001);
  if (!paused) simulationTime += dt;
  updateCamera(dt);
  // Keep the last presented frame when paused. Camera, settings and
  // viewport changes still update the image without advancing the gas.
  if (!paused || needsRender) renderCurrentFrame();
  if (paused) lastFrameTime = now;
  else updateFps(now);
  requestAnimationFrame(frame);
}

record('Scene target · ' + sceneRT.width + ' × ' + sceneRT.height);
progress(8, 'Tracing first light');
await new Promise(requestAnimationFrame);
renderCurrentFrame();
const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
gl.flush();
record('First frame submitted');
if (fence) {
  let status = gl.clientWaitSync(fence, 0, 0);
  while (status === gl.TIMEOUT_EXPIRED) {
    await new Promise(requestAnimationFrame);
    status = gl.clientWaitSync(fence, 0, 0);
  }
  gl.deleteSync(fence);
  if (status === gl.WAIT_FAILED) throw Error('GPU frame check failed');
  record('First frame complete');
}
if (gl.isContextLost()) throw Error('WebGL context lost during startup');
lastFrameTime = performance.now();
requestAnimationFrame(frame);

// --- 4K capture -----------------------------------------------------------

const capture4kBtn = document.querySelector<HTMLButtonElement>('#capture-4k')!;

function snapshot4K(): Promise<Blob | null> {
  try {
    canvas!.width = 3840;
    canvas!.height = 2160;
    resizeTargets(canvas!.width, canvas!.height);
    renderCurrentFrame(1); // never export a partially boarded cockpit
    // Snapshot the drawing buffer now, before WebGL discards it. The
    // browser handles orientation and encodes asynchronously.
    return new Promise(resolve => canvas!.toBlob(resolve, 'image/png'));
  } finally {
    resize();
    renderCurrentFrame();
    lastFrameTime = performance.now();
  }
}

capture4kBtn.addEventListener('click', async () => {
  capture4kBtn.disabled = true;
  const label = capture4kBtn.querySelector('span')!;
  label.textContent = 'Saving…';
  try {
    if (ship && !cockpit.ready) {
      const requestedShip = ship;
      const ok = await cockpit.load();
      if (requestedShip !== ship) return;
      if (!ok) throw new Error('Cockpit art unavailable');
    }
    const blob = await snapshot4K();
    if (!blob) throw new Error('PNG encoding failed');
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `blackhole_4k_${Date.now()}.png`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    console.error('Unable to capture the scene', err);
    label.textContent = 'Save failed';
    await new Promise(resolve => window.setTimeout(resolve, 1800));
  } finally {
    capture4kBtn.disabled = false;
    label.textContent = '4K PNG';
  }
});
