'use strict';
/* =====================================================================
 *  Midcord — mini-jeux dans le salon vocal
 *  Dessine et devine · Quiz · Échecs
 *
 *  Tout passe par le canal temps réel du salon (le même que la soundboard) :
 *  room.sendGame(msg) envoie aux autres, onGameMessage(msg) reçoit.
 *  Chaque partie a un « hôte » (celui qui l'a lancée) qui arbitre ce qui doit
 *  l'être (questions du quiz, tours du dessin). Le dessinateur garde son mot
 *  pour lui : seuls le masque (« _ _ _ ») et les indices partent sur le réseau.
 * ===================================================================== */

const GS = { cur: null, askedRoom: null, panelHidden: false };

const gNorm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, ' ').trim();
const gName = uid => (typeof displayName === 'function' ? displayName(uid, S.voice && S.voice.serverId) : uid);
const gShuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const gId = () => Math.random().toString(36).slice(2, 10);
function gParticipants() {
  if (!S.voice || S.voice.connecting) return [S.me.id];
  return S.voice.room.participants().map(p => p.id);
}

/* ------------------------------ Réseau ------------------------------ */
function gSend(msg) {
  const m = { ...msg, from: S.me.id, gid: msg.gid || (GS.cur && GS.cur.gid) };
  try { S.voice && S.voice.room.sendGame && S.voice.room.sendGame(m); } catch { /* */ }
  gHandle(m, true);
}
function onGameMessage(m) {
  if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
  if (!gParticipants().includes(m.from)) return; // seulement les gens du salon
  gHandle(m, false);
}
function gHandle(m, mine) {
  const g = GS.cur;
  if (m.t === 'start') {
    if (g && !g.over && g.gid !== m.gid && !mine) return; // une partie à la fois
    if (!GAME_KINDS[m.kind]) return;
    GS.cur = GAME_KINDS[m.kind].create(m);
    GS.panelHidden = false;
    renderGameArea();
    if (!mine) toast(`${gName(m.from)} lance ${GAME_KINDS[m.kind].name}`, 'info', 3000);
    return;
  }
  if (m.t === 'sync?') {
    if (g && g.owner === S.me.id && !mine) gSend({ t: 'sync', kind: g.kind, snap: GAME_KINDS[g.kind].snapshot(g) });
    return;
  }
  if (m.t === 'sync') {
    if (mine || (g && g.gid === m.gid) || !GAME_KINDS[m.kind]) return;
    GS.cur = GAME_KINDS[m.kind].restore(m.snap, m);
    renderGameArea();
    return;
  }
  if (!g || m.gid !== g.gid) return;
  if (m.t === 'end') {
    GS.cur = null;
    renderGameArea();
    if (!mine) toast(`${gName(m.from)} a terminé la partie.`, 'info', 3000);
    return;
  }
  GAME_KINDS[g.kind].on(g, m, mine);
  renderGameArea();
}

/* Nouveau dans le salon : on demande s'il y a une partie en cours */
function gAskSync() {
  if (!S.voice || S.voice.connecting) return;
  if (GS.askedRoom === S.voice.roomId) return;
  GS.askedRoom = S.voice.roomId;
  GS.cur = null;
  setTimeout(() => gSend({ t: 'sync?', gid: '-' }), 800);
}

/* L'hôte est parti : la partie s'arrête */
setInterval(() => {
  const g = GS.cur;
  if (!g || g.over || !S.voice || S.voice.connecting) return;
  const here = gParticipants();
  if (!here.includes(g.owner)) {
    GS.cur = null;
    renderGameArea();
    toast(`${gName(g.owner)} a quitté le salon : partie terminée.`, 'info', 4000);
    return;
  }
  GAME_KINDS[g.kind].tick && GAME_KINDS[g.kind].tick(g, here);
}, 1000);

/* =====================================================================
 *  Dessine et devine
 * ===================================================================== */
const DRAW_WORDS = ('chat chien maison voiture soleil lune étoile arbre fleur pomme banane fraise poisson oiseau ' +
  'avion bateau vélo train fusée robot dragon château épée bouclier couronne guitare piano tambour ' +
  'lunettes chapeau chaussure parapluie montre téléphone ordinateur clavier souris écran lampe bougie ' +
  'pizza hamburger gâteau glace café baguette fromage croissant œuf carotte champignon ' +
  'montagne volcan plage île arc-en-ciel nuage pluie neige éclair tornade cascade désert ' +
  'serpent girafe éléphant lion tigre pingouin tortue escargot araignée papillon abeille requin baleine ' +
  'fantôme sorcière vampire zombie pirate ninja chevalier princesse astronaute clown ' +
  'ballon manette dé échecs cerf-volant toboggan balançoire tente feu-de-camp boussole carte trésor ' +
  'clé cadenas porte fenêtre escalier pont phare moulin tour-eiffel pyramide igloo ' +
  'cœur sourire œil main pied nez oreille dent squelette cerveau ' +
  'ciseaux crayon livre lettre enveloppe cadeau sapin bonhomme-de-neige citrouille masque ' +
  'microphone casque appareil-photo télévision radio horloge sablier aimant ampoule batterie').split(' ')
  .map(w => w.replace(/-/g, ' '));
