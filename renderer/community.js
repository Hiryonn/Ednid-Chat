'use strict';
/* =====================================================================
 *  Midcord — outils de communauté (version 1.8)
 *    · AutoMod : mots et liens interdits, mentions, spam, nouveaux venus, anti-raid
 *      (appliqué par la base : supabase/schema.sql, VERSION 1.8)
 *    · Accueil : message, règles à accepter, questions qui donnent des rôles
 *    · Rôles par réaction
 *    · Modèles de serveur (créer depuis un modèle, exporter / importer un .mctemplate)
 * ===================================================================== */

// Permissions qu'un rôle « libre » (accueil, réactions) ne doit pas avoir
const SELF_ROLE_FORBIDDEN = 983295;
const selfAssignable = r => r && (Number(r.permissions) & SELF_ROLE_FORBIDDEN) === 0;

/* Base à jour ? (tables de la version 1.8 présentes) */
async function communityInit() {
  const { error } = await sb.from('reaction_roles').select('message_id').limit(1);
  S.v18 = !error;
  if (!S.v18) return;
  await loadReactionRoles().catch(() => {});
  sb.channel('midcord-reaction-roles')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'reaction_roles' }, () => loadReactionRoles().then(() => refreshMessages()).catch(() => {}))
    .subscribe();
}
const needV18 = () => {
  if (S.v18) return false;
  toast('Cette fonction arrive dès que le fichier supabase/schema.sql (version 1.8) est relancé dans Supabase.', 'info');
  return true;
};

/* =====================================================================
 *  AutoMod
 * ===================================================================== */
const AUTOMOD_DEFAULT = {
  words: { on: false, list: [] },
  links: { on: false, allow: ['youtube.com', 'youtu.be', 'twitch.tv', 'github.com'] },
  mentions: { on: false, max: 5 },
  spam: { on: true, count: 5, seconds: 8, repeat: true, timeout: 5 },
  newcomers: { on: false, account_minutes: 60, member_minutes: 10 },
  raid: { on: false, joins: 10, seconds: 60, minutes: 15 },
};
const amMerge = c => Object.fromEntries(Object.entries(AUTOMOD_DEFAULT).map(([k, v]) => [k, { ...v, ...((c || {})[k] || {}) }]));

/* Raison lisible d'un message bloqué */
function automodText(r) {
  const m = r && r.minutes;
  switch (r && r.rule) {
    case 'rules': return 'Accepte les règles du serveur pour pouvoir écrire.';
    case 'new_account': return `Ton compte est trop récent pour écrire sur ce serveur. Réessaie dans ${minutesText(m)}.`;
    case 'new_member': return `Tu viens d’arriver : tu pourras écrire dans ${minutesText(m)}.`;
    case 'word': return 'AutoMod : ce message contient un mot interdit sur ce serveur.';
    case 'link': return `AutoMod : les liens vers ${r.info} ne sont pas autorisés ici.`;
    case 'mentions': return 'AutoMod : trop de mentions dans ce message.';
    case 'spam': return `AutoMod : doucement, trop de messages d’affilée !${m ? ` Tu es exclu ${minutesText(m)}.` : ''}`;
    case 'repeat': return `AutoMod : tu as répété le même message.${m ? ` Tu es exclu ${minutesText(m)}.` : ''}`;
    default: return 'Message bloqué par l’AutoMod du serveur.';
  }
}
/* Après un envoi refusé sans erreur (la base a filtré le message) */
async function automodExplain(sid) {
  let r = null;
  if (sid) { const { data } = await sb.rpc('automod_reason', { sid }); r = data; }
  if (r && r.rule === 'rules') setTimeout(() => openOnboarding(sid, true), 200);
  if (r && ['spam', 'repeat'].includes(r.rule) && r.minutes) loadMembers(sid).then(refreshComposerState).catch(() => {});
  return automodText(r);
}

