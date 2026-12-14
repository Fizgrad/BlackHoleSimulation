import cabinUrl from '../assets/cockpit.png';
import { cockpitView, dot, type Flight } from '../scene/flight';

const amber = '#ffbf78';
const ice = '#a7efff';
const faint = '#43717d';

// A small live instrument texture. Upload only when a displayed value
// changes. It stays on the physical panel even in a UI-free 4K capture.
function drawPanel(ctx: CanvasRenderingContext2D, range: string, speed: string,
                   state: string, bearing: number, angle: number, roll: number): void {
  ctx.fillStyle = '#07151c';
  ctx.fillRect(0, 0, 1120, 260);
  function text(label: string, x: number, y: number, size: number, color: string): void {
    ctx.font = `${size < 50 ? 600 : 500} ${size}px ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.fillStyle = color;
    ctx.fillText(label, x, y);
  }
  text('RANGE / Rs', 210, 64, 36, ice);
  text(range, 210, 153, 84, '#f4f9fa');
  text(state, 210, 217, 36, state.includes('LIMIT') || state === 'PROXIMITY' || state === 'RIM LOCK' ? '#ff855e' : amber);
  text('SPEED / Rs·s⁻¹', 910, 64, 36, ice);
  text(speed, 910, 153, 84, '#f4f9fa');
  for (let i = 0; i < 24; i++) {
    ctx.fillStyle = i < Math.round(Number(speed) * 1.8) ? (i > 11 ? amber : ice) : '#21404a';
    ctx.fillRect(773 + i * 11.5, 195, 7, 21);
  }
  ctx.save();
  ctx.translate(560, 130);
  ctx.lineWidth = 3;
  ctx.strokeStyle = faint;
  for (const r of [53, 100]) {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, 2 * Math.PI);
    ctx.stroke();
  }
  ctx.save();
  ctx.rotate(roll);
  for (let i = 0; i < 36; i++) {
    ctx.fillStyle = i % 9 ? faint : ice;
    ctx.fillRect(-2, -112, 4, i % 9 ? 9 : 23);
    ctx.rotate(Math.PI / 18);
  }
  ctx.fillStyle = ice;
  ctx.fillRect(-91, -2, 61, 4);
  ctx.fillRect(30, -2, 61, 4);
  ctx.restore();
  // Angular separation, not a flat projection: the beacon stays on the
  // right side of the dial even when the black hole goes behind the ship.
  ctx.rotate(bearing);
  ctx.translate(Math.min(93, angle * 82), 0);
  ctx.strokeStyle = amber;
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(0, 0, 13, 0, 2 * Math.PI);
  ctx.stroke();
  ctx.restore();
}

export function createCockpit(gl: WebGL2RenderingContext, invalidate: () => void) {
  const cabin = gl.createTexture();
  const panel = gl.createTexture();
  const screen = document.createElement('canvas');
  screen.width = 1120;
  screen.height = 260;
  const ctx = screen.getContext('2d')!;
  const image = new Image();
  let ready = false;
  let loading: Promise<boolean> | undefined;
  let previous = '';

  function bind(unit: number, texture: WebGLTexture | null): void {
    gl.activeTexture(unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  function upload(): void {
    bind(gl.TEXTURE4, cabin);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    bind(gl.TEXTURE5, panel);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, screen.width, screen.height);
    gl.activeTexture(gl.TEXTURE0);
    ready = true;
    invalidate();
  }
  function load(): Promise<boolean> {
    loading ??= new Promise<boolean>(resolve => {
      image.onload = () => {
        upload();
        resolve(true);
      };
      image.onerror = () => {
        loading = undefined; // allow a retry after a failed download
        resolve(false);
      };
      image.src = cabinUrl;
    });
    return loading;
  }

  return {
    load,
    get ready() { return ready; },
    update(ship: Flight, rs: number, paused: boolean) {
      const radius = Math.hypot(...ship.pos);
      const range = (radius / rs).toFixed(2);
      const speed = (Math.hypot(...ship.velocity) / rs).toFixed(2);
      const state = ship.offLimit && ship.limit === 'inner' ? 'MODEL END' :
        paused ? 'PAUSED' : radius <= rs ? 'INSIDE' : ship.limit === 'inner' ? 'NEAR LIMIT' :
        ship.limit === 'outer' ? 'FAR LIMIT' : ship.gaze > 0.06 ? 'RIM LOCK' :
        radius < 6 * rs ? 'PROXIMITY' :
        ship.cruise ? 'CRUISE' : ship.locked ? 'TRACKING' : 'FREE FLIGHT';
      const view = cockpitView(ship, rs);
      const angle = Math.acos(Math.min(1, Math.max(-1, -dot(ship.pos, view.forward) / radius)));
      const bearing = angle < 0.01 ? 0 : Math.atan2(dot(ship.pos, view.up), -dot(ship.pos, view.right));
      const roll = Math.atan2(ship.right[1], ship.up[1]) + ship.bank;
      const key = [range, speed, state, bearing.toFixed(2), angle.toFixed(2), roll.toFixed(2)].join();
      if (previous === key) return;
      previous = key;
      drawPanel(ctx, range, speed, state, bearing, angle, roll);
      gl.activeTexture(gl.TEXTURE5);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, screen);
      gl.activeTexture(gl.TEXTURE0);
    },
  };
}
