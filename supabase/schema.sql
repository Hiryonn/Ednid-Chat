-- =====================================================================
--  Midcord — base de données Supabase
--  À coller en entier dans Supabase > SQL Editor > New query, puis "Run".
--  Le script peut être relancé sans risque (mise à jour du schéma).
-- =====================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------
--  Tables
-- ----------------------------------------------------------------------

create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  username     text not null check (username ~ '^[a-zA-Z0-9_.]{2,32}$'),
  display_name text check (char_length(display_name) <= 32),
  avatar_url   text,
  status_text  text not null default '' check (char_length(status_text) <= 128),
  created_at   timestamptz not null default now()
);
create unique index if not exists profiles_username_lower on public.profiles (lower(username));

create table if not exists public.servers (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 60),
  icon_url    text,
  owner_id    uuid not null references public.profiles (id) on delete cascade,
  invite_code text not null unique default lower(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  created_at  timestamptz not null default now()
);

create table if not exists public.server_members (
  server_id uuid not null references public.servers (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (server_id, user_id)
);
create index if not exists server_members_user on public.server_members (user_id);

create table if not exists public.channels (
  id         uuid primary key default gen_random_uuid(),
  server_id  uuid not null references public.servers (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 60),
  kind       text not null default 'text' check (kind in ('text', 'voice')),
  position   int  not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists channels_server on public.channels (server_id);

create table if not exists public.dm_threads (
  id              uuid primary key default gen_random_uuid(),
  created_at      timestamptz not null default now(),
  last_message_at timestamptz not null default now()
);

create table if not exists public.dm_members (
  thread_id uuid not null references public.dm_threads (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  primary key (thread_id, user_id)
);
create index if not exists dm_members_user on public.dm_members (user_id);

create table if not exists public.messages (
  id          uuid primary key default gen_random_uuid(),
  channel_id  uuid references public.channels (id) on delete cascade,
  thread_id   uuid references public.dm_threads (id) on delete cascade,
  author_id   uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  content     text not null default '' check (char_length(content) <= 4000),
  attachments jsonb not null default '[]'::jsonb,
  reply_to    uuid references public.messages (id) on delete set null,
  edited_at   timestamptz,
  created_at  timestamptz not null default now(),
  check ((channel_id is null) <> (thread_id is null))
);
create index if not exists messages_channel on public.messages (channel_id, created_at desc);
create index if not exists messages_thread  on public.messages (thread_id, created_at desc);

create table if not exists public.friendships (
  id         uuid primary key default gen_random_uuid(),
  requester  uuid not null references public.profiles (id) on delete cascade,
  addressee  uuid not null references public.profiles (id) on delete cascade,
  status     text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  check (requester <> addressee)
);
create unique index if not exists friendships_pair
  on public.friendships (least(requester, addressee), greatest(requester, addressee));

-- ----------------------------------------------------------------------
--  Fonctions d'aide pour les règles de sécurité
--  (security definer = elles lisent les tables sans boucler sur les règles)
-- ----------------------------------------------------------------------

create or replace function public.is_server_member(sid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from server_members where server_id = sid and user_id = auth.uid());
$$;

create or replace function public.is_server_owner(sid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from servers where id = sid and owner_id = auth.uid());
$$;

create or replace function public.is_dm_member(tid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from dm_members where thread_id = tid and user_id = auth.uid());
$$;

create or replace function public.can_access_channel(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from channels c join server_members m on m.server_id = c.server_id
    where c.id = cid and m.user_id = auth.uid()
  );
$$;

create or replace function public.owns_channel_server(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from channels c join servers s on s.id = c.server_id
    where c.id = cid and s.owner_id = auth.uid()
  );
$$;

-- ----------------------------------------------------------------------
--  Fonctions appelées par l'application
-- ----------------------------------------------------------------------

create or replace function public.username_available(name text) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from profiles where lower(username) = lower(name));
$$;

create or replace function public.join_server(code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if auth.uid() is null then raise exception 'Non connecté'; end if;
  select id into sid from servers where invite_code = lower(trim(code));
  if sid is null then raise exception 'Code d''invitation invalide'; end if;
  insert into server_members (server_id, user_id) values (sid, auth.uid()) on conflict do nothing;
  return sid;
end $$;

create or replace function public.regenerate_invite(sid uuid) returns text
language plpgsql security definer set search_path = public as $$
declare code text;
begin
  if not is_server_owner(sid) then raise exception 'Réservé au propriétaire'; end if;
  code := lower(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  update servers set invite_code = code where id = sid;
  return code;
end $$;

create or replace function public.open_dm(other uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare tid uuid;
begin
  if auth.uid() is null then raise exception 'Non connecté'; end if;
  if other = auth.uid() then raise exception 'Impossible de s''écrire à soi-même'; end if;
  select a.thread_id into tid
    from dm_members a join dm_members b on a.thread_id = b.thread_id
   where a.user_id = auth.uid() and b.user_id = other
   limit 1;
  if tid is null then
    insert into dm_threads default values returning id into tid;
    insert into dm_members (thread_id, user_id) values (tid, auth.uid()), (tid, other);
  end if;
  return tid;
end $$;

grant execute on function public.username_available(text) to anon, authenticated;
grant execute on function public.join_server(text)        to authenticated;
grant execute on function public.regenerate_invite(uuid)  to authenticated;
grant execute on function public.open_dm(uuid)            to authenticated;

-- ----------------------------------------------------------------------
--  Déclencheurs
-- ----------------------------------------------------------------------

-- Crée le profil quand quelqu'un s'inscrit
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare uname text;
begin
  uname := coalesce(nullif(new.raw_user_meta_data ->> 'username', ''), 'user_' || substr(new.id::text, 1, 8));
  insert into profiles (id, username, display_name)
  values (new.id, uname, coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), uname));
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Un nouveau serveur : le créateur en devient membre + salons par défaut
create or replace function public.on_server_created() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into server_members (server_id, user_id) values (new.id, new.owner_id) on conflict do nothing;
  insert into channels (server_id, name, kind, position)
  values (new.id, 'général', 'text', 0), (new.id, 'Général', 'voice', 0);
  return new;
end $$;
drop trigger if exists server_created on public.servers;
create trigger server_created after insert on public.servers
  for each row execute function public.on_server_created();

-- Remonte la conversation privée en haut de la liste à chaque message
create or replace function public.on_message_created() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.thread_id is not null then
    update dm_threads set last_message_at = new.created_at where id = new.thread_id;
  end if;
  return new;
end $$;
drop trigger if exists message_created on public.messages;
create trigger message_created after insert on public.messages
  for each row execute function public.on_message_created();

-- ----------------------------------------------------------------------
--  Règles de sécurité (Row Level Security)
-- ----------------------------------------------------------------------

alter table public.profiles       enable row level security;
alter table public.servers        enable row level security;
alter table public.server_members enable row level security;
alter table public.channels       enable row level security;
alter table public.dm_threads     enable row level security;
alter table public.dm_members     enable row level security;
alter table public.messages       enable row level security;
alter table public.friendships    enable row level security;

-- Profils : visibles par les membres connectés, modifiables par soi
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated using (true);
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- Serveurs
drop policy if exists servers_select on public.servers;
create policy servers_select on public.servers for select to authenticated using (public.is_server_member(id));
drop policy if exists servers_insert on public.servers;
create policy servers_insert on public.servers for insert to authenticated with check (owner_id = auth.uid());
drop policy if exists servers_update on public.servers;
create policy servers_update on public.servers for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
drop policy if exists servers_delete on public.servers;
create policy servers_delete on public.servers for delete to authenticated using (owner_id = auth.uid());

-- Membres (on rejoint via join_server ; on part soi-même ou le propriétaire expulse)
drop policy if exists members_select on public.server_members;
create policy members_select on public.server_members for select to authenticated using (public.is_server_member(server_id));
drop policy if exists members_delete on public.server_members;
create policy members_delete on public.server_members for delete to authenticated
  using (user_id = auth.uid() or public.is_server_owner(server_id));

-- Salons
drop policy if exists channels_select on public.channels;
create policy channels_select on public.channels for select to authenticated using (public.is_server_member(server_id));
drop policy if exists channels_insert on public.channels;
create policy channels_insert on public.channels for insert to authenticated with check (public.is_server_owner(server_id));
drop policy if exists channels_update on public.channels;
create policy channels_update on public.channels for update to authenticated
  using (public.is_server_owner(server_id)) with check (public.is_server_owner(server_id));
drop policy if exists channels_delete on public.channels;
create policy channels_delete on public.channels for delete to authenticated using (public.is_server_owner(server_id));

-- Conversations privées (créées via open_dm)
drop policy if exists threads_select on public.dm_threads;
create policy threads_select on public.dm_threads for select to authenticated using (public.is_dm_member(id));
drop policy if exists dm_members_select on public.dm_members;
create policy dm_members_select on public.dm_members for select to authenticated using (public.is_dm_member(thread_id));

-- Messages
drop policy if exists messages_select on public.messages;
create policy messages_select on public.messages for select to authenticated using (
  (channel_id is not null and public.can_access_channel(channel_id)) or
  (thread_id  is not null and public.is_dm_member(thread_id))
);
drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages for insert to authenticated with check (
  author_id = auth.uid() and (
    (channel_id is not null and public.can_access_channel(channel_id)) or
    (thread_id  is not null and public.is_dm_member(thread_id))
  )
);
drop policy if exists messages_update on public.messages;
create policy messages_update on public.messages for update to authenticated
  using (author_id = auth.uid())
  with check (author_id = auth.uid() and (
    (channel_id is not null and public.can_access_channel(channel_id)) or
    (thread_id  is not null and public.is_dm_member(thread_id))
  ));
drop policy if exists messages_delete on public.messages;
create policy messages_delete on public.messages for delete to authenticated using (
  author_id = auth.uid() or (channel_id is not null and public.owns_channel_server(channel_id))
);

-- Amis
drop policy if exists friends_select on public.friendships;
create policy friends_select on public.friendships for select to authenticated
  using (auth.uid() in (requester, addressee));
drop policy if exists friends_insert on public.friendships;
create policy friends_insert on public.friendships for insert to authenticated
  with check (requester = auth.uid() and status = 'pending');
drop policy if exists friends_update on public.friendships;
create policy friends_update on public.friendships for update to authenticated
  using (addressee = auth.uid()) with check (addressee = auth.uid() and status = 'accepted');
drop policy if exists friends_delete on public.friendships;
create policy friends_delete on public.friendships for delete to authenticated
  using (auth.uid() in (requester, addressee));

-- ----------------------------------------------------------------------
--  Accès de l'application aux tables (les règles ci-dessus filtrent les lignes)
-- ----------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;

-- ----------------------------------------------------------------------
--  Temps réel : l'application est prévenue des changements de ces tables
-- ----------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['messages', 'friendships', 'server_members', 'servers', 'channels', 'dm_members', 'profiles'] loop
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ----------------------------------------------------------------------
--  Stockage des fichiers envoyés (images, vidéos, avatars, icônes)
--  Limite : 50 Mo par fichier (maximum de l'offre gratuite)
-- ----------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('attachments', 'attachments', true, 52428800)
on conflict (id) do update set public = true, file_size_limit = 52428800;

drop policy if exists "ednid_upload" on storage.objects;
create policy "ednid_upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "ednid_delete" on storage.objects;
create policy "ednid_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'attachments' and owner = auth.uid());

-- =====================================================================
--  VERSION 1.1 — rôles et permissions, catégories, salons privés,
--  réactions, messages épinglés, modération, invitations, profils
-- =====================================================================
--  Permissions (addition de valeurs) :
--     1 Administrateur          2 Gérer le serveur        4 Gérer les rôles
--     8 Gérer les salons       16 Expulser               32 Bannir
--    64 Exclure temporairement 128 Gérer les messages    256 Créer des invitations
--   512 Envoyer des messages  1024 Joindre des fichiers 2048 Ajouter des réactions
--  4096 Se connecter au vocal 16384 Mentionner @everyone 32768 Changer de pseudo

-- Profils
alter table public.profiles add column if not exists banner_url   text;
alter table public.profiles add column if not exists banner_color text;
alter table public.profiles add column if not exists bio          text not null default '';
alter table public.profiles add column if not exists pronouns     text not null default '';
do $$ begin
  alter table public.profiles add constraint profiles_bio_len check (char_length(bio) <= 190);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.profiles add constraint profiles_pronouns_len check (char_length(pronouns) <= 40);
exception when duplicate_object then null; end $$;

-- Serveurs
alter table public.servers add column if not exists description text not null default '';
alter table public.servers add column if not exists banner_url text;
alter table public.servers add column if not exists default_permissions bigint not null default 40704;
do $$ begin
  alter table public.servers add constraint servers_description_len check (char_length(description) <= 300);
exception when duplicate_object then null; end $$;

-- Profil par serveur et exclusion temporaire
alter table public.server_members add column if not exists nickname text;
alter table public.server_members add column if not exists avatar_url text;
alter table public.server_members add column if not exists timeout_until timestamptz;
do $$ begin
  alter table public.server_members add constraint members_nickname_len check (char_length(nickname) <= 32);
exception when duplicate_object then null; end $$;

create table if not exists public.roles (
  id          uuid primary key default gen_random_uuid(),
  server_id   uuid not null references public.servers (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 40),
  color       text,
  permissions bigint not null default 0,
  position    int not null default 1,
  hoist       boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists roles_server on public.roles (server_id);

create table if not exists public.member_roles (
  server_id uuid not null,
  user_id   uuid not null,
  role_id   uuid not null references public.roles (id) on delete cascade,
  primary key (user_id, role_id),
  foreign key (server_id, user_id) references public.server_members (server_id, user_id) on delete cascade
);
create index if not exists member_roles_server on public.member_roles (server_id);

create table if not exists public.categories (
  id         uuid primary key default gen_random_uuid(),
  server_id  uuid not null references public.servers (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 60),
  position   int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists categories_server on public.categories (server_id);

alter table public.channels add column if not exists category_id uuid references public.categories (id) on delete set null;
alter table public.channels add column if not exists topic text not null default '';
alter table public.channels add column if not exists allowed_roles uuid[];
do $$ begin
  alter table public.channels add constraint channels_topic_len check (char_length(topic) <= 300);
exception when duplicate_object then null; end $$;

alter table public.messages add column if not exists pinned boolean not null default false;
alter table public.messages add column if not exists pinned_at timestamptz;

create table if not exists public.reactions (
  message_id uuid not null references public.messages (id) on delete cascade,
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  emoji      text not null check (char_length(emoji) between 1 and 32),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id, emoji)
);

create table if not exists public.bans (
  server_id  uuid not null references public.servers (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  reason     text not null default '',
  banned_by  uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (server_id, user_id)
);

create table if not exists public.invites (
  code       text primary key,
  server_id  uuid not null references public.servers (id) on delete cascade,
  created_by uuid references public.profiles (id) on delete set null,
  expires_at timestamptz,
  max_uses   int,
  uses       int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists invites_server on public.invites (server_id);

-- ----------------------------------------------------------------------
--  Calcul des permissions
-- ----------------------------------------------------------------------
create or replace function public.member_permissions(sid uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from servers where id = sid and owner_id = auth.uid()) then 9223372036854775807
    when not exists (select 1 from server_members where server_id = sid and user_id = auth.uid()) then 0
    else (
      select case when (v & 1) = 1 then 9223372036854775807 else v end
      from (
        select coalesce((select default_permissions from servers where id = sid), 0)
             | coalesce((select bit_or(r.permissions) from member_roles mr join roles r on r.id = mr.role_id
                          where mr.server_id = sid and mr.user_id = auth.uid()), 0) as v
      ) p
    )
  end;
$$;

create or replace function public.has_perm(sid uuid, perm bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select (public.member_permissions(sid) & perm) = perm;
$$;

create or replace function public.top_role_position(sid uuid, uid uuid) returns int
language sql stable security definer set search_path = public as $$
  select coalesce(max(r.position), 0) from member_roles mr join roles r on r.id = mr.role_id
   where mr.server_id = sid and mr.user_id = uid;
$$;

-- Vrai si je suis « au-dessus » de cette personne (propriétaire, ou rôle plus haut)
create or replace function public.outranks(sid uuid, target uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when target = auth.uid() then false
    when exists (select 1 from servers where id = sid and owner_id = target) then false
    when exists (select 1 from servers where id = sid and owner_id = auth.uid()) then true
    else public.top_role_position(sid, auth.uid()) > public.top_role_position(sid, target)
  end;
$$;

create or replace function public.can_manage_role(rid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from roles r
     where r.id = rid and (
       exists (select 1 from servers where id = r.server_id and owner_id = auth.uid())
       or (public.has_perm(r.server_id, 4) and r.position < public.top_role_position(r.server_id, auth.uid()))
     )
  );
$$;

create or replace function public.channel_server(cid uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select server_id from channels where id = cid;
$$;

create or replace function public.can_view_channel(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from channels c
      join server_members m on m.server_id = c.server_id and m.user_id = auth.uid()
     where c.id = cid and (
       c.allowed_roles is null or cardinality(c.allowed_roles) = 0
       or public.has_perm(c.server_id, 1)
       or exists (select 1 from member_roles mr where mr.user_id = auth.uid() and mr.role_id = any (c.allowed_roles))
     )
  );
$$;

-- L'ancienne fonction suit désormais la visibilité des salons privés
create or replace function public.can_access_channel(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_view_channel(cid);
$$;

create or replace function public.is_timed_out(sid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from server_members where server_id = sid and user_id = auth.uid() and timeout_until > now());
$$;

create or replace function public.can_post(cid uuid, with_files boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_view_channel(cid)
     and public.has_perm(public.channel_server(cid), 512)
     and (not with_files or public.has_perm(public.channel_server(cid), 1024))
     and not public.is_timed_out(public.channel_server(cid));
$$;

create or replace function public.can_view_message(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from messages m where m.id = mid and (
      (m.channel_id is not null and public.can_view_channel(m.channel_id)) or
      (m.thread_id is not null and public.is_dm_member(m.thread_id))
    )
  );
$$;

create or replace function public.can_react(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from messages m where m.id = mid and (
      (m.channel_id is not null and public.can_view_channel(m.channel_id)
         and public.has_perm(public.channel_server(m.channel_id), 2048)
         and not public.is_timed_out(public.channel_server(m.channel_id))) or
      (m.thread_id is not null and public.is_dm_member(m.thread_id))
    )
  );
$$;

-- ----------------------------------------------------------------------
--  Actions de l'application (vérifient elles-mêmes les permissions)
-- ----------------------------------------------------------------------
create or replace function public.join_server(code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare sid uuid; inv invites%rowtype; c text := lower(trim(code));
begin
  if auth.uid() is null then raise exception 'Non connecté'; end if;
  select id into sid from servers where invite_code = c;
  if sid is null then
    select * into inv from invites where lower(invites.code) = c;
    if inv.code is null then raise exception 'Code d''invitation invalide'; end if;
    if inv.expires_at is not null and inv.expires_at < now() then raise exception 'Cette invitation a expiré'; end if;
    if inv.max_uses is not null and inv.uses >= inv.max_uses then raise exception 'Cette invitation a déjà servi le nombre de fois prévu'; end if;
    sid := inv.server_id;
  end if;
  if exists (select 1 from bans where server_id = sid and user_id = auth.uid()) then
    raise exception 'Tu as été banni de ce serveur';
  end if;
  if not exists (select 1 from server_members where server_id = sid and user_id = auth.uid()) then
    insert into server_members (server_id, user_id) values (sid, auth.uid());
    if inv.code is not null then update invites set uses = uses + 1 where invites.code = inv.code; end if;
  end if;
  return sid;
end $$;

create or replace function public.regenerate_invite(sid uuid) returns text
language plpgsql security definer set search_path = public as $$
declare code text;
begin
  if not has_perm(sid, 2) then raise exception 'Il te faut la permission « Gérer le serveur »'; end if;
  code := lower(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  update servers set invite_code = code where id = sid;
  return code;
end $$;

create or replace function public.create_invite(sid uuid, hours int, max_uses int) returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if not has_perm(sid, 256) then raise exception 'Il te faut la permission « Créer des invitations »'; end if;
  c := lower(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into invites (code, server_id, created_by, expires_at, max_uses)
  values (c, sid, auth.uid(), case when hours > 0 then now() + make_interval(hours => hours) end, nullif(max_uses, 0));
  return c;
end $$;

create or replace function public.set_server_profile(sid uuid, nick text, avatar text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from server_members where server_id = sid and user_id = auth.uid()) then
    raise exception 'Tu ne fais pas partie de ce serveur';
  end if;
  if coalesce(nick, '') <> coalesce((select nickname from server_members where server_id = sid and user_id = auth.uid()), '')
     and not has_perm(sid, 32768) then
    raise exception 'Il te faut la permission « Changer de pseudo »';
  end if;
  update server_members set nickname = nullif(trim(nick), ''), avatar_url = nullif(avatar, '')
   where server_id = sid and user_id = auth.uid();
end $$;

create or replace function public.timeout_member(sid uuid, uid uuid, minutes int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_perm(sid, 64) or not outranks(sid, uid) then raise exception 'Tu ne peux pas exclure cette personne'; end if;
  update server_members set timeout_until = case when minutes > 0 then now() + make_interval(mins => minutes) end
   where server_id = sid and user_id = uid;
end $$;

create or replace function public.ban_member(sid uuid, uid uuid, why text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_perm(sid, 32) or not outranks(sid, uid) then raise exception 'Tu ne peux pas bannir cette personne'; end if;
  insert into bans (server_id, user_id, reason, banned_by) values (sid, uid, coalesce(why, ''), auth.uid())
  on conflict (server_id, user_id) do update set reason = excluded.reason, banned_by = excluded.banned_by;
  delete from server_members where server_id = sid and user_id = uid;
end $$;

create or replace function public.set_pinned(mid uuid, value boolean) returns void
language plpgsql security definer set search_path = public as $$
declare m messages%rowtype;
begin
  select * into m from messages where id = mid;
  if m.id is null then raise exception 'Message introuvable'; end if;
  if m.channel_id is not null then
    if not (can_view_channel(m.channel_id) and has_perm(channel_server(m.channel_id), 128)) then
      raise exception 'Il te faut la permission « Gérer les messages »';
    end if;
  elsif not is_dm_member(m.thread_id) then
    raise exception 'Accès refusé';
  end if;
  update messages set pinned = value, pinned_at = case when value then now() end where id = mid;
end $$;

-- Réorganisation des salons et catégories (glisser-déposer)
create or replace function public.reorder_layout(sid uuid, cats jsonb, chans jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare x jsonb;
begin
  if not has_perm(sid, 8) then raise exception 'Il te faut la permission « Gérer les salons »'; end if;
  for x in select * from jsonb_array_elements(coalesce(cats, '[]'::jsonb)) loop
    update categories set position = (x ->> 'position')::int where id = (x ->> 'id')::uuid and server_id = sid;
  end loop;
  for x in select * from jsonb_array_elements(coalesce(chans, '[]'::jsonb)) loop
    update channels set position = (x ->> 'position')::int,
                        category_id = nullif(x ->> 'category_id', '')::uuid
     where id = (x ->> 'id')::uuid and server_id = sid;
  end loop;
end $$;

grant execute on function public.join_server(text)                      to authenticated;
grant execute on function public.regenerate_invite(uuid)                to authenticated;
grant execute on function public.create_invite(uuid, int, int)          to authenticated;
grant execute on function public.set_server_profile(uuid, text, text)   to authenticated;
grant execute on function public.timeout_member(uuid, uuid, int)        to authenticated;
grant execute on function public.ban_member(uuid, uuid, text)           to authenticated;
grant execute on function public.set_pinned(uuid, boolean)              to authenticated;
grant execute on function public.reorder_layout(uuid, jsonb, jsonb)     to authenticated;
grant execute on function public.member_permissions(uuid)               to authenticated;

-- ----------------------------------------------------------------------
--  Règles de sécurité version 1.1
-- ----------------------------------------------------------------------
alter table public.roles        enable row level security;
alter table public.member_roles enable row level security;
alter table public.categories   enable row level security;
alter table public.reactions    enable row level security;
alter table public.bans         enable row level security;
alter table public.invites      enable row level security;

-- Serveur : modifiable avec « Gérer le serveur », supprimable par le propriétaire
drop policy if exists servers_update on public.servers;
create policy servers_update on public.servers for update to authenticated
  using (public.has_perm(id, 2)) with check (public.has_perm(id, 2));

-- Membres : partir soi-même, ou expulser quelqu'un de moins haut placé
drop policy if exists members_delete on public.server_members;
create policy members_delete on public.server_members for delete to authenticated
  using (user_id = auth.uid() or (public.has_perm(server_id, 16) and public.outranks(server_id, user_id)));

-- Salons : visibles selon les rôles, gérés avec « Gérer les salons »
drop policy if exists channels_select on public.channels;
create policy channels_select on public.channels for select to authenticated using (public.can_view_channel(id));
drop policy if exists channels_insert on public.channels;
create policy channels_insert on public.channels for insert to authenticated with check (public.has_perm(server_id, 8));
drop policy if exists channels_update on public.channels;
create policy channels_update on public.channels for update to authenticated
  using (public.has_perm(server_id, 8)) with check (public.has_perm(server_id, 8));
drop policy if exists channels_delete on public.channels;
create policy channels_delete on public.channels for delete to authenticated using (public.has_perm(server_id, 8));

drop policy if exists categories_select on public.categories;
create policy categories_select on public.categories for select to authenticated using (public.is_server_member(server_id));
drop policy if exists categories_write on public.categories;
create policy categories_write on public.categories for all to authenticated
  using (public.has_perm(server_id, 8)) with check (public.has_perm(server_id, 8));

-- Rôles : on ne crée / modifie que des rôles en dessous du sien, sans donner plus que ses propres droits
drop policy if exists roles_select on public.roles;
create policy roles_select on public.roles for select to authenticated using (public.is_server_member(server_id));
drop policy if exists roles_insert on public.roles;
create policy roles_insert on public.roles for insert to authenticated with check (
  public.has_perm(server_id, 4)
  and (public.is_server_owner(server_id) or position < public.top_role_position(server_id, auth.uid()))
  and (permissions & ~public.member_permissions(server_id)) = 0
);
drop policy if exists roles_update on public.roles;
create policy roles_update on public.roles for update to authenticated
  using (public.can_manage_role(id))
  with check (
    public.has_perm(server_id, 4)
    and (public.is_server_owner(server_id) or position < public.top_role_position(server_id, auth.uid()))
    and (permissions & ~public.member_permissions(server_id)) = 0
  );
drop policy if exists roles_delete on public.roles;
create policy roles_delete on public.roles for delete to authenticated using (public.can_manage_role(id));

drop policy if exists member_roles_select on public.member_roles;
create policy member_roles_select on public.member_roles for select to authenticated using (public.is_server_member(server_id));
drop policy if exists member_roles_insert on public.member_roles;
create policy member_roles_insert on public.member_roles for insert to authenticated with check (
  public.can_manage_role(role_id) and server_id = (select r.server_id from public.roles r where r.id = role_id)
);
drop policy if exists member_roles_delete on public.member_roles;
create policy member_roles_delete on public.member_roles for delete to authenticated using (public.can_manage_role(role_id));

-- Messages : écrire selon les permissions, supprimer avec « Gérer les messages »
drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages for insert to authenticated with check (
  author_id = auth.uid() and (
    (channel_id is not null and public.can_post(channel_id, jsonb_array_length(attachments) > 0)) or
    (thread_id  is not null and public.is_dm_member(thread_id))
  )
);
drop policy if exists messages_delete on public.messages;
create policy messages_delete on public.messages for delete to authenticated using (
  author_id = auth.uid() or (channel_id is not null and public.has_perm(public.channel_server(channel_id), 128))
);

-- Réactions
drop policy if exists reactions_select on public.reactions;
create policy reactions_select on public.reactions for select to authenticated using (public.can_view_message(message_id));
drop policy if exists reactions_insert on public.reactions;
create policy reactions_insert on public.reactions for insert to authenticated
  with check (user_id = auth.uid() and public.can_react(message_id));
drop policy if exists reactions_delete on public.reactions;
create policy reactions_delete on public.reactions for delete to authenticated using (user_id = auth.uid());

-- Bannissements (création via ban_member)
drop policy if exists bans_select on public.bans;
create policy bans_select on public.bans for select to authenticated using (public.has_perm(server_id, 32));
drop policy if exists bans_delete on public.bans;
create policy bans_delete on public.bans for delete to authenticated using (public.has_perm(server_id, 32));

-- Invitations (création via create_invite)
drop policy if exists invites_select on public.invites;
create policy invites_select on public.invites for select to authenticated using (public.is_server_member(server_id));
drop policy if exists invites_delete on public.invites;
create policy invites_delete on public.invites for delete to authenticated
  using (created_by = auth.uid() or public.has_perm(server_id, 2));

-- Colonnes modifiables directement (le reste passe par les fonctions ci-dessus)
grant select, insert, update, delete on public.roles, public.member_roles, public.categories,
  public.reactions, public.bans, public.invites to authenticated;
revoke update on public.messages from authenticated;
grant update (content, edited_at) on public.messages to authenticated;
revoke update on public.server_members from authenticated;
revoke update on public.servers from authenticated;
grant update (name, icon_url, description, banner_url, default_permissions) on public.servers to authenticated;
revoke update on public.profiles from authenticated;
grant update (username, display_name, avatar_url, status_text, banner_url, banner_color, bio, pronouns)
  on public.profiles to authenticated;

-- Temps réel pour les nouvelles tables
do $$
declare t text;
begin
  foreach t in array array['roles', 'member_roles', 'categories', 'reactions', 'invites'] loop
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- =====================================================================
--  VERSION 1.3 — forums, annonces, vue modération et journal,
--  émojis et stickers de serveur, super réactions, profils personnalisés
-- =====================================================================
--  Nouvelles permissions :
--   65536 Publier des annonces   131072 Gérer les émojis et stickers

-- Types de salons : textuel, vocal, forum, annonces
alter table public.channels drop constraint if exists channels_kind_check;
alter table public.channels add constraint channels_kind_check check (kind in ('text', 'voice', 'forum', 'announcement'));
alter table public.channels add column if not exists forum_tags jsonb not null default '[]'::jsonb;

-- Serveurs : couleur de bannière (quand il n'y a pas d'image)
alter table public.servers add column if not exists banner_color text;

-- Profils : thème en deux couleurs, décoration d'avatar, style du nom
alter table public.profiles add column if not exists theme_colors text[];
alter table public.profiles add column if not exists avatar_decoration text;
alter table public.profiles add column if not exists name_style jsonb;
do $$ begin
  alter table public.profiles add constraint profiles_theme_len check (theme_colors is null or cardinality(theme_colors) <= 2);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.profiles add constraint profiles_deco_len check (char_length(avatar_decoration) <= 24);
exception when duplicate_object then null; end $$;

-- Publications de forum : chaque publication a son propre fil de messages
create table if not exists public.posts (
  id              uuid primary key default gen_random_uuid(),
  channel_id      uuid not null references public.channels (id) on delete cascade,
  author_id       uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title           text not null check (char_length(title) between 1 and 100),
  tags            text[] not null default '{}',
  pinned          boolean not null default false,
  locked          boolean not null default false,
  message_count   int not null default 0,
  created_at      timestamptz not null default now(),
  last_message_at timestamptz not null default now()
);
create index if not exists posts_channel on public.posts (channel_id, last_message_at desc);

alter table public.messages add column if not exists post_id uuid references public.posts (id) on delete cascade;
alter table public.messages add column if not exists sticker jsonb;
alter table public.messages add column if not exists crosspost jsonb;
alter table public.messages add column if not exists published_at timestamptz;
create index if not exists messages_post on public.messages (post_id, created_at desc);

-- Salons d'annonces suivis depuis d'autres serveurs
create table if not exists public.channel_follows (
  source_id  uuid not null references public.channels (id) on delete cascade,
  target_id  uuid not null references public.channels (id) on delete cascade,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (source_id, target_id)
);

-- Émojis et stickers de serveur (visibles par tous, utilisables partout)
create table if not exists public.server_emojis (
  id         uuid primary key default gen_random_uuid(),
  server_id  uuid not null references public.servers (id) on delete cascade,
  name       text not null check (name ~ '^[a-zA-Z0-9_]{2,32}$'),
  url        text not null,
  animated   boolean not null default false,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists server_emojis_name on public.server_emojis (server_id, lower(name));

create table if not exists public.server_stickers (
  id         uuid primary key default gen_random_uuid(),
  server_id  uuid not null references public.servers (id) on delete cascade,
  name       text not null check (char_length(name) between 2 and 30),
  url        text not null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists server_stickers_server on public.server_stickers (server_id);

-- Réactions : émojis de serveur (plus longs) et super réactions
alter table public.reactions drop constraint if exists reactions_emoji_check;
do $$ begin
  alter table public.reactions add constraint reactions_emoji_len check (char_length(emoji) between 1 and 80);
exception when duplicate_object then null; end $$;
alter table public.reactions add column if not exists super boolean not null default false;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'reactions_pkey' and cardinality(conkey) = 4) then
    alter table public.reactions drop constraint if exists reactions_pkey;
    alter table public.reactions add primary key (message_id, user_id, emoji, super);
  end if;
end $$;

-- Journal de modération
create table if not exists public.audit_log (
  id         bigint generated always as identity primary key,
  server_id  uuid not null references public.servers (id) on delete cascade,
  actor_id   uuid references public.profiles (id) on delete set null,
  action     text not null,
  target_id  uuid,
  details    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_log_server on public.audit_log (server_id, created_at desc);
create index if not exists audit_log_target on public.audit_log (server_id, target_id);

-- ----------------------------------------------------------------------
--  Fonctions d'aide version 1.3
-- ----------------------------------------------------------------------
create or replace function public.is_moderator(sid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select (public.member_permissions(sid) & (2 | 16 | 32 | 64 | 128)) <> 0;
$$;

create or replace function public.channel_kind(cid uuid) returns text
language sql stable security definer set search_path = public as $$
  select kind from channels where id = cid;
$$;

-- Écrire dans un salon : textuel, fil d'une publication de forum (non verrouillée), annonces avec la permission
create or replace function public.can_post_message(cid uuid, pid uuid, with_files boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_post(cid, with_files) and case public.channel_kind(cid)
    when 'forum' then pid is not null and exists (
      select 1 from posts p where p.id = pid and p.channel_id = cid
        and (not p.locked or public.has_perm(public.channel_server(cid), 128)))
    when 'announcement' then pid is null and public.has_perm(public.channel_server(cid), 65536)
    else pid is null
  end;
$$;

create or replace function public.log_action(sid uuid, act text, target uuid, info jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if sid is null or auth.uid() is null then return; end if;
  if not exists (select 1 from servers where id = sid) then return; end if; -- serveur en cours de suppression
  insert into audit_log (server_id, actor_id, action, target_id, details) values (sid, auth.uid(), act, target, coalesce(info, '{}'::jsonb));
exception when foreign_key_violation then null; -- serveur en cours de suppression
end $$;
revoke execute on function public.log_action(uuid, text, uuid, jsonb) from public, anon, authenticated;

-- ----------------------------------------------------------------------
--  Actions version 1.3
-- ----------------------------------------------------------------------
create or replace function public.timeout_member(sid uuid, uid uuid, minutes int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_perm(sid, 64) or not outranks(sid, uid) then raise exception 'Tu ne peux pas exclure cette personne'; end if;
  update server_members set timeout_until = case when minutes > 0 then now() + make_interval(mins => minutes) end
   where server_id = sid and user_id = uid;
  perform log_action(sid, case when minutes > 0 then 'timeout' else 'timeout_end' end, uid, jsonb_build_object('minutes', minutes));
end $$;

create or replace function public.ban_member(sid uuid, uid uuid, why text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_perm(sid, 32) or not outranks(sid, uid) then raise exception 'Tu ne peux pas bannir cette personne'; end if;
  insert into bans (server_id, user_id, reason, banned_by) values (sid, uid, coalesce(why, ''), auth.uid())
  on conflict (server_id, user_id) do update set reason = excluded.reason, banned_by = excluded.banned_by;
  perform set_config('midcord.quiet', '1', true);
  delete from server_members where server_id = sid and user_id = uid;
  perform set_config('midcord.quiet', '', true);
  perform log_action(sid, 'ban', uid, jsonb_build_object('reason', coalesce(why, '')));
end $$;

-- Supprime les messages récents d'un membre dans tout le serveur
create or replace function public.purge_member_messages(sid uuid, uid uuid, hours int) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not has_perm(sid, 128) or (uid <> auth.uid() and not outranks(sid, uid)) then
    raise exception 'Il te faut la permission « Gérer les messages » sur cette personne';
  end if;
  perform set_config('midcord.quiet', '1', true);
  delete from messages m using channels c
   where c.id = m.channel_id and c.server_id = sid and m.author_id = uid
     and m.created_at > now() - make_interval(hours => greatest(1, least(hours, 24 * 7)));
  get diagnostics n = row_count;
  perform set_config('midcord.quiet', '', true);
  perform log_action(sid, 'purge', uid, jsonb_build_object('hours', hours, 'count', n));
  return n;
end $$;

create or replace function public.set_post_flags(pid uuid, is_pinned boolean, is_locked boolean) returns void
language plpgsql security definer set search_path = public as $$
declare p posts%rowtype;
begin
  select * into p from posts where id = pid;
  if p.id is null then raise exception 'Publication introuvable'; end if;
  if not (can_view_channel(p.channel_id) and has_perm(channel_server(p.channel_id), 128)) then
    raise exception 'Il te faut la permission « Gérer les messages »';
  end if;
  update posts set pinned = coalesce(is_pinned, pinned), locked = coalesce(is_locked, locked) where id = pid;
  perform log_action(channel_server(p.channel_id), 'post_update', p.author_id,
    jsonb_build_object('title', p.title, 'pinned', coalesce(is_pinned, p.pinned), 'locked', coalesce(is_locked, p.locked)));
end $$;

-- Suivre un salon d'annonces dans un salon textuel d'un autre serveur
create or replace function public.follow_channel(src uuid, dst uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if channel_kind(src) <> 'announcement' or not can_view_channel(src) then raise exception 'Salon d''annonces introuvable'; end if;
  if channel_kind(dst) <> 'text' or not can_view_channel(dst) or not has_perm(channel_server(dst), 8) then
    raise exception 'Il te faut la permission « Gérer les salons » sur le salon de destination';
  end if;
  insert into channel_follows (source_id, target_id, created_by) values (src, dst, auth.uid()) on conflict do nothing;
  perform log_action(channel_server(dst), 'follow', null, jsonb_build_object('channel', (select name from channels where id = src)));
end $$;

-- Publier une annonce : copiée dans tous les salons qui suivent ce salon
create or replace function public.publish_message(mid uuid) returns int
language plpgsql security definer set search_path = public as $$
declare m messages%rowtype; s servers%rowtype; c channels%rowtype; n int;
begin
  select * into m from messages where id = mid;
  if m.id is null or m.channel_id is null then raise exception 'Message introuvable'; end if;
  select * into c from channels where id = m.channel_id;
  if c.kind <> 'announcement' then raise exception 'Seuls les messages d''un salon d''annonces se publient'; end if;
  if not (m.author_id = auth.uid() or has_perm(c.server_id, 65536)) then raise exception 'Il te faut la permission « Publier des annonces »'; end if;
  if m.published_at is not null then raise exception 'Ce message est déjà publié'; end if;
  select * into s from servers where id = c.server_id;
  insert into messages (channel_id, author_id, content, attachments, sticker, crosspost)
  select f.target_id, m.author_id, m.content, m.attachments, m.sticker,
         jsonb_build_object('server', s.name, 'channel', c.name, 'icon', s.icon_url, 'source', m.id)
    from channel_follows f where f.source_id = c.id;
  get diagnostics n = row_count;
  update messages set published_at = now() where id = mid;
  return n;
end $$;

-- Aperçu d'une invitation avant de rejoindre (nom, icône, bannière, membres)
create or replace function public.invite_preview(code text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare sid uuid; c text := lower(trim(code)); inv invites%rowtype; s servers%rowtype;
begin
  select id into sid from servers where invite_code = c;
  if sid is null then
    select * into inv from invites where lower(invites.code) = c;
    if inv.code is null or (inv.expires_at is not null and inv.expires_at < now())
       or (inv.max_uses is not null and inv.uses >= inv.max_uses) then return null; end if;
    sid := inv.server_id;
  end if;
  select * into s from servers where id = sid;
  return jsonb_build_object('id', s.id, 'name', s.name, 'icon_url', s.icon_url, 'banner_url', s.banner_url,
    'banner_color', s.banner_color, 'description', s.description,
    'members', (select count(*) from server_members where server_id = sid),
    'member', exists (select 1 from server_members where server_id = sid and user_id = auth.uid()));
end $$;

grant execute on function public.is_moderator(uuid)                         to authenticated;
grant execute on function public.purge_member_messages(uuid, uuid, int)     to authenticated;
grant execute on function public.set_post_flags(uuid, boolean, boolean)     to authenticated;
grant execute on function public.follow_channel(uuid, uuid)                 to authenticated;
grant execute on function public.publish_message(uuid)                      to authenticated;
grant execute on function public.invite_preview(text)                       to authenticated;

-- ----------------------------------------------------------------------
--  Déclencheurs version 1.3 (journal de modération, compteurs du forum)
-- ----------------------------------------------------------------------
create or replace function public.on_post_message() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.post_id is not null then
    update posts set last_message_at = new.created_at, message_count = message_count + 1 where id = new.post_id;
  elsif tg_op = 'DELETE' and old.post_id is not null then
    update posts set message_count = greatest(0, message_count - 1) where id = old.post_id;
  end if;
  return null;
end $$;
drop trigger if exists post_message on public.messages;
create trigger post_message after insert or delete on public.messages
  for each row execute function public.on_post_message();

create or replace function public.audit_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
declare sid uuid; rname text;
begin
  if auth.uid() is null or coalesce(current_setting('midcord.quiet', true), '') = '1' then return null; end if;
  if tg_table_name = 'server_members' and tg_op = 'DELETE' then
    if old.user_id <> auth.uid() then perform log_action(old.server_id, 'kick', old.user_id, '{}'); end if;
  elsif tg_table_name = 'bans' and tg_op = 'DELETE' then
    perform log_action(old.server_id, 'unban', old.user_id, '{}');
  elsif tg_table_name = 'member_roles' then
    select name into rname from roles where id = coalesce(new.role_id, old.role_id);
    if rname is not null then
      perform log_action(coalesce(new.server_id, old.server_id), case tg_op when 'INSERT' then 'role_add' else 'role_remove' end,
        coalesce(new.user_id, old.user_id), jsonb_build_object('role', rname));
    end if;
  elsif tg_table_name = 'roles' then
    perform log_action(coalesce(new.server_id, old.server_id), 'role_' || lower(tg_op), null,
      jsonb_build_object('role', coalesce(new.name, old.name)));
  elsif tg_table_name = 'channels' then
    perform log_action(coalesce(new.server_id, old.server_id), 'channel_' || lower(tg_op), null,
      jsonb_build_object('channel', coalesce(new.name, old.name), 'kind', coalesce(new.kind, old.kind)));
  elsif tg_table_name = 'servers' and tg_op = 'UPDATE' then
    perform log_action(new.id, 'server_update', null, jsonb_build_object('name', new.name));
  elsif tg_table_name = 'invites' and tg_op = 'INSERT' then
    perform log_action(new.server_id, 'invite_create', null, jsonb_build_object('code', new.code));
  elsif tg_table_name = 'messages' and tg_op = 'DELETE' then
    if old.channel_id is not null and old.author_id <> auth.uid()
       and exists (select 1 from channels where id = old.channel_id) then -- pas lors de la suppression d'un salon
      sid := channel_server(old.channel_id);
      perform log_action(sid, 'message_delete', old.author_id, jsonb_build_object(
        'channel', (select name from channels where id = old.channel_id), 'content', left(old.content, 200)));
    end if;
  elsif tg_table_name in ('server_emojis', 'server_stickers') then
    perform log_action(coalesce(new.server_id, old.server_id),
      case tg_table_name when 'server_emojis' then 'emoji_' else 'sticker_' end || lower(tg_op), null,
      jsonb_build_object('name', coalesce(new.name, old.name)));
  end if;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['server_members', 'bans', 'member_roles', 'roles', 'channels', 'servers', 'invites', 'messages', 'server_emojis', 'server_stickers'] loop
    execute format('drop trigger if exists audit_%s on public.%I', t, t);
    execute format('create trigger audit_%s after %s on public.%I for each row execute function public.audit_trigger()', t,
      case t when 'messages' then 'delete' when 'bans' then 'delete' when 'server_members' then 'delete'
             when 'servers' then 'update' when 'invites' then 'insert' else 'insert or update or delete' end, t);
  end loop;
end $$;

-- ----------------------------------------------------------------------
--  Règles de sécurité version 1.3
-- ----------------------------------------------------------------------
alter table public.posts           enable row level security;
alter table public.channel_follows enable row level security;
alter table public.server_emojis   enable row level security;
alter table public.server_stickers enable row level security;
alter table public.audit_log       enable row level security;

drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages for insert to authenticated with check (
  author_id = auth.uid() and crosspost is null and published_at is null and (
    (channel_id is not null and public.can_post_message(channel_id, post_id, jsonb_array_length(attachments) > 0)) or
    (thread_id  is not null and post_id is null and public.is_dm_member(thread_id))
  )
);

drop policy if exists posts_select on public.posts;
create policy posts_select on public.posts for select to authenticated using (public.can_view_channel(channel_id));
drop policy if exists posts_insert on public.posts;
create policy posts_insert on public.posts for insert to authenticated with check (
  author_id = auth.uid() and not pinned and not locked
  and public.channel_kind(channel_id) = 'forum' and public.can_post(channel_id, false)
);
drop policy if exists posts_update on public.posts;
create policy posts_update on public.posts for update to authenticated
  using (author_id = auth.uid() or public.has_perm(public.channel_server(channel_id), 128))
  with check (author_id = auth.uid() or public.has_perm(public.channel_server(channel_id), 128));
drop policy if exists posts_delete on public.posts;
create policy posts_delete on public.posts for delete to authenticated
  using (author_id = auth.uid() or public.has_perm(public.channel_server(channel_id), 128));

drop policy if exists follows_select on public.channel_follows;
create policy follows_select on public.channel_follows for select to authenticated
  using (public.can_view_channel(source_id) or public.can_view_channel(target_id));
drop policy if exists follows_delete on public.channel_follows;
create policy follows_delete on public.channel_follows for delete to authenticated
  using (public.has_perm(public.channel_server(target_id), 8) or public.has_perm(public.channel_server(source_id), 8));

drop policy if exists emojis_select on public.server_emojis;
create policy emojis_select on public.server_emojis for select to authenticated using (true);
drop policy if exists emojis_insert on public.server_emojis;
create policy emojis_insert on public.server_emojis for insert to authenticated with check (
  created_by = auth.uid() and public.has_perm(server_id, 131072)
  and (select count(*) from public.server_emojis e where e.server_id = server_emojis.server_id) < 100
);
drop policy if exists emojis_update on public.server_emojis;
create policy emojis_update on public.server_emojis for update to authenticated
  using (public.has_perm(server_id, 131072)) with check (public.has_perm(server_id, 131072));
drop policy if exists emojis_delete on public.server_emojis;
create policy emojis_delete on public.server_emojis for delete to authenticated using (public.has_perm(server_id, 131072));

drop policy if exists stickers_select on public.server_stickers;
create policy stickers_select on public.server_stickers for select to authenticated using (true);
drop policy if exists stickers_insert on public.server_stickers;
create policy stickers_insert on public.server_stickers for insert to authenticated with check (
  created_by = auth.uid() and public.has_perm(server_id, 131072)
  and (select count(*) from public.server_stickers e where e.server_id = server_stickers.server_id) < 30
);
drop policy if exists stickers_update on public.server_stickers;
create policy stickers_update on public.server_stickers for update to authenticated
  using (public.has_perm(server_id, 131072)) with check (public.has_perm(server_id, 131072));
drop policy if exists stickers_delete on public.server_stickers;
create policy stickers_delete on public.server_stickers for delete to authenticated using (public.has_perm(server_id, 131072));

drop policy if exists audit_select on public.audit_log;
create policy audit_select on public.audit_log for select to authenticated using (public.is_moderator(server_id));

-- Colonnes modifiables directement
grant select, insert, update, delete on public.posts, public.server_emojis, public.server_stickers to authenticated;
grant select, delete on public.channel_follows to authenticated;
grant select on public.audit_log to authenticated;
revoke insert, update, delete on public.audit_log from authenticated;
revoke update on public.posts from authenticated;
grant update (title, tags) on public.posts to authenticated;
revoke update on public.server_emojis from authenticated;
grant update (name) on public.server_emojis to authenticated;
revoke update on public.server_stickers from authenticated;
grant update (name) on public.server_stickers to authenticated;
grant update (name, icon_url, description, banner_url, banner_color, default_permissions) on public.servers to authenticated;
grant update (username, display_name, avatar_url, status_text, banner_url, banner_color, bio, pronouns,
              theme_colors, avatar_decoration, name_style)
  on public.profiles to authenticated;

-- Temps réel pour les nouvelles tables
do $$
declare t text;
begin
  foreach t in array array['posts', 'server_emojis', 'server_stickers', 'channel_follows'] loop
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- =====================================================================
--  VERSION 1.5 — fils de discussion, non-lus synchronisés, préférences
--  (notifications, dossiers), mentions de rôle, sondages, évènements,
--  soundboard, webhooks et bots
-- =====================================================================
--  Nouvelles permissions :
--   262144 Gérer les évènements   524288 Gérer les webhooks et bots

-- Préférences synchronisées entre tes PC (notifications, dossiers de serveurs…)
create table if not exists public.user_prefs (
  user_id    uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- Non-lus synchronisés : dernière lecture par conversation (c:salon, t:privé, p:fil)
create table if not exists public.read_states (
  user_id      uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  key          text not null check (char_length(key) <= 40),
  last_read_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- Dernier message de chaque salon (pour savoir ce qui est non lu au démarrage)
alter table public.channels add column if not exists last_message_at timestamptz;

-- Fils de discussion dans les salons textuels (réutilisent les publications)
alter table public.posts add column if not exists parent_message uuid references public.messages (id) on delete set null;
alter table public.posts add column if not exists kind text not null default 'post';
do $$ begin
  alter table public.posts add constraint posts_kind_check check (kind in ('post', 'thread'));
exception when duplicate_object then null; end $$;
create index if not exists posts_parent on public.posts (parent_message);

-- Mentions de rôle (@Modo)
alter table public.roles add column if not exists mentionable boolean not null default true;

-- Sondages, embeds (webhooks) et messages de bot
alter table public.messages add column if not exists poll jsonb;
alter table public.messages add column if not exists embeds jsonb;
alter table public.messages add column if not exists bot jsonb;

create table if not exists public.poll_votes (
  message_id uuid not null references public.messages (id) on delete cascade,
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  option_id  text not null check (char_length(option_id) <= 16),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id, option_id)
);

-- Évènements planifiés
create table if not exists public.server_events (
  id          uuid primary key default gen_random_uuid(),
  server_id   uuid not null references public.servers (id) on delete cascade,
  channel_id  uuid references public.channels (id) on delete set null,
  title       text not null check (char_length(title) between 1 and 100),
  description text not null default '' check (char_length(description) <= 1000),
  location    text not null default '' check (char_length(location) <= 100),
  starts_at   timestamptz not null,
  ends_at     timestamptz,
  image_url   text,
  created_by  uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists server_events_server on public.server_events (server_id, starts_at);
create table if not exists public.event_interests (
  event_id   uuid not null references public.server_events (id) on delete cascade,
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (event_id, user_id)
);

-- Soundboard
create table if not exists public.server_sounds (
  id         uuid primary key default gen_random_uuid(),
  server_id  uuid not null references public.servers (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 32),
  emoji      text not null default '' check (char_length(emoji) <= 8),
  url        text not null,
  volume     real not null default 1 check (volume between 0 and 2),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

-- Webhooks : une adresse secrète pour poster dans un salon depuis l'extérieur
create table if not exists public.webhooks (
  id         uuid primary key default gen_random_uuid(),
  server_id  uuid not null references public.servers (id) on delete cascade,
  channel_id uuid not null references public.channels (id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 80),
  avatar_url text,
  token      text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

-- Bots simples du serveur : message de bienvenue, réponses automatiques
alter table public.servers add column if not exists bot_settings jsonb not null default '{}'::jsonb;

-- ----------------------------------------------------------------------
--  Fonctions version 1.5
-- ----------------------------------------------------------------------
create or replace function public.post_open(cid uuid, pid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from posts p where p.id = pid and p.channel_id = cid
    and (not p.locked or public.has_perm(public.channel_server(cid), 128)));
$$;

-- Écrire : salon, fil (forum ou salon textuel), annonces
create or replace function public.can_post_message(cid uuid, pid uuid, with_files boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select public.can_post(cid, with_files) and case public.channel_kind(cid)
    when 'forum' then pid is not null and public.post_open(cid, pid)
    when 'announcement' then (pid is null and public.has_perm(public.channel_server(cid), 65536)) or (pid is not null and public.post_open(cid, pid))
    else pid is null or public.post_open(cid, pid)
  end;
$$;

create or replace function public.server_of_message(mid uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select c.server_id from messages m join channels c on c.id = m.channel_id where m.id = mid;
$$;

create or replace function public.has_voted(mid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from poll_votes where message_id = mid and user_id = auth.uid());
$$;

-- Bot du serveur : insère un message « BOT » (auteur technique : le propriétaire)
create or replace function public.bot_say(cid uuid, txt text, botname text, avatar text, reply uuid, extra jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare mid uuid := gen_random_uuid(); owner uuid;
begin
  select s.owner_id into owner from channels c join servers s on s.id = c.server_id where c.id = cid;
  if owner is null then return null; end if;
  insert into messages (id, channel_id, author_id, content, reply_to, bot, embeds, created_at)
  values (mid, cid, owner, left(coalesce(txt, ''), 4000), reply,
          jsonb_build_object('name', left(coalesce(nullif(botname, ''), 'Bot'), 80), 'avatar', avatar) || coalesce(extra, '{}'::jsonb),
          null, clock_timestamp() + interval '1 millisecond');
  return mid;
end $$;
revoke execute on function public.bot_say(uuid, text, text, text, uuid, jsonb) from public, anon, authenticated;

-- Webhook : POST /rest/v1/rpc/webhook_post (clé publique « anon ») ou via la fonction Edge « midcord-webhook »
create or replace function public.webhook_post(token text, content text default '', username text default null,
                                               avatar_url text default null, embeds jsonb default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare w webhooks%rowtype; owner uuid; mid uuid := gen_random_uuid(); recent int;
begin
  select * into w from webhooks where webhooks.token = webhook_post.token;
  if w.id is null then raise exception 'Webhook inconnu'; end if;
  select count(*) into recent from messages where channel_id = w.channel_id and bot->>'webhook' = w.id::text and created_at > now() - interval '1 minute';
  if recent >= 30 then raise exception 'Trop de messages : 30 par minute maximum'; end if;
  if coalesce(content, '') = '' and (embeds is null or jsonb_array_length(embeds) = 0) then raise exception 'Message vide'; end if;
  select owner_id into owner from servers where id = w.server_id;
  insert into messages (id, channel_id, author_id, content, bot, embeds)
  values (mid, w.channel_id, coalesce(w.created_by, owner), left(coalesce(content, ''), 4000),
          jsonb_build_object('name', left(coalesce(nullif(username, ''), w.name), 80), 'avatar', coalesce(avatar_url, w.avatar_url), 'webhook', w.id),
          case when embeds is null then null else (select jsonb_agg(e) from (select e from jsonb_array_elements(embeds) e limit 10) x) end);
  return mid;
end $$;
grant execute on function public.webhook_post(text, text, text, text, jsonb) to anon, authenticated;

-- Nouveau jeton (l'ancienne adresse ne marche plus)
create or replace function public.webhook_reset(wid uuid) returns text
language plpgsql security definer set search_path = public as $$
declare t text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if not exists (select 1 from webhooks where id = wid and has_perm(server_id, 524288)) then raise exception 'Permission refusée'; end if;
  update webhooks set token = t where id = wid;
  return t;
end $$;
grant execute on function public.webhook_reset(uuid) to authenticated;

-- ----------------------------------------------------------------------
--  Déclencheurs version 1.5
-- ----------------------------------------------------------------------
-- Date du dernier message de chaque salon
create or replace function public.on_channel_activity() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.channel_id is not null and new.post_id is null then
    update channels set last_message_at = new.created_at where id = new.channel_id;
  end if;
  return null;
end $$;
drop trigger if exists channel_activity on public.messages;
create trigger channel_activity after insert on public.messages for each row execute function public.on_channel_activity();

-- Bots : réponses automatiques
create or replace function public.on_bot_message() returns trigger
language plpgsql security definer set search_path = public as $$
declare cfg jsonb; r jsonb; trig text; txt text; hit boolean; srv servers%rowtype; chname text;
begin
  if new.channel_id is null or new.bot is not null or new.crosspost is not null or coalesce(new.content, '') = '' then return null; end if;
  select s.* into srv from channels c join servers s on s.id = c.server_id where c.id = new.channel_id;
  cfg := srv.bot_settings;
  if cfg is null or jsonb_typeof(cfg->'responses') <> 'array' then return null; end if;
  select name into chname from channels where id = new.channel_id;
  for r in select * from jsonb_array_elements(cfg->'responses') limit 30 loop
    trig := lower(coalesce(r->>'trigger', ''));
    if trig = '' then continue; end if;
    hit := case coalesce(r->>'match', 'contains')
      when 'exact' then lower(trim(new.content)) = trig
      when 'starts' then lower(new.content) like trig || '%'
      else position(trig in lower(new.content)) > 0 end;
    if hit then
      txt := replace(replace(replace(coalesce(r->>'reply', ''), '{user}', '@' || coalesce((select username from profiles where id = new.author_id), '?')),
                     '{server}', srv.name), '{channel}', '#' || chname);
      txt := replace(txt, '{dé}', (1 + floor(random() * 6))::int::text);
      if txt <> '' then perform bot_say(new.channel_id, txt, cfg->>'name', cfg->>'avatar', new.id, '{"kind":"bot"}'); end if;
      exit;
    end if;
  end loop;
  return null;
end $$;
drop trigger if exists bot_message on public.messages;
create trigger bot_message after insert on public.messages for each row execute function public.on_bot_message();

-- Bots : message de bienvenue
create or replace function public.on_bot_welcome() returns trigger
language plpgsql security definer set search_path = public as $$
declare cfg jsonb; cid uuid; txt text; srv servers%rowtype;
begin
  select * into srv from servers where id = new.server_id;
  cfg := srv.bot_settings -> 'welcome';
  if cfg is null or coalesce((cfg->>'on')::boolean, false) = false then return null; end if;
  begin cid := (cfg->>'channel_id')::uuid; exception when others then return null; end;
  if not exists (select 1 from channels where id = cid and server_id = new.server_id and kind = 'text') then return null; end if;
  txt := replace(replace(coalesce(cfg->>'text', 'Bienvenue {user} !'), '{user}', '@' || coalesce((select username from profiles where id = new.user_id), '?')), '{server}', srv.name);
  perform bot_say(cid, txt, srv.bot_settings->>'name', srv.bot_settings->>'avatar', null, '{"kind":"bot"}');
  return null;
end $$;
drop trigger if exists bot_welcome on public.server_members;
create trigger bot_welcome after insert on public.server_members for each row execute function public.on_bot_welcome();

-- ----------------------------------------------------------------------
--  Règles de sécurité version 1.5
-- ----------------------------------------------------------------------
alter table public.user_prefs      enable row level security;
alter table public.read_states     enable row level security;
alter table public.poll_votes      enable row level security;
alter table public.server_events   enable row level security;
alter table public.event_interests enable row level security;
alter table public.server_sounds   enable row level security;
alter table public.webhooks        enable row level security;

drop policy if exists prefs_all on public.user_prefs;
create policy prefs_all on public.user_prefs for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists reads_all on public.read_states;
create policy reads_all on public.read_states for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Messages : les bots, webhooks et annonces publiées ne s'écrivent pas à la main
drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages for insert to authenticated with check (
  author_id = auth.uid() and crosspost is null and published_at is null and bot is null and embeds is null and (
    (channel_id is not null and public.can_post_message(channel_id, post_id, jsonb_array_length(attachments) > 0)) or
    (thread_id  is not null and post_id is null and public.is_dm_member(thread_id))
  )
);

-- Fils : dans les forums et les salons textuels / d'annonces
drop policy if exists posts_insert on public.posts;
create policy posts_insert on public.posts for insert to authenticated with check (
  author_id = auth.uid() and not pinned and not locked and public.can_post(channel_id, false) and (
    (kind = 'post' and public.channel_kind(channel_id) = 'forum') or
    (kind = 'thread' and public.channel_kind(channel_id) in ('text', 'announcement')
      and (parent_message is null or exists (select 1 from public.messages m where m.id = parent_message and m.channel_id = posts.channel_id and m.post_id is null)))
  )
);

-- Sondages : un vote par option, une seule option si ce n'est pas un choix multiple, pas après la fin
drop policy if exists votes_select on public.poll_votes;
create policy votes_select on public.poll_votes for select to authenticated
  using (exists (select 1 from public.messages m where m.id = message_id));
drop policy if exists votes_insert on public.poll_votes;
create policy votes_insert on public.poll_votes for insert to authenticated with check (
  user_id = auth.uid() and exists (
    select 1 from public.messages m where m.id = message_id and m.poll is not null
      and (m.poll->>'ends_at' is null or (m.poll->>'ends_at')::timestamptz > now())
      and exists (select 1 from jsonb_array_elements(m.poll->'options') o where o->>'id' = option_id)
      and (coalesce((m.poll->>'multi')::boolean, false) or not public.has_voted(m.id))
  )
);
drop policy if exists votes_delete on public.poll_votes;
create policy votes_delete on public.poll_votes for delete to authenticated using (user_id = auth.uid());

drop policy if exists events_select on public.server_events;
create policy events_select on public.server_events for select to authenticated using (public.is_server_member(server_id));
drop policy if exists events_insert on public.server_events;
create policy events_insert on public.server_events for insert to authenticated
  with check (created_by = auth.uid() and public.has_perm(server_id, 262144));
drop policy if exists events_update on public.server_events;
create policy events_update on public.server_events for update to authenticated
  using (created_by = auth.uid() or public.has_perm(server_id, 262144)) with check (public.is_server_member(server_id));
drop policy if exists events_delete on public.server_events;
create policy events_delete on public.server_events for delete to authenticated
  using (created_by = auth.uid() or public.has_perm(server_id, 262144));

drop policy if exists interests_select on public.event_interests;
create policy interests_select on public.event_interests for select to authenticated
  using (exists (select 1 from public.server_events e where e.id = event_id));
drop policy if exists interests_insert on public.event_interests;
create policy interests_insert on public.event_interests for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.server_events e where e.id = event_id));
drop policy if exists interests_delete on public.event_interests;
create policy interests_delete on public.event_interests for delete to authenticated using (user_id = auth.uid());

drop policy if exists sounds_select on public.server_sounds;
create policy sounds_select on public.server_sounds for select to authenticated using (public.is_server_member(server_id));
drop policy if exists sounds_insert on public.server_sounds;
create policy sounds_insert on public.server_sounds for insert to authenticated with check (
  created_by = auth.uid() and public.has_perm(server_id, 131072)
  and (select count(*) from public.server_sounds x where x.server_id = server_sounds.server_id) < 24
);
drop policy if exists sounds_update on public.server_sounds;
create policy sounds_update on public.server_sounds for update to authenticated
  using (public.has_perm(server_id, 131072)) with check (public.has_perm(server_id, 131072));
drop policy if exists sounds_delete on public.server_sounds;
create policy sounds_delete on public.server_sounds for delete to authenticated using (public.has_perm(server_id, 131072));

drop policy if exists webhooks_select on public.webhooks;
create policy webhooks_select on public.webhooks for select to authenticated using (public.has_perm(server_id, 524288));
drop policy if exists webhooks_insert on public.webhooks;
create policy webhooks_insert on public.webhooks for insert to authenticated with check (
  created_by = auth.uid() and public.has_perm(server_id, 524288) and public.channel_server(channel_id) = server_id
  and (select count(*) from public.webhooks x where x.server_id = webhooks.server_id) < 15
);
drop policy if exists webhooks_update on public.webhooks;
create policy webhooks_update on public.webhooks for update to authenticated
  using (public.has_perm(server_id, 524288)) with check (public.has_perm(server_id, 524288) and public.channel_server(channel_id) = server_id);
drop policy if exists webhooks_delete on public.webhooks;
create policy webhooks_delete on public.webhooks for delete to authenticated using (public.has_perm(server_id, 524288));

grant select, insert, update, delete on public.user_prefs, public.read_states to authenticated;
grant select, insert, delete on public.poll_votes, public.event_interests to authenticated;
grant select, insert, update, delete on public.server_events, public.server_sounds, public.webhooks to authenticated;
revoke update on public.webhooks from authenticated;
grant update (name, avatar_url, channel_id) on public.webhooks to authenticated;
revoke update on public.server_sounds from authenticated;
grant update (name, emoji, volume) on public.server_sounds to authenticated;
revoke update on public.posts from authenticated;
grant update (title, tags) on public.posts to authenticated;
grant update (name, icon_url, description, banner_url, banner_color, default_permissions, bot_settings) on public.servers to authenticated;

do $$
declare t text;
begin
  foreach t in array array['user_prefs', 'poll_votes', 'server_events', 'event_interests', 'server_sounds'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- =====================================================================
--  VERSION 1.6 — nameplates (décor derrière le pseudo)
-- =====================================================================
alter table public.profiles add column if not exists nameplate text;
do $$ begin
  alter table public.profiles add constraint profiles_nameplate_len check (char_length(nameplate) <= 24);
exception when duplicate_object then null; end $$;
grant update (username, display_name, avatar_url, status_text, banner_url, banner_color, bio, pronouns,
              theme_colors, avatar_decoration, name_style, nameplate)
  on public.profiles to authenticated;

-- =====================================================================
--  VERSION 1.7 — cadres et nameplates importés (Better Midcord Studio)
--  Le dessin est mis en ligne dans « attachments » ; le profil garde son adresse.
-- =====================================================================
alter table public.profiles add column if not exists custom_frame text;
alter table public.profiles add column if not exists custom_nameplate text;
do $$ begin
  alter table public.profiles add constraint profiles_custom_frame_url check (custom_frame is null or (char_length(custom_frame) <= 600 and custom_frame like '%/storage/v1/object/public/attachments/%'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.profiles add constraint profiles_custom_nameplate_url check (custom_nameplate is null or (char_length(custom_nameplate) <= 600 and custom_nameplate like '%/storage/v1/object/public/attachments/%'));
exception when duplicate_object then null; end $$;
grant update (username, display_name, avatar_url, status_text, banner_url, banner_color, bio, pronouns,
              theme_colors, avatar_decoration, name_style, nameplate, custom_frame, custom_nameplate)
  on public.profiles to authenticated;

-- =====================================================================
--  VERSION 1.8 — AutoMod, accueil et règles, rôles par réaction
--  (Midcord 1.8.0 ; les mini-jeux n'ont besoin de rien dans la base)
-- =====================================================================

-- Rôles qu'on peut s'attribuer soi-même (accueil, réactions) : aucune permission de gestion
create or replace function public.self_assignable_role(rid uuid, sid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from roles where id = rid and server_id = sid and (permissions & 983295) = 0);
$$;

-- ----------------------------------------------------------------------
--  AutoMod : réglages (lisibles seulement par les modérateurs)
--  config = {
--    words:    { on, list: ["mot", "début*"] },
--    links:    { on, allow: ["youtube.com", …] },
--    mentions: { on, max: 5 },
--    spam:     { on, count: 5, seconds: 8, repeat: true, timeout: 5 },
--    newcomers:{ on, account_minutes: 60, member_minutes: 10 },
--    raid:     { on, joins: 10, seconds: 60, minutes: 15 }
--  }
-- ----------------------------------------------------------------------
create table if not exists public.server_automod (
  server_id  uuid primary key references public.servers (id) on delete cascade,
  config     jsonb not null default '{}'::jsonb,
  raid_until timestamptz,
  updated_at timestamptz not null default now()
);
do $$ begin
  alter table public.server_automod add constraint automod_config_size check (pg_column_size(config) < 32000);
exception when duplicate_object then null; end $$;

-- Dernier message bloqué pour chacun (pour lui dire pourquoi)
create table if not exists public.automod_last (
  user_id   uuid primary key references public.profiles (id) on delete cascade,
  server_id uuid,
  rule      text not null,
  info      text,
  minutes   int,
  at        timestamptz not null default now()
);

create index if not exists messages_author_recent on public.messages (author_id, created_at desc);

-- Texte comparable : minuscules, sans accents
create or replace function public.automod_norm(t text) returns text
language sql immutable as $$
  select translate(lower(coalesce(t, '')), 'àâäáãåçéèêëíìîïñóòôöõúùûüýÿ', 'aaaaaaceeeeiiiinooooouuuuyy');
$$;

-- Mot interdit → motif : mot entier, « * » = n'importe quelle suite de lettres
create or replace function public.automod_pattern(w text) returns text
language sql immutable as $$
  select '(^|[^a-z0-9])' || replace(regexp_replace(public.automod_norm(trim(w)), '([.+?^$(){}|\[\]\\])', '\\\1', 'g'), '*', '[a-z0-9]*') || '($|[^a-z0-9])';
$$;

-- Contenu interdit (mots, liens, mentions) : renvoie {règle, détail} ou null
create or replace function public.automod_content(cfg jsonb, content text) returns text[]
language plpgsql stable set search_path = public as $$
declare txt text := public.automod_norm(content); w text; m text[]; dom text; ok boolean; d text; n int;
begin
  if coalesce((cfg->'words'->>'on')::boolean, false) then
    for w in select jsonb_array_elements_text(coalesce(cfg->'words'->'list', '[]'::jsonb)) loop
      if char_length(trim(w)) > 0 and txt ~ public.automod_pattern(w) then return array['word', w]; end if;
    end loop;
  end if;
  if coalesce((cfg->'links'->>'on')::boolean, false) then
    for m in select regexp_matches(coalesce(content, ''), '(?:https?://|www\.)([A-Za-z0-9.-]+)', 'gi') loop
      dom := lower(regexp_replace(m[1], '^www\.', ''));
      ok := false;
      for d in select lower(trim(jsonb_array_elements_text(coalesce(cfg->'links'->'allow', '[]'::jsonb)))) loop
        d := regexp_replace(d, '^(https?://)?(www\.)?', '');
        if d <> '' and (dom = d or dom like '%.' || d) then ok := true; exit; end if;
      end loop;
      if not ok then return array['link', dom]; end if;
    end loop;
  end if;
  if coalesce((cfg->'mentions'->>'on')::boolean, false) then
    n := (char_length(coalesce(content, '')) - char_length(replace(coalesce(content, ''), '<@', ''))) / 2
       + (char_length(coalesce(content, '')) - char_length(replace(coalesce(content, ''), '@everyone', ''))) / 9;
    if n > greatest(1, coalesce((cfg->'mentions'->>'max')::int, 5)) then return array['mentions', n::text]; end if;
  end if;
  return null;
end $$;

-- Avant chaque message de salon : règles du serveur, nouveaux venus, contenu, spam
create or replace function public.automod_message() returns trigger
language plpgsql security definer set search_path = public as $$
declare sid uuid; cfg jsonb; mem server_members%rowtype; ob jsonb; hit text[]; rule text; info text; mins int := 0;
        tout int := 0; n int; secs int;
begin
  if new.channel_id is null or new.bot is not null or new.crosspost is not null or new.published_at is not null then return new; end if;
  sid := channel_server(new.channel_id);
  if sid is null or new.author_id is distinct from auth.uid() then return new; end if;
  -- le propriétaire et les modérateurs (Gérer le serveur / les messages) ne sont jamais bloqués
  if public.has_perm(sid, 2) or public.has_perm(sid, 128) then return new; end if;
  select * into mem from server_members where server_id = sid and user_id = new.author_id;
  if mem.user_id is null then return new; end if; -- la règle d'accès refusera de toute façon

  -- Règles à accepter (accueil)
  select onboarding into ob from servers where id = sid;
  if coalesce((ob->>'on')::boolean, false) and jsonb_array_length(coalesce(ob->'rules', '[]'::jsonb)) > 0 and mem.rules_accepted_at is null then
    rule := 'rules';
  end if;

  select config into cfg from server_automod where server_id = sid;
  cfg := coalesce(cfg, '{}'::jsonb);

  -- Comptes ou arrivées trop récents
  if rule is null and coalesce((cfg->'newcomers'->>'on')::boolean, false) then
    n := coalesce((cfg->'newcomers'->>'account_minutes')::int, 0);
    mins := ceil(extract(epoch from ((select created_at from profiles where id = new.author_id) + make_interval(mins => n) - now())) / 60);
    if n > 0 and mins > 0 then rule := 'new_account'; end if;
    if rule is null then
      n := coalesce((cfg->'newcomers'->>'member_minutes')::int, 0);
      mins := ceil(extract(epoch from (mem.joined_at + make_interval(mins => n) - now())) / 60);
      if n > 0 and mins > 0 then rule := 'new_member'; end if;
    end if;
  end if;

  -- Mots, liens, mentions
  if rule is null then
    hit := public.automod_content(cfg, new.content);
    if hit is not null then rule := hit[1]; info := hit[2]; end if;
  end if;

  -- Spam : trop de messages d'affilée, ou le même message répété
  if rule is null and coalesce((cfg->'spam'->>'on')::boolean, false) then
    secs := greatest(2, least(120, coalesce((cfg->'spam'->>'seconds')::int, 8)));
    select count(*) into n from messages m join channels c on c.id = m.channel_id
     where m.author_id = new.author_id and c.server_id = sid and m.created_at > now() - make_interval(secs => secs);
    if n >= greatest(2, coalesce((cfg->'spam'->>'count')::int, 5)) then rule := 'spam'; end if;
    if rule is null and coalesce((cfg->'spam'->>'repeat')::boolean, true) and char_length(trim(new.content)) > 0 then
      select count(*) into n from messages m join channels c on c.id = m.channel_id
       where m.author_id = new.author_id and c.server_id = sid and m.created_at > now() - interval '60 seconds'
         and public.automod_norm(trim(m.content)) = public.automod_norm(trim(new.content));
      if n >= 2 then rule := 'repeat'; end if;
    end if;
    if rule in ('spam', 'repeat') then tout := greatest(0, least(1440, coalesce((cfg->'spam'->>'timeout')::int, 5))); end if;
  end if;

  if rule is null then return new; end if;

  insert into automod_last (user_id, server_id, rule, info, minutes, at)
  values (new.author_id, sid, rule, info, case when rule in ('new_account', 'new_member') then mins else tout end, now())
  on conflict (user_id) do update set server_id = excluded.server_id, rule = excluded.rule, info = excluded.info, minutes = excluded.minutes, at = excluded.at;
  if rule not in ('rules', 'new_account', 'new_member') then
    insert into audit_log (server_id, actor_id, action, target_id, details) values (sid, null, 'automod', new.author_id, jsonb_build_object(
      'rule', rule, 'info', info, 'channel', (select name from channels where id = new.channel_id), 'content', left(new.content, 200), 'timeout', tout));
  end if;
  if tout > 0 then
    update server_members set timeout_until = greatest(coalesce(timeout_until, now()), now() + make_interval(mins => tout))
     where server_id = sid and user_id = new.author_id;
  end if;
  return null; -- message non enregistré
end $$;
drop trigger if exists automod_message on public.messages;
create trigger automod_message before insert on public.messages for each row execute function public.automod_message();

-- Modifier un message ne permet pas de contourner les mots et liens interdits
create or replace function public.automod_edit() returns trigger
language plpgsql security definer set search_path = public as $$
declare sid uuid; hit text[];
begin
  if new.content is not distinct from old.content or new.channel_id is null then return new; end if;
  sid := channel_server(new.channel_id);
  if sid is null or public.has_perm(sid, 2) or public.has_perm(sid, 128) then return new; end if;
  hit := public.automod_content((select config from server_automod where server_id = sid), new.content);
  if hit is not null then
    raise exception 'AutoMod : %', case hit[1] when 'word' then 'ce message contient un mot interdit sur ce serveur.'
      when 'link' then 'les liens vers ' || hit[2] || ' ne sont pas autorisés sur ce serveur.' else 'trop de mentions dans ce message.' end;
  end if;
  return new;
end $$;
drop trigger if exists automod_edit on public.messages;
create trigger automod_edit before update of content on public.messages for each row execute function public.automod_edit();

-- Pourquoi mon dernier message n'est pas passé
create or replace function public.automod_reason(sid uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('rule', rule, 'info', info, 'minutes', minutes)
    from automod_last where user_id = auth.uid() and server_id = sid and at > now() - interval '30 seconds';
$$;

-- Anti-raid : fin de la protection à la main
create or replace function public.automod_end_raid(sid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_moderator(sid) then raise exception 'Permission refusée'; end if;
  update server_automod set raid_until = null where server_id = sid;
  perform log_action(sid, 'automod_raid_end', null, '{}');
end $$;

-- Rejoindre : bannis refusés, et anti-raid (trop d'arrivées d'un coup = portes fermées un moment)
create or replace function public.join_server(code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare sid uuid; inv invites%rowtype; c text := lower(trim(code)); am server_automod%rowtype; n int; secs int;
begin
  if auth.uid() is null then raise exception 'Non connecté'; end if;
  select id into sid from servers where invite_code = c;
  if sid is null then
    select * into inv from invites where lower(invites.code) = c;
    if inv.code is null then raise exception 'Code d''invitation invalide'; end if;
    if inv.expires_at is not null and inv.expires_at < now() then raise exception 'Cette invitation a expiré'; end if;
    if inv.max_uses is not null and inv.uses >= inv.max_uses then raise exception 'Cette invitation a déjà servi le nombre de fois prévu'; end if;
    sid := inv.server_id;
  end if;
  if exists (select 1 from bans where server_id = sid and user_id = auth.uid()) then
    raise exception 'Tu as été banni de ce serveur';
  end if;
  if exists (select 1 from server_members where server_id = sid and user_id = auth.uid()) then return sid; end if;
  select * into am from server_automod where server_id = sid;
  if am.raid_until is not null and am.raid_until > now() then
    raise exception 'Ce serveur n''accepte pas de nouveaux membres pour le moment (protection anti-raid). Réessaie dans quelques minutes.';
  end if;
  insert into server_members (server_id, user_id) values (sid, auth.uid());
  if inv.code is not null then update invites set uses = uses + 1 where invites.code = inv.code; end if;
  if coalesce((am.config->'raid'->>'on')::boolean, false) then
    secs := greatest(10, least(600, coalesce((am.config->'raid'->>'seconds')::int, 60)));
    select count(*) into n from server_members where server_id = sid and joined_at > now() - make_interval(secs => secs);
    if n >= greatest(3, coalesce((am.config->'raid'->>'joins')::int, 10)) then
      update server_automod set raid_until = now() + make_interval(mins => greatest(1, least(1440, coalesce((am.config->'raid'->>'minutes')::int, 15))))
       where server_id = sid;
      insert into audit_log (server_id, actor_id, action, target_id, details)
      values (sid, null, 'automod_raid', null, jsonb_build_object('joins', n, 'seconds', secs, 'minutes', coalesce((am.config->'raid'->>'minutes')::int, 15)));
    end if;
  end if;
  return sid;
end $$;

-- ----------------------------------------------------------------------
--  Accueil : message, règles à accepter, questions qui donnent des rôles
--  onboarding = { on, welcome, rules: ["…"], questions: [{ id, title, multi,
--                 options: [{ id, label, emoji, role_id }] }] }
-- ----------------------------------------------------------------------
alter table public.servers add column if not exists onboarding jsonb;
do $$ begin
  alter table public.servers add constraint servers_onboarding_size check (onboarding is null or pg_column_size(onboarding) < 32000);
exception when duplicate_object then null; end $$;
alter table public.server_members add column if not exists rules_accepted_at timestamptz;

create or replace function public.complete_onboarding(sid uuid, picks text[]) returns int
language plpgsql security definer set search_path = public as $$
declare ob jsonb; opt jsonb; rid uuid; managed uuid[] := '{}'; chosen uuid[] := '{}'; n int := 0;
begin
  if not exists (select 1 from server_members where server_id = sid and user_id = auth.uid()) then
    raise exception 'Tu n''es pas membre de ce serveur';
  end if;
  select onboarding into ob from servers where id = sid;
  for opt in select o from jsonb_array_elements(coalesce(ob->'questions', '[]'::jsonb)) q, jsonb_array_elements(coalesce(q->'options', '[]'::jsonb)) o loop
    begin rid := (opt->>'role_id')::uuid; exception when others then rid := null; end;
    if rid is null or not public.self_assignable_role(rid, sid) then continue; end if;
    managed := managed || rid;
    if (opt->>'id') = any(coalesce(picks, '{}')) then chosen := chosen || rid; end if;
  end loop;
  perform set_config('midcord.quiet', '1', true); -- pas dans le journal de modération
  delete from member_roles where server_id = sid and user_id = auth.uid() and role_id = any(managed) and not (role_id = any(chosen));
  insert into member_roles (server_id, user_id, role_id) select sid, auth.uid(), r from unnest(chosen) r on conflict do nothing;
  get diagnostics n = row_count;
  perform set_config('midcord.quiet', '', true);
  update server_members set rules_accepted_at = coalesce(rules_accepted_at, now()) where server_id = sid and user_id = auth.uid();
  return n;
end $$;

-- ----------------------------------------------------------------------
--  Rôles par réaction : réagir avec l'émoji donne le rôle, retirer la réaction le retire
-- ----------------------------------------------------------------------
create table if not exists public.reaction_roles (
  message_id uuid not null references public.messages (id) on delete cascade,
  emoji      text not null check (char_length(emoji) between 1 and 64),
  role_id    uuid not null references public.roles (id) on delete cascade,
  server_id  uuid not null references public.servers (id) on delete cascade,
  primary key (message_id, emoji)
);
create index if not exists reaction_roles_server on public.reaction_roles (server_id);

create or replace function public.on_reaction_role() returns trigger
language plpgsql security definer set search_path = public as $$
declare rr reaction_roles%rowtype;
begin
  if tg_op = 'INSERT' then
    select * into rr from reaction_roles where message_id = new.message_id and emoji = new.emoji;
  else
    if not exists (select 1 from messages where id = old.message_id) then return null; end if; -- message supprimé : on garde les rôles
    select * into rr from reaction_roles where message_id = old.message_id and emoji = old.emoji;
  end if;
  if rr.role_id is null or not public.self_assignable_role(rr.role_id, rr.server_id) then return null; end if;
  perform set_config('midcord.quiet', '1', true);
  if tg_op = 'INSERT' then
    if exists (select 1 from server_members where server_id = rr.server_id and user_id = new.user_id) then
      insert into member_roles (server_id, user_id, role_id) values (rr.server_id, new.user_id, rr.role_id) on conflict do nothing;
    end if;
  else
    delete from member_roles where user_id = old.user_id and role_id = rr.role_id;
  end if;
  perform set_config('midcord.quiet', '', true);
  return null;
end $$;
drop trigger if exists reaction_role on public.reactions;
create trigger reaction_role after insert or delete on public.reactions for each row execute function public.on_reaction_role();

-- ----------------------------------------------------------------------
--  Règles de sécurité version 1.8
-- ----------------------------------------------------------------------
alter table public.server_automod enable row level security;
alter table public.automod_last   enable row level security;
alter table public.reaction_roles enable row level security;

drop policy if exists automod_select on public.server_automod;
create policy automod_select on public.server_automod for select to authenticated using (public.is_moderator(server_id));
drop policy if exists automod_insert on public.server_automod;
create policy automod_insert on public.server_automod for insert to authenticated
  with check (public.has_perm(server_id, 2) and raid_until is null);
drop policy if exists automod_update on public.server_automod;
create policy automod_update on public.server_automod for update to authenticated
  using (public.has_perm(server_id, 2)) with check (public.has_perm(server_id, 2));

drop policy if exists automod_last_select on public.automod_last;
create policy automod_last_select on public.automod_last for select to authenticated using (user_id = auth.uid());

drop policy if exists rr_select on public.reaction_roles;
create policy rr_select on public.reaction_roles for select to authenticated using (public.is_server_member(server_id));
drop policy if exists rr_insert on public.reaction_roles;
create policy rr_insert on public.reaction_roles for insert to authenticated with check (
  public.has_perm(server_id, 4) and public.can_manage_role(role_id) and public.self_assignable_role(role_id, server_id)
  and public.server_of_message(message_id) = server_id
);
drop policy if exists rr_delete on public.reaction_roles;
create policy rr_delete on public.reaction_roles for delete to authenticated using (public.has_perm(server_id, 4));

grant select, insert, update on public.server_automod to authenticated;
revoke update on public.server_automod from authenticated;
grant update (config, updated_at) on public.server_automod to authenticated;
grant select on public.automod_last to authenticated;
grant select, insert, delete on public.reaction_roles to authenticated;
grant update (name, icon_url, description, banner_url, banner_color, default_permissions, bot_settings, onboarding) on public.servers to authenticated;
grant execute on function public.complete_onboarding(uuid, text[]) to authenticated;
grant execute on function public.automod_reason(uuid) to authenticated;
grant execute on function public.automod_end_raid(uuid) to authenticated;
grant execute on function public.join_server(text) to authenticated;
revoke execute on function public.automod_message() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['reaction_roles'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ======================================================================
--  Version 1.9 : recherche avancée, messages programmés, rappels
-- ======================================================================

-- ----------------------------------------------------------------------
--  Recherche avancée : from:, in:, has:, before:, after:, during:
--  Les règles de lecture des messages s'appliquent (security invoker) :
--  on ne trouve que ce qu'on a le droit de lire.
-- ----------------------------------------------------------------------
do $$
begin
  create extension if not exists pg_trgm;
  create index if not exists messages_content_trgm on public.messages using gin (content gin_trgm_ops);
exception when others then
  raise notice 'Index de recherche non créé (%), la recherche marche quand même.', sqlerrm;
end $$;

drop function if exists public.search_messages(uuid[], uuid, text[], uuid[], text[], timestamptz, timestamptz, int);
create or replace function public.search_messages(
  p_channels uuid[]      default null,  -- salons où chercher (serveur)
  p_thread   uuid        default null,  -- ou un message privé
  p_words    text[]      default '{}',  -- chaque mot (ou « expression ») doit apparaître
  p_authors  uuid[]      default null,  -- from:
  p_has      text[]      default '{}',  -- has: image, video, link, file, pin
  p_before   timestamptz default null,
  p_after    timestamptz default null,
  p_limit    int         default 100
) returns setof public.messages
language sql stable security invoker set search_path = public as $$
  select m.* from messages m
  where (p_thread is not null or p_channels is not null)
    and (p_thread is null or m.thread_id = p_thread)
    and (p_channels is null or m.channel_id = any (p_channels))
    and not exists (
      select 1 from unnest(coalesce(p_words, '{}')) w
      where w <> '' and m.content not ilike '%' || replace(replace(replace(w, '\', '\\'), '%', '\%'), '_', '\_') || '%')
    and (p_authors is null or m.author_id = any (p_authors))
    and (p_before is null or m.created_at < p_before)
    and (p_after is null or m.created_at >= p_after)
    and (not ('image' = any (coalesce(p_has, '{}'))) or m.content ~* 'https?://\S+\.(png|jpe?g|gif|webp|avif)' or exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(m.attachments) = 'array' then m.attachments else '[]'::jsonb end) a
      where a->>'type' like 'image/%'))
    and (not ('video' = any (coalesce(p_has, '{}'))) or m.content ~* '(youtube\.com/watch|youtu\.be/|\.(mp4|webm)(\?|$|\s))' or exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(m.attachments) = 'array' then m.attachments else '[]'::jsonb end) a
      where a->>'type' like 'video/%'))
    and (not ('link' = any (coalesce(p_has, '{}'))) or m.content ~* 'https?://')
    and (not ('file' = any (coalesce(p_has, '{}'))) or (jsonb_typeof(m.attachments) = 'array' and jsonb_array_length(m.attachments) > 0))
    and (not ('pin' = any (coalesce(p_has, '{}'))) or m.pinned)
  order by m.created_at desc
  limit least(greatest(coalesce(p_limit, 100), 1), 200)
$$;
grant execute on function public.search_messages(uuid[], uuid, text[], uuid[], text[], timestamptz, timestamptz, int) to authenticated;

-- ----------------------------------------------------------------------
--  Messages programmés (« Envoyer demain à 9 h »)
--  Envoyés par pg_cron chaque minute, même si Midcord est fermé.
--  Sans pg_cron, Midcord les envoie lui-même dès qu'il est ouvert.
--  Au moment de l'envoi, toutes les règles s'appliquent comme pour un
--  message écrit à la main (droit d'écrire, exclusion, AutoMod…).
-- ----------------------------------------------------------------------
create table if not exists public.scheduled_messages (
  id          uuid primary key default gen_random_uuid(),
  author_id   uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  channel_id  uuid references public.channels (id) on delete cascade,
  thread_id   uuid references public.dm_threads (id) on delete cascade,
  post_id     uuid references public.posts (id) on delete cascade,
  content     text not null default '' check (char_length(content) <= 4000),
  attachments jsonb not null default '[]'::jsonb,
  reply_to    uuid references public.messages (id) on delete set null,
  send_at     timestamptz not null,
  status      text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  error       text,
  message_id  uuid,
  created_at  timestamptz not null default now(),
  check ((channel_id is null) <> (thread_id is null))
);
create index if not exists scheduled_due on public.scheduled_messages (send_at) where status = 'pending';
create index if not exists scheduled_author on public.scheduled_messages (author_id, send_at);

-- Envoie un message programmé (ou « Envoyer maintenant »), avec les droits de son auteur
create or replace function public.deliver_scheduled(sid uuid) returns text
language plpgsql security invoker set search_path = public as $$
declare
  r scheduled_messages;
  mid uuid;
begin
  select * into r from scheduled_messages where id = sid and status = 'pending' for update skip locked;
  if not found then return 'skip'; end if;
  begin
    insert into messages (author_id, channel_id, thread_id, post_id, content, attachments, reply_to)
    values (r.author_id, r.channel_id, r.thread_id, r.post_id, r.content, r.attachments, r.reply_to)
    returning id into mid;
  exception when others then
    update scheduled_messages
       set status = 'failed',
           error = case when sqlstate = '42501' then 'Tu n''avais plus le droit d''écrire ici au moment de l''envoi.' else left(sqlerrm, 300) end
     where id = sid;
    return 'failed';
  end;
  if mid is null then
    update scheduled_messages set status = 'failed', error = 'Bloqué par l''AutoMod du serveur.' where id = sid;
    return 'failed';
  end if;
  update scheduled_messages set status = 'sent', message_id = mid, error = null where id = sid;
  return 'sent';
end $$;

-- Appelée par Midcord quand il est ouvert (seulement ses propres messages)
create or replace function public.send_my_scheduled() returns int
language plpgsql security invoker set search_path = public as $$
declare
  r record;
  n int := 0;
begin
  if auth.uid() is null then return 0; end if;
  for r in select id from scheduled_messages
            where author_id = auth.uid() and status = 'pending' and send_at <= now()
            order by send_at limit 20 loop
    if deliver_scheduled(r.id) = 'sent' then n := n + 1; end if;
  end loop;
  return n;
end $$;

-- Appelée par pg_cron : chaque message part avec l'identité de son auteur
create or replace function public.send_all_scheduled() returns int
language plpgsql security invoker set search_path = public as $$
declare
  r record;
  n int := 0;
  res text;
begin
  for r in select id, author_id from scheduled_messages
            where status = 'pending' and send_at <= now()
            order by send_at limit 200 loop
    perform set_config('request.jwt.claims', json_build_object('sub', r.author_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', r.author_id::text, true);
    set local role authenticated;
    begin
      res := deliver_scheduled(r.id);
    exception when others then
      res := 'failed';
    end;
    reset role;
    if res = 'sent' then n := n + 1; end if;
  end loop;
  perform set_config('request.jwt.claims', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  return n;
end $$;

do $$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'pg_cron indisponible : les messages programmés partiront quand Midcord est ouvert.';
  end;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.unschedule(jobid) from cron.job where jobname = 'midcord-messages-programmes';
      perform cron.schedule('midcord-messages-programmes', '* * * * *', 'select public.send_all_scheduled()');
    exception when others then
      raise notice 'Tâche pg_cron non créée (%) : les messages programmés partiront quand Midcord est ouvert.', sqlerrm;
    end;
  end if;
end $$;

-- ----------------------------------------------------------------------
--  Rappels (« Rappelle-moi ce message dans 1 heure ») : visibles par soi seul
-- ----------------------------------------------------------------------
create table if not exists public.message_reminders (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  message_id uuid not null references public.messages (id) on delete cascade,
  remind_at  timestamptz not null,
  done       boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists reminders_user on public.message_reminders (user_id, done, remind_at);

-- ----------------------------------------------------------------------
--  Règles de sécurité version 1.9
-- ----------------------------------------------------------------------
alter table public.scheduled_messages enable row level security;
alter table public.message_reminders  enable row level security;

drop policy if exists scheduled_select on public.scheduled_messages;
create policy scheduled_select on public.scheduled_messages for select to authenticated using (author_id = auth.uid());
drop policy if exists scheduled_insert on public.scheduled_messages;
create policy scheduled_insert on public.scheduled_messages for insert to authenticated with check (
  author_id = auth.uid() and status = 'pending'
  and send_at > now() - interval '1 minute' and send_at < now() + interval '1 year'
  and (
    (channel_id is not null and public.can_access_channel(channel_id)) or
    (thread_id  is not null and post_id is null and public.is_dm_member(thread_id))
  )
  and (select count(*) from public.scheduled_messages s where s.author_id = auth.uid() and s.status = 'pending') < 100
);
drop policy if exists scheduled_update on public.scheduled_messages;
create policy scheduled_update on public.scheduled_messages for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid());
drop policy if exists scheduled_delete on public.scheduled_messages;
create policy scheduled_delete on public.scheduled_messages for delete to authenticated using (author_id = auth.uid());

drop policy if exists reminders_select on public.message_reminders;
create policy reminders_select on public.message_reminders for select to authenticated using (user_id = auth.uid());
drop policy if exists reminders_insert on public.message_reminders;
create policy reminders_insert on public.message_reminders for insert to authenticated with check (
  user_id = auth.uid() and remind_at < now() + interval '1 year'
  and exists (select 1 from public.messages m where m.id = message_id)
  and (select count(*) from public.message_reminders x where x.user_id = auth.uid() and not x.done) < 200
);
drop policy if exists reminders_update on public.message_reminders;
create policy reminders_update on public.message_reminders for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists reminders_delete on public.message_reminders;
create policy reminders_delete on public.message_reminders for delete to authenticated using (user_id = auth.uid());

grant select, insert, update, delete on public.scheduled_messages to authenticated;
grant select, insert, update, delete on public.message_reminders to authenticated;
grant execute on function public.deliver_scheduled(uuid) to authenticated;
grant execute on function public.send_my_scheduled() to authenticated;
revoke execute on function public.send_all_scheduled() from public, anon, authenticated;
