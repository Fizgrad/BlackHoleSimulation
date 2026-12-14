import { createDiskLight } from '../src/gl/diskLight';
import { bindRenderTarget, checkFloatFBOSupport } from '../src/gl/fbo';
import { createGL } from '../src/gl/program';
import { createFullscreenTriangle } from '../src/gl/quad';
import { createNoiseVolume } from '../src/gl/noise';
import { EPOCH } from '../src/scene/orbits';

const result = document.querySelector('#result')!;
function check(ok: boolean, label: string): void {
  if (!ok) throw Error(label);
  result.textContent += '\n✓ ' + label;
}

async function test(): Promise<void> {
  const gl = createGL(document.createElement('canvas'));
  checkFloatFBOSupport(gl);
  gl.bindVertexArray(createFullscreenTriangle(gl));
  const light = await createDiskLight(gl, { rs: 1, diskInner: 3, diskOuter: 14, orbitSpeed: 0.32 });
  gl.activeTexture(gl.TEXTURE3);
  createNoiseVolume(gl);
  const { width, height } = light.target;
  const data = new Float32Array(width * height * 4);

  // A matched pair sees exactly the same emitter at the same time.
  function exposed(a: number[], b: number[], time: number) {
    light.update(time, new Float32Array([...a, 0.225, ...b, 0.04]));
    bindRenderTarget(gl, light.target);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, data);
    if (gl.getError() || data.some(n => !Number.isFinite(n))) throw Error('Invalid HDR light');
    const totals = [0, 0];
    for (let body = 0; body < 2; body++) {
      for (let i = 0; i < width; ++i) {
        const k = (2 * body * width + i) * 4;
        const d = k + width * 4;
        if (Math.abs(Math.hypot(data[d], data[d + 1], data[d + 2]) - 1) > 0.002) {
          throw Error('Non-unit light direction');
        }
        totals[body] += 0.2126 * data[k] + 0.7152 * data[k + 1] + 0.0722 * data[k + 2];
      }
    }
    return totals;
  }
  const edge = [36, 0, 0];
  const tilted = [Math.sqrt(36 ** 2 - 12 ** 2), 12, 0];
  const [near, far] = exposed(edge, [72, 0, 0], EPOCH);
  check(far > 0 && near > 3 * far && near < 6 * far, 'distance falloff');
  const [flat, high] = exposed(edge, tilted, EPOCH + 1);
  check(flat > 0 && high > flat * 2, 'projected area of the disk');
  const [over, under] = exposed([36, 0.01, 0], [36, -0.01, 0], EPOCH + 2);
  check(Math.abs(over - under) < over * 0.001, 'symmetric plane crossing');
  const [repeat] = exposed(edge, tilted, EPOCH);
  check(near === repeat, 'repeatable at the same time');
  const [later] = exposed(edge, tilted, EPOCH + 4);
  check(Math.abs(later - repeat) > 1e-5, 'moving plasma changes illumination');
  check(data.slice(4 * width * 4, 5 * width * 4).some((v, i) => i % 4 === 0 && v > 0),
    'debris probes illuminated');
}

try {
  await test();
  result.textContent += '\nPassed';
} catch (err) {
  result.textContent += '\nFailed: ' + String(err);
  throw err;
}
