'use strict';
/*
 * Appels vocaux / vidéo / partage d'écran en pair-à-pair (WebRTC).
 * Chaque participant est relié directement aux autres ; Supabase Realtime sert
 * uniquement à échanger les messages de connexion (signalisation) et à savoir
 * qui est dans le salon (presence).
 * Négociation « parfaite » (perfect negotiation) : aucun conflit si deux
 * personnes changent leur flux en même temps.
 */
const VOICE_BASE_GAIN = 2;
// Qualités de stream. « Fluide » pour les jeux : 720p, image en mouvement, débit modéré.
// « Net » pour du texte ou du code : 1080p mais 15 images/s.
const STREAM_QUALITY = {
  fluide: { width: 1280, height: 720, fps: 30, hint: 'motion', bitrate: 2_500_000, keep: 'maintain-framerate' },
  net: { width: 1920, height: 1080, fps: 15, hint: 'detail', bitrate: 2_500_000, keep: 'maintain-resolution' },
};

class VoiceRoom {
  constructor({ sb, roomId, userId, iceServers, audio, sinkId, volumes, outputVolume, onChange, denoise, localMutes, transmit, onSound, onGame, lowPower }) {
    this.sb = sb;
    this.roomId = roomId;
    this.userId = userId;
    this.iceServers = iceServers || [];
    this.audioConstraints = audio || {};
    this.sinkId = sinkId || '';
    this.volumes = volumes || {};
    this.outVolume = typeof outputVolume === 'number' ? outputVolume : 1; // volume général des voix (0 à 2)
    this.out = null;     // AudioContext de lecture des voix (créé au premier son)
    this.camCarrier = null; // flux envoyé aux autres pour la caméra (garde le même identifiant)
    this._camBusy = false;
    this.onChange = onChange || (() => {});
    this.denoise = denoise || { on: true, strength: 0.5 }; // suppression de bruit avancée (denoise.js)
    this.rawMic = null;
    this.pipeline = null;
    this.watched = new Set(); // personnes dont on regarde le stream (sinon image et son coupés)
    this.localMuted = new Set(localMutes || []); // personnes rendues muettes pour soi seulement
    this.transmit = transmit !== false; // appui pour parler : faux tant que la touche n'est pas enfoncée
    this.onSound = onSound || (() => {});  // soundboard
    this.onGame = onGame || null;           // mini-jeux (games.js)
    this.lowPower = !!lowPower; // mode jeu : voix plus légère, moins de calculs quand Midcord est caché
    this._onVis = () => { if (this.lowPower) { this.restartMeter(); this.applyVideoPause(); } };
    document.addEventListener('visibilitychange', this._onVis);

    this.peers = new Map();      // userId -> pair
    this.info = new Map();       // userId -> données presence
    this.speaking = new Set();
    this.lastVoice = new Map(); // id -> instant du dernier son au-dessus du seuil
    this.muted = false;
    this.deafened = false;
    this.mic = null;
    this.cam = null;
    this.screen = null;
    this.noMic = false;
    this.analysers = new Map();  // clé -> { an, buf }
    this.closed = false;
    this._raf = 0;
  }

