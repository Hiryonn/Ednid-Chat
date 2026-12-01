'use strict';
/* =====================================================================
 *  Midcord — suppression de bruit avancée (en plus de celle du navigateur)
 *
 *  Le micro passe par une petite chaîne Web Audio avant d'être envoyé :
 *    filtre passe-haut (grondements, souffle grave)
 *    → mesure du bruit en continu (MCRA : on suit le minimum, le bruit reste
 *      figé là où il y a de la voix, et rattrape un ventilateur qui accélère)
 *    → filtre de Wiener fréquence par fréquence (SNR « a priori » d'Ephraim-
 *      Malah) : retire le bruit de fond sans son « métallique »
 *    → détection de voix (harmoniques) et des clics (clavier, souris : sons
 *      soudains, plats, aigus) coupés quand on ne parle pas
 *    → porte douce entre les phrases, compresseur léger
 *  Tout tourne sur le PC, dans un AudioWorklet, avec ~11 ms de latence.
 * ===================================================================== */

/* Code exécuté dans le fil audio (AudioWorklet). Gardé dans une chaîne pour ne
   pas dépendre d'un fichier en plus. Également testable tel quel (classe Denoiser). */
const DENOISE_SOURCE = String.raw`
class Denoiser {
  constructor(sampleRate) {
    this.sr = sampleRate;
    // Fenêtre de 21 ms : assez fine pour séparer les harmoniques de la voix du bruit entre elles
    this.N = sampleRate > 24000 ? 512 : 256; this.H = this.N / 2;
    const N = this.N, K = N / 2 + 1;
    this.K = K;
    this.win = new Float32Array(N);
    for (let i = 0; i < N; i++) this.win[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / N));
    this.inBuf = new Float32Array(N); this.outBuf = new Float32Array(N);
    this.re = new Float32Array(N); this.im = new Float32Array(N);
    this.P = new Float32Array(K);       // puissance de la trame
    this.S = new Float32Array(K);       // puissance lissée
    this.Smin = new Float32Array(K);    // minimum suivi (MCRA)
    this.Stmp = new Float32Array(K);
    this.pres = new Float32Array(K);    // probabilité de voix par fréquence
    this.noise = new Float32Array(K);   // estimation du bruit
    this.G = new Float32Array(K).fill(1);
    this.Gs = new Float32Array(K).fill(1);
    this.postPrev = new Float32Array(K).fill(1);
    this.fill = 0; this.frames = 0;
    this.strength = 0.6;
    this.gate = 1; this.hold = 0; this.score = 0; this.clickTail = 0;
    this.energyAvg = 0;
    this.outQueue = new Float32Array(0);
    this.rev = new Uint32Array(N);
    const bits = Math.log2(N);
    for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); this.rev[i] = r; }
    this.cos = new Float32Array(N / 2); this.sin = new Float32Array(N / 2);
    for (let i = 0; i < N / 2; i++) { this.cos[i] = Math.cos(-2 * Math.PI * i / N); this.sin[i] = Math.sin(-2 * Math.PI * i / N); }
    const bin = f => Math.round(f * N / sampleRate);
    this.b200 = bin(200); this.b300 = bin(300); this.b1000 = bin(1000); this.b4000 = Math.min(K - 1, bin(4000)); this.b2500 = bin(2500);
    this.L = Math.round(1.0 * sampleRate / this.H); // fenêtre du minimum : ~1 s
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
    const N = this.N, H = this.H, K = this.K, re = this.re, im = this.im;
    const P = this.P, S = this.S, Smin = this.Smin, Stmp = this.Stmp, noise = this.noise, pres = this.pres, G = this.G;
    for (let i = 0; i < N; i++) { re[i] = this.inBuf[i] * this.win[i]; im[i] = 0; }
    this.fft(re, im, false);
    for (let k = 0; k < K; k++) P[k] = re[k] * re[k] + im[k] * im[k] + 1e-12;
    const first = this.frames === 0;
    // 1) Bruit : MCRA. On suit le minimum de la puissance lissée ; là où la
    //    puissance dépasse nettement ce minimum, c'est probablement de la voix et
    //    le bruit n'y est presque pas mis à jour (il ne « mange » pas la voix).
    const newWin = this.frames % this.L === 0;
    for (let k = 0; k < K; k++) {
      const pk = 0.25 * P[k > 0 ? k - 1 : k] + 0.5 * P[k] + 0.25 * P[k < K - 1 ? k + 1 : k];
      S[k] = first ? pk : 0.5 * S[k] + 0.5 * pk;
      if (first) { Smin[k] = Stmp[k] = S[k]; noise[k] = P[k]; continue; }
      if (newWin) { Smin[k] = Math.min(Stmp[k], S[k]); Stmp[k] = S[k]; }
      else { Smin[k] = Math.min(Smin[k], S[k]); Stmp[k] = Math.min(Stmp[k], S[k]); }
      // Fréquence sans voix : le bruit suit la mesure. Avec voix : il reste figé.
      const speech = S[k] > 3 * noise[k];
      pres[k] = 0.8 * pres[k] + 0.2 * (speech ? 1 : 0);
      if (this.frames < 25) noise[k] = 0.7 * noise[k] + 0.3 * P[k];
      else if (!speech) noise[k] = 0.9 * noise[k] + 0.1 * S[k];
      // Bruit qui augmente (ventilateur qui accélère) : le minimum sur ~1 à 2 s le rattrape
      if (noise[k] < 1.5 * Smin[k]) noise[k] += 0.05 * (1.5 * Smin[k] - noise[k]);
    }
    this.frames++;
    const st = this.strength;
    // 2) Gain par fréquence : filtre de Wiener avec SNR « a priori » dirigé par la
    //    décision (Ephraim-Malah). Beaucoup moins de « bruit musical » que la
    //    simple soustraction.
    const over = 1 + 0.5 * st;
    const alpha = 0.94 + 0.04 * st;                  // lissage (moins de « gargouillis » quand c'est fort)                          // agressivité
    const floor = Math.pow(10, (-10 - 22 * st) / 20); // -10 dB à -32 dB
    let sig = 0, nz = 0, geo = 0, ari = 0, cnt = 0, hiE = 0, E = 0;
    for (let k = 0; k < K; k++) {
      const post = P[k] / (over * noise[k]);
      const prio = alpha * G[k] * G[k] * this.postPrev[k] + (1 - alpha) * Math.max(post - 1, 0);
      let g = prio / (1 + prio);
      this.postPrev[k] = post;
      G[k] = Math.max(floor, Math.min(1, g));
      E += P[k];
      if (k >= this.b300 && k <= this.b4000) {
        sig += P[k]; nz += noise[k];
        const c = P[k];
        geo += Math.log(c); ari += c; cnt++;
      }
      if (k >= this.b2500) hiE += P[k];
    }
    // 3) Voix ou bruit ? Rapport signal/bruit dans la bande de la parole, et
    //    « platitude » du spectre : la voix a des harmoniques (spectre en pics),
    //    un clic de clavier ou de souris est plat et soudain.
    const snr = sig / (nz + 1e-12);
    const flat = cnt ? Math.exp(geo / cnt) / (ari / cnt + 1e-20) : 1;
    const jump = E / (this.energyAvg + 1e-12);
    this.energyAvg = this.energyAvg ? 0.9 * this.energyAvg + 0.1 * E : E;
    const loud = snr > 2.5;
    const harmonic = flat < 0.3;
    // Clic : soudain, plat, surtout dans les aigus. La trame suivante (fin du clic) aussi.
    if (loud && flat > 0.35 && jump > 4 && hiE > 0.4 * E) this.clickTail = 2;
    const click = this.clickTail > 0 && !harmonic;
    if (this.clickTail > 0) this.clickTail--;
    if (loud && harmonic) this.score = Math.min(6, this.score + 2);
    else if (loud && !click) this.score = Math.min(6, this.score + 0.6);   // consonnes (s, f, ch)
    else this.score = Math.max(0, this.score - 1);
    if (this.score >= 2) this.hold = Math.round(0.28 * this.sr / H);       // garde ~280 ms après la voix
    else if (this.hold > 0) this.hold--;
    const talking = this.hold > 0;
    // Clic pendant qu'on ne parle pas : la trame entière est baissée au plancher
    const clickCut = click && !talking ? floor : 1;
    // 4) Lissage entre fréquences voisines (évite les sons « métalliques »)
    const Gs = this.Gs;
    for (let k = 0; k < K; k++) {
      const g = k === 0 || k === K - 1 ? G[k] : 0.25 * G[k - 1] + 0.5 * G[k] + 0.25 * G[k + 1];
      const prev = Gs[k];
      Gs[k] = (g > prev ? g : 0.6 * prev + 0.4 * g) * clickCut;
    }
    for (let k = 0; k < K; k++) {
      re[k] *= Gs[k]; im[k] *= Gs[k];
      if (k > 0 && k < N / 2) { re[N - k] = re[k]; im[N - k] = -im[k]; }
    }
    im[0] = 0; im[N / 2] = 0;
    this.fft(re, im, true);
    // 5) Porte douce entre les phrases (le peu de bruit restant disparaît)
    const target = talking ? 1 : Math.max(floor * 0.5, 0.12 * (1 - st) + 0.015);
    const up = 1 - Math.exp(-1 / (0.004 * this.sr)), down = 1 - Math.exp(-1 / (0.08 * this.sr));
    for (let i = 0; i < N; i++) {
      this.gate += (target - this.gate) * (target > this.gate ? up : down);
      this.outBuf[i] += re[i] * this.win[i] * this.gate;
    }
    const out = this.outBuf.slice(0, H);
    this.outBuf.copyWithin(0, H); this.outBuf.fill(0, N - H);
    this.inBuf.copyWithin(0, H);
    return out;
  }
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
    out.set(produced.subarray(0, n), out.length - n);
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