function drawAutomodTab(pane, sid) {
  if (!S.v18) {
    pane.replaceChildren(h('h2', null, 'AutoMod'), h('p', { class: 'muted' }, 'Relance le fichier supabase/schema.sql (version 1.8) dans Supabase pour activer l’AutoMod.'));
    return;
  }
  const edit = can(sid, P.MANAGE_SERVER);
  pane.replaceChildren(h('h2', null, 'AutoMod'), h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
  sb.from('server_automod').select('*').eq('server_id', sid).maybeSingle().then(({ data }) => {
    const cfg = amMerge(data && data.config);
    const raidUntil = data && data.raid_until && new Date(data.raid_until) > new Date() ? new Date(data.raid_until) : null;
    const sw = (obj, key = 'on') => h('input', { type: 'checkbox', class: 'switch', checked: !!obj[key], disabled: !edit, onchange: e => { obj[key] = e.target.checked; } });
    const num = (obj, key, min, max) => h('input', { type: 'number', class: 'input am-num', min, max, value: obj[key], disabled: !edit, oninput: e => { obj[key] = Math.max(min, Math.min(max, Number(e.target.value) || min)); } });
    const lines = (obj, key, ph) => {
      const ta = h('textarea', { class: 'input', rows: 4, placeholder: ph, disabled: !edit });
      ta.value = (obj[key] || []).join('\n');
      ta.addEventListener('input', () => { obj[key] = ta.value.split(/\n|,/).map(x => x.trim()).filter(Boolean).slice(0, 300); });
      return ta;
    };
    const card = (title, desc, toggle, ...body) => h('div', { class: 'am-card' },
      h('div', { class: 'am-head' }, h('div', null, h('strong', null, title), h('small', null, desc)), toggle), body.length ? h('div', { class: 'am-body' }, body) : null);
    const timeoutSel = h('select', { class: 'input am-num', disabled: !edit, onchange: e => { cfg.spam.timeout = Number(e.target.value); } },
      [[0, 'Pas d’exclusion'], [1, '1 minute'], [5, '5 minutes'], [10, '10 minutes'], [60, '1 heure'], [1440, '1 jour']].map(([v, l]) => h('option', { value: v, selected: cfg.spam.timeout === v }, l)));
    const err = formError();
    const raidBox = raidUntil ? h('div', { class: 'am-raid' }, icon('shield', 18),
      h('span', { class: 'grow' }, `Protection anti-raid active : les arrivées sont fermées jusqu’à ${raidUntil.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}.`),
      h('button', { class: 'btn small', type: 'button', onclick: async () => {
        const { error } = await sb.rpc('automod_end_raid', { sid });
        if (error) return toast(friendlyError(error), 'error');
        toast('Les arrivées sont rouvertes.', 'info');
        drawAutomodTab(pane, sid);
      } }, 'Rouvrir maintenant')) : null;
    pane.replaceChildren(
      h('h2', null, 'AutoMod'),
      h('p', { class: 'muted' }, 'Bloque automatiquement les messages indésirables, même quand aucun modérateur n’est là. Le propriétaire et les membres qui peuvent gérer les messages ne sont jamais bloqués. Chaque blocage est noté dans le journal de modération.'),
      raidBox,
      card('Mots interdits', 'Un mot ou une expression par ligne. Les majuscules et accents ne comptent pas. « nul* » bloque aussi « nulle », « nullos »…', sw(cfg.words),
        lines(cfg.words, 'list', 'insulte\nmot*\nexpression interdite')),
      card('Liens', 'Bloque les liens, sauf vers les sites de la liste (sous-domaines compris).', sw(cfg.links),
        lines(cfg.links, 'allow', 'youtube.com\ntwitch.tv')),
      card('Mentions en masse', 'Bloque les messages qui mentionnent trop de monde d’un coup.', sw(cfg.mentions),
        h('div', { class: 'row' }, h('span', null, 'Au plus'), num(cfg.mentions, 'max', 1, 50), h('span', null, 'mentions par message'))),
      card('Anti-spam', 'Trop de messages d’affilée, ou le même message répété : le message est bloqué et la personne peut être exclue un moment.', sw(cfg.spam),
        h('div', { class: 'row wrap' }, h('span', null, 'Plus de'), num(cfg.spam, 'count', 2, 30), h('span', null, 'messages en'), num(cfg.spam, 'seconds', 2, 120), h('span', null, 'secondes')),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: cfg.spam.repeat !== false, disabled: !edit, onchange: e => { cfg.spam.repeat = e.target.checked; } }), 'Bloquer le même message envoyé 3 fois en une minute'),
        h('div', { class: 'row' }, h('span', null, 'Ensuite :'), timeoutSel)),
      card('Nouveaux venus', 'Les comptes tout neufs et les membres qui viennent d’arriver attendent un peu avant d’écrire (contre les comptes jetables).', sw(cfg.newcomers),
        h('div', { class: 'row wrap' }, h('span', null, 'Compte créé depuis au moins'), num(cfg.newcomers, 'account_minutes', 0, 100000), h('span', null, 'minutes')),
        h('div', { class: 'row wrap' }, h('span', null, 'Membre depuis au moins'), num(cfg.newcomers, 'member_minutes', 0, 10080), h('span', null, 'minutes'))),
      card('Anti-raid', 'Si beaucoup de gens arrivent d’un coup, le serveur ferme ses portes un moment (les membres déjà là ne sont pas gênés).', sw(cfg.raid),
        h('div', { class: 'row wrap' }, num(cfg.raid, 'joins', 3, 500), h('span', null, 'arrivées en'), num(cfg.raid, 'seconds', 10, 600), h('span', null, 'secondes → fermer pendant'), num(cfg.raid, 'minutes', 1, 1440), h('span', null, 'minutes'))),
      err,
      edit ? h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: async () => {
        const { error } = await sb.from('server_automod').upsert({ server_id: sid, config: cfg, updated_at: new Date().toISOString() }, { onConflict: 'server_id' });
        if (error) { err.textContent = friendlyError(error); return; }
        err.textContent = '';
        toast('AutoMod enregistré.', 'info');
      } }, 'Enregistrer')) : h('p', { class: 'muted small' }, 'Seuls les membres qui peuvent gérer le serveur modifient ces réglages.'));
  });
}

