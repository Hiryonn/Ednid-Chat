'use strict';
/* =====================================================================
 *  Barre « Ensemble » : ce que font les gens du salon dans les autres
 *  logiciels Ednid (Spot-On, AniWatch…) avec « Écouter avec » /
 *  « Regarder avec » / « Rejoindre » en un clic.
 * ===================================================================== */
function voiceParticipants() {
  if (!S.voice || S.voice.connecting) return [S.me.id];
  return S.voice.room.participants().map(p => p.id);
}

function stageActivityBar() {
  if (!S.voice || S.voice.connecting || typeof launcherApps !== 'function') return null;
  const items = [];
  for (const uid of voiceParticipants()) {
    if (uid === S.me.id) continue;
    for (const a of launcherApps(uid)) {
      if (!a.joinable) continue;
      items.push(h('div', { class: 'together-item' },
        avatarEl ? avatarEl(uid, 22) : null,
        h('span', { class: 'ellipsis' }, h('b', null, displayName(uid, S.voice.serverId)), ' ', a.details || a.name),
        h('button', { class: 'btn small green', onclick: () => joinFriendApp(uid, a.id) }, (a.join && a.join.label) || 'Rejoindre')));
    }
  }
  return items.length ? h('div', { class: 'stage-together' }, items) : null;
}
