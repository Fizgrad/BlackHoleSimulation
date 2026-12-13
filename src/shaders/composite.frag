#version 300 es
// Final composite: HDR scene + bloom -> hue-preserving tonemap -> sRGB.
//
// A single Reinhard scale for all channels retains highlight hues.

precision highp float;

in vec2 v_ndc;
out vec4 fragColor;

uniform sampler2D u_scene;
uniform sampler2D u_bloom;
uniform float u_bloomStrength;
uniform float u_exposure;
uniform bool u_cockpit;
uniform sampler2D u_cabinTex;
uniform sampler2D u_panelTex;
uniform vec2 u_motion; // lateral bank and longitudinal acceleration
uniform float u_boarding;

// Rec.709 luminance.
float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

// The window and the display are local to the pilot, not lensed by the
// black hole. Sample them in display space after the scene tone curve.
vec3 cockpit(vec3 scene, vec2 uv) {
  vec2 size = vec2(textureSize(u_scene, 0));
  float narrow = 1.0 - smoothstep(0.60, 1.60, size.x / size.y);
  vec2 p = vec2(uv.x, 1.0 - uv.y);
  p = mix(vec2(0.5, 0.42), p, 0.62 + 0.38 * u_boarding);
  p = (p - 0.5) * 0.984 + 0.5 + vec2(0.060 * u_motion.x, 0.004 * u_motion.y);
  // Give the central display more width and less height in portrait.
  float deck = 0.775 + 0.098 * narrow;
  float x = p.x - 0.5;
  float edge = 0.20 + 0.20 * narrow;
  p.x = 0.5 + sign(x) * (0.20 * min(abs(x) / edge, 1.0)
      + 0.30 * max(0.0, abs(x) - edge) / (0.5 - edge));
  p.y = p.y < deck ? p.y * (0.775 / deck) : 0.775 + 0.225 * (p.y - deck) / (1.0 - deck);
  vec4 frame = texture(u_cabinTex, p);
  frame.a = smoothstep(0.035, 0.95, frame.a);
  // Low-frequency light from the disk grazing the rim and window seals.
  vec2 source = vec2(0.5, 0.575) + (uv - vec2(0.5, 0.575)) * vec2(0.82, 0.33);
  vec3 incident = texture(u_bloom, source).rgb * min(1.0, u_bloomStrength * 15.0);
  vec3 glint = incident / (1.0 + incident);
  float emission = smoothstep(0.4, 0.85, max(frame.r, frame.b));
  vec3 hull = frame.rgb * mix(vec3(0.62, 0.72, 0.84) + 0.64 * glint, vec3(1.0), emission);
  vec2 panel;
  panel.y = (p.y - 0.807) / 0.147;
  panel.x = (p.x - 0.5) / mix(0.332, 0.372, panel.y) + 0.5;
  if (all(greaterThan(panel, vec2(0.0))) && all(lessThan(panel, vec2(1.0)))) {
    vec2 margin = min(panel, 1.0 - panel);
    float mask = smoothstep(0.0, 0.028, min(margin.x * 3.0, margin.y));
    hull = mix(hull, texture(u_panelTex, panel).rgb, mask);
  }
  return mix(scene, hull, frame.a);
}

void main() {
  vec2 uv = v_ndc * 0.5 + 0.5;
  vec4 center = texture(u_scene, uv);
  vec3 scene = center.rgb;
  if (center.a > 0.1) {
    // Filter the subpixel turbulence in linear light. Leave the shadow,
    // stars and thin photon line sharp.
    vec2 d = 0.5 / vec2(textureSize(u_scene, 0));
    vec3 soft = texture(u_scene, uv + d).rgb + texture(u_scene, uv - d).rgb
              + texture(u_scene, uv + vec2(-d.x, d.y)).rgb
              + texture(u_scene, uv + vec2(d.x, -d.y)).rgb;
    scene = mix(scene, 0.25 * soft, 0.87 * smoothstep(0.10, 0.83, center.a));
  }
  vec3 bloom = texture(u_bloom, uv).rgb;

  // Gentle lens falloff. Scatter is slightly warmer than the direct image.
  float falloff = 1.0 / (1.0 + 0.24 * dot(v_ndc, v_ndc));
  vec3 col = (scene + bloom * u_bloomStrength * vec3(1.0, 0.79, 0.65))
           * u_exposure * falloff;

  // Reinhard with a soft, hue-preserving gamut shoulder. A shared scale
  // keeps even very bright copper filaments from clipping a single channel.
  float lum = luma(col);
  float peak = max(col.r, max(col.g, col.b));
  col /= 1.0 + mix(lum, peak, 0.79);
  float excess = max(max(col.r, col.g), col.b) - 0.88;
  if (excess > 0.0) col *= (0.88 + 0.12 * (1.0 - exp(-excess / 0.12))) / (0.88 + excess);

  col = mix(12.92 * col, 1.055 * pow(col, vec3(1.0 / 2.4)) - 0.055,
            step(vec3(0.0031308), col));
  if (u_cockpit) col = cockpit(col, uv);
  float dither = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584))));
  fragColor = vec4(col + (dither - 0.5) / 255.0, 1.0);
}