/* =====================================================================
 *  Accueil et règles
 * ===================================================================== */
const obOf = sid => {
  const ob = serverById(sid)?.onboarding;
  return ob && ob.on && ((ob.rules || []).length || (ob.questions || []).some(q => (q.options || []).length)) ? ob : null;
};
const myMembership = sid => (S.myMembership && S.myMembership.get(sid)) || null;
/* Je dois encore passer l'accueil ? (pas le propriétaire ni les modérateurs) */
function needsOnboarding(sid) {
  if (!S.v18 || !obOf(sid)) return false;
  if (isOwner(sid) || can(sid, P.MANAGE_SERVER) || can(sid, P.MANAGE_MESSAGES)) return false;
  const m = myMembership(sid);
  return !!m && !m.rules_accepted_at;
}
function mustAcceptRules(sid) { return needsOnboarding(sid) && (obOf(sid).rules || []).length > 0; }

/* À l'ouverture d'un serveur */
function maybeOnboarding(sid) {
  if (!needsOnboarding(sid)) return;
  S.obShown = S.obShown || new Set();
  if (S.obShown.has(sid)) return;
  S.obShown.add(sid);
  setTimeout(() => openOnboarding(sid), 300);
}

function openOnboarding(sid, force) {
  const srv = serverById(sid);
  const ob = (force || !needsOnboarding(sid)) ? (srv && srv.onboarding) : obOf(sid);
  if (!srv || !ob) return;
  const roles = rolesOf(sid);
  const mine = S.memberRoles.get(sid)?.get(S.me.id) || new Set();
  const picks = new Set();
  for (const q of ob.questions || []) for (const o of q.options || []) if (o.role_id && mine.has(o.role_id)) picks.add(o.id);
  const already = !!myMembership(sid)?.rules_accepted_at;
  let accepted = already || !(ob.rules || []).length;
  const err = formError();
  const qEls = (ob.questions || []).filter(q => (q.options || []).length).map(q => {
    const wrap = h('div', { class: 'ob-opts' });
    const draw = () => wrap.replaceChildren((q.options || []).map(o => h('button', {
      type: 'button', class: 'ob-opt' + (picks.has(o.id) ? ' on' : ''),
      onclick: () => {
        if (picks.has(o.id)) picks.delete(o.id);
        else { if (!q.multi) for (const x of q.options) picks.delete(x.id); picks.add(o.id); }
        draw();
      },
    }, o.emoji ? h('span', { class: 'ob-emoji' }, o.emoji) : null, h('span', null, o.label),
    o.role_id && roles.find(r => r.id === o.role_id) ? h('small', null, roles.find(r => r.id === o.role_id).name) : null)));
    draw();
    return h('div', { class: 'ob-q' }, h('strong', null, q.title || 'Question'), h('small', { class: 'muted' }, q.multi ? 'Plusieurs choix possibles' : 'Un seul choix'), wrap);
  });
  const rulesEl = (ob.rules || []).length ? h('div', { class: 'ob-rules' },
    h('h3', null, 'Règles du serveur'),
    h('ol', null, ob.rules.map(r => h('li', null, r))),
    already ? h('p', { class: 'muted small' }, 'Tu as déjà accepté ces règles.')
      : h('label', { class: 'check ob-accept' }, h('input', { type: 'checkbox', onchange: e => { accepted = e.target.checked; } }), 'J’ai lu et j’accepte les règles')) : null;
  openModal({
    title: `Bienvenue sur ${srv.name}`, cls: 'ob-modal',
    body: h('div', { class: 'stack' },
      srv.banner_url ? h('div', { class: 'ob-banner', style: { backgroundImage: `url("${srv.banner_url}")` } }) : null,
      ob.welcome ? h('p', { class: 'ob-welcome' }, ob.welcome) : null,
      rulesEl, qEls.length ? h('h3', null, 'Pour mieux te connaître') : null, qEls, err),
    actions: [
      ...(force || already ? [{ label: 'Plus tard', kind: 'ghost' }] : [{ label: 'Plus tard', kind: 'ghost', onClick: () => toast('Tu pourras écrire une fois les règles acceptées (menu du serveur → Règles et rôles).', 'info') }]),
      { label: already ? 'Enregistrer' : 'C’est parti !', submit: true, onClick: async () => {
        if (!accepted) { err.textContent = 'Coche « J’ai lu et j’accepte les règles » pour continuer.'; return false; }
        const { error } = await sb.rpc('complete_onboarding', { sid, picks: [...picks] });
        if (error) { err.textContent = friendlyError(error); return false; }
        const m = myMembership(sid);
        if (m && !m.rules_accepted_at) m.rules_accepted_at = new Date().toISOString();
        await loadMembers(sid).catch(() => {});
        refreshComposerState();
        toast(already ? 'Tes rôles sont à jour.' : `Bienvenue sur ${srv.name} !`, 'info');
      } },
    ],
  });
}

