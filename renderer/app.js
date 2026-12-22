'use strict';
/* =====================================================================
 *  Midcord — cœur de l'appli : connexion, données, temps réel, vocal
 * ===================================================================== */

/* ------------------------------ Réglages ------------------------------ */
const LS = {
  get(k, d) { try { const v = localStorage.getItem('ec:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('ec:' + k, JSON.stringify(v)); } catch { /* */ } },
};

const settings = Object.assign({
  micId: '', speakerId: '', camId: '',
  noiseSuppression: true, echoCancellation: true, autoGain: true,
  denoise: true, denoiseStrength: 0.5,
  font: '', fontSize: 15, localMutes: {},
  notifications: true, sounds: true,
  gameMode: 'auto', gameLightDenoise: true, gameExes: [], showNameplates: true,
  inputMode: 'voice', pttKey: null, pttDelay: 200, soundboard: true, soundboardVolume: 0.7, linkPreviews: true,
  status: 'online',
  volumes: {},
  outputVolume: 1,
}, LS.get('settings', {}));
// 1.7.2 : le niveau de base des voix est doublé. Les volumes déjà montés
// au-dessus de 100 % sont divisés par deux pour garder le même rendu.
if (!settings.voiceGainV2) {
  if (settings.outputVolume > 1) settings.outputVolume /= 2;
  for (const [k, v] of Object.entries(settings.volumes || {})) if (v > 1) settings.volumes[k] = v / 2;
  settings.voiceGainV2 = true;
  LS.set('settings', settings);
}
function saveSettings() { LS.set('settings', settings); Sounds.setEnabled(settings.sounds); }
Sounds.setEnabled(settings.sounds);

// Mode jeu (gamemode.js) : la suppression de bruit de Chromium, plus légère, remplace celle de Midcord
const gameLight = () => typeof GM !== 'undefined' && GM.active && settings.gameLightDenoise !== false;
function denoiseOptions() { return { on: !!settings.denoise && !gameLight(), strength: Number(settings.denoiseStrength ?? 0.5) }; }
function audioConstraints() {
  const a = {
    echoCancellation: settings.echoCancellation,
    noiseSuppression: settings.noiseSuppression || (gameLight() && !!settings.denoise),
    autoGainControl: settings.autoGain,
  };
  if (settings.micId) a.deviceId = { exact: settings.micId };
  return a;
}

function getConfig() {
  const base = window.EDNID_CONFIG || {};
  if (base.supabaseUrl && base.supabaseAnonKey) return { ...base, baked: true };
  const saved = LS.get('config', null);
  if (saved && saved.supabaseUrl && saved.supabaseAnonKey) return { ...base, ...saved, baked: false };
  return null;
}

/* ------------------------------ État ---------------------------------- */
let sb = null;
let CFG = null;
const S = {
  me: null,
  profiles: new Map(),
  servers: [],
  channels: new Map(),      // serverId -> salons
  members: new Map(),       // serverId -> [userId]
  friends: [],
  threads: [],              // { id, other, last_message_at }
  view: { kind: 'home', tab: 'online' },
  lastChannel: LS.get('lastChannel', {}),
  messages: new Map(),      // clé -> { list, loaded, hasMore, loading }
  unread: new Set(),
  mentions: new Map(),       // clé -> nombre de mentions non lues
  presence: new Map(),      // userId -> meta
  voice: null,
  selfMuted: false,
  selfDeafened: false,
  typing: new Map(),        // userId -> timer (vue courante)
  replyTo: null,
  pendingFiles: [],
  ignoredCalls: new Set(),
  showMembers: LS.get('showMembers', true),
  stageFocus: null,
  roles: new Map(),         // serverId -> rôles
  memberRoles: new Map(),   // serverId -> Map(userId -> Set(roleId))
  memberInfo: new Map(),    // serverId -> Map(userId -> { nickname, avatar_url, timeout_until, joined_at })
  categories: new Map(),    // serverId -> catégories
  reactions: new Map(),     // messageId -> Map(emoji -> Set(userId))
  collapsed: new Set(LS.get('collapsed', [])),
  search: null,             // { key, query, results }
  myEmail: '',
};
const $ = sel => document.querySelector(sel);

/* ------------------------------ Démarrage ----------------------------- */
async function boot() {
  CFG = getConfig();
  if (!CFG) return showSetup();
  if (!window.supabase || !window.supabase.createClient) {
    $('#app').replaceChildren(h('div', { class: 'fatal' }, 'Bibliothèque Supabase manquante (renderer/vendor/supabase.js). Lance "npm install".'));
    return;
  }
  sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'ednid-chat-auth' },
    realtime: { params: { eventsPerSecond: 20 } },
  });
  sb.auth.onAuthStateChange(event => {
    if (event === 'SIGNED_OUT') location.reload();
  });
  const { data: { session } } = await sb.auth.getSession();
  if (!session) return showAuth();
  try {
    await startApp(session);
  } catch (err) {
    console.error(err);
    $('#app').replaceChildren(h('div', { class: 'fatal' },
      h('h2', null, 'Impossible de charger Midcord'),
      h('p', null, friendlyError(err)),
      h('p', { class: 'muted' }, 'As-tu bien lancé le fichier supabase/schema.sql dans ton projet Supabase ?'),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => location.reload() }, 'Réessayer'),
        h('button', { class: 'btn ghost', onclick: async () => { await sb.auth.signOut(); location.reload(); } }, 'Se déconnecter'))));
  }
}

function friendlyError(err) {
  const msg = (err && (err.message || err.error_description || err.toString())) || 'Erreur inconnue';
  const map = [
    [/Invalid login credentials/i, 'E-mail ou mot de passe incorrect.'],
    [/Email not confirmed/i, "Ton adresse e-mail n'est pas encore confirmée : ouvre le lien reçu par e-mail."],
    [/User already registered/i, 'Un compte existe déjà avec cet e-mail.'],
    [/Password should be at least/i, 'Le mot de passe doit faire au moins 6 caractères.'],
    [/Unable to validate email|invalid format/i, 'Adresse e-mail invalide.'],
    [/rate limit/i, 'Trop de tentatives, réessaie dans quelques minutes.'],
    [/Failed to fetch|NetworkError|network/i, 'Pas de connexion au serveur. Vérifie ta connexion internet.'],
    [/Database error saving new user/i, "Ce nom d'utilisateur est peut-être déjà pris."],
    [/duplicate key|23505/i, 'Cet élément existe déjà.'],
    [/row-level security/i, "Tu n'as pas la permission de faire ça."],
    [/Payload too large|exceeded the maximum/i, 'Fichier trop lourd (50 Mo maximum).'],
  ];
  for (const [re, fr] of map) if (re.test(msg)) return fr;
  return msg;
}