  /* ------------------------------ Démarrage ------------------------------ */
  async start() {
    try {
      this.rawMic = await navigator.mediaDevices.getUserMedia({ audio: this.audioConstraints, video: false });
      this.pipeline = await createMicPipeline(this.rawMic, this.denoise);
      this.mic = this.pipeline.stream;
      this.watchLevel('me', this.mic);
    } catch (err) {
      console.warn('Micro indisponible', err);
      this.noMic = true;
      this.mic = new MediaStream();
    }

    this.ch = this.sb.channel(`rtc-${this.roomId}`, {
      config: { broadcast: { self: false }, presence: { key: this.userId } },
    });
    this.ch.on('broadcast', { event: 'signal' }, ({ payload }) => {
      if (payload && payload.to === this.userId) this.onSignal(payload);
    });
    this.ch.on('broadcast', { event: 'sound' }, ({ payload }) => { if (payload) this.onSound(payload); });
    this.ch.on('broadcast', { event: 'game' }, ({ payload }) => { if (payload && this.onGame) this.onGame(payload); });
    this.ch.on('presence', { event: 'sync' }, () => this.syncPeers());

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Délai dépassé')), 15000);
      this.ch.subscribe(status => {
        if (status === 'SUBSCRIBED') { clearTimeout(timer); resolve(); }
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { clearTimeout(timer); reject(new Error(status)); }
      });
    });
    await this.publish();
    this.restartMeter();
    this.emit();
  }

  publish() {
    if (!this.ch || this.closed) return;
    const streams = {};
    if (this.mic) streams[this.mic.id] = 'mic';
    if (this.cam && this.camCarrier) streams[this.camCarrier.id] = 'camera';
    if (this.screen) streams[this.screen.id] = 'screen';
    return this.ch.track({
      user: this.userId,
      muted: this.muted || this.noMic,
      deafened: this.deafened,
      streams,
      watching: [...this.watched], // le streamer n'envoie l'image qu'à ceux qui regardent
      at: Date.now(),
    });
  }

  /* ------------------------------ Pairs ---------------------------------- */
  localStreams() {
    return [this.mic, this.cam ? this.camCarrier : null, this.screen].filter(s => s && s.getTracks().length);
  }

  syncPeers() {
    if (this.closed) return;
    const state = this.ch.presenceState();
    this.info = new Map();
    for (const [key, metas] of Object.entries(state)) {
      if (metas.length) this.info.set(key, metas.reduce((a, b) => ((b.at || 0) >= (a.at || 0) ? b : a)));
    }
    for (const id of this.info.keys()) {
      if (id === this.userId) continue;
      const peer = this.peers.get(id) || this.createPeer(id);
      peer.seen = true;
    }
    for (const [id, peer] of this.peers) {
      const old = Date.now() - peer.created > 10000;
      if (!this.info.has(id) && (peer.seen || old)) this.closePeer(id);
    }
    // Plus de stream chez quelqu'un : on arrête de le « regarder »
    for (const uid of [...this.watched]) {
      if (!Object.values(this.info.get(uid)?.streams || {}).includes('screen')) this.watched.delete(uid);
    }
    if (this.screen) for (const peer of this.peers.values()) this.tuneScreen(peer);
    this.applyStreamGains();
    this.emit();
  }

  createPeer(id) {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const peer = {
      id, pc,
      polite: this.userId > id,
      makingOffer: false,
      ignoreOffer: false,
      senders: new Map(),
      streams: new Map(),
      audioEls: new Map(),
      queue: Promise.resolve(),
      created: Date.now(),
      seen: false,
    };
    this.peers.set(id, peer);

    let hasTracks = false;
    for (const stream of this.localStreams()) {
      for (const track of stream.getTracks()) {
        const sender = pc.addTrack(track, stream);
        peer.senders.set(track.id, sender);
        if (stream === this.camCarrier) peer.camSender = sender;
        hasTracks = true;
      }
    }
    if (this.screen) this.tuneScreen(peer);
    this.tuneAudio(peer);
    if (!hasTracks) pc.addTransceiver('audio', { direction: 'recvonly' });

    pc.onnegotiationneeded = async () => {
      try {
        peer.makingOffer = true;
        await pc.setLocalDescription();
        this.send(id, { description: pc.localDescription });
      } catch (err) {
        console.warn('Négociation', err);
      } finally {
        peer.makingOffer = false;
      }
    };
    pc.onicecandidate = ({ candidate }) => {
      if (candidate) this.send(id, { candidate });
    };
    pc.ontrack = ({ track, streams }) => {
      const stream = streams[0] || new MediaStream([track]);
      peer.streams.set(stream.id, stream);
      if (track.kind === 'video') track.enabled = !this.videoPaused() && (!this.isScreenStream(id, stream.id) || this.watched.has(id));
      if (track.kind === 'audio') this.attachAudio(peer, stream);
      stream.onremovetrack = () => {
        if (!stream.getTracks().length) {
          peer.streams.delete(stream.id);
          this.detachAudio(peer, stream.id);
        }
        this.emit();
      };
      track.onunmute = () => this.emit();
      track.onmute = () => this.emit();
      track.onended = () => this.emit();
      this.emit();
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') pc.restartIce();
      this.emit();
    };
    return peer;
  }

  closePeer(id) {
    const peer = this.peers.get(id);
    if (!peer) return;
    try { peer.pc.close(); } catch { /* */ }
    for (const sid of peer.audioEls.keys()) this.detachAudio(peer, sid);
    this.peers.delete(id);
    this.speaking.delete(id);
    this.lastVoice.delete(id);
  }

  send(to, data) {
    if (!this.ch || this.closed) return;
    const payload = { from: this.userId, to };
    if (data.description) payload.description = { type: data.description.type, sdp: data.description.sdp };
    if (data.candidate) payload.candidate = data.candidate.toJSON ? data.candidate.toJSON() : data.candidate;
    this.ch.send({ type: 'broadcast', event: 'signal', payload });
  }

  onSignal({ from, description, candidate }) {
    if (this.closed || from === this.userId) return;
    const peer = this.peers.get(from) || this.createPeer(from);
    peer.queue = peer.queue.then(async () => {
      const pc = peer.pc;
      try {
        if (description) {
          const collision = description.type === 'offer' && (peer.makingOffer || pc.signalingState !== 'stable');
          peer.ignoreOffer = !peer.polite && collision;
          if (peer.ignoreOffer) return;
          await pc.setRemoteDescription(description);
          if (description.type === 'offer') {
            await pc.setLocalDescription();
            this.send(from, { description: pc.localDescription });
          }
        } else if (candidate) {
          try { await pc.addIceCandidate(candidate); } catch (err) { if (!peer.ignoreOffer) console.warn(err); }
        }
      } catch (err) {
        console.warn('Signal', err);
      }
    });
  }

  /* ------------------------------ Audio ---------------------------------- */
  // Niveau de base des voix : 100 % dans Midcord = l'ancien 200 % (calé sur Discord).
  // Les voix passent par Web Audio : un gain par personne (0 à 200 %), un volume
  // général, puis un limiteur pour éviter la saturation quand on monte le son.
  outCtx() {
    if (!this.out) {
      this.out = new AudioContext({ latencyHint: 'interactive' });
      this.master = this.out.createGain();
      this.master.gain.value = this.deafened ? 0 : this.outVolume * VOICE_BASE_GAIN;
      // Limiteur doux : le gain de base plus élevé ne doit pas faire saturer
      const limiter = this.out.createDynamicsCompressor();
      limiter.threshold.value = -3;
      limiter.knee.value = 3;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.15;
      this.master.connect(limiter).connect(this.out.destination);
      if (this.sinkId && this.out.setSinkId) this.out.setSinkId(this.sinkId).catch(() => {});
    }
    if (this.out.state === 'suspended') this.out.resume().catch(() => {});
    return this.out;
  }

  attachAudio(peer, stream) {
    if (peer.audioEls.has(stream.id)) return;
    // Élément muet : Chromium ne fait circuler le son d'un flux distant que s'il est « lu ».
    const el = new Audio();
    el.muted = true;
    el.srcObject = stream;
    document.getElementById('audio-sink').append(el);
    el.play().catch(() => {});
    const ctx = this.outCtx();
    const src = ctx.createMediaStreamSource(stream);
    const gain = ctx.createGain();
    gain.gain.value = this.gainOf(peer.id, stream.id);
    src.connect(gain).connect(this.master);
    peer.audioEls.set(stream.id, { el, src, gain });
    this.watchLevel(`${peer.id}|${stream.id}`, stream);
  }

  detachAudio(peer, streamId) {
    const a = peer.audioEls.get(streamId);
    if (a) {
      try { a.src.disconnect(); a.gain.disconnect(); } catch { /* */ }
      a.el.srcObject = null;
      a.el.remove();
    }
    peer.audioEls.delete(streamId);
    this.analysers.delete(`${peer.id}|${streamId}`);
  }

  isScreenStream(uid, sid) { return this.info.get(uid)?.streams?.[sid] === 'screen'; }
  gainOf(uid, sid) {
    if (this.localMuted.has(uid)) return 0;
    return this.isScreenStream(uid, sid) && !this.watched.has(uid) ? 0 : this.volumeOf(uid);
  }
  /* Rendre quelqu'un muet pour soi (les autres l'entendent toujours) */
  setLocalMute(uid, on) {
    if (on) this.localMuted.add(uid); else this.localMuted.delete(uid);
    this.applyStreamGains();
    this.emit();
  }

  /* Regarder / arrêter de regarder le stream de quelqu'un : image et son */
  setWatching(uid, on) {
    if (on) this.watched.add(uid); else this.watched.delete(uid);
    this.applyStreamGains();
    this.publish();
    this.emit();
  }
  applyStreamGains() {
    for (const peer of this.peers.values()) {
      for (const [sid, a] of peer.audioEls) {
        const v = this.gainOf(peer.id, sid);
        if (this.out) a.gain.gain.setTargetAtTime(v, this.out.currentTime, 0.02); else a.gain.gain.value = v;
      }
      for (const [sid, stream] of peer.streams) {
        if (!this.isScreenStream(peer.id, sid)) continue;
        // Image non regardée : on ne la décode pas (moins de processeur)
        for (const t of stream.getVideoTracks()) t.enabled = !this.videoPaused() && this.watched.has(peer.id);
      }
    }
  }

  volumeOf(id) {
    const v = this.volumes[id];
    return typeof v === 'number' ? Math.max(0, Math.min(2, v)) : 1;
  }

  setUserVolume(id, v) {
    this.volumes[id] = v;
    const peer = this.peers.get(id);
    if (peer && this.out) for (const [sid, a] of peer.audioEls) a.gain.gain.setTargetAtTime(this.gainOf(id, sid), this.out.currentTime, 0.02);
  }

  setOutputVolume(v) {
    this.outVolume = Math.max(0, Math.min(2, v));
    this.applyDeafen();
  }

  setOutput(sinkId) {
    this.sinkId = sinkId;
    if (this.out && this.out.setSinkId) this.out.setSinkId(sinkId || '').catch(() => {});
  }

  watchLevel(key, stream) {
    try {
      const ctx = Sounds.context();
      const src = ctx.createMediaStreamSource(stream);
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      this.analysers.set(key, { an, buf: new Uint8Array(an.fftSize), src });
    } catch (err) {
      console.warn('Analyse du son', err);
    }
  }

  level(key) {
    const a = this.analysers.get(key);
    if (!a) return 0;
    a.an.getByteTimeDomainData(a.buf);
    let sum = 0;
    for (const v of a.buf) { const x = (v - 128) / 128; sum += x * x; }
    return Math.sqrt(sum / a.buf.length);
  }

  // Qui parle ? Le volume retombe entre les syllabes : sans précaution, l'indicateur
  // vert clignote. On utilise donc deux seuils (plus haut pour commencer à parler que
  // pour continuer) et on garde le vert un court instant après le dernier son.
  measure() {
    const now = performance.now();
    const HOLD_MS = 400;
    const levels = new Map(); // id -> volume le plus fort de ses flux (micro)
    if (!this.muted && !this.noMic) levels.set(this.userId, this.level('me'));
    if (!this.deafened) {
      for (const key of this.analysers.keys()) {
        if (key === 'me') continue;
        const [uid, sid] = key.split('|');
        const kind = this.info.get(uid)?.streams?.[sid];
        if (kind === 'screen') continue;
        levels.set(uid, Math.max(levels.get(uid) || 0, this.level(key)));
      }
    }
    const next = new Set();
    for (const [id, lvl] of levels) {
      const start = id === this.userId ? 0.035 : 0.03;
      const threshold = this.speaking.has(id) ? start * 0.55 : start;
      if (lvl > threshold) this.lastVoice.set(id, now);
      const last = this.lastVoice.get(id);
      if (last !== undefined && now - last < HOLD_MS) next.add(id);
    }
    // Micro coupé, casque coupé ou personne partie : l'indicateur s'éteint tout de suite
    for (const id of this.lastVoice.keys()) if (!levels.has(id)) this.lastVoice.delete(id);
    const changed = next.size !== this.speaking.size || [...next].some(id => !this.speaking.has(id));
    this.speaking = next;
    if (changed) this.emit();
  }

  /* ------------------------- Contrôles locaux ---------------------------- */
  setMuted(v) {
    if (this.deafened && !v) this.deafened = false;
    this.muted = v;
    for (const t of this.mic?.getAudioTracks() || []) t.enabled = !v && this.transmit;
    for (const t of this.rawMic?.getAudioTracks() || []) t.enabled = !v;
    this.applyDeafen();
    this.publish();
    this.emit();
  }

  setDeafened(v) {
    this.deafened = v;
    if (v) { this._wasMuted = this.muted; this.muted = true; }
    else this.muted = !!this._wasMuted;
    for (const t of this.mic?.getAudioTracks() || []) t.enabled = !this.muted && this.transmit;
    for (const t of this.rawMic?.getAudioTracks() || []) t.enabled = !this.muted;
    this.applyDeafen();
    this.publish();
    this.emit();
  }

  /* Appui pour parler : ouvre / ferme le micro sans changer l'état « muet » */
  setTransmit(on) {
    on = !!on;
    if (this.transmit === on) return;
    this.transmit = on;
    for (const t of this.mic?.getAudioTracks() || []) t.enabled = !this.muted && on;
    if (!on) { this.lastVoice.delete(this.userId); this.speaking.delete(this.userId); this.emit(); }
  }

  /* Mini-jeux (games.js) : messages de partie pour tout le salon */
  sendGame(payload) {
    this.ch?.send({ type: 'broadcast', event: 'game', payload });
  }

  /* Soundboard : joue un son chez tout le monde dans le salon */
  sendSound(payload) {
    this.ch?.send({ type: 'broadcast', event: 'sound', payload });
  }

  applyDeafen() {
    if (this.master) this.master.gain.setTargetAtTime(this.deafened ? 0 : this.outVolume * VOICE_BASE_GAIN, this.out.currentTime, 0.02);
  }

  /* Intensité de la suppression de bruit : en direct, sans couper */
  setDenoiseStrength(v) {
    this.denoise = { ...this.denoise, strength: v };
    this.pipeline?.setStrength(v);
  }

  /* Change de micro ou de réglages sans couper l'appel */
  async setAudioConstraints(audio, denoise) {
    this.audioConstraints = audio;
    if (denoise) this.denoise = denoise;
    if (!this.mic) return;
    let fresh;
    let pipe;
    try {
      const raw = await navigator.mediaDevices.getUserMedia({ audio, video: false });
      pipe = await createMicPipeline(raw, this.denoise);
      this.rawMic?.getTracks().forEach(t => t.stop());
      this.pipeline?.close();
      this.rawMic = raw;
      this.pipeline = pipe;
      fresh = pipe.stream;
      for (const t of raw.getAudioTracks()) t.enabled = !this.muted;
    } catch (err) {
      console.warn(err);
      return;
    }
    const newTrack = fresh.getAudioTracks()[0];
    const old = this.mic.getAudioTracks()[0];
    newTrack.enabled = !this.muted && this.transmit;
    for (const peer of this.peers.values()) {
      const sender = old && peer.senders.get(old.id);
      if (sender) {
        await sender.replaceTrack(newTrack);
        peer.senders.delete(old.id);
        peer.senders.set(newTrack.id, sender);
      } else {
        peer.senders.set(newTrack.id, peer.pc.addTrack(newTrack, this.mic));
      }
    }
    if (old) { this.mic.removeTrack(old); old.stop(); }
    this.mic.addTrack(newTrack);
    for (const peer of this.peers.values()) this.tuneAudio(peer);
    this.noMic = false;
    this.analysers.delete('me');
    this.watchLevel('me', this.mic);
    this.publish();
  }

  addLocal(stream) {
    for (const peer of this.peers.values()) {
      for (const track of stream.getTracks()) peer.senders.set(track.id, peer.pc.addTrack(track, stream));
    }
  }

  removeLocal(stream) {
    for (const peer of this.peers.values()) {
      for (const track of stream.getTracks()) {
        const sender = peer.senders.get(track.id);
        if (sender) {
          try { peer.pc.removeTrack(sender); } catch { /* */ }
          peer.senders.delete(track.id);
        }
      }
    }
    for (const t of stream.getTracks()) t.stop();
  }

  // Caméra : la première fois, la piste est ajoutée à chaque connexion ; ensuite on
  // remplace seulement la piste (replaceTrack), sans renégocier : marche/arrêt instantanés.
  async setCamera(on, deviceId) {
    if (this._camBusy) return;
    this._camBusy = true;
    try {
      if (on && !this.cam) {
        const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
        if (deviceId) video.deviceId = { exact: deviceId };
        const track = (await navigator.mediaDevices.getUserMedia({ video, audio: false })).getVideoTracks()[0];
        if (this.closed) { track.stop(); return; }
        if (!this.camCarrier) this.camCarrier = new MediaStream();
        for (const t of this.camCarrier.getTracks()) this.camCarrier.removeTrack(t);
        this.camCarrier.addTrack(track);
        this.cam = new MediaStream([track]); // aperçu local
        this.emit();
        this.publish();
        for (const peer of this.peers.values()) {
          if (peer.camSender) {
            peer.camSender.replaceTrack(track).catch(err => console.warn('Caméra', err));
          } else {
            peer.camSender = peer.pc.addTrack(track, this.camCarrier);
            peer.senders.set(track.id, peer.camSender);
          }
        }
      } else if (!on && this.cam) {
        const tracks = this.cam.getTracks();
        this.cam = null;
        this.emit();
        this.publish();
        for (const peer of this.peers.values()) peer.camSender?.replaceTrack(null).catch(() => {});
        for (const t of tracks) { t.stop(); this.camCarrier?.removeTrack(t); }
      }
    } finally {
      this._camBusy = false;
      this.emit();
    }
  }

  async setScreen(on, withAudio = true) {
    if (on && !this.screen) {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30, max: 30 }, width: { max: 1920 }, height: { max: 1080 } },
        audio: withAudio,
      });
      // La qualité est choisie dans le sélecteur (qui répond avant ce point)
      const q = this.streamPreset();
      const vt = stream.getVideoTracks()[0];
      if (vt) {
        vt.contentHint = q.hint;
        vt.onended = () => this.setScreen(false);
        // On réduit à la source : moins d'images à capturer et à encoder
        await vt.applyConstraints({ width: { max: q.width }, height: { max: q.height }, frameRate: { max: q.fps } }).catch(() => {});
      }
      this.screen = stream;
      await this.publish();
      this.addLocal(stream);
      for (const peer of this.peers.values()) this.tuneScreen(peer);
    } else if (!on && this.screen) {
      const s = this.screen;
      this.screen = null;
      this.removeLocal(s);
    }
    this.publish();
    this.emit();
  }

  streamPreset() {
    // Mode jeu actif : toujours « fluide », le PC a déjà fort à faire
    const gm = typeof GM !== 'undefined' && GM.active;
    return STREAM_QUALITY[gm ? 'fluide' : this.streamQuality] || STREAM_QUALITY.fluide;
  }
  /* Chaque spectateur a son propre encodage (pair-à-pair) : on ne l'active que
     pour ceux qui regardent vraiment. Les anciennes versions ne disent pas ce
     qu'elles regardent : on leur envoie l'image comme avant. */
  tuneScreen(peer) {
    if (!this.screen) return;
    const q = this.streamPreset();
    const w = this.info.get(peer.id)?.watching;
    const active = Array.isArray(w) ? w.includes(this.userId) : true;
    for (const t of this.screen.getTracks()) {
      const sender = peer.senders.get(t.id);
      if (!sender || !sender.getParameters) continue;
      const p = sender.getParameters();
      if (!p.encodings || !p.encodings.length) p.encodings = [{}];
      const e = p.encodings[0];
      if (t.kind === 'video') {
        if (e.active === active && e.maxBitrate === q.bitrate && p.degradationPreference === q.keep) continue;
        e.maxBitrate = q.bitrate;
        e.maxFramerate = q.fps;
        p.degradationPreference = q.keep;
      } else if (e.active === active) continue;
      e.active = active;
      sender.setParameters(p).catch(() => {});
    }
  }

  /* --------------------------- Pour l'affichage -------------------------- */
  participants() {
    const list = [];
    list.push({
      id: this.userId,
      me: true,
      muted: this.muted || this.noMic,
      deafened: this.deafened,
      speaking: this.speaking.has(this.userId),
      camera: this.cam,
      screen: this.screen,
      state: 'connected',
    });
    const ids = new Set([...this.info.keys(), ...this.peers.keys()]);
    ids.delete(this.userId);
    for (const id of ids) {
      const info = this.info.get(id) || {};
      const peer = this.peers.get(id);
      let camera = null;
      let screen = null;
      if (peer) {
        for (const [sid, stream] of peer.streams) {
          const live = stream.getVideoTracks().some(t => t.readyState === 'live' && !t.muted);
          if (!live) continue;
          // Flux qui n'est plus annoncé (caméra coupée) : on ne l'affiche plus, sans attendre
          if (info.streams && !info.streams[sid]) continue;
          const kind = info.streams?.[sid] || 'camera';
          if (kind === 'screen') screen = stream;
          else if (kind === 'camera') camera = stream;
        }
      }
      list.push({
        id,
        me: false,
        muted: !!info.muted,
        deafened: !!info.deafened,
        speaking: this.speaking.has(id),
        camera,
        screen,
        live: Object.values(info.streams || {}).includes('screen'), // stream annoncé, même s'il n'est pas regardé
        watched: this.watched.has(id),
        state: peer ? peer.pc.connectionState : 'new',
      });
    }
    return list;
  }

  emit() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0;
      if (!this.closed) this.onChange(this);
    });
  }

  /* ------------------------------ Mode jeu ------------------------------ */
  setLowPower(on) {
    on = !!on;
    if (this.lowPower === on) return;
    this.lowPower = on;
    for (const peer of this.peers.values()) this.tuneAudio(peer);
    this.restartMeter();
    this.applyVideoPause();
  }
  videoPaused() { return this.lowPower && document.hidden; }
  restartMeter() {
    clearInterval(this.meterTimer);
    if (this.closed) return;
    // Midcord caché derrière le jeu : on mesure qui parle 5 fois moins souvent
    this.meterTimer = setInterval(() => this.measure(), this.videoPaused() ? 600 : 120);
  }
  tuneAudio(peer) {
    for (const t of this.mic?.getAudioTracks() || []) {
      const sender = peer.senders.get(t.id);
      if (!sender || !sender.getParameters) continue;
      const p = sender.getParameters();
      if (!p.encodings || !p.encodings.length) p.encodings = [{}];
      if (this.lowPower) p.encodings[0].maxBitrate = 20000; else delete p.encodings[0].maxBitrate;
      sender.setParameters(p).catch(() => {});
    }
  }
  /* Caméras et streams en pause tant que Midcord est caché (rien à décoder ni afficher) */
  applyVideoPause() {
    const pause = this.videoPaused();
    for (const peer of this.peers.values()) {
      for (const [sid, stream] of peer.streams) {
        const screen = this.isScreenStream(peer.id, sid);
        for (const t of stream.getVideoTracks()) t.enabled = !pause && (!screen || this.watched.has(peer.id));
      }
    }
  }

  async leave() {
    this.closed = true;
    document.removeEventListener('visibilitychange', this._onVis);
    clearInterval(this.meterTimer);
    for (const id of [...this.peers.keys()]) this.closePeer(id);
    for (const s of [this.mic, this.rawMic, this.cam, this.screen]) s?.getTracks().forEach(t => t.stop());
    this.pipeline?.close();
    this.analysers.clear();
    if (this.out) this.out.close().catch(() => {});
    try { await this.ch?.untrack(); } catch { /* */ }
    if (this.ch) this.sb.removeChannel(this.ch);
  }
}
