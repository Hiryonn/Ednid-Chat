'use strict';
/* =====================================================================
 *  Midcord 1.9 — messages programmés et rappels
 *  • Programmer l'envoi : bouton + → « Programmer l'envoi », ou Ctrl+Maj+Entrée
 *    dans la zone de saisie. Le message part à l'heure choisie, même si
 *    Midcord est fermé (pg_cron dans Supabase ; sinon dès que Midcord s'ouvre).
 *  • Rappels : survol d'un message → horloge → « dans 1 heure », « demain 9 h »…
 *  • Bouton horloge en haut à droite : liste, modifier, envoyer maintenant, annuler.
 *  Tables scheduled_messages et message_reminders (supabase/schema.sql, 1.9).
 * ===================================================================== */

S.scheduled = [];   // mes messages programmés (en attente ou en échec)
S.reminders = [];   // mes rappels (à venir, et passés depuis moins de 24 h)
S.reminderMsgs = new Map(); // messageId -> message (aperçu)

/* ------------------------------ Dates ------------------------------ */
const pad2 = n => String(n).padStart(2, '0');
const toLocalInput = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
function atHour(dayOffset, hour, minute = 0) {
  const d = new Date();
  d.setDate(d.getDate() + dayOffset);
  d.setHours(hour, minute, 0, 0);
  return d;
}
function nextMonday9() {
  const d = new Date();
  const add = ((8 - d.getDay()) % 7) || 7;
  return atHour(add, 9);
}
function fmtWhen(iso) {
  const d = new Date(iso);
  const day = new Date(d); day.setHours(0, 0, 0, 0);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.round((day - today) / 864e5);
  const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (diff === 0) return `aujourd’hui à ${time}`;
  if (diff === 1) return `demain à ${time}`;
  if (diff === -1) return `hier à ${time}`;
  const opts = { weekday: 'long', day: 'numeric', month: 'long' };
  if (d.getFullYear() !== today.getFullYear()) opts.year = 'numeric';
  return `${d.toLocaleDateString('fr-FR', opts)} à ${time}`;
}

/* Choix rapides, communs aux messages programmés et aux rappels */
function schedulePresets(kind) {
  const now = new Date();
  const list = kind === 'reminder'
    ? [['Dans 20 minutes', new Date(Date.now() + 20 * 60e3)], ['Dans 1 heure', new Date(Date.now() + 3600e3)], ['Dans 3 heures', new Date(Date.now() + 3 * 3600e3)]]
    : [['Dans 1 heure', new Date(Math.ceil((Date.now() + 3600e3) / 300e3) * 300e3)]];
  if (now.getHours() < 19 || (now.getHours() === 19 && now.getMinutes() < 30)) list.push(['Ce soir à 20 h', atHour(0, 20)]);
  list.push(['Demain à 9 h', atHour(1, 9)]);
  if (now.getDay() !== 0) list.push(['Lundi à 9 h', nextMonday9()]);
  return list;
}

/* Où part un message programmé : « #général · Mon serveur » ou « @Léa » */
function scheduledPlace(r) {
  if (r.thread_id) { const t = threadById(r.thread_id); return t ? '@' + nameOf(t.other) : 'Message privé'; }
  const c = channelById(r.channel_id);
  const s = c && serverById(c.server_id);
  const post = r.post_id && typeof postById === 'function' ? postById(r.post_id) : null;
  return (c ? '#' + c.name : 'Salon') + (post ? ' › ' + post.title : '') + (s ? ' · ' + s.name : '');
}
const keyOfScheduled = r => r.post_id ? 'p:' + r.post_id : r.channel_id ? 'c:' + r.channel_id : 't:' + r.thread_id;
const plainOf = text => roleMentionPlain(channelPlain(emojiPlain(text || '')));

