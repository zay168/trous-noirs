import { createBudget } from './budget.js?v=25';
// Spacetime scenes, drawn as fine luminous lines and all computed from the physics:
//   michell   artist’s impression of a hypothetical dark star
//   fabric    the curved space around the hole: Flamm's embedding (1916) of Schwarzschild's solution
//   geodesics a beam of light bent by the hole: exact null geodesics, timed with the delay seen from afar
//   waves     gravitational waves from a merging pair, quadrupole spiral with a Newtonian chirp
//   tidal     a star torn apart on relativistic orbits (Schwarzschild, zoom-whirl near 2 Rs)
// Units: Rs = 1, c = 1 (GM = 1/2). One three.js canvas, one scene at a time; idle when hidden.
import * as THREE from 'three';
import { EffectComposer } from '../vendor/addons/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../vendor/addons/postprocessing/OutputPass.js';

const canvas = document.getElementById('st');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setClearColor(0x000000, 1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
const camera = new THREE.PerspectiveCamera(32, 16 / 9, .1, 2000);
const root = new THREE.Scene();
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: Math.min(4,renderer.getContext().getParameter(renderer.getContext().MAX_SAMPLES)) }));
composer.addPass(new RenderPass(root, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), .7, .55, .3);
composer.addPass(bloom);
composer.addPass(new OutputPass());

const budget=createBudget();
let W = 0, H = 0, density=0;
function resize() {
  const w = innerWidth, h = innerHeight;
  const pr=budget.density();
  if (w===W && h===H && density===pr) return;
  density=pr;
  W = w; H = h;

  renderer.setPixelRatio(pr); renderer.setSize(w, h, false);
  composer.setPixelRatio(pr); composer.setSize(w, h);
}
function aim(c) {
  let { target: [tx, ty, tz], az, el, R, fov, ox = 0, oy = 0 } = c;
  if (window.PHONE) ({ ox, oy, fov } = window.PHONE.st(curName, ox, oy, fov));      // phone only (js/phone.js)
  const stageHeight = Math.min(H, W*(window.PHONE ? window.PHONE.k : 9/16));
  camera.fov = 360/Math.PI * Math.atan(Math.tan(fov*Math.PI/360)*H/stageHeight);
  camera.aspect = W / H;
  camera.position.set(tx + R * Math.cos(el) * Math.sin(az), ty + R * Math.sin(el), tz + R * Math.cos(el) * Math.cos(az));
  camera.lookAt(tx, ty, tz);
  camera.setViewOffset(W, H, -ox * stageHeight * 16/9, oy * stageHeight, W, H);          // ox, oy: shift the picture right / up, as a fraction of the screen
  camera.updateProjectionMatrix();
}

// helpers
const uFade = { value: 0 };                                     // master fade, shared by every material
const rng = seed => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const glow = (vertexShader, fragmentShader, uniforms = {}) => new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: { uFade, ...uniforms }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
const lines = (geo, mat) => { const l = new THREE.LineSegments(geo, mat); l.frustumCulled = false; return l; };
function geometry(attrs, index) {
  const g = new THREE.BufferGeometry();
  for (const k in attrs) g.setAttribute(k, new THREE.BufferAttribute(attrs[k][0], attrs[k][1]));
  if (index) g.setIndex(new THREE.BufferAttribute(index, 1));
  return g;
}
// a black sphere whose limb glows: the hole (or the dark star) occludes the lines behind it
// Distant point sources in world coordinates. Occlusion is handled by the scene depth buffer.
function firmament() {
  const rand = rng(1931), count = 44000;
  const pos = new Float32Array(count*3), power = new Float32Array(count);
  for (let i=0; i<count; i++) {
    const z=2*rand()-1, phi=rand()*Math.PI*2, r=Math.sqrt(1-z*z), distance=180+rand()*710;
    pos.set([r*Math.cos(phi)*distance,z*distance,r*Math.sin(phi)*distance],3*i);
    power[i]=Math.pow(rand(),8);
  }
  const mat = glow(`
    attribute float power; varying float intensity;
    void main(){
      intensity = power;
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      gl_PointSize=2.+power*5.;
    }`,`
    varying float intensity; uniform float uFade;
    void main(){
      vec2 p = gl_PointCoord-.5;
      float r2=dot(p,p);
      float light=exp(-r2*90.)+.045*exp(-r2*14.);
      gl_FragColor=vec4(mix(vec3(.32,.54,1.),vec3(1.,.75,.47),step(.88,intensity)),light*(.045+intensity*.65)*uFade);
    }`);
  return new THREE.Points(geometry({ position:[pos,3], power:[power,1] }),mat);
}
root.add(firmament());