/* ------------------------- Écran de configuration --------------------- */
function showSetup() {
  const url = h('input', { class: 'input', placeholder: 'https://xxxx.supabase.co' });
  const key = h('textarea', { class: 'input', rows: 3, placeholder: 'eyJhbGciOi…' });
  const err = h('div', { class: 'form-error' });
  const save = () => {
    const u = url.value.trim().replace(/\/+$/, '');
    const k = key.value.trim();
    if (!/^https:\/\/.+/.test(u) || k.length < 20) { err.textContent = "Colle l'URL et la clé anon de ton projet Supabase."; return; }
    LS.set('config', { supabaseUrl: u, supabaseAnonKey: k });
    location.reload();
  };
  $('#app').replaceChildren(h('div', { class: 'auth-wrap' }, h('div', { class: 'auth-card' },
    h('div', { class: 'auth-logo' }, brandMark(56)),
    h('h1', null, 'Configurer Midcord'),
    h('p', { class: 'muted' }, 'Indique le projet Supabase qui relie tes amis et toi (Project Settings → API).'),
    h('label', null, 'URL du projet'), url,
    h('label', null, 'Clé « anon public »'), key,
    err,
    h('button', { class: 'btn full', onclick: save }, 'Continuer'))));
}

function brandMark(size = 40) {
  const el = h('div', { class: 'brand', style: { width: size + 'px', height: size + 'px' } });
  el.innerHTML = `<svg viewBox="0 0 64 64" width="${size}" height="${size}"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8b6cff"/><stop offset="1" stop-color="#5b3df5"/></linearGradient></defs><rect width="64" height="64" rx="18" fill="url(#bg)"/><path d="M17 20a6 6 0 0 1 6-6h18a6 6 0 0 1 6 6v14a6 6 0 0 1-6 6H31l-9 8v-8h1a6 6 0 0 1-6-6z" fill="#fff"/><rect x="24" y="21" width="16" height="3.5" rx="1.75" fill="#6a4cf7"/><rect x="24" y="28" width="11" height="3.5" rx="1.75" fill="#6a4cf7"/></svg>`;
  return el;
}

/* ------------------------------ Connexion ----------------------------- */
function showAuth(mode = 'login') {
  const email = h('input', { class: 'input', type: 'email', placeholder: 'toi@exemple.fr', autocomplete: 'email' });
  const pass = h('input', { class: 'input', type: 'password', placeholder: '••••••••', autocomplete: mode === 'login' ? 'current-password' : 'new-password' });
  const uname = h('input', { class: 'input', placeholder: 'ex. hiryonn', maxlength: 32 });
  const dname = h('input', { class: 'input', placeholder: 'Comment les autres te verront', maxlength: 32 });
  const err = h('div', { class: 'form-error' });
  const info = h('div', { class: 'form-info' });
  const btn = h('button', { class: 'btn full', type: 'submit' }, mode === 'login' ? 'Se connecter' : 'Créer mon compte');

  const submit = async e => {
    e.preventDefault();
    err.textContent = ''; info.textContent = '';
    btn.disabled = true;
    try {
      if (mode === 'login') {
        const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
        if (error) throw error;
        location.reload();
      } else {
        const u = uname.value.trim();
        if (!/^[a-zA-Z0-9_.]{2,32}$/.test(u)) throw new Error("Nom d'utilisateur : 2 à 32 caractères, lettres, chiffres, _ et . uniquement.");
        const { data: free, error: e1 } = await sb.rpc('username_available', { name: u });
        if (e1) throw e1;
        if (!free) throw new Error("Ce nom d'utilisateur est déjà pris.");
        const { data, error } = await sb.auth.signUp({
          email: email.value.trim(),
          password: pass.value,
          options: { data: { username: u, display_name: dname.value.trim() || u } },
        });
        if (error) throw error;
        if (data.session) location.reload();
        else info.textContent = 'Compte créé ! Ouvre le lien de confirmation reçu par e-mail, puis connecte-toi.';
      }
    } catch (ex) {
      err.textContent = friendlyError(ex);
    } finally {
      btn.disabled = false;
    }
  };

  const fields = mode === 'login'
    ? [h('label', null, 'E-mail'), email, h('label', null, 'Mot de passe'), pass]
    : [h('label', null, 'E-mail'), email, h('label', null, "Nom d'utilisateur"), uname,
      h('label', null, "Nom d'affichage"), dname, h('label', null, 'Mot de passe'), pass];

  $('#app').replaceChildren(h('div', { class: 'auth-wrap' },
    h('form', { class: 'auth-card', onsubmit: submit },
      h('div', { class: 'auth-logo' }, brandMark(56)),
      h('h1', null, mode === 'login' ? 'Content de te revoir !' : 'Créer un compte'),
      h('p', { class: 'muted' }, mode === 'login' ? 'Connecte-toi pour retrouver tes serveurs et tes amis.' : 'Rejoins tes amis sur Midcord.'),
      fields, err, info, btn,
      h('p', { class: 'auth-switch' },
        mode === 'login' ? 'Pas encore de compte ? ' : 'Déjà un compte ? ',
        h('a', { href: '#', onclick: ev => { ev.preventDefault(); showAuth(mode === 'login' ? 'register' : 'login'); } },
          mode === 'login' ? "S'inscrire" : 'Se connecter')))));
  email.focus();
}

/* ------------------------------ Appli --------------------------------- */
async function startApp(session) {
  const uid = session.user.id;
  let me = null;
  for (let i = 0; i < 5 && !me; i++) {
    const { data, error } = await sb.from('profiles').select('*').eq('id', uid).maybeSingle();
    if (error) throw error;
    me = data;
    if (!me) await new Promise(r => setTimeout(r, 600));
  }
  if (!me) throw new Error('Profil introuvable.');
  S.me = me;
  S.profiles.set(me.id, me);
  // Base mise à jour en 1.3 (forums, émojis…) ? Sinon on reste compatible avec l'ancienne.
  S.v13 = !(await sb.from('posts').select('id').limit(1)).error;

  S.v16 = !!S.me && 'nameplate' in S.me; // 1.6 : colonne profiles.nameplate présente
  S.v17 = !!S.me && 'custom_frame' in S.me; // 1.7 : cadres et nameplates importés
  await loadPrefs(); // 1.5 : préférences synchronisées (dossiers, notifications) — renderer/notify.js
  renderShell();
  if (S.v13 && !S.v15) setTimeout(() => toast('Sondages, fils, évènements, soundboard et webhooks arrivent dès que le fichier supabase/schema.sql est relancé dans Supabase.', 'info', 9000), 1500);
  if (!S.v13) setTimeout(() => toast('Forums, annonces, émojis et super réactions arrivent dès que le fichier supabase/schema.sql est relancé dans Supabase.', 'info', 9000), 1500);
  await Promise.all([loadServers(), loadFriends(), loadThreads()]);
  loadReads().catch(err => console.warn('Non-lus', err));
  loadMyInterests().catch(() => {});
  subscribeDb();
  startPresence();
  startLauncherActivity().catch(() => {}); // activité Ednid Factory des amis (renderer/launcher.js)
  communityInit().then(() => { if (S.view.kind === 'server') maybeOnboarding(S.view.serverId); }).catch(() => {}); // AutoMod, accueil, rôles par réaction (renderer/community.js)
  bmInit().catch(err => console.warn('Better Midcord', err));
  initGameMode(); // mode jeu (renderer/gamemode.js) // thèmes et plugins (renderer/better.js)
  if (window.ednid) window.ednid.onScreenPick(list => showScreenPicker(list));

  window.addEventListener('focus', () => { clearUnread(currentKey()); renderRail(); renderSidebar(); });
  window.addEventListener('online', () => { loadServers(); loadFriends(); loadThreads(); reloadCurrentMessages(); });
  document.addEventListener('keydown', globalKeys);
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});

  go({ kind: 'home', tab: 'online' });

  // Premier lancement d'une nouvelle version : bandeau « Mise à jour installée » et ses notes
  // (lues dans le catalogue d'Ednid Factory, renderer/whatsnew.js)
  if (window.EdnidWhatsNew && window.ednid && window.ednid.version) {
    window.ednid.version()
      .then(version => EdnidWhatsNew.show({ appId: 'ednid-chat', appName: 'Midcord', version }))
      .catch(() => {});
  }
}

