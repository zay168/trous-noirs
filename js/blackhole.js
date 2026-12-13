import { createBudget } from './budget.js?v=25';
// A Schwarzschild black hole, ray-traced live. For every pixel a light ray is followed backwards from the
// camera along its exact orbit (Binet equation, units Rs = 1). Rays that fall below r = 1 never come back:
// that is the shadow. Rays that cross the disk plane between
// r = 3 (innermost stable orbit) and r = 14 pick up the light of the accretion disk, Doppler- and
// gravitationally shifted. Rays that escape read the sky, so the sky itself is lensed.
// The sky is filtered per pixel, not per texel: the derivatives of the final ray direction give the patch of
// sky a pixel really sees after lensing. Stars are drawn analytically at that footprint (a point source is
// magnified, never pixelated) and fade to their mean surface brightness once a pixel covers many of them,
// and the starless ESO Milky Way is read with the matching mip level. No shimmer, no blocks, at any zoom.
// The frame is rendered in high dynamic range, then a multi-scale glow (the glare of a real lens) is added and
// the result tone-mapped, so the hot inner disk and the bright stars bloom softly instead of clipping.
const VS = `#version 300 es
layout(location = 0) in vec2 p; out vec2 uv; void main(){ uv = p * .5 + .5; gl_Position = vec4(p, 0, 1); }`;

