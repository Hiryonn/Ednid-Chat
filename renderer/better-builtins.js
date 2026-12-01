'use strict';
/* =====================================================================
 *  Better Midcord — thèmes et plugins fournis avec Midcord
 * ===================================================================== */

const BM_THEMES = [
  {
    id: 'oled', name: 'OLED', version: '1.0', author: 'Ednid Factory', preview: '#000',
    description: 'Noir pur : parfait pour les écrans OLED et la nuit.',
    css: `:root { --bg-0: #000; --bg-1: #000; --bg-2: #050506; --bg-3: #111114; --bg-4: #1a1a1f; --line: rgba(255,255,255,.08); }`,
  },
  {
    id: 'clair', name: 'Clair', version: '1.0', author: 'Ednid Factory', preview: 'linear-gradient(135deg, #f4f5f8, #dfe1e8)',
    description: 'Fond clair et texte sombre, pour la journée.',
    css: `:root { --bg-0: #e3e5ea; --bg-1: #ffffff; --bg-2: #f2f3f5; --bg-3: #e6e7eb; --bg-4: #d6d8de; --bg-hover: rgba(0,0,0,.04); --bg-active: rgba(0,0,0,.08);
  --line: rgba(0,0,0,.1); --text: #1e1f24; --text-2: #3d3f48; --muted: #6b6d78; --msg-text: #2b2d35; color-scheme: light; }
.member.offline, .chan { color: #55575f; }
.welcome h1, .main-head h3, .server-head, .post-title { color: var(--text); }
.post-card.unread .post-title, .tile-watch-name, .chan.active, .chan:hover { color: var(--text) !important; }
.reaction.super { color: #8a5a00; }
.md-code, .md-pre { background: #eceef2; }
.modal, .popover > *, .menu, .emoji-picker { box-shadow: 0 10px 30px rgba(0,0,0,.15) !important; }`,
  },
  {
    id: 'verre', name: 'Verre', version: '1.0', author: 'Ednid Factory', preview: 'linear-gradient(135deg, #3a1c71, #d76d77, #ffaf7b)',
    description: 'Fond dégradé coloré et panneaux translucides façon verre dépoli.',
    css: `html, body { background: linear-gradient(135deg, #2b1055 0%, #7597de 55%, #d76d77 100%) fixed !important; }
:root { --bg-0: rgba(10,10,20,.55); --bg-1: rgba(15,15,28,.35); --bg-2: rgba(20,20,35,.45); --bg-3: rgba(255,255,255,.08); --bg-4: rgba(255,255,255,.14); --line: rgba(255,255,255,.12); }
#rail, #sidebar, #members, .main-head, .composer-box, .modal, .menu, .emoji-picker, .profile-card { backdrop-filter: blur(18px) saturate(140%); }`,
  },
  {
    id: 'neon', name: 'Néon', version: '1.0', author: 'Ednid Factory', preview: 'linear-gradient(135deg, #0b0221, #ff2fb9, #2de2e6)',
    description: 'Ambiance cyberpunk : noir violet, accents rose et cyan.',
    css: `:root { --bg-0: #07010f; --bg-1: #0d0420; --bg-2: #130830; --bg-3: #1d0e44; --bg-4: #2a1560; --accent: #ff2fb9; --accent-2: #2de2e6; --text: #f3e9ff; --line: rgba(45,226,230,.15); }
.msg .author { text-shadow: 0 0 6px rgba(255,47,185,.5); }
.btn:not(.ghost):not(.red) { box-shadow: 0 0 12px rgba(255,47,185,.45); }
a { color: #2de2e6; }`,
  },
  {
    id: 'foret', name: 'Forêt', version: '1.0', author: 'Ednid Factory', preview: 'linear-gradient(135deg, #0f1f17, #2f6b4f)',
    description: 'Verts profonds et accent menthe, reposant pour les yeux.',
    css: `:root { --bg-0: #0b1510; --bg-1: #101d16; --bg-2: #15251c; --bg-3: #1d3226; --bg-4: #264032; --accent: #3ccf91; --accent-2: #6ee7b7; --text: #e6f2ea; --text-2: #b9cfc1; --muted: #82998a; }`,
  },
  {
    id: 'sakura', name: 'Sakura', version: '1.0', author: 'Ednid Factory', preview: 'linear-gradient(135deg, #2a1420, #ff9ec7)',
    description: 'Prune et rose cerisier.',
    css: `:root { --bg-0: #160a10; --bg-1: #1e0f17; --bg-2: #27131e; --bg-3: #331a28; --bg-4: #422234; --accent: #ff7eb6; --accent-2: #ffb3d4; --text: #fdeef5; --text-2: #e3c3d2; --muted: #a8849a; }`,
  },
  {
    id: 'ocean', name: 'Océan', version: '1.0', author: 'Ednid Factory', preview: 'linear-gradient(135deg, #061a2b, #1b6ca8)',
    description: 'Bleus profonds et accent turquoise.',
    css: `:root { --bg-0: #04121e; --bg-1: #071a29; --bg-2: #0b2335; --bg-3: #112f45; --bg-4: #183c57; --accent: #2bb3e8; --accent-2: #7dd3fc; --text: #e5f3fb; --text-2: #b6d3e3; --muted: #7d9cb0; }`,
  },
];