function globalKeys(e) {
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'm') { e.preventDefault(); toggleMute(); }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'd') { e.preventDefault(); toggleDeafen(); }
}

/* ------------------------------ Profils ------------------------------- */
async function ensureProfiles(ids) {
  const missing = [...new Set(ids)].filter(id => id && !S.profiles.has(id));
  if (!missing.length) return;
  for (let i = 0; i < missing.length; i += 100) {
    const { data } = await sb.from('profiles').select('*').in('id', missing.slice(i, i + 100));
    for (const p of data || []) S.profiles.set(p.id, p);
  }
}
function profile(id) {
  return S.profiles.get(id) || { id, username: 'inconnu', display_name: 'Utilisateur', avatar_url: null, status_text: '' };
}
function nameOf(id) {
  const p = profile(id);
  return p.display_name || p.username;
}
function statusOf(id) {
  const m = S.presence.get(id);
  return m ? (m.status || 'online') : 'offline';
}
const STATUS_LABEL = { online: 'En ligne', idle: 'Absent', dnd: 'Ne pas déranger', offline: 'Hors ligne' };

/* ------------------------------ Données ------------------------------- */
async function loadServers() {
  const { data: mem, error } = await sb.from('server_members').select('*').eq('user_id', S.me.id).order('joined_at');
  if (error) throw error;
  S.myMembership = new Map((mem || []).map(r => [r.server_id, r])); // accueil et règles (community.js)
  const ids = (mem || []).map(r => r.server_id);
  if (!ids.length) {
    S.servers = [];
    S.channels.clear();
  } else {
    const [{ data: servers }, { data: channels }, { data: cats }, { data: roles }] = await Promise.all([
      sb.from('servers').select('*').in('id', ids),
      sb.from('channels').select('*').in('server_id', ids).order('position').order('created_at'),
      sb.from('categories').select('*').in('server_id', ids).order('position').order('created_at'),
      sb.from('roles').select('*').in('server_id', ids).order('position', { ascending: false }),
    ]);
    S.categories.clear();
    for (const c of cats || []) {
      if (!S.categories.has(c.server_id)) S.categories.set(c.server_id, []);
      S.categories.get(c.server_id).push(c);
    }
    S.roles.clear();
    for (const r of roles || []) {
      if (!S.roles.has(r.server_id)) S.roles.set(r.server_id, []);
      S.roles.get(r.server_id).push(r);
    }
    const order = new Map(ids.map((id, i) => [id, i]));
    S.servers = (servers || []).sort((a, b) => order.get(a.id) - order.get(b.id));
    await loadExpressions(ids).catch(() => {});
    S.channels.clear();
    for (const c of channels || []) {
      if (!S.channels.has(c.server_id)) S.channels.set(c.server_id, []);
      S.channels.get(c.server_id).push(c);
    }
  }
  if (!ids.length) await loadExpressions([]);
  if (S.view.kind === 'server') {
    if (!S.servers.some(s => s.id === S.view.serverId)) go({ kind: 'home', tab: 'online' });
    else if (S.view.channelId && !channelById(S.view.channelId)) openServer(S.view.serverId);
  }
  renderRail();
  renderSidebar();
  if (S.view.kind === 'server') { renderMembers(); refreshMessages(); }
}

async function loadMembers(serverId) {
  const [{ data }, { data: mr }] = await Promise.all([
    sb.from('server_members').select('user_id, nickname, avatar_url, timeout_until, joined_at').eq('server_id', serverId),
    sb.from('member_roles').select('user_id, role_id').eq('server_id', serverId),
  ]);
  const ids = (data || []).map(r => r.user_id);
  await ensureProfiles(ids);
  S.members.set(serverId, ids);
  S.memberInfo.set(serverId, new Map((data || []).map(r => [r.user_id, r])));
  const byUser = new Map();
  for (const r of mr || []) {
    if (!byUser.has(r.user_id)) byUser.set(r.user_id, new Set());
    byUser.get(r.user_id).add(r.role_id);
  }
  S.memberRoles.set(serverId, byUser);
  if (S.view.kind === 'server' && S.view.serverId === serverId) {
    renderMembers();
    renderSidebar();
    refreshMessages();
    refreshComposerState();
  }
  window.dispatchEvent(new CustomEvent('members-loaded', { detail: serverId }));
}

async function loadFriends() {
  const { data } = await sb.from('friendships').select('*').order('created_at');
  S.friends = data || [];
  await ensureProfiles(S.friends.flatMap(f => [f.requester, f.addressee]));
  renderRail();
  renderSidebar();
  refreshHome();
}
function refreshHome() {
  if (S.view.kind === 'home' && S.view.tab !== 'add') renderMain();
}

async function loadThreads() {
  const { data: threads } = await sb.from('dm_threads').select('id, last_message_at');
  const ids = (threads || []).map(t => t.id);
  let others = [];
  if (ids.length) {
    const { data } = await sb.from('dm_members').select('thread_id, user_id').in('thread_id', ids).neq('user_id', S.me.id);
    others = data || [];
  }
  await ensureProfiles(others.map(o => o.user_id));
  const byThread = new Map(others.map(o => [o.thread_id, o.user_id]));
  S.threads = (threads || [])
    .filter(t => byThread.has(t.id))
    .map(t => ({ id: t.id, other: byThread.get(t.id), last_message_at: t.last_message_at }))
    .sort((a, b) => new Date(b.last_message_at) - new Date(a.last_message_at));
  renderSidebar();
  renderRail();
  checkIncomingCalls();
}

function friendOf(f) { return f.requester === S.me.id ? f.addressee : f.requester; }
function friendship(userId) { return S.friends.find(f => friendOf(f) === userId); }
function channelById(id) {
  for (const list of S.channels.values()) { const c = list.find(x => x.id === id); if (c) return c; }
  return null;
}
function serverById(id) { return S.servers.find(s => s.id === id); }
function threadById(id) { return S.threads.find(t => t.id === id); }

