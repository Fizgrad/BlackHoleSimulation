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
precision highp sampler2DArray;

in vec2 v_ndc;
out vec4 fragColor;

uniform vec2  u_resolution;
uniform float u_time;

uniform vec3  u_camPos;
uniform vec3  u_camForward;
uniform vec3  u_camRight;
uniform vec3  u_camUp;
uniform float u_fovTan;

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
uniform int   u_galaxyCount;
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

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash31(i);
  float n100 = hash31(i + vec3(1, 0, 0));
  float n010 = hash31(i + vec3(0, 1, 0));
  float n110 = hash31(i + vec3(1, 1, 0));
  float n001 = hash31(i + vec3(0, 0, 1));
  float n101 = hash31(i + vec3(1, 0, 1));
  float n011 = hash31(i + vec3(0, 1, 1));
  float n111 = hash31(i + vec3(1, 1, 1));
  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);
  return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);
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

vec3 starColor(float t) {
  // Naked-eye visible stars (apparent magnitude < ~6.5): biased toward
  // F/G/K main sequence + a long bright tail of giants/supergiants.
  // Red dwarfs are far too dim to see, so the t->color map should
  // produce mostly white-yellow, with substantial orange/red giant
  // contribution (Betelgeuse, Antares, Aldebaran), and a small blue/B-A
  // fraction (Rigel, Vega, Sirius).
  //   t < 0.10  : blue / blue-white  (B/O ~10%)
  //   0.10-0.30 : white              (A   ~20%)
  //   0.30-0.65 : yellow-white       (F/G ~35%)
  //   0.65-0.85 : orange             (K   ~20%)
  //   > 0.85    : red                (M giants ~15%)
  vec3 blue   = vec3(0.55, 0.70, 1.00);
  vec3 white  = vec3(0.95, 0.97, 1.00);
  vec3 yellow = vec3(1.00, 0.95, 0.80);
  vec3 orange = vec3(1.00, 0.78, 0.55);
  vec3 red    = vec3(1.00, 0.55, 0.40);
  if (t < 0.10) return mix(blue,   white,  t / 0.10);
  if (t < 0.30) return mix(white,  yellow, (t - 0.10) / 0.20);
  if (t < 0.65) return mix(yellow, orange, (t - 0.30) / 0.35);
  if (t < 0.85) return mix(orange, red,    (t - 0.65) / 0.20);
  return red;
}

// One angular grid layer of stars with realistic magnitude distribution.
// densityMul (vec3) modulates per-direction density (e.g. extra density
// along the galactic plane). Magnitude distribution heavily weighted
// toward dim stars with a long bright tail (real luminosity function).
vec3 starLayer(vec3 dir, float density, float scale, float seed,
               float plane) {
  float theta = acos(clamp(dir.y, -1.0, 1.0));
  float phi   = atan(dir.z, dir.x);
  vec2 ang = vec2(phi, theta) * scale;
  vec2 ic = floor(ang);
  vec2 fc = fract(ang);

  vec3 col = vec3(0.0);
  for (int yo = -1; yo <= 1; yo++) {
    for (int xo = -1; xo <= 1; xo++) {
      vec2 cell = ic + vec2(float(xo), float(yo));
      float h1 = hash21(cell + seed);
      // Density boosted along galactic plane (up to ~3x).
      float effDensity = density * (1.0 + plane * 2.5);
      if (h1 < 1.0 - effDensity) continue;
      float h2 = hash21(cell + seed + 7.13);
      float h3 = hash21(cell + seed + 13.7);
      float h4 = hash21(cell + seed + 91.1);
      vec2 sp = vec2(float(xo), float(yo)) + vec2(h2, h3);
      vec2 d = fc - sp;
      float r2 = dot(d, d);

      // Magnitude distribution: most stars dim, rare very bright tail.
      // pow(h, 14) heavily concentrates 0..1; +base for visible floor.
      // Combined with linear+strong tail = wide dynamic range like the
      // real sky.
      float magRaw = pow(h4, 14.0);
      float intensity = 0.10 + magRaw * 30.0;     // up to ~30x median

      // Bright stars get larger PSF (saturation + scattering bloom).
      float kernelW = mix(220.0, 60.0, smoothstep(0.0, 1.0, magRaw));
      float core = exp(-r2 * kernelW) * intensity;

      // Soft glow halo for bright stars only.
      float halo = 0.0;
      if (magRaw > 0.5) {
        halo = exp(-r2 * 35.0) * (magRaw - 0.5) * 1.6;
      }

      // 4-point diffraction spikes only for the very bright ones.
      float spike = 0.0;
      if (magRaw > 0.75) {
        float sx = exp(-d.x * d.x * 9000.0) * exp(-abs(d.y) * 55.0);
        float sy = exp(-d.y * d.y * 9000.0) * exp(-abs(d.x) * 55.0);
        spike = (sx + sy) * (magRaw - 0.75) * 5.0;
      }

      // Star colour: independent of brightness. Bright stars include
      // both blue supergiants (Rigel) and red supergiants (Betelgeuse,
      // Antares, Aldebaran), so the colour-class hash is used directly.
      float colourClass = hash21(cell + seed + 31.7);
      vec3 tint = starColor(colourClass);

      col += tint * (core + halo + spike);
    }
  }
  return col;
}

