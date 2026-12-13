// Deck engine: 1920×1080 stage scaled to the window, keyboard navigation,
// fragments (.f), presenter notes (N), fullscreen (F), per-slide hooks.
(() => {
  const stage = document.getElementById('stage');
  const slides = [...stage.querySelectorAll('.slide')];
  const notesEl = document.getElementById('notes');
  const progress = document.getElementById('progress');
  window.SLIDE_HOOKS = window.SLIDE_HOOKS || {};
  let cur = -1, exitTimer = 0;
  function cancelExit() {
    if (!exitTimer) return;
    clearTimeout(exitTimer);
    exitTimer = 0;
    slides[cur].classList.remove('departing');
    window.Scene?.finale(false);
  }

  function fit() {
    const s = Math.min(innerWidth / 1920, innerHeight / 1080);
    stage.style.transform = `translate(-50%, -50%) scale(${s})`;
  }
  addEventListener('resize', fit); fit();

  // build chrome from data attributes
  slides.forEach((sl, i) => {
    if (sl.classList.contains('no-chrome')) return;
    const h = document.createElement('div');
    h.className = 'hdr';
    const voice = sl.dataset.voice ? `<span class="voice">Voice · <b>${sl.dataset.voice}</b></span>` : '<span class="voice"></span>';
    h.innerHTML = `<span class="ch">${sl.dataset.ch || ''}</span><span>${sl.dataset.sub || ''}</span>${voice}<span class="no">${String(i).padStart(2, '0')}</span>`;
    sl.prepend(h);
  });

  const frags = sl => [...sl.querySelectorAll('.f')];

  function renderNotes() {
    const sl = slides[cur];
    const n = sl.querySelector('aside.notes');
    notesEl.innerHTML = `<div class="who">${window.I18N?.lang === 'en' ? 'Slide' : 'Diapositive'} ${String(cur).padStart(2, '0')}, ${sl.dataset.voice || ''}</div>` + (n ? n.innerHTML : '<em>No notes.</em>');
  }

  function go(i, fromEnd = false) {
    i = Math.max(0, Math.min(slides.length - 1, i));
    if (i === cur) return;
    cancelExit();
    const prev = slides[cur];
    if (prev) {
      prev.classList.remove('active');
      SLIDE_HOOKS[prev.id]?.leave?.(prev);
      dispatchEvent(new CustomEvent('slide-leave', { detail: prev }));
    }
    cur = i;
    const sl = slides[cur];
    frags(sl).forEach(f => f.classList.toggle('on', fromEnd));
    sl.classList.add('active');
    hud(sl); applyScene(sl);              // default scene first, so a slide's own enter hook can override it
    SLIDE_HOOKS[sl.id]?.enter?.(sl);
    dispatchEvent(new CustomEvent('slide-enter', { detail: sl }));
    history.replaceState(null, '', '#' + cur);
    progress.style.width = (cur / (slides.length - 1) * 100) + '%';
    renderNotes();
  }

  // corner HUD + the WebGL scene behind the slides
  const $ = id => document.getElementById(id);
  function hud(sl) {
    $('hudNo').textContent = `${String(cur).padStart(2, '0')} / ${String(slides.length - 1).padStart(2, '0')}`;
    $('hudCh').textContent = [sl.dataset.ch, sl.dataset.sub].filter(Boolean).join(' · ');
    document.body.classList.toggle('on-paper', sl.classList.contains('paper'));
  }
  function applyScene(sl) {
    window.Scene?.set(sl.dataset.scene || 'dust', { x: +(sl.dataset.sx || 0), y: +(sl.dataset.sy || 0), paper: sl.classList.contains('paper') });
  }
  const first = parseInt(location.hash.slice(1)) || 0;
  window.addEventListener('scene-boot', () => applyScene(slides[cur < 0 ? first : cur]));   // camera in place before the reveal

  function next() {
    if (exitTimer) return;
    // Keep the dive as the transition to the references. No dedicated credit step.
    if (slides[cur].id === 's-close' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      slides[cur].classList.add('departing');
      window.Scene?.finale(true);
      exitTimer = setTimeout(() => go(cur+1), 1150);
      return;
    }
    const hidden = frags(slides[cur]).filter(f => !f.classList.contains('on'));
    if (hidden.length) {
      hidden[0].classList.add('on'); SLIDE_HOOKS[slides[cur].id]?.step?.(slides[cur], hidden[0]);
      dispatchEvent(new CustomEvent('slide-step', { detail: hidden[0] }));
      return;
    }
    go(cur + 1);
  }
  function prev() {
    if (exitTimer) { cancelExit(); return; }
    const shown = frags(slides[cur]).filter(f => f.classList.contains('on'));
    if (shown.length) { const f = shown[shown.length - 1]; f.classList.remove('on'); SLIDE_HOOKS[slides[cur].id]?.unstep?.(slides[cur], f); return; }
    go(cur - 1, true);
  }

  addEventListener('keydown', e => {
    if (cur < 0) return;                                                       // still loading
    if (e.target.matches('input, textarea')) { if (e.key !== 'Escape') return; e.target.blur(); }
    if (e.target.closest('button') && ['Enter',' '].includes(e.key)) return;
    const sl = slides[cur];
    if (SLIDE_HOOKS[sl.id]?.key?.(e, sl)) { e.preventDefault(); return; }
    switch (e.key) {
      case 'ArrowRight': case 'PageDown': case ' ': case 'Enter': e.preventDefault(); next(); break;
      case 'ArrowLeft': case 'PageUp': case 'Backspace': e.preventDefault(); prev(); break;
      case 'Home': go(0); break;
      case 'End': go(slides.length - 1); break;
      case 'n': case 'N': notesEl.classList.toggle('show'); break;
      case 'f': case 'F': document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen(); break;
      case 'b': case 'B': stage.style.visibility = stage.style.visibility === 'hidden' ? '' : 'hidden'; break;
    }
  });
  // clicker / mouse: click right two-thirds = next, left third = back (ignore controls)
  // a drag (turning the black hole around) ends with a click event: it must not change the slide
  let downAt=null, moved=false;
  addEventListener('pointerdown', e => { downAt=[e.clientX,e.clientY]; moved=false; });
  addEventListener('pointermove', e => {
    if (downAt && Math.hypot(e.clientX-downAt[0], e.clientY-downAt[1])>6) moved=true;
  });
  for (const event of ['pointerup','pointercancel']) addEventListener(event,()=>downAt=null);
  stage.addEventListener('click', e => {
    if (moved && e.detail) return;
    if (cur < 0 || e.target.closest('input, button, a, .interactive')) return;
    const r = stage.getBoundingClientRect();
    (e.clientX - r.left) / r.width < .33 ? prev() : next();
  });

  addEventListener('lang-change', () => { renderNotes(); hud(slides[cur]); });
  addEventListener('hashchange', () => go(parseInt(location.hash.slice(1)) || 0));
  // with the loading screen, the first slide enters only once the hole is revealed, so its titles animate in view
  const start = () => { if (cur < 0) go(first); };
  window.BOOT ? addEventListener('boot-reveal', () => setTimeout(start, 900), { once: true }) : start();
})();
