// Phone mode. Decided once, from the device itself (its user agent, its pointer and its physical screen),
// never from the window size: a desktop browser, even in a narrow window, keeps the full desktop talk untouched.
// Everything below runs only on a phone. ?device=phone or ?device=desktop forces either mode.
(() => {
  const forced = new URLSearchParams(location.search).get('device');
  const ua = navigator.userAgent;
  const mobileUA = navigator.userAgentData?.mobile === true || /iPhone|iPod|Android.+Mobile|Windows Phone|IEMobile|Opera Mini/i.test(ua);
  const touchOnly = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-hover: hover)').matches;
  const smallScreen = Math.min(screen.width, screen.height) <= 600;
  const phone = forced === 'phone' || (forced !== 'desktop' && smallScreen && (mobileUA || touchOnly));
  if (!phone) return;

  const html = document.documentElement;
  html.classList.add('phone');
  const css = document.createElement('link');
  css.rel = 'stylesheet'; css.href = 'css/phone.css?v=25';
  document.head.append(css);
  const meta = document.querySelector('meta[name=viewport]');
  meta?.setAttribute('content', 'width=device-width, initial-scale=1, viewport-fit=cover');

  const portrait = () => innerHeight >= innerWidth;
  // Portrait framing for the ray-traced black hole (js/blackhole.js and js/scene.js): the picture is
  // sized on the width of the phone and lifted into the upper part of the screen, above the text.
  // offx, offy are in half stage heights, like the desktop presets; anything not listed is kept.
  const SHOTS = {
    hero:    { offx: 0,   offy: 1.02, fov: .33 },
    lens:    { offx: 0,   offy: .98, fov: .52 },
    disk:    { offx: 0,   offy: 1.0, fov: .36 },
    binary:  { offx: .08, offy: .9,  fov: .44 },
    clock:   { offx: .1,  offy: 1.0, fov: .27 },
    far:     { offx: 0,   offy: .98, fov: .40 },
    close:   { offx: 0,   offy: .78, fov: .30 },
    credits: { offx: 0,   offy: -2.7 },
    eht:     { offx: 0,   offy: 1.1, fov: .5 },
  };
  const DIVE = { offy: .78 };
  // Spacetime scenes (js/spacetime.js): same idea, in fractions of the stage.
  const ST = {
    michell:   { ox: 0, oy: .27 },
    fabric:    { ox: 0, oy: .78 },
    geodesics: { ox: 0, oy: .27 },
    waves:     { ox: 0, oy: -.26 },
    tidal:     { ox: 0, oy: .27 },
  };
  const ST_FOV = { michell: 1.0, fabric: .74, geodesics: .82, waves: 1.0, tidal: 1.0 };

  window.PHONE = {
    get portrait() { return portrait(); },
    // stage height as a fraction of the width: the desktop uses 9/16
    get k() { return portrait() ? .98 : 9 / 16; },
    shot(name, p) { return portrait() && SHOTS[name] ? { ...p, ...SHOTS[name] } : p; },
    dive(p) { return portrait() ? { ...p, ...DIVE } : p; },
    st(name, ox, oy, fov) {
      if (!portrait() || !ST[name]) return { ox, oy, fov };
      return { ...ST[name], fov: fov * ST_FOV[name] };
    },
  };

  let wasPortrait = portrait();
  const orient = () => { html.classList.toggle('portrait', portrait()); html.classList.toggle('landscape', !portrait()); };
  orient();
  addEventListener('resize', () => {
    orient();
    if (wasPortrait !== portrait()) { wasPortrait = portrait(); dispatchEvent(new Event('phone-orient')); }
  });

  const ready = () => {
    // words for fingers
    for (const el of document.querySelectorAll('#s-lens .col > .label:last-child'))
      el.textContent = 'Glissez le doigt pour tourner autour.';
    const legend = document.querySelector('#s-ligo .abs.label');
    if (legend) {
      for (const n of legend.childNodes) if (n.nodeType === 3 && /Touche J/.test(n.textContent)) n.textContent = n.textContent.replace(/\s*Touche J pour l’entendre\./, '');
      const listen = document.createElement('button');
      listen.type = 'button'; listen.className = 'listen';
      listen.innerHTML = '<i></i>Écouter le signal';
      listen.addEventListener('click', () => { window.GW?.play(); window.Scene?.restart(); });
      legend.after(listen);
    }
    // how to move through the talk, shown once on the opening
    const hint = document.createElement('div');
    hint.id = 'phoneHint';
    hint.innerHTML = '<span>Touchez pour avancer</span><span>Glissez pour revenir</span>';
    document.getElementById('s-open')?.append(hint);
    if (document.fullscreenEnabled) {
      const fs = document.createElement('button');
      fs.type = 'button'; fs.id = 'phoneFull'; fs.setAttribute('aria-label', 'Plein écran');
      fs.innerHTML = '<svg viewBox="0 0 20 20"><path d="M2 7V2h5M13 2h5v5M18 13v5h-5M7 18H2v-5"/></svg>';
      fs.addEventListener('click', e => {
        e.stopPropagation();
        document.fullscreenElement ? document.exitFullscreen() : html.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
      });
      document.body.append(fs);
    }

    // a revealed paragraph is always brought into view inside its text panel
    addEventListener('slide-step', e => setTimeout(() => e.detail.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 60));
    addEventListener('slide-enter', e => { for (const s of e.detail.querySelectorAll('.col, .sheet')) s.scrollTop = 0; });

    // swipe: left = next, right = previous. On the two slides where the finger turns the camera, only taps navigate.
    const key = k => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    let start = null;
    addEventListener('touchstart', e => {
      if (e.touches.length !== 1) { start = null; return; }
      const t = e.touches[0];
      start = { x: t.clientX, y: t.clientY, at: performance.now(), drag: !!document.querySelector('.slide.active.drag-hint') && !html.classList.contains('recorded') };
    }, { passive: true });
    addEventListener('touchend', e => {
      if (!start || start.drag) { start = null; return; }
      const t = e.changedTouches[0], dx = t.clientX - start.x, dy = t.clientY - start.y;
      if (performance.now() - start.at < 700 && Math.abs(dx) > 48 && Math.abs(dx) > 1.6 * Math.abs(dy)) key(dx < 0 ? 'ArrowRight' : 'ArrowLeft');
      start = null;
    }, { passive: true });
  };
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', ready) : ready();
})();
