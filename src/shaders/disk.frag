// Shared by the lensed view and the incident light seen by orbiting bodies.
uniform float u_time;
uniform sampler3D u_noise;
uniform float u_orbitSpeed;
uniform float u_rs;
uniform float u_diskInner;
uniform float u_diskOuter;

float vnoise(vec3 p) {
  vec3 f = fract(p);
  vec3 q = floor(p) + f * f * (3.0 - 2.0 * f);
  return textureLod(u_noise, (q + 0.5) / vec3(textureSize(u_noise, 0)), 0.0).r;
}

float fbm(vec3 p, int octaves) {
  float a = 0.5, s = 0.0, n = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    s += a * vnoise(p);
    n += a;
    p *= 2.03;
    a *= 0.5;
  }
  return s / max(n, 1e-4);
}

float ridged(vec3 p, int octaves) {
  float a = 0.5, s = 0.0, n = 0.0;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    float v = 1.0 - abs(vnoise(p) * 2.0 - 1.0);
    v *= v;
    s += a * v;
    n += a;
    p *= 2.1;
    a *= 0.5;
  }
  return s / max(n, 1e-4);
}

// Embed azimuth on a circle so even highly stretched filaments join at ±pi.
// Log radius keeps the eddies roughly proportional to local orbital radius.
float diskFlow(float azimuth, float logR, float age, float velocity, float detail) {
  float angle = azimuth - velocity * age + 1.55 * logR;
  vec2 orbit = vec2(cos(angle), sin(angle));
  vec3 p = vec3(orbit * 5.2, logR * 21.0);
  float eddy = fbm(p * vec3(0.54, 0.54, 0.45) + 21.2, 3) - 0.5;
  float curl = fbm(p * 1.7 + 5.4, 3) - 0.5;
  p.z += 3.8 * eddy + (0.42 + 0.58 * detail) * curl;
  p.xy += vec2(-orbit.y, orbit.x) * (0.85 * curl + 1.2 * eddy);
  float lanes = fbm(p, 4);
  vec3 filaments = p * vec3(2.6, 2.6, 4.4) + lanes * 1.1;
  float body = 0.96 * eddy + 1.12 * (lanes - 0.5) + 0.22 * curl;
  if (detail <= 0.0) return body;
  float threads = ridged(filaments, 2);
  float grain = vnoise(filaments * vec3(2.8, 2.8, 1.7));
  return body + detail * (0.56 * (threads - 0.42) + 0.25 * (grain - 0.5));
}

// Two staggered, co-rotating fields. Reset each field only while invisible,
// so local Keplerian shear stays bounded even after hours of animation.
float plasma(float angle, float logR, float detail) {
  float omega = u_orbitSpeed * exp(-1.5 * max(logR, log(0.8)));
  float phase = fract(u_time / 12.0);
  float a = diskFlow(angle, logR, 12.0 * (phase - 0.5), omega, detail);
  float b = diskFlow(angle + 2.4, logR, 12.0 * (fract(phase + 0.5) - 0.5), omega, detail);
  float w = smoothstep(0.0, 0.5, abs(phase - 0.5));
  return dot(normalize(vec2(1.0 - w, w)), vec2(a, b));
}

// A visible-light palette for redshifted gas through white-hot plasma.
// Input includes gravitational and line-of-sight Doppler shifts.
vec3 thermalTint(float heat) {
  vec3 c = mix(vec3(1.0, 0.07, 0.022), vec3(1.0, 0.26, 0.075),
               smoothstep(0.30, 0.74, heat));
  c = mix(c, vec3(1.0, 0.72, 0.41), smoothstep(0.70, 1.07, heat));
  return mix(c, vec3(0.86, 0.935, 1.0), smoothstep(0.98, 1.38, heat));
}

float diskAngle(vec3 p) {
  return atan(p.z, p.x) - 0.047 * u_time + 1.94;
}

// Direction is from the emitting patch to its receiver, not the camera
// unless this is the geodesic pass. Returns premultiplied linear radiance.
vec4 diskEmission(vec3 p, vec3 viewDir, float flow) {
  float r = length(p.xz);
  float x = r / u_diskInner;
  float gas = exp2(clamp(4.55 * flow, -4.0, 2.6));
  float edge = r - 0.45 * u_rs * flow;
  float outer = 1.0 - smoothstep(0.48 * u_diskOuter, 1.08 * u_diskOuter, edge);
  float inner = smoothstep(0.91, 1.16, edge / u_diskInner);
  float plunge = (1.0 - inner) * smoothstep(0.70, 1.02, x)
               * (0.38 + 1.5 * smoothstep(-0.18, 0.28, flow));

  // Thin-disk flux ~ (1 - sqrt(r_in/r)) / r^3, with faint streams
  // continuing across the inner boundary as the material plunges in.
  float invX = min(1.0, u_diskInner / edge);
  float flux = 17.65 * invX * invX * invX * (1.0 - sqrt(invX));
  float beta = sqrt(0.5 * u_rs / max(r - u_rs, u_rs));
  float mu = dot(vec2(-p.z, p.x) / r, viewDir.xz);
  float doppler = sqrt(1.0 - beta * beta) / (1.0 - beta * mu);
  float redshift = sqrt(1.0 - u_rs / r);
  float shift = redshift * doppler;
  float heat = pow(max(flux, 0.045), 0.25) * (0.44 + 0.63 * shift)
             * (1.0 + 0.38 * flow);
  vec3 tint = thermalTint(heat);
  float path = inversesqrt(0.14 + viewDir.y * viewDir.y);
  float tau = outer * (2.3 * inner + 0.35 * plunge) * path * sqrt(gas);
  float opacity = 1.0 - exp(-tau);
  float radiance = (2.45 * flux + 0.14 * plunge) * gas
                 * shift * shift * shift;
  return vec4(tint * radiance * opacity, opacity);
}
