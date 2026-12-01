// =====================================================================
//  Midcord — fonction Edge « midcord-webhook »
//
//  Reçoit les webhooks de GitHub (push, release, issues, pull request,
//  étoiles…) ou au format Discord ({ content, username, avatar_url, embeds })
//  et les poste dans le salon Midcord du webhook.
//
//  Adresse à donner à GitHub (ou à un outil compatible Discord) :
//    https://<ton-projet>.supabase.co/functions/v1/midcord-webhook?token=<JETON>
//  Le jeton se copie dans Midcord : Paramètres du serveur → Webhooks et bots.
//
//  Déploiement : Supabase → Edge Functions → Deploy a new function →
//  nom « midcord-webhook », colle ce fichier, puis décoche « Enforce JWT
//  verification » (GitHub n'envoie pas de clé). Rien d'autre à configurer :
//  SUPABASE_URL et SUPABASE_ANON_KEY sont fournis automatiquement.
// =====================================================================

const URL_BASE = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;

type Embed = {
  title?: string; url?: string; description?: string; color?: number;
  author?: { name: string; url?: string; icon_url?: string };
  fields?: { name: string; value: string; inline?: boolean }[];
  footer?: { text: string }; thumbnail?: { url: string }; image?: { url: string };
};
type Out = { content?: string; username?: string; avatar_url?: string; embeds?: Embed[] };

const GITHUB_AVATAR = 'https://github.githubassets.com/images/modules/logos_page/GitHub-Mark.png';
const cut = (s: string | null | undefined, n: number) => {
  const t = String(s ?? '');
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};

function fromGitHub(event: string, p: any): Out | null {
  const repo = p.repository?.full_name ?? '';
  const who = p.sender ? { name: p.sender.login, url: p.sender.html_url, icon_url: p.sender.avatar_url } : undefined;
  const base = { username: 'GitHub', avatar_url: GITHUB_AVATAR };
  switch (event) {
    case 'ping':
      return { ...base, content: `✅ Webhook GitHub relié à **${repo || 'ce dépôt'}**.` };
    case 'push': {
      const branch = String(p.ref ?? '').replace('refs/heads/', '');
      const commits: any[] = p.commits ?? [];
      if (!commits.length) return null;
      return { ...base, embeds: [{
        author: who, color: 0x7c5cff, url: p.compare,
        title: `[${repo}:${branch}] ${commits.length} nouveau${commits.length > 1 ? 'x' : ''} commit${commits.length > 1 ? 's' : ''}`,
        description: commits.slice(0, 8).map(c => `[\`${c.id.slice(0, 7)}\`](${c.url}) ${cut(c.message.split('\n')[0], 80)} — ${c.author?.name ?? ''}`).join('\n'),
      }] };
    }
    case 'release': {
      if (p.action !== 'published') return null;
      const r = p.release;
      return { ...base, embeds: [{
        author: who, color: 0x23a55a, url: r.html_url,
        title: `🚀 ${repo} — nouvelle version ${r.tag_name}${r.name && r.name !== r.tag_name ? ` : ${r.name}` : ''}`,
        description: cut(r.body, 1500),
        fields: (r.assets ?? []).slice(0, 3).map((a: any) => ({ name: a.name, value: `[Télécharger](${a.browser_download_url}) · ${Math.round(a.size / 1048576)} Mo`, inline: true })),
      }] };
    }
    case 'issues': {
      if (!['opened', 'closed', 'reopened'].includes(p.action)) return null;
      const i = p.issue;
      const verb = { opened: 'Nouveau ticket', closed: 'Ticket fermé', reopened: 'Ticket rouvert' }[p.action as string];
      return { ...base, embeds: [{ author: who, color: p.action === 'closed' ? 0x858694 : 0xf0b232, url: i.html_url,
        title: `[${repo}] ${verb} #${i.number} : ${cut(i.title, 120)}`, description: p.action === 'opened' ? cut(i.body, 600) : undefined }] };
    }
    case 'pull_request': {
      if (!['opened', 'closed', 'reopened'].includes(p.action)) return null;
      const pr = p.pull_request;
      const verb = p.action === 'closed' ? (pr.merged ? 'Pull request fusionnée' : 'Pull request fermée') : p.action === 'opened' ? 'Nouvelle pull request' : 'Pull request rouverte';
      return { ...base, embeds: [{ author: who, color: pr.merged ? 0x9a80ff : 0x23a55a, url: pr.html_url,
        title: `[${repo}] ${verb} #${pr.number} : ${cut(pr.title, 120)}`, description: p.action === 'opened' ? cut(pr.body, 600) : undefined }] };
    }
    case 'issue_comment': {
      if (p.action !== 'created') return null;
      return { ...base, embeds: [{ author: who, color: 0x5865f2, url: p.comment.html_url,
        title: `[${repo}] Commentaire sur #${p.issue.number} : ${cut(p.issue.title, 100)}`, description: cut(p.comment.body, 600) }] };
    }
    case 'star':
      return p.action === 'created' ? { ...base, content: `⭐ **${p.sender?.login}** a mis une étoile à **${repo}** (${p.repository?.stargazers_count ?? '?'} au total).` } : null;
    case 'fork':
      return { ...base, content: `🍴 **${p.sender?.login}** a copié **${repo}** (fork).` };
    case 'workflow_run': {
      if (p.action !== 'completed') return null;
      const w = p.workflow_run;
      const ok = w.conclusion === 'success';
      return { ...base, embeds: [{ color: ok ? 0x23a55a : 0xf0464a, url: w.html_url,
        title: `${ok ? '✅' : '❌'} [${repo}] ${w.name} : ${ok ? 'réussi' : w.conclusion}`, description: `Branche ${w.head_branch} · ${cut(w.display_title, 120)}` }] };
    }
    default:
      return null; // évènement ignoré
  }
}

Deno.serve(async req => {
  if (req.method !== 'POST') return new Response('Midcord webhook : envoie une requête POST.', { status: 405 });
  const token = new URL(req.url).searchParams.get('token') ?? '';
  if (!/^[0-9a-f]{20,80}$/.test(token)) return new Response('Jeton manquant ou invalide (?token=…)', { status: 401 });
  let body: any;
  try { body = await req.json(); } catch { return new Response('JSON attendu', { status: 400 }); }

  const ghEvent = req.headers.get('x-github-event');
  const out: Out | null = ghEvent ? fromGitHub(ghEvent, body) : {
    content: body.content, username: body.username, avatar_url: body.avatar_url, embeds: body.embeds,
  };
  if (!out) return new Response('Ignoré', { status: 202 });

  const r = await fetch(`${URL_BASE}/rest/v1/rpc/webhook_post`, {
    method: 'POST',
    headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, content: cut(out.content ?? '', 4000), username: out.username ?? null, avatar_url: out.avatar_url ?? null, embeds: out.embeds ?? null }),
  });
  if (!r.ok) return new Response(await r.text(), { status: r.status === 400 ? 400 : 502 });
  return new Response('OK', { status: 200 });
});