/* Plugins fournis : écrits avec la même API que les plugins des joueurs */
const BM_PLUGINS = [
  {
    id: 'journal', name: 'Journal des messages', version: '1.0', author: 'Ednid Factory',
    description: 'Garde à l’écran les messages supprimés (en rouge) et l’historique des messages modifiés. Seulement sur ton PC, pour ce que tu as vu passer.',
    code: `module.exports = class {
  start() {
    Midcord.css.inject('style', \`
      .msg.bm-deleted .msg-content, .msg.bm-deleted .attachments { color: #f0464a !important; opacity: .75; }
      .msg.bm-deleted .msg-body::after { content: 'supprimé'; font-size: 11px; font-weight: 700; color: #f0464a; text-transform: uppercase; }
      .bm-history { font-size: 13px; color: var(--muted); border-left: 2px solid var(--line); padding-left: 8px; margin: 2px 0; }
      .bm-history s { opacity: .8; }\`);
    Midcord.on('messageDelete', m => { m.bmDeleted = true; return true; });
    Midcord.on('messageUpdate', (old, m) => {
      if (old.content !== m.content) m.bmHistory = [...(old.bmHistory || []), old.content];
    });
    Midcord.on('render', (el, m) => {
      if (m.bmDeleted) el.classList.add('bm-deleted');
      if (m.bmHistory && m.bmHistory.length) {
        const box = Midcord.ui.h('div', { class: 'bm-history' }, m.bmHistory.map(t => Midcord.ui.h('div', null, Midcord.ui.h('s', { html: t ? Midcord.ui.markdown(t) : '(vide)' }))));
        el.querySelector('.msg-content')?.before(box);
      }
    });
  }
  stop() {}
};`,
  },
  {
    id: 'heure', name: 'Heure exacte', version: '1.0', author: 'Ednid Factory',
    description: 'Affiche l’heure à la seconde près sur chaque message.',
    code: `module.exports = class {
  start() {
    Midcord.on('render', (el, m) => {
      const t = el.querySelector('.time, .msg-hover-time');
      if (t) t.textContent = new Date(m.created_at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    });
  }
  stop() {}
};`,
  },
  {
    id: 'commandes', name: 'Commandes fun', version: '1.0', author: 'Ednid Factory',
    description: 'Ajoute /shrug, /tableflip, /unflip, /lenny, /roll, /coin, /8ball, /spoiler et /me. Tape / dans la zone de saisie.',
    code: `module.exports = class {
  start() {
    const c = Midcord.commands;
    const bs = String.fromCharCode(92);
    c.add('shrug', 'Ajoute ¯' + bs + '_(ツ)_/¯', a => (a ? a + ' ' : '') + '¯' + bs + bs + bs + '_(ツ)' + bs + '_/¯');
    c.add('tableflip', 'Retourne la table', a => (a ? a + ' ' : '') + '(╯°□°)╯︵ ┻━┻');
    c.add('unflip', 'Remet la table', a => (a ? a + ' ' : '') + '┬─┬ノ( º _ ºノ)');
    c.add('lenny', '( ͡° ͜ʖ ͡°)', a => (a ? a + ' ' : '') + '( ͡° ͜ʖ ͡°)');
    c.add('roll', 'Lance un dé : /roll ou /roll 20', a => { const n = Math.max(2, Math.min(1000, parseInt(a, 10) || 6)); return '🎲 ' + (1 + Math.floor(Math.random() * n)) + ' (sur ' + n + ')'; });
    c.add('coin', 'Pile ou face', () => '🪙 ' + (Math.random() < .5 ? 'Pile' : 'Face'));
    const answers = ['Oui !', 'Non.', 'Peut-être…', 'Sans aucun doute.', 'Demande plus tard.', 'J’en doute.', 'C’est certain.', 'Mieux vaut ne pas te le dire.'];
    c.add('8ball', 'Pose une question à la boule magique', a => '🎱 ' + (a ? '« ' + a + ' » → ' : '') + answers[Math.floor(Math.random() * answers.length)]);
    c.add('spoiler', 'Envoie le texte en spoiler', a => a ? '||' + a + '||' : '');
    c.add('me', 'Action en italique : /me danse', a => a ? '*' + Midcord.displayName(Midcord.me().id) + ' ' + a + '*' : '');
  }
  stop() {}
};`,
  },
  {
    id: 'compteur', name: 'Compteur de caractères', version: '1.0', author: 'Ednid Factory',
    description: 'Affiche le nombre de caractères dans la zone de saisie (4000 maximum).',
    code: `module.exports = class {
  start() {
    Midcord.css.inject('style', '.bm-count { position: absolute; right: 12px; bottom: -18px; font-size: 11px; color: var(--muted); } .bm-count.warn { color: #f0464a; }');
    this.onInput = e => {
      const ta = e.target;
      if (!ta.matches || !ta.matches('.composer textarea')) return;
      const box = ta.closest('.composer-box');
      let c = box.querySelector('.bm-count');
      if (!c) { c = Midcord.ui.h('span', { class: 'bm-count' }); box.append(c); }
      c.textContent = ta.value.length ? ta.value.length + ' / 4000' : '';
      c.classList.toggle('warn', ta.value.length > 3800);
    };
    document.addEventListener('input', this.onInput, true);
  }
  stop() {
    document.removeEventListener('input', this.onInput, true);
    document.querySelectorAll('.bm-count').forEach(e => e.remove());
  }
};`,
  },
  {
    id: 'lecteur', name: 'Lecteur vocal', version: '1.0', author: 'Ednid Factory',
    description: 'Lit à voix haute les nouveaux messages du salon ouvert (ou seulement quand on te mentionne). Réglages avec la roue dentée.',
    code: `module.exports = class {
  start() {
    Midcord.on('message', m => {
      const cur = Midcord.current();
      const me = Midcord.me();
      if (m.author_id === me.id || !m.content) return;
      const mention = new RegExp('@(' + me.username + '|everyone)', 'i').test(m.content);
      const onlyMentions = Midcord.data.get('onlyMentions', false);
      const here = (m.channel_id && m.channel_id === cur.channelId) || (m.thread_id && m.thread_id === cur.threadId);
      if (onlyMentions ? !mention : !here) return;
      const text = Midcord.displayName(m.author_id) + ' : ' + m.content.replace(/<a?:(\\w+):[0-9a-f-]+>/g, '$1').replace(/https?:\\/\\/\\S+/g, 'lien').slice(0, 300);
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'fr-FR';
      u.rate = Midcord.data.get('rate', 1.1);
      speechSynthesis.speak(u);
    });
  }
  stop() { speechSynthesis.cancel(); }
  getSettingsPanel() {
    const { h } = Midcord.ui;
    const only = h('input', { type: 'checkbox', checked: Midcord.data.get('onlyMentions', false), onchange: e => Midcord.data.set('onlyMentions', e.target.checked) });
    const rate = h('input', { type: 'range', min: 0.6, max: 2, step: 0.1, value: Midcord.data.get('rate', 1.1), oninput: e => Midcord.data.set('rate', Number(e.target.value)) });
    return h('div', { class: 'stack' }, h('label', { class: 'check' }, only, 'Lire seulement quand on me mentionne (partout)'), h('label', null, 'Vitesse de lecture'), rate);
  }
};`,
  },
].map(p => ({ ...p }));

