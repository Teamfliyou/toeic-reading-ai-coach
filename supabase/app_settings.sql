-- Réglages du site (IA choisie par l'administrateur) et cours dédiés des élèves.
-- À exécuter une fois dans l'éditeur SQL Supabase. Les clés API des fournisseurs
-- ne sont JAMAIS stockées ici : elles restent dans les variables d'environnement.

create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text
);
alter table public.app_settings enable row level security;
revoke all on table public.app_settings from anon, authenticated;
-- Aucune policy publique : seul le service_role du serveur lit et écrit ce réglage.

create table if not exists public.user_courses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null,
  title text not null,
  content jsonb not null,
  mistakes_count integer not null default 0,
  ai_model text,
  created_at timestamptz not null default now()
);
create index if not exists user_courses_user_created_idx on public.user_courses (user_id, created_at desc);
alter table public.user_courses enable row level security;
revoke all on table public.user_courses from anon, authenticated;
grant select, delete on table public.user_courses to authenticated;
drop policy if exists "user_courses_select_own" on public.user_courses;
create policy "user_courses_select_own" on public.user_courses
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "user_courses_delete_own" on public.user_courses;
create policy "user_courses_delete_own" on public.user_courses
  for delete to authenticated using ((select auth.uid()) = user_id);
-- Les cours sont créés par le serveur (service_role) après analyse par l'IA.