/* ------------------------------ Messages ------------------------------ */
function currentKey() {
  if (S.view.kind === 'dm') return 't:' + S.view.threadId;
  if (S.view.kind === 'server' && S.view.channelId) {
    const c = channelById(S.view.channelId);
    if (c && c.kind === 'forum') return S.view.postId ? 'p:' + S.view.postId : null;
    if (c && (c.kind === 'text' || c.kind === 'announcement')) return S.view.postId ? 'p:' + S.view.postId : 'c:' + c.id;
  }
  return null;
}
function keyOfMessage(m) { return m.post_id ? 'p:' + m.post_id : m.channel_id ? 'c:' + m.channel_id : 't:' + m.thread_id; }
function box(key) {
  if (!S.messages.has(key)) S.messages.set(key, { list: [], loaded: false, hasMore: true, loading: false });
  return S.messages.get(key);
}

async function fetchMessages(key, before) {
  const [kind, id] = key.split(':');
  let q = sb.from('messages').select('*').order('created_at', { ascending: false }).limit(50);
  q = kind === 'c' ? (S.v13 ? q.eq('channel_id', id).is('post_id', null) : q.eq('channel_id', id)) : kind === 'p' ? q.eq('post_id', id) : q.eq('thread_id', id);
  if (before) q = q.lt('created_at', before);
  const { data, error } = await q;
  if (error) throw error;
  const list = (data || []).reverse();
  await ensureProfiles(list.map(m => m.author_id));
  await loadReactions(list.map(m => m.id));
  if (typeof loadPollVotes === 'function') await loadPollVotes(list.filter(m => m.poll).map(m => m.id));
  const replyIds = list.map(m => m.reply_to).filter(Boolean);
  if (replyIds.length) {
    const known = new Set(list.map(m => m.id));
    const need = replyIds.filter(id => !known.has(id) && !S.replyCache?.has(id));
    if (need.length) {
      const { data: rs } = await sb.from('messages').select('*').in('id', need);
      S.replyCache = S.replyCache || new Map();
      for (const r of rs || []) S.replyCache.set(r.id, r);
      await ensureProfiles((rs || []).map(r => r.author_id));
    }
  }
  return list;
}

async function ensureMessages(key) {
  const b = box(key);
  if (b.loaded || b.loading) return;
  b.loading = true;
  try {
    const list = await fetchMessages(key);
    const extra = b.list.filter(m => !list.some(x => x.id === m.id));
    b.list = [...list, ...extra];
    b.hasMore = list.length === 50;
    b.loaded = true;
  } catch (err) {
    toast(friendlyError(err), 'error');
  } finally {
    b.loading = false;
  }
}

async function loadOlder(key) {
  const b = box(key);
  if (!b.loaded || !b.hasMore || b.loading || !b.list.length) return false;
  b.loading = true;
  try {
    const older = await fetchMessages(key, b.list[0].created_at);
    b.list = [...older, ...b.list];
    b.hasMore = older.length === 50;
    return true;
  } catch (err) {
    toast(friendlyError(err), 'error');
    return false;
  } finally {
    b.loading = false;
  }
}

function reloadCurrentMessages() {
  const key = currentKey();
  if (!key) return;
  const b = box(key);
  b.loaded = false;
  ensureMessages(key).then(() => refreshMessages(true));
}

async function loadReactions(ids) {
  if (!ids.length) return;
  for (const id of ids) S.reactions.delete(id);
  const { data } = await sb.from('reactions').select('*').in('message_id', ids);
  for (const r of data || []) addReactionLocal(r);
}
const reactionKey = r => (r.super ? '*' : '') + r.emoji;
function addReactionLocal(r) {
  if (!S.reactions.has(r.message_id)) S.reactions.set(r.message_id, new Map());
  const m = S.reactions.get(r.message_id);
  const k = reactionKey(r);
  if (!m.has(k)) m.set(k, new Set());
  m.get(k).add(r.user_id);
}
function removeReactionLocal(r) {
  const m = S.reactions.get(r.message_id);
  const k = reactionKey(r);
  if (!m || !m.has(k)) return;
  m.get(k).delete(r.user_id);
  if (!m.get(k).size) m.delete(k);
}
async function toggleReaction(m, emoji, isSuper = false) {
  if (isSuper && !S.v13) return toast('Les super réactions arrivent dès que le fichier supabase/schema.sql est relancé dans Supabase.', 'info');
  const row = { message_id: m.id, user_id: S.me.id, emoji, super: !!isSuper };
  const mine = S.reactions.get(m.id)?.get(reactionKey(row))?.has(S.me.id);
  if (mine) {
    removeReactionLocal(row);
    refreshMessages();
    let dq = sb.from('reactions').delete().eq('message_id', m.id).eq('user_id', S.me.id).eq('emoji', emoji);
    if (S.v13) dq = dq.eq('super', !!isSuper);
    const { error } = await dq;
    if (error) { addReactionLocal(row); refreshMessages(); toast(friendlyError(error), 'error'); }
  } else {
    addReactionLocal(row);
    refreshMessages();
    if (isSuper) superBurst(m.id, emoji);
    const ins = { ...row };
    if (!S.v13) delete ins.super;
    const { error } = await sb.from('reactions').insert(ins);
    if (error) { removeReactionLocal(row); refreshMessages(); toast(friendlyError(error), 'error'); }
  }
}
async function setPinned(m, value) {
  const { error } = await sb.rpc('set_pinned', { mid: m.id, value });
  if (error) return toast(friendlyError(error), 'error');
  m.pinned = value;
  m.pinned_at = value ? new Date().toISOString() : null;
  toast(value ? 'Message épinglé.' : 'Message désépinglé.', 'info');
  refreshMessages();
}

function findMessage(id) {
  for (const b of S.messages.values()) { const m = b.list.find(x => x.id === id); if (m) return m; }
  return S.replyCache?.get(id) || null;
}

async function uploadFile(file) {
  if (file.size > 50 * 1024 * 1024) throw new Error(`« ${file.name} » dépasse 50 Mo.`);
  const safe = (file.name || 'fichier').replace(/[^\w.\-]+/g, '_').slice(-80) || 'fichier';
  const path = `${S.me.id}/${uuid()}/${safe}`;
  const { error } = await sb.storage.from('attachments').upload(path, file, {
    contentType: file.type || 'application/octet-stream',
    upsert: false,
  });
  if (error) throw error;
  const { data } = sb.storage.from('attachments').getPublicUrl(path);
  return { url: data.publicUrl, name: file.name || safe, size: file.size, type: file.type || '' };
}

