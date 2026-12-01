'use strict';
/* =====================================================================
 *  Midcord — vue modération d'un membre, onglet Modération
 *  et journal de modération du serveur
 * ===================================================================== */

function isModerator(sid) {
  return [P.MANAGE_SERVER, P.KICK, P.BAN, P.TIMEOUT, P.MANAGE_MESSAGES].some(p => can(sid, p));
}

const daysSince = iso => Math.floor((Date.now() - new Date(iso)) / DAY);
function ageText(iso) {
  const d = daysSince(iso);
  if (d < 1) return 'aujourd’hui';
  if (d < 31) return `il y a ${d} jour${d > 1 ? 's' : ''}`;
  if (d < 365) return `il y a ${Math.floor(d / 30)} mois`;
  const y = Math.floor(d / 365);
  return `il y a ${y} an${y > 1 ? 's' : ''}`;
}
const fmtLong = iso => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });

/* Phrase du journal pour chaque action */
function auditText(row, sid) {
  const who = row.target_id ? displayName(row.target_id, sid) : '';
  const d = row.details || {};
  const T = {
    kick: () => `a expulsé ${who}`,
    ban: () => `a banni ${who}${d.reason ? ` (« ${d.reason} »)` : ''}`,
    unban: () => `a levé le bannissement de ${who}`,
    timeout: () => `a exclu ${who} pendant ${minutesText(d.minutes)}`,
    timeout_end: () => `a levé l’exclusion de ${who}`,
    purge: () => `a supprimé ${d.count || 0} message${d.count > 1 ? 's' : ''} récent${d.count > 1 ? 's' : ''} de ${who} (${d.hours} h)`,
    message_delete: () => `a supprimé un message de ${who} dans #${d.channel || '?'}${d.content ? ` : « ${String(d.content).slice(0, 80)} »` : ''}`,
    role_add: () => `a donné le rôle ${d.role} à ${who}`,
    role_remove: () => `a retiré le rôle ${d.role} à ${who}`,
    role_insert: () => `a créé le rôle ${d.role}`,
    role_update: () => `a modifié le rôle ${d.role}`,
    role_delete: () => `a supprimé le rôle ${d.role}`,
    channel_insert: () => `a créé le salon ${d.channel}`,
    channel_update: () => `a modifié le salon ${d.channel}`,
    channel_delete: () => `a supprimé le salon ${d.channel}`,
    server_update: () => 'a modifié les paramètres du serveur',
    invite_create: () => `a créé l’invitation ${d.code}`,
    emoji_insert: () => `a ajouté l’émoji :${d.name}:`,
    emoji_update: () => `a renommé un émoji en :${d.name}:`,
    emoji_delete: () => `a supprimé l’émoji :${d.name}:`,
    sticker_insert: () => `a ajouté le sticker « ${d.name} »`,
    sticker_update: () => `a renommé un sticker en « ${d.name} »`,
    sticker_delete: () => `a supprimé le sticker « ${d.name} »`,
    post_update: () => `a ${d.locked ? 'verrouillé' : 'déverrouillé'}${d.pinned ? ' et épinglé' : ''} la publication « ${d.title} »`,
    follow: () => `a suivi le salon d’annonces #${d.channel}`,
    automod: () => `a bloqué un message de ${who} dans #${d.channel || '?'} (${({ word: `mot interdit « ${d.info} »`, link: `lien vers ${d.info}`, mentions: `${d.info} mentions`, spam: 'spam', repeat: 'message répété' })[d.rule] || d.rule})${d.timeout ? ` et l’a exclu ${minutesText(d.timeout)}` : ''}${d.content ? ` : « ${String(d.content).slice(0, 80)} »` : ''}`,
    automod_raid: () => `a fermé les arrivées pendant ${minutesText(d.minutes)} : ${d.joins} arrivées en ${d.seconds} s (anti-raid)`,
    automod_raid_end: () => 'a rouvert les arrivées (fin de la protection anti-raid)',
  };
  return (T[row.action] || (() => row.action))();
}
function minutesText(m) {
  m = Number(m) || 0;
  if (m >= 10080) return `${Math.round(m / 10080)} semaine${m >= 20160 ? 's' : ''}`;
  if (m >= 1440) return `${Math.round(m / 1440)} jour${m >= 2880 ? 's' : ''}`;
  if (m >= 60) return `${Math.round(m / 60)} heure${m >= 120 ? 's' : ''}`;
  return `${m} minute${m > 1 ? 's' : ''}`;
}
const AUDIT_ICON = { kick: 'logout', ban: 'ban', unban: 'check', timeout: 'clock', timeout_end: 'clock', purge: 'trash', message_delete: 'trash',
  role_add: 'shield', role_remove: 'shield', role_insert: 'shield', role_update: 'shield', role_delete: 'shield',
  channel_insert: 'hash', channel_update: 'hash', channel_delete: 'hash', server_update: 'settings', invite_create: 'link',
  emoji_insert: 'smile', emoji_update: 'smile', emoji_delete: 'smile', sticker_insert: 'sticker', sticker_update: 'sticker', sticker_delete: 'sticker',
  post_update: 'forum', follow: 'megaphone', automod: 'shield', automod_raid: 'shield', automod_raid_end: 'shield' };

