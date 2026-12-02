'use strict';
/* =====================================================================
 *  Midcord 1.5 — sondages, évènements planifiés, messages vocaux,
 *  appui pour parler et soundboard
 * ===================================================================== */

/* ------------------------------ Menu « + » de la zone de saisie ------- */
function openPlusMenu(anchor, key, fileInput) {
  const item = (label, ic, fn, desc) => h('button', { class: 'menu-item', onclick: () => { popoverClose?.(); fn(); } },
    h('div', null, h('span', null, label), desc ? h('small', null, desc) : null), icon(ic, 18));
  openPopover(anchor, h('div', { class: 'menu' },
    !currentServerId() || can(currentServerId(), P.ATTACH) ? item('Envoyer un fichier', 'clip', () => fileInput.click(), 'Ou glisse-dépose, ou colle une capture') : null,
    item('Créer un sondage', 'check', () => openPollCreator(key)),
    S.v19 ? item('Programmer l’envoi', 'clock', () => openScheduleFromComposer(key), 'Envoyer plus tard (Ctrl+Maj+Entrée)') : null,
    S.v15 && key.startsWith('c:') && channelById(key.slice(2))?.kind === 'text' ? item('Créer un fil', 'forum', () => openCreateThread(channelById(key.slice(2)), null)) : null), { side: 'top' });
}

/* ======================================================================
 *  Sondages
 * ==================================================================== */
S.pollVotes = new Map(); // messageId -> Map(optionId -> Set(userId))

async function loadPollVotes(ids) {
  if (!S.v15 || !ids.length) return;
  const { data } = await sb.from('poll_votes').select('message_id, user_id, option_id').in('message_id', ids);
  for (const id of ids) S.pollVotes.set(id, new Map());
  for (const v of data || []) addVoteLocal(v);
}
function addVoteLocal(v) {
  if (!S.pollVotes.has(v.message_id)) S.pollVotes.set(v.message_id, new Map());
  const m = S.pollVotes.get(v.message_id);
  if (!m.has(v.option_id)) m.set(v.option_id, new Set());
  m.get(v.option_id).add(v.user_id);
}
function removeVoteLocal(v) { S.pollVotes.get(v.message_id)?.get(v.option_id)?.delete(v.user_id); }
function onVoteChange(payload) {
  const v = payload.new && payload.new.message_id ? payload.new : payload.old;
  if (!v || !v.message_id) return;
  if (payload.eventType === 'DELETE') removeVoteLocal(v); else addVoteLocal(v);
  if (findMessage(v.message_id)) refreshSoonPolls();
}
const refreshSoonPolls = debounce(() => refreshMessages(), 100);

function openPollCreator(key) {
  if (!S.v15) return toast('Les sondages arrivent dès que le fichier supabase/schema.sql est relancé dans Supabase.', 'info');
  const q = h('input', { class: 'input', maxlength: 300, placeholder: 'Pose ta question' });
  const answers = [{ text: '', emoji: '' }, { text: '', emoji: '' }];
  const list = h('div', { class: 'stack' });
  const draw = () => list.replaceChildren(...answers.map((a, i) => h('div', { class: 'row' },
    h('input', { class: 'input', style: { width: '58px' }, maxlength: 8, placeholder: '🙂', value: a.emoji, oninput: e => { a.emoji = e.target.value.trim(); } }),
    h('input', { class: 'input', maxlength: 55, placeholder: `Réponse ${i + 1}`, value: a.text, oninput: e => { a.text = e.target.value; } }),
    answers.length > 2 ? tip(h('button', { class: 'icon-btn danger', type: 'button', onclick: () => { answers.splice(i, 1); draw(); } }, icon('x', 16)), 'Retirer') : null)),
    answers.length < 10 ? h('div', null, h('button', { class: 'btn ghost small', type: 'button', onclick: () => { answers.push({ text: '', emoji: '' }); draw(); } }, icon('plus', 14), 'Ajouter une réponse')) : null);
  draw();
  const dur = h('select', { class: 'input' }, [['60', '1 heure'], ['240', '4 heures'], ['480', '8 heures'], ['1440', '24 heures'], ['4320', '3 jours'], ['10080', '1 semaine']]
    .map(([v, l]) => h('option', { value: v, selected: v === '1440' }, l)));
  const multi = h('input', { type: 'checkbox' });
  const err = formError();
  openModal({
    title: 'Créer un sondage', cls: 'small',
    body: h('div', { class: 'stack' }, h('label', null, 'Question'), q, h('label', null, 'Réponses'), list,
      h('div', { class: 'row' }, h('label', { class: 'grow' }, 'Durée'), dur),
      h('label', { class: 'check' }, multi, 'Plusieurs réponses possibles'), err),
    actions: [{ label: 'Annuler', kind: 'ghost' }, { label: 'Publier', submit: true, onClick: async () => {
      const opts = answers.filter(a => a.text.trim()).map((a, i) => ({ id: 'o' + (i + 1), text: a.text.trim(), emoji: a.emoji || null }));
      if (!q.value.trim()) { err.textContent = 'Écris une question.'; return false; }
      if (opts.length < 2) { err.textContent = 'Il faut au moins deux réponses.'; return false; }
      const poll = { question: q.value.trim(), options: opts, multi: multi.checked, ends_at: new Date(Date.now() + Number(dur.value) * 60000).toISOString() };
      await sendMessage(key, '', [], null, { poll });
    } }],
  });
  setTimeout(() => q.focus(), 0);
}