async function sendMessage(key, content, files, replyTo, extra = {}) {
  const [kind, id] = key.split(':');
  const post = kind === 'p' ? postById(id) : null;
  if (kind === 'p' && !post) return toast('Publication introuvable.', 'error');
  const msg = {
    id: uuid(),
    author_id: S.me.id,
    content: content || '',
    attachments: [],
    reply_to: replyTo || null,
    created_at: new Date().toISOString(),
    channel_id: kind === 'c' ? id : post ? post.channel_id : null,
    thread_id: kind === 't' ? id : null,
    pending: true,
  };
  if (post) msg.post_id = post.id;
  if (extra.poll) msg.poll = extra.poll;
  if (extra.sticker) msg.sticker = { id: extra.sticker.id, name: extra.sticker.name, url: extra.sticker.url };
  const b = box(key);
  b.list.push(msg);
  if (key === currentKey()) refreshMessages(true);
  try {
    if (files && files.length) {
      const t = toast(`Envoi de ${files.length} fichier${files.length > 1 ? 's' : ''}…`, 'info', 0);
      try {
        for (const f of files) {
          const a = await uploadFile(f);
          if (f.spoiler) a.spoiler = true;
          if (f.voice) { a.voice = true; a.duration = f.voice.duration; if (f.voice.waveform) a.waveform = f.voice.waveform; }
          msg.attachments.push(a);
        }
      } finally {
        t.remove();
      }
    }
    const row = { ...msg };
    delete row.pending;
    delete row.created_at;
    const { data: saved, error } = await sb.from('messages').insert(row).select('id');
    if (error) throw error;
    msg.pending = false;
    // Rien d'enregistré sans erreur : l'AutoMod du serveur l'a bloqué (community.js)
    if (Array.isArray(saved) && !saved.length && msg.channel_id) {
      const why = typeof automodExplain === 'function' ? await automodExplain(channelById(msg.channel_id)?.server_id) : 'Message bloqué.';
      msg.failed = true;
      msg.blocked = why;
      toast(why, 'error', 7000);
    }
  } catch (err) {
    msg.pending = false;
    msg.failed = true;
    toast(friendlyError(err), 'error');
  }
  if (key === currentKey()) refreshMessages();
}

async function editMessage(m, content) {
  const { error } = await sb.from('messages').update({ content, edited_at: new Date().toISOString() }).eq('id', m.id);
  if (error) return toast(friendlyError(error), 'error');
  m.content = content;
  m.edited_at = new Date().toISOString();
  refreshMessages();
}

async function deleteMessage(m) {
  const { error } = await sb.from('messages').delete().eq('id', m.id);
  if (error) return toast(friendlyError(error), 'error');
  for (const b of S.messages.values()) b.list = b.list.filter(x => x.id !== m.id);
  refreshMessages();
}

function clearUnread(key) {
  if (!key || !document.hasFocus()) return;
  noteNewSince(key);
  S.unread.delete(key);
  S.mentions.delete(key);
  markRead(key);
}

/* ------------------------------ Temps réel ---------------------------- */
function subscribeDb() {
  S.dbCh = sb.channel('ednid-db')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, onMessageChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, () => loadFriends())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'servers' }, debounce(() => loadServers(), 300))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'channels' }, debounce(() => loadServers(), 300))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'categories' }, debounce(() => loadServers(), 300))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'roles' }, debounce(() => loadServers().then(reloadOpenServerMembers), 300))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'member_roles' }, debounce(() => { loadServers(); reloadOpenServerMembers(); }, 300))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'invites' }, () => window.dispatchEvent(new Event('invites-changed')))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'reactions' }, onReactionChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'posts' }, p => onPostChange(p))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'server_emojis' }, () => reloadExpressionsSoon())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'server_stickers' }, () => reloadExpressionsSoon())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'server_members' }, onMembersChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'user_prefs' }, onPrefsChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'poll_votes' }, onVoteChange)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'server_events' }, () => reloadEventsSoon())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'event_interests' }, () => reloadEventsSoon())
    .on('postgres_changes', { event: '*', schema: 'public', table: 'server_sounds' }, debounce(() => loadSounds(S.servers.map(s => s.id)), 400))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'dm_members' }, debounce(() => loadThreads(), 300))
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles' }, ({ new: p }) => {
      S.profiles.set(p.id, p);
      if (p.id === S.me.id) S.me = p;
      renderAllSoft();
    })
    .subscribe();
}

const reloadServersSoon = debounce(() => loadServers(), 300);
function reloadOpenServerMembers() {
  if (S.view.kind === 'server') loadMembers(S.view.serverId);
}
function onReactionChange(payload) {
  if (payload.eventType === 'INSERT') addReactionLocal(payload.new);
  else if (payload.eventType === 'DELETE') removeReactionLocal(payload.old);
  const key = currentKey();
  const b = key && S.messages.get(key);
  const mid = (payload.new && payload.new.message_id) || (payload.old && payload.old.message_id);
  if (b && b.list.some(m => m.id === mid)) {
    refreshMessages();
    if (payload.eventType === 'INSERT' && payload.new.super && payload.new.user_id !== S.me.id) superBurst(mid, payload.new.emoji);
  }
}
function onMembersChange(payload) {
  const row = payload.new && payload.new.server_id ? payload.new : payload.old;
  if (row && row.user_id === S.me.id) reloadServersSoon();
  const sid = row && row.server_id;
  if (sid && S.members.has(sid)) loadMembers(sid);
  else if (S.view.kind === 'server') loadMembers(S.view.serverId);
}

async function onMessageChange(payload) {
  if (payload.eventType === 'DELETE') {
    const id = payload.old && payload.old.id;
    if (!id) return;
    const gone = findMessage(id);
    // Un plugin (Journal des messages) peut garder le message à l'écran
    if (gone && bmEmit('messageDelete', gone)) { refreshMessages(); return; }
    for (const b of S.messages.values()) b.list = b.list.filter(x => x.id !== id);
    refreshMessages();
    return;
  }
  const m = payload.new;
  const key = keyOfMessage(m);
  await ensureProfiles([m.author_id]);
  if (m.reply_to && !findMessage(m.reply_to)) {
    const { data } = await sb.from('messages').select('*').eq('id', m.reply_to).maybeSingle();
    if (data) { S.replyCache = S.replyCache || new Map(); S.replyCache.set(data.id, data); await ensureProfiles([data.author_id]); }
  }
  const b = S.messages.get(key);
  if (b) {
    const i = b.list.findIndex(x => x.id === m.id);
    if (i >= 0) { if (payload.eventType === 'UPDATE') bmEmit('messageUpdate', b.list[i], m); b.list[i] = m; }
    else if (payload.eventType === 'INSERT') b.list.push(m);
  }
  if (payload.eventType !== 'INSERT') { if (key === currentKey()) refreshMessages(); return; }

  stopTyping(m.author_id);
  bmEmit('message', m);
  if (key === currentKey()) refreshMessages();
  if (m.author_id === S.me.id || (key === currentKey() && document.hasFocus())) markRead(key);
  if (m.post_id && typeof postById === 'function') {
    const p = postById(m.post_id);
    if (p) { p.message_count = (p.message_count || 0) + 1; p.last_message_at = m.created_at; }
  }
  if (m.thread_id) {
    const t = threadById(m.thread_id);
    if (!t) await loadThreads();
    else {
      t.last_message_at = m.created_at;
      S.threads.sort((a, b2) => new Date(b2.last_message_at) - new Date(a.last_message_at));
    }
  }
  if (m.author_id !== S.me.id) notifyIncoming(m, key);
  renderRail();
  renderSidebar();
}