// glow chain: dual-filter downsample, tent upsample added onto each level, then composite
const DOWN = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o; uniform sampler2D uSrc; uniform vec2 uTx;
void main(){
  vec3 c = texture(uSrc, uv).rgb * 4.;
  c += texture(uSrc, uv + uTx * vec2(-1, -1)).rgb + texture(uSrc, uv + uTx * vec2(1, -1)).rgb;
  c += texture(uSrc, uv + uTx * vec2(-1, 1)).rgb + texture(uSrc, uv + uTx * vec2(1, 1)).rgb;
  o = vec4(min(c / 8., vec3(60.)), 1);
}`;
const UP = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o; uniform sampler2D uSrc; uniform vec2 uTx;
void main(){
  vec3 c = texture(uSrc, uv).rgb * 4.;
  c += (texture(uSrc, uv + uTx * vec2(-1, 0)).rgb + texture(uSrc, uv + uTx * vec2(1, 0)).rgb + texture(uSrc, uv + uTx * vec2(0, -1)).rgb + texture(uSrc, uv + uTx * vec2(0, 1)).rgb) * 2.;
  c += texture(uSrc, uv + uTx * vec2(-1, -1)).rgb + texture(uSrc, uv + uTx * vec2(1, -1)).rgb + texture(uSrc, uv + uTx * vec2(-1, 1)).rgb + texture(uSrc, uv + uTx * vec2(1, 1)).rgb;
  o = vec4(c / 16., 1);
}`;
const COMP = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o; uniform sampler2D uScene, uBloom, uWide; uniform float uRaw, uBloomK, uLevels;
vec3 tonemap(vec3 c){
  vec3 a = 1. - exp(-c * 1.15);                                               // per channel: the hottest light goes white
  float L = dot(c, vec3(.2126, .7152, .0722));
  vec3 b = c * (1. - exp(-L * 1.15)) / max(L, 1e-5);                         // by luminance: colours keep their hue
  return pow(clamp(mix(a, b, .24), 0., 1.), vec3(.94));
}
void main(){
  vec3 c = texture(uScene, uv).rgb;
  if (uRaw > .5) { o = vec4(c, 1); return; }                                  // EHT mode is already a colour map
  c = mix(c, texture(uBloom, uv).rgb / uLevels, uBloomK);                     // energy-conserving glare
  // Soft halation from the widest mip in the optical pyramid.
  c += texture(uWide, uv).rgb * vec3(.12,.068,.04);
  c = tonemap(c);
  vec2 f = gl_FragCoord.xy;                                                   // triangular dither: no banding in the dark gradients
  float n = fract(sin(dot(f, vec2(12.9898, 78.233))) * 43758.5453) + fract(sin(dot(f, vec2(39.3468, 11.1353))) * 24634.6345) - 1.;
  o = vec4(c + n / 255., 1);
}`;

const FS = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
uniform vec2 uRes; uniform float uTime, uDist, uIncl, uYaw, uFov, uDisk, uDoppler, uSky, uEHT, uExpo, uSteps, uRout, uOffX, uOffY, uRoll, uGlow, uHDR, uCompanion, uAge, uEvaporation, uCompare;
uniform sampler2D uMW, uDetail;
#define PI 3.14159265

// approximate black-body colour for a temperature in kelvin (Tanner Helland fit, normalised)
vec3 bb(float T){
  T = clamp(T, 1000., 40000.) / 100.;
  float r = T <= 66. ? 1. : clamp(1.293 * pow(T - 60., -.1332), 0., 1.);
  float g = T <= 66. ? clamp(.3901 * log(T) - .6318, 0., 1.) : clamp(1.1299 * pow(T - 60., -.0755), 0., 1.);
  float b = T >= 66. ? 1. : (T <= 19. ? 0. : clamp(.5432 * log(T - 10.) - 1.1963, 0., 1.));
  return vec3(r, g, b);
}

// integer hash (pcg3d): stable on every GPU, unlike sin()-based hashes at large arguments
uvec3 pcg3d(uvec3 v){
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; return v;
}
vec3 h3(ivec3 c, uint salt){ return vec3(pcg3d(uvec3(c) ^ uvec3(salt, salt * 7u, salt * 13u))) * (1. / 4294967295.); }

// 3D value noise: sampled on the disk plane through (cos θ, sin θ), it has no seam where the angle wraps
float noise3(vec3 p, uint salt){
  ivec3 i = ivec3(floor(p)); vec3 f = fract(p); f = f * f * (3. - 2. * f);
  float n000 = h3(i, salt).x, n100 = h3(i + ivec3(1, 0, 0), salt).x, n010 = h3(i + ivec3(0, 1, 0), salt).x, n110 = h3(i + ivec3(1, 1, 0), salt).x;
  float n001 = h3(i + ivec3(0, 0, 1), salt).x, n101 = h3(i + ivec3(1, 0, 1), salt).x, n011 = h3(i + ivec3(0, 1, 1), salt).x, n111 = h3(i + ivec3(1, 1, 1), salt).x;
  return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y), mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
}
float fbm3(vec3 p, uint salt){ float s = 0., a = .5; for (int k = 0; k < 3; k++){ s += a * noise3(p, salt + uint(k)); p *= 2.07; a *= .5; } return s / .875; }

// galactic frame: the galactic centre sits behind the hole (camera looks along -z), the band slightly tilted
vec3 gal(vec3 d){ float c = cos(.28), s = sin(.28); return vec3(c*d.x - s*d.y, s*d.x + c*d.y, d.z); }
vec2 equi(vec3 d){ return vec2(atan(d.x, -d.z) / (2.*PI) + .5, acos(clamp(d.y, -1., 1.)) / PI); }

// One layer of stars: one candidate per cell of a 3D grid, kept if it lies in the shell of radius N, so each star
// has a fixed direction on the sphere. sig is the sky-space width, set by the long axis of the pixel footprint so a
// star stretched into an arc by the lens is never thinner than a pixel (no dotted arcs); amp keeps its flux right.
// Anisotropic star footprint. axis is the narrow axis of the sky patch scaled
// by its eccentricity. The mean flux of unresolved stars remains unchanged.
vec3 stars(vec3 d, vec3 axis, float ratio, float N, float bright, float dens, float sig, float amp, uint salt){
  float sN = sig * N;
  float lod = smoothstep(.1, .2, sN);
  // mean surface brightness of the layer: density N² dens per steradian, mean flux bright/4, Gaussian 2πσ² amp
  vec3 mean = vec3(1., .97, .93) * dens * N * N * bright * .25 * 6.2832 * sig * sig * amp;
  if (lod >= 1.) return mean;
  vec3 p = d * N; ivec3 c0 = ivec3(floor(p)); vec3 acc = vec3(0);
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){
    ivec3 c = c0 + ivec3(x, y, z);
    vec3 sp = vec3(c) + h3(c, salt);
    float L = length(sp); if (abs(L - N) > .5) continue;
    vec3 pr = h3(c, salt + 911u); if (pr.x > dens) continue;
    vec3 dv = d - sp / L; float narrow = dot(dv, axis); float r2 = dot(dv, dv) + narrow*narrow;
    float F = bright * pr.y * pr.y * pr.y;
    vec3 tint = bb(mix(3000., 14000., pr.z * pr.z)); tint = mix(vec3(dot(tint, vec3(.33))), tint, 1.6);
    acc += tint * F * exp(-r2 / (2. * sig * sig)) * smoothstep(.5, .32, sqrt(r2) * N);
  }
  return mix(acc * amp * ratio, mean, lod);
}

// d: escaped ray direction; dx, dy: its change to the neighbouring pixels; pix: angular size of an unlensed pixel
// fpEdge: lower bound of the footprint near the photon ring, where neighbouring rays wind a different number of
// times and screen derivatives become meaningless (they can even vanish by coincidence and light a random star)
// ringW: 1 on the last pixels before the shadow, where a ray winds around the unstable photon orbit and float
// rounding alone decides where it leaves; there the pixel shows the whole sky squeezed, i.e. its mean
vec3 sky(vec3 d, vec3 dx, vec3 dy, float pix, float fpEdge, float ringW){
  vec3 mean = textureLod(uMW, vec2(.5), 12.).rgb;
  float a0 = pix * pix / .04, b0 = .4 + 2.2 * dot(mean, vec3(.33));
  vec3 avg = pow(mean, vec3(1.25)) * uGlow + stars(d, vec3(0.), 1., 54., 8., .23, .15, a0, 1u) + (stars(d, vec3(0.), 1., 128., 1.6, .24, .15, a0, 2u) + stars(d, vec3(0.), 1., 295., .15, .41, .15, a0, 3u)) * b0;
  if (ringW > .999) return avg * uSky;
  d = gal(d); dx = gal(dx); dy = gal(dy);
  // long axis of the (elliptical) patch of sky seen by this pixel
  float a = dot(dx, dx), bb2 = dot(dx, dy), cc = dot(dy, dy);
  float fm = sqrt(.5 * (a + cc) + sqrt(.25 * (a - cc) * (a - cc) + bb2 * bb2));
  float fp = clamp(max(fm, fpEdge), pix * .3, .2);
  float boost = fp / max(fm, 1e-9);                                           // widen the texture filter to match
  // a Gaussian of width .75 fp must carry the star's lensed flux: amplitude (pix / fp)², capped where it would blind
  float sig = .75 * fp, amp = min(pix * pix / (fp * fp), 6.);
  vec2 t = equi(d), gx = equi(normalize(d + dx)) - t, gy = equi(normalize(d + dy)) - t;
  gx.x -= round(gx.x); gy.x -= round(gy.x);                                   // no seam where the panorama wraps
  gx *= boost; gy *= boost;
  vec3 mw = textureGrad(uMW, t, gx, gy).rgb;
  mw = max(mix(vec3(dot(mw, vec3(.3, .55, .15))), mw, 1.4), 0.);               // the panorama's dust and star clouds, a little richer
  vec3 coarse = textureLod(uMW, t, 7.).rgb;                                   // star counts follow the galaxy
  float band = .4 + 2.2 * dot(coarse, vec3(.33));
  // Singular values and left singular vector of the screen-to-sky Jacobian.
  float shortSide = length(cross(dx,dy))/max(fm,1e-8);
  float ratio = clamp(fp/max(shortSide,pix*.76),1.,7.);
  float angle = abs(bb2)+abs(a-cc) < 1e-16 ? 0. : .5*atan(2.*bb2,a-cc);
  vec3 axis = cross(d,cos(angle)*dx+sin(angle)*dy) * sqrt(ratio*ratio-1.) / max(fm,1e-8);
  vec3 st = stars(d, axis, ratio, 54., 8., .23, sig, amp, 1u) + stars(d, axis, ratio, 128., 1.6, .24, sig, amp, 2u) * band + stars(d, axis, ratio, 295., .15, .41, sig, amp, 3u) * band;
  // Cool the dark dust lanes while retaining the warm galactic core.
  vec3 dust = pow(mw, vec3(2.4)) * vec3(.38,.57,.97);
  float veil = smoothstep(.10,.60,dot(mw,vec3(.3,.55,.15)));
  dust *= mix(vec3(.48,.72,1.3),vec3(1.5,1.02,.85),veil);
  if (uDisk < .999 && uCompanion < .001) {
    // ESO panorama with its original stars. Keep the anisotropic footprint at the critical curve.
    vec3 plate = textureGrad(uDetail,t,gx*.78,gy*.78).rgb;
    vec3 local = textureLod(uDetail,t,3.).rgb;
    vec3 detail = max(vec3(0.),plate + .48*(plate-local));
    vec3 galaxy = pow(detail,vec3(2.15))*vec3(1.05,1.1,1.38);
    dust = mix(galaxy,dust,uDisk);
    st *= mix(.5,1.,uDisk);
  }
  return mix(dust * uGlow + st * 1.55, avg * .27, ringW) * uSky;
}

float edgeA(float r){ return smoothstep(3., 3.4, r) * smoothstep(uRout, uRout * .64, r); }

vec3 diskColor(vec3 p, vec3 dir, float r){
  float x = 1. - sqrt(3. / r);
  float T = 4600. * pow(3. / r, .75) * pow(max(x, 0.), .25) * 2.;          // Novikov–Thorne-like profile
  float v = sqrt(.5 / (r - 1.));                                             // orbital speed seen by a static observer (c = 1); 0.5 at r = 3
  vec3 tang = normalize(vec3(-p.z, 0., p.x));
  float gam = 1. / sqrt(1. - v*v);
  float dop = 1. / (gam * (1. - v * dot(tang, -dir)));                      // photon goes towards the camera: -dir
  float g = mix(1., dop, uDoppler) * sqrt(1. - 1. / r);                    // + gravitational redshift
  // gas sheared by the Keplerian flow (inner orbits faster) into filaments. Two layers, each restarted every
  // 24 s while invisible and cross-faded, so the shear never winds the pattern into grain over a long talk
  float om = 3.1 * pow(r, -1.5), th = atan(p.z, p.x), turb = 0.;
  // seen at a grazing angle the radial direction is squeezed below a pixel: the fine filaments fade out there
  // instead of aliasing into a zigzag (a filter on their projected size)
  float graze = smoothstep(.03, .22, abs(dir.y));
  if (uEHT < .5) for (int k = 0; k < 2; k++){
    float ph = fract(uTime / 24. + .5 * float(k)), w = 1. - abs(2. * ph - 1.);
    float a = th - om * ph * 24.;
    vec2 cs = vec2(cos(a), sin(a));
    uint seed = uint(k) * 31u;
    float eddy = fbm3(vec3(cs * 3.,r*.91), 17u + seed) - .5;
    float band = log(r) * 6. + eddy * .68;
    float stream = fbm3(vec3(cs * 3.8, band * 3.2), 43u + seed) - .5;
    float thread = fbm3(vec3(cs * 10., band * 8. + stream*1.35), 87u + seed) - .5;
    float ripples = sin(34. * band + stream*2.);
    float density = 1.92*eddy + 2.25*stream + graze*(1.38*thread + .055*ripples);
    turb += w * exp2(density * 1.6);
  }
  float edge = edgeA(r);
  float I = pow(max(x, 0.), .7) * pow(3. / r, 1.6) * mix(pow(turb, 1.7) * 1.2, 1., uEHT) * edge * pow(g, mix(1., 4., uDoppler));
  // (the EHT cannot resolve filaments: in that mode the disk is smooth, as at its 20 µas resolution)
  // dense clumps run hotter (whiter), the gaps between them cooler (redder)
  vec3 c = bb(T * g * (.82 + .3 * mix(turb,1.,uEHT))); c = mix(vec3(dot(c, vec3(.3,.59,.11))), c, 1.8);
  if (uEHT > .5) return max(c, 0.) * I * 9.;
  // Display palette for the hot plasma. Compress the bright limb to preserve its structure.
  float heat = T * pow(g,mix(.68,.90,uCompare)) * (.8 + .23 * min(turb,2.4));
  vec3 plasma = mix(vec3(1.,.064,.012),vec3(1.,.43,.10),smoothstep(1450.,4200.,heat));
  plasma = mix(plasma, vec3(1.,.87,.67),smoothstep(3950.,6700.,heat));
  // Retain the brightness asymmetry of the approaching and receding sides after tone mapping.
  float contrast = mix(.74,clamp(pow(dop,1.4),.48,1.38),uDoppler);
  return plasma * 13. * I * mix(1.,contrast,uCompare) / (1. + 1.25*I);
}

void main(){
  float stageHeight = min(uRes.y,uRes.x*9./16.);
  vec2 screen = (uv * uRes * 2. - uRes) / stageHeight;
  vec2 q = screen - vec2(uOffX, uOffY);
  q = mat2(cos(uRoll), -sin(uRoll), sin(uRoll), cos(uRoll)) * q;
  // camera on a sphere of radius uDist, looking at the hole
  vec3 cp = uDist * vec3(cos(uIncl) * sin(uYaw), sin(uIncl), cos(uIncl) * cos(uYaw));
  vec3 fw = normalize(-cp), rt = normalize(cross(fw, vec3(0, 1, 0))), up = cross(rt, fw);
  vec3 dir = normalize(fw + uFov * (q.x * rt + q.y * up));
  // The photon stays in the plane of (position, direction), where u = 1/r obeys the Binet equation
  // u'' + u = 3/2 u² (Schwarzschild, Rs = 1). It is integrated in the orbital angle φ with RK4 and fixed steps, and
  // the escape angle is interpolated where u reaches 0: the outgoing direction is then a smooth function of the
  // pixel, with no step-count jumps for the lensing to magnify into dotted, broken stars.
  vec3 e1 = normalize(cp), e2 = dir - dot(dir, e1) * e1;
  float b = uDist * length(e2);                                               // impact parameter (|dir| = 1)
  e2 /= max(length(e2), 1e-9);
  float u = 1. / uDist, du = -dot(dir, e1) / (uDist * max(dot(dir, e2), 1e-9));
  const float DP = .02; float cd = cos(DP), sd = sin(DP);
  float c = 1., s = 0., phi = 0.;
  vec3 col = vec3(0), esc = e1; float trans = 1.;
  bool captured = b < 1e-4, escaped = false;
  int crossings = 0;
  for (int i = 0; i < 900; i++){
    if (captured || float(i) > uSteps) break;
    float k1u = du, k1v = 1.5*u*u - u;
    float u2 = u + .5*DP*k1u, v2 = du + .5*DP*k1v, k2v = 1.5*u2*u2 - u2;
    float u3 = u + .5*DP*v2,  v3 = du + .5*DP*k2v, k3v = 1.5*u3*u3 - u3;
    float u4 = u + DP*v3,     v4 = du + DP*k3v,    k4v = 1.5*u4*u4 - u4;
    float un = u + DP / 6. * (k1u + 2.*v2 + 2.*v3 + v4);
    float vn = du + DP / 6. * (k1v + 2.*k2v + 2.*k3v + k4v);
    if (un <= 0.) {                                                           // reached infinity within this step
      float a = phi + DP * u / (u - un);
      esc = cos(a) * e1 + sin(a) * e2; escaped = true; break;
    }
    float cn = c*cd - s*sd, sn = s*cd + c*sd;
    // Only the sign of the plane coordinate is needed until a crossing.
    // The denominator is positive along this part of the ray.
    if (uDisk > 0. && crossings < 2 &&
        (c*e1.y+s*e2.y)*(cn*e1.y+sn*e2.y) < 0.) {
      vec3 nr = cn*e1 + sn*e2;
      vec3 prev = i == 0 ? cp : (c*e1+s*e2)/u;
      vec3 pos = nr/un;
      vec3 hit = mix(prev, pos, prev.y / (prev.y - pos.y));
      float rh = length(hit);
      // the direct and the first lensed images only: higher orders hug the shadow thinner than a pixel, and rays
      // that wind that close to the photon orbit cross the disk a chaotic number of times (a dotted gold rim)
      crossings++;
      if (rh > 3. && rh < uRout) {
        vec3 pd = normalize((-sn * e1 + cn * e2) * un - nr * vn);               // direction of travel along the path
        vec3 dc = diskColor(hit, pd, rh) * uDisk;
        col += trans * dc; trans *= mix(1., .12, edgeA(rh) * min(uDisk, 1.));   // a hidden disk must not absorb the sky
      }
    }
    if (un >= 1.) captured = true;
    u = un; du = vn; c = cn; s = sn; phi += DP;
  }
  captured = captured || !escaped;
  // footprint of this pixel on the sky, from the screen derivatives of the escaped direction (outside any branch)
  vec3 dn = esc, ddx = dFdx(dn), ddy = dFdy(dn);
  // the shadow edge is exactly the critical impact parameter b = 3√3/2: antialias it analytically over one pixel
  float fb = max(fwidth(b), 1e-5), cov = clamp((b - 2.598) / fb, 0., 1.);
  // near the critical impact parameter the deflection grows like -ln(b - b_c): one pixel then spans fb / (b - b_c) rad
  float ringW = 1. - smoothstep(2.598 + 1.5 * fb, 2.598 + 4. * fb, b);
  // only where the sky can be seen: inside the shadow a stray ray may carry NaN, and 0 × NaN is still NaN
  if (uSky > 0. && !captured && cov > 0.) {
    vec3 sk = sky(dn, ddx, ddy, 2. * uFov / stageHeight, fb / max(b - 2.598, 1e-6), ringW);
    if (!(dot(sk, sk) < 1e6) || isnan(sk.x + sk.y + sk.z)) sk = vec3(0);
    col += trans * cov * sk;
  }
  // Unresolved higher-order light around the critical curve, integrated over a pixel.
  if (uEHT < .5 && uDisk > 0.) {
    float edge = abs(b-2.598);
    float width = max(.004,fb*.64);
    float arc = exp(-edge/width) * (.007/width) + .09*exp(-edge/.055);
    col += trans * uDisk * arc * vec3(1.6,.81,.34) * (1. + .53 * uDoppler * q.x/max(length(q),.001));
  }
  if (uCompanion>.001) {
    // An oblique view of the binary. Wind from the hot star bends into the outer disk.
    vec2 center=vec2(1.59+.04*sin(.16*uAge),.76+.05*cos(.19*uAge));
    vec2 rel=screen-center;
    vec2 p=rel/.61;
    float r=length(p);
    float limb=sqrt(max(0.,1.-r*r));
    vec3 normal=vec3(p,limb);
    float t=.048*uAge;
    normal.xz=mat2(cos(t),sin(t),-sin(t),cos(t))*normal.xz;
    float cells=fbm3(normal*7.+t,113u);
    float grain=fbm3(normal*51.+cells*1.6,115u);
    float power=(.27+2.55*limb)*(.59+.53*cells+.32*grain);
    vec3 giant=vec3(.52,.92,1.95)*power;
    float h=max(0.,r-1.);
    vec3 haze=vec3(.16,.42,1.)*(.25*exp(-h*3.)+.35*exp(-h*18.)+.6*exp(-h*87.));
    vec3 exterior=col+haze;
    // Curved stellar wind in local coordinates along the line between the two bodies.
    vec2 origin=vec2(uOffX,uOffY);
    vec2 axis=center-origin;
    vec2 toStar=screen-origin;
    float x=dot(toStar,axis)/dot(axis,axis);
    float y=dot(toStar,vec2(-axis.y,axis.x))/length(axis);
    if(x>0. && x<.72) {
      float bend=1.16*sqrt(x)*(.82-x);
      float across=(y-bend)/(.033+.26*x);
      float flow=fbm3(vec3(4.*x+uAge*.83,across*2.,.08*uAge),81u);
      float dust=fbm3(vec3(7.*x+uAge*1.3,17.*across+flow*2.,flow),53u);
      float intensity=exp(-2.*across*across)*pow(flow*dust,1.6);
      exterior+=mix(vec3(1.8,.68,.18),vec3(.34,.72,1.35),smoothstep(.06,.52,x))*intensity*2.7*smoothstep(.11,.23,x);
    }
    col=mix(col,mix(giant,exterior,smoothstep(.995,1.004,r)),uCompanion);
  }
  if (uEvaporation>.5) {
    // A time-compressed illustration. Each shell of particles keeps its initial direction.
    vec2 center=vec2(uOffX,uOffY);
    vec2 delta=screen-center;
    float r=length(delta);
    float radius=2.598/(uDist*uFov);
    float heat=1.-clamp(radius/.37,0.,1.);
    float a=atan(delta.y,delta.x);
    vec3 tint=mix(vec3(1.,.51,.19),vec3(.64,.85,1.),smoothstep(.0,.8,heat));
    float envelope=smoothstep(.001,.08,radius);
    float glow=exp(-max(0.,r-radius)*13.)*(.14+.7*heat);
    col+=cov*envelope*tint*glow;
    for(int k=0;k<4;k++){
      float layer=float(k);
      float count=139.+layer*58.;
      float cell=(a/6.2831853+.5)*count;
      vec3 seed=h3(ivec3(int(floor(cell)),k,0),57u);
      float age=fract(uAge*(.16+.19*seed.z)+seed.y);
      float radial=age*(.57+seed.y);
      float across=(fract(cell)-.15-.7*seed.x)*6.2831853*r/count;
      float sigma=.0009+.0014*seed.z;
      float grain=exp(-pow(abs(across)/sigma,2.)-pow(abs(r-radius-radial)/(sigma*1.7),2.));
      col+=tint*grain*(1.-age)*smoothstep(0.,.04,age)*(.4+seed.y*3.)*(1.-smoothstep(12.,13.6,mod(uAge,15.)));
    }
  }
  col *= uExpo;
  if (uEHT > .5) {                                                            // the Event Horizon Telescope colour map
    float l = dot(col, vec3(.3, .55, .15));
    l = .74 * (1. - exp(-2.2 * l));                                           // soft display scale: the peak reads yellow-white, never clipped
    o = vec4(clamp(vec3(2. * l, 2. * l - .5, 2. * l - 1.), 0., 1.), 1); return;   // the 'afmhot' colour map used by the EHT
  }
  if (uHDR > .5) { o = vec4(col, 1); return; }                               // linear light: glare and tone map come next
  col = 1. - exp(-col * 1.15);                                               // fallback without float targets: tone map here
  col = pow(col, vec3(.94));
  o = vec4(col, 1);
}`;

