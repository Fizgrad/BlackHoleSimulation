// A periodic lattice of scalar values. The GPU interpolates the eight
// neighbours in one lookup, shared by the disk, jets and interstellar dust.
export function createNoiseVolume(gl: WebGL2RenderingContext): WebGLTexture {
  const size = 64;
  const values = new Uint8Array(size ** 3);
  let state = 0x13a92d7b;
  for (let i = 0; i < values.length; ++i) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    values[i] = state >>> 24;
  }
  const texture = gl.createTexture();
  if (!texture) throw new Error('Could not allocate noise volume');
  gl.bindTexture(gl.TEXTURE_3D, texture);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, size, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, values);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  return texture;
}