function drawOnboardingTab(pane, sid) {
  if (!S.v18) {
    pane.replaceChildren(h('h2', null, 'Accueil et règles'), h('p', { class: 'muted' }, 'Relance le fichier supabase/schema.sql (version 1.8) dans Supabase pour activer l’écran d’accueil.'));
    return;
  }
  const srv = serverById(sid);
  const ob = JSON.parse(JSON.stringify(srv.onboarding || { on: false, welcome: '', rules: [], questions: [] }));
  ob.rules = ob.rules || []; ob.questions = ob.questions || [];
  const roles = rolesOf(sid).filter(r => selfAssignable(r) && canManageRole(sid, r));
  const err = formError();
  const body = h('div', { class: 'stack' });
  const nid = () => Math.random().toString(36).slice(2, 8);
  const draw = () => {
    const welcome = h('textarea', { class: 'input', rows: 3, maxlength: 600, placeholder: 'Bienvenue ! Lis les règles, puis dis-nous ce qui t’intéresse.', oninput: e => { ob.welcome = e.target.value; } });
    welcome.value = ob.welcome || '';
    body.replaceChildren(
      h('label', { class: 'toggle-row' }, h('div', null, h('strong', null, 'Écran d’accueil'), h('small', null, 'Les nouveaux membres le voient en arrivant. Tant qu’ils n’ont pas accepté les règles, ils ne peuvent pas écrire.')),
        h('input', { type: 'checkbox', class: 'switch', checked: !!ob.on, onchange: e => { ob.on = e.target.checked; } })),
      h('label', null, 'Message de bienvenue'), welcome,
      h('h3', null, 'Règles'),
      ob.rules.map((r, i) => {
        const inp = h('input', { class: 'input grow', value: r, maxlength: 300, oninput: e => { ob.rules[i] = e.target.value; } });
        return h('div', { class: 'row' }, h('b', { class: 'ob-num' }, String(i + 1)), inp, h('button', { class: 'icon-btn', type: 'button', onclick: () => { ob.rules.splice(i, 1); draw(); } }, icon('trash', 16)));
      }),
      ob.rules.length < 15 ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => { ob.rules.push(''); draw(); } }, icon('plus', 14), 'Ajouter une règle') : null,
      h('h3', null, 'Questions (donnent des rôles)'),
      roles.length ? null : h('p', { class: 'muted small' }, 'Crée d’abord des rôles sans permission de gestion (par exemple « Valorant », « Minecraft ») : ce sont eux que les membres pourront se donner.'),
      ob.questions.map((q, qi) => h('div', { class: 'ob-edit-q' },
        h('div', { class: 'row' }, h('input', { class: 'input grow', value: q.title || '', maxlength: 120, placeholder: 'À quoi tu joues ?', oninput: e => { q.title = e.target.value; } }),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!q.multi, onchange: e => { q.multi = e.target.checked; } }), 'Plusieurs choix'),
          h('button', { class: 'icon-btn', type: 'button', onclick: () => { ob.questions.splice(qi, 1); draw(); } }, icon('trash', 16))),
        (q.options || []).map((o, oi) => h('div', { class: 'row ob-edit-opt' },
          h('input', { class: 'input ob-emoji-in', value: o.emoji || '', maxlength: 8, placeholder: '🎮', oninput: e => { o.emoji = e.target.value.trim(); } }),
          h('input', { class: 'input grow', value: o.label || '', maxlength: 60, placeholder: 'Réponse', oninput: e => { o.label = e.target.value; } }),
          h('select', { class: 'input', onchange: e => { o.role_id = e.target.value || null; } },
            h('option', { value: '' }, 'Aucun rôle'), roles.map(r => h('option', { value: r.id, selected: o.role_id === r.id }, r.name))),
          h('button', { class: 'icon-btn', type: 'button', onclick: () => { q.options.splice(oi, 1); draw(); } }, icon('x', 16)))),
        (q.options || []).length < 20 ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => { (q.options = q.options || []).push({ id: nid(), label: '', emoji: '', role_id: null }); draw(); } }, icon('plus', 14), 'Ajouter une réponse') : null)),
      ob.questions.length < 5 ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => { ob.questions.push({ id: nid(), title: '', multi: true, options: [] }); draw(); } }, icon('plus', 14), 'Ajouter une question') : null);
  };
  draw();
  pane.replaceChildren(
    h('h2', null, 'Accueil et règles'),
    h('p', { class: 'muted' }, 'Un écran d’arrivée avec tes règles à accepter et des questions qui donnent des rôles. Pour des rôles par réaction sur un message, survole le message → bouton bouclier.'),
    body, err,
    h('div', { class: 'row' },
      h('button', { class: 'btn', type: 'button', onclick: async () => {
        ob.rules = ob.rules.map(r => r.trim()).filter(Boolean);
        for (const q of ob.questions) q.options = (q.options || []).filter(o => o.label && o.label.trim());
        ob.questions = ob.questions.filter(q => q.options.length);
        const { error } = await sb.from('servers').update({ onboarding: ob }).eq('id', sid);
        if (error) { err.textContent = friendlyError(error); return; }
        err.textContent = '';
        srv.onboarding = ob;
        toast('Accueil enregistré.', 'info');
        draw();
      } }, 'Enregistrer'),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => {
        const real = srv.onboarding; srv.onboarding = { ...ob, on: true };
        openOnboarding(sid, true);
        srv.onboarding = real;
      } }, 'Aperçu')));
}