function mentionsMe(m) {
  const re = new RegExp(`(^|\\s)@(${S.me.username.replace(/[.]/g, '\\.')}|everyone)(?![a-zA-Z0-9_.])`, 'i');
  return re.test(m.content || '') || (typeof mentionsMyRole === 'function' && mentionsMyRole(m));
}

function notifyIncoming(m, key) {
  const viewing = key === currentKey() && document.hasFocus();
  const isDm = !!m.thread_id;
  const mention = !isDm && mentionsMe(m);
  if (!viewing) {
    S.unread.add(key);
    if (isDm || mention) S.mentions.set(key, (S.mentions.get(key) || 0) + 1);
    const parent = m.post_id && m.channel_id ? channelById(m.channel_id) : null;
    if (parent && parent.kind === 'forum') {
      S.unread.add('c:' + m.channel_id);
      if (mention) S.mentions.set('c:' + m.channel_id, (S.mentions.get('c:' + m.channel_id) || 0) + 1);
    }
  }
  if (viewing || settings.status === 'dnd') return;
  if (!shouldNotify(m, isDm || mention)) return;
  Sounds.play('message');
  window.ednid?.flash();
  if (settings.notifications && 'Notification' in window && Notification.permission === 'granted') {
    let title = nameOf(m.author_id);
    if (!isDm) {
      const c = channelById(m.channel_id);
      const s = c && serverById(c.server_id);
      if (c && s) title += ` (#${c.name}, ${s.name})`;
    }
    const body = roleMentionPlain(channelPlain(m.content || '')).replace(/<a?:([a-zA-Z0-9_]{2,32}):[0-9a-f-]{36}>/g, ':$1:').slice(0, 180) || (m.sticker ? 'Sticker' : m.attachments?.length ? '📎 Fichier joint' : '');
    const n = new Notification(title, { body, silent: true, icon: profile(m.author_id).avatar_url || undefined });
    n.onclick = () => {
      window.ednid?.show();
      if (isDm) go({ kind: 'dm', threadId: m.thread_id });
      else {
        const c = channelById(m.channel_id);
        if (c) go({ kind: 'server', serverId: c.server_id, channelId: c.id, postId: m.post_id || undefined });
      }
    };
  }
}

/* Indicateur « est en train d'écrire » pour la conversation affichée */
function subscribeTyping(key) {
  if (S.typingCh) { sb.removeChannel(S.typingCh); S.typingCh = null; }
  for (const t of S.typing.values()) clearTimeout(t);
  S.typing.clear();
  if (!key) return;
  S.typingCh = sb.channel('typing-' + key.replace(':', '-'), { config: { broadcast: { self: false } } })
    .on('broadcast', { event: 'typing' }, ({ payload }) => {
      if (!payload || payload.user === S.me.id) return;
      clearTimeout(S.typing.get(payload.user));
      S.typing.set(payload.user, setTimeout(() => stopTyping(payload.user), 4500));
      ensureProfiles([payload.user]).then(renderTyping);
    })
    .subscribe();
}
function stopTyping(uid) {
  if (!S.typing.has(uid)) return;
  clearTimeout(S.typing.get(uid));
  S.typing.delete(uid);
  renderTyping();
}
let lastTypingSent = 0;
function sendTyping() {
  if (!S.typingCh || Date.now() - lastTypingSent < 2500) return;
  lastTypingSent = Date.now();
  S.typingCh.send({ type: 'broadcast', event: 'typing', payload: { user: S.me.id } });
}

/* Présence : qui est en ligne et qui est dans quel salon vocal */
function startPresence() {
  S.presenceCh = sb.channel('ednid-presence', { config: { presence: { key: S.me.id } } });
  S.presenceCh
    .on('presence', { event: 'sync' }, () => {
      const st = S.presenceCh.presenceState();
      S.presence = new Map();
      for (const [k, metas] of Object.entries(st)) if (metas.length) S.presence.set(k, newestMeta(metas));
      ensureProfiles([...S.presence.keys()]).then(onPresenceChanged);
    })
    .subscribe(status => { if (status === 'SUBSCRIBED') trackPresence(); });
}

/* Une même personne peut avoir plusieurs entrées (reconnexion, ancienne session
   pas encore expirée) : on garde toujours la plus récente. */
function newestMeta(metas) {
  return metas.reduce((a, b) => ((b.at || 0) >= (a.at || 0) ? b : a));
}

function trackPresence() {
  if (!S.presenceCh) return;
  const r = S.voice && S.voice.room;
  S.presenceCh.track({
    at: Date.now(),
    status: settings.status,
    voice: S.voice && !S.voice.connecting ? {
      room: S.voice.roomId,
      server: S.voice.serverId || null,
      muted: r ? (r.muted || r.noMic) : false,
      deafened: r ? r.deafened : false,
      video: !!(r && r.cam),
      screen: !!(r && r.screen),
    } : null,
  }).catch(() => {});
}

const onPresenceChanged = (() => {
  let raf = 0;
  return () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      renderSidebar();
      renderMembers();
      renderUserPanel();
      refreshHome();
      if (S.view.kind === 'dm') renderDmCallBanner();
      checkIncomingCalls();
      if (typeof renderStageIfVisible === 'function') renderStageIfVisible(); // barre « Ensemble » du salon
    });
  };
})();

function voiceUsers(roomId) {
  const live = S.voice && S.voice.roomId === roomId && !S.voice.connecting ? S.voice.room : null;
  const out = new Map();
  for (const [uid, m] of S.presence) {
    if (!m.voice || m.voice.room !== roomId) continue;
    // Pour soi-même, on sait mieux que le serveur si on est dans ce salon
    if (uid === S.me.id && (!S.voice || S.voice.roomId !== roomId)) continue;
    out.set(uid, { id: uid, ...m.voice });
  }
  // Salon où l'on est connecté : la liste réelle des participants fait foi
  if (live) {
    for (const p of live.participants()) {
      out.set(p.id, { id: p.id, room: roomId, muted: p.muted, deafened: p.deafened, video: !!p.camera, screen: !!p.screen });
    }
  }
  return [...out.values()];
}