/* ------------------------------ Données ------------------------------ */
async function loadScheduled() {
  if (!S.v19) return;
  const since = new Date(Date.now() - 864e5).toISOString();
  const [a, b] = await Promise.all([
    sb.from('scheduled_messages').select('*').in('status', ['pending', 'failed']).order('send_at'),
    sb.from('message_reminders').select('*').or(`done.eq.false,remind_at.gte.${since}`).order('remind_at'),
  ]);
  const before = new Map(S.scheduled.map(r => [r.id, r.status]));
  if (!a.error) S.scheduled = a.data || [];
  if (!b.error) S.reminders = b.data || [];
  // Aperçu des messages à rappeler (pour la liste)
  const need = S.reminders.map(r => r.message_id).filter(id => !S.reminderMsgs.has(id));
  if (need.length) {
    const { data } = await sb.from('messages').select('id, author_id, content, attachments, channel_id, thread_id, post_id, created_at').in('id', need);
    for (const m of data || []) S.reminderMsgs.set(m.id, m);
    await ensureProfiles((data || []).map(m => m.author_id));
  }
  // Un message qui vient d'échouer : on prévient une fois
  for (const r of S.scheduled) {
    if (r.status === 'failed' && before.get(r.id) === 'pending') toast(`Ton message programmé pour ${scheduledPlace(r)} n’est pas parti : ${r.error || 'erreur inconnue'}`, 'error', 9000);
  }
  refreshScheduledUi();
}

function refreshScheduledUi() {
  const n = S.scheduled.filter(r => r.status === 'pending').length + S.reminders.filter(r => !r.done).length;
  const failed = S.scheduled.some(r => r.status === 'failed');
  for (const b of document.querySelectorAll('.sched-btn')) {
    b.querySelector('.sched-count')?.remove();
    if (n || failed) b.append(h('span', { class: 'sched-count' + (failed ? ' failed' : '') }, failed ? '!' : String(n)));
  }
  if (typeof renderComposerExtras === 'function') renderComposerExtras();
}

/* Toutes les 20 s : envoie ce qui est dû (si pg_cron n'est pas là), relit les statuts, déclenche les rappels */
let schedBusy = false;
async function tickScheduled() {
  if (!S.v19 || !S.me || schedBusy) return;
  schedBusy = true;
  try {
    const now = Date.now();
    if (S.scheduled.some(r => r.status === 'pending' && new Date(r.send_at) <= now)) {
      await sb.rpc('send_my_scheduled');
      await loadScheduled();
    }
    for (const r of S.reminders.filter(x => !x.done && new Date(x.remind_at) <= now)) await fireReminder(r);
  } catch (err) {
    console.warn('Messages programmés', err);
  } finally {
    schedBusy = false;
  }
}
setInterval(tickScheduled, 20000);
setInterval(() => { if (S.v19 && S.me) loadScheduled().catch(() => {}); }, 5 * 60000); // autres PC
window.addEventListener('focus', () => { if (S.v19 && S.me) loadScheduled().then(tickScheduled).catch(() => {}); });
(function waitForLogin() {
  // Premier chargement dès que la base est connue
  if (S.me && typeof S.v19 === 'boolean') { loadScheduled().then(tickScheduled).catch(() => {}); return; }
  setTimeout(waitForLogin, 1000);
})();

/* ------------------------------ Programmer un message ------------------------------ */
function openScheduleFromComposer(key) {
  if (!S.v19) return toast('Les messages programmés arrivent dès que le fichier supabase/schema.sql est relancé dans Supabase.', 'info');
  const ta = document.querySelector(`.composer[data-key="${key}"] textarea`);
  const text = ta ? ta.value.trim() : '';
  const files = S.pendingFiles.slice();
  if (!text && !files.length) return toast('Écris d’abord le message à programmer.', 'info');
  openScheduleModal({
    key, text, files, replyTo: S.replyTo ? S.replyTo.id : null,
    onDone: () => {
      if (ta) { ta.value = ''; autosize(ta); }
      S.pendingFiles = [];
      S.replyTo = null;
      renderComposerExtras();
    },
  });
}