function pollEl(m) {
  const p = m.poll;
  if (!p || !Array.isArray(p.options)) return null;
  const votes = S.pollVotes.get(m.id) || new Map();
  const ended = p.ends_at && new Date(p.ends_at) <= new Date();
  const voters = new Set();
  for (const s of votes.values()) for (const u of s) voters.add(u);
  const total = [...votes.values()].reduce((n, s) => n + s.size, 0);
  const max = Math.max(0, ...p.options.map(o => votes.get(o.id)?.size || 0));
  const mine = new Set(p.options.filter(o => votes.get(o.id)?.has(S.me.id)).map(o => o.id));
  const showResults = ended || mine.size > 0;
  const vote = async o => {
    if (ended || m.pending) return;
    const has = mine.has(o.id);
    try {
      if (!p.multi && !has && mine.size) {
        for (const id of mine) { removeVoteLocal({ message_id: m.id, user_id: S.me.id, option_id: id }); await sb.from('poll_votes').delete().eq('message_id', m.id).eq('user_id', S.me.id).eq('option_id', id); }
      }
      const row = { message_id: m.id, user_id: S.me.id, option_id: o.id };
      if (has) { removeVoteLocal(row); refreshMessages(); const { error } = await sb.from('poll_votes').delete().eq('message_id', m.id).eq('user_id', S.me.id).eq('option_id', o.id); if (error) throw error; }
      else { addVoteLocal(row); refreshMessages(); const { error } = await sb.from('poll_votes').insert(row); if (error) throw error; }
    } catch (ex) { toast(friendlyError(ex), 'error'); loadPollVotes([m.id]).then(() => refreshMessages()); }
  };
  const left = p.ends_at ? new Date(p.ends_at) - Date.now() : null;
  const leftText = ended ? 'Sondage terminé' : left == null ? '' : left > DAY ? `${Math.round(left / DAY)} j restants` : left > 3600e3 ? `${Math.round(left / 3600e3)} h restantes` : `${Math.max(1, Math.round(left / 60000))} min restantes`;
  return h('div', { class: 'poll' + (ended ? ' ended' : '') },
    h('div', { class: 'poll-q' }, p.question),
    h('div', { class: 'muted small' }, p.multi ? 'Plusieurs réponses possibles' : 'Une seule réponse'),
    h('div', { class: 'poll-opts' }, p.options.map(o => {
      const n = votes.get(o.id)?.size || 0;
      const pct = total ? Math.round(n * 100 / total) : 0;
      const win = ended && n === max && max > 0;
      return h('button', { type: 'button', class: 'poll-opt' + (mine.has(o.id) ? ' mine' : '') + (win ? ' win' : ''), disabled: ended,
        onclick: () => vote(o), title: n ? [...(votes.get(o.id) || [])].slice(0, 15).map(u => nameOf(u)).join(', ') : '' },
      showResults ? h('span', { class: 'po-bar', style: { width: pct + '%' } }) : null,
      h('span', { class: 'po-check' }, mine.has(o.id) ? icon('check', 14) : null),
      o.emoji ? h('span', { class: 'po-emoji' }, o.emoji) : null,
      h('span', { class: 'po-text grow' }, o.text),
      showResults ? h('span', { class: 'po-count' }, `${n} · ${pct} %`) : null);
    })),
    h('div', { class: 'poll-foot muted small' }, `${voters.size} votant${voters.size > 1 ? 's' : ''} · ${leftText}`,
      mine.size && !ended ? h('button', { class: 'link-btn small', type: 'button', onclick: async () => {
        for (const id of mine) { removeVoteLocal({ message_id: m.id, user_id: S.me.id, option_id: id }); await sb.from('poll_votes').delete().eq('message_id', m.id).eq('user_id', S.me.id).eq('option_id', id); }
        refreshMessages();
      } }, ' · Retirer mon vote') : null));
}

/* ======================================================================
 *  Évènements planifiés
 * ==================================================================== */
S.events = new Map();      // serverId -> [évènements]
S.interests = new Map();   // eventId -> Set(userId)
S.myInterests = new Map(); // eventId -> évènement (pour les rappels, tous serveurs)

async function loadEvents(sid) {
  if (!S.v15) return;
  const { data } = await sb.from('server_events').select('*').eq('server_id', sid).gte('starts_at', new Date(Date.now() - 12 * 3600e3).toISOString()).order('starts_at').limit(50);
  const list = (data || []).filter(e => !e.ends_at || new Date(e.ends_at) > new Date() || new Date(e.starts_at) > new Date(Date.now() - 12 * 3600e3));
  S.events.set(sid, list);
  if (list.length) {
    const { data: ints } = await sb.from('event_interests').select('event_id, user_id').in('event_id', list.map(e => e.id));
    for (const e of list) S.interests.set(e.id, new Set());
    for (const i of ints || []) S.interests.get(i.event_id)?.add(i.user_id);
    for (const e of list) if (S.interests.get(e.id).has(S.me.id)) S.myInterests.set(e.id, e);
  }
  if (S.view.kind === 'server' && S.view.serverId === sid) renderSidebar();
  window.dispatchEvent(new CustomEvent('events-changed', { detail: sid }));
}
async function loadMyInterests() {
  if (!S.v15) return;
  const { data } = await sb.from('event_interests').select('event_id').eq('user_id', S.me.id);
  const ids = (data || []).map(r => r.event_id);
  if (!ids.length) return;
  const { data: evs } = await sb.from('server_events').select('*').in('id', ids).gte('starts_at', new Date(Date.now() - 6 * 3600e3).toISOString());
  for (const e of evs || []) S.myInterests.set(e.id, e);
}
const reloadEventsSoon = debounce(() => { for (const sid of S.events.keys()) loadEvents(sid); }, 400);

