#version 300 es
// Incident light at the two planet centres, independent of the camera.
precision highp float;
precision highp int;
precision highp sampler3D;

#include "disk.frag"
#include "belt.frag"

uniform vec4 u_bodies[2];
uniform float u_beltRadius;
uniform vec2 u_tiles;
uniform float u_reflectedExposure;
out vec4 fragColor;

// Patches are distributed uniformly in azimuth and log radius. One row
// per planet stores RGB irradiance, the next stores direction towards
// the patch. Keep nodes fixed in space: no stochastic noise in shadows.
void main() {
  int row = int(gl_FragCoord.y);
  bool belt = row >= 4;
  vec3 receiver = belt
      ? u_beltRadius * beltRadial(6.28318530718 * gl_FragCoord.x / (u_tiles.x * u_tiles.y))
      : u_bodies[row / 2].xyz;
  receiver *= u_rs;
  float band = floor(gl_FragCoord.x / u_tiles.x);
  vec2 tile = vec2(floor(mod(gl_FragCoord.x, u_tiles.x)) + 0.37 * band, band);
  float dLog = log(u_diskOuter / u_diskInner) / u_tiles.y;
  float dPhi = 6.28318530718 / u_tiles.x;
  vec3 sum = vec3(0.0);
  vec3 moment = vec3(0.0);
  // Average nine subpatches in linear light *after* emissivity, opacity
  // and frequency shift. The small corona keeps edge-on flux finite.
  int count = belt ? int(u_tiles.x * u_tiles.y) : 9;
  for (int j = 0; j < count; ++j) {
    vec2 uv = tile + (vec2(j % 3, j / 3) + 0.5) / 3.0;
    if (belt) {
      float ring = floor(float(j) / u_tiles.x);
      uv = vec2(mod(float(j), u_tiles.x) + 0.37 * ring, ring) + 0.5;
    }
    float phi = dPhi * uv.x;
    float logR = dLog * uv.y;
    float r = u_diskInner * exp(logR);
    vec3 source = vec3(cos(phi), 0.0, sin(phi)) * r;
    vec3 ray = receiver - source;
    float d2 = dot(ray, ray);
    vec3 toBody = ray * inversesqrt(d2);
    float flow = plasma(diskAngle(source), logR, 0.0);
    vec3 radiance = diskEmission(source, toBody, flow).rgb;
    float area = r * r * dPhi * dLog / (belt ? 1.0 : 9.0);
    float projection = sqrt(toBody.y * toBody.y + 0.0036);
    float closest = length(source + toBody * clamp(-dot(source, toBody), 0.0, sqrt(d2)));
    float visible = smoothstep(1.0, 1.4, closest / u_rs);
    vec3 e = radiance * (area * projection * visible / d2);
    sum += e;
    moment -= toBody * dot(e, vec3(0.2126, 0.7152, 0.0722));
  }
  // Direction of a fully blocked patch is immaterial but must be finite.
  vec3 direction = dot(moment, moment) > 1e-20 ? normalize(moment) : normalize(-receiver);
  fragColor = vec4(row % 2 == 0 ? sum * u_reflectedExposure : direction, 1.0);
}