export function createBlackHole(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: false, depth:false, stencil:false });
  if (!gl || !gl.getExtension("EXT_color_buffer_float") || gl.getParameter(gl.MAX_TEXTURE_SIZE)<4096) throw new Error('WebGL2 unavailable');
  // compiled in the background where the driver allows it (KHR_parallel_shader_compile): the loader keeps moving
  const par = gl.getExtension('KHR_parallel_shader_compile');
  // float render targets for the HDR frame and its glare; without them, the old single pass (tone map in the shader)
  const hdr = true;
  const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); return x; };
  const vs = sh(gl.VERTEX_SHADER, VS);
  const mk = src => { const f = sh(gl.FRAGMENT_SHADER, src), p = gl.createProgram(); gl.attachShader(p, vs); gl.attachShader(p, f); gl.linkProgram(p); p.fs = f; return p; };
  // On a phone only, the stage height follows the orientation (js/phone.js); the desktop compiles FS untouched.
  const pr = mk(window.PHONE ? FS.replace('uniform vec2 uRes;', 'uniform vec2 uRes; uniform float uStageK;').replace('uRes.x*9./16.', 'uRes.x*uStageK') : FS), pDown = hdr && mk(DOWN), pUp = hdr && mk(UP), pComp = hdr && mk(COMP);
  const progs = [pr, pDown, pUp, pComp].filter(Boolean);
  let linked = false;
  function finishLink() {
    for (const p of progs) if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getShaderInfoLog(p.fs) || gl.getProgramInfoLog(p));
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    linked = true;
  }
  const locs = new Map();
  const UL = (p, n) => { const k = p; if (!locs.has(k)) locs.set(k, {}); const m = locs.get(k); return n in m ? m[n] : (m[n] = gl.getUniformLocation(p, n)); };
  const U = n => UL(pr, n);

  // render targets: the HDR frame, then the glare pyramid (each level half the size of the previous one)
  const LEVELS = 6;
  let targets = null;
  function makeTarget(w, h) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { t, f, w, h };
  }
  function resizeTargets(W, H) {
    if (targets) for (const x of [targets.scene, ...targets.lv]) { gl.deleteTexture(x.t); gl.deleteFramebuffer(x.f); }
    const lv = []; let w = W, h = H;
    for (let i = 0; i < LEVELS; i++) { w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); lv.push(makeTarget(w, h)); }
    targets = { scene: makeTarget(W, H), lv };
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  const pass = (p, src, dst) => {
    gl.useProgram(p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.f : null);
    gl.viewport(0, 0, dst ? dst.w : canvas.width, dst ? dst.h : canvas.height);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, src.t);
    gl.uniform1i(UL(p, 'uSrc'), 1); gl.uniform2f(UL(p, 'uTx'), 1 / src.w, 1 / src.h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  // 1×1 black until the panorama is decoded; the glow then fades in (uGlow) instead of popping
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(3));
  let glow = 0, glowOn = false;
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  const upload = src => {
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    glowOn = true;
  };
  const detail = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D,detail);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,1,1,0,gl.RGB,gl.UNSIGNED_BYTE,new Uint8Array(3));
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
  const photo = new Image();
  let detailed = false;
  photo.onload = () => {
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D,detail);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,photo);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    if(aniso) gl.texParameterf(gl.TEXTURE_2D,aniso.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(8,gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    detailed = true;
  };
  // The detailed panorama is only used without the disk. Start decoding it
  // on the first preceding scene rather than competing with the opening.
  const prepareDetail=()=>{ if (!photo.src) photo.src='assets/img/milkyway.jpg'; };
  const ready = window.LOAD?.sky || new Promise(res => { const im = new Image(); im.onload = () => res(im); im.src = 'assets/img/milkyway_glow.jpg'; });
  ready.then(upload);
  // current values and targets; set() eases towards targets
  const motion=matchMedia("(prefers-reduced-motion: reduce)");
  let entered=performance.now(), shotName="";
  const v = { evaporation:0, companion: 0, dist: 22, incl: .14, yaw: 0, fov: .55, disk: 1, doppler: 1, sky: 1, eht: 0, expo: 1, scale: 1, spin: .02, rout: 14, offx: 0, offy: 0, roll: 0 };
  const target = { ...v };
  const budget=createBudget();
  let t0 = performance.now(), last = t0, fps = 60, firstFrame = null, paused = false;
  const first = new Promise(res => firstFrame = res);
  let scheduled=0;
  function schedule() {
    if (!scheduled) scheduled=requestAnimationFrame(frame);
  }
  function frame(now) {
    scheduled=0;
    if (!linked) {
      if (par && progs.some(p => !gl.getProgramParameter(p, par.COMPLETION_STATUS_KHR))) { last = now; schedule(); return; }
      try { finishLink(); }
      catch (error) {
        console.warn(error);
        firstFrame?.(); firstFrame=null;
        window.dispatchEvent(new Event('renderer-overload')); return;
      }
    }
    if (paused && !firstFrame) return;     // hidden behind another scene
    if (!v.eht) budget.sample(now-last);
    const dt = Math.min(.05, Math.max(0,now-last) / 1000); last = now;
    fps = fps * .95 + (1 / Math.max(dt, 1e-3)) * .05;
    for (const k in target) if (k !== 'yaw' && k !== 'eht' && k !== 'scale') {
      const rate = k === 'doppler' ? 6 : target.fov < .1 ? .65 : 1.95;
      v[k] += (target[k] - v[k]) * (1 - Math.exp(-dt * rate));
      if (Math.abs(v[k] - target[k]) < .0001) v[k] = target[k];
    }
    v.eht = target.eht; v.scale = target.scale;
    if (!drag && !dragOn && shotName==='hero') v.yaw += Math.atan2(-Math.sin(v.yaw),Math.cos(v.yaw))*dt*.32;
    v.yaw += v.spin * dt;
    const time = (now - t0) * .001;
    const drift = v.eht || dragOn || motion.matches ? 0 : 1;
    const age = Math.max(0,(now-entered)*.001);
    const clockMove = shotName==='clock' ? drift * Math.exp(-age*.39) : 0;
    const field = v.fov * (1 + clockMove*.72 + drift * .045 * Math.sin(.22*time));
    const elevation = v.incl + drift * .022 * Math.sin(.29*time);
    const horizon = shotName==='clock' ? .095*drift*Math.sin(.28*age) : 0;
    if (glowOn) glow = Math.min(1, glow + dt * .8);
    const s = v.scale * budget.density();
    const W = Math.max(8, Math.round(innerWidth * s)), H = Math.max(8, Math.round(innerHeight * s));
    if (canvas.width !== W || canvas.height !== H || (hdr && !targets)) { canvas.width = W; canvas.height = H; if (hdr) resizeTargets(W, H); }
    gl.useProgram(pr);
    gl.bindFramebuffer(gl.FRAMEBUFFER, hdr ? targets.scene.f : null);
    gl.viewport(0, 0, W, H);
    gl.uniform1f(U('uHDR'), hdr ? 1 : 0);
    gl.uniform2f(U('uRes'), W, H);
    if (window.PHONE) gl.uniform1f(U('uStageK'), window.PHONE.k);
    gl.uniform1f(U('uTime'), (now - t0) / 1000);
    gl.uniform1f(U('uCompanion'), v.companion);
    // The lifetime scales as mass cubed. Fade out at the unresolved endpoint.
    const phase=age%15;
    const mass=v.evaporation ? Math.cbrt(Math.max(1e-12,1-phase/12)) : 1;
    const fade=v.evaporation ? Math.min(1,Math.max(0,15-phase),age<15?1:phase) : 1;
    gl.uniform1f(U('uCompare'),shotName==='disk'?1:0);
    gl.uniform1f(U('uAge'), age);
    gl.uniform1f(U('uEvaporation'), v.evaporation);
    gl.uniform1f(U('uDist'), v.dist/mass); gl.uniform1f(U('uIncl'), elevation); gl.uniform1f(U('uYaw'), v.yaw); gl.uniform1f(U('uFov'), field);
    gl.uniform1f(U('uDisk'), v.disk); gl.uniform1f(U('uDoppler'), v.doppler); gl.uniform1f(U('uSky'), v.sky);
    gl.uniform1f(U('uEHT'), v.eht); gl.uniform1f(U('uRout'), v.rout); gl.uniform1f(U('uOffX'), v.offx); gl.uniform1f(U('uOffY'), v.offy); gl.uniform1f(U('uRoll'), v.roll-.55*clockMove+horizon); gl.uniform1f(U('uExpo'), v.expo*fade); gl.uniform1f(U('uSteps'), 800);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(U('uMW'), 0);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D,detailed?detail:tex); gl.uniform1i(U('uDetail'),4);
    gl.uniform1f(U('uGlow'), glow * glow * (3 - 2 * glow));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (hdr) {
      const { scene, lv } = targets;
      // glare: blur down the pyramid, then climb back up adding each wider level onto the sharper one
      pass(pDown, scene, lv[0]);
      for (let i = 1; i < LEVELS; i++) pass(pDown, lv[i - 1], lv[i]);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      for (let i = LEVELS - 2; i >= 0; i--) pass(pUp, lv[i + 1], lv[i]);
      gl.disable(gl.BLEND);
      gl.useProgram(pComp);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, scene.t);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, lv[0].t);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, lv[LEVELS-1].t);
      gl.uniform1i(UL(pComp, 'uWide'), 3); gl.uniform1i(UL(pComp, 'uScene'), 1); gl.uniform1i(UL(pComp, 'uBloom'), 2);
      gl.uniform1f(UL(pComp, 'uRaw'), v.eht > .5 ? 1 : 0);
      gl.uniform1f(UL(pComp, 'uBloomK'), .21); gl.uniform1f(UL(pComp, 'uLevels'), LEVELS);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    if (firstFrame) { firstFrame(); firstFrame = null; }
    schedule();
  }
  schedule();
  document.addEventListener('visibilitychange', () => {
    last=performance.now(); budget.reset();
  });
  let dragOn = false, drag = null;
  addEventListener('pointerdown', e => { if (dragOn && !e.target.closest('button, input')) drag = { x: e.clientX, y: e.clientY }; });
  for (const event of ['pointerup','pointercancel','blur']) addEventListener(event, () => drag=null);
  addEventListener('pointermove', e => { if (!drag) return; v.yaw += (e.clientX - drag.x) * .006; target.incl = v.incl = Math.max(-1.4, Math.min(1.4, v.incl + (e.clientY - drag.y) * .004)); drag = { x: e.clientX, y: e.clientY }; });
  return {
    prepareDetail,
    begin(name) {
      shotName=name; entered=performance.now();
      if(name==='lens'||name==='far') prepareDetail();
    },
    toggleDoppler() { target.doppler=1-target.doppler; return !!target.doppler; },
    set drag(b) { dragOn = b; if(!b) drag = null; },
    pause(b) {
      if (paused === b) return;
      paused=b; budget.reset();
      if (!paused && !scheduled) { last=performance.now(); schedule(); }
    },
    set(o) { Object.assign(target, o); if ('eht' in o) canvas.classList.toggle('eht', !!o.eht); },
    jump(o) { Object.assign(target, o); Object.assign(v, o); if ('eht' in o) canvas.classList.toggle('eht', !!o.eht); },
    get fps() { return fps; },
    first, ready,
    get state() { return { ...v }; },
  };
}
