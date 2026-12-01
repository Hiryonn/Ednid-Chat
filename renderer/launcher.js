'use strict';
/* =====================================================================
 *  Midcord — ce que font tes amis dans les logiciels Ednid Factory
 *  (« Édite la carte 3 », « Écoute Shadow is the Light », « Joue à … »).
 *  Les données viennent du launcher Ednid Factory (table launcher_activity,
 *  visible seulement par les amis, cf. ednid-factory/supabase/launcher.sql).
 * ===================================================================== */

const LA = {
  rows: new Map(),       // userId -> ligne launcher_activity
  online: new Set(),     // utilisateurs connectés au launcher
  ch: null,
  unavailable: false,    // tables du launcher absentes de la base
};

async function startLauncherActivity() {
  // Qui a le launcher ouvert (on écoute seulement, sans s'y annoncer)
  LA.ch = sb.channel('ednid-factory-presence', { config: { presence: { key: S.me.id } } });
  LA.ch.on('presence', { event: 'sync' }, () => {
    LA.online = new Set(Object.keys(LA.ch.presenceState() || {}));
    onPresenceChanged();
  }).subscribe();

  const { data, error } = await sb.from('launcher_activity').select('*');
  if (error) {
    LA.unavailable = true; // launcher.sql pas encore lancé : rien à afficher
    return;
  }
  LA.rows = new Map((data || []).map(r => [r.user_id, r]));
  sb.channel('ednid-launcher-activity')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'launcher_activity' }, p => {
      if (p.eventType === 'DELETE') { if (p.old && p.old.user_id) LA.rows.delete(p.old.user_id); }
      else if (p.new && p.new.user_id) LA.rows.set(p.new.user_id, p.new);
      onPresenceChanged();
    })
    .subscribe();
  setInterval(onPresenceChanged, 60 * 1000); // « depuis 12 min » avance
  onPresenceChanged();
}

/* Logiciels utilisés en ce moment par uid (vide s'il n'a pas le launcher ouvert) */
function launcherApps(uid) {
  const row = LA.rows.get(uid);
  if (!row || !LA.online.has(uid) || !Array.isArray(row.apps)) return [];
  if (Date.now() - Date.parse(row.updated_at || 0) > 10 * 60 * 1000) return [];
  return row.apps.filter(a => a && a.name);
}

const launcherVerb = a => (a.kind === 'game' ? 'Joue à' : 'Utilise');

/* Une ligne courte pour les listes : « Mon fangame · Partie en ligne » ou « Joue à Mon fangame » */
function launcherActivityText(uid) {
  const apps = launcherApps(uid);
  if (!apps.length) return '';
  const a = apps[0];
  const txt = a.details ? `${a.name} · ${a.details}` : `${launcherVerb(a)} ${a.name}`;
  return apps.length > 1 ? `${txt} (+${apps.length - 1})` : txt;
}

/* Petite ligne colorée pour les listes, ou null */
function launcherActivityEl(uid, cls = 'ellipsis') {
  const t = launcherActivityText(uid);
  return t ? h('small', { class: cls + ' la-line', title: t }, icon('signal', 11), ' ', t) : null;
}

function launcherSince(ms) {
  if (!ms) return '';
  const min = Math.max(0, Math.floor((Date.now() - ms) / 60000));
  if (min < 1) return "depuis moins d'une minute";
  if (min < 60) return `depuis ${min} min`;
  return `depuis ${Math.floor(min / 60)} h${min % 60 ? ' ' + String(min % 60).padStart(2, '0') : ''}`;
}

/* Ouvre le launcher : ednid-factory://join/<uid>, ://profile/<uid>, ://app/<id> */
async function openLauncherLink(action, target) {
  const url = `ednid-factory://${action}/${target}`;
  const ok = window.ednid && window.ednid.openLauncher ? await window.ednid.openLauncher(url) : false;
  if (!ok) toast("Impossible d'ouvrir Ednid Factory. Est-il installé sur ce PC ?", 'error');
  return ok;
}

/* Rejoindre un ami dans un logiciel précis (Spot-On, Ednid Anime…).
   Un seul logiciel à rejoindre : ancien format de lien, compris par tous les launchers. */
function joinFriendApp(uid, appId) {
  const joinable = launcherApps(uid).filter(a => a.joinable);
  return joinable.length > 1 && appId ? openLauncherLink('join', `${uid}/${appId}`) : openLauncherLink('join', uid);
}

/* Bloc détaillé pour la carte de profil */
function launcherActivityCard(uid) {
  const apps = launcherApps(uid);
  if (!apps.length) return null;
  return [
    h('div', { class: 'pc-sep' }),
    h('div', { class: 'pc-label' }, 'Sur Ednid Factory'),
    apps.map(a => h('div', { class: 'la-card' },
      h('div', { class: 'la-text' },
        h('div', { class: 'la-app' }, launcherVerb(a) + ' ', h('strong', null, a.name)),
        a.details ? h('div', { class: 'la-details' }, a.details) : null,
        a.state ? h('div', { class: 'la-state' }, a.state) : null,
        a.startedAt ? h('div', { class: 'la-state' }, launcherSince(a.startedAt)) : null),
      a.joinable && uid !== S.me.id
        ? h('button', { class: 'btn small green', onclick: () => { popoverClose?.(); joinFriendApp(uid, a.id); } },
            (a.join && a.join.label) || 'Rejoindre')
        : null)),
  ];
}