// Shared Milky-Way coordinates:
//   x = galactic longitude around the sky
//   y = true angular latitude
//   z = subtly warped latitude relative to the optical mid-plane
//   w = proximity to the central bulge
vec4 galacticFrame(vec3 dir) {
  vec3 bandN = normalize(vec3(0.30, 0.86, 0.40));
  vec3 corePt = normalize(vec3(0.70, 0.15, -0.60));
  float latRaw = dot(dir, bandN);
  float latitude = asin(clamp(latRaw, -1.0, 1.0));
  vec3 galX = normalize(corePt - bandN * dot(corePt, bandN));
  vec3 galY = normalize(cross(bandN, galX));
  float lon = atan(dot(dir, galY), dot(dir, galX));
  vec3 warpCoord = vec3(lon * 0.72, latitude * 0.9, 4.7);
  float warpCoarse = fbm(warpCoord, 4) * 2.0 - 1.0;
  float warpFine =
      fbm(warpCoord * vec3(2.3, 1.7, 1.0) + 13.1, 3) * 2.0 - 1.0;
  float warpedLatitude =
      latitude - warpCoarse * 0.014 - warpFine * 0.0045;
  float bulge =
      exp(-0.5 * pow(lon / 0.62, 2.0));
  return vec4(lon, latitude, warpedLatitude, bulge);
}

// Visible-light transmission through the Galactic ISM. The same field is
// applied to unresolved glow and discrete background stars, so stars no longer
// remain bright on top of an unrelated dark lane.
vec3 galacticDust(vec4 gal) {
  float lon = gal.x;
  float lat = gal.z;
  float bulge = gal.w;
  vec3 coord = vec3(lon, lat * 8.0, 2.3);

  float dustWarp =
      (fbm(coord * vec3(1.15, 0.55, 1.0) + 21.7, 4) * 2.0 - 1.0)
    * 0.020;
  float laneLatitude = lat - dustWarp + 0.008;
  float mainLane =
      exp(-0.5 * pow(laneLatitude / 0.022, 2.0));
  float splitLane =
      bulge
    * (exp(-0.5 * pow((lat - 0.038) / 0.018, 2.0))
       + exp(-0.5 * pow((lat + 0.034) / 0.020, 2.0)))
    * 0.42;

  float coarseCloud =
      fbm(coord * vec3(1.7, 0.85, 1.0) - 7.4, 5);
  float filament =
      ridged(coord * vec3(6.5, 3.6, 1.0) + 11.3, 5);
  float cloudMask =
      smoothstep(0.48, 0.78, coarseCloud)
    * exp(-0.5 * pow(lat / 0.095, 2.0));
  float filamentMask =
      smoothstep(0.48, 0.88, filament)
    * exp(-0.5 * pow(lat / 0.070, 2.0));

  // The Great Rift is broad and patchy toward the inner Galaxy rather than a
  // perfectly continuous black stripe around the whole great circle.
  float innerGalaxy =
      exp(-0.5 * pow((lon + 0.34) / 0.92, 2.0));
  float opticalDepth =
      (0.42 + 0.88 * bulge)
    * (mainLane * (0.30 + 1.25 * filamentMask)
       + splitLane
       + cloudMask * (0.35 + 0.95 * innerGalaxy));
  opticalDepth = clamp(opticalDepth, 0.0, 3.6);

  // Approximate visible extinction curve: blue is removed most strongly,
  // leaving reddened stars at the edges of dense molecular clouds.
  return exp(-opticalDepth * vec3(0.68, 1.00, 1.48));
}

