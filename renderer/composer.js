'use strict';
/* =====================================================================
 *  Midcord — zone de saisie façon Discord : barre de mise en forme
 *  (gras, italique…), suggestions @membre, #salon et :émoji:,
 *  fichiers en spoiler ; profil Midcord complet
 * ===================================================================== */

/* ------------------------------ Mise en forme ------------------------- */
const FORMATS = [
  ['bold', 'B', '**', '**', 'Gras (Ctrl+B)'],
  ['italic', 'I', '*', '*', 'Italique (Ctrl+I)'],
  ['underline', 'U', '__', '__', 'Souligné (Ctrl+U)'],
  ['strike', 'S', '~~', '~~', 'Barré (Ctrl+Maj+X)'],
  ['code', '</>', '`', '`', 'Code (Ctrl+E)'],
  ['block', '{ }', '```\n', '\n```', 'Bloc de code'],
  ['spoiler', '▒', '||', '||', 'Spoiler (Ctrl+Maj+S)'],
  ['quote', '❝', '> ', '', 'Citation'],
];

function wrapSelection(ta, before, after) {
  const s = ta.selectionStart, e = ta.selectionEnd;
  const sel = ta.value.slice(s, e);
  // Déjà entouré : on retire la mise en forme
  if (after && ta.value.slice(s - before.length, s) === before && ta.value.slice(e, e + after.length) === after) {
    ta.value = ta.value.slice(0, s - before.length) + sel + ta.value.slice(e + after.length);
    ta.setSelectionRange(s - before.length, e - before.length);
  } else if (!after) { // citation : chaque ligne
    const out = sel.split('\n').map(l => before + l).join('\n');
    ta.value = ta.value.slice(0, s) + out + ta.value.slice(e);
    ta.setSelectionRange(s, s + out.length);
  } else {
    ta.value = ta.value.slice(0, s) + before + sel + after + ta.value.slice(e);
    ta.setSelectionRange(s + before.length, e + before.length);
  }
  ta.focus();
  ta.dispatchEvent(new Event('input'));
}

function attachFormatting(ta, box) {
  const bar = h('div', { class: 'fmt-bar hidden' }, FORMATS.map(([id, label, b, a, tipText]) =>
    tip(h('button', { type: 'button', class: 'fmt-' + id, onmousedown: e => { e.preventDefault(); wrapSelection(ta, b, a); update(); } }, label), tipText)));
  box.append(bar);
  const update = () => bar.classList.toggle('hidden', ta.selectionStart === ta.selectionEnd || document.activeElement !== ta);
  for (const ev of ['select', 'keyup', 'mouseup', 'blur', 'focus']) ta.addEventListener(ev, () => setTimeout(update, 0));
  ta.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    const map = e.shiftKey ? { x: 'strike', s: 'spoiler' } : { b: 'bold', i: 'italic', u: 'underline', e: 'code' };
    const f = FORMATS.find(x => x[0] === map[k]);
    if (!f) return;
    e.preventDefault();
    wrapSelection(ta, f[2], f[3]);
  });
}

/* ------------------------------ Suggestions @ # : ---------------------- */
function mentionCandidates(sid) {
  if (sid) return S.members.get(sid) || [];
  const ids = new Set(S.friends.filter(f => f.status === 'accepted').map(friendOf));
  if (S.view.kind === 'dm') { const t = threadById(S.view.threadId); if (t) ids.add(t.other); }
  return [...ids];
}

