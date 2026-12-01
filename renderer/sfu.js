'use strict';
/* =====================================================================
 *  Midcord — salons vocaux par relais LiveKit Cloud (SFU)
 *
 *  En pair-à-pair, chacun envoie sa voix, sa caméra et son stream à TOUS
 *  les autres : la connexion montante sature vite. Avec le relais, chacun
 *  envoie une seule fois ; LiveKit redistribue.
 *
 *  Ce qui change : le son et l'image passent par LiveKit.
 *  Ce qui ne change pas : la présence (micro coupé, qui streame…), la
 *  soundboard et les mini-jeux restent sur le canal Supabase du salon ; le
 *  traitement du micro (suppression de bruit, appui pour parler), les volumes
 *  par personne, les streams à la demande et le mode jeu marchent pareil.
 *
 *  Le jeton d'accès vient de la fonction Supabase « midcord-livekit »
 *  (supabase/functions/midcord-livekit). Sans elle : pair-à-pair comme avant.
 * ===================================================================== */

/* Jeton LiveKit pour un salon de serveur (null si le relais n'est pas en place) */
const SFU = { off: 0, lastError: '' };
async function sfuToken(roomId) {
  if (!/^ch-/.test(roomId) || !window.LivekitClient) return null;
  if (settings.sfu === 'off') return null;
  if (Date.now() < SFU.off) return null; // relais absent il y a peu : on ne redemande pas à chaque fois
  try {
    const { data, error } = await sb.functions.invoke('midcord-livekit', { body: { room: roomId } });
    if (error || !data || !data.url || !data.token) {
      let msg = '';
      try { msg = (await error?.context?.json?.())?.error || ''; } catch { /* */ }
      SFU.lastError = msg || (error && error.message) || 'indisponible';
      // fonction pas déployée ou LiveKit pas configuré : on réessaiera dans 10 minutes
      if (!msg || /configur/i.test(msg)) SFU.off = Date.now() + 10 * 60 * 1000;
      return null;
    }
    return data;
  } catch (err) {
    SFU.lastError = err.message || String(err);
    return null;
  }
}

class SfuVoiceRoom extends VoiceRoom {
  constructor(opts) {
    super(opts);
    this.sfu = true;
    this.lkUrl = opts.lkUrl;
    this.lkToken = opts.lkToken;
    this.lk = null;
    this.pubs = {}; // mic, camera, screen, screenAudio → LocalTrackPublication
  }

  /* ------------------------------ Démarrage ------------------------------ */
  async start() {
    await super.start(); // micro + traitement, canal Supabase (présence, soundboard, jeux)
    const LK = window.LivekitClient;
    const room = this.lk = new LK.Room({ adaptiveStream: false, dynacast: true, disconnectOnPageLeave: true });
    const E = LK.RoomEvent;
    room.on(E.ParticipantConnected, p => { for (const pub of p.trackPublications.values()) this.decide(pub, p); this.emit(); });
    room.on(E.ParticipantDisconnected, p => { this.closePeer(p.identity); this.emit(); });
    room.on(E.TrackPublished, (pub, p) => { this.decide(pub, p); this.emit(); });
    room.on(E.TrackUnpublished, (pub, p) => this.dropTrack(pub, p));
    room.on(E.TrackSubscribed, (track, pub, p) => this.gotTrack(track, pub, p));
    room.on(E.TrackUnsubscribed, (track, pub, p) => this.dropTrack(pub, p));
    room.on(E.TrackMuted, () => this.emit());
    room.on(E.TrackUnmuted, () => this.emit());
    room.on(E.Reconnecting, () => { this.reconnecting = true; this.emit(); });
    room.on(E.Reconnected, () => { this.reconnecting = false; this.emit(); });
    room.on(E.Disconnected, () => { if (!this.closed) { this.lkDown = true; this.emit(); } });
    await room.connect(this.lkUrl, this.lkToken, { autoSubscribe: false });
    if (this.closed) { room.disconnect(); return; }
    const mic = this.mic && this.mic.getAudioTracks()[0];
    if (mic) this.pubs.mic = await room.localParticipant.publishTrack(mic, { source: LK.Track.Source.Microphone, name: 'mic', dtx: true, red: true });
    this.tuneSfuAudio();
    for (const p of room.remoteParticipants.values()) for (const pub of p.trackPublications.values()) this.decide(pub, p);
    this.emit();
  }

  // Présence : on annonce qu'on passe par le relais (pour prévenir en cas de mélange)
  publish() {
    if (!this.ch || this.closed) return;
    const streams = {};
    if (this.mic) streams[this.mic.id] = 'mic';
    if (this.cam && this.camCarrier) streams[this.camCarrier.id] = 'camera';
    if (this.screen) streams[this.screen.id] = 'screen';
    return this.ch.track({ user: this.userId, muted: this.muted || this.noMic, deafened: this.deafened, streams, watching: [...this.watched], sfu: true, at: Date.now() });
  }