/* Création (key, text, files) ou modification (row) */
function openScheduleModal({ key, text = '', files = [], replyTo = null, row = null, onDone }) {
  const editing = !!row;
  const k = editing ? keyOfScheduled(row) : key;
  const ta = h('textarea', { class: 'input', rows: 4, maxlength: 4000 });
  ta.value = editing ? plainOf(row.content) : text;
  let when = editing ? new Date(row.send_at) : null;
  const input = h('input', { class: 'input', type: 'datetime-local', min: toLocalInput(new Date()), value: when ? toLocalInput(when) : '' });
  const summary = h('p', { class: 'muted small sched-summary' });
  const presets = h('div', { class: 'sched-presets' });
  const draw = () => {
    presets.replaceChildren(...schedulePresets('message').map(([label, d]) =>
      h('button', { type: 'button', class: 'sched-chip' + (when && Math.abs(when - d) < 60e3 ? ' active' : ''), onclick: () => { when = d; input.value = toLocalInput(d); draw(); } },
        label, h('small', null, d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })))));
    summary.textContent = when ? `Sera envoyé ${fmtWhen(when)} dans ${scheduledPlace({ channel_id: k.startsWith('c:') ? k.slice(2) : (k.startsWith('p:') ? postById(k.slice(2))?.channel_id : null), thread_id: k.startsWith('t:') ? k.slice(2) : null, post_id: k.startsWith('p:') ? k.slice(2) : null })}.`
      : 'Choisis quand l’envoyer.';
  };
  input.addEventListener('input', () => { when = input.value ? new Date(input.value) : null; draw(); });
  draw();
  const err = formError();
  openModal({
    title: editing ? 'Modifier le message programmé' : 'Programmer l’envoi', cls: 'small',
    subtitle: 'Il partira à l’heure choisie, même si Midcord est fermé.',
    body: h('div', { class: 'stack' },
      h('label', null, 'Message'), ta,
      files.length ? h('p', { class: 'muted small' }, `📎 ${files.length} fichier${files.length > 1 ? 's' : ''} joint${files.length > 1 ? 's' : ''}`) : null,
      editing && row.attachments?.length ? h('p', { class: 'muted small' }, `📎 ${row.attachments.length} fichier${row.attachments.length > 1 ? 's' : ''} joint${row.attachments.length > 1 ? 's' : ''}`) : null,
      h('label', null, 'Quand'), presets, input, summary, err),
    actions: [{ label: 'Annuler', kind: 'ghost' }, { label: editing ? 'Enregistrer' : 'Programmer', submit: true, onClick: async () => {
      err.textContent = '';
      const body = ta.value.trim();
      if (!body && !files.length && !(row && row.attachments?.length)) { err.textContent = 'Le message est vide.'; return false; }
      if (!when || isNaN(when)) { err.textContent = 'Choisis une date et une heure.'; return false; }
      if (when < Date.now() + 30e3) { err.textContent = 'Choisis un moment dans le futur (ou envoie-le tout de suite).'; return false; }
      if (when > Date.now() + 364 * 864e5) { err.textContent = 'Pas plus d’un an à l’avance.'; return false; }
      const [kind, id] = k.split(':');
      const post = kind === 'p' ? postById(id) : null;
      const sid = kind === 't' ? null : channelById(post ? post.channel_id : id)?.server_id || null;
      try {
        if (editing) {
          const { error } = await sb.from('scheduled_messages').update({ content: prepareOutgoing(body, sid), send_at: when.toISOString() }).eq('id', row.id).eq('status', 'pending');
          if (error) throw error;
        } else {
          const attachments = [];
          if (files.length) {
            const t = toast(`Envoi de ${files.length} fichier${files.length > 1 ? 's' : ''}…`, 'info', 0);
            try {
              for (const f of files) { const a = await uploadFile(f); if (f.spoiler) a.spoiler = true; attachments.push(a); }
            } finally { t.remove(); }
          }
          const { error } = await sb.from('scheduled_messages').insert({
            author_id: S.me.id,
            channel_id: kind === 'c' ? id : post ? post.channel_id : null,
            thread_id: kind === 't' ? id : null,
            post_id: post ? post.id : null,
            content: prepareOutgoing(body, sid),
            attachments,
            reply_to: replyTo,
            send_at: when.toISOString(),
          });
          if (error) throw error;
        }
      } catch (ex) {
        err.textContent = /row-level security/i.test(ex.message || '') ? 'Impossible de programmer ici (droits du salon, ou 100 messages programmés au maximum).' : friendlyError(ex);
        return false;
      }
      toast(`${editing ? 'Modifié' : 'Programmé'} : envoi ${fmtWhen(when)}.`, 'info');
      if (onDone) onDone();
      await loadScheduled();
    } }],
  });
}