const isLive = e => new Date(e.starts_at) <= new Date() && (!e.ends_at ? Date.now() - new Date(e.starts_at) < 3 * 3600e3 : new Date(e.ends_at) > new Date());
function whenText(e) {
  const d = new Date(e.starts_at);
  if (isLive(e)) return 'En cours';
  const today = sameDay(d, new Date());
  const tomorrow = sameDay(d, new Date(Date.now() + DAY));
  const t = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  return today ? `Aujourd’hui à ${t}` : tomorrow ? `Demain à ${t}` : d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) + ` à ${t}`;
}

/* Ligne « Évènements » en haut de la liste des salons */
function eventsRowEl(sid) {
  if (!S.v15) return null;
  if (!S.events.has(sid)) { loadEvents(sid); return null; }
  const list = S.events.get(sid);
  const live = list.find(isLive);
  if (!list.length && !can(sid, P.EVENTS)) return null;
  return h('div', { class: 'events-row' + (live ? ' live' : ''), onclick: () => openEvents(sid) },
    icon('calendar', 18), h('span', { class: 'grow ellipsis' }, live ? `En cours : ${live.title}` : list.length ? `${list.length} évènement${list.length > 1 ? 's' : ''}` : 'Évènements'),
    list.length ? h('span', { class: 'badge inline soft' }, list.length) : null);
}

function eventCard(e, sid, redraw) {
  const ints = S.interests.get(e.id) || new Set();
  const me = ints.has(S.me.id);
  const ch = e.channel_id && channelById(e.channel_id);
  const canEdit = e.created_by === S.me.id || can(sid, P.EVENTS);
  return h('div', { class: 'event-card' + (isLive(e) ? ' live' : '') },
    h('div', { class: 'ev-when' + (isLive(e) ? ' live' : '') }, icon('calendar', 14), ' ', whenText(e)),
    h('h3', null, e.title),
    e.description ? h('div', { class: 'ev-desc', html: renderMarkdown(e.description) }) : null,
    h('div', { class: 'ev-meta muted small' },
      ch ? [icon(kindIcon(ch.kind), 14), ' ', ch.name] : e.location ? ['📍 ', e.location] : null,
      ` · ${ints.size} intéressé${ints.size > 1 ? 's' : ''}`, e.created_by ? ` · par ${displayName(e.created_by, sid)}` : ''),
    h('div', { class: 'row' },
      h('button', { class: 'btn small' + (me ? '' : ' ghost'), type: 'button', onclick: async () => {
        if (me) { ints.delete(S.me.id); S.myInterests.delete(e.id); await sb.from('event_interests').delete().eq('event_id', e.id).eq('user_id', S.me.id); }
        else { ints.add(S.me.id); S.myInterests.set(e.id, e); const { error } = await sb.from('event_interests').insert({ event_id: e.id, user_id: S.me.id }); if (error) toast(friendlyError(error), 'error'); else toast('Tu recevras un rappel 15 minutes avant.', 'info'); }
        S.interests.set(e.id, ints);
        redraw();
      } }, icon(me ? 'check' : 'clock', 14), me ? 'Intéressé' : 'Ça m’intéresse'),
      ch && ch.kind === 'voice' && isLive(e) ? h('button', { class: 'btn small green', type: 'button', onclick: () => { modalStack[modalStack.length - 1]?.(); openChannel(ch); } }, icon('volume', 14), 'Rejoindre') : null,
      h('div', { class: 'spacer' }),
      canEdit ? tip(h('button', { class: 'icon-btn', type: 'button', onclick: () => openEventEditor(sid, e) }, icon('edit', 16)), 'Modifier') : null,
      canEdit ? tip(h('button', { class: 'icon-btn danger', type: 'button', onclick: async () => {
        if (!(await confirmModal('Supprimer l’évènement', `Supprimer « ${e.title} » ?`, 'Supprimer', true))) return;
        await sb.from('server_events').delete().eq('id', e.id);
        S.myInterests.delete(e.id);
        loadEvents(sid);
      } }, icon('trash', 16)), 'Supprimer') : null));
}

function openEvents(sid) {
  const body = h('div', { class: 'stack events-list' });
  const draw = () => {
    const list = S.events.get(sid) || [];
    body.replaceChildren(...(list.length ? list.map(e => eventCard(e, sid, draw)) : [h('p', { class: 'muted' }, 'Aucun évènement prévu.')]));
  };
  const onChange = ev => { if (ev.detail === sid && body.isConnected) draw(); };
  window.addEventListener('events-changed', onChange);
  draw();
  openModal({
    title: 'Évènements', subtitle: serverById(sid)?.name, cls: 'wide-ish',
    body,
    onClose: () => window.removeEventListener('events-changed', onChange),
    actions: [{ label: 'Fermer', kind: 'ghost' }, can(sid, P.EVENTS) ? { label: 'Créer un évènement', submit: true, onClick: () => { setTimeout(() => openEventEditor(sid, null), 0); } } : null].filter(Boolean),
  });
}