  /* Plus de connexions pair-à-pair */
  syncPeers() {
    if (this.closed) return;
    const state = this.ch.presenceState();
    this.info = new Map();
    for (const [key, metas] of Object.entries(state)) {
      if (metas.length) this.info.set(key, metas.reduce((a, b) => ((b.at || 0) >= (a.at || 0) ? b : a)));
    }
    for (const uid of [...this.watched]) {
      if (!Object.values(this.info.get(uid)?.streams || {}).includes('screen')) this.watched.delete(uid);
    }
    this.resubscribeAll();
    this.applyStreamGains();
    this.emit();
  }
  createPeer() { return null; }
  onSignal() {}
  send() {}
  tuneScreen() {}
  tuneAudio() {}

  /* ------------------------------ Pistes des autres ------------------------------ */
  keyOf(pub) {
    const S_ = window.LivekitClient.Track.Source;
    return { [S_.Microphone]: 'mic', [S_.Camera]: 'camera', [S_.ScreenShare]: 'screen', [S_.ScreenShareAudio]: 'screen-audio' }[pub.source] || (pub.kind === 'audio' ? 'mic' : 'camera');
  }
  peerOf(uid) {
    let p = this.peers.get(uid);
    if (!p) { p = { id: uid, audioEls: new Map(), streams: new Map() }; this.peers.set(uid, p); }
    return p;
  }
  // Ce qu'on reçoit : toujours les voix ; les caméras sauf Midcord caché en mode jeu ;
  // les streams seulement si on les regarde (sinon ni image ni son ne sont téléchargés)
  decide(pub, participant) {
    const key = this.keyOf(pub);
    const uid = participant.identity;
    let want = true;
    if (key === 'camera') want = !this.videoPaused();
    if (key === 'screen') want = this.watched.has(uid) && !this.videoPaused();
    if (key === 'screen-audio') want = this.watched.has(uid);
    const desired = typeof pub.isDesired === 'boolean' ? pub.isDesired : pub.isSubscribed; // déjà demandé ?
    if (desired !== want) { try { pub.setSubscribed(want); } catch (err) { console.warn('LiveKit', err); } }
  }
  resubscribeAll() {
    if (!this.lk) return;
    for (const p of this.lk.remoteParticipants.values()) for (const pub of p.trackPublications.values()) this.decide(pub, p);
  }
  gotTrack(track, pub, participant) {
    const key = this.keyOf(pub);
    const peer = this.peerOf(participant.identity);
    const stream = new MediaStream([track.mediaStreamTrack]);
    this.detachAudio(peer, key);
    peer.streams.set(key, stream);
    if (track.kind === 'audio') this.attachAudioKey(peer, key, stream);
    this.applyStreamGains();
    this.emit();
  }
  dropTrack(pub, participant) {
    const peer = this.peers.get(participant.identity);
    if (!peer) return;
    const key = this.keyOf(pub);
    peer.streams.delete(key);
    this.detachAudio(peer, key);
    this.emit();
  }
  attachAudioKey(peer, key, stream) {
    // Élément muet : Chromium ne fait circuler le son d'un flux distant que s'il est « lu »
    const el = new Audio();
    el.muted = true;
    el.srcObject = stream;
    document.getElementById('audio-sink').append(el);
    el.play().catch(() => {});
    const ctx = this.outCtx();
    const src = ctx.createMediaStreamSource(stream);
    const gain = ctx.createGain();
    gain.gain.value = this.gainOf(peer.id, key);
    src.connect(gain).connect(this.master);
    peer.audioEls.set(key, { el, src, gain });
    if (key === 'mic') this.watchLevel(`${peer.id}|mic`, stream); // qui parle (pas le son des streams)
  }
  isScreenStream(uid, key) { return key === 'screen' || key === 'screen-audio'; }
  closePeer(uid) {
    const peer = this.peers.get(uid);
    if (!peer) return;
    for (const key of [...peer.audioEls.keys()]) this.detachAudio(peer, key);
    this.peers.delete(uid);
    this.speaking.delete(uid);
    this.lastVoice.delete(uid);
  }

  setWatching(uid, on) { super.setWatching(uid, on); this.resubscribeAll(); }
  applyVideoPause() { this.resubscribeAll(); this.applyStreamGains(); }
  setLowPower(on) {
    on = !!on;
    if (this.lowPower === on) return;
    this.lowPower = on;
    this.tuneSfuAudio();
    this.restartMeter();
    this.applyVideoPause();
  }
  // Mode jeu : voix plus légère (20 kb/s)
  tuneSfuAudio() {
    const sender = this.pubs.mic && this.pubs.mic.track && this.pubs.mic.track.sender;
    if (!sender || !sender.getParameters) return;
    const p = sender.getParameters();
    if (!p.encodings || !p.encodings.length) return;
    if (this.lowPower) p.encodings[0].maxBitrate = 20000; else delete p.encodings[0].maxBitrate;
    sender.setParameters(p).catch(() => {});
  }

  /* ------------------------------ Mes pistes ------------------------------ */
  async unpublish(name) {
    const pub = this.pubs[name];
    delete this.pubs[name];
    if (pub && pub.track && this.lk) { try { await this.lk.localParticipant.unpublishTrack(pub.track, false); } catch (err) { console.warn('LiveKit', err); } }
  }