const DRAW_TIME = 80;
const DRAW_COLORS = ['#111111', '#ffffff', '#ef4444', '#f97316', '#facc15', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#8b5a2b', '#9ca3af'];

const DrawGame = {
  name: 'Dessine et devine',
  create(m) {
    return {
      kind: 'draw', gid: m.gid, owner: m.from, players: m.players.slice(), scores: Object.fromEntries(m.players.map(p => [p, 0])),
      turn: -1, drawer: null, phase: 'wait', mask: '', word: null, choices: null, endsAt: 0, strokes: [], guessed: [], feed: [],
      over: false, color: '#111111', size: 6,
    };
  },
  snapshot(g) {
    return { gid: g.gid, owner: g.owner, players: g.players, scores: g.scores, turn: g.turn, drawer: g.drawer, phase: g.phase, mask: g.mask,
      left: Math.max(0, (g.endsAt - Date.now()) / 1000), strokes: g.strokes.slice(-400), guessed: g.guessed, feed: g.feed.slice(-30), over: g.over };
  },
  restore(s) {
    const g = DrawGame.create({ gid: s.gid, from: s.owner, players: s.players });
    Object.assign(g, { scores: s.scores, turn: s.turn, drawer: s.drawer, phase: s.phase, mask: s.mask, strokes: s.strokes || [], guessed: s.guessed || [], feed: s.feed || [], over: s.over });
    g.endsAt = Date.now() + (s.left || 0) * 1000;
    if (!g.players.includes(S.me.id)) { g.players.push(S.me.id); g.scores[S.me.id] = 0; }
    return g;
  },
  // L'hôte (ou le dessinateur à la fin de son tour) passe au suivant
  nextTurn(g) {
    const here = gParticipants();
    let i = g.turn;
    for (let k = 0; k < g.players.length; k++) {
      i++;
      if (i >= g.players.length) return gSend({ t: 'over' });
      if (here.includes(g.players[i])) return gSend({ t: 'turn', idx: i, drawer: g.players[i] });
    }
    gSend({ t: 'over' });
  },
  on(g, m, mine) {
    switch (m.t) {
      case 'turn':
        g.turn = m.idx; g.drawer = m.drawer; g.phase = 'choose'; g.mask = ''; g.word = null; g.strokes = []; g.guessed = [];
        g.feed.push({ sys: true, text: `${gName(m.drawer)} dessine…` });
        if (m.drawer === S.me.id) g.choices = gShuffle(DRAW_WORDS.slice()).slice(0, 3);
        clearTimeout(g.revealT);
        break;
      case 'word':
        if (m.from !== g.drawer) return;
        g.phase = 'draw'; g.mask = String(m.mask || '').slice(0, 80); g.endsAt = Date.now() + DRAW_TIME * 1000; g.hints = 0;
        break;
      case 'hint':
        if (m.from === g.drawer) g.mask = String(m.mask || '').slice(0, 80);
        break;
      case 'stroke':
        if (m.from !== g.drawer || !Array.isArray(m.pts)) return;
        g.strokes.push({ c: m.c, s: m.s, pts: m.pts.slice(0, 200), id: m.id });
        if (!mine) drawStrokeOn(document.querySelector('.draw-canvas'), g.strokes[g.strokes.length - 1]);
        return; // pas de re-rendu à chaque trait
      case 'clear':
        if (m.from === g.drawer) g.strokes = [];
        break;
      case 'guess': {
        const text = String(m.text || '').slice(0, 60);
        if (!text || m.from === g.drawer || g.guessed.includes(m.from) || g.phase !== 'draw') return;
        // Le dessinateur est le seul à connaître le mot : c'est lui qui juge
        if (g.drawer === S.me.id && g.word) {
          const a = gNorm(text), w = gNorm(g.word);
          if (a === w) {
            const rank = g.guessed.length;
            gSend({ t: 'correct', uid: m.from, pts: Math.max(30, 100 - 15 * rank), dpts: 20 });
            return;
          }
          if (gLev(a, w) === 1) gSend({ t: 'close', uid: m.from });
        }
        g.feed.push({ uid: m.from, text });
        break;
      }
      case 'correct':
        if (m.from !== g.drawer || g.guessed.includes(m.uid)) return;
        g.guessed.push(m.uid);
        g.scores[m.uid] = (g.scores[m.uid] || 0) + (m.pts | 0);
        g.scores[g.drawer] = (g.scores[g.drawer] || 0) + (m.dpts | 0);
        g.feed.push({ ok: true, text: `${gName(m.uid)} a trouvé ! (+${m.pts | 0})` });
        if (m.uid === S.me.id) Sounds && Sounds.play && Sounds.play('join');
        if (g.drawer === S.me.id) {
          const guessers = gParticipants().filter(u => u !== g.drawer && g.players.includes(u));
          if (guessers.every(u => g.guessed.includes(u))) DrawGame.reveal(g);
        }
        break;
      case 'close':
        if (m.uid === S.me.id) toast('Presque !', 'info', 1500);
        return;
      case 'reveal':
        if (m.from !== g.drawer && m.from !== g.owner) return;
        g.phase = 'reveal';
        g.feed.push({ sys: true, text: m.word ? `Le mot était « ${m.word} »` : `${gName(g.drawer)} est parti` });
        g.revealWord = m.word || '';
        if (mine) g.revealT = setTimeout(() => DrawGame.nextTurn(g), 4000);
        break;
      case 'over':
        g.phase = 'over'; g.over = true;
        break;
    }
  },
  reveal(g) {
    if (g.phase !== 'draw') return;
    gSend({ t: 'reveal', word: g.word });
  },
  tick(g, here) {
    if (g.phase === 'wait' && g.owner === S.me.id && !g.started) { g.started = true; DrawGame.nextTurn(g); }
    // le dessinateur gère son chrono et les indices
    if (g.drawer === S.me.id && g.phase === 'draw') {
      const left = (g.endsAt - Date.now()) / 1000;
      if (left <= 0) DrawGame.reveal(g);
      else if ((left < DRAW_TIME * 0.5 && g.hints < 1) || (left < DRAW_TIME * 0.25 && g.hints < 2)) {
        g.hints++;
        gSend({ t: 'hint', mask: gHint(g.word, g.mask) });
      }
    }
    // le dessinateur a quitté le salon : l'hôte passe au suivant
    if (g.owner === S.me.id && g.drawer && !here.includes(g.drawer) && (g.phase === 'draw' || g.phase === 'choose')) {
      g.phase = 'reveal';
      gSend({ t: 'reveal', word: null });
    }
    const t = document.querySelector('.draw-timer');
    if (t && g.phase === 'draw') t.textContent = Math.max(0, Math.ceil((g.endsAt - Date.now()) / 1000)) + ' s';
  },
  view(g) {
    const me = S.me.id;
    const drawing = g.drawer === me && g.phase === 'draw';
    const canvas = h('canvas', { class: 'draw-canvas' + (drawing ? ' can-draw' : ''), width: 800, height: 560 });
    requestAnimationFrame(() => { for (const s of g.strokes) drawStrokeOn(canvas, s); });
    if (drawing) bindDrawing(canvas, g);
    let top;
    if (g.phase === 'choose') {
      top = g.drawer === me
        ? h('div', { class: 'draw-choose' }, h('strong', null, 'Choisis un mot à dessiner :'),
          (g.choices || []).map(w => h('button', { class: 'btn', onclick: () => { g.word = w; gSend({ t: 'word', mask: gMask(w) }); } }, w)))
        : h('div', { class: 'draw-choose' }, `${gName(g.drawer)} choisit un mot…`);
    } else if (g.phase === 'draw') {
      top = h('div', { class: 'draw-top' },
        h('span', { class: 'draw-timer' }, Math.ceil((g.endsAt - Date.now()) / 1000) + ' s'),
        h('span', { class: 'draw-mask' }, g.drawer === me ? g.word : g.mask),
        h('span', { class: 'muted small' }, g.drawer === me ? 'À toi de dessiner !' : `${gName(g.drawer)} dessine`));
    } else if (g.phase === 'reveal') {
      top = h('div', { class: 'draw-top' }, h('span', { class: 'draw-mask' }, g.revealWord || '—'));
    } else if (g.phase === 'over') {
      top = h('div', { class: 'draw-top' }, h('strong', null, 'Partie terminée !'));
    } else top = h('div', { class: 'draw-top' }, 'Préparation…');

    const tools = drawing ? h('div', { class: 'draw-tools' },
      DRAW_COLORS.map(c => h('button', { class: 'draw-color' + (g.color === c ? ' on' : ''), style: { background: c }, title: c, onclick: () => { g.color = c; renderGameArea(); } })),
      [3, 6, 12, 24].map(s => h('button', { class: 'draw-size' + (g.size === s ? ' on' : ''), onclick: () => { g.size = s; renderGameArea(); } }, h('i', { style: { width: s + 'px', height: s + 'px' } }))),
      h('button', { class: 'btn small ghost', onclick: () => gSend({ t: 'clear' }) }, icon('trash', 14), 'Effacer')) : null;

    const input = h('input', { class: 'draw-input', placeholder: g.drawer === me ? 'Tu dessines !' : g.guessed.includes(me) ? 'Trouvé ! Attends les autres…' : 'Ta réponse…', maxlength: 60, disabled: g.drawer === me || g.guessed.includes(me) || g.phase !== 'draw' });
    input.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || !input.value.trim()) return;
      gSend({ t: 'guess', text: input.value.trim() });
      input.value = '';
    });
    const feed = h('div', { class: 'draw-feed' }, g.feed.slice(-40).map(f => h('div', { class: f.sys ? 'sys' : f.ok ? 'ok' : '' }, f.uid ? h('b', null, gName(f.uid) + ' ') : null, f.text)));
    requestAnimationFrame(() => { feed.scrollTop = feed.scrollHeight; });
    return h('div', { class: 'draw-game' },
      h('div', { class: 'draw-main' }, top, h('div', { class: 'draw-board' }, canvas), tools),
      h('div', { class: 'draw-side' }, gScoreList(g), feed, input));
  },
};
// Masque : une case par lettre (« _ » cachée, espace = espace), sans séparateur
function gMask(w) { return [...w].map(c => (c === ' ' ? ' ' : '_')).join(''); }
function gHint(word, mask) {
  const chars = [...word], m = [...mask];
  const hidden = chars.map((c, i) => (c !== ' ' && m[i] === '_' ? i : -1)).filter(i => i >= 0);
  if (hidden.length <= 2) return mask; // on laisse toujours deviner un peu
  const pick = hidden[Math.floor(Math.random() * hidden.length)];
  return chars.map((c, i) => (c === ' ' ? ' ' : i === pick || m[i] !== '_' ? c : '_')).join('');
}
function gLev(a, b) {
  if (Math.abs(a.length - b.length) > 1) return 2;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
function drawStrokeOn(canvas, s) {
  if (!canvas || !s || !s.pts || !s.pts.length) return;
  const ctx = canvas.getContext('2d');
  ctx.strokeStyle = /^#[0-9a-f]{6}$/i.test(s.c) ? s.c : '#111111';
  ctx.lineWidth = Math.max(1, Math.min(40, +s.s || 6));
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  const W = canvas.width, H = canvas.height;
  s.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * W, y * H) : ctx.moveTo(x * W, y * H)));
  if (s.pts.length === 1) ctx.lineTo(s.pts[0][0] * W + 0.1, s.pts[0][1] * H);
  ctx.stroke();
}
function bindDrawing(canvas, g) {
  let cur = null, last = null, timer = null;
  const pos = e => { const r = canvas.getBoundingClientRect(); return [+((e.clientX - r.left) / r.width).toFixed(4), +((e.clientY - r.top) / r.height).toFixed(4)]; };
  // On envoie le trait par petits morceaux (10 par seconde) pour que les autres le voient se dessiner
  const flush = () => {
    if (!cur || cur.pts.length < 2) return;
    const part = { t: 'stroke', c: cur.c, s: cur.s, pts: cur.pts.slice(), id: cur.id };
    cur.pts = [cur.pts[cur.pts.length - 1]];
    gSend(part);
  };
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    cur = { c: g.color, s: g.size, pts: [pos(e)], id: gId() };
    last = cur.pts[0];
    drawStrokeOn(canvas, { c: cur.c, s: cur.s, pts: [last] });
    timer = setInterval(flush, 100);
  });
  canvas.addEventListener('pointermove', e => {
    if (!cur) return;
    const p = pos(e);
    drawStrokeOn(canvas, { c: cur.c, s: cur.s, pts: [last, p] });
    cur.pts.push(p); last = p;
  });
  const up = () => { if (!cur) return; flush(); if (cur.pts.length === 1 && cur.pts[0] === last) gSend({ t: 'stroke', c: cur.c, s: cur.s, pts: [last], id: cur.id }); cur = null; clearInterval(timer); };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
}