function openEventEditor(sid, ev) {
  const pad = n => String(n).padStart(2, '0');
  const local = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const start = ev ? new Date(ev.starts_at) : new Date(Math.ceil(Date.now() / 3600e3) * 3600e3 + 3600e3);
  const title = h('input', { class: 'input', maxlength: 100, value: ev?.title || '', placeholder: 'ex. Soirée jeu' });
  const desc = h('textarea', { class: 'input', rows: 3, maxlength: 1000, placeholder: 'Ce qui est prévu (facultatif)' });
  desc.value = ev?.description || '';
  const when = h('input', { class: 'input', type: 'datetime-local', value: local(start) });
  const dur = h('select', { class: 'input' }, [['', 'Sans heure de fin'], ['60', '1 heure'], ['120', '2 heures'], ['180', '3 heures'], ['360', '6 heures']].map(([v, l]) => h('option', { value: v }, l)));
  if (ev?.ends_at) {
    const d = Math.round((new Date(ev.ends_at) - new Date(ev.starts_at)) / 60000);
    dur.value = ['60', '120', '180', '360'].includes(String(d)) ? String(d) : '';
  }
  const chans = (S.channels.get(sid) || []).filter(c => c.kind === 'voice' || c.kind === 'text');
  const where = h('select', { class: 'input' }, h('option', { value: '' }, 'Ailleurs (lieu libre)'), chans.map(c => h('option', { value: c.id, selected: ev?.channel_id === c.id }, (c.kind === 'voice' ? '🔊 ' : '# ') + c.name)));
  const loc = h('input', { class: 'input', maxlength: 100, value: ev?.location || '', placeholder: 'ex. Chez Léa, sur Minecraft…' });
  const err = formError();
  openModal({
    title: ev ? 'Modifier l’évènement' : 'Créer un évènement', cls: 'small',
    body: h('div', { class: 'stack' }, h('label', null, 'Titre'), title, h('label', null, 'Date et heure'), when,
      h('label', null, 'Durée'), dur, h('label', null, 'Où'), where, loc, h('label', null, 'Description'), desc, err),
    actions: [{ label: 'Annuler', kind: 'ghost' }, { label: ev ? 'Enregistrer' : 'Créer', submit: true, onClick: async () => {
      const t = title.value.trim();
      const s = new Date(when.value);
      if (!t) { err.textContent = 'Donne un titre à l’évènement.'; return false; }
      if (isNaN(s)) { err.textContent = 'Choisis une date.'; return false; }
      const row = { title: t, description: desc.value.trim(), starts_at: s.toISOString(), ends_at: dur.value ? new Date(s.getTime() + Number(dur.value) * 60000).toISOString() : null,
        channel_id: where.value || null, location: where.value ? '' : loc.value.trim() };
      const { error } = ev ? await sb.from('server_events').update(row).eq('id', ev.id)
        : await sb.from('server_events').insert({ ...row, id: uuid(), server_id: sid, created_by: S.me.id });
      if (error) { err.textContent = friendlyError(error); return false; }
      toast(ev ? 'Évènement modifié.' : 'Évènement créé : les membres peuvent cliquer sur « Ça m’intéresse ».', 'info');
      loadEvents(sid);
    } }],
  });
}

/* Rappels : 15 minutes avant, puis au début */
const remindedEvents = new Set(LS.get('evReminded', []));
function checkEventReminders() {
  for (const e of S.myInterests.values()) {
    const left = new Date(e.starts_at) - Date.now();
    const k15 = e.id + ':15', k0 = e.id + ':0';
    const fire = (k, text) => {
      if (remindedEvents.has(k)) return;
      remindedEvents.add(k);
      LS.set('evReminded', [...remindedEvents].slice(-200));
      if (settings.status === 'dnd') return;
      Sounds.play('message');
      toast(text, 'info', 8000);
      if (settings.notifications && 'Notification' in window && Notification.permission === 'granted') {
        const s = serverById(e.server_id);
        const n = new Notification(e.title, { body: text + (s ? ` · ${s.name}` : ''), silent: true });
        n.onclick = () => {
          window.ednid?.show();
          const ch = e.channel_id && channelById(e.channel_id);
          if (ch) openChannel(ch); else openServer(e.server_id);
        };
      }
    };
    if (left <= 15 * 60000 && left > 60000) fire(k15, `« ${e.title} » commence dans ${Math.round(left / 60000)} minutes.`);
    if (left <= 60000 && left > -10 * 60000) fire(k0, `« ${e.title} » commence maintenant !`);
  }
}
setInterval(() => { if (S.me) checkEventReminders(); }, 30000);

/* ======================================================================
 *  Messages vocaux : maintenir le bouton micro pour enregistrer
 * ==================================================================== */