async function sendScheduledNow(r) {
  const { data, error } = await sb.rpc('deliver_scheduled', { sid: r.id });
  if (error) toast(friendlyError(error), 'error');
  else if (data === 'failed') toast('Le message n’a pas pu partir. Regarde la raison dans la liste.', 'error');
  await loadScheduled();
}
async function cancelScheduled(r) {
  const { error } = await sb.from('scheduled_messages').delete().eq('id', r.id);
  if (error) return toast(friendlyError(error), 'error');
  await loadScheduled();
}
async function retryScheduled(r) {
  // Un message en échec repart dans 1 minute (les droits sont revérifiés)
  const { error } = await sb.from('scheduled_messages').delete().eq('id', r.id);
  if (error) return toast(friendlyError(error), 'error');
  const { id, status, error: _e, message_id, created_at, ...rest } = r;
  const { error: e2 } = await sb.from('scheduled_messages').insert({ ...rest, send_at: new Date(Date.now() + 60e3).toISOString() });
  if (e2) toast(friendlyError(e2), 'error'); else toast('Nouvel essai dans une minute.', 'info');
  await loadScheduled();
}

/* Bandeau au-dessus de la zone de saisie : « 2 messages programmés ici » */
function scheduledBar(key) {
  if (!S.v19 || !key) return null;
  const mine = S.scheduled.filter(r => r.status === 'pending' && keyOfScheduled(r) === key);
  if (!mine.length) return null;
  const next = mine[0];
  return h('div', { class: 'sched-bar', onclick: e => openScheduledPanel(e.currentTarget) },
    icon('clock', 14),
    h('span', { class: 'ellipsis' }, mine.length === 1 ? `1 message programmé ici, envoi ${fmtWhen(next.send_at)}` : `${mine.length} messages programmés ici, prochain ${fmtWhen(next.send_at)}`),
    h('span', { class: 'link-btn small' }, 'Voir'));
}

/* ------------------------------ Rappels ------------------------------ */
function openReminderMenu(anchor, m) {
  if (!S.v19) return toast('Les rappels arrivent dès que le fichier supabase/schema.sql est relancé dans Supabase.', 'info');
  const set = async d => {
    popoverClose?.();
    const { error } = await sb.from('message_reminders').insert({ user_id: S.me.id, message_id: m.id, remind_at: d.toISOString() });
    if (error) return toast(friendlyError(error), 'error');
    toast(`Je te le rappelle ${fmtWhen(d)}.`, 'info');
    await loadScheduled();
  };
  const custom = h('input', { class: 'input', type: 'datetime-local', min: toLocalInput(new Date()), value: toLocalInput(atHour(1, 9)) });
  openPopover(anchor, h('div', { class: 'menu remind-menu' },
    h('div', { class: 'menu-title' }, icon('clock', 14), ' Me le rappeler'),
    schedulePresets('reminder').map(([label, d]) => h('button', { class: 'menu-item', onclick: () => set(d) },
      h('span', null, label), h('small', { class: 'muted' }, d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })))),
    h('div', { class: 'menu-sep' }),
    h('div', { class: 'remind-custom' }, custom,
      h('button', { class: 'btn small', onclick: () => {
        const d = new Date(custom.value);
        if (isNaN(d) || d < Date.now()) return toast('Choisis un moment dans le futur.', 'error');
        set(d);
      } }, 'OK'))), { side: 'bottom' });
}

async function fireReminder(r) {
  r.done = true;
  await sb.from('message_reminders').update({ done: true }).eq('id', r.id);
  const { data: m } = await sb.from('messages').select('*').eq('id', r.message_id).maybeSingle();
  if (!m) return; // message supprimé entre-temps
  await ensureProfiles([m.author_id]);
  const where = scheduledPlace(m);
  const preview = plainOf(m.content).replace(/\s+/g, ' ').slice(0, 140) || (m.attachments?.length ? '📎 Fichier joint' : '');
  Sounds.play('message');
  const el = toast('', 'info reminder-toast', 15000);
  el.replaceChildren(
    h('div', { class: 'row' }, icon('clock', 16), h('strong', null, 'Rappel'), h('span', { class: 'muted small' }, where)),
    h('div', { class: 'small' }, h('strong', null, nameOf(m.author_id) + ' : '), preview),
    h('button', { class: 'btn small', onclick: () => { el.remove(); openSearchHit(m); } }, 'Aller au message'));
  if (settings.notifications && settings.status !== 'dnd' && 'Notification' in window && Notification.permission === 'granted') {
    const n = new Notification('Rappel · ' + where, { body: `${nameOf(m.author_id)} : ${preview}`, silent: true });
    n.onclick = () => { window.ednid?.show(); openSearchHit(m); };
    window.ednid?.flash();
  }
  refreshScheduledUi();
}

