// 2D visualisations made from real numbers: the orbit of S2 around Sgr A*, the GW150914 signal, and clocks.
(() => {
  const $ = id => document.getElementById(id);
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  function hidpi(c) { const r = (navigator.deviceMemory||8)<=4 && innerHeight*devicePixelRatio<1080 ? 1 : 2, w = c.width, h = c.height; c.width = w * r; c.height = h * r; c.style.width = w + 'px'; c.style.height = h + 'px'; const g = c.getContext('2d'); g.scale(r, r); return { g, w, h }; }

  /* ---------- S2 around Sgr A* (Gillessen et al. 2017 orbital elements) ---------- */
  // a = 0.1255", e = 0.884, i = 134.18°, Ω = 226.94°, ω = 65.51°, P = 16.0 yr, pericentre 2018.38, R0 = 8.12 kpc, M = 4.3e6 Msun
  const S2 = { a: .1255, e: .884, i: 134.18, O: 226.94, w: 65.51, P: 16.0, tp: 2018.38, R0: 8120 };
  const AU = 1.496e11, GM = 4.3e6 * 1.32712e20;
  const aAU = S2.a * S2.R0;                                     // arcsec × parsec = AU
  function s2pos(year) {
    const M = 2 * Math.PI * ((((year - S2.tp) / S2.P) % 1) + 1) % (2 * Math.PI);
    let E = M; for (let k = 0; k < 30; k++) E -= (E - S2.e * Math.sin(E) - M) / (1 - S2.e * Math.cos(E));
    const nu = 2 * Math.atan2(Math.sqrt(1 + S2.e) * Math.sin(E / 2), Math.sqrt(1 - S2.e) * Math.cos(E / 2));
    const r = aAU * (1 - S2.e * Math.cos(E));
    const d = Math.PI / 180, w = S2.w * d, O = S2.O * d, i = S2.i * d, u = w + nu;
    // sky plane: x = east (Δα), y = north (Δδ)
    const X = r * (Math.cos(O) * Math.cos(u) - Math.sin(O) * Math.sin(u) * Math.cos(i));
    const Y = r * (Math.sin(O) * Math.cos(u) + Math.cos(O) * Math.sin(u) * Math.cos(i));
    const v = Math.sqrt(GM * (2 / (r * AU) - 1 / (aAU * AU))) / 1000;   // km/s, vis-viva
    return { x: Y, y: X, r, v };                                  // on screen: north up, east left
  }
  // Static projection grid and distance scale, drawn once per visit.
  function orbitPlate(w,h,cx,cy,k,ratio) {
    const plate=document.createElement('canvas');
    plate.width=w*ratio; plate.height=h*ratio;
    const g=plate.getContext('2d');
    g.scale(ratio,ratio);
    const haze=g.createRadialGradient(cx,cy,0,cx,cy,870);
    haze.addColorStop(0,'#2c1a14'); haze.addColorStop(.3,'#0b1425'); haze.addColorStop(1,'#01020a00');
    g.fillStyle=haze; g.fillRect(0,0,w,h);
    for(let i=1;i<1700;i++){
      const x=w*((i*0.61803398875)%1), y=h*((i*i*.315539)%1);
      const r=.4+1.5*Math.pow((i*.7309)%1,8);
      g.fillStyle=i%6?'#b4d7ff70':'#ffdba497';
      g.beginPath(); g.arc(x,y,r,0,7); g.fill();
    }
    g.strokeStyle='#94c2ff30'; g.lineWidth=1;
    g.setLineDash([3,8]);
    for(let i=1;i<10;i++){
      g.beginPath(); g.arc(cx,cy,i*k*250,0,7); g.stroke();
    }
    g.setLineDash([]);
    g.font='500 18px "IBM Plex Mono"';
    g.fillStyle='#bad0e4'; g.fillText('250 UA',w-310,217);
    g.fillRect(w-310,232,k*250,2);
    g.fillStyle='#ffbe78'; g.fillText('Sgr A*',cx+31,cy+6);
    g.shadowColor='#ff6b0f'; g.shadowBlur=28;
    g.strokeStyle='#ffc674'; g.lineWidth=2;
    g.beginPath(); g.arc(cx,cy,14,0,7); g.fillStyle='#000'; g.fill(); g.stroke();
    // This orbit is independent of the current epoch. Rasterize it only once.
    g.shadowBlur=0; g.shadowColor='transparent';
    g.strokeStyle='rgba(242,242,240,.52)'; g.lineWidth=1.8; g.beginPath();
    for(let t=0;t<=16;t+=.02){
      const q=s2pos(S2.tp+t);
      t ? g.lineTo(cx-q.x*k,cy-q.y*k) : g.moveTo(cx-q.x*k,cy-q.y*k);
    }
    g.stroke();
    return plate;
  }
  let s2raf = null;
  function startS2() {
    const c = $('s2c'); if (!c) return;
    const { g, w, h } = c._h ||= hidpi(c);
    // fit the whole orbit in the canvas
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (let t = 0; t < 16; t += .05) { const q = s2pos(S2.tp + t); x0 = Math.min(x0, -q.x); x1 = Math.max(x1, -q.x); y0 = Math.min(y0, -q.y); y1 = Math.max(y1, -q.y); }
    const k = Math.min(w * .82 / (x1 - x0), h * .82 / (y1 - y0));        // px per AU
    const cx = w / 2 - (x0 + x1) / 2 * k, cy = h / 2 - (y0 + y1) / 2 * k;
    const plate=orbitPlate(w,h,cx,cy,k,c.width/w);
    let year = 2002.3, previous=performance.now(); const trail = [];
    (function frame() {
      const p = s2pos(year);
      // time runs faster when the star is slow, so the pericentre passage is watchable
      const now=performance.now();
      year += Math.min(.05,(now-previous)/1000) * .5 * Math.min(4, Math.max(.06, 2600 / p.v));
      previous=now;
      if (year > 2018.38 + 16) { year -= 16; trail.length = 0; }
      trail.push([cx - p.x * k, cy - p.y * k]); if (trail.length > 900) trail.shift();
      g.clearRect(0, 0, w, h);
      g.drawImage(plate,0,0,w,h);
      // trail
      for (let n = 1; n < trail.length; n++) { g.strokeStyle = `rgba(255,182,72,${n / trail.length * .9})`; g.lineWidth = 3.5; g.beginPath(); g.moveTo(...trail[n - 1]); g.lineTo(...trail[n]); g.stroke(); }
      // the star
      const [sx, sy] = trail[trail.length - 1];
      const grd = g.createRadialGradient(sx, sy, 0, sx, sy, 22); grd.addColorStop(0, '#fff'); grd.addColorStop(.25, 'rgba(160,200,255,.9)'); grd.addColorStop(1, 'rgba(120,170,255,0)');
      g.fillStyle = grd; g.beginPath(); g.arc(sx, sy, 22, 0, 7); g.fill();
      g.save(); g.translate(sx,sy); g.fillStyle='#b8e3ff'; g.shadowColor='#529cff'; g.shadowBlur=13;
      for(let i=0;i<4;i++){g.rotate(Math.PI/2); g.beginPath(); g.moveTo(-2,0); g.lineTo(0,42); g.lineTo(2,0); g.fill();}
      g.restore();
      $('s2year').textContent = Math.floor(year);
      $('s2v').textContent = Math.round(p.v).toLocaleString('fr-FR');
      $('s2r').textContent = Math.round(p.r).toLocaleString('fr-FR');
      s2raf = requestAnimationFrame(frame);
    })();
  }

  /* ---------- GW150914 (LIGO open data) ---------- */
  let gwTimer, gw = null, gwraf = null, audio = null;
  (window.LOAD?.gw || fetch('assets/data/gw150914.json').then(r => r.json())).then(d => gw = d, () => {});
  function startGW(play) {
    const c = $('gwc'); if (!c || !gw) return;
    const { g, w, h } = c._h ||= hidpi(c);
    const t0 = performance.now(), dur = 3200;
    const X = t => (t - gw.t[0]) / (gw.t[gw.t.length - 1] - gw.t[0]) * w;
    cancelAnimationFrame(gwraf);
    if (play) { audio ||= new Audio('assets/data/gw150914_chirp.wav'); audio.currentTime = 0; audio.play().catch(() => {}); }
    (function frame(now) {
      const u = Math.min(1, (now - t0) / dur), n = Math.floor(u * gw.t.length);
      g.clearRect(0, 0, w, h);
      g.strokeStyle = 'rgba(242,242,240,.12)'; g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
      for (const [key, col, lw] of [['L1', 'rgba(122,184,255,.85)', 1.4], ['H1', 'rgba(255,182,72,1)', 2]]) {
        g.strokeStyle = col; g.lineWidth = lw; g.beginPath();
        for (let i = 0; i < n; i++) { const x = X(gw.t[i]), y = h / 2 - gw[key][i] * h * .42; i ? g.lineTo(x, y) : g.moveTo(x, y); }
        g.stroke();
      }
      if (u < 1) gwraf = requestAnimationFrame(frame);
    })(t0);
  }

  /* ---------- clocks: one far away, one hovering at r = 1.1 Rs ---------- */
  let clk = null;
  function startClocks() {
    const t0 = performance.now(), f = Math.sqrt(1 - 1 / 1.1);
    $('ckF').textContent = f.toFixed(2).replace('.', ',');
    (function frame(now) {
      const s = (now - t0) / 1000;
      const far=s.toFixed(1).replace('.', ',');
      if ($('ckFar').textContent!==far) $('ckFar').textContent=far;
      const near=(s*f).toFixed(1).replace('.', ',');
      if ($('ckNear').textContent!==near) $('ckNear').textContent=near;
      clk = requestAnimationFrame(frame);
    })(t0);
  }

  const H = window.SLIDE_HOOKS = window.SLIDE_HOOKS || {};
  H['s-s2'] = { enter: startS2, leave() { cancelAnimationFrame(s2raf); } };
  H['s-ligo'] = { enter() { gwTimer=setTimeout(() => startGW(false),400); },
    leave() { clearTimeout(gwTimer); cancelAnimationFrame(gwraf); audio?.pause(); },
    key(e) { if (e.key === 'j' || e.key === 'J') { clearTimeout(gwTimer); startGW(true); window.Scene?.restart(); return true; } } };
  H['s-time'] = { enter: startClocks, leave() { cancelAnimationFrame(clk); } };
  const control=$('dopState').closest('button');
  function showDoppler(on) {
    control.setAttribute('aria-pressed',String(on));
    $('dopState').textContent=on?'activé':'coupé';
  }
  function toggleDoppler() { showDoppler(window.Scene.toggleDoppler()); }
  control.addEventListener('click',toggleDoppler);
  H['s-disk'] = {
    enter() { showDoppler(true); },
    key(e) {
      if(e.key==='d'||e.key==='D') { toggleDoppler(); return true; }
    }
  };
  window.GW = { play: () => startGW(true) };
})();