function suggestionsFor(trigger, q, sid) {
  const low = q.toLowerCase();
  const score = (...names) => {
    let best = 99;
    for (const n of names.filter(Boolean)) {
      const x = n.toLowerCase();
      if (x.startsWith(low)) best = Math.min(best, 0);
      else if (x.includes(low)) best = Math.min(best, 1);
    }
    return best;
  };
  if (trigger === '@') {
    const out = mentionCandidates(sid).filter(id => id !== S.me.id || !low)
      .map(id => ({ id, s: score(profile(id).username, displayName(id, sid), nameOf(id)) }))
      .filter(x => x.s < 99).sort((a, b) => a.s - b.s || displayName(a.id, sid).localeCompare(displayName(b.id, sid)))
      .slice(0, 8)
      .map(({ id }) => ({ insert: '@' + profile(id).username + ' ', node: [avatarEl(id, 24, { sid }),
        styledName(id, displayName(id, sid), roleColor(sid, id)), h('span', { class: 'muted small' }, profile(id).username)] }));
    if (sid && typeof mentionableRoles === 'function') {
      for (const r of mentionableRoles(sid).filter(r => r.name.toLowerCase().startsWith(low) || (low && r.name.toLowerCase().includes(low))).slice(0, 4)) {
        out.push({ insert: '@' + r.name + ' ', node: [h('span', { class: 'ac-ico', style: { color: r.color || 'inherit' } }, '@'), h('strong', { style: { color: r.color || 'inherit' } }, r.name), h('span', { class: 'muted small' }, 'Rôle · notifie ses membres')] });
      }
    }
    if (sid && can(sid, P.MENTION_EVERYONE) && 'everyone'.startsWith(low)) {
      out.push({ insert: '@everyone ', node: [h('span', { class: 'ac-ico' }, '@'), h('strong', null, 'everyone'), h('span', { class: 'muted small' }, 'Notifie tout le monde dans ce salon')] });
    }
    return out;
  }
  if (trigger === '#') {
    if (!sid) return [];
    return (S.channels.get(sid) || []).filter(c => c.kind !== 'voice' && canViewChannel(c))
      .map(c => ({ c, s: score(c.name) })).filter(x => x.s < 99).sort((a, b) => a.s - b.s).slice(0, 8)
      .map(({ c }) => ({ insert: '#' + c.name + ' ', node: [icon(kindIcon(c.kind), 18), h('span', null, c.name),
        h('span', { class: 'muted small' }, (S.categories.get(sid) || []).find(x => x.id === c.category_id)?.name || '')] }));
  }
  if (trigger === ':') {
    if (low.length < 2) return [];
    const order = [sid, ...S.servers.map(s => s.id).filter(x => x !== sid)].filter(Boolean);
    const out = [];
    for (const id of order) {
      for (const e of S.serverEmojis.get(id) || []) {
        if (out.length >= 8) break;
        if (e.name.toLowerCase().includes(low)) {
          out.push({ insert: ':' + e.name + ': ', node: [h('img', { class: 'ac-emoji', src: e.url, alt: '' }), h('span', null, ':' + e.name + ':'),
            h('span', { class: 'muted small' }, serverById(id)?.name || '')] });
        }
      }
    }
    return out;
  }
  return [];
}