function auditRow(row, sid) {
  return h('div', { class: 'audit-row' },
    h('span', { class: 'audit-ico ' + (['ban', 'kick', 'purge', 'message_delete', 'timeout', 'automod', 'automod_raid'].includes(row.action) ? 'warn' : '') }, icon(AUDIT_ICON[row.action] || 'history', 16)),
    row.actor_id ? avatarEl(row.actor_id, 24, { sid }) : null,
    h('div', { class: 'grow', style: { minWidth: 0 } },
      h('div', null, h('strong', null, row.actor_id ? displayName(row.actor_id, sid) : /^automod/.test(row.action) && row.action !== 'automod_raid_end' ? 'AutoMod' : 'Quelqu’un'), ' ', auditText(row, sid)),
      h('small', { class: 'muted' }, fmtDate(row.created_at))));
}

/* ------------------------------ Vue modération d'un membre ------------ */
async function openModView(sid, uid) {
  if (!S.members.has(sid)) await loadMembers(sid);
  const s = serverById(sid);
  const p = profile(uid);
  const info = memberInfo(sid, uid);
  const rank = outranks(sid, uid);
  let tab = 'messages';
  const pane = h('div', { class: 'mv-pane' });
  const tabs = h('div', { class: 'tabs-row' });
  const stats = h('div', { class: 'mv-stats' });
  const chanIds = (S.channels.get(sid) || []).filter(c => c.kind !== 'voice' && canViewChannel(c)).map(c => c.id);

  const count = async since => {
    if (!chanIds.length) return 0;
    let q = sb.from('messages').select('id', { count: 'exact', head: true }).eq('author_id', uid).in('channel_id', chanIds);
    if (since) q = q.gte('created_at', new Date(Date.now() - since).toISOString());
    const { count: n } = await q;
    return n || 0;
  };
  const drawStats = async () => {
    stats.replaceChildren(h('div', { class: 'loading small' }, h('div', { class: 'spinner' })));
    const [d1, d7, all] = await Promise.all([count(DAY), count(7 * DAY), count(0)]);
    stats.replaceChildren(
      h('div', { class: 'mv-stat' }, h('strong', null, d1), h('small', null, 'messages (24 h)')),
      h('div', { class: 'mv-stat' }, h('strong', null, d7), h('small', null, 'messages (7 j)')),
      h('div', { class: 'mv-stat' }, h('strong', null, all), h('small', null, 'messages au total')));
  };
  const drawMessages = async () => {
    pane.replaceChildren(h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
    if (!chanIds.length) { pane.replaceChildren(h('p', { class: 'muted' }, 'Aucun salon visible.')); return; }
    const { data } = await sb.from('messages').select('*').eq('author_id', uid).in('channel_id', chanIds).order('created_at', { ascending: false }).limit(30);
    if (tab !== 'messages') return;
    const names = mentionNames();
    pane.replaceChildren(...((data || []).length ? data.map(m => {
      const c = channelById(m.channel_id);
      const where = m.post_id ? (postById(m.post_id)?.title || 'publication') : c?.name;
      return h('div', { class: 'mv-msg', onclick: () => {
        modalStack[modalStack.length - 1]?.();
        go({ kind: 'server', serverId: sid, channelId: m.channel_id, postId: m.post_id || undefined });
        setTimeout(() => jumpOrLoad(m), 300);
      } },
      h('div', { class: 'muted small' }, icon(kindIcon(c?.kind), 12), ' ', where || '?', ' · ', fmtDate(m.created_at)),
      m.content ? h('div', { class: 'mv-text', html: renderMarkdown(m.content, names) }) : h('div', { class: 'muted small' }, m.sticker ? 'Sticker' : '📎 Pièce jointe'));
    }) : [h('p', { class: 'muted' }, 'Aucun message dans les salons que tu vois.')]));
  };
  const drawHistory = async () => {
    pane.replaceChildren(h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
    const { data, error } = await sb.from('audit_log').select('*').eq('server_id', sid).eq('target_id', uid).order('created_at', { ascending: false }).limit(50);
    await ensureProfiles((data || []).map(r => r.actor_id).filter(Boolean));
    if (tab !== 'history') return;
    pane.replaceChildren(...(error ? [h('p', { class: 'muted' }, friendlyError(error))]
      : (data || []).length ? data.map(r => auditRow(r, sid)) : [h('p', { class: 'muted' }, 'Aucune sanction ni changement de rôle enregistré pour ce membre.')]));
  };
  const drawPerms = () => {
    const perms = permsOf(sid, uid);
    pane.replaceChildren(
      h('p', { class: 'muted small' }, isOwner(sid, uid) ? 'Propriétaire du serveur : toutes les permissions.' : (perms & P.ADMIN) ? 'Administrateur : toutes les permissions.' : 'Permissions venant de @everyone et de ses rôles :'),
      h('div', { class: 'mv-perms' }, PERM_LIST.map(([key, label]) => h('div', { class: 'mv-perm' + ((perms & P[key]) === P[key] ? ' on' : '') },
        icon((perms & P[key]) === P[key] ? 'check' : 'x', 14), label))));
  };
  const draw = () => {
    tabs.replaceChildren(...[['messages', 'Messages récents'], ['history', 'Historique'], ['perms', 'Permissions']].map(([id, label]) =>
      h('button', { type: 'button', class: 'tab' + (tab === id ? ' active' : ''), onclick: () => { tab = id; draw(); } }, label)));
    ({ messages: drawMessages, history: drawHistory, perms: drawPerms })[tab]();
  };

  const newAccount = daysSince(p.created_at || new Date().toISOString()) < 7;
  const to = timedOutUntil(sid, uid);
  const roles = memberRolesSorted(sid, uid);
  const act = (label, ic, fn, danger) => h('button', { class: 'btn small ' + (danger ? 'red' : 'ghost'), type: 'button', onclick: fn }, icon(ic, 14), label);
  const close = () => modalStack[modalStack.length - 1]?.();
  const left = h('div', { class: 'mv-side' },
    h('div', { class: 'mv-who' }, avatarEl(uid, 72, { status: true, sid }),
      h('div', { style: { minWidth: 0 } },
        h('h3', { class: 'ellipsis' }, styledName(uid, displayName(uid, sid), roleColor(sid, uid))),
        h('div', { class: 'muted small' }, '@' + p.username, isOwner(sid, uid) ? h('span', { class: 'crown' }, ' ', icon('crown', 12)) : null))),
    h('div', { class: 'mv-facts' },
      h('div', null, h('small', { class: 'muted' }, 'Compte créé'), h('span', null, p.created_at ? `${fmtLong(p.created_at)} (${ageText(p.created_at)})` : '?'),
        newAccount ? h('span', { class: 'mv-warn' }, icon('shield', 12), ' Compte récent') : null),
      h('div', null, h('small', { class: 'muted' }, 'Membre du serveur depuis'), h('span', null, info ? `${fmtLong(info.joined_at)} (${ageText(info.joined_at)})` : 'Ne fait plus partie du serveur')),
      to ? h('div', null, h('small', { class: 'muted' }, 'Exclusion temporaire'), h('span', { class: 'timeout-tag block' }, icon('clock', 12), ` jusqu’à ${to.toLocaleString('fr-FR', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' })}`)) : null,
      h('div', null, h('small', { class: 'muted' }, roles.length ? 'Rôles' : 'Aucun rôle'),
        h('div', { class: 'role-chips' }, roles.map(r => h('span', { class: 'role-chip' }, h('span', { class: 'role-dot', style: { background: r.color || '#99aab5' } }), r.name)),
          can(sid, P.MANAGE_ROLES) && info ? tip(h('button', { class: 'role-chip add', type: 'button', onclick: e => openRoleMenu(sid, uid, e.currentTarget) }, icon('plus', 12)), 'Gérer les rôles') : null))),
    stats,
    h('div', { class: 'mv-actions' },
      uid !== S.me.id ? act('Message', 'message', () => { close(); openDm(uid); }) : null,
      info && rank && can(sid, P.TIMEOUT) ? act(to ? 'Modifier l’exclusion' : 'Exclure', 'clock', () => { close(); moderate('timeout', sid, uid); }) : null,
      rank && can(sid, P.MANAGE_MESSAGES) ? act('Supprimer ses messages', 'trash', () => { close(); moderate('purge', sid, uid); }) : null,
      info && rank && can(sid, P.KICK) ? act('Expulser', 'logout', () => { close(); moderate('kick', sid, uid); }, true) : null,
      rank && can(sid, P.BAN) ? act('Bannir', 'ban', () => { close(); moderate('ban', sid, uid); }, true) : null),
    !rank && uid !== S.me.id ? h('p', { class: 'muted small' }, 'Ce membre est au même niveau que toi ou au-dessus : tu peux le consulter mais pas le sanctionner.') : null);
  openModal({
    cls: 'wide modview', title: 'Vue modération', subtitle: s ? s.name : '',
    body: h('div', { class: 'mv' }, left, h('div', { class: 'mv-main' }, tabs, pane)),
  });
  drawStats();
  draw();
}

/* ------------------------------ Onglet Modération --------------------- */
function drawModerationTab(pane, sid) {
  let filter = 'all';
  const q = h('input', { class: 'input', placeholder: 'Rechercher un membre' });
  const chips = h('div', { class: 'forum-tags' });
  const list = h('div', { class: 'member-admin' });
  const FILTERS = [
    ['all', 'Tous', () => true],
    ['timeout', 'Exclus', uid => !!timedOutUntil(sid, uid)],
    ['new', 'Arrivés depuis 24 h', uid => { const i = memberInfo(sid, uid); return i && Date.now() - new Date(i.joined_at) < DAY; }],
    ['young', 'Comptes de moins de 7 jours', uid => { const c = profile(uid).created_at; return c && daysSince(c) < 7; }],
    ['noroles', 'Sans rôle', uid => !memberRoleIds(sid, uid).size],
  ];
  const fill = () => {
    const term = q.value.trim().toLowerCase();
    const test = FILTERS.find(f => f[0] === filter)[2];
    chips.replaceChildren(...FILTERS.map(([id, label, fn]) => h('button', { type: 'button', class: 'tag-chip' + (filter === id ? ' active' : ''), onclick: () => { filter = id; fill(); } },
      label, ' ', h('span', { class: 'muted' }, String((S.members.get(sid) || []).filter(fn).length)))));
    const ids = (S.members.get(sid) || []).filter(uid => test(uid) && (!term || displayName(uid, sid).toLowerCase().includes(term) || profile(uid).username.toLowerCase().includes(term)))
      .sort((a, b) => new Date(memberInfo(sid, b)?.joined_at || 0) - new Date(memberInfo(sid, a)?.joined_at || 0));
    list.replaceChildren(...(ids.length ? ids.map(uid => {
      const info = memberInfo(sid, uid);
      const created = profile(uid).created_at;
      return h('div', { class: 'member-admin-row clickable', onclick: () => openModView(sid, uid) },
        avatarEl(uid, 36, { sid }),
        h('div', { class: 'grow', style: { minWidth: 0 } },
          h('div', null, h('strong', { style: { color: roleColor(sid, uid) || '' } }, displayName(uid, sid)), h('span', { class: 'muted' }, ' @' + profile(uid).username),
            timedOutUntil(sid, uid) ? h('span', { class: 'timeout-tag' }, 'exclu') : null,
            created && daysSince(created) < 7 ? h('span', { class: 'mv-warn' }, 'compte récent') : null),
          h('div', { class: 'muted small' }, `Arrivé ${info ? ageText(info.joined_at) : '?'} · compte créé ${created ? ageText(created) : '?'}`)),
        h('span', { class: 'link-btn' }, icon('shield', 14), 'Vue modération'));
    }) : [h('p', { class: 'muted' }, 'Personne dans cette catégorie.')]));
  };
  q.addEventListener('input', fill);
  pane.replaceChildren(h('h2', null, 'Modération'),
    h('p', { class: 'muted small' }, 'Repère les nouveaux arrivants, les comptes récents et les membres exclus. Clique sur quelqu’un pour ouvrir sa vue modération : messages récents, historique des sanctions, permissions et actions rapides.'),
    q, chips, list);
  fill();
}

/* ------------------------------ Journal de modération ----------------- */
async function drawAuditTab(pane, sid, isCurrent) {
  let action = '';
  let before = null;
  const rows = [];
  const sel = h('select', { class: 'input', style: { width: 'auto' } },
    [['', 'Toutes les actions'], ['sanctions', 'Sanctions'], ['automod', 'AutoMod'], ['messages', 'Messages supprimés'], ['roles', 'Rôles'], ['channels', 'Salons'], ['expressions', 'Émojis et stickers']]
      .map(([v, l]) => h('option', { value: v }, l)));
  const GROUPS = {
    sanctions: ['kick', 'ban', 'unban', 'timeout', 'timeout_end', 'purge'],
    automod: ['automod', 'automod_raid', 'automod_raid_end'],
    messages: ['message_delete', 'purge'],
    roles: ['role_add', 'role_remove', 'role_insert', 'role_update', 'role_delete'],
    channels: ['channel_insert', 'channel_update', 'channel_delete', 'post_update', 'follow'],
    expressions: ['emoji_insert', 'emoji_update', 'emoji_delete', 'sticker_insert', 'sticker_update', 'sticker_delete'],
  };
  const list = h('div', { class: 'audit-list' });
  const more = h('button', { class: 'btn ghost small', type: 'button', onclick: () => load() }, 'Voir plus');
  const load = async () => {
    let q = sb.from('audit_log').select('*').eq('server_id', sid).order('created_at', { ascending: false }).limit(50);
    if (action) q = q.in('action', GROUPS[action]);
    if (before) q = q.lt('created_at', before);
    const { data, error } = await q;
    if (!isCurrent()) return;
    if (error) { list.replaceChildren(h('p', { class: 'muted' }, friendlyError(error))); return; }
    await ensureProfiles((data || []).flatMap(r => [r.actor_id, r.target_id]).filter(Boolean));
    rows.push(...(data || []));
    before = rows.length ? rows[rows.length - 1].created_at : null;
    list.replaceChildren(...(rows.length ? rows.map(r => auditRow(r, sid)) : [h('p', { class: 'muted' }, 'Rien dans le journal pour l’instant.')]));
    more.style.display = (data || []).length === 50 ? '' : 'none';
  };
  sel.addEventListener('change', () => { action = sel.value; before = null; rows.length = 0; list.replaceChildren(h('div', { class: 'loading' }, h('div', { class: 'spinner' }))); load(); });
  pane.replaceChildren(h('h2', null, 'Journal de modération'),
    h('p', { class: 'muted small' }, 'Qui a fait quoi sur le serveur : sanctions, messages supprimés par un modérateur, rôles, salons, émojis. Visible par les modérateurs.'),
    h('div', { class: 'row' }, sel), list, h('div', null, more));
  list.replaceChildren(h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
  more.style.display = 'none';
  await load();
}
