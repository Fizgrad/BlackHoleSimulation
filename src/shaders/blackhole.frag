#version 300 es
//
// blackhole.frag - Schwarzschild black hole + accretion disk + starfield.
//
// Method: per-pixel geodesic integration in the orbital-plane impact-
// parameter formulation. We integrate the inverse radial coordinate
// u = 1/r against the orbital angle phi using the Schwarzschild
// null-geodesic ODE:
//
//     d^2 u / d phi^2 = -u + (3/2) * rs * u^2
//
// where rs = 2GM/c^2 is the Schwarzschild radius (a uniform here).
// We march this with RK4 in fixed angular steps, terminating when
// the ray either falls inside the horizon (u * rs >= 1) or escapes
// to infinity (r large). The accretion disk (in the world y=0 plane)
// is detected by sign-change crossings between integration samples.
//
// Reference: standard derivation, e.g. Hartle "Gravity" ch.9.
//

precision highp float;
precision highp int;
precision highp sampler2DArray;
precision highp sampler3D;

in vec2 v_ndc;
out vec4 fragColor;

uniform vec2  u_resolution;
uniform float u_time;
uniform sampler3D u_noise;
uniform float u_orbitSpeed;

uniform vec3  u_camPos;
uniform vec3  u_camForward;
uniform vec3  u_camRight;
uniform vec3  u_camUp;
uniform float u_fovTan;
uniform float u_axisOffset;

uniform float u_rs;
uniform float u_diskInner;
uniform float u_diskOuter;

uniform int   u_maxSteps;
uniform float u_dPhi;

uniform bool u_showDisk;
uniform bool u_showPhotonRing;
uniform bool u_showJets;
uniform bool u_showNebulae;

#define GAL_MAX 7
uniform sampler2DArray u_galaxyTex;
uniform int   u_galaxyPhotos;
uniform vec3  u_galaxyCenter[GAL_MAX];
uniform float u_galaxyScale[GAL_MAX];
uniform vec3  u_galaxyElong[GAL_MAX];
uniform float u_galaxyEllip[GAL_MAX];

// --- noise primitives ---------------------------------------------------

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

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

// --- starfield ----------------------------------------------------------

// Hash the whole cell before splitting its bits into independent attributes.
// Integer arithmetic avoids repeating the same few positions at high densities.
vec4 starRandom(ivec2 cell, uint seed) {
  uint h = uint(cell.x) * 0x9e3779b9u ^ uint(cell.y) * 0x85ebca6bu ^ seed;
  h = (h ^ (h >> 16u)) * 0x7feb352du;
  h = (h ^ (h >> 15u)) * 0x846ca68bu;
  h ^= h >> 16u;
  return vec4(uvec4(h) >> uvec4(0u, 8u, 16u, 24u) & 255u) / 256.0;
}

vec3 starColor(float t) {
  // Hot blue-white stars, a large near-neutral population and a few
  // cool giants. The surrounding glow keeps the colour of the source.
  vec3 white = vec3(1.0, 0.966, 0.92);
  vec3 cool = mix(vec3(1.0, 0.77, 0.52), vec3(1.0, 0.44, 0.22), smoothstep(0.92, 1.0, t));
  return mix(mix(vec3(0.43, 0.67, 1.0), white, smoothstep(0.03, 0.45, t)),
             cool, smoothstep(0.56, 0.88, t));
}

// Size each row at its midpoint and use an integer number of columns.
// This keeps cell areas roughly constant even near the poles.
vec2 skyGrid(vec2 angles, float count) {
  float scale = count / 6.2831853;
  float y = min(angles.y * scale, 0.5 * count - 0.001);
  float circumference = sin((floor(y) + 0.5) / scale);
  float columns = max(1.0, floor(count * circumference + 0.5));
  return vec2(fract(angles.x / 6.2831853) * columns, y);
}

