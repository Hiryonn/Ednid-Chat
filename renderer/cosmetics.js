'use strict';
/* =====================================================================
 *  Midcord 1.6 — cosmétiques : nameplates (fond décoré derrière le pseudo)
 *  et cadres d'avatar « collection 2 ». Tout est dessiné en SVG ici :
 *  aucun fichier à héberger, net à toutes les tailles.
 * ===================================================================== */

const svgUri = (w, hgt, body, par = 'xMaxYMid slice') =>
  `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${w} ${hgt}' preserveAspectRatio='${par}'>${body}</svg>`)}")`;

/* Petit générateur pseudo-aléatoire : les dessins restent identiques à chaque affichage */
function seeded(seed) {
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const rep = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
const lin = (id, stops, x2 = 1, y2 = 0) => `<linearGradient id='${id}' x1='0' y1='0' x2='${x2}' y2='${y2}'>${stops.map(([o, c, a = 1]) => `<stop offset='${o}' stop-color='${c}' stop-opacity='${a}'/>`).join('')}</linearGradient>`;
const flower = (x, y, r, c = '#ffc2dc', core = '#ff7fb0') => rep(5, i => {
  const a = i / 5 * Math.PI * 2;
  return `<circle cx='${(x + Math.cos(a) * r * .9).toFixed(1)}' cy='${(y + Math.sin(a) * r * .9).toFixed(1)}' r='${(r * .75).toFixed(1)}' fill='${c}'/>`;
}) + `<circle cx='${x}' cy='${y}' r='${(r * .45).toFixed(1)}' fill='${core}'/>`;

/* ------------------------------ Nameplates ---------------------------- */
const W = 240, H = 48;
const NAMEPLATES = {
  /* ---- Collection 1 ---- */
  sakura: { label: 'Sakura', set: 1, svg: () => {
    const r = seeded(7);
    return `<defs>${lin('g', [[0, '#2b1748'], [1, '#7a2f68']])}</defs><rect width='${W}' height='${H}' fill='url(#g)'/>
      <path d='M240 4 C210 10 196 18 170 16 M205 12 C196 24 188 30 176 34 M222 8 C226 22 222 32 214 42' stroke='#3a1d2c' stroke-width='3' fill='none' stroke-linecap='round'/>
      ${[[172, 16, 5], [186, 12, 4.5], [178, 33, 5], [196, 25, 4], [214, 40, 5], [226, 20, 4.5], [204, 9, 4]].map(([x, y, s]) => flower(x, y, s)).join('')}
      ${rep(14, () => `<ellipse cx='${(90 + r() * 150).toFixed(1)}' cy='${(r() * H).toFixed(1)}' rx='2.2' ry='1.3' fill='#ffd0e4' opacity='${(.4 + r() * .5).toFixed(2)}' transform='rotate(${(r() * 180).toFixed(0)} ${(90 + r() * 150).toFixed(1)} ${(r() * H).toFixed(1)})'/>`)}`;
  } },
  ocean: { label: 'Océan', set: 1, svg: () => `<defs>${lin('g', [[0, '#04263f'], [1, '#0a6f93']], 0, 1)}</defs><rect width='${W}' height='${H}' fill='url(#g)'/>
      <path d='M0 30 Q30 22 60 30 T120 30 T180 30 T240 30 V48 H0Z' fill='#0e86a8' opacity='.55'/>
      <path d='M0 36 Q30 29 60 36 T120 36 T180 36 T240 36 V48 H0Z' fill='#13a3c2' opacity='.6'/>
      <path d='M0 42 Q30 36 60 42 T120 42 T180 42 T240 42 V48 H0Z' fill='#5fd3e6' opacity='.55'/>
      ${rep(9, i => `<circle cx='${130 + i * 12}' cy='${8 + (i * 7) % 16}' r='1' fill='#e8fbff' opacity='.7'/>`)}` },
  aurore: { label: 'Aurore boréale', set: 1, svg: () => `<defs><filter id='b'><feGaussianBlur stdDeviation='4'/></filter>${lin('a', [[0, '#3dffb0', 0], [.5, '#3dffb0'], [1, '#9b5cff']])}</defs>
      <rect width='${W}' height='${H}' fill='#061626'/>
      <path d='M90 40 C130 0 170 46 240 6' stroke='url(#a)' stroke-width='12' fill='none' filter='url(#b)' opacity='.9'/>
      <path d='M120 46 C160 14 190 40 240 20' stroke='url(#a)' stroke-width='7' fill='none' filter='url(#b)' opacity='.7'/>
      ${rep(12, i => `<circle cx='${100 + (i * 37) % 140}' cy='${4 + (i * 13) % 40}' r='.8' fill='#fff' opacity='.8'/>`)}` },
  galaxie: { label: 'Galaxie', set: 1, svg: () => {
    const r = seeded(21);
    return `<defs><filter id='b'><feGaussianBlur stdDeviation='6'/></filter>${lin('g', [[0, '#0a0620'], [1, '#26104a']])}</defs>
      <rect width='${W}' height='${H}' fill='url(#g)'/>
      <ellipse cx='190' cy='24' rx='50' ry='14' fill='#ff4fd8' opacity='.35' filter='url(#b)' transform='rotate(-15 190 24)'/>
      <ellipse cx='205' cy='20' rx='30' ry='9' fill='#4fb4ff' opacity='.4' filter='url(#b)'/>
      ${rep(40, () => `<circle cx='${(60 + r() * 180).toFixed(1)}' cy='${(r() * H).toFixed(1)}' r='${(r() * 1.1 + .3).toFixed(2)}' fill='#fff' opacity='${(.3 + r() * .7).toFixed(2)}'/>`)}
      <path d='M214 10 l1.5 4 4 1.5 -4 1.5 -1.5 4 -1.5 -4 -4 -1.5 4 -1.5z' fill='#fff'/>`;
  } },
  foret: { label: 'Forêt de nuit', set: 1, svg: () => {
    const tree = (x, s, c) => `<path d='M${x} ${48 - s * 2.2} L${x + s * .55} ${48} L${x - s * .55} ${48}Z' fill='${c}'/>`;
    return `<defs>${lin('g', [[0, '#0b1f2e'], [1, '#1d4a3c']], 0, 1)}</defs><rect width='${W}' height='${H}' fill='url(#g)'/>
      <circle cx='212' cy='13' r='7' fill='#f3f0d0'/><circle cx='216' cy='11' r='6.5' fill='#122a33'/>
      ${[130, 150, 168, 190, 208, 226, 240].map((x, i) => tree(x, 14 + (i * 5) % 9, '#16352f')).join('')}
      ${[140, 160, 180, 200, 220, 236].map((x, i) => tree(x, 10 + (i * 3) % 7, '#0d2420')).join('')}`;
  } },
  crepuscule: { label: 'Crépuscule', set: 1, svg: () => `<defs>${lin('g', [[0, '#3a1c71'], [.55, '#d76d77'], [1, '#ffaf7b']], 0, 1)}</defs>
      <rect width='${W}' height='${H}' fill='url(#g)'/><circle cx='196' cy='34' r='13' fill='#ffd36b' opacity='.95'/>
      <path d='M90 48 L130 30 L150 38 L178 24 L206 40 L226 30 L240 36 V48Z' fill='#2c1640' opacity='.85'/>
      <path d='M110 48 L150 38 L180 44 L210 36 L240 44 V48Z' fill='#1b0d2a'/>` },
  synthwave: { label: 'Synthwave', set: 1, svg: () => `<defs>${lin('g', [[0, '#14002b'], [.6, '#4a0a5c'], [1, '#ff2e88']], 0, 1)}${lin('s', [[0, '#ffe45e'], [1, '#ff2e88']], 0, 1)}</defs>
      <rect width='${W}' height='${H}' fill='url(#g)'/>
      <circle cx='196' cy='26' r='14' fill='url(#s)'/>${[24, 28, 32, 36].map(y => `<rect x='180' y='${y}' width='32' height='1.6' fill='#4a0a5c'/>`).join('')}
      <rect x='100' y='34' width='140' height='14' fill='#14002b'/>
      ${rep(8, i => `<line x1='${100 + i * 20}' y1='34' x2='${60 + i * 32}' y2='48' stroke='#ff2e88' stroke-width='.7'/>`)}
      ${[36, 39, 43].map(y => `<line x1='100' y1='${y}' x2='240' y2='${y}' stroke='#ff2e88' stroke-width='.6'/>`).join('')}` },
  bonbons: { label: 'Bonbons', set: 1, svg: () => {
    const r = seeded(3); const cs = ['#ff8fc7', '#8fd6ff', '#ffe28f', '#b59bff', '#8fffc4'];
    return `<defs>${lin('g', [[0, '#3b2346'], [1, '#ffd6ea']])}</defs><rect width='${W}' height='${H}' fill='url(#g)'/>
      ${rep(18, i => { const x = 110 + r() * 130, y = r() * H, c = cs[i % 5]; return `<circle cx='${x.toFixed(1)}' cy='${y.toFixed(1)}' r='${(2 + r() * 3).toFixed(1)}' fill='${c}' opacity='.85'/>`; })}
      <g transform='translate(206 24) rotate(-20)'><rect x='-8' y='-4' width='16' height='8' rx='4' fill='#ff6fae'/><path d='M-8 0 l-6 -5 v10z M8 0 l6 -5 v10z' fill='#ffa8cf'/></g>`;
  } },

  /* ---- Collection 2 (animées) ---- */
  pluie: { label: 'Pluie néon', set: 2, svg: () => {
    const r = seeded(11);
    return `<defs>${lin('g', [[0, '#090a1f'], [1, '#1b1240']], 0, 1)}</defs><rect width='${W}' height='${H}' fill='url(#g)'/>
      ${[[120, 22], [138, 30], [152, 16], [170, 26], [186, 12], [204, 24], [220, 18]].map(([x, hh]) => `<rect x='${x}' y='${48 - hh}' width='14' height='${hh}' fill='#120c2c'/>` + rep(3, j => `<rect x='${x + 3 + (j % 2) * 5}' y='${50 - hh + j * 5}' width='2.5' height='2' fill='${j % 2 ? '#ff4fd8' : '#4fe3ff'}' opacity='.8'/>`)).join('')}
      ${rep(26, () => { const x = 80 + r() * 160, d = (.5 + r() * .5).toFixed(2), b = (-r()).toFixed(2); return `<line x1='${x.toFixed(1)}' y1='-8' x2='${(x - 2).toFixed(1)}' y2='0' stroke='#8fe8ff' stroke-width='.8' opacity='.7'><animateTransform attributeName='transform' type='translate' from='0 0' to='-6 60' dur='${d}s' begin='${b}s' repeatCount='indefinite'/></line>`; })}`;
  } },
  lucioles: { label: 'Lucioles', set: 2, svg: () => {
    const r = seeded(5);
    return `<defs><radialGradient id='f'><stop offset='0' stop-color='#fbff9a'/><stop offset='1' stop-color='#fbff9a' stop-opacity='0'/></radialGradient>${lin('g', [[0, '#04140f'], [1, '#123a26']], 0, 1)}</defs>
      <rect width='${W}' height='${H}' fill='url(#g)'/>
      <path d='M80 48 Q120 34 160 42 T240 36 V48Z' fill='#0a2418'/>
      ${rep(16, () => { const x = 90 + r() * 150, y = 6 + r() * 36, d = (2 + r() * 3).toFixed(1); return `<circle cx='${x.toFixed(1)}' cy='${y.toFixed(1)}' r='3.5' fill='url(#f)'><animate attributeName='opacity' values='0;1;0' dur='${d}s' begin='-${(r() * 3).toFixed(1)}s' repeatCount='indefinite'/><animateTransform attributeName='transform' type='translate' values='0 0;${(r() * 8 - 4).toFixed(1)} ${(r() * 6 - 3).toFixed(1)};0 0' dur='${(4 + r() * 3).toFixed(1)}s' repeatCount='indefinite'/></circle>`; })}`;
  } },
  neige: { label: 'Neige', set: 2, svg: () => {
    const r = seeded(17);
    return `<defs>${lin('g', [[0, '#0d1b3a'], [1, '#3a5a8c']], 0, 1)}</defs><rect width='${W}' height='${H}' fill='url(#g)'/>
      <path d='M100 48 Q140 38 180 44 T240 40 V48Z' fill='#e8f2ff' opacity='.9'/>
      ${rep(30, () => { const x = 80 + r() * 160, s = (.6 + r() * 1.4).toFixed(1), d = (3 + r() * 4).toFixed(1); return `<circle cx='${x.toFixed(1)}' cy='-4' r='${s}' fill='#fff' opacity='.9'><animateTransform attributeName='transform' type='translate' values='0 0;${(r() * 10 - 5).toFixed(1)} 30;0 58' dur='${d}s' begin='-${(r() * 6).toFixed(1)}s' repeatCount='indefinite'/></circle>`; })}`;
  } },
  bulles: { label: 'Bulles', set: 2, svg: () => {
    const r = seeded(29);
    return `<defs>${lin('g', [[0, '#032a3a'], [1, '#0a7c8c']], 0, 1)}</defs><rect width='${W}' height='${H}' fill='url(#g)'/>
      ${rep(18, () => { const x = 90 + r() * 150, s = (1.5 + r() * 3.5).toFixed(1), d = (3 + r() * 4).toFixed(1); return `<circle cx='${x.toFixed(1)}' cy='54' r='${s}' fill='#bff6ff' fill-opacity='.12' stroke='#bff6ff' stroke-opacity='.75' stroke-width='.7'><animateTransform attributeName='transform' type='translate' values='0 0;3 -30;-2 -62' dur='${d}s' begin='-${(r() * 6).toFixed(1)}s' repeatCount='indefinite'/></circle>`; })}`;
  } },
  matrix: { label: 'Matrix', set: 2, svg: () => {
    const r = seeded(13); const glyphs = 'ｱｲｳｴｵｶｷｸ01ﾊﾐﾋｰ';
    return `<rect width='${W}' height='${H}' fill='#020a04'/>
      ${rep(14, i => { const x = 108 + i * 9.5, d = (1.6 + r() * 2).toFixed(1); return `<text x='${x}' y='0' font-family='monospace' font-size='7' fill='#3dff7a' opacity='.85'>${rep(8, k => `<tspan x='${x}' dy='7' fill-opacity='${(1 - k / 9).toFixed(2)}'>${glyphs[Math.floor(r() * glyphs.length)]}</tspan>`)}<animateTransform attributeName='transform' type='translate' values='0 -60;0 60' dur='${d}s' begin='-${(r() * 3).toFixed(1)}s' repeatCount='indefinite'/></text>`; })}`;
  } },
  braises: { label: 'Braises', set: 2, svg: () => {
    const r = seeded(19);
    return `<defs>${lin('g', [[0, '#1a0504'], [1, '#5c1406']], 0, 1)}<radialGradient id='e'><stop offset='0' stop-color='#ffd36b'/><stop offset='1' stop-color='#ff3d00' stop-opacity='0'/></radialGradient></defs>
      <rect width='${W}' height='${H}' fill='url(#g)'/><ellipse cx='190' cy='54' rx='70' ry='16' fill='#ff5a1f' opacity='.45'/>
      ${rep(22, () => { const x = 100 + r() * 140, d = (1.8 + r() * 2.4).toFixed(1); return `<circle cx='${x.toFixed(1)}' cy='50' r='${(1.5 + r() * 2).toFixed(1)}' fill='url(#e)'><animateTransform attributeName='transform' type='translate' values='0 0;${(r() * 12 - 6).toFixed(1)} -26;${(r() * 16 - 8).toFixed(1)} -54' dur='${d}s' begin='-${(r() * 4).toFixed(1)}s' repeatCount='indefinite'/><animate attributeName='opacity' values='1;.8;0' dur='${d}s' begin='-${(r() * 4).toFixed(1)}s' repeatCount='indefinite'/></circle>`; })}`;
  } },
  cosmos: { label: 'Cosmos', set: 2, svg: () => {
    const r = seeded(23);
    return `<defs>${lin('g', [[0, '#05031a'], [1, '#1a0d3d']])}${lin('p', [[0, '#ffb35c'], [1, '#ff4f8b']], 1, 1)}</defs><rect width='${W}' height='${H}' fill='url(#g)'/>
      ${rep(30, () => `<circle cx='${(70 + r() * 170).toFixed(1)}' cy='${(r() * H).toFixed(1)}' r='${(r() * .9 + .2).toFixed(2)}' fill='#fff'><animate attributeName='opacity' values='.2;1;.2' dur='${(2 + r() * 3).toFixed(1)}s' begin='-${(r() * 3).toFixed(1)}s' repeatCount='indefinite'/></circle>`)}
      <circle cx='200' cy='24' r='11' fill='url(#p)'/><ellipse cx='200' cy='24' rx='19' ry='4.5' fill='none' stroke='#ffd9a8' stroke-width='1.4' transform='rotate(-18 200 24)'/>
      <line x1='0' y1='0' x2='14' y2='-5' stroke='#fff' stroke-width='1' stroke-linecap='round'><animateTransform attributeName='transform' type='translate' values='250 6;110 50;110 50' keyTimes='0;.35;1' dur='5s' repeatCount='indefinite'/><animate attributeName='opacity' values='1;0;0' keyTimes='0;.35;1' dur='5s' repeatCount='indefinite'/></line>`;
  } },
  holo: { label: 'Holographique', set: 2, svg: () => `<defs><linearGradient id='h' x1='0' y1='0' x2='1' y2='1'>
      ${[['#ff9ad5', 0], ['#9ad5ff', .25], ['#c49aff', .5], ['#9affd3', .75], ['#ff9ad5', 1]].map(([c, o]) => `<stop offset='${o}' stop-color='${c}'/>`).join('')}
      <animateTransform attributeName='gradientTransform' type='translate' values='-1 0;1 0;-1 0' dur='6s' repeatCount='indefinite'/></linearGradient></defs>
      <rect width='${W}' height='${H}' fill='#241b3a'/><rect x='60' width='180' height='${H}' fill='url(#h)' opacity='.75'/>
      ${rep(6, i => `<path d='M${150 + i * 16} 6 l1.2 3 3 1.2 -3 1.2 -1.2 3 -1.2 -3 -3 -1.2 3 -1.2z' fill='#fff' transform='translate(0 ${(i * 11) % 30})'><animate attributeName='opacity' values='0;1;0' dur='${2 + i % 3}s' begin='-${i}s' repeatCount='indefinite'/></path>`)}` },
};
const npCache = new Map();
function nameplateBg(id) {
  const n = NAMEPLATES[id];
  if (!n) return null;
  if (!npCache.has(id)) npCache.set(id, svgUri(W, H, n.svg()));
  return npCache.get(id);
}
/* Ajoute le décor derrière une ligne (MP, membres, amis, panneau du bas) */
/* Nameplate d'un profil : importée (Better Midcord Studio) ou de la collection */
function nameplateBgOf(p) {
  if (!p) return null;
  if (validCustomUrl(p.custom_nameplate)) return `url("${p.custom_nameplate}")`;
  return p.nameplate ? nameplateBg(p.nameplate) : null;
}
function applyNameplate(row, uid) { return applyNameplateBgRow(row, nameplateBgOf(profile(uid))); }
function applyNameplateId(row, id) { return applyNameplateBgRow(row, id && nameplateBg(id)); }
function applyNameplateBgRow(row, bg) {
  if (!bg || settings.showNameplates === false) return row;
  row.classList.add('has-np');
  row.prepend(h('i', { class: 'np-layer', style: { backgroundImage: bg } }));
  return row;
}

/* ------------------------------ Cadres d'avatar, collection 2 --------- */
/* Le dessin déborde de 16 % autour de l'avatar : dans ce repère, l'avatar est un cercle de rayon 38 au centre */
const FRAMES_V2 = {
  'v2-chat': { label: 'Oreilles de chat', svg: () => `
      <path d='M20 32 L16 4 L42 18Z' fill='#2b2135' stroke='#ff9ad5' stroke-width='2' stroke-linejoin='round'/><path d='M22 26 L20 11 L34 19Z' fill='#ff9ad5'/>
      <path d='M80 32 L84 4 L58 18Z' fill='#2b2135' stroke='#ff9ad5' stroke-width='2' stroke-linejoin='round'/><path d='M78 26 L80 11 L66 19Z' fill='#ff9ad5'/>
      <circle cx='50' cy='50' r='40' fill='none' stroke='#ff9ad5' stroke-width='2.5'/>
      <path d='M88 70 l2 -4 2 4 -2 4z' fill='#fff'><animate attributeName='opacity' values='0;1;0' dur='2s' repeatCount='indefinite'/></path>` },
  'v2-halo': { label: 'Auréole', svg: () => `
      <defs><filter id='gl'><feGaussianBlur stdDeviation='1.5'/></filter></defs>
      <ellipse cx='50' cy='6' rx='22' ry='5' fill='none' stroke='#ffe27a' stroke-width='4' filter='url(#gl)' opacity='.9'><animate attributeName='cy' values='6;3;6' dur='3s' repeatCount='indefinite'/></ellipse>
      <ellipse cx='50' cy='6' rx='22' ry='5' fill='none' stroke='#fff6c8' stroke-width='1.6'><animate attributeName='cy' values='6;3;6' dur='3s' repeatCount='indefinite'/></ellipse>
      <circle cx='50' cy='50' r='40' fill='none' stroke='#ffe27a' stroke-width='1.5' stroke-dasharray='2 4' opacity='.8'/>` },
  'v2-lianes': { label: 'Lianes', svg: () => {
    const leaf = (a, s = 1) => { const x = 50 + Math.cos(a) * 41, y = 50 + Math.sin(a) * 41; return `<ellipse cx='${x.toFixed(1)}' cy='${y.toFixed(1)}' rx='${5 * s}' ry='${2.4 * s}' fill='#58c46a' transform='rotate(${(a * 180 / Math.PI + 60).toFixed(0)} ${x.toFixed(1)} ${y.toFixed(1)})'/>`; };
    return `<circle cx='50' cy='50' r='41' fill='none' stroke='#2f7d3c' stroke-width='3' stroke-dasharray='30 8 50 6'/>
      ${[-2.6, -2.2, -1.2, -.7, .3, 2.2, 2.7, 3.1].map((a, i) => leaf(a, i % 2 ? .8 : 1.1)).join('')}
      ${flower(18, 20, 4, '#ffe9f3', '#ffcf3d')}${flower(84, 76, 3.5, '#ffe9f3', '#ffcf3d')}`;
  } },
  'v2-cyber': { label: 'Cyber', svg: () => `
      <g fill='none' stroke='#3df5ff' stroke-width='2.5' stroke-linecap='round'>
        <g><path d='M50 8 A42 42 0 0 1 86 29'/><path d='M92 50 A42 42 0 0 1 71 86'/><path d='M50 92 A42 42 0 0 1 14 71'/><path d='M8 50 A42 42 0 0 1 29 14'/>
          <animateTransform attributeName='transform' type='rotate' from='0 50 50' to='360 50 50' dur='8s' repeatCount='indefinite'/></g>
        <g stroke='#ff3df0' stroke-width='1.2' stroke-dasharray='3 5'><circle cx='50' cy='50' r='46'/>
          <animateTransform attributeName='transform' type='rotate' from='360 50 50' to='0 50 50' dur='12s' repeatCount='indefinite'/></g>
      </g>` },
  'v2-lune': { label: 'Clair de lune', svg: () => `
      <circle cx='50' cy='50' r='40' fill='none' stroke='#c9d6ff' stroke-width='1.6'/>
      <path d='M86 6 A14 14 0 1 0 96 28 A11 11 0 1 1 86 6Z' fill='#fff1b8'/>
      ${[[12, 14, 2], [8, 60, 1.5], [26, 92, 1.8], [92, 64, 1.4]].map(([x, y, s], i) => `<path d='M${x} ${y - s * 2} l${s * .6} ${s * 1.4} ${s * 1.4} ${s * .6} -${s * 1.4} ${s * .6} -${s * .6} ${s * 1.4} -${s * .6} -${s * 1.4} -${s * 1.4} -${s * .6} ${s * 1.4} -${s * .6}z' fill='#fff'><animate attributeName='opacity' values='.2;1;.2' dur='${2 + i * .5}s' repeatCount='indefinite'/></path>`).join('')}` },
  'v2-bulles': { label: 'Bulles', svg: () => `
      <circle cx='50' cy='50' r='40' fill='none' stroke='#8fe8ff' stroke-width='1.6' opacity='.8'/>
      ${[[12, 80, 5, 3], [88, 84, 4, 4], [8, 40, 3, 3.5], [92, 30, 3.5, 5], [70, 96, 3, 4.5]].map(([x, y, s, d]) => `<circle cx='${x}' cy='${y}' r='${s}' fill='#bff6ff' fill-opacity='.15' stroke='#bff6ff' stroke-width='.8'><animate attributeName='cy' values='${y};${y - 20};${y}' dur='${d}s' repeatCount='indefinite'/></circle>`).join('')}` },
  'v2-sakura': { label: 'Branche de sakura', svg: () => `
      <circle cx='50' cy='50' r='40' fill='none' stroke='#ffc2dc' stroke-width='2.5'/>
      <path d='M2 30 C14 22 22 12 40 6 M14 22 C12 14 16 8 20 4' stroke='#4a2a3a' stroke-width='2.4' fill='none' stroke-linecap='round'/>
      ${flower(40, 6, 4.5)}${flower(20, 6, 4)}${flower(8, 26, 4.5)}${flower(28, 13, 3.4)}
      <ellipse cx='80' cy='0' rx='2.4' ry='1.4' fill='#ffd0e4'><animateTransform attributeName='transform' type='translate' values='0 0;-10 60;-6 104' dur='5s' repeatCount='indefinite'/></ellipse>` },
  'v2-orbite': { label: 'Orbite', svg: () => `
      <ellipse cx='50' cy='50' rx='47' ry='16' fill='none' stroke='#ffb35c' stroke-width='1.2' opacity='.7' transform='rotate(-25 50 50)'/>
      <circle r='5' fill='#ffb35c'><animateMotion dur='4s' repeatCount='indefinite' path='M3 50 A47 16 0 1 0 97 50 A47 16 0 1 0 3 50' rotate='0'/></circle>
      <circle cx='50' cy='50' r='40' fill='none' stroke='#ffd9a8' stroke-width='1.2' opacity='.6'/>`.replace("<circle r='5'", "<g transform='rotate(-25 50 50)'><circle r='5'").replace("rotate='0'/></circle>", "rotate='0'/></circle></g>") },
};
const frameCache = new Map();
function frameBg(id) {
  const f = FRAMES_V2[id];
  if (!f) return null;
  if (!frameCache.has(id)) frameCache.set(id, svgUri(100, 100, f.svg(), 'xMidYMid meet'));
  return frameCache.get(id);
}

/* =====================================================================
 *  Midcord 1.7 — cadres et nameplates importés (Better Midcord Studio)
 *  Le fichier .mcframe / .mcplate est vérifié, nettoyé, puis mis en ligne
 *  avec ton profil : tout le monde voit ta création sur toi.
 * ===================================================================== */
const CUSTOM_PREFIX = () => String(CFG.supabaseUrl || '').replace(/\/$/, '') + '/storage/v1/object/public/attachments/';
function validCustomUrl(u) {
  return typeof u === 'string' && u.length < 600 && !!CFG.supabaseUrl && u.startsWith(CUSTOM_PREFIX()) && !/["'()\\\s]/.test(u);
}

/* Retire tout ce qui pourrait agir ou charger quelque chose depuis Internet */
function sanitizeSvg(text) {
  const doc = new DOMParser().parseFromString(String(text), 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) throw new Error('Dessin illisible dans ce fichier.');
  const BAD = ['script', 'foreignobject', 'iframe', 'object', 'embed', 'audio', 'video', 'style', 'link', 'meta', 'a', 'handler', 'listener', 'set'];
  for (const el of [...root.querySelectorAll('*')]) {
    if (BAD.includes(el.localName.toLowerCase())) { el.remove(); continue; }
    for (const at of [...el.attributes]) {
      const n = at.name.toLowerCase(), v = at.value.trim();
      if (n.startsWith('on')) el.removeAttribute(at.name);
      else if (n === 'href' || n === 'xlink:href') {
        if (!(v.startsWith('#') || /^data:image\/(png|gif|webp|jpeg);base64,[a-z0-9+/=\s]+$/i.test(v))) el.removeAttribute(at.name);
      } else if (/url\(\s*['"]?\s*(?!#)/i.test(v)) el.removeAttribute(at.name);
      else if (n === 'style' && /@import|expression|javascript:/i.test(v)) el.removeAttribute(at.name);
    }
  }
  for (const at of [...root.attributes]) if (at.name.toLowerCase().startsWith('on')) root.removeAttribute(at.name);
  root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  return new XMLSerializer().serializeToString(root);
}

const CUSTOM_FORMATS = { frame: 'midcord-frame', plate: 'midcord-nameplate' };
/* Ouvre un fichier, le vérifie et le met en ligne. Renvoie { url, name, author } */
function importCosmetic(kind) {
  return new Promise((resolve, reject) => {
    const input = h('input', { type: 'file', accept: kind === 'frame' ? '.mcframe,application/json' : '.mcplate,application/json' });
    input.addEventListener('change', async () => {
      const f = input.files[0];
      if (!f) return resolve(null);
      try {
        if (f.size > 4 * 1024 * 1024) throw new Error('Fichier trop gros (4 Mo maximum).');
        let j;
        try { j = JSON.parse(await f.text()); } catch { throw new Error(`Ce fichier n’est pas ${kind === 'frame' ? 'un cadre' : 'une nameplate'} de Better Midcord Studio.`); }
        if (!j || j.format !== CUSTOM_FORMATS[kind]) {
          if (j && j.format === CUSTOM_FORMATS[kind === 'frame' ? 'plate' : 'frame']) throw new Error(kind === 'frame' ? 'C’est une nameplate : utilise « Importer une nameplate ».' : 'C’est un cadre : utilise « Importer un cadre ».');
          throw new Error(`Ce fichier n’est pas ${kind === 'frame' ? 'un cadre' : 'une nameplate'} de Better Midcord Studio.`);
        }
        let blob, ext;
        const m = /^data:image\/(png|gif|webp|jpeg);base64,([a-z0-9+/=]+)$/i.exec(j.image || '');
        if (m) {
          const bin = atob(m[2]);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          blob = new Blob([bytes], { type: 'image/' + m[1].toLowerCase() });
          ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
        } else if (typeof j.svg === 'string' && j.svg.includes('<svg')) {
          blob = new Blob([sanitizeSvg(j.svg)], { type: 'image/svg+xml' });
          ext = 'svg';
        } else throw new Error('Ce fichier ne contient pas de dessin.');
        if (blob.size > 2 * 1024 * 1024) throw new Error('Dessin trop lourd (2 Mo maximum).');
        const up = await uploadFile(new File([blob], `${kind === 'frame' ? 'cadre' : 'nameplate'}.${ext}`, { type: blob.type }));
        if (!validCustomUrl(up.url)) throw new Error('Envoi refusé.');
        resolve({ url: up.url, name: String(j.name || '').slice(0, 40), author: String(j.author || '').slice(0, 40) });
      } catch (ex) { reject(ex); }
    });
    input.click();
  });
}