/* =====================================================================
 *  Rôles par réaction
 * ===================================================================== */
S.reactionRoles = new Map(); // message_id -> [{ emoji, role_id }]
async function loadReactionRoles() {
  if (!S.v18 || !S.servers.length) return;
  const { data } = await sb.from('reaction_roles').select('*').in('server_id', S.servers.map(s => s.id));
  S.reactionRoles = new Map();
  for (const r of data || []) {
    if (!S.reactionRoles.has(r.message_id)) S.reactionRoles.set(r.message_id, []);
    S.reactionRoles.get(r.message_id).push(r);
  }
}

/* Sous le message : « 🎮 Valorant » (clic = prendre / rendre le rôle) */
function reactionRolesEl(m, sid) {
  const list = S.reactionRoles.get(m.id);
  if (!list || !list.length || !sid) return null;
  const mine = S.memberRoles.get(sid)?.get(S.me.id) || new Set();
  return h('div', { class: 'rr-strip' },
    h('small', { class: 'muted' }, 'Choisis tes rôles :'),
    list.map(r => {
      const role = rolesOf(sid).find(x => x.id === r.role_id);
      if (!role) return null;
      const has = mine.has(role.id);
      return tip(h('button', { class: 'rr-chip' + (has ? ' on' : ''), type: 'button', style: role.color ? { '--rr': role.color } : null,
        onclick: async () => {
          await toggleReaction(m, r.emoji);
          setTimeout(() => loadMembers(sid).then(() => refreshMessages()).catch(() => {}), 600);
        } }, emojiNode(r.emoji), h('span', null, role.name), has ? icon('check', 14) : null),
      has ? 'Clique pour retirer ce rôle' : 'Clique pour prendre ce rôle');
    }));
}

function openReactionRoles(m, sid) {
  if (needV18()) return;
  const roles = rolesOf(sid).filter(r => selfAssignable(r) && canManageRole(sid, r));
  const list = h('div', { class: 'stack' });
  const err = formError();
  let emoji = '🎮';
  const emoBtn = h('button', { class: 'btn ghost', type: 'button', onclick: e => openEmojiPicker(e.currentTarget, x => { emoji = x; emoBtn.replaceChildren(emojiNode(x)); }) }, emoji);
  const roleSel = h('select', { class: 'input grow' }, roles.map(r => h('option', { value: r.id }, r.name)));
  const draw = () => {
    const cur = S.reactionRoles.get(m.id) || [];
    list.replaceChildren(cur.length ? cur.map(r => h('div', { class: 'row rr-row' },
      h('span', { class: 'rr-emo' }, emojiNode(r.emoji)), h('span', { class: 'grow' }, rolesOf(sid).find(x => x.id === r.role_id)?.name || 'Rôle supprimé'),
      h('button', { class: 'icon-btn', type: 'button', onclick: async () => {
        const { error } = await sb.from('reaction_roles').delete().eq('message_id', m.id).eq('emoji', r.emoji);
        if (error) return toast(friendlyError(error), 'error');
        await loadReactionRoles(); draw(); refreshMessages();
      } }, icon('trash', 16)))) : h('p', { class: 'muted small' }, 'Aucun rôle pour l’instant.'));
  };
  draw();
  openModal({
    title: 'Rôles par réaction', subtitle: 'Les membres réagissent avec l’émoji (ou cliquent sous le message) pour prendre le rôle, et retirent leur réaction pour le rendre.', cls: 'small',
    body: h('div', { class: 'stack' }, list,
      roles.length ? h('div', { class: 'row' }, emoBtn, roleSel, h('button', { class: 'btn', type: 'button', onclick: async () => {
        const { error } = await sb.from('reaction_roles').insert({ message_id: m.id, emoji, role_id: roleSel.value, server_id: sid });
        if (error) { err.textContent = /duplicate|23505/.test(error.message) ? 'Cet émoji est déjà utilisé sur ce message.' : friendlyError(error); return; }
        err.textContent = '';
        await loadReactionRoles(); draw(); refreshMessages();
      } }, 'Ajouter')) : h('p', { class: 'muted small' }, 'Il faut un rôle sans permission de gestion, situé sous ton rôle le plus haut.'),
      err),
    actions: [{ label: 'Fermer', kind: 'ghost' }],
  });
}

