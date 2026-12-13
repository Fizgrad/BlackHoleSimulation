# Black Hole Simulation

A real-time, GPU-raytraced **Schwarzschild black hole** rendered in raw WebGL2,
with relativistic accretion disk, plasma jets, gravitational lensing of a
procedural starfield, HDR bloom, and an interactive feature toggle panel. No engines, no
wrappers — every pixel is a hand-rolled fragment-shader geodesic.

🌌 **Live demo:** https://fizgrad.github.io/BlackHoleSimulation/

![Lensed accretion disk and plasma jets in the WebGL2 renderer](docs/cinematic.jpg)

For a hands-off view, switch on **Auto orbit** and enter fullscreen. With
the settings closed, the overlay fades away after a short idle period.
Move the pointer or tap to bring it back.

Select **Sound** (or press **M**) to hear *Aphelion*, an original 2:24
ambient loop. Open **Controls** to balance the music and effects, or set
either slider to zero to isolate the other. Headphones bring out the
passing jets and the stereo reflections inside the ship.

Choose **Fly** (or press **C**) to enter the spacecraft at the current
viewpoint. Try flying sideways with **A/D** while looking at the black hole,
then drag to break target lock and explore the sky. Press **L** to turn back.
See [flight controls](#flight-controls) for the full mapping.

To isolate the bent starlight, switch off **Accretion disk** and
**Relativistic jets** under Controls.

## Features

### Physics
- **Schwarzschild geodesic raymarching**, integrating the impact-parameter
  null-geodesic ODE `d²u/dφ² = −u + (3/2)·rs·u²` with RK4. Each ray uses a
  fixed angular step, smaller near the critical curve and the optical axis.
- **Two equatorial crossings** are interpolated using the RK4 endpoint
  slopes and composited front-to-back. Bending produces a second image
  of the disk arched around the shadow.
- **Relativistic Doppler beaming** on the accretion disk: the side rotating
  toward the camera is brighter and bluer, the receding side dimmer and
  redder.
- **Gravitational redshift** dimming and reddening near the photon sphere.
- **Directional beaming** brightens the approaching jet as the camera
  orbits toward the rotation axis.

### Visuals
- **Accretion disk** with a thin-disk flux profile, copper-to-white
  temperature ramp, plunging streams and a diffuse corona. Two staggered
  noise fields keep differential rotation from stretching the turbulence
  indefinitely.
- **Relativistic jets** with a blue spine, a turbulent sheath, moving
  plasma knots and a diffuse termination shock.
- **Procedural Milky Way** with overlapping stellar clouds, a warm bulge,
  thin and thick disks and dark branching dust lanes. Background stars
  redden behind the dust; nearby stars remain visible in front of it.
- **Four star populations** on roughly equal-area sky grids. The lensed
  pixel footprint controls their shape and blends unresolved stars into
  a diffuse glow to limit shimmer in motion.
- **Six nebulae**, blue and old stellar clusters and **seven galaxies**
  with spiral, barred, edge-on or elliptical profiles. Each galaxy accepts
  an optional [galaxy texture](public/galaxies/README.md). This is an
  illustrative sky, not a catalogue of real objects at measured positions.

### Sound

*Aphelion* layers a low D pedal, drifting strings, wordless synthetic
voices and sparse glass notes. Its reverb tails wrap across the seam.
The bundled stereo MP3 has a second of matching audio on each end;
Web Audio blends the last half-second into the lead-in and loops the
interior on the audio clock, independently of frame rate.

The remaining sounds are synthesized live. The low resonance deepens as
you approach the black hole, while the disk and jets have distinct sounds
that follow their position and visibility. Cabin pressure, engine load,
boost, braking, lock and cruise cues respond to the pilot. These are
cinematic interpretations, not recordings or sound propagation in vacuum.

The page starts silent and only loads music when requested. It remembers
the two levels locally. Pausing the simulation fades effects but leaves
the score playing. Muting or hiding the tab suspends the mix; playback
continues from there on return.

### Pipeline
- HDR scene rendered to an `RGBA16F` floating-point FBO.
- 5-mip **bright-pass downsample** chain (Call-of-Duty Advanced Warfare
  bloom) into shrinking float render targets.
- 5-mip **tent-filter additive upsample** chain with a slightly wider
  horizontal spread in the diffuse halo.
- Final composite pass: scene + bloom → hue-preserving Reinhard tonemap →
  sRGB gamma. Luminance is compressed while hue/saturation are preserved,
  so the brightest disk regions retain texture instead of clipping to
  white.
- FPS / frame-time counter (top-right).
- **Feature toggle panel** (top-left) for Bloom, Accretion disk, Photon
  ring, Relativistic jets, and Nebulae / galaxies, plus a live **25–150%
  render-scale slider** for balancing image quality and GPU performance.
  **Adaptive resolution** is optional: it treats the slider as a ceiling
  and adjusts the internal resolution based on recent frame times.

## Stack

- WebGL2, accessed directly via `canvas.getContext('webgl2')`. **No
  Three.js / Babylon.js / regl.**
- Vite + TypeScript (strict).
- npm.

## Running locally

```bash
npm install
npm run dev      # Vite dev server with HMR (shaders hot-reload via ?raw)
npm test         # flight, boundary, sound field and music loop checks
npm run build    # production build to dist/
npm run preview  # serve the built bundle
npx tsc --noEmit # typecheck
```

GPU requirement: WebGL2 + `EXT_color_buffer_float` (essentially every
modern browser/GPU).

## Controls

| Action | Effect |
|---|---|
| Drag | Orbit camera around the black hole |
| Wheel or pinch | Zoom in/out |
| Space or playback button | Freeze or resume time; camera controls still work |
| Sound / M | Toggle music and spatial effects |
| Controls → Music / Sound effects | Adjust and save each level independently |
| Auto orbit | Orbit from the current framing, rising and pulling back over a ~33 s arc |
| Reset camera | Return to the initial framing |
| Fullscreen | Hide idle controls, where supported |
| 4K PNG | Render the current moment at 3840 × 2160 (16:9), independent of the live resolution and without controls |

### Flight controls

![First-person flight, live instruments and lensed starlight](docs/cockpit.jpg)

| Action | Effect |
|---|---|
| Fly / C | Enter at the current camera position. Starts a gentle cruise unless reduced motion is enabled. |
| W / S | Thrust ahead / reverse |
| A / D | Strafe left / right; orbit at constant range while locked |
| R / F | Rise / descend relative to the cockpit |
| Q / E | Roll left / right |
| Drag or arrow keys | Steer freely, releasing target lock |
| Lock / L | Toggle tracking of the black hole, including when it is behind you |
| Cruise | Track the black hole and orbit automatically; thrust or brake to take over |
| Shift / X | Boost / brake |
| Pause | Freeze the ship and the simulation together |
| Reset | Stop at the default viewing position, facing the black hole |
| Exit / C / Esc | Return to the pre-flight viewpoint (Esc closes an open settings panel first) |

On touch devices, use the left stick for thrust and strafing, drag the
window to steer, and use the right arrows and square to climb, descend
and brake. The small circle on the navigation dial points toward the
black hole. Range is measured from its centre in Schwarzschild radii
(`Rs`), speed in `Rs` per simulation second. The cockpit stays sharp at
reduced scene resolution and appears in 4K captures without the controls.

The ship uses **assisted kinematics**, not free-fall dynamics. It gradually
brakes when you release thrust and stays between 4.2 and 96 `Rs`.
Turning changes the actual rays traced into the scene; the instrument
panel and [cockpit art](docs/cockpit-art.md) are composited locally.

## Project layout

```
src/
  main.ts                       # canvas + GL context + render loop + bloom
  style.css                     # responsive overlay controls
  assets/aphelion.mp3           # original stereo score with loop guards
  audio/
    sound.ts                    # lazy loading, mixer and tab lifecycle
    score.ts                    # sample-aligned music loop
    scene.ts                    # camera and ship to sound parameters
    effects.ts                  # spatial ambience, engine and cockpit cues
  gl/
    cockpit.ts                  # cabin texture and live navigation display
    noise.ts                    # seeded 3D lattice for procedural materials
    program.ts                  # shader compile/link with annotated errors
    quad.ts                     # fullscreen-triangle VAO
    fbo.ts                      # HDR float render targets
  scene/
    camera.ts                   # orbit camera + basis vectors
    flight.ts                   # assisted spacecraft motion + local camera frame
    pilot.ts                    # keyboard and multi-touch input
  shaders/
    fullscreen.vert             # passthrough vertex shader (clip space)
    blackhole.frag              # the heart: geodesic raymarcher + disk + jets + sky
    bloom_downsample.frag       # CoD-AW 13-tap downsample with bright-pass
    bloom_upsample.frag         # 3×3 tent-filter additive upsample
    composite.frag              # HDR + bloom -> Reinhard -> sRGB
public/galaxies/                # optional galaxy texture files
```

GLSL files are imported as raw strings (`?raw`) so editing them does not
trigger TypeScript rebuilds.

## Notes on the physics shortcuts

- **Schwarzschild only** — no spin (Kerr). The photon ring approximates
  unresolved higher-order images near the critical impact parameter
  `b = 3√3·rs/2`. Its width adapts to the pixel footprint.
- The disk blends a **thin emitting surface** with a finite-height
  optically thin corona. Per-ray `dPhi` jitter (±9%) and filtering along
  the projected ray help suppress banding at grazing angles. Temperatures,
  colours and time scales are illustrative, not calibrated measurements.
- Jets are **emissive volumes** with a phenomenological model — no MHD,
  no synchrotron self-Compton spectrum, just shapes and colours that
  reproduce the observed look.
- Background galaxies/stars are at **infinity** (sampled by the bent
  ray's escape direction); they do not gravitationally lens *each other*.

## License

MIT.