let recorder = null;
function voiceRecordButton(key) {
  const btn = tip(h('button', { class: 'icon-btn rec-btn', type: 'button' }, icon('mic', 22)), 'Maintiens pour enregistrer un message vocal');
  const start = async e => {
    e.preventDefault();
    if (recorder || e.button > 0) return;
    if (!S.v15 && !window.MediaRecorder) return;
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints() }); }
    catch { return toast('Micro inaccessible : vérifie Paramètres → Voix et vidéo.', 'error'); }
    const type = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
    const rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 48000 } : {});
    const chunks = [];
    rec.ondataavailable = ev => ev.data.size && chunks.push(ev.data);
    recorder = { rec, stream, chunks, started: Date.now(), cancel: false, key };
    rec.start(250);
    btn.classList.add('recording');
    showRecordingUi();
    recorder.limit = setTimeout(() => stopRecording(false), 5 * 60000);
  };
  btn.addEventListener('pointerdown', start);
  btn.addEventListener('pointerup', () => stopRecording(false));
  btn.addEventListener('pointerleave', () => { if (recorder) stopRecording(true); });
  return btn;
}
function showRecordingUi() {
  const extras = document.querySelector('.composer .composer-extras');
  if (!extras) return;
  const time = h('span', { class: 'rec-time' }, '0:00');
  extras.replaceChildren(h('div', { class: 'rec-bar' }, h('span', { class: 'rec-dot' }), 'Enregistrement…', time,
    h('span', { class: 'muted small' }, 'Relâche pour envoyer · sors du bouton pour annuler')));
  const tick = setInterval(() => {
    if (!recorder) return clearInterval(tick);
    const s = Math.floor((Date.now() - recorder.started) / 1000);
    time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }, 250);
}
async function stopRecording(cancel) {
  const r = recorder;
  if (!r) return;
  recorder = null;
  clearTimeout(r.limit);
  document.querySelectorAll('.rec-btn').forEach(b => b.classList.remove('recording'));
  const done = new Promise(res => { r.rec.onstop = res; });
  try { r.rec.stop(); } catch { /* */ }
  await done;
  r.stream.getTracks().forEach(t => t.stop());
  renderComposerExtras();
  const ms = Date.now() - r.started;
  if (cancel) return toast('Message vocal annulé.', 'info');
  if (ms < 700) return toast('Maintiens le bouton micro pour enregistrer.', 'info');
  const blob = new Blob(r.chunks, { type: r.rec.mimeType || 'audio/webm' });
  const meta = await voiceMeta(blob, ms / 1000);
  const file = new File([blob], 'message-vocal.webm', { type: 'audio/webm' });
  file.voice = meta;
  sendMessage(r.key, '', [file], S.replyTo ? S.replyTo.id : null);
  S.replyTo = null;
}
async function voiceMeta(blob, fallback) {
  try {
    const ctx = new OfflineAudioContext(1, 48000, 48000);
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    const data = buf.getChannelData(0);
    const bars = 48;
    const step = Math.floor(data.length / bars) || 1;
    const peaks = [];
    for (let i = 0; i < bars; i++) {
      let m = 0;
      for (let j = i * step; j < Math.min(data.length, (i + 1) * step); j += 16) m = Math.max(m, Math.abs(data[j]));
      peaks.push(m);
    }
    const top = Math.max(...peaks) || 1;
    return { duration: Math.round(buf.duration * 10) / 10, waveform: peaks.map(p => Math.round(p / top * 100)) };
  } catch {
    return { duration: Math.round(fallback * 10) / 10, waveform: null };
  }
}
function voiceMsgEl(a) {
  const audio = new Audio(a.url);
  audio.preload = 'metadata';
  if (settings.speakerId && audio.setSinkId) audio.setSinkId(settings.speakerId).catch(() => {});
  const wave = (Array.isArray(a.waveform) && a.waveform.length ? a.waveform : Array.from({ length: 48 }, (_, i) => 30 + 25 * Math.sin(i / 2))).slice(0, 64);
  const bars = wave.map(v => h('span', { style: { height: Math.max(8, Math.min(100, v)) + '%' } }));
  const btn = h('button', { class: 'vm-play', type: 'button' }, icon('play', 18));
  const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const time = h('span', { class: 'vm-time' }, fmt(a.duration || 0));
  const waveEl = h('div', { class: 'vm-wave' }, bars);
  const paint = () => {
    const d = audio.duration && isFinite(audio.duration) ? audio.duration : a.duration || 1;
    const p = audio.currentTime / d;
    bars.forEach((b, i) => b.classList.toggle('on', i / bars.length < p));
    time.textContent = audio.paused && !audio.currentTime ? fmt(a.duration || d) : fmt(audio.currentTime);
  };
  audio.addEventListener('timeupdate', paint);
  audio.addEventListener('ended', () => { btn.replaceChildren(icon('play', 18)); audio.currentTime = 0; paint(); });
  btn.addEventListener('click', () => {
    if (audio.paused) { document.querySelectorAll('.vm-playing').forEach(x => x._stop?.()); audio.play(); btn.replaceChildren(icon('pause', 18)); el.classList.add('vm-playing'); }
    else { audio.pause(); btn.replaceChildren(icon('play', 18)); el.classList.remove('vm-playing'); }
  });
  waveEl.addEventListener('click', e => {
    const r = waveEl.getBoundingClientRect();
    const d = audio.duration && isFinite(audio.duration) ? audio.duration : a.duration;
    if (d) { audio.currentTime = (e.clientX - r.left) / r.width * d; paint(); }
  });
  const el = h('div', { class: 'voice-msg' }, btn, waveEl, time);
  el._stop = () => { audio.pause(); btn.replaceChildren(icon('play', 18)); el.classList.remove('vm-playing'); };
  return el;
}