/* ------------------------------ Bouton horloge et liste ------------------------------ */
function scheduledButton() {
  if (!S.v19) return null;
  const btn = tip(h('button', { class: 'icon-btn sched-btn', onclick: e => openScheduledPanel(e.currentTarget) }, icon('clock', 20)), 'Messages programmés et rappels');
  setTimeout(refreshScheduledUi, 0);
  return btn;
}

function openScheduledPanel(anchor) {
  const panel = h('div', { class: 'menu sched-panel' });
  const draw = () => {
    const pending = S.scheduled.filter(r => r.status === 'pending');
    const failed = S.scheduled.filter(r => r.status === 'failed');
    const upcoming = S.reminders.filter(r => !r.done);
    const past = S.reminders.filter(r => r.done);
    const act = (label, fn, cls = '') => h('button', { class: 'link-btn small ' + cls, onclick: async e => { e.stopPropagation(); await fn(); draw(); } }, label);
    const schedRow = r => h('div', { class: 'sched-item' + (r.status === 'failed' ? ' failed' : '') },
      h('div', { class: 'row' }, h('strong', { class: 'ellipsis grow' }, scheduledPlace(r)),
        h('span', { class: 'muted small' }, r.status === 'failed' ? 'pas envoyé' : fmtWhen(r.send_at))),
      h('div', { class: 'sched-text', html: renderMarkdown(r.content || (r.attachments?.length ? '📎 Fichier joint' : '')) }),
      r.status === 'failed' ? h('p', { class: 'search-error small' }, r.error || 'Erreur inconnue') : null,
      h('div', { class: 'row sched-actions' },
        r.status === 'pending' ? act('Envoyer maintenant', () => sendScheduledNow(r)) : act('Réessayer', () => retryScheduled(r)),
        r.status === 'pending' ? act('Modifier', () => { popoverClose?.(); openScheduleModal({ row: r }); }) : null,
        act(r.status === 'pending' ? 'Annuler l’envoi' : 'Supprimer', () => cancelScheduled(r), 'danger')));
    const remRow = r => { const m = S.reminderMsgs.get(r.message_id); return h('div', { class: 'sched-item' + (r.done ? ' done' : '') },
      h('div', { class: 'row' }, h('strong', { class: 'ellipsis grow' }, m ? scheduledPlace(m) : 'Message'),
        h('span', { class: 'muted small' }, (r.done ? 'rappelé ' : '') + fmtWhen(r.remind_at))),
      m ? h('div', { class: 'sched-text' }, h('strong', null, nameOf(m.author_id) + ' : '), plainOf(m.content).replace(/\s+/g, ' ').slice(0, 200) || '📎 Fichier joint')
        : h('div', { class: 'sched-text muted' }, 'Message supprimé.'),
      h('div', { class: 'row sched-actions' },
        act('Aller au message', async () => {
          const { data: m } = await sb.from('messages').select('*').eq('id', r.message_id).maybeSingle();
          if (!m) return toast('Ce message a été supprimé.', 'info');
          popoverClose?.();
          openSearchHit(m);
        }),
        act(r.done ? 'Retirer' : 'Supprimer', async () => { await sb.from('message_reminders').delete().eq('id', r.id); await loadScheduled(); }, 'danger'))); };
    panel.replaceChildren(
      h('div', { class: 'menu-title' }, icon('clock', 14), ' Messages programmés'),
      pending.length || failed.length ? [...failed, ...pending].map(schedRow)
        : h('p', { class: 'muted small', style: { padding: '4px 8px' } }, 'Aucun. Pour en programmer un : bouton + de la zone de saisie → « Programmer l’envoi », ou Ctrl+Maj+Entrée.'),
      h('div', { class: 'menu-title' }, icon('bell', 14), ' Rappels'),
      upcoming.length || past.length ? [...upcoming, ...past].map(remRow)
        : h('p', { class: 'muted small', style: { padding: '4px 8px' } }, 'Aucun. Survole un message et clique sur l’horloge pour qu’on te le rappelle.'));
  };
  draw();
  openPopover(anchor, panel, { side: 'bottom' });
  const pop = panel.closest('.popover');
  if (pop && anchor) {
    const r = anchor.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.right - pop.offsetWidth, window.innerWidth - pop.offsetWidth - 8)) + 'px';
  }
}