// A Gaussian star convolved with the projected pixel footprint. The
// cross term keeps images tangential around the Einstein ring.
vec3 starLayer(vec2 angles, vec3 cov, float density, float count, uint seed, float power) {
  float scale = count / 6.2831853;
  // When a pixel covers several cells, fade towards the population's
  // integrated flux rather than choosing one flickering representative.
  float area = (cov.x + cov.y) * scale * scale;
  float unresolved = smoothstep(0.06, 0.70, area);
  vec3 glow = vec3(0.0035, 0.0033, 0.0031) * (density * power * unresolved);
  if (unresolved >= 1.0) return glow;

  vec2 grid = skyGrid(angles, count);
  vec4 star = starRandom(ivec2(grid), seed);
  if (star.w >= density) return glow;
  vec2 d = fract(grid) - (0.16 + 0.68 * star.xy);
  float mag = star.z;
  float hot = pow(mag, 16.0);
  // Narrow core plus extended scattering wings for bright stars.
  // Use an angular width up to the limit set by each cell's margin.
  float variance = min(0.0024, 6.0e-8 * scale * scale) * (1.0 + 0.55 * hot);
  vec3 v = cov * scale * scale + vec3(variance, variance, 0.0);
  float det = max(variance * variance, v.x * v.y - v.z * v.z);
  float r2 = dot(d * d, v.yx) - 2.0 * v.z * d.x * d.y;
  float core = exp(-0.5 * max(r2, 0.0) / det) * variance * inversesqrt(det);
  float halo = 0.021 * hot * hot * exp(-dot(d, d) * 71.0);
  float energy = min(5.0, 0.0023 / variance);
  float flux = (0.046 + 0.35 * mag * mag * mag + 5.0 * hot * hot) * power;
  vec3 colour = starColor(fract(star.x + 5.3 * star.y));
  return glow + colour * ((core * energy + halo) * flux * (1.0 - unresolved));
}

float gaussian(float x) {
  return exp(-0.5 * x * x);
}

// Sample the Galaxy directly in a rotated sky frame so its clouds
// remain continuous across the longitude seam.
const vec3 GALACTIC_POLE = normalize(vec3(0.5263, 0.6747, -0.5174));
const vec3 BULGE_DIR = normalize(vec3(-0.791, 0.177, -0.585));

struct Galaxy {
  vec3 light;
  vec3 transmission;
  float stars;
};

Galaxy milkyWay(vec3 dir) {
  Galaxy sky = Galaxy(vec3(0.0), vec3(1.0), 0.0);
  float lat = dot(dir, GALACTIC_POLE);
  if (abs(lat) > 0.56) return sky;

  vec3 tangent = normalize(cross(GALACTIC_POLE, BULGE_DIR));
  vec3 p = vec3(dot(dir, tangent), lat, dot(dir, cross(tangent, GALACTIC_POLE)));
  float toCentre = max(p.z, 0.0);
  float inner = pow(toCentre, 5.0);
  float bend = fbm(p * 5.6 + 2.3, 4) - 0.5;
  float sweep = fbm(p * 18.0 - 1.7, 4) - 0.5;
  float h = lat + 0.056 * bend + 0.022 * sweep;
  p.y *= 1.48;
  vec3 q = 10.0 * p + vec3(0.36 * sweep, 0.42 * bend, 0.51 * sweep);
  float clouds = fbm(q * 1.8, 6);
  float wisps = fbm(q * 10.7 + 1.35 * clouds, 5);
  float structure = 0.57 * clouds + 0.43 * wisps;
  float thin = gaussian(h / (0.059 + 0.032 * inner));
  float thick = gaussian(h / 0.168);
  float core = exp(-13.0 * abs(h + 0.07 * p.x)) * pow(toCentre, 18.0);

  // Molecular clouds: dense, cool cores with a fraying outer boundary.
  float slope = fbm(q * 0.95 + 21.7, 4) - 0.5;
  float lane = h + 0.083 * slope - 0.012 + 0.015 * (wisps - 0.5);
  float knots = fbm(q * vec3(3.5, 4.8, 3.5) + 0.46 * sweep + 4.1, 6);
  float lace = ridged(q * 19.0 + vec3(1.5, 2.1, 1.8) * knots, 4);
  float depth = (0.56 + 0.48 * inner) * (
      (1.20 * gaussian(lane / 0.021) + 0.35 * gaussian((h + 0.036) / 0.042))
       * exp2(6.8 * (knots - 0.49) + 1.85 * (lace - 0.37))
      + 2.25 * smoothstep(0.50, 0.80, knots + 0.20 * slope) * gaussian(h / 0.12));
  sky.transmission = exp(-depth * vec3(0.64, 1.03, 1.42));
  float grain = exp2(7.2 * (structure - 0.5));
  float field = 0.5 * thick + 0.74 * thin * grain + 0.92 * core;
  sky.stars = field * (0.56 + 0.64 * inner);
  if (!u_showNebulae) return sky;

  vec3 unresolved = mix(vec3(0.017, 0.036, 0.078), vec3(0.085, 0.092, 0.124),
                        inner * (0.42 + 0.58 * clouds));
  vec3 starlight = unresolved * (0.15 * thick + 0.75 * thin * grain)
                 + vec3(0.18, 0.129, 0.082) * core * (0.65 + 0.5 * clouds);
  // The cool foreground population sits in front of the densest dust.
  sky.light = starlight * sky.transmission + vec3(0.0015, 0.0020, 0.0047) * thick * grain;
  return sky;
}

