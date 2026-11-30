'use strict';
/* =====================================================================
 *  Midcord — suppression de bruit avancée (en plus de celle du navigateur)
 *
 *  Le micro passe par une petite chaîne Web Audio avant d'être envoyé :
 *    filtre passe-haut (grondements, souffle grave)
 *    → réduction de bruit spectrale (ventilateur, PC, clim, bruit de fond
 *      constant : le bruit est mesuré en continu et retiré fréquence par
 *      fréquence, la voix reste)
 *    → porte de bruit douce (coupe entre les phrases : clavier, souris…)
 *    → compresseur léger (voix régulière)
 *  Tout tourne sur le PC, dans un AudioWorklet, avec ~11 ms de latence.
 * ===================================================================== */

/* Code exécuté dans le fil audio (AudioWorklet). Gardé dans une chaîne pour ne
   pas dépendre d'un fichier en plus. Également testable tel quel (classe Denoiser). */
const DENOISE_SOURCE = String.raw`
class Denoiser {
  constructor(sampleRate) {
    this.N = 512; this.H = 256;
    this.sr = sampleRate;
    const N = this.N;
    this.win = new Float32Array(N);
    for (let i = 0; i < N; i++) this.win[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / N)); // racine de Hann
    this.inBuf = new Float32Array(N);
    this.outBuf = new Float32Array(N);
    this.re = new Float32Array(N); this.im = new Float32Array(N);
    this.noise = new Float32Array(N / 2 + 1).fill(1e-4);
    this.gain = new Float32Array(N / 2 + 1).fill(1);
    this.mag = new Float32Array(N / 2 + 1);
    this.fill = 0;
    this.frames = 0;
    this.strength = 0.6;   // 0 à 1
    this.gate = 1;         // gain de la porte (lissé)
    this.voiceHold = 0;
    this.queue = [];
    this.pending = new Float32Array(0);
    this.outQueue = new Float32Array(0);
    // FFT : tables
    this.rev = new Uint32Array(N);
    const bits = Math.log2(N);
    for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); this.rev[i] = r; }
    this.cos = new Float32Array(N / 2); this.sin = new Float32Array(N / 2);
    for (let i = 0; i < N / 2; i++) { this.cos[i] = Math.cos(-2 * Math.PI * i / N); this.sin[i] = Math.sin(-2 * Math.PI * i / N); }
  }
  fft(re, im, inverse) {
    const N = this.N, rev = this.rev;
    for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1, step = N / size;
      for (let s = 0; s < N; s += size) {
        for (let k = 0; k < half; k++) {
          const c = this.cos[k * step], si = inverse ? -this.sin[k * step] : this.sin[k * step];
          const a = s + k, b = a + half;
          const tr = re[b] * c - im[b] * si, ti = re[b] * si + im[b] * c;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    }
    if (inverse) for (let i = 0; i < N; i++) { re[i] /= N; im[i] /= N; }
  }
  frame() {
    const N = this.N, H = this.H, K = N / 2 + 1;
    const re = this.re, im = this.im;
    for (let i = 0; i < N; i++) { re[i] = this.inBuf[i] * this.win[i]; im[i] = 0; }
    this.fft(re, im, false);
    let sig = 0, nz = 0;
    const lo = Math.floor(300 * N / this.sr), hi = Math.ceil(3400 * N / this.sr);
    for (let k = 0; k < K; k++) {
      const m = Math.hypot(re[k], im[k]);
      this.mag[k] = m;
      // Estimation du bruit : suit le minimum, remonte lentement (~1 s)
      const n = this.noise[k];
      this.noise[k] = this.frames < 20 ? (this.frames === 0 ? m : 0.8 * n + 0.2 * m) : (m < n ? 0.85 * n + 0.15 * m : n * 1.004 + 1e-9);
      if (k >= lo && k <= hi) { sig += m * m; nz += this.noise[k] * this.noise[k]; }
    }
    this.frames++;
    const st = this.strength;
    const over = 1 + 2.5 * st;                       // sur-soustraction
    const floor = Math.pow(10, (-8 - 22 * st) / 20); // -8 dB à -30 dB
    // Voix présente ? (énergie nettement au-dessus du bruit dans la bande de la parole)
    const snr = sig / (nz + 1e-12);
    const voice = snr > 3.2;
    if (voice) this.voiceHold = 18; else if (this.voiceHold > 0) this.voiceHold--;
    for (let k = 0; k < K; k++) {
      const m = this.mag[k] + 1e-12;
      let g = 1 - over * this.noise[k] / m;
      g = Math.max(floor, Math.min(1, g));
      // Lissage dans le temps : montée rapide (voix), descente plus douce (moins de « bruit musical »)
      const prev = this.gain[k];
      g = g > prev ? 0.5 * prev + 0.5 * g : 0.7 * prev + 0.3 * g;
      this.gain[k] = g;
    }
    // Lissage entre fréquences voisines
    for (let k = 1; k < K - 1; k++) {
      const g = 0.25 * this.gain[k - 1] + 0.5 * this.gain[k] + 0.25 * this.gain[k + 1];
      re[k] *= g; im[k] *= g;
      if (k > 0 && k < N / 2) { re[N - k] = re[k]; im[N - k] = -im[k]; }
    }
    re[0] *= this.gain[0]; im[0] = 0; re[N / 2] *= this.gain[N / 2]; im[N / 2] = 0;
    this.fft(re, im, true);
    // Porte douce : quand personne ne parle, on baisse encore le reste
    const target = this.voiceHold > 0 ? 1 : Math.max(floor, 0.15 * (1 - st) + 0.02);
    for (let i = 0; i < N; i++) {
      this.gate += (target - this.gate) * (target > this.gate ? 0.02 : 0.0015);
      this.outBuf[i] += re[i] * this.win[i] * this.gate;
    }
    const out = this.outBuf.slice(0, H);
    this.outBuf.copyWithin(0, H); this.outBuf.fill(0, N - H);
    this.inBuf.copyWithin(0, H);
    return out;
  }
  /* Traite un bloc (de n'importe quelle taille), renvoie un bloc de même taille */
  process(input) {
    const N = this.N, H = this.H;
    const out = new Float32Array(input.length);
    let src = 0;
    let produced = this.outQueue;
    const chunks = [];
    while (src < input.length) {
      const take = Math.min(H - this.fill, input.length - src);
      this.inBuf.set(input.subarray(src, src + take), N - H + this.fill);
      this.fill += take; src += take;
      if (this.fill === H) { chunks.push(this.frame()); this.fill = 0; }
    }
    if (chunks.length) {
      const merged = new Float32Array(produced.length + chunks.length * H);
      merged.set(produced);
      chunks.forEach((c, i) => merged.set(c, produced.length + i * H));
      produced = merged;
    }
    const n = Math.min(out.length, produced.length);
    out.set(produced.subarray(0, n), out.length - n); // le début reste silencieux au tout premier bloc
    this.outQueue = produced.slice(n);
    return out;
  }
}
if (typeof registerProcessor === 'function') {
  registerProcessor('midcord-denoise', class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.d = new Denoiser(sampleRate);
      this.port.onmessage = e => { if (e.data && typeof e.data.strength === 'number') this.d.strength = Math.max(0, Math.min(1, e.data.strength)); };
    }
    process(inputs, outputs) {
      const inp = inputs[0] && inputs[0][0];
      const out = outputs[0] && outputs[0][0];
      if (!out) return true;
      if (!inp) { out.fill(0); return true; }
      out.set(this.d.process(inp));
      for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
      return true;
    }
  });
}
if (typeof module !== 'undefined') module.exports = { Denoiser };
`;