/* ======================================================================
 *  Appui pour parler
 * ==================================================================== */
const PTT = { down: false, releaseTimer: null, globalOn: false };
function pttEnabled() { return settings.inputMode === 'ptt' && settings.pttKey && settings.pttKey.vk; }
function applyPtt() {
  const room = S.voice && !S.voice.connecting ? S.voice.room : null;
  if (!room || !room.setTransmit) return;
  room.setTransmit(!pttEnabled() || PTT.down);
}
function pttPress(down) {
  if (!pttEnabled()) return;
  clearTimeout(PTT.releaseTimer);
  if (down) {
    if (!PTT.down) { PTT.down = true; applyPtt(); renderVoicePanel(); }
  } else {
    PTT.releaseTimer = setTimeout(() => { PTT.down = false; applyPtt(); renderVoicePanel(); }, Number(settings.pttDelay ?? 200));
  }
}
/* Dans la fenêtre (secours, et hors Windows) */
function pttMatch(e) {
  const k = settings.pttKey;
  if (!k) return false;
  if (e.type.startsWith('mouse')) return k.mouse === e.button;
  return k.code ? k.code === e.code : false;
}
window.addEventListener('keydown', e => { if (pttEnabled() && !e.repeat && pttMatch(e) && !e.target.closest?.('input, textarea')) pttPress(true); });
window.addEventListener('keyup', e => { if (pttEnabled() && pttMatch(e)) pttPress(false); });
window.addEventListener('mousedown', e => { if (pttEnabled() && e.button >= 1 && pttMatch(e)) pttPress(true); });
window.addEventListener('mouseup', e => { if (pttEnabled() && e.button >= 1 && pttMatch(e)) pttPress(false); });
if (window.ednid && window.ednid.ptt) window.ednid.ptt.onChange(down => pttPress(down));

/* Démarre / arrête la surveillance globale selon l'état du vocal */
async function syncPtt() {
  const want = !!(pttEnabled() && S.voice);
  if (want && !PTT.globalOn && window.ednid?.ptt) { PTT.globalOn = await window.ednid.ptt.start(settings.pttKey.vk); }
  if (!want && PTT.globalOn) { window.ednid?.ptt?.stop(); PTT.globalOn = false; }
  if (!want) PTT.down = false;
  applyPtt();
}

/* Code de touche Windows (virtual-key) depuis un évènement clavier ou souris */
function vkFromEvent(e) {
  if (e.type === 'mousedown') return { 1: 4, 3: 5, 4: 6 }[e.button] || null;
  const k = e.key || '';
  if (/^[a-z]$/i.test(k)) return k.toUpperCase().charCodeAt(0);
  const c = e.code || '';
  let m;
  if ((m = /^Digit(\d)$/.exec(c))) return 48 + Number(m[1]);
  if ((m = /^Numpad(\d)$/.exec(c))) return 96 + Number(m[1]);
  if ((m = /^F(\d{1,2})$/.exec(c))) return 111 + Number(m[1]);
  return ({ Space: 32, Tab: 9, CapsLock: 20, ShiftLeft: 160, ShiftRight: 161, ControlLeft: 162, ControlRight: 163, AltLeft: 164, AltRight: 165,
    Backquote: 222, IntlBackslash: 226, Insert: 45, Home: 36, End: 35, PageUp: 33, PageDown: 34, Pause: 19, ScrollLock: 145,
    ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, NumpadAdd: 107, NumpadSubtract: 109, NumpadMultiply: 106, NumpadDivide: 111 })[c] || null;
}
function keyLabel(k) {
  if (!k) return 'Aucune';
  if (k.mouse != null) return { 1: 'Clic molette', 3: 'Souris 4 (arrière)', 4: 'Souris 5 (avant)' }[k.mouse] || 'Bouton souris';
  return k.label || k.code;
}
function pttSettingsBlock(redraw) {
  const mode = settings.inputMode || 'voice';
  const keyBtn = h('button', { class: 'btn ghost small', type: 'button' }, 'Touche : ', h('strong', null, keyLabel(settings.pttKey)));
  keyBtn.addEventListener('click', () => {
    keyBtn.replaceChildren('Appuie sur une touche ou un bouton de souris… (Échap : annuler)');
    const done = () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('mousedown', onMouse, true); redraw(); };
    const onKey = e => {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') return done();
      const vk = vkFromEvent(e);
      if (!vk) { toast('Cette touche ne peut pas servir. Essaie une lettre, F1 à F12, Maj, Ctrl ou un bouton de souris.', 'error'); return done(); }
      settings.pttKey = { vk, code: e.code, label: e.key.length === 1 ? e.key.toUpperCase() : e.code.replace(/^(Key|Digit)/, '') };
      saveSettings(); syncPtt(); done();
    };
    const onMouse = e => {
      if (e.button < 1 || e.button === 2) return;
      e.preventDefault(); e.stopPropagation();
      settings.pttKey = { vk: vkFromEvent(e), mouse: e.button };
      saveSettings(); syncPtt(); done();
    };
    setTimeout(() => { window.addEventListener('keydown', onKey, true); window.addEventListener('mousedown', onMouse, true); }, 50);
  });
  const delayVal = h('span', { class: 'muted small' }, (settings.pttDelay ?? 200) + ' ms');
  const delay = h('input', { type: 'range', min: 0, max: 1000, step: 20, value: settings.pttDelay ?? 200, style: { flex: 1 } });
  delay.addEventListener('input', () => { settings.pttDelay = Number(delay.value); delayVal.textContent = delay.value + ' ms'; saveSettings(); });
  return h('div', { class: 'denoise-box' },
    h('div', { class: 'row' },
      ...[['voice', 'Détection de la voix'], ['ptt', 'Appui pour parler']].map(([v, l]) => h('button', { type: 'button', class: 'tag-chip' + (mode === v ? ' active' : ''),
        onclick: () => { settings.inputMode = v; saveSettings(); syncPtt(); redraw(); } }, l))),
    mode === 'ptt' ? [
      h('div', { class: 'row' }, keyBtn),
      h('div', { class: 'row' }, h('span', { class: 'muted small' }, 'Délai de relâche'), delay, delayVal),
      h('p', { class: 'muted small' }, window.ednid?.ptt ? 'La touche marche même quand tu es dans un jeu ou une autre appli, et elle n’est pas bloquée pour eux. Les boutons latéraux de souris marchent aussi.' : 'La touche marche quand Midcord est au premier plan.'),
    ] : null);
}