// Milky-Way surface brightness seen from inside the disk: a narrow clumpy
// thin disk, a faint smooth thick disk, an asymmetric central bulge, dark
// molecular clouds, and sparse H-II regions.
vec3 galaxyBand(vec3 dir, vec4 gal, vec3 dustTransmission) {
  float lon = gal.x;
  float lat = gal.z;
  float bulgeLongitude = gal.w;
  vec3 coord = vec3(lon, lat * 7.0, 0.0);

  float thicknessNoise =
      fbm(coord * vec3(1.15, 0.38, 1.0) + 5.4, 4);
  float thinWidth =
      mix(0.050, 0.105, bulgeLongitude)
    * mix(0.78, 1.25, thicknessNoise);
  float thinDisk =
      exp(-0.5 * pow(lat / max(thinWidth, 0.025), 2.0));
  float thickDisk =
      exp(-0.5 * pow(lat / 0.205, 2.0));

  float broadClouds =
      fbm(coord * vec3(2.2, 0.70, 1.0) + 17.2, 5);
  float fineClouds =
      fbm(coord * vec3(6.8, 2.10, 1.0) - 9.1, 4);
  float stellarClumps =
      smoothstep(0.36, 0.82, broadClouds)
    * mix(0.62, 1.28, fineClouds);
  float starClouds =
      pow(smoothstep(0.52, 0.86, broadClouds), 2.2)
    * thinDisk
    * (0.55 + 0.85 * bulgeLongitude);

  // A slightly tilted, boxy bulge avoids a circular glowing blob at l=0.
  float bulgeLon = lon + lat * 0.42;
  float bulgeRadius =
      pow(abs(bulgeLon) / 0.50, 1.55)
    + pow(abs(lat) / 0.155, 1.70);
  float bulge = exp(-bulgeRadius) * (0.76 + 0.34 * broadClouds);

  vec3 diskCool = vec3(0.075, 0.090, 0.135);
  vec3 diskWarm = vec3(0.180, 0.125, 0.082);
  vec3 bulgeWarm = vec3(0.42, 0.285, 0.165);
  vec3 diskColor =
      mix(diskCool, diskWarm,
          clamp(0.20 + 0.58 * bulgeLongitude + 0.22 * broadClouds,
                0.0, 1.0));

  float diskBrightness =
      thinDisk * (0.22 + 0.72 * stellarClumps)
    + thickDisk * (0.035 + 0.035 * bulgeLongitude)
    + starClouds * 0.70;
  vec3 col =
      (diskColor * diskBrightness + bulgeWarm * bulge * 0.72)
    * dustTransmission;

  // H-II regions: procedural pink emission dots along the band.
  {
    float theta = acos(clamp(dir.y, -1.0, 1.0));
    float phi   = atan(dir.z, dir.x);
    vec2 ang = vec2(phi, theta) * 95.0;
    vec2 ic  = floor(ang);
    vec2 fc  = fract(ang);
    for (int yo = -1; yo <= 1; yo++) {
      for (int xo = -1; xo <= 1; xo++) {
        vec2 cell = ic + vec2(float(xo), float(yo));
        float h1  = hash21(cell + 121.7);
        if (h1 < 0.985) continue;
        float h2  = hash21(cell + 47.3);
        float h3  = hash21(cell + 91.1);
        vec2  sp  = vec2(float(xo), float(yo)) + vec2(h2, h3);
        vec2  d   = fc - sp;
        float r2  = dot(d, d);
        float bandWeight =
            exp(-0.5 * pow(lat / 0.065, 2.0))
          * (0.30 + 0.70 * starClouds);
        float wide = exp(-r2 * 80.0);
        float hot  = exp(-r2 * 600.0);
        vec3 tintHII =
            mix(vec3(1.10, 0.22, 0.30),
                vec3(0.95, 0.42, 0.55), h3);
        col +=
            tintHII
          * (wide * 0.12 + hot * 0.42)
          * bandWeight
          * mix(vec3(0.72), dustTransmission, 0.45);
      }
    }
  }

  return col;
}

// A single nebula/patch at a given sky position. Soft radial falloff
// shaped by noise. Several of these scattered around form a rich sky.
vec3 nebulaBlob(vec3 dir, vec3 center, float size, vec3 baseCol, float seed) {
  float ca = clamp(dot(dir, center), -1.0, 1.0);
  float angDist = acos(ca);
  float radial = exp(-angDist * angDist * size);
  if (radial < 0.01) return vec3(0.0);

  vec3 fp = normalize(dir + center * 1.5) * 3.0 + seed;
  float n = fbm(fp, 4);
  float r = ridged(fp * 1.3 + 17.1, 3);
  float shape = smoothstep(0.35, 0.80, n) * (0.5 + 0.5 * r);
  return baseCol * shape * radial * 0.18;
}

// Textured galaxy renderer: samples a real galaxy photo from a 2D array
// texture, mapped onto the sky via tangent-plane projection with
// elongation + orientation. Black background in the texture is treated
// as transparent via a luminance threshold.
vec3 texturedGalaxies(vec3 dir) {
  if (u_galaxyCount == 0) return vec3(0.0);
  vec3 col = vec3(0.0);
  for (int i = 0; i < GAL_MAX; i++) {
    if (i >= u_galaxyCount) break;
    vec3 center = u_galaxyCenter[i];
    float angScale = u_galaxyScale[i];
    vec3 elongDir = u_galaxyElong[i];
    float ellip = u_galaxyEllip[i];

    float ca = clamp(dot(dir, center), -1.0, 1.0);
    float angDist = acos(ca);
    if (angDist > 0.15) continue;  // early reject: far from galaxy

    vec3 tanU = normalize(cross(center, elongDir));
    vec3 tanV = cross(center, tanU);
    float du = dot(dir, tanU);
    float dv = dot(dir, tanV);

    float stretch = mix(1.0, 2.2, ellip);
    // Map tangent-plane coords to UV [0,1]. Dividing V by stretch makes
    // the galaxy appear elongated along V (the elongation direction).
    float uCoord = du * angScale;
    float vCoord = dv * angScale / stretch;
    if (abs(uCoord) > 1.0 || abs(vCoord) > 1.0) continue;

    vec2 uv = vec2(uCoord, vCoord) * 0.5 + 0.5;
    vec4 texel = texture(u_galaxyTex, vec3(uv, float(i)));

    // Black background -> transparent. Soft threshold preserves faint
    // outer arms while cutting the pure-black sky.
    float lum = max(texel.r, max(texel.g, texel.b));
    float alpha = smoothstep(0.015, 0.08, lum);

    // Soft circular falloff at texture edges.
    float rNorm = sqrt(uCoord * uCoord + vCoord * vCoord);
    alpha *= smoothstep(1.0, 0.75, rNorm);

    col += texel.rgb * alpha;
  }
  return col;
}

