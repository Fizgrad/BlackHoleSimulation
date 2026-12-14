// Included into blackhole.frag after Hit. Positions in Rs, colours in HDR.
uniform bool u_showOrbits;
uniform vec4 u_bodies[3]; // banded giant, rocky world, stellar companion
uniform vec2 u_belt;      // reference radius and accumulated phase
uniform int u_beltLanes;
uniform highp sampler2D u_diskLight;

bvec3 bodyCandidates(vec3 plane) {
  return bvec3(abs(dot(plane, u_bodies[0].xyz)) < u_bodies[0].w * 2.15,
               abs(dot(plane, u_bodies[1].xyz)) < u_bodies[1].w * 1.10,
               abs(dot(plane, u_bodies[2].xyz)) < u_bodies[2].w * 4.5);
}

const vec3 POLE = normalize(vec3(0.22, 0.98, -0.41));

// The stream occupies three slightly inclined, concentric lanes.
// Each sector is a stable orbital address, not a screen-space particle.
#include "belt.frag"

float iceBands(float r) {
  float density = smoothstep(1.23, 1.36, r) * (1.0 - smoothstep(1.98, 2.07, r));
  density *= 0.21 + 0.79 * smoothstep(0.015, 0.047, abs(r - 1.75));
  density *= 0.55 + 0.45 * smoothstep(0.0, 0.019, abs(r - 1.94));
  return density * (0.54 + 0.36 * vnoise(vec3(r * 55.0, 3.1, 0.7)));
}

// Planet-relative positions in units of the giant's radius. A ring
// blocks light hitting the planet, and the planet casts a penumbra on
// the rings. Test each extended-source direction independently.
float ringTransmission(vec3 p, vec3 l) {
  float slope = dot(POLE, l);
  if (abs(slope) < 0.0001) return 1.0;
  float t = -dot(p, POLE) / slope;
  if (t <= 0.0 || t > 3.1) return 1.0;
  float r = length(p + t * l);
  if (r < 1.23 || r > 2.07) return 1.0;
  return 1.0 - iceBands(r) * (1.0 - 0.24 * abs(slope));
}

float ringLight(vec3 p, vec3 l) {
  float miss = length(p - l * min(0.0, dot(l, p)));
  return smoothstep(0.965, 1.035, miss) * (0.17 + 0.83 * abs(dot(POLE, l)));
}

float incidence(int id, vec3 p, vec3 normal, vec3 l, bool rings) {
  if (rings) return ringLight(p, l);
  float cosine = dot(normal, l);
  if (cosine <= 0.0) return 0.0;
  // A tilted facet on the far side cannot see through the planet.
  float visibility = id == 0 ? ringTransmission(p, l) : smoothstep(0.0, 0.08, dot(p, l));
  return cosine * visibility;
}

// Companion remains a separate, cool source even with the disk hidden.
vec3 starlight(vec3 p, out vec3 l) {
  vec3 ray = u_bodies[2].xyz - p;
  float d2 = dot(ray, ray);
  l = ray * inversesqrt(d2);
  float impact = length(p + clamp(-dot(p, l), 0.0, sqrt(d2)) * l);
  return vec3(0.078, 0.16, 0.37) * (1400.0 / d2) * smoothstep(1.0, 1.68, impact);
}

vec3 incidentLight(int id, vec3 p, vec3 normal, bool rings) {
  vec3 l;
  vec3 star = starlight(u_bodies[id].xyz + p * u_bodies[id].w, l);
  vec3 direct = star * incidence(id, p, normal, l, rings);
  if (u_showDisk) {
    vec3 sum = vec3(0.0);
    int count = textureSize(u_diskLight, 0).x;
    for (int i = 0; i < count; ++i) {
      vec3 energy = texelFetch(u_diskLight, ivec2(i, 2 * id), 0).rgb;
      vec3 dir = texelFetch(u_diskLight, ivec2(i, 2 * id + 1), 0).rgb;
      sum += energy * incidence(id, p, normal, dir, rings);
    }
    direct += sum;
  }
  return direct;
}

vec3 spinPoint(vec3 p, vec3 axis, float a) {
  return p * cos(a) + cross(axis, p) * sin(a) + axis * dot(p, axis) * (1.0 - cos(a));
}

// Relief in the rotating material frame. A fixed object-space gradient
// avoids invalid screen derivatives inside divergent ray intersections.
float crags(vec3 p) {
  return ridged(p * 11.0 + 1.7, 3) + 0.32 * ridged(p * 37.0, 2);
}

vec3 rockNormal(vec3 p, float h) {
  const vec2 e = vec2(0.007, 0.0);
  vec3 slope = vec3(crags(p + e.xyy), crags(p + e.yxy), crags(p + e.yyx)) - h;
  return normalize(p - 1.65 * (slope - dot(p, slope) * p));
}