/* =====================================================================
 *  Modèles de serveur
 * ===================================================================== */
const T_MOD = 16 | 64 | 128; // expulser, exclure, gérer les messages
const SERVER_TEMPLATES = [
  { id: 'friends', emoji: '🍕', name: 'Entre amis', desc: 'Discuter, partager des photos, se retrouver en vocal',
    tpl: { roles: [], categories: [
      { name: 'Salons textuels', channels: [{ name: 'général' }, { name: 'memes' }, { name: 'photos' }, { name: 'liens-utiles' }] },
      { name: 'Salons vocaux', channels: [{ name: 'Général', kind: 'voice' }, { name: 'Jeux', kind: 'voice' }, { name: 'Films', kind: 'voice' }] }] } },
  { id: 'gaming', emoji: '🎮', name: 'Gaming', desc: 'Annonces, recherche de groupe, salons de partie, rôles par jeu',
    tpl: { roles: [{ key: 'mod', name: 'Modo', color: '#3ba55d', permissions: T_MOD, hoist: true }, { key: 'val', name: 'Valorant', color: '#ff4655' }, { key: 'mc', name: 'Minecraft', color: '#62b47a' }, { key: 'gi', name: 'Genshin', color: '#4f8ef7' }],
      categories: [
        { name: 'Infos', channels: [{ name: 'annonces', kind: 'announcement' }, { name: 'règles' }] },
        { name: 'Discussion', channels: [{ name: 'général' }, { name: 'clips', topic: 'Vos meilleurs moments' }, { name: 'cherche-groupe', topic: 'Trouve des coéquipiers' }] },
        { name: 'Vocal', channels: [{ name: 'Lobby', kind: 'voice' }, { name: 'Partie 1', kind: 'voice' }, { name: 'Partie 2', kind: 'voice' }] }],
      onboarding: { on: true, welcome: 'Bienvenue ! Dis-nous à quoi tu joues pour trouver tes coéquipiers.', rules: ['Respecte tout le monde.', 'Pas de spam ni de pub.', 'Les clips vont dans #clips.'],
        questions: [{ id: 'jeux', title: 'À quoi tu joues ?', multi: true, options: [{ id: 'o1', emoji: '🔫', label: 'Valorant', role: 'val' }, { id: 'o2', emoji: '⛏️', label: 'Minecraft', role: 'mc' }, { id: 'o3', emoji: '⚔️', label: 'Genshin', role: 'gi' }] }] },
      automod: { spam: { on: true }, mentions: { on: true, max: 5 } } } },
  { id: 'study', emoji: '📚', name: 'Études', desc: 'Matières, questions en forum, salle de révision',
    tpl: { roles: [{ key: 'prof', name: 'Référent', color: '#f0b232', permissions: T_MOD, hoist: true }],
      categories: [
        { name: 'Infos', channels: [{ name: 'annonces', kind: 'announcement' }, { name: 'ressources', topic: 'Cours, fiches, liens' }] },
        { name: 'Matières', channels: [{ name: 'maths' }, { name: 'français' }, { name: 'histoire-géo' }, { name: 'sciences' }, { name: 'langues' }] },
        { name: 'Entraide', channels: [{ name: 'questions', kind: 'forum', topic: 'Une question = une publication' }] },
        { name: 'Travailler ensemble', channels: [{ name: 'Révisions', kind: 'voice' }, { name: 'Silence', kind: 'voice' }] }],
      automod: { spam: { on: true } } } },
  { id: 'community', emoji: '🌟', name: 'Communauté', desc: 'Pour un créateur ou un projet : règles, présentations, AutoMod prêt',
    tpl: { roles: [{ key: 'mod', name: 'Modérateur', color: '#5865f2', permissions: T_MOD | 32, hoist: true }, { key: 'news', name: 'Notifs annonces', color: '#eb459e' }],
      categories: [
        { name: 'Bienvenue', channels: [{ name: 'règles' }, { name: 'annonces', kind: 'announcement' }, { name: 'présentations', topic: 'Présente-toi !' }] },
        { name: 'Communauté', channels: [{ name: 'général' }, { name: 'créations', topic: 'Montre ce que tu fais' }, { name: 'suggestions', kind: 'forum' }] },
        { name: 'Vocal', channels: [{ name: 'Discussion', kind: 'voice' }, { name: 'Scène', kind: 'voice' }] }],
      onboarding: { on: true, welcome: 'Bienvenue dans la communauté ! Lis les règles avant de te lancer.', rules: ['Sois respectueux : pas d’insultes ni de harcèlement.', 'Pas de spam, de pub ou d’autopromo hors des salons prévus.', 'Pas de contenu choquant.', 'Écoute les modérateurs.'],
        questions: [{ id: 'notif', title: 'Veux-tu être prévenu des annonces ?', multi: false, options: [{ id: 'o1', emoji: '🔔', label: 'Oui, mentionne-moi', role: 'news' }, { id: 'o2', emoji: '🔕', label: 'Non merci' }] }] },
      automod: { spam: { on: true }, mentions: { on: true, max: 5 }, newcomers: { on: true, account_minutes: 60, member_minutes: 5 }, raid: { on: true } } } },
  { id: 'club', emoji: '🎭', name: 'Club ou association', desc: 'Organisation, évènements, réunions',
    tpl: { roles: [{ key: 'bureau', name: 'Bureau', color: '#faa61a', permissions: T_MOD | 65536 | 262144, hoist: true }, { key: 'membre', name: 'Membre', color: '#43b581' }],
      categories: [
        { name: 'Infos', channels: [{ name: 'annonces', kind: 'announcement' }, { name: 'agenda' }] },
        { name: 'Vie du club', channels: [{ name: 'général' }, { name: 'idées', kind: 'forum' }, { name: 'photos' }] },
        { name: 'Réunions', channels: [{ name: 'Réunion', kind: 'voice' }, { name: 'Bureau', kind: 'voice' }] }] } },
];