function attachAutocomplete(ta, comp) {
  const pop = h('div', { class: 'ac-pop hidden' });
  comp.prepend(pop);
  let items = [];
  let index = 0;
  let range = null;
  const close = () => { pop.classList.add('hidden'); items = []; range = null; };
  const choose = i => {
    const it = items[i];
    if (!it || !range) return;
    ta.value = ta.value.slice(0, range.start) + it.insert + ta.value.slice(range.end);
    const pos = range.start + it.insert.length;
    ta.setSelectionRange(pos, pos);
    close();
    ta.focus();
    autosize(ta);
  };
  const draw = () => {
    pop.replaceChildren(
      h('div', { class: 'ac-title' }, range.trigger === '@' ? 'Membres' : range.trigger === '#' ? 'Salons' : range.trigger === '/' ? 'Commandes' : 'Émojis'),
      ...items.map((it, i) => h('button', { type: 'button', class: 'ac-item' + (i === index ? ' active' : ''),
        onmousedown: e => { e.preventDefault(); choose(i); }, onmouseenter: () => { index = i; draw(); } }, it.node)));
  };
  const refresh = () => {
    const pos = ta.selectionStart;
    if (pos !== ta.selectionEnd) return close();
    const before = ta.value.slice(0, pos);
    // Commandes des plugins : « / » au début du message
    const slash = /^\/([a-z0-9_-]{0,32})$/i.exec(before);
    if (slash && BM.commands.size) {
      const q = slash[1].toLowerCase();
      items = [...BM.commands.values()].filter(c => c.name.startsWith(q)).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 10)
        .map(c => ({ insert: '/' + c.name + ' ', node: [h('span', { class: 'ac-ico' }, '/'), h('strong', null, c.name), h('span', { class: 'muted small' }, c.description)] }));
      if (!items.length) return close();
      range = { start: 0, end: pos, trigger: '/' };
      index = Math.min(index, items.length - 1);
      pop.classList.remove('hidden');
      return draw();
    }
    const m = /(^|[\s(])([@#:])([^\s@#:]{0,32})$/.exec(before);
    if (!m) return close();
    const sid = currentServerId();
    items = suggestionsFor(m[2], m[3], sid);
    if (!items.length) return close();
    range = { start: pos - m[3].length - 1, end: pos, trigger: m[2] };
    index = Math.min(index, items.length - 1);
    pop.classList.remove('hidden');
    draw();
  };
  ta.addEventListener('input', () => { index = 0; refresh(); });
  ta.addEventListener('click', refresh);
  ta.addEventListener('blur', () => setTimeout(close, 100));
  // Capture : passe avant l'envoi avec Entrée
  ta.addEventListener('keydown', e => {
    if (!items.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      index = (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      draw();
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      e.stopImmediatePropagation();
      choose(index);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    }
  }, true);
}

/* #salon tapé → lien vers le salon à l'envoi (le code reste intact) */
function convertChannelMentions(text, sid) {
  if (!sid) return text;
  const chans = (S.channels.get(sid) || []).filter(c => c.kind !== 'voice');
  if (!chans.length) return text;
  return String(text).split(/(```[\s\S]*?```|`[^`\n]+`)/g).map((part, i) => i % 2 ? part
    : part.replace(/(^|[\s(])#([^\s#<>()]{1,60})/g, (m, pre, name) => {
      const c = chans.find(x => x.name.toLowerCase() === name.toLowerCase());
      return c ? `${pre}<#${c.id}>` : m;
    })).join('');
}
function channelMentionHtml(id) {
  const c = channelById(id);
  if (!c) return '<span class="mention chan-mention unknown">#salon-inconnu</span>';
  return `<span class="mention chan-mention" data-channel="${esc(c.id)}">${c.kind === 'forum' ? '💬 ' : c.kind === 'announcement' ? '📢 ' : '#'}${esc(c.name)}</span>`;
}
function channelPlain(text) {
  return String(text || '').replace(/<#([0-9a-f-]{36})>/g, (_, id) => '#' + (channelById(id)?.name || 'salon'));
}
document.addEventListener('click', e => {
  const cm = e.target.closest('.chan-mention[data-channel]');
  if (cm) { const c = channelById(cm.dataset.channel); if (c) openChannel(c); return; }
  const um = e.target.closest('.mention[data-username]');
  if (um && um.dataset.username !== 'everyone') {
    const p = [...S.profiles.values()].find(x => x.username.toLowerCase() === um.dataset.username);
    if (p) openProfileCard(p.id, um);
  }
});

/* ------------------------------ Spoilers sur les fichiers -------------- */
const isSpoilerAtt = a => !!(a && (a.spoiler || /^SPOILER_/i.test(a.name || '')));
function spoilerWrap(el) {
  const wrap = h('div', { class: 'att-spoiler' }, el, h('span', { class: 'att-spoiler-tag' }, 'SPOILER'));
  wrap.addEventListener('click', e => {
    if (wrap.classList.contains('shown')) return;
    e.stopPropagation();
    e.preventDefault();
    wrap.classList.add('shown');
  }, true);
  return wrap;
}

/* ------------------------------ Profil Midcord complet ----------------- */
async function openFullProfile(uid) {
  popoverClose?.();
  const p = profile(uid);
  const isMe = uid === S.me.id;
  const f = friendship(uid);
  let tab = 'about';
  const pane = h('div', { class: 'fp-pane' });
  const tabs = h('div', { class: 'tabs-row' });
  const myIds = S.servers.map(s => s.id);
  let mutual = null;
  const loadMutual = async () => {
    if (isMe) return (mutual = S.servers);
    const { data } = myIds.length ? await sb.from('server_members').select('server_id').eq('user_id', uid).in('server_id', myIds) : { data: [] };
    const ids = new Set((data || []).map(r => r.server_id));
    mutual = S.servers.filter(s => ids.has(s.id));
  };
  const draw = () => {
    tabs.replaceChildren(...[['about', 'À propos'], ['servers', isMe ? 'Mes serveurs' : 'Serveurs en commun']].map(([id, label]) =>
      h('button', { type: 'button', class: 'tab' + (tab === id ? ' active' : ''), onclick: () => { tab = id; draw(); } },
        label, id === 'servers' && mutual ? h('span', { class: 'muted' }, ' ' + mutual.length) : null)));
    if (tab === 'about') {
      pane.replaceChildren(
        p.bio ? [h('div', { class: 'pc-label' }, 'À propos de moi'), h('div', { class: 'pc-bio', html: renderMarkdown(p.bio) })] : h('p', { class: 'muted' }, isMe ? 'Ajoute une bio dans Paramètres → Mon profil.' : 'Pas encore de bio.'),
        h('div', { class: 'pc-label' }, 'Membre de Midcord depuis'),
        h('div', null, p.created_at ? new Date(p.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '?'),
        launcherActivityCard(uid));
    } else if (!mutual) {
      pane.replaceChildren(h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
    } else {
      pane.replaceChildren(...(mutual.length ? mutual.map(s => h('button', { type: 'button', class: 'server-profile-row', onclick: () => { modalStack[modalStack.length - 1]?.(); openServer(s.id); } },
        serverIconEl(s, 36), h('span', { class: 'grow ellipsis' }, s.name),
        !isMe && S.memberInfo.get(s.id)?.get(uid)?.nickname ? h('span', { class: 'muted small' }, S.memberInfo.get(s.id).get(uid).nickname) : null))
        : [h('p', { class: 'muted' }, 'Aucun serveur en commun.')]));
    }
  };
  const actions = h('div', { class: 'row fp-actions' },
    !isMe ? h('button', { class: 'btn small', type: 'button', onclick: () => { modalStack[modalStack.length - 1]?.(); openDm(uid); } }, icon('message', 16), 'Message') : null,
    !isMe && !f ? h('button', { class: 'btn small ghost', type: 'button', onclick: async e => {
      try { await sendFriendRequest(p.username); toast("Demande d'ami envoyée !", 'info'); e.currentTarget.remove(); } catch (ex) { toast(friendlyError(ex), 'error'); }
    } }, icon('users', 16), 'Ajouter en ami') : null,
    !isMe && f && f.status === 'accepted' ? h('span', { class: 'fp-friend' }, icon('check', 14), 'Ami') : null,
    isMe ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => { modalStack[modalStack.length - 1]?.(); openSettings('profile'); } }, icon('edit', 16), 'Modifier mon profil') : null,
    window.ednid && window.ednid.openLauncher && !LA.unavailable ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => openLauncherLink('profile', uid) }, 'Profil Ednid Factory') : null);
  const card = applyProfileTheme(h('div', { class: 'profile-card full' },
    h('div', { class: 'pc-banner', style: bannerStyle(p, uid) }),
    h('div', { class: 'fp-top' }, h('div', { class: 'pc-avatar' }, avatarEl(uid, 110, { status: true })), actions),
    h('div', { class: 'pc-body' },
      applyNameStyle(h('h2', null, nameOf(uid)), p.name_style),
      h('div', { class: 'muted' }, '@' + p.username, p.pronouns ? ' · ' + p.pronouns : ''),
      p.status_text ? h('p', { class: 'pc-status' }, p.status_text) : null,
      h('small', { class: 'muted' }, STATUS_LABEL[statusOf(uid)]),
      h('div', { class: 'pc-sep' }), tabs, pane)), p);
  draw();
  openModal({ cls: 'full-profile', body: card });
  await loadMutual();
  draw();
}

/* Texte tapé → texte envoyé : :émoji:, #salon, @Rôle */
function prepareOutgoing(text, sid) {
  return convertRoleMentions(convertChannelMentions(convertShortcodes(text, sid), sid), sid);
}