vec3 worldSurface(int id, vec3 normal, vec3 view) {
  float mu = clamp(dot(normal, view), 0.0, 1.0);
  if (id == 2) {
    // Granulated photosphere, darkening at the limb.
    float cells = ridged(normal * 7.0 + u_time * 0.05, 3);
    return vec3(0.55, 0.79, 1.0) * (7.5 + 7.0 * cells) * (0.26 + 0.74 * sqrt(mu));
  }
  vec3 axis = id == 0 ? POLE : normalize(vec3(0.7, 1.0, 0.1));
  float spin = u_time * (id == 0 ? 0.09 : 0.04);
  vec3 p = spinPoint(normal, axis, spin);
  vec3 surface = normal;
  vec3 albedo, emission = vec3(0.0);
  if (id == 0) {
    float lat = dot(p, axis);
    float jet = lat + 0.065 * (fbm(p * 4.0 + 1.1, 4) - 0.5);
    vec3 q = p * 3.6 + axis * (jet * 29.0);
    float cloud = fbm(q + 1.4 * vnoise(q * 0.72 + 8.3), 5);
    float bands = 0.36 * sin(17.0 * jet) + 0.20 * sin(43.0 * jet + 4.4 * cloud) + cloud;
    albedo = mix(vec3(0.052, 0.12, 0.20), vec3(0.44, 0.59, 0.65), smoothstep(0.05, 0.96, bands));
    albedo = mix(albedo, vec3(0.88, 0.84, 0.73), smoothstep(0.61, 0.78, cloud));
  } else {
    vec3 q = 2.0 * p + 0.7 * fbm(p * 2.3 + 2.1, 4);
    float basalt = fbm(q * 4.3, 5);
    float rock = crags(p);
    surface = spinPoint(rockNormal(p, rock), axis, -spin);
    albedo = mix(vec3(0.018, 0.018, 0.023), vec3(0.21, 0.185, 0.16), smoothstep(0.26, 0.74, basalt));
    albedo *= 0.24 + 0.93 * rock;
    float fault = abs(fbm(q + 0.12 * basalt, 5) - 0.50);
    float heat = smoothstep(0.25, 0.74, fbm(p * 2.9 + 8.8, 3));
    float fissure = (exp(-fault * 88.0) + 0.14 * exp(-fault * 22.0)) * heat * heat;
    emission = vec3(1.92, 0.245, 0.018) * fissure * (0.35 + 1.4 * rock);
  }
  vec3 illumination = incidentLight(id, normal, surface, false);
  float limb = pow(1.0 - mu, 3.7);
  vec3 air = id == 0 ? vec3(0.23, 0.55, 0.98) : vec3(0.058, 0.032, 0.021);
  vec3 bounce = albedo * (illumination + vec3(0.004, 0.007, 0.015));
  return bounce + air * limb * illumination * 1.3 + emission;
}

