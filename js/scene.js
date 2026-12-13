// Camera presets for each slide (data-scene). deck.js calls Scene.set(name) on every slide change.
import { createBlackHole } from './blackhole.js?v=25';

// Every shot sets the entire lens, including the field of view, to make reverse navigation deterministic.
const shot = params => ({
  dist: 20, fov: .42, incl: .09, spin: .016, roll: 0, offx: .72, offy: 0,
  companion: 0, evaporation: 0, disk: 1, doppler: 1, sky: 1, eht: 0, expo: 1, rout: 16, scale: 1, ...params
});
const P = {
  hero: shot({dist:18, fov:.31, incl:.066, rout:12.4, roll:.225, offx:.70, offy:.06}),
  lens: shot({dist:18, fov:.58, incl:.08, disk:0, spin:.012, sky:1.65, offx:.69, yaw:-.24, roll:-.28}),
  disk: shot({dist:18, fov:.33, incl:.146, rout:13, roll:-.16, spin:0, offx:.68}),
  binary: shot({companion:1, dist:31, fov:.40, incl:.25, roll:.26, offx:.66, offy:-.24, rout:9.6, sky:.42, yaw:.37}),
  clock: shot({dist:18, fov:.225, incl:.09, roll:1.13, offx:1.04, offy:-.07}),
  far: shot({dist:19, fov:.37, incl:.07, roll:-.26, offx:.81, sky:1.25, disk:0, yaw:.04, evaporation:1}),
  close: shot({dist:18, fov:.263, rout:12.5, incl:.035, spin:.008, offx:0, offy:.21, roll:-.07}),
  credits: shot({dist:18, fov:.14, offx:0, offy:-2.06, spin:.007, incl:.12, sky:.24, roll:.1}),
  eht: shot({dist:27, fov:.55, incl:1, spin:0, sky:0, eht:1, expo:1.1, rout:5.5, offx:-.62, offy:-.05, roll:4.4, scale:.05}),
};

// The deck and simulations share one interface, whether the renderer is live or recorded.
const requested = new URLSearchParams(location.search).get('mode');
let current=null, pauseTimer, BH=null, ST=null, loading=null, recorded=false;
const canvas=document.getElementById('bh');
const panel=document.createElement('video');
panel.id='playback';
panel.setAttribute('playsinline','');
panel.setAttribute('aria-hidden','true');
panel.loop=true;
panel.muted=true;
panel.preload='auto';
canvas.after(panel);
let displayed='', sourceURL='', pending, doppler=true;

function play() {
  if (!document.hidden && recorded && panel.src) panel.play().catch(()=>{});
}

async function present(name) {
  if(name===displayed) return;
  displayed=name;
  pending?.abort();
  panel.pause();
  panel.classList.toggle('on',name!=='off');
  panel.classList.remove('diving');
  if(sourceURL) URL.revokeObjectURL(sourceURL);
  sourceURL='';
  panel.removeAttribute('src');
  panel.poster=name==='off'?'':'assets/playback/'+name+'.jpg';
  panel.load();
  if(name==='off'||name==='eht') return;
  // A local blob supports seeking even on simple HTTP servers without range support.
  const request=new AbortController();
  pending=request;
  try {
    const response=await fetch('assets/playback/'+name+'.mp4',{signal:request.signal});
    if(!response.ok) return;
    const blob=await response.blob();
    if(displayed!==name || request.signal.aborted) return;
    sourceURL=URL.createObjectURL(blob);
    panel.src=sourceURL;
    play();
  } catch { /* The full resolution still is also available without a decoder. */ }
}

function useRecording() {
  if(recorded) return;
  recorded=true;
  document.documentElement.classList.add('recorded');
  clearTimeout(pauseTimer);
  BH?.pause(true);
  ST?.suspend();
  canvas.classList.add('off');
  document.getElementById('st').classList.remove('on');
  if(current) present(current==='disk'&&!doppler?'neutral':current);
}
for (const el of [canvas,document.getElementById('st')])
  el.addEventListener('webglcontextlost', useRecording);
window.addEventListener('renderer-overload',useRecording);
document.addEventListener('visibilitychange',()=>{
  if (!recorded) return;
  if (document.hidden) panel.pause(); else play();
});
window.addEventListener('pointerdown',()=>{ if(recorded && panel.paused) play(); });

if(requested!=='eco') {
  try {
    BH=createBlackHole(canvas);
  } catch {useRecording();}
} else useRecording();
window.BH=BH || {first:Promise.resolve()};

function loadGeometry(){
  if(!loading) loading=import('./spacetime.js?v=25').then(module=>{
    ST=module.ST;
    return ST;
  });
  return loading;
}

window.Scene={
  set(name) {
    const previous=current;
    current=name;
    document.body.dataset.shot=name;
    if(name==='disk' && name!==previous) doppler=true;
    if(recorded) {present(name); return;}
    const st=name.startsWith('st-');
    BH.drag=name==='lens'||name==='disk';
    canvas.classList.toggle('off',name==='off'||st);
    clearTimeout(pauseTimer);
    if(name==='off'||st) pauseTimer=setTimeout(()=>BH.pause(true),1200);
    else BH.pause(false);
    if(st) {
      if(name==='st-fabric'||name==='st-tidal') BH.prepareDetail();
      loadGeometry().then(engine=>{
        if(!recorded && current===name) engine.show(name.slice(3));
      }).catch(useRecording);
      return;
    }
    ST?.hide();
    if(name==='off') return;
    const p=window.PHONE ? window.PHONE.shot(name,P[name]||P.hero) : (P[name]||P.hero);
    if(name!==previous) BH.begin(name);
    if(name==='far'||previous==='far'||name==='lens'||!previous||previous==='off'||
       previous.startsWith('st-')||!!p.eht!==!!P[previous]?.eht) BH.jump(p);
    else BH.set(p);
  },
  finale(inside) {
    if(current!=='close') return;
    if(recorded) {panel.classList.toggle('diving',inside);return;}
    const dive={fov:.088,offy:0,incl:.012,disk:0,sky:0,expo:.15};
    if(window.PHONE) BH.set(inside ? window.PHONE.dive(dive) : window.PHONE.shot('close',P.close));
    else BH.set(inside ? dive : P.close);
  },
  toggleDoppler() {
    doppler=!doppler;
    if(recorded) present(doppler?'disk':'neutral');
    else BH.toggleDoppler();
    return doppler;
  },
  restart() {
    if(recorded) { if(panel.src) panel.currentTime=0; play(); }
    else ST?.restart();
  }
};
// Phone only: turning the phone reframes the current shot (js/phone.js fires this event).
window.addEventListener('phone-orient',()=>{
  if(recorded||!current||current==='off'||current.startsWith('st-')) return;
  BH.set(window.PHONE.shot(current,P[current]||P.hero));
});
dispatchEvent(new Event('scene-boot'));