// Several nebula regions and textured distant galaxies across the sky.
vec3 nebulae(vec3 dir) {
  vec3 col = vec3(0.0);

  // Emission nebulae with astronomically accurate colours:
  //   H-alpha (656nm):  deep red / pink    (Orion, Eagle, Lagoon)
  //   OIII   (500nm):   blue-green / teal  (planetary nebulae)
  //   Reflection:       blue               (Pleiades nebulosity)
  col += nebulaBlob(dir, normalize(vec3( 0.4,  0.6,  0.6)), 240.0, vec3(0.85, 0.15, 0.20), 0.0);   // H-alpha red
  col += nebulaBlob(dir, normalize(vec3(-0.5,  0.7, -0.4)), 200.0, vec3(0.70, 0.10, 0.15), 3.1);   // H-alpha deep red
  col += nebulaBlob(dir, normalize(vec3( 0.2, -0.5,  0.8)), 180.0, vec3(0.10, 0.55, 0.50), 7.9);   // OIII teal
  col += nebulaBlob(dir, normalize(vec3(-0.7, -0.3,  0.5)), 260.0, vec3(0.80, 0.20, 0.25), 11.2);  // H-alpha pink
  col += nebulaBlob(dir, normalize(vec3( 0.6, -0.7, -0.2)), 150.0, vec3(0.15, 0.30, 0.75), 13.7);  // reflection blue
  col += nebulaBlob(dir, normalize(vec3(-0.3,  0.2, -0.8)), 220.0, vec3(0.12, 0.50, 0.45), 18.4);  // OIII blue-green

  // Real galaxy textures (loaded from public/galaxies/*.png).
  col += texturedGalaxies(dir);

  return col;
}

// Globular clusters: tiny soft fuzzy bright dots scattered along the
// galactic band. Always warm yellow-white (old stellar populations).
vec3 globularClusters(vec3 dir) {
  vec3 bandN = normalize(vec3(0.30, 0.86, 0.40));
  float lat = dot(dir, bandN);
  // Cluster around the band but allow some halo distribution.
  float bandWeight = exp(-lat * lat * 5.0);
  if (bandWeight < 0.05) return vec3(0.0);

  float theta = acos(clamp(dir.y, -1.0, 1.0));
  float phi   = atan(dir.z, dir.x);
  vec2 ang = vec2(phi, theta) * 18.0;
  vec2 ic  = floor(ang);
  vec2 fc  = fract(ang);

  vec3 col = vec3(0.0);
  for (int yo = -1; yo <= 1; yo++) {
    for (int xo = -1; xo <= 1; xo++) {
      vec2 cell = ic + vec2(float(xo), float(yo));
      float h1 = hash21(cell + 5.5);
      if (h1 < 0.992) continue;                    // very rare
      float h2 = hash21(cell + 13.7);
      float h3 = hash21(cell + 91.1);
      vec2 sp  = vec2(float(xo), float(yo)) + vec2(h2, h3);
      vec2 d   = fc - sp;
      float r2 = dot(d, d);
      // Two-tier glow: tight bright core + diffuse halo.
      float core = exp(-r2 * 9000.0);
      float halo = exp(-r2 * 800.0);
      vec3 tint = mix(vec3(1.00, 0.95, 0.78),
                      vec3(1.00, 0.82, 0.55),
                      h3);
      col += tint * (core * 1.4 + halo * 0.18) * bandWeight;
    }
  }
  return col;
}

vec3 sampleStars(vec3 dir) {
  vec4 gal = galacticFrame(dir);
  vec3 dustTransmission = galacticDust(gal);

  // Discrete-star density follows the same thin disk and central enhancement
  // as the unresolved glow instead of using an unrelated broad great circle.
  float plane =
      exp(-0.5 * pow(gal.z / 0.105, 2.0))
    * (0.52 + 0.48 * gal.w);
  plane = clamp(plane, 0.0, 1.0);

  // Two star layers at increasing angular density. The denser layer
  // produces the "milky" speckle that gives the sky depth without obvious
  // tiling.
  vec3 stars = vec3(0.0);
  stars += starLayer(dir, 0.05,  120.0,  1.0, plane) * 1.4;
  stars += starLayer(dir, 0.14,  320.0,  9.7, plane) * 0.8;

  // Some catalogued stars are in front of the integrated dust column, so use
  // a partial rather than full-column extinction for the discrete population.
  stars *= mix(vec3(1.0), dustTransmission, 0.78);

  vec3 sky =
      u_showNebulae
      ? (galaxyBand(dir, gal, dustTransmission)
         + nebulae(dir)
         + globularClusters(dir))
      : vec3(0.0);
  return stars + sky;
}

// --- accretion disk -----------------------------------------------------
//
// Optically thick, geometrically thin disk in the y=0 plane. Brightness
// combines:
//   - radial temperature profile (Shakura-Sunyaev style, hotter inside)
//   - turbulent FBM density modulated by Keplerian shear
//   - Doppler beaming: the side rotating toward the camera is brighter
//     and bluer; the receding side dimmer and redder
//   - gravitational redshift dimming as r -> rs
// Blackbody-ish temperature->color via piecewise tint table.