/* Le serveur → modèle partageable (.mctemplate), sans messages ni membres */
async function serverToTemplate(sid) {
  const srv = serverById(sid);
  const roles = rolesOf(sid).slice().sort((a, b) => a.position - b.position);
  const key = new Map(roles.map((r, i) => [r.id, 'r' + i]));
  const cats = (S.categories.get(sid) || []).slice().sort((a, b) => a.position - b.position);
  const chans = (S.channels.get(sid) || []).slice().sort((a, b) => a.position - b.position);
  const ch = c => ({ name: c.name, kind: c.kind, topic: c.topic || '', roles: (c.allowed_roles || []).map(id => key.get(id)).filter(Boolean) });
  let automod = null;
  if (S.v18 && isModerator(sid)) {
    const { data } = await sb.from('server_automod').select('config').eq('server_id', sid).maybeSingle();
    automod = data ? data.config : null;
  }
  const ob = srv.onboarding ? JSON.parse(JSON.stringify(srv.onboarding)) : null;
  if (ob) for (const q of ob.questions || []) for (const o of q.options || []) { o.role = key.get(o.role_id) || null; delete o.role_id; }
  return {
    format: 'midcord-template', version: 1, name: srv.name, description: srv.description || '',
    default_permissions: srv.default_permissions,
    roles: roles.map(r => ({ key: key.get(r.id), name: r.name, color: r.color, permissions: Number(r.permissions) || 0, hoist: !!r.hoist })),
    categories: cats.map(c => ({ name: c.name, channels: chans.filter(x => x.category_id === c.id).map(ch) })),
    channels: chans.filter(x => !x.category_id || !cats.some(c => c.id === x.category_id)).map(ch),
    onboarding: ob, automod,
  };
}

function validTemplate(t) {
  return t && typeof t === 'object' && (t.format === 'midcord-template' || !t.format) && Array.isArray(t.categories || []) && Array.isArray(t.roles || []);
}