// Patchy, illuminated rims around young clusters. Vary the path length
// through each cloud and let cooler dust cut into the emitting gas.
vec3 nebula(vec3 dir, vec3 center, float scale, vec3 light, float seed) {
  vec3 q = (dir - center) * scale;
  float r2 = dot(q, q);
  if (r2 > 6.0) return vec3(0.0);
  vec3 p = q * 2.55 + seed;
  float cloud = fbm(p, 5);
  float billow = fbm(p * 3.1 + 2.0 * cloud, 4);
  float rim = ridged(p * 6.0 + vec3(billow, cloud, billow) * 3.0, 4);
  float cavity = sqrt(r2) + 0.92 * (cloud - 0.5);
  float shell = gaussian((cavity - 0.62) / 0.21);
  float shape = smoothstep(0.35, 0.75, 0.59 * cloud + 0.41 * billow);
  float glow = (0.22 + shape) * (0.26 + 1.6 * rim) * (0.35 + 0.90 * shell);
  return light * glow * exp(-r2);
}

// The seven optional image slots represent different apparent profiles.
// Preserve those silhouettes when rendering a sky without photographs.
vec3 galaxyProfile(vec2 p, int i) {
  vec3 old = vec3(1.0, 0.81, 0.63);
  float seed = float(i) * 13.27;
  float cloud = fbm(vec3(p * 9.0, seed), 4);
  float radius = length(p);
  float core = exp(-11.0 * length(p * vec2(1.0, 1.38)));
  if (i == 5) {
    // Diffuse elliptical.
    return old * (0.78 * core + 0.17 * exp(-4.5 * radius));
  }
  if (i == 2 || i == 3 || i == 6) {
    // Edge-on spirals and a compact starburst, bisected by dust.
    float height = p.x + (0.10 * cloud - 0.05);
    float disk = exp(-abs(p.y) * 3.7 - abs(height) * 13.0);
    float dust = gaussian((height + 0.035) / 0.044) * (0.9 + 1.6 * cloud);
    vec3 gas = i == 3 ? vec3(0.54, 0.14, 0.13) * exp(-5.8 * radius) * cloud : vec3(0.0);
    return (old * core + vec3(0.37, 0.41, 0.52) * disk + gas)
           * exp(-dust * vec3(0.71, 1.0, 1.32));
  }

  // Spirals. Lock the inner arms to a straight bar for the barred type.
  float r = i == 4 ? max(0.31, radius) : radius;
  float angle = radius > 0.0 ? atan(p.y, p.x) : 0.0;
  float phase = angle + seed - 2.7 * log(r + 0.08) + 0.56 * cloud;
  float arms = pow(0.5 + 0.5 * cos(2.0 * phase), 3.0);
  float disk = (0.10 + 1.2 * arms) * cloud * exp(-3.6 * radius);
  return old * 0.84 * core + vec3(0.25, 0.39, 0.66) * disk;
}