/* =====================================================================
 *  Quiz
 * ===================================================================== */
const QUIZ = [
  ['Quelle est la capitale de l’Australie ?', ['Sydney', 'Canberra', 'Melbourne', 'Perth'], 1],
  ['Combien de côtés a un hexagone ?', ['5', '6', '7', '8'], 1],
  ['Quelle planète est la plus proche du Soleil ?', ['Vénus', 'Mars', 'Mercure', 'Terre'], 2],
  ['Quel est le plus grand océan du monde ?', ['Atlantique', 'Indien', 'Arctique', 'Pacifique'], 3],
  ['Combien de joueurs une équipe de football a-t-elle sur le terrain ?', ['9', '10', '11', '12'], 2],
  ['Quel gaz les plantes absorbent-elles pour la photosynthèse ?', ['Oxygène', 'Dioxyde de carbone', 'Azote', 'Hélium'], 1],
  ['Qui a peint la Joconde ?', ['Michel-Ange', 'Raphaël', 'Léonard de Vinci', 'Botticelli'], 2],
  ['Quel est le symbole chimique de l’or ?', ['Or', 'Ag', 'Au', 'Go'], 2],
  ['En quelle année l’homme a-t-il marché sur la Lune pour la première fois ?', ['1965', '1969', '1972', '1959'], 1],
  ['Combien de minutes y a-t-il dans une journée ?', ['1 440', '1 240', '2 400', '1 000'], 0],
  ['Quel est le plus long fleuve de France ?', ['La Seine', 'Le Rhône', 'La Garonne', 'La Loire'], 3],
  ['Quel animal est le plus grand mammifère du monde ?', ['L’éléphant d’Afrique', 'La baleine bleue', 'La girafe', 'Le cachalot'], 1],
  ['Dans quel pays se trouve le Machu Picchu ?', ['Mexique', 'Chili', 'Pérou', 'Bolivie'], 2],
  ['Combien de cordes a une guitare classique ?', ['4', '5', '6', '7'], 2],
  ['Quelle est la langue la plus parlée au Brésil ?', ['Espagnol', 'Portugais', 'Brésilien', 'Anglais'], 1],
  ['Quel est le résultat de 7 × 8 ?', ['54', '56', '58', '64'], 1],
  ['Quelle est la capitale du Canada ?', ['Toronto', 'Montréal', 'Ottawa', 'Vancouver'], 2],
  ['Combien de pattes a une araignée ?', ['6', '8', '10', '12'], 1],
  ['Quel métal est liquide à température ambiante ?', ['Le plomb', 'Le mercure', 'L’étain', 'Le zinc'], 1],
  ['Quelle est la plus haute montagne du monde ?', ['Le K2', 'Le mont Blanc', 'L’Everest', 'Le Kilimandjaro'], 2],
  ['Dans quelle ville se trouve le Colisée ?', ['Athènes', 'Rome', 'Naples', 'Istanbul'], 1],
  ['Combien de continents compte-t-on habituellement ?', ['5', '6', '7', '8'], 2],
  ['Quelle couleur obtient-on en mélangeant du bleu et du jaune ?', ['Vert', 'Violet', 'Orange', 'Marron'], 0],
  ['Quel est l’organe qui pompe le sang dans le corps ?', ['Le foie', 'Les poumons', 'Le cœur', 'Les reins'], 2],
  ['Quelle est la monnaie du Japon ?', ['Le yuan', 'Le won', 'Le yen', 'Le baht'], 2],
  ['Combien d’os compte le squelette d’un adulte (environ) ?', ['106', '206', '306', '406'], 1],
  ['Quel instrument a 88 touches ?', ['L’orgue', 'Le piano', 'L’accordéon', 'Le clavecin'], 1],
  ['Quelle est la capitale de l’Espagne ?', ['Barcelone', 'Séville', 'Madrid', 'Valence'], 2],
  ['Quel est le point d’ébullition de l’eau au niveau de la mer ?', ['90 °C', '100 °C', '110 °C', '120 °C'], 1],
  ['Qui a écrit « Les Misérables » ?', ['Émile Zola', 'Victor Hugo', 'Alexandre Dumas', 'Gustave Flaubert'], 1],
  ['Quel pays a la forme d’une botte ?', ['La Grèce', 'Le Portugal', 'L’Italie', 'La Croatie'], 2],
  ['Combien y a-t-il de jours dans une année bissextile ?', ['364', '365', '366', '367'], 2],
  ['Quel est l’animal national de l’Australie souvent représenté ?', ['Le koala', 'Le kangourou', 'L’émeu', 'L’ornithorynque'], 1],
  ['Quelle est la plus petite planète du système solaire ?', ['Mars', 'Mercure', 'Vénus', 'Pluton'], 1],
  ['Dans quel sport utilise-t-on un volant ?', ['Le tennis', 'Le squash', 'Le badminton', 'Le ping-pong'], 2],
  ['Combien de secondes y a-t-il dans une heure ?', ['360', '3 600', '6 000', '36 000'], 1],
  ['Quel est l’élément chimique de symbole O ?', ['L’or', 'L’osmium', 'L’oxygène', 'L’azote'], 2],
  ['Quelle est la capitale de l’Allemagne ?', ['Munich', 'Berlin', 'Hambourg', 'Francfort'], 1],
  ['Combien de pièces chaque joueur a-t-il au début d’une partie d’échecs ?', ['12', '14', '16', '18'], 2],
  ['Quel océan borde la côte ouest de la France ?', ['L’océan Atlantique', 'L’océan Indien', 'L’océan Pacifique', 'L’océan Arctique'], 0],
];
const QUIZ_TIME = 15;
const QUIZ_COUNT = 10;
const QUIZ_LETTERS = ['A', 'B', 'C', 'D'];

