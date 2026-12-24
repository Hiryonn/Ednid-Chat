'use strict';
// Midcord sur téléphone : la liste (serveurs, salons, messages privés) puis la conversation par-dessus,
// actions d'un message en le tenant appuyé, touche Retour d'Android.
(() => {
  const small = matchMedia('(max-width: 760px)');
  const body = document.body.classList;
  const content = (on) => body.toggle('m-contenu', on);
  const goPage = window.go;
  const openServerPage = window.openServer;
  let started = false; // l'application s'ouvre sur la liste
  let quiet = 0; // moment du dernier changement de page

  const hideMembers = () => { S.showMembers = false; };
  window.go = (view) => {
    quiet = Date.now();
    hideMembers();
    goPage(view);
    if (started) content(view.kind !== 'server' || !!view.channelId);
    started = true;
  };
  // Un serveur ouvre la liste de ses salons, sans marquer le dernier salon comme lu
  window.openServer = (id) => {
    if (!small.matches) { openServerPage(id); return; }
    window.go({ kind: 'server', serverId: id, channelId: null });
    loadMembers(id).then(() => { if (typeof maybeOnboarding === 'function') maybeOnboarding(id); });
  };
  // Le bouton des messages privés mène à la liste des conversations
  document.addEventListener('click', (e) => {
    if (small.matches && e.target.closest('#rail .server-icon.home')) setTimeout(() => content(false), 0);
  }, true);

  const toList = () => {
    const v = S.view;
    hideMembers();
    // Plus rien n'est « ouvert » : les nouveaux messages comptent comme non lus
    if (v.kind === 'server') goPage({ kind: 'server', serverId: v.serverId, channelId: null });
    else goPage({ kind: 'home', tab: 'online' });
    content(false);
  };

  const shell = window.renderShell;
  window.renderShell = () => {
    shell();
    const b = document.createElement('button');
    b.className = 'm-retour';
    b.setAttribute('aria-label', 'Retour');
    b.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>';
    b.addEventListener('click', () => window.ednidRetour());
    document.querySelector('.shell').append(b);
  };

  // Le clavier ne s'ouvre pas tout seul en arrivant sur une page
  for (const type of [HTMLTextAreaElement, HTMLInputElement]) {
    const focus = type.prototype.focus;
    type.prototype.focus = function (...a) { if (Date.now() - quiet > 400) focus.apply(this, a); };
  }

  // Écrire : la touche Entrée va à la ligne, un bouton envoie
  document.addEventListener('keydown', (e) => {
    if (e.isTrusted && e.key === 'Enter' && e.target.closest('.composer-box') && !document.querySelector('.composer .ac-pop')) e.stopImmediatePropagation();
  }, true);
  const composer = window.buildComposer;
  window.buildComposer = (key, placeholder) => {
    const el = composer(key, placeholder.replace(/^Envoyer un message (dans|à) /, 'Message $1 '));
    const ta = el.querySelector('textarea');
    const send = document.createElement('button');
    send.className = 'icon-btn m-envoyer';
    send.setAttribute('aria-label', 'Envoyer');
    send.innerHTML = '<svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor"><path d="M3 20.500l18.500-8.500L3 3.500l2.300 7L14 12l-8.700 1.500z"/></svg>';
    send.addEventListener('pointerdown', (e) => e.preventDefault()); // le clavier reste ouvert
    send.addEventListener('click', () => ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    el.querySelector('.composer-box').append(send);
    return el;
  };

  // Tenir un message appuyé : ses actions
  const release = () => { for (const m of document.querySelectorAll('.msg.m-actif')) m.classList.remove('m-actif'); };
  document.addEventListener('contextmenu', (e) => {
    const m = e.target.closest('.msg');
    if (!m || e.target.closest('[data-user], a, img, video, .msg-actions') || !m.querySelector('.msg-actions')) return;
    e.preventDefault();
    release();
    for (const b of m.querySelectorAll('.msg-actions button')) b.dataset.nom = (b.dataset.tip || '').replace(/ \(.*\)$/, '');
    m.classList.add('m-actif');
    if (navigator.vibrate) navigator.vibrate(15);
  });
  document.addEventListener('click', (e) => {
    if (document.querySelector('.msg.m-actif')) {
      if (e.target.closest('.m-actif .msg-actions button')) setTimeout(release, 0);
      else { e.stopPropagation(); e.preventDefault(); release(); }
      return;
    }
    // Toucher à côté du panneau des membres le ferme
    const side = document.getElementById('members');
    if (small.matches && side && !side.classList.contains('hidden') && e.target.closest('.shell') && !e.target.closest('#members, .main-head')) {
      e.stopPropagation();
      e.preventDefault();
      closeSide();
    }
  }, true);
  const closeSide = () => {
    S.showMembers = false;
    S.search = null;
    const input = document.querySelector('.search-input');
    if (input) { input.value = ''; input.blur(); }
    renderMembers();
  };
  // Tenir appuyé ouvre un menu : pas de déplacement au doigt
  document.addEventListener('dragstart', (e) => { e.preventDefault(); e.stopImmediatePropagation(); }, true);

  // Glisser vers la droite revient à la liste
  let start = null;
  document.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    start = body.contains('m-contenu') && t.clientX < 40 && !document.querySelector('.overlay, .popover') ? [t.clientX, t.clientY] : null;
  }, { passive: true });
  document.addEventListener('touchend', (e) => {
    if (!start) return;
    const t = e.changedTouches[0];
    if (t.clientX - start[0] > 90 && Math.abs(t.clientY - start[1]) < 60) window.ednidRetour();
    start = null;
  });

  window.ednidRetour = () => {
    if (typeof S === 'undefined' || !S.me) return false;
    if (typeof popoverClose === 'function' && popoverClose) { popoverClose(); return true; }
    const overlays = document.querySelectorAll('.overlay');
    if (overlays.length) {
      const x = overlays[overlays.length - 1].querySelector('.modal-x');
      if (x) x.click();
      else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return true;
    }
    if (document.querySelector('.msg.m-actif')) { release(); return true; }
    const side = document.getElementById('members');
    if (side && !side.classList.contains('hidden')) { closeSide(); return true; }
    if (!body.contains('m-contenu')) {
      if (S.view.kind === 'server') { goPage({ kind: 'home', tab: 'online' }); return true; }
      return false;
    }
    // Un fil ou une publication revient à son salon
    if (S.view.kind === 'server' && S.view.postId) { window.go({ kind: 'server', serverId: S.view.serverId, channelId: S.view.channelId }); return true; }
    toList();
    return true;
  };
})();
