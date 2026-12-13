// The light probes and the debris must use the same longitude frame.
const vec3 BELT_UP = normalize(vec3(-0.24, 1.0, 0.055));
const vec3 BELT_X = normalize(cross(BELT_UP, vec3(0.0, 0.0, 1.0)));
const vec3 BELT_Z = cross(BELT_X, BELT_UP);

vec3 beltRadial(float a) {
  return sin(a) * BELT_X + cos(a) * BELT_Z;
}