const QuizGame = {
  name: 'Quiz',
  create(m) {
    return { kind: 'quiz', gid: m.gid, owner: m.from, scores: {}, n: 0, total: QUIZ_COUNT, q: null, phase: 'wait', answers: {}, myPick: null, result: null, over: false, order: m.order || null };
  },
  snapshot(g) { return { gid: g.gid, owner: g.owner, scores: g.scores, n: g.n, total: g.total, q: g.q, phase: g.phase, left: Math.max(0, (g.endsAt - Date.now()) / 1000), result: g.result, over: g.over }; },
  restore(s) { const g = QuizGame.create({ gid: s.gid, from: s.owner }); Object.assign(g, s); g.endsAt = Date.now() + (s.left || 0) * 1000; return g; },
  ask(g) {
    if (g.n >= g.total) return gSend({ t: 'over' });
    const [text, opts] = QUIZ[g.order[g.n]];
    gSend({ t: 'q', n: g.n + 1, text, opts });
  },
  on(g, m, mine) {
    if (m.t === 'q') {
      if (m.from !== g.owner) return;
      g.n = m.n; g.q = { text: String(m.text).slice(0, 200), opts: (m.opts || []).slice(0, 4).map(o => String(o).slice(0, 80)) };
      g.phase = 'ask'; g.answers = {}; g.myPick = null; g.result = null; g.endsAt = Date.now() + QUIZ_TIME * 1000;
    } else if (m.t === 'ans') {
      if (g.phase !== 'ask' || g.answers[m.from] || m.n !== g.n) return;
      g.answers[m.from] = { c: m.c | 0, at: Date.now() };
      if (g.owner === S.me.id && gParticipants().every(u => g.answers[u])) QuizGame.close(g);
    } else if (m.t === 'res') {
      if (m.from !== g.owner) return;
      g.phase = 'res'; g.result = { correct: m.correct | 0, picks: m.picks || {}, gained: m.gained || {} };
      for (const [u, p] of Object.entries(m.gained || {})) g.scores[u] = (g.scores[u] || 0) + (p | 0);
      if (mine) setTimeout(() => QuizGame.ask(g), 3500);
    } else if (m.t === 'over') {
      g.phase = 'over'; g.over = true;
    }
  },
  close(g) {
    if (g.phase !== 'ask' || g.closing === g.n) return;
    g.closing = g.n;
    const correct = QUIZ[g.order[g.n - 1]][2];
    const start = g.endsAt - QUIZ_TIME * 1000;
    const gained = {}, picks = {};
    for (const [u, a] of Object.entries(g.answers)) {
      picks[u] = a.c;
      if (a.c === correct) gained[u] = 50 + Math.round(50 * Math.max(0, 1 - (a.at - start) / (QUIZ_TIME * 1000)));
    }
    gSend({ t: 'res', correct, picks, gained });
  },
  tick(g) {
    if (g.owner === S.me.id) {
      if (g.phase === 'wait' && !g.started) { g.started = true; g.order = gShuffle([...QUIZ.keys()]).slice(0, g.total); QuizGame.ask(g); }
      if (g.phase === 'ask' && Date.now() > g.endsAt) QuizGame.close(g);
    }
    const t = document.querySelector('.quiz-timer');
    if (t && g.phase === 'ask') { const left = Math.max(0, (g.endsAt - Date.now()) / 1000); t.style.width = (100 * left / QUIZ_TIME) + '%'; }
  },
  view(g) {
    const me = S.me.id;
    let body;
    if (g.phase === 'wait') body = h('div', { class: 'quiz-wait' }, 'Le quiz commence…');
    else if (g.phase === 'over') body = h('div', { class: 'quiz-over' }, h('h2', null, 'Fin du quiz !'), gPodium(g));
    else {
      const res = g.phase === 'res' ? g.result : null;
      body = h('div', { class: 'quiz-q' },
        h('div', { class: 'quiz-n' }, `Question ${g.n} / ${g.total}`),
        h('div', { class: 'quiz-bar' }, h('div', { class: 'quiz-timer', style: { width: res ? '0%' : (100 * Math.max(0, (g.endsAt - Date.now()) / 1000) / QUIZ_TIME) + '%' } })),
        h('h2', null, g.q.text),
        h('div', { class: 'quiz-opts' }, g.q.opts.map((o, i) => {
          const pickers = res ? Object.entries(res.picks).filter(([, c]) => c === i).map(([u]) => u) : [];
          return h('button', {
            class: 'quiz-opt' + (g.myPick === i ? ' picked' : '') + (res && i === res.correct ? ' right' : '') + (res && g.myPick === i && i !== res.correct ? ' wrong' : ''),
            disabled: g.myPick != null || !!res,
            onclick: () => { g.myPick = i; gSend({ t: 'ans', n: g.n, c: i }); },
          }, h('b', null, QUIZ_LETTERS[i]), h('span', null, o), pickers.length ? h('small', null, pickers.map(gName).join(', ')) : null);
        })),
        res ? h('div', { class: 'quiz-gain' }, res.gained[me] ? `+${res.gained[me]} points !` : g.myPick == null ? 'Pas de réponse' : 'Raté !') : null);
    }
    return h('div', { class: 'quiz-game' }, h('div', { class: 'quiz-main' }, body), h('div', { class: 'quiz-side' }, gScoreList(g)));
  },
};