let denoiseCls = null;
function denoiserClass() {
  if (!denoiseCls) { const m = { exports: {} }; new Function('module', DENOISE_SOURCE)(m); denoiseCls = m.exports.Denoiser; }
  return denoiseCls;
}

let denoiseModuleUrl = null;
function denoiseModule() {
  if (!denoiseModuleUrl) denoiseModuleUrl = URL.createObjectURL(new Blob([DENOISE_SOURCE], { type: 'application/javascript' }));
  return denoiseModuleUrl;
}

/* Fabrique le micro traité. Renvoie { stream, setStrength, close }.
   En cas de souci (navigateur trop ancien…), renvoie le micro tel quel. */
async function createMicPipeline(raw, { on = true, strength = 0.6 } = {}) {
  const passthrough = { stream: raw, setStrength() {}, close() {}, processed: false };
  if (!on || !raw || !raw.getAudioTracks().length || typeof AudioWorkletNode === 'undefined') return passthrough;
  let ctx;
  try {
    ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    const src = ctx.createMediaStreamSource(raw);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = 85; hp.Q.value = 0.7;
    let node;
    let setStrength;
    try {
      // Fil audio dédié (le mieux : aucune coupure même si l'appli est occupée)
      await ctx.audioWorklet.addModule(denoiseModule());
      node = new AudioWorkletNode(ctx, 'midcord-denoise', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 1, channelCountMode: 'explicit' });
      setStrength = v => node.port.postMessage({ strength: v });
    } catch {
      // Page chargée depuis un fichier (file://) : le module est refusé, même filtre sur le fil principal
      const d = new (denoiserClass())(ctx.sampleRate);
      node = ctx.createScriptProcessor(512, 1, 1);
      node.onaudioprocess = e => e.outputBuffer.getChannelData(0).set(d.process(e.inputBuffer.getChannelData(0)));
      setStrength = v => { d.strength = Math.max(0, Math.min(1, v)); };
      // garde le nœud en vie (sinon il peut être libéré)
      createMicPipeline._keep = (createMicPipeline._keep || new Set()).add(node);
    }
    setStrength(strength);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -24; comp.knee.value = 12; comp.ratio.value = 3; comp.attack.value = 0.005; comp.release.value = 0.2;
    const makeup = ctx.createGain();
    makeup.gain.value = 1.4;
    const dest = ctx.createMediaStreamDestination();
    src.connect(hp).connect(node).connect(comp).connect(makeup).connect(dest);
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const stream = dest.stream;
    return {
      stream,
      processed: true,
      setStrength,
      close() {
        try { src.disconnect(); node.disconnect(); } catch { /* */ }
        createMicPipeline._keep?.delete(node);
        ctx.close().catch(() => {});
      },
    };
  } catch (err) {
    console.warn('Suppression de bruit avancée indisponible', err);
    try { ctx?.close(); } catch { /* */ }
    return passthrough;
  }
}