  // Partage d'écran (appelé par setScreen de VoiceRoom) : image + son du PC
  async addLocal(stream) {
    if (!this.lk || stream !== this.screen) return;
    const LK = window.LivekitClient;
    const q = this.streamPreset();
    const v = stream.getVideoTracks()[0];
    const a = stream.getAudioTracks()[0];
    if (v) this.pubs.screen = await this.lk.localParticipant.publishTrack(v, {
      source: LK.Track.Source.ScreenShare, name: 'screen', simulcast: false,
      videoEncoding: { maxBitrate: q.bitrate, maxFramerate: q.fps }, degradationPreference: q.keep,
    });
    if (a) this.pubs.screenAudio = await this.lk.localParticipant.publishTrack(a, { source: LK.Track.Source.ScreenShareAudio, name: 'screen-audio', dtx: false });
  }
  async removeLocal(stream) {
    await this.unpublish('screen');
    await this.unpublish('screenAudio');
    for (const t of stream.getTracks()) t.stop();
  }

  async setCamera(on, deviceId) {
    if (this._camBusy) return;
    this._camBusy = true;
    try {
      if (on && !this.cam) {
        const video = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } };
        if (deviceId) video.deviceId = { exact: deviceId };
        const track = (await navigator.mediaDevices.getUserMedia({ video, audio: false })).getVideoTracks()[0];
        if (this.closed) { track.stop(); return; }
        this.camCarrier = new MediaStream([track]);
        this.cam = new MediaStream([track]); // aperçu local
        this.emit();
        this.publish();
        if (this.lk) this.pubs.camera = await this.lk.localParticipant.publishTrack(track, {
          source: window.LivekitClient.Track.Source.Camera, name: 'camera', simulcast: true,
          videoEncoding: { maxBitrate: 1_200_000, maxFramerate: 30 },
        });
      } else if (!on && this.cam) {
        const tracks = this.cam.getTracks();
        this.cam = null;
        this.emit();
        this.publish();
        await this.unpublish('camera');
        for (const t of tracks) t.stop();
      }
    } catch (err) {
      console.warn('Caméra', err);
      throw err;
    } finally {
      this._camBusy = false;
      this.emit();
    }
  }

  /* Change de micro ou de réglages sans couper l'appel */
  async setAudioConstraints(audio, denoise) {
    this.audioConstraints = audio;
    if (denoise) this.denoise = denoise;
    if (!this.mic) return;
    let raw, pipe;
    try {
      raw = await navigator.mediaDevices.getUserMedia({ audio, video: false });
      pipe = await createMicPipeline(raw, this.denoise);
    } catch (err) {
      console.warn(err);
      return;
    }
    this.rawMic?.getTracks().forEach(t => t.stop());
    this.pipeline?.close();
    this.rawMic = raw;
    this.pipeline = pipe;
    for (const t of raw.getAudioTracks()) t.enabled = !this.muted;
    const fresh = pipe.stream.getAudioTracks()[0];
    const old = this.mic.getAudioTracks()[0];
    fresh.enabled = !this.muted && this.transmit;
    await this.unpublish('mic');
    if (this.lk) this.pubs.mic = await this.lk.localParticipant.publishTrack(fresh, { source: window.LivekitClient.Track.Source.Microphone, name: 'mic', dtx: true, red: true });
    this.tuneSfuAudio();
    if (old) { this.mic.removeTrack(old); old.stop(); }
    this.mic.addTrack(fresh);
    this.noMic = false;
    this.analysers.delete('me');
    this.watchLevel('me', this.mic);
    this.publish();
  }

  /* ------------------------------ Affichage ------------------------------ */
  participants() {
    const list = [{
      id: this.userId, me: true, muted: this.muted || this.noMic, deafened: this.deafened,
      speaking: this.speaking.has(this.userId), camera: this.cam, screen: this.screen,
      state: this.lkDown ? 'failed' : this.reconnecting ? 'connecting' : 'connected',
    }];
    const inLk = new Set(this.lk ? [...this.lk.remoteParticipants.keys()] : []);
    const ids = new Set([...this.info.keys(), ...this.peers.keys(), ...inLk]);
    ids.delete(this.userId);
    const liveVideo = s => s && s.getVideoTracks().some(t => t.readyState === 'live' && !t.muted);
    for (const id of ids) {
      const info = this.info.get(id) || {};
      const peer = this.peers.get(id);
      const cam = peer && peer.streams.get('camera');
      const scr = peer && peer.streams.get('screen');
      list.push({
        id, me: false,
        muted: !!info.muted, deafened: !!info.deafened,
        speaking: this.speaking.has(id),
        camera: liveVideo(cam) ? cam : null,
        screen: liveVideo(scr) ? scr : null,
        live: Object.values(info.streams || {}).includes('screen'),
        watched: this.watched.has(id),
        state: inLk.has(id) ? 'connected' : 'new',
      });
    }
    return list;
  }

  async leave() {
    this.closed = true;
    try { this.lk && (await this.lk.disconnect()); } catch { /* */ }
    await super.leave();
  }
}
