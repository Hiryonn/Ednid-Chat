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