function hole(radius, rim, pow) {
  const m = new THREE.ShaderMaterial({
    uniforms: { uFade, uRim: { value: new THREE.Vector3(...rim) }, uPow: { value: pow } },
    vertexShader: `varying vec3 vN, vV;
      void main() { vec4 p = modelViewMatrix * vec4(position, 1.); vN = normalMatrix * normal; vV = -p.xyz; gl_Position = projectionMatrix * p; }`,
    fragmentShader: `uniform vec3 uRim; uniform float uPow, uFade; varying vec3 vN, vV;
      void main() { float f = 1. - abs(dot(normalize(vN), normalize(vV))); gl_FragColor = vec4(uRim * (pow(f, uPow*1.22) + 1.8*pow(f,12.)) * uFade, 1.); }`,
  });
  const s = new THREE.Mesh(new THREE.SphereGeometry(radius, 96, 64), m);
  s.renderOrder = -1;
  return s;
}
// square lattice in the xz plane, as segments: lines every `step`, sampled every `ds`
function lattice(L, step, ds) {
  const n = Math.round(2 * L / step) + 1, m = Math.round(2 * L / ds) + 1;
  const pos = new Float32Array(2 * n * m * 3), idx = new Uint32Array(2 * n * (m - 1) * 2);
  let v = 0, e = 0;
  for (let d = 0; d < 2; d++) for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
    const a = -L + i * step, b = -L + j * ds;
    pos[3 * v] = d ? a : b; pos[3 * v + 2] = d ? b : a;
    if (j) { idx[e++] = v - 1; idx[e++] = v; }
    v++;
  }
  return geometry({ position: [pos, 3] }, idx);
}
const PAL = `
  vec3 palette(float g) {                       // g = rate of a clock at that place: 0 at the horizon, 1 far away
    vec3 c = mix(vec3(1., .16, .03) * 3.2, vec3(1., .58, .2) * 1.8, smoothstep(0., .6, g));
    return mix(c, vec3(.15, .41, 1.) * 1.05, smoothstep(.6, .97, g));
  }`;

/* ---------- 1783: Michell's dark star ---------- */
function michell() {
  const g = new THREE.Group();
  const R = 3.6;
  const uNow = { value:0 };
  // Michell's hypothetical star: rotating photosphere fading to a dark silhouette.
  const star = new THREE.Mesh(new THREE.SphereGeometry(R,160,96),new THREE.ShaderMaterial({
    uniforms:{uNow,uFade},
    vertexShader:`
      varying vec3 vSurface, vView, vNormal;
      void main(){
        vec4 p=modelViewMatrix*vec4(position,1.);
        vSurface=normal; vNormal=normalMatrix*normal; vView=-p.xyz;
        gl_Position=projectionMatrix*p;
      }`,
    fragmentShader:`
      varying vec3 vSurface,vView,vNormal;
      uniform float uNow,uFade;
      float hash(vec3 p){
        p=fract(p*vec3(.1031,.1030,.0973));
        p+=dot(p,p.yzx+33.33);
        return fract((p.x+p.y)*p.z);
      }
      float noise3(vec3 p){
        vec3 i=floor(p), f=fract(p);
        f=f*f*(3.-2.*f);
        vec3 d=vec3(1.,0.,0.);
        return mix(mix(mix(hash(i),hash(i+d.xyy),f.x),mix(hash(i+d.yxy),hash(i+d.xxy),f.x),f.y),
                   mix(mix(hash(i+d.yyx),hash(i+d.xyx),f.x),mix(hash(i+d.yxx),hash(i+d.xxx),f.x),f.y),f.z);
      }
      float turbulence(vec3 p) {
        float a=.5, s=0.;
        for(int i=0;i<5;i++){s+=a*noise3(p);p=p.yzx*2.08+5.;a*=.5;}
        return s;
      }
      void main(){
        vec3 n=normalize(vNormal);
        float edge=1.-abs(dot(n,normalize(vView)));
        vec3 p=normalize(vSurface);
        float time=uNow*.21;
        float eddy=turbulence(p*5.+vec3(time,-time,0.));
        float flow=turbulence(p*21.+3.6*eddy+vec3(0.,0.,time));
        float filaments=turbulence(p*67.+flow*4.);
        float hot=pow(max(.01,flow+.5*filaments),4.)*(.25+eddy);
        float light=.18+.82*pow(.5+.5*dot(n,normalize(vec3(-.74,.65,.1))),2.);
        vec3 gas=mix(vec3(.69,.055,.008),vec3(1.,.52,.11),smoothstep(.18,1.3,hot));
        float dark=smoothstep(.8,6.,uNow);
        float heat=mix(.39,.004,dark)+2.8*pow(edge,1.6+dark*1.25);
        vec3 color=gas*light*(hot*heat+1.9*pow(edge,7.));
        gl_FragColor=vec4(color*uFade,1.);
      }`
  }));
  g.add(star);
  return {
    group:g,
    update(t) {
      uNow.value = t;
      star.rotation.y = t*.08;
      return { target: [0, .6, 0], az: .3 + .035 * t, el: .2, R: 21 + 10*Math.exp(-t*.48)+1.2*Math.sin(.28*t), fov: 30, ox: .23, oy: 0 };
    },
  };
}