vec3 blackbodyTint(float t) {
  // White-dominated but with a clear cool/warm radial separation:
  //   t = 0.0  : warm tan / khaki        (outer, low temp)
  //   t = 0.3  : warm yellow-white       (mid-outer)
  //   t = 0.6  : neutral warm white      (mid)
  //   t = 0.85 : cool white              (inner)
  //   t = 1.0  : faintly blue-white      (ISCO peak)
  // Saturation kept low so it reads scientific, but the temperature
  // gradient is clearly visible (not a uniform white sheet).
  vec3 c0 = vec3(0.92, 0.74, 0.50);   // warm tan
  vec3 c1 = vec3(1.00, 0.92, 0.72);   // warm yellow-white
  vec3 c2 = vec3(1.00, 0.98, 0.90);   // warm white
  vec3 c3 = vec3(0.97, 1.00, 1.02);   // cool white
  vec3 c4 = vec3(0.84, 0.92, 1.10);   // faint blue-white
  float a = smoothstep(0.00, 0.30, t);
  float b = smoothstep(0.20, 0.55, t);
  float c = smoothstep(0.50, 0.85, t);
  float d = smoothstep(0.82, 1.00, t);
  vec3 col = mix(c0, c1, a);
  col      = mix(col, c2, b);
  col      = mix(col, c3, c);
  col      = mix(col, c4, d);
  return col;
}

// Single-point disk sample at an equatorial-plane crossing.
// Returns (rgb emission, alpha). Cheap: 1 FBM + 1 ridged + 1 noise edge,
// no volume marching. Style preserves Gargantua-flavored looks:
//   - amber/orange palette with hot blue-white inner edge
//   - relativistic Doppler beaming (strong)
//   - photon-ring boost near r = 1.5 * rs
//   - noise-warped inner/outer edges for organic boundary
//   - ISCO plunging wisps
// Off-plane fog is faked via a separate haloGlow() sampled along the ray.
vec4 sampleDisk(vec3 p, vec3 viewDir) {
  float r   = length(p.xz);
  float ang = atan(p.z, p.x);

  float omega = 1.4 / pow(max(r, u_rs * 1.1), 1.5);
  float swirlAng = ang - omega * u_time * 8.0;

  vec3 fp;
  fp.x = cos(swirlAng) * r * 0.35;
  fp.y = sin(swirlAng) * r * 0.35;
  fp.z = log(max(r, 1e-3)) * 1.5 + u_time * 0.05;

  float edgeNoise = fbm(fp * 1.0, 4) * 2.0 - 1.0;
  float rIn  = u_diskInner + edgeNoise * (u_diskInner * 0.18);
  float rOut = u_diskOuter - edgeNoise * (u_diskOuter * 0.10);

  float coverage =
      smoothstep(rIn,  rIn + 0.5,  r)
    * (1.0 - smoothstep(rOut - 1.2, rOut + 0.3, r));
  if (coverage <= 0.0) return vec4(0.0);

  float turb = fbm(fp * 1.6, 4);
  float fil  = ridged(fp * 2.0 + 5.1, 4);

  float arms = 0.5 + 0.5 * sin(swirlAng * 1.5 + log(max(r, 1e-3)) * 3.0);
  arms = arms * arms;

  float bright = mix(0.30, 1.0, turb) * mix(0.45, 1.20, fil) * (0.55 + 0.55 * arms);
  // Alpha tracks turbulence + filaments so dim regions of the disk
  // (gaps between bright streaks, dust lanes, soft edges) actually let
  // the background star field through.
  float alpha = coverage * mix(0.10, 1.0, turb) * mix(0.30, 1.0, fil);

  // Temperature profile: Shakura-Sunyaev steady-state thin disk
  //   T(r) ∝ r^(-3/4) * (1 - sqrt(r_in / r))^(1/4)
  // Inner edge boundary condition kills the temperature exactly at
  // r_in (zero stress at the ISCO), peaks ~1.36*r_in, then falls off.
  // We normalise so the peak maps to t=1.0 and use that for colour.
  float rRel = r / max(u_diskInner, 1e-3);
  float boundary = max(1.0 - sqrt(1.0 / max(rRel, 1.001)), 0.0);
  float tempProfile = pow(rRel, -0.75) * pow(boundary, 0.25);
  // Calibrate so the peak hits ~1.0 AND the outer edge falls into the
  // warm-tan band (t<~0.20). The previous 2.45 calibration squashed
  // the gradient, leaving the whole disk reading as white.
  float temp = clamp(tempProfile * 1.85 - 0.05, 0.0, 1.0);

  // Gravitational redshift: photons climbing out of the well lose
  // energy. Stronger weighting now so the very inner ring isn't
  // saturated white.
  float gr = sqrt(max(1.0 - u_rs / max(r, u_rs * 1.001), 0.0));
  temp *= mix(0.50, 1.0, gr);
  vec3 tint = blackbodyTint(temp);

  // Strong relativistic Doppler beaming. Restored to a more obvious
  // brightness asymmetry so the approaching side reads visibly hotter
  // and brighter than the receding side.
  vec3 vDir = normalize(vec3(-p.z, 0.0, p.x));
  float beta = clamp(sqrt(u_rs / max(r, u_rs * 1.4)) * 0.95, 0.0, 0.92);
  float mu = dot(vDir, viewDir) * beta;
  float gamma = 1.0 / sqrt(max(1.0 - beta * beta, 1e-4));
  float D = 1.0 / max(gamma * (1.0 - mu), 1e-3);
  float beam = pow(D, 3.8);
  // Doppler colour shift: still soft (no neon), but not so faint that
  // it disappears into the white. Approaching -> cooler, receding ->
  // warmer; magnitude scales with how far D is from unity.
  vec3 shiftBlue = vec3(0.86, 0.95, 1.18);
  vec3 shiftRed  = vec3(1.18, 0.88, 0.70);
  vec3 shift = (D >= 1.0) ? mix(vec3(1.0), shiftBlue, clamp((D - 1.0) * 1.2, 0.0, 1.0))
                          : mix(shiftRed, vec3(1.0), clamp(D, 0.0, 1.0));

  // Photon ring: bright thin band at r ~ 1.5 rs.
  float pring = u_showPhotonRing ? exp(-pow((r - 1.5 * u_rs) / (u_rs * 0.18), 2.0)) : 0.0;
  vec3 pringEmit = vec3(1.05, 0.85, 0.55) * pring * 2.0;

  // ISCO plunging wisps: extra reddish glow inside rIn down to ~rs.
  float plunge = smoothstep(rIn, rIn - 1.2, r) *
                 smoothstep(u_rs * 1.05, u_rs * 1.5, r);
  vec3 plungeEmit = vec3(1.0, 0.45, 0.18) * plunge * fil * 0.8;

  vec3 col = tint * shift * bright * beam * 2.2 + pringEmit + plungeEmit;
  alpha = clamp(alpha + pring * 0.6, 0.0, 1.0);

  return vec4(col, alpha);
}

