import vertSrc from '../shaders/fullscreen.vert?raw';
import diskSrc from '../shaders/disk.frag?raw';
import beltSrc from '../shaders/belt.frag?raw';
import irradianceSrc from '../shaders/irradiance.frag?raw';
import { BELT_RADIUS } from '../scene/orbits';
import { createProgram, getUniformLocations } from './program';
import { bindRenderTarget, createRenderTarget } from './fbo';

export interface DiskParams {
  rs: number;
  diskInner: number;
  diskOuter: number;
  orbitSpeed: number;
}

const sharedUniforms = ['u_noise', 'u_rs', 'u_diskInner', 'u_diskOuter', 'u_orbitSpeed'] as const;

// The geodesic pass and light atlas share both the emitter and its parameters.
export async function createDiskProgram(gl: WebGL2RenderingContext, source: string, params: DiskParams) {
  const program = await createProgram(gl, vertSrc, source
    .replace('#include "disk.frag"', diskSrc)
    .replace('#include "belt.frag"', beltSrc));
  const u = getUniformLocations(gl, program, sharedUniforms);
  gl.useProgram(program);
  gl.uniform1i(u.u_noise, 3);
  gl.uniform1f(u.u_rs, params.rs);
  gl.uniform1f(u.u_diskInner, params.diskInner);
  gl.uniform1f(u.u_diskOuter, params.diskOuter);
  gl.uniform1f(u.u_orbitSpeed, params.orbitSpeed);
  return program;
}

export async function createDiskLight(gl: WebGL2RenderingContext, params: DiskParams) {
  const program = await createDiskProgram(gl, irradianceSrc, params);
  gl.useProgram(program);
  const u = getUniformLocations(gl, program, [
    'u_time', 'u_bodies[0]', 'u_tiles', 'u_beltRadius', 'u_reflectedExposure',
  ] as const);
  // Each pair of rows holds energy and direction: giant, lava world, belt.
  const sectors = 16, bands = 4;
  const target = createRenderTarget(gl, sectors * bands, 6);
  gl.bindTexture(gl.TEXTURE_2D, target.tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.uniform2f(u.u_tiles, sectors, bands);
  gl.uniform1f(u.u_beltRadius, BELT_RADIUS);
  gl.uniform1f(u.u_reflectedExposure, 28); // illustrative reflected-light exposure
  let lastTime = -1;
  return {
    target,
    update(time: number, bodies: Float32Array): void {
      // The orbits depend only on simulation time, not the viewer. Paused
      // redraws, camera changes and 4K exports reuse the same incident field.
      if (time === lastTime) return;
      bindRenderTarget(gl, target);
      gl.useProgram(program);
      gl.uniform1f(u.u_time, time);
      gl.uniform4fv(u['u_bodies[0]'], bodies, 0, 8); // first two vec4s are planets
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      lastTime = time;
    },
  };
}
