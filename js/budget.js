// Update only after a sustained change. A single slow compilation or a background
// tab must never permanently downgrade a presentation.
export function createBudget() {
  const compact = (navigator.deviceMemory || 8) <= 4;
  let ratio = 1;
  let elapsed=0, longest=0, frames=0, fast=0, slow=0, cooldown=0;
  function reset() { elapsed=longest=frames=fast=slow=0; cooldown=500; }
  function sample(ms) {
    if (ms<=0 || document.hidden) return;
    if (cooldown>0) { cooldown-=Math.min(200,ms); return; }
    const sampleTime=Math.min(500,ms);
    longest=Math.max(longest,sampleTime);
    elapsed+=sampleTime;
    frames++;
    if (elapsed < 1050 || frames<4) return;
    // Discard the slowest frame in the window (e.g. first GPU compilation).
    // Keep full definition at a steady 30 Hz, including battery saver mode.
    const cost=(elapsed-longest)/(frames-1);
    frames=elapsed=longest=0;
    if (cost>35 && ratio>.55) {
      ratio=Math.max(.55,ratio*(cost > 44 ? .73 : .88));
      reset();
    } else if (cost>55 && ratio<=.55) {
      if (++slow>=2) window.dispatchEvent(new Event('renderer-overload'));
    } else {
      slow=0;
      fast=cost<18 ? fast+1 : 0;
      if (fast>=6 && ratio<1) { ratio=Math.min(1,ratio*1.08); reset(); }
    }
  }
  function density() {
    // Limit oversized framebuffers, including 4x MSAA and the bloom pyramid.
    const maxPixels=compact ? 2073600 : 8294400;
    return ratio*Math.min(devicePixelRatio||1,1.5,Math.sqrt(maxPixels/Math.max(1,innerWidth*innerHeight)));
  }
  return {reset,sample,density};
}
