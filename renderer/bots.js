'use strict';
/* =====================================================================
 *  Midcord 1.5 — webhooks (GitHub, scripts, outils compatibles Discord)
 *  et bots simples du serveur (bienvenue, réponses automatiques).
 *  Tout tourne dans Supabase : rien à héberger.
 * ===================================================================== */

function webhookUrls(w) {
  const base = String(CFG.supabaseUrl || '').replace(/\/$/, '');
  return {
    edge: `${base}/functions/v1/midcord-webhook?token=${w.token}`,
    rpc: `${base}/rest/v1/rpc/webhook_post`,
  };
}
function copyText(text, msg = 'Copié.') { navigator.clipboard.writeText(text); toast(msg, 'info'); }

async function drawBotsTab(pane, sid, isCurrent) {
  const srv = serverById(sid);
  const canHooks = can(sid, P.WEBHOOKS);
  const canBot = can(sid, P.MANAGE_SERVER);
  const textChans = (S.channels.get(sid) || []).filter(c => c.kind === 'text' || c.kind === 'announcement');
  pane.replaceChildren(h('h2', null, 'Webhooks et bots'), h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
  const { data: hooks, error } = canHooks ? await sb.from('webhooks').select('*').eq('server_id', sid).order('created_at') : { data: [] };
  if (!isCurrent()) return;
  if (error) { pane.replaceChildren(h('h2', null, 'Webhooks et bots'), h('p', { class: 'muted' }, 'Relance d’abord le fichier supabase/schema.sql dans Supabase (version 1.5).')); return; }
  const redraw = () => drawBotsTab(pane, sid, isCurrent);

  /* --- Webhooks --- */
  const hookCards = (hooks || []).map(w => {
    const urls = webhookUrls(w);
    const name = h('input', { class: 'input', value: w.name, maxlength: 80 });
    const avatar = h('input', { class: 'input', value: w.avatar_url || '', placeholder: 'Image (https://…), facultatif' });
    const chan = h('select', { class: 'input' }, textChans.map(c => h('option', { value: c.id, selected: c.id === w.channel_id }, '#' + c.name)));
    const save = debounce(async () => {
      const { error: e } = await sb.from('webhooks').update({ name: name.value.trim() || w.name, avatar_url: avatar.value.trim() || null, channel_id: chan.value }).eq('id', w.id);
      if (e) toast(friendlyError(e), 'error');
    }, 500);
    [name, avatar].forEach(x => x.addEventListener('input', save));
    chan.addEventListener('change', save);
    const curl = `curl -X POST "${urls.rpc}" -H "apikey: ${CFG.supabaseAnonKey}" -H "Content-Type: application/json" -d "{\\"token\\":\\"${w.token}\\",\\"content\\":\\"Bonjour depuis un script !\\"}"`;
    return h('div', { class: 'hook-card' },
      h('div', { class: 'row' }, h('div', { class: 'bm-ico' }, icon('link', 20)), h('div', { class: 'grow stack', style: { gap: '6px' } }, name, h('div', { class: 'row' }, chan, avatar))),
      h('div', { class: 'row hook-actions' },
        h('button', { class: 'btn small', type: 'button', onclick: () => copyText(urls.edge, 'Adresse copiée : colle-la dans GitHub → Settings → Webhooks (Content type : application/json).') }, icon('copy', 14), 'Copier l’adresse (GitHub, Discord…)'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: () => copyText(curl, 'Commande copiée.') }, icon('copy', 14), 'Copier un exemple curl'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: async () => {
          const { error: e } = await sb.rpc('webhook_post', { token: w.token, content: '✅ Test du webhook « ' + w.name + ' » : tout marche !' });
          toast(e ? friendlyError(e) : 'Message de test envoyé.', e ? 'error' : 'info');
        } }, 'Tester'),
        h('div', { class: 'spacer' }),
        tip(h('button', { class: 'icon-btn', type: 'button', onclick: async () => {
          if (!(await confirmModal('Nouvelle adresse', 'L’ancienne adresse de ce webhook ne marchera plus. Continuer ?', 'Changer', true))) return;
          const { error: e } = await sb.rpc('webhook_reset', { wid: w.id });
          if (e) return toast(friendlyError(e), 'error');
          redraw();
        } }, icon('history', 16)), 'Changer l’adresse secrète'),
        tip(h('button', { class: 'icon-btn danger', type: 'button', onclick: async () => {
          if (!(await confirmModal('Supprimer le webhook', `Supprimer « ${w.name} » ?`, 'Supprimer', true))) return;
          await sb.from('webhooks').delete().eq('id', w.id);
          redraw();
        } }, icon('trash', 16)), 'Supprimer')));
  });

  /* --- Bot du serveur --- */
  const cfg = JSON.parse(JSON.stringify(srv.bot_settings || {}));
  cfg.welcome = cfg.welcome || { on: false, channel_id: textChans[0]?.id || '', text: 'Bienvenue {user} sur {server} ! 👋' };
  cfg.responses = Array.isArray(cfg.responses) ? cfg.responses : [];
  const botName = h('input', { class: 'input', value: cfg.name || 'Bot', maxlength: 40 });
  const botAvatar = h('input', { class: 'input', value: cfg.avatar || '', placeholder: 'Image du bot (https://…), facultatif' });
  const wOn = h('input', { type: 'checkbox', class: 'switch', checked: !!cfg.welcome.on });
  const wChan = h('select', { class: 'input' }, textChans.filter(c => c.kind === 'text').map(c => h('option', { value: c.id, selected: c.id === cfg.welcome.channel_id }, '#' + c.name)));
  const wText = h('textarea', { class: 'input', rows: 2, maxlength: 1000 });
  wText.value = cfg.welcome.text || '';
  const respList = h('div', { class: 'stack' });
  const drawResp = () => respList.replaceChildren(...cfg.responses.map((r, i) => h('div', { class: 'resp-row' },
    h('select', { class: 'input', onchange: e => { r.match = e.target.value; } }, [['contains', 'contient'], ['exact', 'est exactement'], ['starts', 'commence par']].map(([v, l]) => h('option', { value: v, selected: (r.match || 'contains') === v }, l))),
    h('input', { class: 'input', value: r.trigger || '', maxlength: 100, placeholder: 'ex. !regles', oninput: e => { r.trigger = e.target.value; } }),
    h('span', { class: 'muted' }, '→'),
    h('input', { class: 'input grow', value: r.reply || '', maxlength: 2000, placeholder: 'Réponse du bot', oninput: e => { r.reply = e.target.value; } }),
    tip(h('button', { class: 'icon-btn danger', type: 'button', onclick: () => { cfg.responses.splice(i, 1); drawResp(); } }, icon('x', 16)), 'Retirer'))),
  cfg.responses.length < 30 ? h('div', null, h('button', { class: 'btn ghost small', type: 'button', onclick: () => { cfg.responses.push({ trigger: '', match: 'contains', reply: '' }); drawResp(); } }, icon('plus', 14), 'Ajouter une réponse automatique')) : null);
  drawResp();
  const botErr = formError();
  const saveBot = async () => {
    cfg.name = botName.value.trim() || 'Bot';
    cfg.avatar = botAvatar.value.trim() || null;
    cfg.welcome = { on: wOn.checked, channel_id: wChan.value, text: wText.value.trim() };
    cfg.responses = cfg.responses.filter(r => (r.trigger || '').trim() && (r.reply || '').trim()).map(r => ({ trigger: r.trigger.trim(), match: r.match || 'contains', reply: r.reply.trim() }));
    const { error: e } = await sb.from('servers').update({ bot_settings: cfg }).eq('id', sid);
    if (e) { botErr.textContent = friendlyError(e); return; }
    srv.bot_settings = cfg;
    toast('Bot enregistré.', 'info');
    drawResp();
  };

  pane.replaceChildren(
    h('h2', null, 'Webhooks et bots'),
    canHooks ? [
      h('h3', { class: 'set-sub' }, icon('link', 16), ' Webhooks'),
      h('p', { class: 'muted small' }, 'Une adresse secrète qui poste dans un salon depuis l’extérieur : sorties GitHub (push, versions, tickets, pull requests), scripts, outils qui savent parler aux webhooks Discord. Les messages apparaissent avec le badge BOT. Garde l’adresse secrète : quiconque l’a peut poster.'),
      h('div', { class: 'stack' }, hookCards.length ? hookCards : h('p', { class: 'muted' }, 'Aucun webhook.')),
      h('div', null, h('button', { class: 'btn', type: 'button', disabled: (hooks || []).length >= 15 || !textChans.length, onclick: async () => {
        const { error: e } = await sb.from('webhooks').insert({ id: uuid(), server_id: sid, channel_id: textChans[0].id, name: 'Webhook ' + ((hooks || []).length + 1), created_by: S.me.id });
        if (e) return toast(friendlyError(e), 'error');
        redraw();
      } }, icon('plus', 16), 'Nouveau webhook')),
      h('details', { class: 'bm-doc' }, h('summary', null, 'Relier GitHub (une seule fois)'), h('ol', { class: 'small muted' },
        h('li', null, 'Dans Supabase → Edge Functions → « Deploy a new function », nomme-la midcord-webhook et colle le fichier supabase/functions/midcord-webhook/index.ts de Midcord. Dans ses réglages, décoche « Enforce JWT verification ».'),
        h('li', null, 'Sur GitHub, dans ton dépôt → Settings → Webhooks → Add webhook : colle l’adresse copiée ci-dessus, Content type « application/json », choisis les évènements (ou « Send me everything »).'),
        h('li', null, 'GitHub envoie un « ping » : un message ✅ arrive dans le salon.'))),
    ] : null,
    canBot ? [
      h('h3', { class: 'set-sub' }, icon('sparkles', 16), ' Bot du serveur'),
      h('p', { class: 'muted small' }, 'Un bot intégré, sans rien héberger : il souhaite la bienvenue aux nouveaux et répond tout seul à certains messages. Dans les textes : {user} (la personne), {server}, {channel}, {dé} (un nombre de 1 à 6).'),
      h('div', { class: 'row' }, botName, botAvatar),
      h('label', { class: 'toggle-row' }, h('div', null, h('strong', null, 'Message de bienvenue'), h('small', null, 'Posté quand quelqu’un rejoint le serveur.')), wOn),
      h('div', { class: 'row' }, h('span', { class: 'muted small' }, 'Dans'), wChan), wText,
      h('label', null, 'Réponses automatiques'), respList,
      botErr,
      h('div', null, h('button', { class: 'btn', type: 'button', onclick: saveBot }, 'Enregistrer le bot')),
    ] : null);
}

/* En-tête d'un message de bot ou de webhook */
function botAuthorEl(m) {
  const b = m.bot || {};
  const av = h('div', { class: 'avatar bot-avatar', style: { width: '40px', height: '40px' } },
    /^https?:\/\//.test(b.avatar || '') ? h('img', { src: b.avatar, alt: '' }) : icon('sparkles', 20));
  return { av, name: [h('span', { class: 'author bot-name' }, String(b.name || 'Bot').slice(0, 80)), h('span', { class: 'bot-tag' }, 'BOT')] };
}
