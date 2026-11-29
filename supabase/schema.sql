-- =====================================================================
--  Ednid Chat — base de données Supabase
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