/* ======================================================================
 *  Soundboard : sons joués pour tout le salon vocal
 * ==================================================================== */
S.sounds = new Map(); // serverId -> [sons]
const BUILTIN_SOUNDS = [
  { id: 'builtin:ding', name: 'Ding', emoji: '🔔' },
  { id: 'builtin:tada', name: 'Tada', emoji: '🎉' },
  { id: 'builtin:klaxon', name: 'Klaxon', emoji: '📯' },
  { id: 'builtin:badum', name: 'Ba-dum-tss', emoji: '🥁' },
  { id: 'builtin:triste', name: 'Trombone triste', emoji: '🎺' },
  { id: 'builtin:laser', name: 'Laser', emoji: '🔫' },
];
async function loadSounds(serverIds) {
  if (!S.v15 || !serverIds.length) return;
  const { data } = await sb.from('server_sounds').select('*').in('server_id', serverIds).order('created_at');
  S.sounds.clear();
  for (const s of data || []) { if (!S.sounds.has(s.server_id)) S.sounds.set(s.server_id, []); S.sounds.get(s.server_id).push(s); }
}
function synthSound(id, vol) {
  const ctx = new AudioContext();
  if (settings.speakerId && ctx.setSinkId) ctx.setSinkId(settings.speakerId).catch(() => {});
  const out = ctx.createGain();
  out.gain.value = 0.25 * vol;
  out.connect(ctx.destination);
  const t = ctx.currentTime + 0.02;
  const note = (f, s, d, type = 'sine', g = 1, slide) => {
    const o = ctx.createOscillator(); const gg = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f, t + s);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + s + d);
    gg.gain.setValueAtTime(0, t + s); gg.gain.linearRampToValueAtTime(g, t + s + 0.01); gg.gain.exponentialRampToValueAtTime(0.001, t + s + d);
    o.connect(gg).connect(out); o.start(t + s); o.stop(t + s + d + 0.05);
  };
  const noise = (s, d, g = 0.6, hp = 4000) => {
    const len = Math.floor(ctx.sampleRate * d);
    const b = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = b.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource(); src.buffer = b;
    const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp;
    const gg = ctx.createGain(); gg.gain.value = g;
    src.connect(f).connect(gg).connect(out); src.start(t + s);
  };
  ({
    'builtin:ding': () => { note(1318, 0, 1.2, 'sine', 1); note(2637, 0, 0.6, 'sine', 0.3); },
    'builtin:tada': () => { [523, 659, 784].forEach((f, i) => note(f, i * 0.09, 0.25, 'triangle', 0.8)); [523, 659, 784, 1046].forEach(f => note(f, 0.32, 1, 'triangle', 0.5)); },
    'builtin:klaxon': () => { note(392, 0, 0.35, 'sawtooth', 0.6); note(392, 0.45, 0.8, 'sawtooth', 0.6); note(494, 0.45, 0.8, 'sawtooth', 0.4); },
    'builtin:badum': () => { note(110, 0, 0.18, 'sine', 1, 60); note(140, 0.2, 0.18, 'sine', 1, 70); noise(0.42, 0.6, 0.5, 6000); },
    'builtin:triste': () => { [392, 370, 349].forEach((f, i) => note(f, i * 0.45, 0.42, 'sawtooth', 0.4)); note(330, 1.35, 1.2, 'sawtooth', 0.4, 300); },
    'builtin:laser': () => { note(1800, 0, 0.35, 'square', 0.4, 200); },
  }[id] || (() => {}))();
  setTimeout(() => ctx.close(), 3500);
}
const lastSoundFrom = new Map();
function playBoardSound(p) {
  if (!p || settings.soundboard === false) return;
  const room = S.voice && !S.voice.connecting ? S.voice.room : null;
  if (!room || room.deafened) return;
  const now = Date.now();
  if (now - (lastSoundFrom.get(p.from) || 0) < 1200) return; // anti-spam
  lastSoundFrom.set(p.from, now);
  if (p.from && isLocalMuted(p.from)) return;
  const vol = Math.max(0, Math.min(2, Number(p.volume) || 1)) * Number(settings.soundboardVolume ?? 0.7);
  if (String(p.id).startsWith('builtin:')) return synthSound(p.id, vol);
  if (!/^https?:\/\//.test(p.url || '')) return;
  const a = new Audio(p.url);
  a.volume = Math.min(1, vol);
  if (settings.speakerId && a.setSinkId) a.setSinkId(settings.speakerId).catch(() => {});
  a.play().catch(() => {});
  setTimeout(() => a.pause(), 8000);
}
function openSoundboard(anchor) {
  const room = S.voice && !S.voice.connecting ? S.voice.room : null;
  if (!room) return;
  const sid = S.voice.serverId;
  const play = s => {
    const p = { id: s.id, url: s.url || null, volume: s.volume ?? 1, from: S.me.id, name: s.name };
    room.sendSound?.(p);
    playBoardSound(p);
  };
  const btn = s => h('button', { type: 'button', class: 'sb-btn', onclick: () => play(s) }, h('span', { class: 'sb-emoji' }, s.emoji || '🔊'), h('span', { class: 'ellipsis' }, s.name));
  const custom = sid ? (S.sounds.get(sid) || []) : [];
  openPopover(anchor, h('div', { class: 'soundboard' },
    h('div', { class: 'emoji-sec' }, 'Soundboard'),
    h('div', { class: 'sb-grid' }, BUILTIN_SOUNDS.map(btn)),
    custom.length ? [h('div', { class: 'emoji-sec' }, serverById(sid)?.name || 'Serveur'), h('div', { class: 'sb-grid' }, custom.map(btn))] : null,
    sid && can(sid, P.MANAGE_EXPRESSIONS) ? h('button', { class: 'link-btn small', type: 'button', onclick: () => { popoverClose?.(); openServerSettings(serverById(sid), 'sounds'); } }, 'Ajouter des sons au serveur') : null,
    h('p', { class: 'muted small' }, 'Tout le salon vocal entend le son.')), { side: 'top' });
}

function drawSoundsTab(pane, sid) {
  const list = S.sounds.get(sid) || [];
  const input = h('input', { type: 'file', accept: 'audio/mpeg,audio/ogg,audio/wav,audio/webm,.mp3,.ogg,.wav', hidden: true });
  const err = formError();
  input.addEventListener('change', async () => {
    const f = input.files[0];
    input.value = '';
    if (!f) return;
    if (f.size > 512 * 1024) { err.textContent = 'Le son dépasse 512 Ko.'; return; }
    try {
      const buf = await new OfflineAudioContext(1, 48000, 48000).decodeAudioData(await f.arrayBuffer());
      if (buf.duration > 6.5) { err.textContent = `Le son dure ${buf.duration.toFixed(1)} s : 6 secondes maximum.`; return; }
    } catch { err.textContent = 'Ce fichier n’est pas un son lisible (mp3, ogg, wav).'; return; }
    try {
      const up = await uploadFile(f);
      const { error } = await sb.from('server_sounds').insert({ id: uuid(), server_id: sid, name: f.name.replace(/\.[^.]+$/, '').slice(0, 32) || 'Son', emoji: '🔊', url: up.url, created_by: S.me.id });
      if (error) throw error;
      await loadSounds(S.servers.map(s => s.id));
      drawSoundsTab(pane, sid);
    } catch (ex) { err.textContent = friendlyError(ex); }
  });
  pane.replaceChildren(
    h('h2', null, 'Soundboard'),
    h('p', { class: 'muted small' }, 'Des sons courts que les membres jouent en vocal pour tout le salon (6 s et 512 Ko maximum, 24 par serveur). Les 6 sons de base sont toujours disponibles.'),
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', disabled: list.length >= 24, onclick: () => input.click() }, icon('plus', 16), 'Ajouter un son'), h('span', { class: 'muted small' }, `${list.length} / 24`), input),
    err,
    h('div', { class: 'expr-list' }, list.map(s => {
      const name = h('input', { class: 'input', value: s.name, maxlength: 32 });
      const emo = h('input', { class: 'input', value: s.emoji, maxlength: 8, style: { width: '60px' } });
      const vol = h('input', { type: 'range', min: 0, max: 2, step: 0.1, value: s.volume ?? 1, style: { width: '90px' } });
      const save = debounce(async () => { await sb.from('server_sounds').update({ name: name.value.trim() || s.name, emoji: emo.value.trim(), volume: Number(vol.value) }).eq('id', s.id); loadSounds(S.servers.map(x => x.id)); }, 400);
      [name, emo, vol].forEach(x => x.addEventListener('input', save));
      return h('div', { class: 'expr-row' }, emo, name,
        tip(h('button', { class: 'icon-btn', type: 'button', onclick: () => { const a = new Audio(s.url); a.volume = Math.min(1, Number(vol.value)); a.play(); } }, icon('play', 16)), 'Écouter'),
        tip(h('span', { class: 'row', style: { gap: '4px' } }, icon('volume', 14), vol), 'Volume'),
        h('div', { class: 'spacer' }),
        tip(h('button', { class: 'icon-btn danger', type: 'button', onclick: async () => {
          await sb.from('server_sounds').delete().eq('id', s.id);
          await loadSounds(S.servers.map(x => x.id));
          drawSoundsTab(pane, sid);
        } }, icon('trash', 16)), 'Supprimer'));
    })));
}