/* ------------------------------ Vocal --------------------------------- */
async function joinVoice({ roomId, serverId = null, channelId = null, threadId = null }) {
  if (S.voice && S.voice.roomId === roomId) return;
  if (S.voice) await leaveVoice(true);
  // Salons de serveur : relais LiveKit Cloud s'il est en place (renderer/sfu.js), sinon pair-à-pair
  const lk = typeof sfuToken === 'function' ? await sfuToken(roomId) : null;
  if (S.voice) await leaveVoice(true);
  const opts = {
    sb, roomId, userId: S.me.id,
    iceServers: CFG.iceServers,
    audio: audioConstraints(),
    sinkId: settings.speakerId,
    volumes: settings.volumes,
    outputVolume: settings.outputVolume,
    denoise: denoiseOptions(),
    localMutes: Object.keys(settings.localMutes || {}),
    transmit: !pttEnabled(),
    onSound: p => playBoardSound(p),
    onGame: p => typeof onGameMessage === 'function' && onGameMessage(p),
    lowPower: typeof GM !== 'undefined' && GM.active,
    onChange: onVoiceChange,
  };
  let room = lk ? new SfuVoiceRoom({ ...opts, lkUrl: lk.url, lkToken: lk.token }) : new VoiceRoom(opts);
  S.voice = { room, roomId, serverId, channelId, threadId, connecting: true, known: new Set([S.me.id]) };
  S.ignoredCalls.delete(roomId);
  renderAllSoft();
  try {
    await room.start();
  } catch (err) {
    console.error(err);
    if (room.sfu && S.voice && S.voice.room === room) {
      // Relais injoignable (quota atteint, coupure…) : on repasse en pair-à-pair
      await room.leave();
      room = new VoiceRoom(opts);
      S.voice.room = room;
      toast('Le relais vocal LiveKit ne répond pas : connexion directe à la place.', 'info');
      try { await room.start(); } catch (err2) { err = err2; room.failed = true; }
    } else room.failed = true;
    if (room.failed) {
      toast('Connexion au vocal impossible : ' + friendlyError(err), 'error');
      await room.leave();
      if (S.voice && S.voice.room === room) S.voice = null;
      renderAllSoft();
      return;
    }
  }
  if (!S.voice || S.voice.room !== room) return;
  S.voice.connecting = false;
  // Tout le monde doit passer par le même chemin pour s'entendre
  setTimeout(() => {
    if (!S.voice || S.voice.room !== room) return;
    const others = [...room.info.entries()].filter(([id]) => id !== S.me.id);
    if (!room.sfu && others.some(([, i]) => i.sfu)) toast('Les autres passent par le relais vocal LiveKit, mais il n’a pas répondu pour toi : vous risquez de ne pas vous entendre. Quitte et rejoins le salon.', 'error', 9000);
    if (room.sfu) {
      const old = others.filter(([, i]) => !i.sfu).map(([id]) => displayName(id, serverId));
      if (old.length) toast(`${old.join(', ')} ${old.length > 1 ? 'utilisent' : 'utilise'} une ancienne version de Midcord : mettez-vous tous à jour pour vous entendre.`, 'info', 9000);
    }
  }, 2500);
  if (S.selfDeafened) room.setDeafened(true);
  else if (S.selfMuted) room.setMuted(true);
  if (room.noMic) toast("Aucun micro détecté : tu entends les autres mais ils ne t'entendent pas.", 'info');
  syncPtt();
  Sounds.play('join');
  trackPresence();
  checkIncomingCalls();
  renderAllSoft();
}

async function leaveVoice(silent) {
  if (!S.voice) return;
  const { room } = S.voice;
  S.voice = null;
  S.stageFocus = null;
  clearTiles();
  await room.leave();
  syncPtt();
  if (!silent) Sounds.play('leave');
  trackPresence();
  renderAllSoft();
}

function onVoiceChange(room) {
  if (!S.voice || S.voice.room !== room) return;
  const ids = new Set(room.participants().map(p => p.id));
  for (const id of ids) if (!S.voice.known.has(id)) { S.voice.known.add(id); Sounds.play('join'); ensureProfiles([id]).then(renderStageIfVisible); }
  for (const id of S.voice.known) if (!ids.has(id)) { S.voice.known.delete(id); Sounds.play('leave'); }
  renderStageIfVisible();
  renderVoicePanel();
  renderSidebarVoiceOnly();
}

function toggleMute() {
  if (S.voice && !S.voice.connecting) {
    const r = S.voice.room;
    if (r.deafened) { r.setDeafened(false); r.setMuted(false); }
    else r.setMuted(!r.muted);
    S.selfMuted = r.muted;
    S.selfDeafened = r.deafened;
  } else {
    if (S.selfDeafened) { S.selfDeafened = false; S.selfMuted = false; }
    else S.selfMuted = !S.selfMuted;
  }
  Sounds.play(S.selfMuted ? 'mute' : 'unmute');
  trackPresence();
  renderUserPanel();
  renderStageControls();
}

function toggleDeafen() {
  if (S.voice && !S.voice.connecting) {
    const r = S.voice.room;
    r.setDeafened(!r.deafened);
    S.selfDeafened = r.deafened;
    S.selfMuted = r.muted;
  } else {
    S.selfDeafened = !S.selfDeafened;
    S.selfMuted = S.selfDeafened ? true : false;
  }
  Sounds.play(S.selfDeafened ? 'mute' : 'unmute');
  trackPresence();
  renderUserPanel();
  renderStageControls();
}

async function toggleCamera() {
  if (!S.voice || S.voice.connecting || S.camBusy) return; // un clic à la fois
  const r = S.voice.room;
  S.camBusy = true;
  renderAllSoft();
  try {
    await r.setCamera(!r.cam, settings.camId);
  } catch (err) {
    toast('Caméra indisponible : ' + friendlyError(err), 'error');
  } finally {
    S.camBusy = false;
  }
  trackPresence();
  renderAllSoft();
}

async function toggleScreen() {
  if (!S.voice || S.voice.connecting) return;
  const r = S.voice.room;
  try {
    await r.setScreen(!r.screen);
  } catch (err) {
    if (err && err.name !== 'NotAllowedError' && err.name !== 'AbortError') toast("Partage d'écran impossible : " + friendlyError(err), 'error');
  }
  trackPresence();
  renderAllSoft();
}

/* Appels privés : quelqu'un a lancé l'appel dans une conversation privée */
function checkIncomingCalls() {
  if (!S.me) return;
  let ringing = false;
  for (const t of S.threads) {
    const room = 'dm-' + t.id;
    const inCall = voiceUsers(room).map(u => u.id);
    const toastEl = document.querySelector(`.call-toast[data-room="${room}"]`);
    const active = inCall.length && !inCall.includes(S.me.id) && (!S.voice || S.voice.roomId !== room) && !S.ignoredCalls.has(room);
    if (!inCall.length) S.ignoredCalls.delete(room);
    if (active) {
      ringing = true;
      if (!toastEl) showCallToast(t, room);
    } else if (toastEl) {
      toastEl.remove();
    }
  }
  if (ringing && settings.status !== 'dnd') Sounds.startRing();
  else Sounds.stopRing();
}

async function startDmCall(threadId, withVideo) {
  await joinVoice({ roomId: 'dm-' + threadId, threadId });
  if (withVideo && S.voice && !S.voice.connecting && !S.voice.room.cam) await toggleCamera();
  if (S.view.kind !== 'dm' || S.view.threadId !== threadId) go({ kind: 'dm', threadId });
  else renderMain();
}

async function openDm(userId) {
  const existing = S.threads.find(t => t.other === userId);
  if (existing) return go({ kind: 'dm', threadId: existing.id });
  const { data, error } = await sb.rpc('open_dm', { other: userId });
  if (error) return toast(friendlyError(error), 'error');
  await loadThreads();
  go({ kind: 'dm', threadId: data });
}