vec3 distantGalaxies(vec3 dir) {
  vec3 col = vec3(0.0);
  for (int i = 0; i < GAL_MAX; ++i) {
    vec3 center = u_galaxyCenter[i];
    if (dot(dir, center) < 0.997) continue;
    vec3 east = normalize(cross(center, u_galaxyElong[i]));
    vec3 north = cross(center, east);
    vec2 p = vec2(dot(dir, east), dot(dir, north)) * u_galaxyScale[i];
    p.y /= mix(1.0, 2.2, u_galaxyEllip[i]);
    float r = length(p);
    if (r > 1.0) continue;
    float edge = 1.0 - smoothstep(0.72, 1.0, r);

    if ((u_galaxyPhotos & (1 << i)) != 0) {
      vec4 texel = textureLod(u_galaxyTex, vec3(p * vec2(0.5, -0.5) + 0.5, float(i)), 0.0);
      float lum = max(texel.r, max(texel.g, texel.b));
      col += texel.rgb * texel.a * edge * smoothstep(0.015, 0.08, lum);
    } else {
      col += edge * galaxyProfile(p, i);
    }
  }
  return col;
}

const vec3 BLUE_CLUSTER = normalize(vec3(-0.119, 0.048, -0.992));

// Six localized regions of emission (rose/teal) and reflection (blue).
vec3 nebulae(vec3 dir) {
  vec3 gas = nebula(dir, normalize(vec3(-0.702, 0.144, -0.698)), 26.0, vec3(0.196, 0.018, 0.038), 1.2);
  gas += nebula(dir, BLUE_CLUSTER, 13.0, vec3(0.014, 0.033, 0.069), 3.1);
  gas += nebula(dir, normalize(vec3(0.2, -0.5, 0.8)), 15.0, vec3(0.024, 0.093, 0.103), 7.9);
  gas += nebula(dir, normalize(vec3(-0.7, -0.3, 0.5)), 17.0, vec3(0.119, 0.024, 0.052), 11.2);
  gas += nebula(dir, normalize(vec3(0.6, -0.7, -0.2)), 11.0, vec3(0.026, 0.041, 0.112), 13.7);
  gas += nebula(dir, normalize(vec3(0.4, 0.6, 0.6)), 12.0, vec3(0.121, 0.046, 0.061), 18.4);
  return gas;
}

// A few compact old populations with a bright core and a much wider
// envelope. Keep their centres inside cells to avoid seams.
vec3 globularClusters(vec2 angles, vec3 footprint, float lat) {
  vec2 grid = skyGrid(angles, 116.0);
  vec4 cell = starRandom(ivec2(grid), 2247u);
  if (cell.z > 0.016 || abs(lat) > 0.75) return vec3(0.0);
  vec2 d = fract(grid) - (0.3 + 0.4 * cell.xy);
  float r2 = dot(d, d) / (0.002 + 0.004 * cell.w);
  if (r2 > 14.0) return vec3(0.0);
  float halo = 1.0 / (1.0 + r2 * 6.0);
  float giants = starLayer(angles, footprint, 0.88, 8274.0, 3365u, 22.0).r;
  vec3 tint = mix(vec3(1.0, 0.74, 0.54), vec3(1.0, 0.96, 0.85), cell.x);
  return tint * (0.8 * halo * halo + (0.31 + giants) * halo)
       * (1.0 - smoothstep(7.0, 14.0, r2)) * exp(-lat * lat * 5.5);
}

vec3 sampleStars(vec3 dir, vec3 footprint) {
  Galaxy galaxy = milkyWay(dir);
  float longitude = dot(dir.xz, dir.xz) > 0.0 ? atan(dir.z, dir.x) : 0.0;
  vec2 angles = vec2(longitude + 3.14159265, acos(clamp(dir.y, -1.0, 1.0)));
  float association = exp(-1500.0 * (1.0 - dot(dir, BLUE_CLUSTER)));
  float field = min(galaxy.stars + 1.4 * association, 1.45);
  vec3 nearby = starLayer(angles, footprint, 0.067 + 0.69 * association, 438.0, 211u,
                          2.41 + 5.5 * association);
  vec3 far = starLayer(angles, footprint, 0.067 + 0.23 * field, 1100.0, 877u, 1.65);
  far += starLayer(angles, footprint, 0.088 + 0.52 * field, 2350.0, 17123u, 1.65);
  far += starLayer(angles, footprint, 0.063 + 0.64 * field, 4858.0, 9317u, 1.3 + 2.7 * field);
  vec3 stars = nearby + far * mix(vec3(1.0), galaxy.transmission, 0.96);
  vec3 sky = vec3(0.0);
  if (u_showNebulae) {
    vec3 cloudLight = nebulae(dir) * mix(vec3(1.0), galaxy.transmission, 0.60);
    vec3 deep = 0.36 * (distantGalaxies(dir) + globularClusters(angles, footprint, dot(dir, GALACTIC_POLE)));
    // Sparse, high-latitude cirrus leaves much of the sky almost black.
    float veil = fbm(dir * 6.0 + 18.5, 5);
    float thread = ridged(dir * 42.0 + 3.1 * veil, 4);
    float haze = smoothstep(0.46, 0.82, veil) * (0.15 + thread * thread);
    vec3 ambient = vec3(0.00065, 0.00105, 0.00195) + vec3(0.008, 0.014, 0.023) * haze;
    sky = ambient + galaxy.light + cloudLight + deep * galaxy.transmission;
  }
  return stars + sky;
}

