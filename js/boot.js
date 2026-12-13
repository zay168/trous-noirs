// Loading screen. Nothing of the talk shows until everything it needs is really here: the sky panorama (byte
// progress), the LIGO data, the EHT images, the fonts, and the first frame of the ray tracer. The ring drawn
// here sits exactly where the shadow of the black hole will appear, so the loader turns into the hole itself.
(() => {
  const $ = id => document.getElementById(id);
  const root = document.documentElement;
  root.classList.add('booting');
  window.BOOT = true;

  // where the shadow of the opening shot will be (scene.js preset 'hero': dist 18, offx .70, offy .06, fov .31)
  const first = parseInt(location.hash.slice(1)) || 0;
  function place() {
    const H = Math.min(innerHeight, innerWidth * (window.PHONE ? window.PHONE.k : 9/16)), W = innerWidth;
    const hero = first === 0, r = 18;
    let fov = .31, ox = hero ? .70 : 0, oy = hero ? .06 : 0;
    if (window.PHONE && hero) ({ fov, offx: ox, offy: oy } = window.PHONE.shot('hero', { fov, offx: ox, offy: oy }));
    const a = Math.asin(1.5 * Math.sqrt(3) / r * Math.sqrt(1 - 1 / r));   // apparent angular radius of the shadow
    const R = Math.tan(a) / fov * H / 2;
    const ring = $('bootRing');
    if (!ring) return;                    // the loader is gone once the talk is revealed
    ring.style.left = (W / 2 + ox * H / 2 - R) + 'px';
    ring.style.top = (innerHeight / 2 - oy * H / 2 - R) + 'px';
    ring.style.width = ring.style.height = 2 * R + 'px';
    // strokes are in viewBox units (100 = the diameter): keep them at 1 and 1.5 screen pixels
    ring.style.setProperty('--px', 100 / (2 * R));
  }
  place(); addEventListener('resize', place);

  const items = [
    { k: 'sky', label: 'Voie lactée, panorama ESO', w: 50 },
    { k: 'gw', label: 'Signal GW150914, LIGO', w: 8 },
    { k: 'eht', label: 'Images Event Horizon Telescope', w: 12 },
    { k: 'font', label: 'Typographies', w: 8 },
    { k: 'gl', label: 'Géodésiques de lumière', w: 22 },
  ];
  const list = $('bootList');
  for (const it of items) {
    const li = document.createElement('li');
    li.innerHTML = `<span>${it.label}</span><i>en attente</i>`;
    list.append(li); it.el = li; it.p = 0;
  }
  const set = (k, p, txt) => {
    const it = items.find(i => i.k === k);
    it.p = Math.max(it.p, p);
    if (txt) it.el.querySelector('i').textContent = txt;
    it.el.classList.toggle('done', p >= 1);
  };
  const ok = k => set(k, 1, 'prêt');
  const fail = k => set(k, 1, 'indisponible');
  const mo = b => (b / 1048576).toFixed(1).replace('.', ',');

  // the sky: streamed, so the progress is the real number of bytes received
  async function loadSky() {
    const res = await fetch('assets/img/milkyway_glow.jpg');
    const total = +res.headers.get('content-length') || 0;
    const reader = res.body.getReader(), parts = []; let got = 0;
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      parts.push(value); got += value.length;
      if (total) set('sky', got / total * .9, `${mo(got)} / ${mo(total)} Mo`);
    }
    set('sky', .92, 'décodage');
    const bmp = await createImageBitmap(new Blob(parts, { type: 'image/jpeg' }));
    ok('sky'); return bmp;
  }
  const L = window.LOAD = {};
  const eco=new URLSearchParams(location.search).get('mode')==='eco' || !window.WebGL2RenderingContext;
  L.sky = eco ? Promise.resolve().then(()=>ok('sky')) : loadSky().catch(() => new Promise(res => { const im = new Image(); im.onload = () => { ok('sky'); res(im); }; im.onerror = () => fail('sky'); im.src = 'assets/img/milkyway_glow.jpg'; }));
  L.gw = fetch('assets/data/gw150914.json').then(r => r.json()).then(d => { ok('gw'); return d; }, e => { fail('gw'); throw e; });
  const img = src => { const im = new Image(); im.src = src; return im.decode(); };
  let ehtN = 0;
  const eht = Promise.all(['assets/img/m87.jpg', 'assets/img/sgra.jpg'].map(s => img(s).then(() => set('eht', ++ehtN / 2, `${ehtN} / 2`)))).then(() => ok('eht'), () => fail('eht'));
  set('font', .1, 'chargement');
  const fonts = Promise.all(['100 40px Archivo', '400 20px Archivo', '500 13px "IBM Plex Mono"', '400 13px "IBM Plex Mono"', 'italic 400 20px "STIX Two Text"', '400 20px "STIX Two Text"'].map(f => document.fonts.load(f))).then(() => ok('font'), () => fail('font'));
  set('gl', .05, 'compilation');
  const gl = new Promise(res => {
    window.addEventListener('renderer-overload',()=>{ok('gl');res();},{once:true});
    const go = () => { set('gl', .5, 'premier rayon'); window.BH.first.then(() => { ok('gl'); res(); }); };
    window.BH ? go() : addEventListener('scene-boot', go, { once: true });
  });

  // the loader is set in these two faces, so wait for them (briefly) before anything appears: no font swap
  Promise.race([Promise.all([document.fonts.load('500 13px "IBM Plex Mono"'), document.fonts.load('100 40px Archivo')]), new Promise(r => setTimeout(r, 1200))]).then(() => $('boot').classList.add('show'));

  // drawn progress eases towards the real one, never jumps, never goes back
  const arc = $('bootArc'), pct = $('bootPct'), C = 2 * Math.PI * 49;
  arc.style.strokeDasharray = C;
  let shown = 0, t0 = performance.now();
  (function tick(now) {
    const real = items.reduce((s, i) => s + i.w * i.p, 0) / items.reduce((s, i) => s + i.w, 0);
    // never faster than ~1.1 s for the full ring, so a fast local load still reads as a gesture, not a flash
    shown = Math.min(real, shown + (now - (tick.l || now)) / 1100, shown + (real - shown) * .12 + .002);
    tick.l = now;
    arc.style.strokeDashoffset = C * (1 - shown);
    pct.textContent = String(Math.floor(shown * 100)).padStart(3, '0');
    if (shown < .999) requestAnimationFrame(tick); else reveal();
  })(t0);

  const all = Promise.all([L.sky, L.gw.catch(() => {}), eht, fonts, gl]);
  all.then(() => items.forEach(i => i.p = 1));
  setTimeout(() => items.forEach(i => { if (i.p < 1) fail(i.k); }), 15000);      // never stay stuck on a dead file

  function reveal() {
    const boot = $('boot');
    boot.classList.add('done');                                     // the list and the number leave first
    setTimeout(() => {
      root.classList.remove('booting'); root.classList.add('revealing');   // the hole appears around the ring
      dispatchEvent(new Event('boot-reveal'));
    }, 650);
    setTimeout(() => { boot.remove(); root.classList.remove('revealing'); }, 4200);
  }
})();
