import type { OrbitCamera } from '../scene/camera';
import { dot, type Flight, type PilotInput } from '../scene/flight.js';

interface Field {
  rs: number;
  diskInner: number;
  diskOuter: number;
}

interface Visible {
  disk: boolean;
  jets: boolean;
}

// Sonify the same equatorial annulus and polar cones as the shader. The
// soft falloffs let a flyby swell and recede before crossing either edge.
export function soundScene(cam: OrbitCamera, field: Field, visible: Visible,
                           auto: boolean, ship: Flight | null, input?: PilotInput) {
  const radius = ship ? Math.hypot(...ship.pos) : cam.distance;
  const height = Math.abs(ship ? ship.pos[1] : radius * Math.sin(cam.pitch));
  const radial = Math.sqrt(Math.max(0, radius * radius - height * height));
  const gap = Math.max(0, field.diskInner - radial, radial - field.diskOuter);
  const disk = visible.disk ? 1 / (1 + (gap / (field.rs * 2.5)) ** 2 + (height / (1.8 * field.rs)) ** 2) : 0;
  const along = height / field.rs - 2.6;
  const jetWidth = 0.14 + 0.047 * Math.max(0, along);
  const jet = visible.jets ? Math.max(0, Math.min(1, along, (80 - along) / 5))
    / (1 + (radial / field.rs / (jetWidth * 3.5)) ** 2) : 0;
  const power = input ? Math.min(1, Math.hypot(input.forward, input.strafe, input.lift)) : 0;
  return {
    distance: radius / field.rs,
    bearing: ship ? -dot(ship.pos, ship.right) / radius : 0,
    disk, jet,
    flying: !!ship,
    tracking: ship?.locked ?? false,
    cruising: ship?.cruise ?? auto,
    speed: ship ? Math.hypot(...ship.velocity) / field.rs : 0,
    drive: input?.brake ? 0 : power * (input?.boost ? 1 : 0.55),
    strafe: input?.strafe ?? 0,
    braking: !!input?.brake,
    limit: !!ship?.limit,
  };
}

export type SoundScene = ReturnType<typeof soundScene>;