/* ---------- 1916: the curved space (Flamm's paraboloid) ---------- */
function fabric() {
  const g = new THREE.Group();
  const RM = 14, zf = r => 2 * Math.sqrt(Math.max(r - 1, 0));
  const uK = { value: 0 }, uR = { value: RM };
  const ZF = `float zf(float r) { return 2. * sqrt(max(r - 1., 0.)); }`;
  const sheet = glow(`
    uniform float uK, uR; varying float vR; ${ZF}
    void main() { float r = length(position.xz); vR = r; gl_Position = projectionMatrix * modelViewMatrix * vec4(position.x, uK * (zf(r) - zf(uR)), position.z, 1.); }`, `
    uniform float uFade, uK, uR; varying float vR; ${PAL}
    void main() {
      if (vR < 1.) discard;
      float gg = sqrt(1. - 1. / vR);
      vec3 c = mix(vec3(.15, .41, 1.), palette(gg), uK);
      float a = mix(.085, .75, (1. - gg) * uK) * (1. - smoothstep(uR * .55, uR * .98, vR)) * uFade;
      gl_FragColor = vec4(c, a);
    }`, { uK, uR });
  g.add(lines(lattice(RM, .35, .04), sheet));
  // the horizon and the photon sphere, as rings on the sheet
  const ring = (r, col, a) => {
    const n = 512, p = new Float32Array(n * 3), idx = new Uint32Array(n * 2);
    for (let i = 0; i < n; i++) { p[3 * i] = r * Math.cos(i / n * 2 * Math.PI); p[3 * i + 2] = r * Math.sin(i / n * 2 * Math.PI); idx[2 * i] = i; idx[2 * i + 1] = (i + 1) % n; }
    const m = glow(`void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      `uniform float uFade, uA; uniform vec3 uC; void main() { gl_FragColor = vec4(uC, uA * uFade); }`, { uA: { value: 0 }, uC: { value: new THREE.Vector3(...col) } });
    const l = lines(geometry({ position: [p, 3] }, idx), m); l.userData = { r, a };
    g.add(l); return l;
  };
  const rings = [ring(1.003, [1, .5, .15].map(x => x * 5), 1), ring(1.5, [1, .7, .35].map(x => x * 2), .5)];
  // matter spiralling down the throat: relativistic orbits (proper time) with too little spin to stay up
  const N = 680, K = 30, D = .3, SP = 8, GM = .5;
  const st = new Float32Array(N * 5), hist = new Float32Array(N * K * 2), c0 = new Int32Array(N);   // c0: sample count when the particle appeared
  const tp = new Float32Array(N * K * 2 * 3), ta = new Float32Array(N * K * 2), tg = new Float32Array(N * K * 2);
  const tgeo = geometry({ position: [tp, 3], aA: [ta, 1], aG: [tg, 1] });
  const tmat = glow(`
    attribute float aA, aG; varying float vA, vG;
    void main() { vA = aA; vG = aG; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`, `
    uniform float uFade; varying float vA, vG; ${PAL}
    void main() { gl_FragColor = vec4(palette(vG) * 1.6, vA * (.12 + .88 * (1. - vG)) * uFade); }`);
  const trails=lines(tgeo,tmat); g.add(trails);
  let rand = rng(1916), simT = 0, nextS = 0, ns = 0;
  function spawn(i) {
    const r = 8 + 5 * rand(), th = rand() * Math.PI * 2, L = .55 + 1.1 * rand();
    st[5 * i] = r * Math.cos(th); st[5 * i + 1] = r * Math.sin(th);
    st[5 * i + 2] = (-Math.sin(th) * L / r) - Math.cos(th) * (.04 + .1 * rand()); st[5 * i + 3] = (Math.cos(th) * L / r) - Math.sin(th) * (.04 + .1 * rand());
    st[5 * i + 4] = L * L; c0[i] = ns;
  }
  function step(h) {
    for (let i = 0; i < N; i++) {
      let x = st[5 * i], y = st[5 * i + 1], vx = st[5 * i + 2], vy = st[5 * i + 3];
      const L2 = st[5 * i + 4];
      let left = h;
      while (left > 0) {
        const r = Math.hypot(x, y), dd = Math.min(left, Math.max(.004, .05 * r * Math.sqrt(r)));
        const k = -GM / (r * r * r) * (1 + 3 * L2 / (r * r));
        vx += k * x * dd; vy += k * y * dd; x += vx * dd; y += vy * dd; left -= dd;
        if (r < 1.01) break;
      }
      st[5 * i] = x; st[5 * i + 1] = y; st[5 * i + 2] = vx; st[5 * i + 3] = vy;
      if (Math.hypot(x, y) < 1.01) spawn(i);
    }
  }
  const surf = r => uK.value * (zf(r) - zf(RM)) + .05;
  return {
    group: g,
    enter() { rand = rng(1916); ns = 0; for (let i = 0; i < N; i++) spawn(i); simT = 0; nextS = 0; uK.value = 0; },
    update(t, dt) {
      uK.value = smooth(.5, 4.8, t);
      for (const l of rings) { l.position.y = uK.value * (zf(l.userData.r) - zf(RM)) + .02; l.material.uniforms.uA.value = l.userData.a * smooth(2.5, 5, t); }
      const on = smooth(3.2, 6, t);
      if (on > 0) {
        step(dt * SP); simT += dt * SP;
        if (simT >= nextS) {                                      // keep a trail sample every D of proper time
          nextS = simT + D;
          const s = ns % K;
          for (let i = 0; i < N; i++) { hist[(i * K + s) * 2] = st[5 * i]; hist[(i * K + s) * 2 + 1] = st[5 * i + 1]; }
          ns++;
        }
      }
      trails.visible = on>0;
      let v = 0;
      for (let i = 0; on>0 && i < N; i++) {
        const n = Math.min(ns - c0[i], K);
        let px = st[5 * i], py = st[5 * i + 1], r1 = Math.hypot(px,py);
        for (let j = 0; j < K; j++) {
          let qx = px, qy = py, a = 0;
          if (j < n) { const s = (ns - 1 - j) % K; qx = hist[(i * K + s) * 2]; qy = hist[(i * K + s) * 2 + 1]; a = on * Math.pow(1 - j / K, 2) * .55; }
          const r2 = Math.hypot(qx, qy);
          tp[3 * v] = px; tp[3 * v + 1] = surf(r1); tp[3 * v + 2] = py; ta[v] = a; tg[v] = Math.sqrt(Math.max(0, 1 - 1 / r1)); v++;
          tp[3 * v] = qx; tp[3 * v + 1] = surf(r2); tp[3 * v + 2] = qy; ta[v] = a * (1 - 1 / K); tg[v] = Math.sqrt(Math.max(0, 1 - 1 / r2)); v++;
          px = qx; py = qy; r1 = r2;
        }
      }
      if (on>0) tgeo.attributes.position.needsUpdate = tgeo.attributes.aA.needsUpdate = tgeo.attributes.aG.needsUpdate = true;
      return { target: [0, -3.4, 0], az: .5 + .03 * t, el: .39 + .12*Math.cos(.26*t), R: 26 + 6*Math.exp(-t*.6), fov: 34, ox: -.22, oy: -.02 };
    },
  };
}

/* ---------- 1979: light rays around the hole ---------- */
// one ray of the beam, coming from x = -X0 with impact parameter b, in its own plane (Binet + RK4, step in angle).
// t is the coordinate time of a far observer: dt^2 = dr^2/f^2 + r^2 dphi^2/f, f = 1 - 1/r
function ray(b, X0 = 34, rEnd = 36) {
  let r = Math.hypot(X0, b), phi = Math.atan2(b, -X0), u = 1 / r, w = Math.cos(phi) / b, t = 0;
  const P = [-X0, b], T = [0];
  const F = (u, w) => [w, -u + 1.5 * u * u];
  for (let k = 0; k < 60000; k++) {
    const h = -Math.min(.03, Math.max(.004, .25 * u));
    const k1 = F(u, w), k2 = F(u + h / 2 * k1[0], w + h / 2 * k1[1]), k3 = F(u + h / 2 * k2[0], w + h / 2 * k2[1]), k4 = F(u + h * k3[0], w + h * k3[1]);
    u += h / 6 * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]); w += h / 6 * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]); phi += h;
    const cap = u >= 1 / 1.004, r2 = cap ? 1.004 : 1 / u;
    const rm = (r + r2) / 2, f = 1 - 1 / rm, dr = r2 - r;
    t += Math.sqrt(dr * dr / (f * f) + rm * rm * h * h / f);
    P.push(r2 * Math.cos(phi), r2 * Math.sin(phi)); T.push(t); r = r2;
    if (cap || (u < 1 / rEnd && w > 0)) break;
  }
  return { P, T, captured: r < 1.01 };
}
function geodesics() {
  const g = new THREE.Group();
  const BC = 1.5 * Math.sqrt(3);
  // the main fan: one plane through the hole, impact parameters on both sides, crowded towards the critical
  // value where the light winds around the photon sphere before leaving
  const fan = [];
  for (let b = .06; b < 11; b += .23) fan.push(b);
  for (let k = 1; k <= 8; k++) fan.push(BC - Math.pow(10, -k * .75), BC + Math.pow(10, -k * .75));
  const paths = new Map();
  const rayOf = b => paths.get(b) || paths.set(b, ray(b)).get(b);
  const set = [];
  for (const b of fan) for (const al of [Math.PI / 2, -Math.PI / 2]) set.push({ b, al, w: Math.abs(b - BC) < .05 ? .4 : 1 });   // the winding rays leave in every direction: kept discreet
  let nv = 0, ns = 0;
  for (const s of set) { const n = rayOf(s.b).T.length; nv += n; ns += n - 1; }
  const pos = new Float32Array(nv * 3), at = new Float32Array(nv), col = new Float32Array(nv * 3), aw = new Float32Array(nv), idx = new Uint32Array(ns * 2);
  let v = 0, e = 0;
  for (const s of set) {
    const r = rayOf(s.b);
    const c = r.captured ? new THREE.Color().setRGB(1, .18 + .32 * s.b / BC, .04 + .1 * s.b / BC)
      : new THREE.Color().setRGB(.42, .6, 1).lerp(new THREE.Color().setRGB(1, .8, .5), Math.exp(-(s.b - BC) * 1.2));
    const ca = Math.cos(s.al), sa = Math.sin(s.al);
    for (let j = 0; j < r.T.length; j++) {
      pos[3 * v] = r.P[2 * j]; pos[3 * v + 1] = r.P[2 * j + 1] * ca; pos[3 * v + 2] = r.P[2 * j + 1] * sa;
      at[v] = r.T[j]; col[3 * v] = c.r; col[3 * v + 1] = c.g; col[3 * v + 2] = c.b; aw[v] = s.w;
      if (j) { idx[e++] = v - 1; idx[e++] = v; }
      v++;
    }
  }
  const uFront = { value: 0 };
  const mat = glow(`
    attribute float aT, aW; attribute vec3 aC; varying float vT, vR, vW; varying vec3 vC;
    void main() { vT = aT; vC = aC; vW = aW; vR = length(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`, `
    uniform float uFade, uFront; varying float vT, vR, vW; varying vec3 vC;
    void main() {
      float d = uFront - vT;
      if (d < 0.) discard;
      float lead = exp(-d * 1.1), pulse = exp(-mod(d, 16.) * .8);
      float a = (.048 + .55 * lead + .23 * pulse) * vW * (1. + .8 / (vR * vR)) * (1. - smoothstep(24., 34., vR)) * uFade;
      gl_FragColor = vec4(vC * (1. + 1.6 * lead), a);
    }`, { uFront });
  g.add(lines(geometry({ position: [pos, 3], aT: [at, 1], aC: [col, 3], aW: [aw, 1] }, idx), mat), hole(1, [1, .55, .2], 5));
  return {
    group: g,
    update(t) {
      uFront.value = 29 + 9 * t;
      return { target: [3, 0, 0], az: -.12 + .22 * Math.sin(t * .06), el: .84 + .24*Math.sin(.28*t), R: 34, fov: 32, ox: .2, oy: 0 };
    },
  };
}

/* ---------- LIGO: two holes merging, the waves on space ---------- */
function waves() {
  const g = new THREE.Group();
  const C = 6.9, CW = 7;                                         // chirp constant, wave speed on screen
  const ph = t => t < 0 ? -C * Math.pow(-t, .625) : 0;           // orbital phase, merger at t = 0
  const om = t => .625 * C * Math.pow(Math.max(-t, .045), -.375);
  const u = { uT: { value: -9 }, uC: { value: CW }, uP1: { value: new THREE.Vector2() }, uP2: { value: new THREE.Vector2() }, uM: { value: 0 }, uLoop: { value: 1 } };
  const mat = glow(`
    uniform float uT, uC, uM; uniform vec2 uP1, uP2; varying float vH, vR;
    const float C = ${C.toFixed(2)};
    float ph(float t) { return t < 0. ? -C * pow(-t, .625) : 0.; }
    float om(float t) { return .625 * C * pow(max(-t, .045), -.375); }
    float strain(float a, float tr) {
      if (tr < 0.) return pow(om(tr), .667) * cos(2. * (a - ph(tr)));
      float w = om(0.);
      return pow(w, .667) * exp(-tr / .4) * cos(2. * a - 2.6 * w * tr);   // ringdown of the remnant
    }
    void main() {
      vec2 q = position.xz; float r = length(q), a = atan(q.y, q.x);
      float h = strain(a, uT - r / uC) * smoothstep(1.5, 6., r) / sqrt(1. + .1 * r) * .45;
      float dent = -(1. - uM) * (1.25 / sqrt(dot(q - uP1, q - uP1) + .7) + 1.1 / sqrt(dot(q - uP2, q - uP2) + .7)) - uM * 2. / sqrt(r * r + .8);
      vH = h; vR = r;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(q.x, h + dent, q.y, 1.);
    }`, `
    uniform float uFade, uLoop, uT; varying float vH, vR;
    void main() {
      vec3 c = mix(vec3(.05, .26, 1.), vec3(1., .35, .08), smoothstep(-.5, .5, vH));
      float a = (.025 + .28 * min(abs(vH), 1.2)) * (1. - smoothstep(26., 56., vR)) * uFade * uLoop;
      float crest=exp(-pow(abs(vR-uT*7.)/1.3,2.))*exp(-abs(uT)*.85);
      gl_FragColor=vec4(c*1.5+vec3(1.,.77,.5)*crest*2.,a+crest*.33*uFade);
    }`, u);
  g.add(lines(lattice(56, .7, .1), mat));
  // One continuous surface for both shadows. Its distance field develops a neck
  // on contact, then relaxes into a single, damped quadrupole.
  const pair = new THREE.Mesh(new THREE.PlaneGeometry(13,13), new THREE.ShaderMaterial({
    uniforms:{...u,uFade},
    vertexShader:`
      uniform vec2 uP1,uP2;
      varying vec2 vPoint, vOne, vTwo;
      void main(){
        vec4 center=modelViewMatrix*vec4(0.,-1.,0.,1.);
        vPoint=position.xy;
        vOne=(mat3(modelViewMatrix)*vec3(uP1.x,0.,uP1.y)).xy;
        vTwo=(mat3(modelViewMatrix)*vec3(uP2.x,0.,uP2.y)).xy;
        gl_Position=projectionMatrix*(center+vec4(position.xy,0.,0.));
      }`,
    fragmentShader:`
      uniform float uT,uM,uLoop,uFade;
      varying vec2 vPoint,vOne,vTwo;
      void main(){
        float d1=length(vPoint-vOne)-.91;
        float d2=length(vPoint-vTwo)-.82;
        float k=.035+.48*smoothstep(-.45,.22,uT);
        float h=clamp(.5+.5*(d2-d1)/k,0.,1.);
        float joined=mix(d2,d1,h)-k*h*(1.-h);
        float age=max(uT,0.);
        float wobble=.165*sin(13.*age)*exp(-age*2.7);
        float remnant=length(vPoint*vec2(1.+wobble,1.-wobble))-1.29;
        float d=mix(joined,remnant,uM);
        if(d>0.)discard;
        vec3 color=mix(mix(vec3(.27,.53,1.),vec3(1.,.46,.11),h),vec3(1.,.64,.31),uM);
        float rim=exp(d*16.)*.22 + exp(d*39.)*2.35;
        gl_FragColor=vec4(color*rim*uFade*uLoop*(1.+2.*exp(-abs(uT)*5.)),1.);
      }`
  }));
  g.add(pair);
  let tc = 3;                                                    // merger 3 s after the slide starts, with the LIGO trace
  return {
    group: g,
    enter() { tc = 3; },
    update(t) {
      const T = ((t - tc + 8) % 14 + 14) % 14 - 8;               // 8 s of inspiral, the merger, 6 s of ringing
      u.uT.value = T; u.uLoop.value = smooth(-8, -7.4, T) * (1 - smooth(5.4, 6, T));
      u.uM.value = smooth(.05, .86, T);
      const a = (1.72 + 4.28 * Math.pow(Math.max(0,-T/8),.54)) * (1-smooth(-.22,.95,T));
      const p = ph(Math.min(T,-.12)) + om(-.12)*.18*(1-Math.exp(-Math.max(0,T+.12)/.18));
      const c = Math.cos(p), s = Math.sin(p), m1 = 36 / 65, m2 = 29 / 65;
      u.uP1.value.set(a * m2 * c, a * m2 * s); u.uP2.value.set(-a * m1 * c, -a * m1 * s);
      const approach = Math.exp(-.42*T*T);
      return { target:[0,-1,0], az:.14+.08*Math.sin(.8*T), el:.78+.24*approach,
        R:24-6*approach, fov:40, ox:.265, oy:.26 };
    },
    restart(now) { tc = (now - this.t0) / 1000 + 2.6; },   // J replays the LIGO trace at once: its peak comes 2.6 s later
  };
}

/* ---------- tides: stars stretched into spaghetti ---------- */
// two stars at a time. Each one falls in whole (its own gravity holds it) until the tide wins at r = 6; from there
// every piece follows its own orbit: the spread in energy and angular momentum draws it into a filament that
// winds around the hole, part of it swallowed, reddening and fading near the horizon, the rest flung away
function tidal() {
  const g = new THREE.Group();
  const G = 2, NG = 2000, N = G * NG, K = 54, D = .16, SP = 9, GM = .5, RS = .6, RT = 6, LC = 2.045, CYCLE = 12;
  const x = new Float32Array(N * 3), vel = new Float32Array(N * 3), L2 = new Float32Array(N), live = new Uint8Array(N), off = new Float32Array(N * 3);
  const com = [0, 1].map(() => ({ x: new THREE.Vector3(), v: new THREE.Vector3(), free: true }));
  const pos = new Float32Array(N * K * 3), aSlot = new Float32Array(N * K), aGrp = new Float32Array(N * K), aLive = new Float32Array(N * K);
  for (let i = 0; i < N; i++) for (let j = 0; j < K; j++) { aSlot[i * K + j] = j; aGrp[i * K + j] = Math.floor(i / NG); }
  const idx = new Uint32Array(N * (K - 1) * 2);
  const geo = geometry({ position: [pos, 3], aSlot: [aSlot, 1], aGrp: [aGrp, 1], aLive: [aLive, 1] }, idx);
  const uHead = { value: 0 }, uB = { value: [0, 0] };
  const mat = glow(`
    attribute float aSlot, aGrp, aLive; uniform float uHead, uB[2]; varying float vA, vR;
    void main() {
      float age = mod(uHead - aSlot + ${K}., ${K}.);
      vA = pow(1. - age / ${K}., 3.2) * aLive * (aGrp < .5 ? uB[0] : uB[1]); vR = length(position);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
    }`, `
    uniform float uFade; varying float vA, vR; ${PAL}
    void main() {
      float gg = sqrt(max(0., 1. - 1. / vR));                     // light from near the horizon arrives redder and fainter
      gl_FragColor = vec4(mix(vec3(1.7,.36,.065),vec3(.24,.56,1.45),smoothstep(2.,5.,vR)), vA * gg * (1. - smoothstep(14., 32., vR)) * uFade);
    }`, { uHead, uB });
  g.add(lines(geo, mat), hole(1, [1, .5, .18], 4));
  // Compact stellar core. The very same particles follow the relativistic trajectories
  // once the star disrupts, so the bright core resolves into individual hot knots.
  const grains=geometry({position:[x,3],alive:[new Float32Array(N),1]});
  const knots=new THREE.Points(grains,glow(`
    attribute float alive;
    varying float visible, distanceFromHole;
    void main(){
      visible=alive;
      distanceFromHole=length(position);
      gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      gl_PointSize=3.5;
    }`,`
    varying float visible,distanceFromHole;
    uniform float uFade;
    void main(){
      vec2 p=gl_PointCoord-.5;
      float intensity=.24*exp(-dot(p,p)*14.)*visible*uFade;
      vec3 color=mix(vec3(1.,.34,.08),vec3(.62,.84,1.5),smoothstep(2.,5.,distanceFromHole));
      gl_FragColor=vec4(color,intensity);
    }`));
  knots.frustumCulled=false;
  g.add(knots);
  let head = 0, simT = 0, nextS = 0, rand = rng(42);
  const born = [0, 0];
  function indices() {                                           // every segment of every trail, except the one closing the ring
    let e = 0;
    for (let i = 0; i < N; i++) for (let j = 0; j < K; j++) { if (j === head) continue; idx[e++] = i * K + j; idx[e++] = i * K + (j + 1) % K; }
    geo.index.needsUpdate = true;
  }
  function star(gi, angle) {
    // parabolic orbit (E = 1) with angular momentum LC, just above capture (2): the pieces whirl around the hole
    const tilt = (rand() - .5) * .6, r0 = 9.5;
    const n = new THREE.Vector3(Math.sin(tilt), Math.cos(tilt), 0), e1 = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle)).projectOnPlane(n).normalize(), e2 = new THREE.Vector3().crossVectors(n, e1);
    const v2 = 2 * GM / r0, vt = LC / r0, vr = -Math.sqrt(v2 - vt * vt);
    const s = com[gi];
    s.x.copy(e1).multiplyScalar(r0); s.v.copy(e1).multiplyScalar(vr).addScaledVector(e2, vt); s.free = false;
    const p = new THREE.Vector3();
    for (let i = gi * NG; i < (gi + 1) * NG; i++) {
      do p.set(rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1); while (p.lengthSq() > 1);
      p.multiplyScalar(RS); off.set([p.x, p.y, p.z], 3 * i);
      p.add(s.x); x.set([p.x, p.y, p.z], 3 * i); live[i] = 1;
      for (let j = 0; j < K; j++) { const o = i * K + j; pos.set([p.x, p.y, p.z], 3 * o); aLive[o] = 1; }
    }
    geo.attributes.aLive.needsUpdate = true;
  }
  // the star as a whole, until the tide takes it apart: then each piece keeps the velocity it had
  const l = new THREE.Vector3(), q = new THREE.Vector3();
  function carry(gi, h) {
    const s = com[gi];
    let left = h;
    while (left > 0) {
      const r = s.x.length(), dd = Math.min(left, .02 * r * Math.sqrt(r)), l2 = l.crossVectors(s.x, s.v).lengthSq();
      s.v.addScaledVector(s.x, -GM / (r * r * r) * (1 + 3 * l2 / (r * r)) * dd); s.x.addScaledVector(s.v, dd); left -= dd;
    }
    for (let i = gi * NG; i < (gi + 1) * NG; i++) {
      x[3 * i] = s.x.x + off[3 * i]; x[3 * i + 1] = s.x.y + off[3 * i + 1]; x[3 * i + 2] = s.x.z + off[3 * i + 2];
      vel[3 * i] = s.v.x; vel[3 * i + 1] = s.v.y; vel[3 * i + 2] = s.v.z;
    }
    if (s.x.length() < RT) {
      s.free = true;
      for (let i = gi * NG; i < (gi + 1) * NG; i++) L2[i] = l.crossVectors(q.fromArray(x, 3 * i), s.v).lengthSq();
    }
  }
  function step(h) {
    let dead = false;
    for (let i = 0; i < N; i++) {
      if (!live[i]) continue;
      if (!com[Math.floor(i / NG)].free) continue;
      let px = x[3 * i], py = x[3 * i + 1], pz = x[3 * i + 2], vx = vel[3 * i], vy = vel[3 * i + 1], vz = vel[3 * i + 2], left = h;
      const l2 = L2[i];
      while (left > 0) {
        const r = Math.sqrt(px * px + py * py + pz * pz), dd = Math.min(left, Math.max(.002, .03 * r * Math.sqrt(r)));
        const k = -GM / (r * r * r) * (1 + 3 * l2 / (r * r)) * dd;
        vx += k * px; vy += k * py; vz += k * pz; px += vx * dd; py += vy * dd; pz += vz * dd; left -= dd;
        if (r < 1.003 || r > 60) { live[i] = 0; dead = true; for (let j = 0; j < K; j++) aLive[i * K + j] = 0; break; }
      }
      x[3 * i] = px; x[3 * i + 1] = py; x[3 * i + 2] = pz; vel[3 * i] = vx; vel[3 * i + 1] = vy; vel[3 * i + 2] = vz;
    }
    if (dead) geo.attributes.aLive.needsUpdate = true;
  }
  // a compact star stays soft: each particle brightens as its star spreads, so the total light stays even
  function spread(gi) {
    let n = 0, cx = 0, cy = 0, cz = 0, s = 0;
    for (let i = gi * NG; i < (gi + 1) * NG; i += 7) if (live[i]) { n++; cx += x[3 * i]; cy += x[3 * i + 1]; cz += x[3 * i + 2]; }
    if (!n) return 0;
    cx /= n; cy /= n; cz /= n;
    for (let i = gi * NG; i < (gi + 1) * NG; i += 7) if (live[i]) s += (x[3 * i] - cx) ** 2 + (x[3 * i + 1] - cy) ** 2 + (x[3 * i + 2] - cz) ** 2;
    return Math.sqrt(s / n);
  }
  return {
    group: g,
    enter() {
      rand = rng(42);
      x.fill(0); live.fill(0); aLive.fill(0);
      star(0, 1.48); born[0] = 0; born[1] = -CYCLE / 2; com[1].free = true;
      head = 0; simT = 0; nextS = D; indices();
    },
    update(t, dt) {
      for (let gi = 0; gi < G; gi++) if (t - born[gi] >= CYCLE) { born[gi] += CYCLE; star(gi, 1.48 - .095*born[gi] + gi*.22); }
      for (let gi = 0; gi < G; gi++) if (!com[gi].free) carry(gi, dt * SP);
      step(dt * SP); simT += dt * SP;
      if (simT >= nextS) { nextS = simT + D; head = (head + 1) % K; indices(); }
      uHead.value = head;
      for (let gi = 0; gi < G; gi++) uB.value[gi] = .096 * Math.min(1, Math.max(.075, (spread(gi) / 3) ** 2));
      // Avoid creating 4000 short-lived subarrays every frame.
      for (let i = 0; i < N; i++) if (live[i]) {
        const src=3*i, dst=3*(i*K+head);
        pos[dst]=x[src]; pos[dst+1]=x[src+1]; pos[dst+2]=x[src+2];
      }
      geo.attributes.position.needsUpdate = true;
      grains.attributes.alive.array.set(live);
      grains.attributes.alive.needsUpdate=grains.attributes.position.needsUpdate=true;
      // Push in as the stream wraps around the hole, then widen for the next passage.
      const tide = .5-.5*Math.cos(t*2*Math.PI/6);
      return { target:[0,0,0], az:.48+.095*t, el:.86+.35*tide,
        R:33-15*tide, fov:34, ox:.23, oy:.02 };
    },
  };
}

/* ---------- running it ---------- */
const MAKERS = { michell, fabric, geodesics, waves, tidal };
const built = {};
const get = name => {
  if (!built[name]) { const s = built[name] = MAKERS[name](); s.group.visible = false; root.add(s.group); }
  return built[name];
};
let cur = null, curName = null, want = null, visible = false, raf = 0, last = 0, stopAt = 0;
function swap(now) {
  if (cur) cur.group.visible = false;
  cur = get(want); curName = want; want = null;
  bloom.strength = curName==='tidal' ? .29 : curName==='waves' ? .42 : .7;
  cur.group.visible = true; cur.t0 = now;
  cur.enter?.(now / 1000);
}
function frame(now) {
  raf = requestAnimationFrame(frame);
  if(visible && !want) budget.sample(now-last);
  const dt = Math.min(.05, Math.max(0, (now - last) / 1000)); last = now;
  if (want) {
    uFade.value = cur ? Math.max(0, uFade.value - dt / .45) : 0;
    if (uFade.value === 0) swap(now);
  } else uFade.value = Math.min(1, uFade.value + dt / 1.2);
  if (!cur) return;
  resize();
  aim(cur.update((now - cur.t0) / 1000, dt, now / 1000));
  composer.render(dt);
  if (!visible && now > stopAt) { cancelAnimationFrame(raf); raf = 0; }
}
export const ST = {
  show(name) {
    if (!MAKERS[name]) return;
    if (visible && name===curName) want=null;
    if (!visible) budget.reset();
    if (!visible || name !== curName) { want = name; if (!visible) uFade.value = 0, cur && (cur.group.visible = false), cur = null; }
    visible = true;
    canvas.classList.add('on');
    if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
  },
  hide() {
    if (!visible) return;
    visible = false;
    canvas.classList.remove('on');
    stopAt = performance.now() + 1400;
  },
  restart() { if (cur?.restart) cur.restart(performance.now()); },
  suspend() { visible=false; cancelAnimationFrame(raf); raf=0; canvas.classList.remove('on'); },
};
document.addEventListener('visibilitychange',()=>{last=performance.now(); budget.reset();});
window.ST=ST;