const BM_EXAMPLE_PLUGIN = `/**
 * @name Mon plugin
 * @description Exemple : une commande /bonjour, un bouton dans la zone de saisie et un style.
 * @author Moi
 * @version 1.0.0
 */
module.exports = class {
  start() {
    // Commande : taper « /bonjour Léa » envoie « 👋 Bonjour Léa ! »
    Midcord.commands.add('bonjour', 'Dit bonjour', args => '👋 Bonjour ' + (args || 'tout le monde') + ' !');

    // Bouton dans la zone de saisie
    Midcord.composer.addButton({
      id: 'heure', icon: 'clock', label: 'Insérer l’heure',
      onClick: ctx => ctx.insert(new Date().toLocaleTimeString('fr-FR')),
    });

    // Réagir aux nouveaux messages
    Midcord.on('message', m => {
      if (/midcord/i.test(m.content || '')) console.log('On parle de Midcord !', m);
    });

    // Modifier l'affichage des messages
    Midcord.on('render', (el, m) => {
      if (m.author_id === Midcord.me().id) el.classList.add('mon-message');
    });
    Midcord.css.inject('style', '.mon-message .msg-content { color: #9a80ff; }');
  }

  stop() {
    // Tout ce qui a été ajouté avec Midcord.* est retiré automatiquement.
  }
};
`;

