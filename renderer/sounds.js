'use strict';
/* Sons de l'appli, générés à la volée (aucun fichier audio). */
const Sounds = (() => {
  let ctx = null;
  let ringTimer = null;
  let enabled = true;

  function ac() {
    if (!ctx) ctx = new AudioContext();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  function tone(freq, start, dur, { type = 'sine', gain = 0.12 } = {}) {
    const c = ac();
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.value = freq;
    const t0 = c.currentTime + start;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(c.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }

  const play = {
    message() { tone(880, 0, 0.12); tone(1320, 0.07, 0.18, { gain: 0.08 }); },
    join() { tone(523, 0, 0.12); tone(784, 0.09, 0.2); },
    leave() { tone(784, 0, 0.12); tone(523, 0.09, 0.2); },
    mute() { tone(440, 0, 0.08, { type: 'triangle' }); },
    unmute() { tone(660, 0, 0.08, { type: 'triangle' }); },
    ring() { tone(659, 0, 0.3, { gain: 0.1 }); tone(830, 0.32, 0.3, { gain: 0.1 }); },
  };

  return {
    setEnabled(v) { enabled = v; },
    play(name) { if (enabled) try { play[name](); } catch { /* audio pas prêt */ } },
    startRing() {
      if (ringTimer || !enabled) return;
      const loop = () => { try { play.ring(); } catch { /* */ } };
      loop();
      ringTimer = setInterval(loop, 1800);
    },
    stopRing() { clearInterval(ringTimer); ringTimer = null; },
    context: ac,
  };
})();