/* =====================================================================
 *  Échecs (règles complètes : roque, prise en passant, promotion, pat)
 * ===================================================================== */
const CH = {
  start() {
    const b = 'rnbqkbnrpppppppp' + '.'.repeat(32) + 'PPPPPPPPRNBQKBNR';
    return { b: [...b].map(c => (c === '.' ? '' : c)), turn: 'w', castle: 'KQkq', ep: -1, half: 0 };
  },
  white: p => p && p === p.toUpperCase(),
  colorOf: p => (!p ? null : p === p.toUpperCase() ? 'w' : 'b'),
  attacked(b, sq, by) {
    const r = sq >> 3, c = sq & 7;
    const at = (rr, cc) => (rr >= 0 && rr < 8 && cc >= 0 && cc < 8 ? b[rr * 8 + cc] : null);
    const is = (p, t) => p && CH.colorOf(p) === by && p.toLowerCase() === t;
    const dir = by === 'w' ? 1 : -1; // un pion blanc attaque vers le haut (rang plus petit)
    if (is(at(r + dir, c - 1), 'p') || is(at(r + dir, c + 1), 'p')) return true;
    for (const [dr, dc] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]) if (is(at(r + dr, c + dc), 'n')) return true;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if ((dr || dc) && is(at(r + dr, c + dc), 'k')) return true;
    for (const [dr, dc, t] of [[1, 0, 'r'], [-1, 0, 'r'], [0, 1, 'r'], [0, -1, 'r'], [1, 1, 'b'], [1, -1, 'b'], [-1, 1, 'b'], [-1, -1, 'b']]) {
      let rr = r + dr, cc = c + dc;
      while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
        const p = b[rr * 8 + cc];
        if (p) { if (CH.colorOf(p) === by && (p.toLowerCase() === t || p.toLowerCase() === 'q')) return true; break; }
        rr += dr; cc += dc;
      }
    }
    return false;
  },
  pseudo(st) {
    const { b, turn } = st, out = [];
    const mine = p => p && CH.colorOf(p) === turn;
    const enemy = p => p && CH.colorOf(p) !== turn;
    for (let sq = 0; sq < 64; sq++) {
      const p = b[sq];
      if (!mine(p)) continue;
      const r = sq >> 3, c = sq & 7, t = p.toLowerCase();
      const add = (to, extra) => out.push({ from: sq, to, ...extra });
      if (t === 'p') {
        const d = turn === 'w' ? -1 : 1, start = turn === 'w' ? 6 : 1, last = turn === 'w' ? 0 : 7;
        const one = sq + 8 * d;
        const push = (to, extra = {}) => ((to >> 3) === last ? ['q', 'r', 'b', 'n'].forEach(pr => add(to, { ...extra, promo: pr })) : add(to, extra));
        if (r + d >= 0 && r + d < 8 && !b[one]) {
          push(one);
          if (r === start && !b[one + 8 * d]) add(one + 8 * d, { double: true });
        }
        for (const dc of [-1, 1]) {
          const cc = c + dc;
          if (cc < 0 || cc > 7 || r + d < 0 || r + d > 7) continue;
          const to = (r + d) * 8 + cc;
          if (enemy(b[to])) push(to);
          else if (to === st.ep) add(to, { enpassant: true });
        }
      } else if (t === 'n' || t === 'k') {
        const steps = t === 'n' ? [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
        for (const [dr, dc] of steps) {
          const rr = r + dr, cc = c + dc;
          if (rr < 0 || rr > 7 || cc < 0 || cc > 7) continue;
          const to = rr * 8 + cc;
          if (!mine(b[to])) add(to);
        }
        if (t === 'k') {
          const by = turn === 'w' ? 'b' : 'w', row = turn === 'w' ? 56 : 0;
          const [K, Q] = turn === 'w' ? ['K', 'Q'] : ['k', 'q'];
          if (sq === row + 4 && !CH.attacked(b, sq, by)) {
            if (st.castle.includes(K) && !b[row + 5] && !b[row + 6] && !CH.attacked(b, row + 5, by) && !CH.attacked(b, row + 6, by)) add(row + 6, { castle: 'K' });
            if (st.castle.includes(Q) && !b[row + 3] && !b[row + 2] && !b[row + 1] && !CH.attacked(b, row + 3, by) && !CH.attacked(b, row + 2, by)) add(row + 2, { castle: 'Q' });
          }
        }
      } else {
        const dirs = t === 'r' ? [[1, 0], [-1, 0], [0, 1], [0, -1]] : t === 'b' ? [[1, 1], [1, -1], [-1, 1], [-1, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
        for (const [dr, dc] of dirs) {
          let rr = r + dr, cc = c + dc;
          while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
            const to = rr * 8 + cc;
            if (mine(b[to])) break;
            add(to);
            if (b[to]) break;
            rr += dr; cc += dc;
          }
        }
      }
    }
    return out;
  },
  apply(st, mv) {
    const b = st.b.slice();
    const p = b[mv.from];
    const captured = b[mv.to] || (mv.enpassant ? b[mv.to + (st.turn === 'w' ? 8 : -8)] : '');
    b[mv.to] = mv.promo ? (st.turn === 'w' ? mv.promo.toUpperCase() : mv.promo) : p;
    b[mv.from] = '';
    if (mv.enpassant) b[mv.to + (st.turn === 'w' ? 8 : -8)] = '';
    if (mv.castle) {
      const row = st.turn === 'w' ? 56 : 0;
      if (mv.castle === 'K') { b[row + 5] = b[row + 7]; b[row + 7] = ''; } else { b[row + 3] = b[row]; b[row] = ''; }
    }
    let castle = st.castle;
    const drop = s => { castle = castle.replace(s, ''); };
    if (p === 'K') { drop('K'); drop('Q'); }
    if (p === 'k') { drop('k'); drop('q'); }
    for (const [sq, s] of [[63, 'K'], [56, 'Q'], [7, 'k'], [0, 'q']]) if (mv.from === sq || mv.to === sq) drop(s);
    return {
      b, turn: st.turn === 'w' ? 'b' : 'w', castle,
      ep: mv.double ? (mv.from + mv.to) / 2 : -1,
      half: p.toLowerCase() === 'p' || captured ? 0 : st.half + 1,
      captured,
    };
  },
  legal(st) {
    return CH.pseudo(st).filter(mv => {
      const n = CH.apply(st, mv);
      const king = n.b.indexOf(st.turn === 'w' ? 'K' : 'k');
      return !CH.attacked(n.b, king, n.turn);
    });
  },
  inCheck(st) { const k = st.b.indexOf(st.turn === 'w' ? 'K' : 'k'); return CH.attacked(st.b, k, st.turn === 'w' ? 'b' : 'w'); },
  status(st) {
    const moves = CH.legal(st);
    if (!moves.length) return CH.inCheck(st) ? 'mat' : 'pat';
    if (st.half >= 100) return 'cinquante';
    const rest = st.b.filter(p => p && p.toLowerCase() !== 'k').map(p => p.toLowerCase());
    if (!rest.length || (rest.length === 1 && (rest[0] === 'b' || rest[0] === 'n'))) return 'materiel';
    return null;
  },
  sq: s => 'abcdefgh'[s & 7] + (8 - (s >> 3)),
};
const PIECE = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙', k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };

const ChessGame = {
  name: 'Échecs',
  create(m) {
    return { kind: 'chess', gid: m.gid, owner: m.from, w: m.white, bl: m.black, st: CH.start(), moves: [], sel: null, over: false, result: null, lastMove: null, caps: { w: [], b: [] } };
  },
  snapshot(g) { return { gid: g.gid, owner: g.owner, white: g.w, black: g.bl, moves: g.moves, result: g.result }; },
  restore(s) {
    const g = ChessGame.create({ gid: s.gid, from: s.owner, white: s.white, black: s.black });
    for (const mv of s.moves || []) ChessGame.play(g, mv);
    if (s.result) { g.over = true; g.result = s.result; }
    return g;
  },
  play(g, mv) {
    const legal = CH.legal(g.st).find(x => x.from === mv.from && x.to === mv.to && (x.promo || null) === (mv.promo || null));
    if (!legal) return false;
    const mover = g.st.turn;
    const next = CH.apply(g.st, legal);
    if (next.captured) g.caps[mover].push(next.captured);
    g.st = next;
    g.moves.push({ from: mv.from, to: mv.to, promo: mv.promo || null });
    g.lastMove = legal;
    const s = CH.status(g.st);
    if (s) {
      g.over = true;
      g.result = s === 'mat' ? { winner: mover === 'w' ? g.w : g.bl, why: 'Échec et mat' } : { winner: null, why: { pat: 'Pat', cinquante: 'Règle des 50 coups', materiel: 'Matériel insuffisant' }[s] };
    }
    return true;
  },
  on(g, m) {
    if (m.t === 'move') {
      if (g.over || m.n !== g.moves.length) return;
      const turnPlayer = g.st.turn === 'w' ? g.w : g.bl;
      if (m.from !== turnPlayer) return;
      ChessGame.play(g, { from: m.f | 0, to: m.to | 0, promo: m.promo || null });
      if (g.lastMove && m.from !== S.me.id && Sounds && Sounds.play) Sounds.play('message');
    } else if (m.t === 'resign') {
      if (g.over || (m.from !== g.w && m.from !== g.bl)) return;
      g.over = true;
      g.result = { winner: m.from === g.w ? g.bl : g.w, why: `${gName(m.from)} abandonne` };
    }
  },
  view(g) {
    const me = S.me.id;
    const myColor = me === g.w ? 'w' : me === g.bl ? 'b' : null;
    const flip = myColor === 'b';
    const legal = g.over || g.st.turn !== myColor ? [] : CH.legal(g.st);
    const targets = g.sel != null ? legal.filter(m => m.from === g.sel) : [];
    const check = CH.inCheck(g.st) ? g.st.b.indexOf(g.st.turn === 'w' ? 'K' : 'k') : -1;
    const board = h('div', { class: 'chess-board' + (flip ? ' flip' : '') });
    for (let i = 0; i < 64; i++) {
      const sq = flip ? 63 - i : i;
      const p = g.st.b[sq];
      const dark = ((sq >> 3) + (sq & 7)) % 2 === 1;
      const tgt = targets.find(m => m.to === sq);
      const cell = h('button', {
        class: 'chess-sq' + (dark ? ' dark' : '') + (g.sel === sq ? ' sel' : '') + (tgt ? (p ? ' cap' : ' dot') : '')
          + (g.lastMove && (g.lastMove.from === sq || g.lastMove.to === sq) ? ' last' : '') + (sq === check ? ' check' : ''),
        onclick: () => {
          if (tgt) {
            let promo = null;
            if (tgt.promo) promo = 'q'; // dame par défaut (clic droit : cavalier)
            gSend({ t: 'move', n: g.moves.length, f: g.sel, to: sq, promo });
            g.sel = null;
            return;
          }
          g.sel = p && CH.colorOf(p) === myColor && legal.some(m => m.from === sq) ? sq : null;
          renderGameArea();
        },
        oncontextmenu: e => {
          if (!tgt || !tgt.promo) return;
          e.preventDefault();
          gSend({ t: 'move', n: g.moves.length, f: g.sel, to: sq, promo: 'n' });
          g.sel = null;
        },
      }, p ? h('span', { class: 'chess-p ' + (CH.white(p) ? 'w' : 'b') }, PIECE[p]) : null,
      (sq & 7) === (flip ? 7 : 0) ? h('i', { class: 'chess-rank' }, String(8 - (sq >> 3))) : null,
      (sq >> 3) === (flip ? 0 : 7) ? h('i', { class: 'chess-file' }, 'abcdefgh'[sq & 7]) : null);
      board.append(cell);
    }
    const player = (uid, color) => h('div', { class: 'chess-player' + (g.st.turn === color && !g.over ? ' turn' : '') },
      avatarEl ? avatarEl(uid, 28) : null, h('strong', null, gName(uid)), h('span', { class: 'muted small' }, color === 'w' ? 'Blancs' : 'Noirs'),
      h('span', { class: 'chess-caps' }, g.caps[color].map(c => PIECE[c]).join('')));
    const top = flip ? player(g.w, 'w') : player(g.bl, 'b');
    const bottom = flip ? player(g.bl, 'b') : player(g.w, 'w');
    let status = '';
    if (g.over) status = g.result.winner ? `${g.result.why} — ${gName(g.result.winner)} gagne !` : `${g.result.why} — partie nulle`;
    else if (myColor) status = g.st.turn === myColor ? (check >= 0 ? 'Échec ! À toi de jouer' : 'À toi de jouer') : `${gName(g.st.turn === 'w' ? g.w : g.bl)} réfléchit…`;
    else status = `Tu regardes la partie · aux ${g.st.turn === 'w' ? 'blancs' : 'noirs'}`;
    const list = [];
    for (let i = 0; i < g.moves.length; i += 2) {
      const a = g.moves[i], b = g.moves[i + 1];
      list.push(h('div', null, h('span', { class: 'muted' }, (i / 2 + 1) + '.'), ' ', CH.sq(a.from) + '→' + CH.sq(a.to), b ? '   ' + CH.sq(b.from) + '→' + CH.sq(b.to) : ''));
    }
    const moves = h('div', { class: 'chess-moves' }, list);
    requestAnimationFrame(() => { moves.scrollTop = moves.scrollHeight; });
    return h('div', { class: 'chess-game' },
      h('div', { class: 'chess-main' }, top, board, bottom),
      h('div', { class: 'chess-side' },
        h('div', { class: 'chess-status' + (g.over ? ' over' : '') }, status),
        moves,
        myColor && !g.over ? h('button', { class: 'btn small ghost', onclick: () => { if (confirm('Abandonner la partie ?')) gSend({ t: 'resign' }); } }, 'Abandonner') : null,
        myColor && !g.over ? h('p', { class: 'muted small' }, 'Promotion : clic = dame, clic droit = cavalier.') : null));
  },
};

const GAME_KINDS = { draw: DrawGame, quiz: QuizGame, chess: ChessGame };

/* =====================================================================
 *  Interface commune
 * ===================================================================== */
function gScoreList(g) {
  const ids = [...new Set([...Object.keys(g.scores), ...gParticipants()])];
  ids.sort((a, b) => (g.scores[b] || 0) - (g.scores[a] || 0));
  return h('div', { class: 'g-scores' }, ids.map((u, i) => h('div', { class: 'g-score' + (u === g.drawer ? ' drawer' : '') + (g.guessed && g.guessed.includes(u) ? ' found' : '') },
    h('span', { class: 'g-rank' }, String(i + 1)), avatarEl ? avatarEl(u, 24) : null, h('span', { class: 'ellipsis' }, gName(u)),
    u === g.drawer ? icon('edit', 14) : null, h('b', null, String(g.scores[u] || 0)))));
}
function gPodium(g) {
  const ids = Object.keys(g.scores).sort((a, b) => g.scores[b] - g.scores[a]).slice(0, 3);
  return h('div', { class: 'g-podium' }, ids.map((u, i) => h('div', { class: 'g-pod p' + (i + 1) }, avatarEl ? avatarEl(u, i ? 40 : 56) : null, h('strong', null, gName(u)), h('span', null, `${g.scores[u]} pts`), h('div', { class: 'g-step' }, ['🥇', '🥈', '🥉'][i]))));
}

/* Le choix du jeu (bouton manette du salon) */
function openGamePicker(anchor) {
  const people = gParticipants();
  const others = people.filter(u => u !== S.me.id);
  const start = (kind, extra = {}) => {
    popoverClose && popoverClose();
    gSend({ t: 'start', gid: gId(), kind, players: gShuffle(people.slice()), ...extra });
  };
  const card = (emoji, title, desc, onclick, disabled, why) => h('button', { class: 'g-pick', onclick, disabled },
    h('span', { class: 'g-emoji' }, emoji), h('span', null, h('strong', null, title), h('small', null, disabled ? why : desc)));
  const chessRow = others.length
    ? h('div', { class: 'g-chess-opp' }, h('small', { class: 'muted' }, 'Échecs contre :'),
      others.map(u => h('button', { class: 'btn small', onclick: () => start('chess', { white: S.me.id, black: u }) }, gName(u))))
    : null;
  const cur = GS.cur;
  openPopover(anchor, h('div', { class: 'menu g-menu' },
    h('strong', null, 'Mini-jeux du salon'),
    cur && !cur.over ? h('p', { class: 'muted small' }, `Une partie de ${GAME_KINDS[cur.kind].name} est en cours.`) : null,
    card('🎨', 'Dessine et devine', 'Chacun son tour dessine, les autres devinent', () => start('draw'), others.length < 1, 'Il faut être au moins 2'),
    card('❓', 'Quiz', `${QUIZ_COUNT} questions, le plus rapide gagne`, () => start('quiz'), false),
    card('♟️', 'Échecs', 'Un contre un, les autres regardent', null, others.length < 1, 'Il faut être au moins 2'),
    chessRow), { side: 'top' });
}

/* Zone de jeu dans la scène vocale */
function renderGameArea() {
  const stage = document.querySelector('.stage');
  if (!stage) return;
  let area = stage.querySelector('.game-area');
  const g = GS.cur;
  if (!g || GS.panelHidden) {
    area && area.remove();
    stage.classList.remove('gaming');
    renderStageControls && renderStageControls();
    return;
  }
  if (!area) { area = h('div', { class: 'game-area' }); stage.prepend(area); }
  // On garde ce qui est en train d'être tapé (réponse du dessin) pendant le re-rendu
  const typing = area.querySelector('.draw-input');
  const keep = typing ? { value: typing.value, focus: document.activeElement === typing } : null;
  stage.classList.add('gaming');
  const owner = g.owner === S.me.id;
  area.replaceChildren(
    h('div', { class: 'game-head' },
      h('strong', null, GAME_KINDS[g.kind].name),
      h('span', { class: 'muted small' }, `lancé par ${gName(g.owner)}`),
      h('span', { class: 'grow' }),
      owner || g.over ? h('button', { class: 'btn small ghost', onclick: () => (owner ? gSend({ t: 'end' }) : (GS.cur = null, renderGameArea())) }, icon('x', 14), owner ? 'Terminer la partie' : 'Fermer')
        : h('button', { class: 'btn small ghost', onclick: () => { GS.panelHidden = true; renderGameArea(); } }, 'Masquer')),
    GAME_KINDS[g.kind].view(g));
  const input = area.querySelector('.draw-input');
  if (keep && input && !input.disabled) { input.value = keep.value; if (keep.focus) input.focus(); }
  renderStageControls && renderStageControls();
}

/* Bouton manette de la barre du salon */
function gameStageButton() {
  const g = GS.cur;
  const b = h('button', {
    class: 'round-btn' + (g && !GS.panelHidden ? ' active' : ''),
    disabled: !S.voice || S.voice.connecting,
    onclick: e => {
      if (g && GS.panelHidden) { GS.panelHidden = false; renderGameArea(); return; }
      openGamePicker(e.currentTarget);
    },
  }, h('span', { class: 'g-pad' }, '🎮'));
  return tip(b, g && GS.panelHidden ? 'Revenir à la partie' : 'Mini-jeux');
}

/* =====================================================================
 *  Barre « Ensemble » : ce que font les gens du salon dans les autres
 *  logiciels Ednid (Spot-On, Ednid Anime…) avec « Écouter avec » /
 *  « Regarder avec » en un clic.
 * ===================================================================== */
function stageActivityBar() {
  if (!S.voice || S.voice.connecting || typeof launcherApps !== 'function') return null;
  const items = [];
  for (const uid of gParticipants()) {
    if (uid === S.me.id) continue;
    for (const a of launcherApps(uid)) {
      if (!a.joinable) continue;
      items.push(h('div', { class: 'together-item' },
        avatarEl ? avatarEl(uid, 22) : null,
        h('span', { class: 'ellipsis' }, h('b', null, gName(uid)), ' ', a.details || a.name),
        h('button', { class: 'btn small green', onclick: () => joinFriendApp(uid, a.id) }, (a.join && a.join.label) || 'Rejoindre')));
    }
  }
  return items.length ? h('div', { class: 'stage-together' }, items) : null;
}