const BM_API_DOC = `Fichier : NomDuPlugin.plugin.js, avec un en-tête /** @name … @description … @author … @version … */
module.exports = class { start() {…} stop() {…} getSettingsPanel() { return élément } };

Midcord.toast(texte)                      petit message en bas
Midcord.me()  Midcord.profile(id)         ton profil, celui de quelqu'un
Midcord.displayName(id, serverId?)        nom affiché
Midcord.current()                         { key, serverId, channelId, threadId, postId }
Midcord.messages()                        messages de la conversation ouverte
Midcord.send(texte)                       envoie dans la conversation ouverte
Midcord.refresh()                         redessine les messages

Midcord.on('message', m => …)             nouveau message
Midcord.on('messageUpdate', (ancien, m) => …)
Midcord.on('messageDelete', m => true)    renvoyer true garde le message à l'écran
Midcord.on('render', (élément, m) => …)   modifier l'affichage d'un message
Midcord.on('navigate', vue => …)          changement de salon ou de serveur

Midcord.commands.add('nom', 'description', (args, ctx) => 'texte à envoyer')
Midcord.composer.addButton({ id, icon, label, onClick: ctx => ctx.insert('…') })
   ctx.insert(t)  ctx.getText()  ctx.setText(t)  ctx.send(t)
Midcord.css.inject('id', 'css')   Midcord.css.clear('id')
Midcord.data.get('clé', défaut)   Midcord.data.set('clé', valeur)
Midcord.ui.h(balise, attributs, ...enfants)   Midcord.ui.icon(nom, taille)   Midcord.ui.openModal({...})
Midcord.ui.markdown(texte)                HTML d'un texte avec la mise en forme de Midcord

Tout ce qui est ajouté avec Midcord.* est retiré automatiquement à l'arrêt du plugin.
Icônes : hash volume mic video screen phone settings plus message reply edit trash smile check copy
         crown users download file link lock clock pin search image shield megaphone sticker sparkles history`;