// Axisymmetric off-plane halo glow. Cheap proxy for diffuse gas above
// and below the disk seen in Gargantua. No noise, just radial+vertical
// envelope. Returns emission per unit length to integrate along the ray.
vec3 haloGlow(vec3 p, vec3 viewDir) {
  float r = length(p.xz);
  float y = p.y;
  float Hhalo = mix(0.6, 2.4, smoothstep(u_diskInner, u_diskOuter, r));
  float vert  = exp(-(y * y) / (2.0 * Hhalo * Hhalo));
  float radial =
      smoothstep(u_diskInner - 0.5, u_diskInner + 1.5, r)
    * (1.0 - smoothstep(u_diskOuter - 2.0, u_diskOuter + 1.0, r));
  float env = radial * vert;
  if (env <= 1e-3) return vec3(0.0);

  vec3 vDir = normalize(vec3(-p.z, 0.0, p.x));
  float beta = clamp(sqrt(u_rs / max(r, u_rs * 1.4)) * 0.6, 0.0, 0.7);
  float mu = dot(vDir, viewDir) * beta;
  float D = 1.0 / max(1.0 - mu, 1e-3);
  vec3 shift = mix(vec3(1.10, 0.55, 0.20), vec3(0.70, 0.85, 1.10),
                   clamp(D - 0.7, 0.0, 1.0));
  return vec3(1.0, 0.55, 0.20) * shift * env * 0.18;
}