/* ------------------------------ Navigation ---------------------------- */
function go(view) {
  const oldKey = currentKey();
  S.view = view;
  if (oldKey && oldKey !== currentKey()) S.newSince.delete(oldKey);
  setTimeout(() => bmEmit('navigate', { ...view }), 0);
  S.search = null;
  S.replyTo = null;
  S.pendingFiles = [];
  if (view.kind === 'server' && view.channelId) {
    const c = channelById(view.channelId);
    if (c && c.kind !== 'voice') {
      S.lastChannel[view.serverId] = view.channelId;
      LS.set('lastChannel', S.lastChannel);
    }
  }
  const key = currentKey();
  clearUnread(key);
  subscribeTyping(key);
  renderRail();
  renderSidebar();
  renderMain();
  renderMembers();
  if (key) ensureMessages(key).then(() => { if (currentKey() === key) refreshMessages(true); });
  if (view.kind === 'server' && view.channelId && typeof loadChannelThreads === 'function') {
    const c = channelById(view.channelId);
    if (c && (c.kind === 'text' || c.kind === 'announcement') && !S.threadsByChannel.has(c.id)) loadChannelThreads(c.id).then(() => renderSidebar());
  }
  if (typeof syncPtt === 'function') syncPtt();
}

function openServer(serverId) {
  const list = S.channels.get(serverId) || [];
  const last = S.lastChannel[serverId];
  const ch = list.find(c => c.id === last && c.kind !== 'voice') || list.find(c => c.kind === 'text') || list.find(c => c.kind !== 'voice');
  go({ kind: 'server', serverId, channelId: ch ? ch.id : null });
  loadMembers(serverId).then(() => { if (typeof maybeOnboarding === 'function') maybeOnboarding(serverId); });
}

function openChannel(c) {
  go({ kind: 'server', serverId: c.server_id, channelId: c.id });
  if (c.kind !== 'voice') return;
  if (!can(c.server_id, P.CONNECT)) return toast("Tu n'as pas la permission de rejoindre les salons vocaux de ce serveur.", 'error');
  if (timedOutUntil(c.server_id)) return toast('Tu es exclu temporairement : impossible de rejoindre le vocal.', 'error');
  joinVoice({ roomId: 'ch-' + c.id, serverId: c.server_id, channelId: c.id });
}

function renderAllSoft() {
  renderRail();
  renderSidebar();
  renderUserPanel();
  renderVoicePanel();
  if (S.view.kind === 'server' && ['voice', 'forum'].includes(channelById(S.view.channelId)?.kind) && !S.view.postId) renderMain();
  else if (S.view.kind === 'dm') { renderDmCallBanner(); renderDmStage(); }
  else refreshHome();
  renderMembers();
}

/* ------------------------------ Actions serveur ----------------------- */
async function createServer(name, iconFile, template) {
  const id = uuid();
  let icon_url = null;
  if (iconFile) icon_url = (await uploadFile(iconFile)).url;
  const { error } = await sb.from('servers').insert({ id, name, owner_id: S.me.id, icon_url });
  if (error) throw error;
  // Modèle (community.js) : salons, rôles, accueil, AutoMod
  if (template && template.tpl) {
    const t = toast('Mise en place du modèle…', 'info', 0);
    try { await applyTemplate(id, template.tpl); } catch (err) { toast('Modèle appliqué en partie : ' + friendlyError(err), 'error'); } finally { t.remove(); }
  }
  await loadServers();
  openServer(id);
}

async function joinServer(code) {
  const clean = code.trim().replace(/^.*\//, '');
  const { data, error } = await sb.rpc('join_server', { code: clean });
  if (error) throw error;
  await loadServers();
  openServer(data);
}

async function leaveServer(s) {
  const { error } = await sb.from('server_members').delete().eq('server_id', s.id).eq('user_id', S.me.id);
  if (error) return toast(friendlyError(error), 'error');
  if (S.voice && S.voice.serverId === s.id) await leaveVoice();
  go({ kind: 'home', tab: 'online' });
  loadServers();
}

async function deleteServer(s) {
  if (S.voice && S.voice.serverId === s.id) await leaveVoice();
  const { error } = await sb.from('servers').delete().eq('id', s.id);
  if (error) return toast(friendlyError(error), 'error');
  go({ kind: 'home', tab: 'online' });
  loadServers();
}

async function kickMember(serverId, userId) {
  const { error } = await sb.from('server_members').delete().eq('server_id', serverId).eq('user_id', userId);
  if (error) return toast(friendlyError(error), 'error');
  loadMembers(serverId);
}

async function createChannel(serverId, name, kind) {
  const list = S.channels.get(serverId) || [];
  const position = list.filter(c => c.kind === kind).length;
  const clean = kind === 'text' ? name.trim().toLowerCase().replace(/\s+/g, '-') : name.trim();
  const id = uuid();
  const { error } = await sb.from('channels').insert({ id, server_id: serverId, name: clean, kind, position });
  if (error) throw error;
  await loadServers();
  if (kind === 'text') go({ kind: 'server', serverId, channelId: id });
}

/* ------------------------------ Amis ---------------------------------- */
async function sendFriendRequest(username) {
  const name = username.trim().replace(/^@/, '');
  if (!name) throw new Error("Indique un nom d'utilisateur.");
  const { data, error } = await sb.from('profiles').select('*').ilike('username', name.replace(/[\\%_]/g, '\\$&')).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error(`Personne ne s'appelle « ${name} ». Vérifie l'orthographe.`);
  if (data.id === S.me.id) throw new Error("C'est toi ! Tu ne peux pas t'ajouter en ami.");
  S.profiles.set(data.id, data);
  const existing = friendship(data.id);
  if (existing) {
    if (existing.status === 'accepted') throw new Error(`${nameOf(data.id)} est déjà ton ami.`);
    if (existing.addressee === S.me.id) return acceptFriend(existing);
    throw new Error('Demande déjà envoyée.');
  }
  const { error: e2 } = await sb.from('friendships').insert({ requester: S.me.id, addressee: data.id });
  if (e2) throw e2;
  await loadFriends();
  return data;
}
async function acceptFriend(f) {
  const { error } = await sb.from('friendships').update({ status: 'accepted' }).eq('id', f.id);
  if (error) toast(friendlyError(error), 'error');
  loadFriends();
}
async function removeFriend(f) {
  const { error } = await sb.from('friendships').delete().eq('id', f.id);
  if (error) toast(friendlyError(error), 'error');
  loadFriends();
}

/* ------------------------------ Profil -------------------------------- */
async function updateProfile(patch) {
  const { data, error } = await sb.from('profiles').update(patch).eq('id', S.me.id).select().single();
  if (error) throw error;
  S.me = data;
  S.profiles.set(data.id, data);
  renderAllSoft();
}

function setStatus(status) {
  settings.status = status;
  saveSettings();
  trackPresence();
  if (status === 'dnd') Sounds.stopRing();
  renderUserPanel();
}

async function logout() {
  await leaveVoice(true);
  await sb.auth.signOut();
  location.reload();
}