/* Applique un modèle à un serveur tout neuf (remplace les salons créés par défaut) */
async function applyTemplate(sid, tpl) {
  const clean = s => String(s || '').slice(0, 60);
  const KINDS = ['text', 'voice', 'forum', 'announcement'];
  // salons par défaut (« général », « Général ») retirés
  const def = (await sb.from('channels').select('id').eq('server_id', sid)).data || [];
  if (def.length) await sb.from('channels').delete().in('id', def.map(c => c.id));
  const ids = new Map();
  let pos = 1;
  for (const r of (tpl.roles || []).slice(0, 50)) {
    const id = uuid();
    const { error } = await sb.from('roles').insert({ id, server_id: sid, name: clean(r.name).slice(0, 40) || 'Rôle', color: /^#[0-9a-f]{6}$/i.test(r.color || '') ? r.color : null, permissions: Number(r.permissions) & ~1 || 0, hoist: !!r.hoist, position: pos++ });
    if (!error) ids.set(r.key, id);
  }
  let cpos = 0, chpos = 0;
  const addChan = async (c, category_id) => {
    const row = { server_id: sid, name: clean(c.name) || 'salon', kind: KINDS.includes(c.kind) ? c.kind : 'text', position: chpos++, category_id: category_id || null, topic: String(c.topic || '').slice(0, 300) };
    const allowed = (c.roles || []).map(k => ids.get(k)).filter(Boolean);
    if (allowed.length) row.allowed_roles = allowed;
    await sb.from('channels').insert(row);
  };
  for (const c of (tpl.channels || []).slice(0, 50)) await addChan(c, null);
  for (const cat of (tpl.categories || []).slice(0, 30)) {
    const cid = uuid();
    const { error } = await sb.from('categories').insert({ id: cid, server_id: sid, name: clean(cat.name) || 'Catégorie', position: cpos++ });
    for (const c of (cat.channels || []).slice(0, 50)) await addChan(c, error ? null : cid);
  }
  const patch = {};
  if (Number.isFinite(Number(tpl.default_permissions))) patch.default_permissions = Number(tpl.default_permissions) & ~1;
  if (S.v18 && tpl.onboarding) {
    const ob = JSON.parse(JSON.stringify(tpl.onboarding));
    for (const q of ob.questions || []) for (const o of q.options || []) { o.role_id = o.role ? ids.get(o.role) || null : null; delete o.role; o.id = o.id || Math.random().toString(36).slice(2, 8); }
    patch.onboarding = ob;
  }
  if (Object.keys(patch).length) await sb.from('servers').update(patch).eq('id', sid);
  if (S.v18 && tpl.automod) await sb.from('server_automod').upsert({ server_id: sid, config: amMerge(tpl.automod) }, { onConflict: 'server_id' });
}

/* Étape « Choisis un modèle » de la création de serveur */
function openTemplatePicker(onPick) {
  const fileIn = h('input', { type: 'file', accept: '.mctemplate,.json', style: { display: 'none' } });
  let close = null;
  fileIn.addEventListener('change', async () => {
    const f = fileIn.files[0];
    if (!f) return;
    try {
      const t = JSON.parse(await f.text());
      if (!validTemplate(t)) throw new Error('format');
      close && close();
      onPick({ id: 'file', name: t.name || 'Modèle importé', tpl: t });
    } catch { toast('Ce fichier n’est pas un modèle Midcord (.mctemplate).', 'error'); }
  });
  const card = t => h('button', { class: 'tpl-card', type: 'button', onclick: () => { close(); onPick(t); } },
    h('span', { class: 'tpl-emoji' }, t.emoji), h('span', null, h('strong', null, t.name), h('small', null, t.desc)));
  close = openModal({
    title: 'Créer un serveur', subtitle: 'Pars d’un modèle : salons, rôles et règles sont prêts, tu pourras tout changer.', cls: 'tpl-modal',
    body: h('div', { class: 'tpl-grid' },
      card({ id: 'blank', emoji: '✨', name: 'Partir de zéro', desc: 'Un salon textuel et un salon vocal' }),
      SERVER_TEMPLATES.map(card),
      h('button', { class: 'tpl-card', type: 'button', onclick: () => fileIn.click() }, h('span', { class: 'tpl-emoji' }, '📄'),
        h('span', null, h('strong', null, 'Importer un modèle'), h('small', null, 'Un fichier .mctemplate reçu d’un ami'))), fileIn),
    actions: [{ label: 'Retour', kind: 'ghost', onClick: () => { openAddServer(); } }],
  });
}

/* Onglet « Modèle » des paramètres du serveur */
function drawTemplateTab(pane, sid) {
  const srv = serverById(sid);
  pane.replaceChildren(
    h('h2', null, 'Modèle du serveur'),
    h('p', { class: 'muted' }, 'Enregistre l’organisation de ce serveur dans un fichier : catégories, salons, rôles et permissions, accueil et règles, réglages AutoMod. Aucun message ni membre n’est copié. Un ami peut ensuite créer un serveur identique avec « Importer un modèle ».'),
    h('div', { class: 'row' },
      h('button', { class: 'btn', type: 'button', onclick: async () => {
        const t = await serverToTemplate(sid);
        const blob = new Blob([JSON.stringify(t, null, 1)], { type: 'application/json' });
        const a = h('a', { href: URL.createObjectURL(blob), download: `${srv.name.replace(/[\\/:*?"<>|]+/g, '').trim() || 'serveur'}.mctemplate` });
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      } }, icon('download', 16), 'Télécharger le modèle (.mctemplate)'),
      h('button', { class: 'btn ghost', type: 'button', onclick: async () => {
        await navigator.clipboard.writeText(JSON.stringify(await serverToTemplate(sid)));
        toast('Modèle copié : colle-le dans un fichier .mctemplate pour le partager.', 'info');
      } }, icon('copy', 16), 'Copier')));
}
