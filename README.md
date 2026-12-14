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
viewpoint. Hold **W** to approach the horizon. As the shadow outgrows
the windshield, the view tilts toward its rim. Orbit with **A/D** or
back away with **S**. Drag to look around; **L** restores tracking.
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
- **Orbiting bodies** outside the luminous disk: a fractured lava world,
  a banded giant with translucent rings, a blue-white stellar companion,
  and three inclined lanes of irregular debris. The giant orbits at
  36 `Rs`, with a radius of 0.09 `Rs` and rings extending to 0.186 `Rs`.
  These are fixed world sizes, not screen-space markers. The planets and companion
  intersect finite segments of the bent ray. Watch for a second, stretched
  image as a body passes behind the black hole.
- **Reflected disk light** varies with distance, orbital inclination,
  surface slope, and the changing emission of the gas. The giant and its
  rings shadow each other. Pause and toggle **Accretion disk** to isolate
  the contribution of the companion star and the lava world's glowing cracks.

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
- When disk and orbiting bodies are enabled, a 64×6 HDR texture caches
  incident light at each new simulation time. This is illumination data,
  not a second rendering of the visible disk. The camera and 4K capture
  share the same lighting.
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
  ring, Relativistic jets, Orbiting bodies, and Nebulae / galaxies, plus a live **25–150%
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
npm test         # flight, boundary, orbital phase, sound field and loop checks
npm run build    # production build to dist/
npm run preview  # serve the built bundle
npx tsc --noEmit # typecheck
```

GPU requirement: WebGL2 + `EXT_color_buffer_float` (essentially every
modern browser/GPU).

For GPU lighting checks, run `npm run dev` and open
`/BlackHoleSimulation/tests/lighting.html` on that server. This runs the
actual WebGL2 light shader, independent of the Node tests.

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
brakes when you release thrust and normally stays between 1.08 and 96 `Rs`.
Outward speed is capped at the local thrust budget times √(1 − Rs/r),
including in free flight. This is a control law, not the escape velocity.
In **RIM LOCK** the view follows the edge of the shadow while thrust stays
radial. The amber marker on the navigation dial points toward the centre.
Looking directly into the shadow in free flight can fill the window with
black; re-engage Lock or Cruise to bring the rim back. **NEAR LIMIT** is
an artificial guard above the horizon, not a stable unpowered orbit.
Turning changes the actual rays traced into the scene; the instrument
panel and [cockpit art](docs/cockpit-art.md) are composited locally.

### Off Limit · experimental

Enter **Fly → Controls → Off Limit**, close Controls and hold **W** with
Lock on. The view transitions from a static camera at 2.6 Rs to a radial
infall frame at 1.3 Rs. At and below 1 Rs, reverse and brake cannot stop
descent. Release W for a slower view, use Space to pause, or Reset / Esc
to restart outside. The 0.25 Rs cutoff is the model boundary, not a surface.

The [river model](https://arxiv.org/abs/gr-qc/0411060) is a description
of Schwarzschild GR, not a new theory. The optical frame uses A²−B²=1−Rs/r,
with A=1 and B=√(Rs/r) in radial free fall. Backward rays can reach the
outside even when the camera is inside. The assisted trajectory, playback
rate and brightness are illustrative; the simulation does not model tidal
damage, a quantum core, or an escape path.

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
    diskLight.ts                # shared emitter setup and light cache
  scene/
    camera.ts                   # orbit camera + basis vectors
    flight.ts                   # assisted spacecraft motion + local camera frame
    orbits.ts                   # analytic orbital positions at simulation time
    pilot.ts                    # keyboard and multi-touch input
  shaders/
    fullscreen.vert             # passthrough vertex shader (clip space)
    blackhole.frag              # the heart: geodesic raymarcher + disk + jets + sky
    bodies.frag                 # finite-distance bodies, rings and debris
    disk.frag                   # rotating plasma and direction-dependent emission
    irradiance.frag             # light arriving at the planets and debris belt
    belt.frag                   # common orbital frame for rocks and lighting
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
- Orbiting objects have illustrative radii and circular paths with angular
  rates proportional to radius to the power −3/2. No mutual gravity, tidal
  disruption, collision physics or light travel delay is simulated. The
  small debris uses local and outgoing ray tangents outside the disk.
- Reflected light samples 64 patches of the disk per planet, using its
  apparent area, thermal colour, Doppler shift, and inverse-square falloff.
  Incoming light uses straight paths with a central occlusion mask and a
  small edge-on contribution for the corona. This is not a second geodesic
  solve or a calibrated radiative transfer model. Rocks interpolate nearby
  probes along the belt. The camera rays still follow the Schwarzschild solver.

## License

MIT.
