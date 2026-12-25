-- ==========================================================================
-- NeuralDesk database schema
-- Run this whole file once in the Supabase SQL Editor.
-- It is safe to run again: it uses IF NOT EXISTS and DROP ... IF EXISTS.
-- ==========================================================================


-- --------------------------------------------------------------------------
-- 1. TABLES
-- --------------------------------------------------------------------------

-- One profile per auth user. The id is the same as auth.users.id.
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text not null default '' check (char_length(full_name) <= 80),
  email       text,
  created_at  timestamptz not null default now()
);

-- A chat thread that belongs to one user.
create table if not exists public.conversations (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  title       text not null default 'New conversation'
              check (char_length(title) between 1 and 120),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- One message inside a conversation.
-- user_id is stored so ownership can be checked directly, and the policies
-- also check the parent conversation so a message cannot be attached to
-- someone else's thread.
create table if not exists public.messages (
  id               uuid primary key default gen_random_uuid(),
  conversation_id  uuid not null references public.conversations (id) on delete cascade,
  user_id          uuid not null references auth.users (id) on delete cascade,
  role             text not null check (role in ('user', 'assistant')),
  content          text not null check (char_length(content) between 1 and 50000),
  created_at       timestamptz not null default now()
);

-- One settings row per user. user_id is UNIQUE so the Settings page can upsert.
create table if not exists public.user_settings (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null unique references auth.users (id) on delete cascade,
  theme          text not null default 'system' check (theme in ('system', 'dark', 'light')),
  voice_enabled  boolean not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);


-- --------------------------------------------------------------------------
-- 2. INDEXES
-- --------------------------------------------------------------------------

-- Sidebar: a user's conversations, newest first
create index if not exists idx_conversations_user_updated
  on public.conversations (user_id, updated_at desc);

-- Chat view: messages in a conversation, oldest first
create index if not exists idx_messages_conversation_created
  on public.messages (conversation_id, created_at);

-- Ownership lookups on messages
create index if not exists idx_messages_user
  on public.messages (user_id);


-- --------------------------------------------------------------------------
-- 3. HELPER: keep updated_at current
-- --------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_conversations_updated_at on public.conversations;
create trigger trg_conversations_updated_at
  before update on public.conversations
  for each row execute function public.set_updated_at();

drop trigger if exists trg_user_settings_updated_at on public.user_settings;
create trigger trg_user_settings_updated_at
  before update on public.user_settings
  for each row execute function public.set_updated_at();


-- --------------------------------------------------------------------------
-- 4. SIGNUP TRIGGER: create profile and settings rows for every new user
-- security definer lets the function write to public tables when the
-- trigger fires during signup. search_path is fixed to avoid hijacking.
-- --------------------------------------------------------------------------

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    new.email
  )
  on conflict (id) do nothing;

  insert into public.user_settings (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();


-- --------------------------------------------------------------------------
-- 5. ENABLE ROW LEVEL SECURITY ON EVERY TABLE
-- Without RLS enabled, the publishable key could read every row.
-- --------------------------------------------------------------------------

alter table public.profiles       enable row level security;
alter table public.conversations  enable row level security;
alter table public.messages       enable row level security;
alter table public.user_settings  enable row level security;


-- --------------------------------------------------------------------------
-- 6. POLICIES: profiles
-- A user can only see and change their own profile row.
-- --------------------------------------------------------------------------

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles for select
  to authenticated
  using (id = auth.uid());

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own"
  on public.profiles for insert
  to authenticated
  with check (id = auth.uid());

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

drop policy if exists "profiles_delete_own" on public.profiles;
create policy "profiles_delete_own"
  on public.profiles for delete
  to authenticated
  using (id = auth.uid());


-- --------------------------------------------------------------------------
-- 7. POLICIES: conversations
-- --------------------------------------------------------------------------

drop policy if exists "conversations_select_own" on public.conversations;
create policy "conversations_select_own"
  on public.conversations for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "conversations_insert_own" on public.conversations;
create policy "conversations_insert_own"
  on public.conversations for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "conversations_update_own" on public.conversations;
create policy "conversations_update_own"
  on public.conversations for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "conversations_delete_own" on public.conversations;
create policy "conversations_delete_own"
  on public.conversations for delete
  to authenticated
  using (user_id = auth.uid());


-- --------------------------------------------------------------------------
-- 8. POLICIES: messages
-- A message is accessible only when the logged-in user owns it AND owns
-- the conversation it belongs to.
-- --------------------------------------------------------------------------

drop policy if exists "messages_select_own" on public.messages;
create policy "messages_select_own"
  on public.messages for select
  to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1
      from public.conversations c
      where c.id = messages.conversation_id
        and c.user_id = auth.uid()
    )
  );

drop policy if exists "messages_insert_own" on public.messages;
create policy "messages_insert_own"
  on public.messages for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1
      from public.conversations c
      where c.id = messages.conversation_id
        and c.user_id = auth.uid()
    )
  );

drop policy if exists "messages_update_own" on public.messages;
create policy "messages_update_own"
  on public.messages for update
  to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1
      from public.conversations c
      where c.id = messages.conversation_id
        and c.user_id = auth.uid()
    )
  )
  with check (
    user_id = auth.uid()
    and exists (
      select 1
      from public.conversations c
      where c.id = messages.conversation_id
        and c.user_id = auth.uid()
    )
  );

drop policy if exists "messages_delete_own" on public.messages;
create policy "messages_delete_own"
  on public.messages for delete
  to authenticated
  using (
    user_id = auth.uid()
    and exists (
      select 1
      from public.conversations c
      where c.id = messages.conversation_id
        and c.user_id = auth.uid()
    )
  );


-- --------------------------------------------------------------------------
-- 9. POLICIES: user_settings
-- --------------------------------------------------------------------------

drop policy if exists "user_settings_select_own" on public.user_settings;
create policy "user_settings_select_own"
  on public.user_settings for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "user_settings_insert_own" on public.user_settings;
create policy "user_settings_insert_own"
  on public.user_settings for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "user_settings_update_own" on public.user_settings;
create policy "user_settings_update_own"
  on public.user_settings for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "user_settings_delete_own" on public.user_settings;
create policy "user_settings_delete_own"
  on public.user_settings for delete
  to authenticated
  using (user_id = auth.uid());


-- --------------------------------------------------------------------------
-- 10. BACKFILL: create missing rows for users who registered before this
-- schema existed. Safe to run more than once.
-- --------------------------------------------------------------------------

insert into public.profiles (id, full_name, email)
select u.id, coalesce(u.raw_user_meta_data ->> 'full_name', ''), u.email
from auth.users u
on conflict (id) do nothing;

insert into public.user_settings (user_id)
select u.id
from auth.users u
on conflict (user_id) do nothing;