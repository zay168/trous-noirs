// The sound of spikes. In electrophysiology labs the electrode is wired to a loudspeaker and every
// action potential is heard as a short click; a busy network crackles. We synthesise that click
// (a few ms of filtered noise with a sharp attack) and play it from the live models.
// Off until the presenter presses M (browsers only allow audio after a user gesture).
(() => {
  let ctx = null, out = null, clickBuf = null, noiseBuf = null, on = false;
  let budget = 0, lastFrame = 0;

  function init() {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 6;
    out = ctx.createGain(); out.gain.value = .55;
    out.connect(comp).connect(ctx.destination);
    // one spike: ~4 ms, biphasic-ish noise burst with exponential decay
    const n = Math.round(ctx.sampleRate * .004);
    clickBuf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = clickBuf.getChannelData(0);
    for (let i = 0; i < n; i++) { const t = i / n; d[i] = (Math.random() * 2 - 1) * Math.exp(-t * 7) * (t < .08 ? t / .08 : 1); }
    // half a second of hiss for the "unpredictable" feedback
    const m = Math.round(ctx.sampleRate * .5);
    noiseBuf = ctx.createBuffer(1, m, ctx.sampleRate);
    const e = noiseBuf.getChannelData(0);
    for (let i = 0; i < m; i++) e[i] = (Math.random() * 2 - 1) * (Math.random() < .35 ? 1 : .15);
  }

  function play(buf, when = 0, gain = 1, freq = 2200) {
    const src = ctx.createBufferSource(); src.buffer = buf;
    src.playbackRate.value = .85 + Math.random() * .3;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = .9;
    const g = ctx.createGain(); g.gain.value = gain;
    src.connect(bp).connect(g).connect(out);
    src.start(ctx.currentTime + when);
  }

  const Sound = {
    get on() { return on; },
    toggle() {
      if (!ctx) init();
      on = !on; if (on) ctx.resume();
      document.body.classList.toggle('sound-on', on);
      label();
    },
    click(gain = 1) { if (on) play(clickBuf, 0, gain); },
    // n ≈ number of spikes this frame; spread over the next 16 ms, capped so the room hears a crackle, not a roar
    crackle(n) {
      if (!on || n <= 0) return;
      const now = performance.now();
      if (now - lastFrame > 12) { budget = 4; lastFrame = now; }
      const k = Math.min(budget, Math.max(Math.random() < n ? 1 : 0, Math.round(n)));
      budget -= k;
      for (let i = 0; i < k; i++) play(clickBuf, Math.random() * .016, .35 + Math.random() * .5, 1400 + Math.random() * 2400);
    },
    // DishBrain feedback, made audible: hit = the same regular pulse every time; miss = noise
    pulse() { if (on) for (let i = 0; i < 6; i++) play(clickBuf, i * .01, .9, 2000); },
    noise() { if (on) play(noiseBuf, 0, .5, 3000); },
  };
  function label() { const el = document.getElementById('hudSound'); if (el) el.textContent = window.I18N?.lang === 'en' ? (on ? 'Sound on (M)' : 'Sound off (M)') : (on ? 'Son activé (M)' : 'Son coupé (M)'); }
  addEventListener('lang-change', label); addEventListener('load', label);
  addEventListener('keydown', e => { if ((e.key === 'm' || e.key === 'M') && !e.target.matches('input, textarea')) Sound.toggle(); });
  window.Sound = Sound;
})();