// --- accretion disk -----------------------------------------------------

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

// Premultiplied emission and extinction at one equatorial crossing.
vec4 sampleDisk(vec3 p, vec3 viewDir) {
  float r = length(p.xz);
  float x = r / u_diskInner;
  // Estimate projected texel size analytically. Adjacent fragments can
  // cross the disk at different integration steps, so dFdx is undefined here.
  float footprint = 2.0 * u_fovTan * length(p - u_camPos)
                  / (r * u_resolution.y * max(0.055, abs(viewDir.y)));
  float detail = 1.0 - smoothstep(0.009, 0.068, footprint);
  float logR = log(x);
  float angle = atan(p.z, p.x) - 0.047 * u_time + 1.94;
  // At grazing angles, the pixel stretches in the direction of the ray
  // projected onto the disk. Integrate along that axis in polar space.
  vec2 direction = vec2(dot(vec2(-p.z, p.x), viewDir.xz), dot(p.xz, viewDir.xz)) / r;
  float span = min(0.075, footprint) * smoothstep(0.007, 0.013, footprint);
  vec2 offset = direction * (0.23 * span);
  float flow = plasma(angle - offset.x, logR - offset.y, detail);
  if (span > 0.0) {
    flow = 0.5 * (flow + plasma(angle + offset.x, logR + offset.y, detail));
  }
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

// Optically thin gas above both photospheres. Fade the height and heat
// independently so edge-on views retain a luminous, feathered silhouette.
vec3 corona(vec3 p) {
  float r = length(p.xz);
  if (r < u_diskInner || r > u_diskOuter) return vec3(0.0);
  float height = abs(p.y) / (0.019 * r);
  if (height > 3.0) return vec3(0.0);
  float x = r / u_diskInner;
  float angle = atan(p.z, p.x) - 0.105 * u_time + log(x) * 2.3;
  vec3 q = vec3(vec2(sin(angle), cos(angle)) * 9.0, log(x) * 8.0 + p.y / u_rs);
  float strands = fbm(q, 3);
  float envelope = smoothstep(1.0, 1.5, x) * (1.0 - smoothstep(0.42, 1.0, r / u_diskOuter));
  float attenuation = exp(-height * height * 0.94);
  float core = exp(-height * height * 13.0);
  return (vec3(0.17, 0.054, 0.016) * attenuation + vec3(0.44, 0.22, 0.074) * core)
       * envelope * (0.15 + 2.0 * strands * strands) / r;
}

// A narrow spine and a turbulent, magnetically wound sheath. The launch
// region is dim so the lensed underside doesn't light up the shadow.
vec3 jetSample(vec3 p, vec3 viewDir) {
  vec3 q = p / u_rs;
  float along = abs(q.y) - 2.6;
  if (along < 0.0 || along > 80.0) return vec3(0.0);
  float width = 0.14 + 0.047 * along;
  if (dot(q.xz, q.xz) > 12.0 * width * width) return vec3(0.0);

  float side = sign(q.y);
  float travel = along - 1.65 * u_time;
  float bend = 0.38 * along - 0.28 * u_time + side;
  vec2 axis = vec2(sin(bend), cos(0.8 * bend)) * 0.27 * smoothstep(0.0, 9.0, along);
  vec2 radial = (q.xz - axis) / width;
  float radius = length(radial);
  if (radius > 2.7) return vec3(0.0);

  float phase = 1.35 * along - u_time + side;
  vec2 twist = vec2(cos(phase), sin(phase));
  vec3 vortex = vec3(radial + 0.35 * twist, travel * 0.85);
  float streams = fbm(vortex * vec3(3.0, 3.0, 0.95), 4);
  float fluxTube = fbm(vec3(radial * 8.0 + twist, travel * 0.8), 3);
  float shell = radius - 0.85 + 0.53 * (streams - 0.5);
  float knots = smoothstep(0.4, 0.95, vnoise(vec3(17.4, travel * 0.69, side)));
  float spine = exp(-radius * radius * 21.0);
  float sheath = exp(-shell * shell * 34.0);
  float ripple = sin(4.5 * travel + 3.2 * streams + 1.2 * radius);
  float shockCells = 0.094 / (1.094 - ripple);
  float mist = exp(-0.95 * radius * radius);
  // The optically thin sheath is limb brightened. Limit the near-field
  // contribution when the orbit passes directly through a jet.
  float mu = side * viewDir.y;
  float beam = 1.0 / (1.0 - 0.68 * mu);
  float limb = 1.0 - 0.86 * smoothstep(0.72, 1.0, abs(mu));
  float nearFade = smoothstep(0.18, 0.68, length(u_camPos - p) / length(u_camPos));
  float intensity = smoothstep(0.0, 2.6, along) * (1.0 - smoothstep(57.0, 80.0, along))
                  * (0.36 + knots * 1.12) * beam * beam / (1.0 + 0.40 * along);
  float shock = exp(-0.028 * (along - 57.0) * (along - 57.0));
  vec3 color = mix(vec3(0.17, 0.44, 1.0), vec3(0.82, 0.20, 0.32),
                   smoothstep(11.0, 63.0, along));
  vec3 gas = color * (0.94 * sheath + mist * (0.32 + 0.53 * shock))
           + vec3(0.44, 0.78, 1.0) * spine * (5.0 + 11.0 * shockCells);
  float turbulence = exp2(5.1 * (streams - 0.5) + 3.2 * (fluxTube - 0.5));
  return gas * intensity * limb * nearFade * turbulence / u_rs;
}

struct Hit {
  bool horizon;
  vec3 diskCol;     // accumulated disk + star emission (front-to-back)
  float diskAlpha;  // accumulated coverage
  vec3 escapeDir;   // direction to sample background, valid if !horizon
};

Hit traceRay(vec3 ro, vec3 rd) {
  Hit h;
  h.horizon = false;
  h.diskCol = vec3(0.0);
  h.diskAlpha = 0.0;
  h.escapeDir = rd;

  float r0 = length(ro);
  if (r0 < 1e-4) { h.horizon = true; return h; }

  vec3 e1c = ro / r0;
  vec3 n   = cross(e1c, rd);
  if (length(n) < 1e-5) {
    n = cross(e1c, vec3(0.0, 1.0, 0.0));
    if (length(n) < 1e-5) n = cross(e1c, vec3(1.0, 0.0, 0.0));
  }
  n = normalize(n);
  vec3 e2 = normalize(cross(n, e1c));

  float rdRad = dot(rd, e1c);
  float rdTan = max(dot(rd, e2), 1e-6);

  float u  = 1.0 / r0;
  float impact = r0 * rdTan / sqrt(1.0 - u_rs / r0);
  float du = -rdRad / impact;
  // Critical impact parameter b_c = 3 sqrt(3) rs / 2. Approximate the
  // unresolved higher-order images by an energy-limited line profile.
  float pixel = 2.0 * u_fovTan * r0 / u_resolution.y;
  float width = max(0.009 * u_rs, 0.58 * pixel);
  float dist = abs(impact - 1.5 * sqrt(3.0) * u_rs);
  float ring = u_showPhotonRing ? (0.011 * u_rs / width)
    * (exp(-0.5 * (dist / width) * (dist / width))
     + 0.07 * exp(-dist / (4.0 * width))) : 0.0;

  // Per-ray jitter on dPhi. Without this, adjacent pixels step in
  // lockstep, and the discrete crossings between geodesic samples and
  // the equatorial plane land at quantised radii — producing very
  // visible "tree-ring" banding across the disk and its lensed images.
  // ±9% multiplicative jitter is enough to dither the crossings into
  // smooth turbulence.
  float jitter = hash31(vec3(gl_FragCoord.xy, 11.7)) - 0.5;
  float stepScale = mix(0.42, 1.0, smoothstep(0.0, 0.18 * u_rs, dist));
  float dPhi = u_dPhi * min(stepScale, 0.48 * impact / u_rs) * (1.0 + 0.18 * jitter);

  vec2 rotation = vec2(cos(dPhi), sin(dPhi));
  mat2 stepRotation = mat2(rotation, vec2(-rotation.y, rotation.x));
  vec2 angle = vec2(1.0, 0.0);
  vec3 prevPos = ro;
  int crossings = 0;

  for (int i = 0; i < 2048; i++) {
    if (i >= u_maxSteps) break;

    float k1u  = du;
    float k1du = -u + 1.5 * u_rs * u * u;

    float u2  = u  + 0.5 * dPhi * k1u;
    float du2 = du + 0.5 * dPhi * k1du;
    float k2u  = du2;
    float k2du = -u2 + 1.5 * u_rs * u2 * u2;

    float u3  = u  + 0.5 * dPhi * k2u;
    float du3 = du + 0.5 * dPhi * k2du;
    float k3u  = du3;
    float k3du = -u3 + 1.5 * u_rs * u3 * u3;

    float u4  = u  + dPhi * k3u;
    float du4 = du + dPhi * k3du;
    float k4u  = du4;
    float k4du = -u4 + 1.5 * u_rs * u4 * u4;

    float uNext   = u  + (dPhi / 6.0) * (k1u  + 2.0 * k2u  + 2.0 * k3u  + k4u);
    float duNext  = du + (dPhi / 6.0) * (k1du + 2.0 * k2du + 2.0 * k3du + k4du);
    if (uNext * u_rs >= 1.0 || uNext > 1e3) { h.horizon = true; return h; }

    if (uNext <= 0.0) {
      // Interpolate the zero of 1/r. Using the last finite point here
      // makes the stars jump as the jittered step count changes.
      // u is locally sinusoidal as u approaches zero. Extrapolate from
      // the closer endpoint to minimize the error in the escape angle.
      float delta = u < -uNext ? atan(-u / du) : dPhi + atan(-uNext / duNext);
      vec2 end = angle * cos(delta) + vec2(-angle.y, angle.x) * sin(delta);
      h.escapeDir = normalize(end.x * e1c + end.y * e2);
      return h;
    }

    angle = stepRotation * angle;
    float rNext = 1.0 / uNext;
    vec3 pNext = (angle.x * e1c + angle.y * e2) * rNext;

    // Composite the thin line once, behind any foreground extinction.
    if (ring > 0.0001 && rNext < 1.85 * u_rs) {
      vec3 spin = vec3(e1c.z, 0.0, -e1c.x);
      float side = dot(e2, spin) / max(length(spin), 0.02);
      h.diskCol += (1.0 - h.diskAlpha) * vec3(1.0, 0.65, 0.32)
                 * ring * (3.8 + 2.0 * side);
      ring = 0.0;
    }

    // Equatorial-plane crossing: single-point disk sample, front-to-back.
    if (u_showDisk && crossings < 2 && (prevPos.y * pNext.y) < 0.0) {
      crossings++;
      // Interpolate in angle with the RK4 endpoint slopes. This keeps
      // thin, bright lanes stable when adjacent pixels use different steps.
      float y0 = prevPos.y * u;
      float y1 = pNext.y * uNext;
      float t = y0 / (y0 - y1);
      float s = 1.0 - t;
      float invR = mix(u, uNext, t * t * (3.0 - 2.0 * t))
                 + dPhi * t * s * (s * du - t * duNext);
      vec3 hp = normalize(mix(prevPos * u, pNext * uNext, t)) / invR;
      float rd2 = length(hp.xz);
      if (rd2 >= u_diskInner * 0.7 && rd2 <= u_diskOuter * 1.1) {
        vec3 viewDir = normalize(prevPos - pNext);
        vec4 ds = sampleDisk(hp, viewDir);
        // At grazing incidence a projected sheet becomes narrower than
        // one pixel. Let the finite-height volume take over continuously.
        float grazing = max(0.006, 1.5 * pixel / u_diskInner);
        ds *= smoothstep(0.0, grazing, abs(viewDir.y));
        // A close orbit can pass through the photosphere. The infinitely
        // thin sheet is not resolved at the eye; retain its corona there.
        float eyeDistance = length(hp - ro);
        ds *= smoothstep(0.035 * r0, 0.20 * r0, eyeDistance);
        // The second image is squeezed to subpixel widths near b_c.
        if (crossings == 2) ds *= smoothstep(0.0, 3.0 * pixel, dist);
        float trans = 1.0 - h.diskAlpha;
        h.diskCol   += trans * ds.rgb;
        h.diskAlpha += trans * ds.a;
        if (h.diskAlpha > 0.995) {
          h.horizon = true;
          return h;
        }
      }
    }

    vec3 mid = 0.5 * (prevPos + pNext);
    vec3 segment = pNext - prevPos;
    if (u_showDisk && abs(mid.y) < 0.06 * u_diskOuter &&
        dot(mid.xz, mid.xz) * 0.0036 > mid.y * mid.y && rNext > u_diskInner * 0.75) {
      // Limit the optical depth of long segments close to the axis.
      float len = length(segment);
      float ds = min(len, 4.0 * u_rs);
      h.diskCol += (1.0 - h.diskAlpha) * corona(mid) * ds;
    }

    // Relativistic jets: accumulate emission along the geodesic segment.
    // Use substeps only near the jet. The spine can be much thinner
    // than a geodesic step and easily falls between midpoint samples.
    if (u_showJets && abs(mid.y) > 2.6 * u_rs && dot(mid.xz, mid.xz) < 0.036 * mid.y * mid.y) {
      float segLen = length(segment);
      // viewDir = direction from the sample back along the ray (toward camera).
      vec3 jViewDir = -normalize(segment);
      vec3 jE = vec3(0.0);
      int taps = int(clamp(ceil(85.0 * segLen / abs(mid.y)), 1.0, 12.0));
      for (int j = 0; j < taps; ++j) {
        float f = (float(j) + 0.5) / float(taps);
        jE += jetSample(prevPos + segment * f, jViewDir);
      }
      jE /= float(taps);
      if (jE.r + jE.g + jE.b > 1e-4) {
        h.diskCol += (1.0 - h.diskAlpha) * jE * segLen;
        // Jets are mostly emissive (low absorption); only nudge alpha
        // slightly so very dense regions still occlude background.
        float jdens = max(max(jE.r, jE.g), jE.b);
        h.diskAlpha += (1.0 - h.diskAlpha) * clamp(jdens * segLen * 0.05, 0.0, 0.5);
      }
    }

    prevPos = pNext;
    u = uNext;
    du = duNext;
  }

  h.escapeDir = normalize(prevPos - ro + rd);
  return h;
}

void main() {
  float aspect = u_resolution.x / u_resolution.y;
  vec2 uv = v_ndc;
  uv.x *= aspect;
  uv.y -= u_axisOffset;

  vec3 rd = normalize(
      u_camForward
    + u_camRight * (uv.x * u_fovTan)
    + u_camUp    * (uv.y * u_fovTan)
  );

  Hit hit = traceRay(u_camPos, rd);

  // Background: stars are sampled from the (lensed) escape direction.
  // If the ray fell into the horizon, the background is black; otherwise
  // it's whatever the bent ray sees at infinity.
  vec3 dir = hit.escapeDir;
  vec3 dx = dFdx(dir), dy = dFdy(dir);
  // Project the ray differentials onto an orthonormal sky tangent
  // frame before any divergent branches. No longitude-wrap spike.
  vec3 east = vec3(-dir.z, 0.0, dir.x) * inversesqrt(max(dot(dir.xz, dir.xz), 1e-10));
  vec3 south = cross(dir, east);
  vec2 dl = vec2(dot(dx, east), dot(dy, east));
  vec2 db = vec2(dot(dx, south), dot(dy, south));
  vec3 footprint = vec3(dot(dl, dl), dot(db, db), dot(dl, db)) * 0.142;
  vec3 bg = hit.horizon ? vec3(0.0) : sampleStars(dir, footprint);

  // Composite accumulated disk emission over the (possibly star-lit) bg.
  vec3 col = hit.diskCol + (1.0 - hit.diskAlpha) * bg;

  // Output linear HDR. Tonemap + gamma happen in the composite pass so
  // the bloom pipeline can work in linear light.
  // Coverage selects the pixels that need a wider reconstruction filter.
  fragColor = vec4(col, hit.diskAlpha);
}