// Intersect the ray segment with each orbital shell, then inspect only
// neighbouring longitude cells. There is no loop over the whole belt.
vec4 debris(vec3 o, vec3 d, float span, float side) {
  float along = -dot(o, d);
  vec3 foot = o + along * d;
  float b2 = dot(foot, foot);
  const float sectors = 274.0;
  const float stepAngle = 6.2831853 / sectors;
  vec4 result = vec4(0.0);
  for (int lane = 0; lane < u_beltLanes; lane++) {
    float r = u_belt.x + 0.47 * float(lane - 1);
    if (b2 >= r * r) continue;
    float delta = sqrt(r * r - b2);
    float t = along + side * delta;
    if (t < -0.4 || t > span + 0.4) continue;
    vec3 p = o + t * d;
    if (abs(dot(p, BELT_UP)) > 0.63) continue;
    float phase = u_belt.y * pow(u_belt.x / r, 1.5);
    float a = atan(dot(p, BELT_X), dot(p, BELT_Z)) + phase;
    float sector = floor(a / stepAngle);
    for (int j = -1; j <= 1; j++) {
      float k = mod(sector + float(j), sectors);
      vec4 seed = starRandom(ivec2(int(k), lane), 6749u);
      float longitude = (k + seed.x) * stepAngle - phase;
      vec3 radial = beltRadial(longitude);
      vec3 center = radial * r + BELT_UP * (seed.y - 0.5) * 0.55;
      float depth = dot(center - o, d);
      if (depth < 0.0 || depth >= span) continue;
      vec3 miss = o + depth * d - center;
      float radius = 0.0012 + 0.0112 * pow(seed.z, 5.0);
      float pixel = max(0.00001, length(center - u_camPos / u_rs) * u_fovTan / u_resolution.y);
      if (length(miss) > 1.4 * radius + pixel) continue;
      vec3 q = miss / radius;
      float rough = vnoise(q * 1.6 + seed.xyz * 20.0);
      float edge = 0.71 + 0.51 * rough - 0.31 * abs(dot(q, BELT_UP));
      float coverage = 1.0 - smoothstep(-pixel, pixel, length(miss) - radius * edge);
      coverage *= min(1.0, radius * radius / (pixel * pixel));
      coverage *= smoothstep(0.12, 0.4, delta / r);
      coverage *= smoothstep(0.09, 0.32, length(center - u_camPos / u_rs));
      if (coverage <= 0.0) continue;
      vec3 n = normalize(q - d * sqrt(max(0.01, edge * edge - dot(q, q))) + 0.24 * (seed.xyz - 0.5));
      float ore = (0.26 + rough) * (0.5 + ridged(n * 3.1 + seed.xyz * 8.0, 3));
      vec3 l;
      vec3 c = starlight(center, l);
      c = vec3(0.006, 0.009, 0.014) + c * max(0.0, dot(n, l));
      if (u_showDisk) {
        // Interpolate two neighbouring probes, wrapping at longitude zero.
        float s = fract(longitude / 6.2831853);
        vec3 e = textureLod(u_diskLight, vec2(s, 4.5 / 6.0), 0.0).rgb;
        vec3 dir = textureLod(u_diskLight, vec2(s, 5.5 / 6.0), 0.0).rgb;
        float cosine = dot(n, normalize(dir));
        float horizon = clamp((cosine + 0.34) / 0.68, 0.0, 1.0);
        c += e * (max(0.0, cosine - 0.34) + 0.34 * horizon * horizon);
      }
      if (coverage > result.a) result = vec4(ore * c, coverage);
    }
  }
  return result;
}

void applyDebris(inout Hit h, vec3 origin, vec3 d, float span, float side) {
  if (h.diskAlpha > 0.99) return;
  vec4 rock = debris(origin, d, span, side);
  h.diskCol += (1.0 - h.diskAlpha) * rock.a * rock.rgb;
  h.diskAlpha += (1.0 - h.diskAlpha) * rock.a;
}

// The plane test eliminates most pixels. Only test finite segments
// outside the disk, including the outgoing branch of an escaping ray.
bool bodySegment(inout Hit h, vec3 start, vec3 end, bvec3 candidates) {
  vec3 d = end - start;
  float span = length(d) / u_rs;
  d = normalize(d);
  float first = span;
  int id = -1;
  vec3 normal = vec3(0.0);
  vec3 origin = start / u_rs;
  for (int i = 0; i < 3; i++) {
    if (!candidates[i]) continue;
    vec4 sphere = u_bodies[i];
    vec3 o = origin - sphere.xyz;
    float t = -dot(o, d);
    if (t < 0.0 || t > first + sphere.w) continue;
    vec3 closest = o + t * d;
    float b2 = dot(closest, closest) / (sphere.w * sphere.w);
    if (b2 >= 1.0) continue;
    float near = t - sphere.w * sqrt(1.0 - b2);
    if (near < 0.0 || near >= first) continue;
    first = near;
    id = i;
    normal = normalize(o + near * d);
  }
  if (candidates.x && abs(dot(d, POLE)) > 0.0001) {
    vec3 o = origin - u_bodies[0].xyz;
    float t = -dot(o, POLE) / dot(d, POLE);
    if (t >= 0.0 && t < first) {
      vec3 p = (o + d * t) / u_bodies[0].w;
      float r = length(p);
      if (r > 1.23 && r < 2.07) {
        vec3 ice = vec3(0.82, 0.80, 0.74) * incidentLight(0, p, POLE, true)
                 + vec3(0.006, 0.009, 0.014);
        float alpha = (1.0 - h.diskAlpha) * iceBands(r);
        h.diskCol += alpha * ice;
        h.diskAlpha += alpha;
      }
    }
  }
  if (candidates.z && id != 2) {
    vec3 o = origin - u_bodies[2].xyz;
    float t = -dot(o, d);
    if (t >= 0.0 && t < first) {
      float r = length(o + t * d) / u_bodies[2].w;
      h.diskCol += (1.0 - h.diskAlpha) * vec3(0.37, 0.61, 1.0)
                 * (1.38 * exp(-5.4 * abs(r - 1.0)) + 0.16 * exp(-1.7 * abs(r - 1.0)));
    }
  }
  if (id < 0) return false;
  h.diskCol += (1.0 - h.diskAlpha) * worldSurface(id, normal, -d);
  h.diskAlpha = 1.0;
  return true;
}
