// =====================================================================
//  Midcord — fonction Edge « midcord-livekit »
//
//  Donne un jeton LiveKit Cloud (relais vocal) à un membre qui rejoint un
//  salon vocal de serveur, après avoir vérifié avec SA session Supabase :
//    · qu'il voit ce salon (règles d'accès de la base),
//    · qu'il a la permission « Se connecter au vocal »,
//    · qu'il n'est pas exclu temporairement.
//  La clé secrète LiveKit reste ici : elle n'est jamais dans l'appli.
//
//  Déploiement : Supabase → Edge Functions → Deploy a new function → Via
//  Editor, nom « midcord-livekit », colle ce fichier, déploie (laisse « Enforce
//  JWT verification » coché). Puis Edge Functions → Secrets, ajoute :
//    LIVEKIT_URL         wss://ton-projet.livekit.cloud
//    LIVEKIT_API_KEY     (LiveKit Cloud → Settings → API keys)
//    LIVEKIT_API_SECRET  (idem)
// =====================================================================

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON = Deno.env.get('SUPABASE_ANON_KEY')!;
const LK_URL = Deno.env.get('LIVEKIT_URL') ?? '';
const LK_KEY = Deno.env.get('LIVEKIT_API_KEY') ?? '';
const LK_SECRET = Deno.env.get('LIVEKIT_API_SECRET') ?? '';

const CONNECT = 4096; // permission « Se connecter au vocal »
const TOKEN_HOURS = 6;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const b64url = (data: Uint8Array | string) => {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
};

// Jeton d'accès LiveKit : un JWT signé HS256 avec la clé secrète du projet
async function livekitToken(identity: string, name: string, room: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload = {
    iss: LK_KEY,
    sub: identity,
    name,
    nbf: now - 10,
    exp: now + TOKEN_HOURS * 3600,
    video: { room, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: false },
  };
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(LK_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(unsigned)));
  return `${unsigned}.${b64url(sig)}`;
}

// Appel à la base AVEC la session de l'utilisateur (les règles d'accès s'appliquent)
async function asUser(auth: string, path: string, body?: unknown) {
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: auth, apikey: ANON, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${path} : ${res.status}`);
  return res.json();
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST seulement' }, 405);
  if (!LK_URL || !LK_KEY || !LK_SECRET) return json({ error: 'LiveKit n’est pas configuré (secrets LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET).' }, 503);
  const auth = req.headers.get('Authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return json({ error: 'Non connecté' }, 401);

  let room = '';
  try { room = String((await req.json()).room ?? ''); } catch { /* corps vide */ }
  const m = /^ch-([0-9a-f-]{36})$/i.exec(room);
  if (!m) return json({ error: 'Salon invalide' }, 400);
  const channelId = m[1].toLowerCase();

  try {
    const user = await asUser(auth, '/auth/v1/user');
    if (!user?.id) return json({ error: 'Session invalide' }, 401);
    // Le salon n'est renvoyé que si l'utilisateur peut le voir
    const rows = await asUser(auth, `/rest/v1/channels?id=eq.${channelId}&select=server_id,kind`);
    const ch = rows?.[0];
    if (!ch || ch.kind !== 'voice') return json({ error: 'Salon vocal introuvable' }, 403);
    const [canConnect, timedOut] = await Promise.all([
      asUser(auth, '/rest/v1/rpc/has_perm', { sid: ch.server_id, perm: CONNECT }),
      asUser(auth, '/rest/v1/rpc/is_timed_out', { sid: ch.server_id }).catch(() => false),
    ]);
    if (canConnect !== true) return json({ error: 'Pas la permission de rejoindre le vocal' }, 403);
    if (timedOut === true) return json({ error: 'Exclu temporairement' }, 403);
    const name = String(user.user_metadata?.username ?? user.email ?? 'membre').slice(0, 64);
    const token = await livekitToken(user.id, name, `midcord-${room}`);
    return json({ url: LK_URL, token });
  } catch (err) {
    console.error(err);
    return json({ error: 'Vérification impossible' }, 500);
  }
});