// Relativistic jet: two collimated plasma beams along +/-Y, launched
// just outside the event horizon. Returns emission rate per unit length.
//
// Detailed model:
//   - Tight collimated base (cylindrical) opening into a cone after a few rs
//   - Kink-instability wobble of the central axis (multi-scale sinusoidal)
//   - Limb-brightened transverse profile (optically thin tube look)
//   - Periodic knots along the flow (bright nodes, like M87 jet)
//   - Termination shock / hot spot at the far end
//   - Multi-frequency turbulence (FBM + ridged filaments)
//   - Doppler beaming asymmetry: approaching jet much brighter than receding
//   - Spectral aging colour gradient: blue-white -> magenta-pink -> deep red
vec3 jetSample(vec3 p, vec3 viewDir) {
  float y       = p.y;
  float ay      = abs(y);
  float dirSign = sign(y);                         // +1 upper, -1 lower
  float launch  = u_rs * 1.6;
  if (ay < launch) return vec3(0.0);

  float along = ay - launch;
  if (along > 80.0 * u_rs) return vec3(0.0);

  // --- kink-instability wobble of the central axis ---------------------
  // The jet axis itself wobbles laterally with along-distance. Two
  // frequencies stacked + slow time evolution keeps it organic.
  float ph1 = along * 0.18 + u_time * 0.30 * dirSign;
  float ph2 = along * 0.07 + u_time * 0.15 * dirSign + 1.7;
  vec2 wobble = vec2(sin(ph1), cos(ph1 * 1.3 + 0.7)) * (u_rs * 0.18);
  wobble    += vec2(sin(ph2 * 0.6), cos(ph2)) * (u_rs * 0.45);
  // Wobble grows in from base (jet is anchored at launch).
  wobble *= smoothstep(0.0, 6.0 * u_rs, along);

  vec2 offset  = p.xz - wobble;
  float radial = length(offset);

  // --- collimation: nearly cylindrical at base, conical past few rs ----
  float baseR    = launch * 0.16;
  float opening  = max(0.0, along - 6.0 * u_rs) * 0.08;
  float coneR    = baseR + opening;
  if (radial > coneR * 2.2) return vec3(0.0);

  // --- transverse profile: limb-brightened tube ------------------------
  // Optically thin synchrotron emission viewed transverse to a cylinder
  // peaks near the limb. Approximation: 1/sqrt(1-r^2) profile capped, plus
  // a softer central spine for visibility.
  float rn = radial / coneR;
  float limbCore = (rn < 0.97) ? inversesqrt(max(1.0 - rn * rn, 0.06)) : 0.0;
  float limb = limbCore * exp(-rn * rn * 1.2);
  float spine = exp(-rn * rn * 5.0);
  float transverse = limb * 0.35 + spine * 0.55;

  // --- along-axis envelope ---------------------------------------------
  float launchRamp = smoothstep(0.0, launch * 0.4, along);
  float farFade    = 1.0 / (1.0 + along * 0.045);
  // Periodic knots: bright nodes at fixed intervals along the jet,
  // slowly drifting outward over time (advected with the flow).
  float knotPhase = along * 0.32 - u_time * 0.7;
  float knots = pow(0.5 + 0.5 * sin(knotPhase), 6.0);
  // Bigger, rarer hotspots
  float bigKnotPhase = along * 0.10 - u_time * 0.3;
  float bigKnots = pow(0.5 + 0.5 * sin(bigKnotPhase + 0.5), 8.0);
  float knotBoost = 1.0 + knots * 0.9 + bigKnots * 1.6;

  // Termination shock at the far end.
  float termDist = along - 60.0 * u_rs;
  float term = exp(-(termDist * termDist) / (140.0));
  // Working surface: termination shock + cocoon ring around it
  float cocoon = exp(-rn * rn * 0.6) * term * 0.9;

  float axial = launchRamp * farFade * knotBoost;

  // --- multi-frequency turbulence --------------------------------------
  float spiral = atan(offset.y, offset.x) + along * 0.6 + u_time * 0.5 * dirSign;
  vec3 fp1 = vec3(cos(spiral) * radial, sin(spiral) * radial, along * 0.55) * 1.4;
  vec3 fp2 = vec3(p.x, along * 0.3, p.z) * 2.6 - vec3(0.0, u_time * 0.35, 0.0) * dirSign;
  float n1  = fbm(fp1, 4);
  float n2  = fbm(fp2, 3);
  float fil = ridged(fp1 * 1.6 + 7.7, 4);
  float kh  = ridged(vec3(spiral * 1.5, along * 0.4, radial * 4.0) - dirSign * u_time * 0.3, 3);
  float turbulence = mix(0.55, 1.30, n1) * mix(0.75, 1.15, n2) * mix(0.7, 1.25, fil);
  // Kelvin-Helmholtz mushrooms strongest at the jet boundary.
  turbulence *= mix(1.0, mix(0.6, 1.4, kh), smoothstep(0.6, 1.0, rn));

  float dens = transverse * axial * turbulence + cocoon;

  // --- Doppler beaming asymmetry ---------------------------------------
  // Bulk plasma flows along (0, dirSign, 0). Boost = 1 / (gamma * (1 - mu*beta))^3
  // for bolometric. viewDir points from sample toward camera (set by caller).
  float beta = 0.92;                                 // bulk Lorentz beta
  float gamma = 1.0 / sqrt(max(1.0 - beta * beta, 1e-4));
  // mu = cos(angle between flow and ray-back-to-camera). When jet flows
  // toward camera, mu>0, large boost. When away, mu<0, dimming.
  float mu = dot(vec3(0.0, dirSign, 0.0), viewDir);
  float D = 1.0 / max(gamma * (1.0 - mu * beta), 1e-3);
  float beam = pow(D, 3.0);

  // --- colour: spectral aging gradient + Doppler colour shift ----------
  // Hot blue near launch (fresh electrons), magenta-pink mid (synchrotron
  // self-Compton), deep red far (cooled, ageing population).
  float t = clamp(along / (60.0 * u_rs), 0.0, 1.0);
  vec3 hot  = vec3(0.65, 0.88, 1.35);
  vec3 mid  = vec3(0.95, 0.75, 1.05);
  vec3 cool = vec3(1.10, 0.45, 0.55);
  vec3 deep = vec3(0.55, 0.18, 0.30);
  vec3 tint = mix(mix(hot, mid, smoothstep(0.0, 0.35, t)),
                  mix(cool, deep, smoothstep(0.7, 1.0, t)),
                  smoothstep(0.35, 0.7, t));

  // Doppler frequency shift tint: approaching = bluer, receding = redder
  vec3 dopShift = (D >= 1.0)
    ? mix(vec3(1.0), vec3(0.75, 0.92, 1.25), clamp(D - 1.0, 0.0, 1.5))
    : mix(vec3(1.30, 0.60, 0.45), vec3(1.0), clamp(D, 0.0, 1.0));

  // Hot spot at termination shock looks white-hot.
  vec3 termTint = mix(tint, vec3(1.10, 1.00, 0.85), term * 0.7);

  return termTint * dopShift * dens * beam * 1.4;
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
  float rdTan = dot(rd, e2);

  float u  = 1.0 / r0;
  float du = -rdRad / (r0 * rdTan + sign(rdTan) * 1e-20 + (rdTan == 0.0 ? 1e-20 : 0.0));

  // Per-ray jitter on dPhi. Without this, adjacent pixels step in
  // lockstep, and the discrete crossings between geodesic samples and
  // the equatorial plane land at quantised radii — producing very
  // visible "tree-ring" banding across the disk and its lensed images.
  // ±10% multiplicative jitter is enough to dither the crossings into
  // smooth turbulence.
  float jitter = hash31(rd * 117.3 + ro * 0.07) - 0.5;
  float dPhi = u_dPhi * (rdTan >= 0.0 ? 1.0 : -1.0) * (1.0 + 0.18 * jitter);

  float phi = 0.0;
  vec3 prevPos = ro;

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
    float phiNext = phi + dPhi;

    if (uNext * u_rs >= 1.0 || uNext > 1e3) { h.horizon = true; return h; }

    if (uNext <= 0.0) {
      h.escapeDir = normalize(prevPos - ro + rd);
      return h;
    }

    float rNext = 1.0 / uNext;
    vec3 pNext = (cos(phiNext) * e1c + sin(phiNext) * e2) * rNext;

    // Equatorial-plane crossing: single-point disk sample, front-to-back.
    if (u_showDisk && (prevPos.y * pNext.y) < 0.0) {
      float t = prevPos.y / (prevPos.y - pNext.y);
      vec3 hp = mix(prevPos, pNext, t);
      float rd2 = length(hp.xz);
      if (rd2 >= u_diskInner * 0.7 && rd2 <= u_diskOuter * 1.1) {
        vec3 viewDir = normalize(prevPos - hp);
        vec4 ds = sampleDisk(hp, viewDir);
        float trans = 1.0 - h.diskAlpha;
        h.diskCol   += trans * ds.rgb;
        h.diskAlpha += trans * ds.a;
        if (h.diskAlpha > 0.995) {
          h.escapeDir = vec3(0.0);
          return h;
        }
      }
    }

    // Off-plane halo glow (disabled — too foggy with the current style).
    // Re-enable by uncommenting the block below.
    // {
    //   vec3 mid = 0.5 * (prevPos + pNext);
    //   float r2 = length(mid.xz);
    //   if (r2 > u_diskInner * 0.6 && r2 < u_diskOuter * 1.2 && abs(mid.y) < 3.0) {
    //     vec3 segDir = pNext - prevPos;
    //     float segLen = length(segDir);
    //     vec3 viewDir = -normalize(segDir);
    //     vec3 hg = haloGlow(mid, viewDir);
    //     h.diskCol += (1.0 - h.diskAlpha) * hg * segLen;
    //   }
    // }

    // Relativistic jets: accumulate emission along the geodesic segment.
    // Cheap volumetric integration at the segment midpoint, weighted by
    // segment length. Lensing is automatic since we sample on the bent ray.
    if (u_showJets) {
      vec3 jMid = 0.5 * (prevPos + pNext);
      vec3 segDir = pNext - prevPos;
      float segLen = length(segDir);
      // viewDir = direction from the sample back along the ray (toward camera).
      vec3 jViewDir = -normalize(segDir);
      vec3 jE = jetSample(jMid, jViewDir);
      if (jE.r + jE.g + jE.b > 1e-4) {
        h.diskCol += (1.0 - h.diskAlpha) * jE * segLen;
        // Jets are mostly emissive (low absorption); only nudge alpha
        // slightly so very dense regions still occlude background.
        float jdens = max(max(jE.r, jE.g), jE.b);
        h.diskAlpha += (1.0 - h.diskAlpha) * clamp(jdens * segLen * 0.05, 0.0, 0.5);
      }
    }

    if (rNext > 200.0 * u_rs) {
      h.escapeDir = normalize(pNext - prevPos);
      return h;
    }

    prevPos = pNext;
    u = uNext;
    du = duNext;
    phi = phiNext;
  }

  h.escapeDir = normalize(prevPos - ro + rd);
  return h;
}

void main() {
  float aspect = u_resolution.x / u_resolution.y;
  vec2 uv = v_ndc;
  uv.x *= aspect;

  vec3 rd = normalize(
      u_camForward
    + u_camRight * (uv.x * u_fovTan)
    + u_camUp    * (uv.y * u_fovTan)
  );

  Hit hit = traceRay(u_camPos, rd);

  // Background: stars are sampled from the (lensed) escape direction.
  // If the ray fell into the horizon, the background is black; otherwise
  // it's whatever the bent ray sees at infinity.
  vec3 bg = hit.horizon ? vec3(0.0) : sampleStars(hit.escapeDir);

  // Composite accumulated disk emission over the (possibly star-lit) bg.
  vec3 col = hit.diskCol + (1.0 - hit.diskAlpha) * bg;

  // Output linear HDR. Tonemap + gamma happen in the composite pass so
  // the bloom pipeline can work in linear light.
  fragColor = vec4(col, 1.0);
}
