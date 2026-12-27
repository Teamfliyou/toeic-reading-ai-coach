-- Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
-- FICHIER GÉNÉRÉ par scripts/build-production-sql.mjs : ne pas modifier à la main.
-- À coller en entier dans Supabase > SQL Editor > Run. Peut être relancé sans risque.

-- ===== ai_explanations.sql =====
-- Migrations IA pour TOEIC Reading AI Coach / Lernoviq.
-- À exécuter dans l'éditeur SQL de votre projet Supabase.
--
-- Objets :
--   * ai_explanations : historique + cache partagé des explications IA ;
--   * ai_daily_usage  : quota quotidien par acteur (utilisateur ou IP) ;
--   * ai_usage_events : journal des réservations (débit/minute + budget) ;
--   * ai_budget       : budget mensuel (coupe-circuit).
--
-- Sécurité : ces tables ne sont accessibles qu'au serveur (service_role),
-- exactement comme public.lexora_admin_users. Aucune politique RLS publique.

create extension if not exists pgcrypto;

-- 1) Historique + cache partagé des explications ---------------------------
create table if not exists public.ai_explanations (
  id uuid primary key default gen_random_uuid(),
  question_id text not null,
  selected_key char(1) not null check (selected_key in ('A','B','C','D')),
  prompt_version text not null,
  model text not null,
  payload jsonb not null,
  lesson jsonb,
  user_id uuid,
  prompt_tokens int,
  completion_tokens int,
  cache_hit_tokens int,
  cost_usd numeric(12,8),
  hits int not null default 0,
  created_at timestamptz not null default now(),
  unique (question_id, selected_key, prompt_version, model)
);
create index if not exists idx_ai_explanations_lookup
  on public.ai_explanations (question_id, selected_key, prompt_version, model);

-- 2) Quota quotidien par acteur (utilisateur connecté ou IP) ---------------
create table if not exists public.ai_daily_usage (
  actor text not null,
  day date not null,
  used int not null default 0,
  primary key (actor, day)
);

-- 3) Journal des réservations ---------------------------------------------
create table if not exists public.ai_usage_events (
  id uuid primary key default gen_random_uuid(),
  actor text not null,
  status text not null default 'pending'
    check (status in ('pending','succeeded','failed','released')),
  reserved_usd numeric(12,8) not null default 0,
  actual_usd numeric(12,8),
  created_at timestamptz not null default now(),
  finalized_at timestamptz
);
create index if not exists idx_ai_usage_events_actor_time
  on public.ai_usage_events (actor, created_at desc);

-- 4) Budget mensuel --------------------------------------------------------
create table if not exists public.ai_budget (
  month text primary key,
  limit_usd numeric(12,4) not null,
  suspend_usd numeric(12,4) not null,
  spent_usd numeric(12,8) not null default 0,
  updated_at timestamptz not null default now()
);

-- Sécurité : service_role uniquement --------------------------------------
alter table public.ai_explanations enable row level security;
alter table public.ai_daily_usage enable row level security;
alter table public.ai_usage_events enable row level security;
alter table public.ai_budget enable row level security;

revoke all on table public.ai_explanations from anon, authenticated;
revoke all on table public.ai_daily_usage from anon, authenticated;
revoke all on table public.ai_usage_events from anon, authenticated;
revoke all on table public.ai_budget from anon, authenticated;

-- Incrémente le compteur d'utilisation du cache ---------------------------
create or replace function public.ai_touch_explanation(p_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.ai_explanations set hits = hits + 1 where id = p_id;
$$;

-- Réservation atomique : unicité en vol + budget + débit + quota ----------
create or replace function public.ai_reserve_explain(
  p_actor text,
  p_daily_limit int,
  p_per_minute int,
  p_window_seconds int,
  p_estimated_usd numeric,
  p_month text,
  p_limit_usd numeric,
  p_suspend_usd numeric
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_spent numeric;
  v_used int;
  v_recent int;
  v_inflight int;
  v_event uuid;
begin
  -- Ligne budgétaire du mois, créée à la volée puis verrouillée : le verrou
  -- sérialise les requêtes simultanées et empêche tout dépassement.
  insert into public.ai_budget (month, limit_usd, suspend_usd, spent_usd)
    values (p_month, p_limit_usd, p_suspend_usd, 0)
    on conflict (month) do nothing;

  select spent_usd into v_spent
    from public.ai_budget where month = p_month for update;

  -- Une seule explication en vol par acteur (limite de concurrence).
  select count(*) into v_inflight
    from public.ai_usage_events
    where actor = p_actor and status = 'pending';
  if v_inflight > 0 then
    return jsonb_build_object('ok', false, 'reason', 'in_flight');
  end if;

  -- Budget : suspension avant la limite dure.
  if v_spent >= p_suspend_usd or v_spent + p_estimated_usd > p_limit_usd then
    return jsonb_build_object('ok', false, 'reason', 'budget');
  end if;

  -- Débit par minute (ignoré si p_per_minute <= 0).
  if p_per_minute > 0 then
    select count(*) into v_recent
      from public.ai_usage_events
      where actor = p_actor
        and created_at > now() - make_interval(secs => p_window_seconds);
    if v_recent >= p_per_minute then
      return jsonb_build_object('ok', false, 'reason', 'rate');
    end if;
  end if;

  -- Quota quotidien (ignoré si p_daily_limit <= 0).
  if p_daily_limit > 0 then
    insert into public.ai_daily_usage (actor, day, used)
      values (p_actor, v_day, 0)
      on conflict (actor, day) do nothing;

    select used into v_used
      from public.ai_daily_usage where actor = p_actor and day = v_day for update;

    if v_used >= p_daily_limit then
      return jsonb_build_object('ok', false, 'reason', 'quota');
    end if;

    update public.ai_daily_usage set used = used + 1
      where actor = p_actor and day = v_day;
  end if;

  insert into public.ai_usage_events (actor, status, reserved_usd)
    values (p_actor, 'pending', p_estimated_usd)
    returning id into v_event;

  update public.ai_budget
    set spent_usd = spent_usd + p_estimated_usd, updated_at = now()
    where month = p_month;

  return jsonb_build_object('ok', true, 'event_id', v_event);
end;
$$;

-- Finalisation : remplace la réservation par le coût réel -----------------
create or replace function public.ai_finalize_explain(p_event uuid, p_actual_usd numeric)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reserved numeric;
  v_month text;
begin
  select e.reserved_usd, to_char(e.created_at at time zone 'utc', 'YYYY-MM')
    into v_reserved, v_month
    from public.ai_usage_events e
    where e.id = p_event and e.status = 'pending'
    for update;
  if not found then return; end if;

  update public.ai_usage_events
    set status = 'succeeded', actual_usd = p_actual_usd, finalized_at = now()
    where id = p_event;

  update public.ai_budget
    set spent_usd = greatest(0, spent_usd - v_reserved + p_actual_usd),
        updated_at = now()
    where month = v_month;
end;
$$;

-- Libération : rembourse la réservation (échec, timeout) ------------------
create or replace function public.ai_release_explain(p_event uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reserved numeric;
  v_month text;
begin
  select e.reserved_usd, to_char(e.created_at at time zone 'utc', 'YYYY-MM')
    into v_reserved, v_month
    from public.ai_usage_events e
    where e.id = p_event and e.status = 'pending'
    for update;
  if not found then return; end if;

  update public.ai_usage_events
    set status = 'released', finalized_at = now()
    where id = p_event;

  update public.ai_budget
    set spent_usd = greatest(0, spent_usd - v_reserved), updated_at = now()
    where month = v_month;
end;
$$;

-- Exécution réservée au serveur -------------------------------------------
revoke all on function public.ai_touch_explanation(uuid) from public, anon, authenticated;
revoke all on function public.ai_reserve_explain(text,int,int,int,numeric,text,numeric,numeric) from public, anon, authenticated;
revoke all on function public.ai_finalize_explain(uuid,numeric) from public, anon, authenticated;
revoke all on function public.ai_release_explain(uuid) from public, anon, authenticated;

-- ===== ai_hardening.sql =====
-- Durcissement IA + limitation distribuée de la connexion admin.
-- À exécuter APRÈS supabase/ai_explanations.sql et supabase/admin_users.sql.
-- Idempotent : peut être relancé sans risque.
--
-- Contenu :
--   * ai_usage_events : colonnes `day` / `counted_daily` (remboursement du quota) ;
--   * ai_reserve_explain : expire les réservations `pending` périmées (appel
--     serverless tué) sans rembourser le budget (prudence : l'appel a pu être
--     facturé), accepte aussi un quota pour les anonymes ;
--   * ai_release_explain : rembourse aussi le quota quotidien ;
--   * admin_login_attempts + admin_login_attempt/clear : fenêtre glissante par
--     IP et par identifiant, atomique, valable sur toutes les instances.
--
-- Sécurité : service_role uniquement (RLS activée, aucun droit anon/authenticated).

-- 1) Colonnes de suivi du quota quotidien -------------------------------------
alter table public.ai_usage_events add column if not exists day date;
alter table public.ai_usage_events add column if not exists counted_daily boolean not null default false;
create index if not exists idx_ai_usage_events_pending
  on public.ai_usage_events (created_at) where status = 'pending';

-- 2) Réservation : expiration des `pending` périmés ---------------------------
drop function if exists public.ai_reserve_explain(text,int,int,int,numeric,text,numeric,numeric);

create or replace function public.ai_reserve_explain(
  p_actor text,
  p_daily_limit int,
  p_per_minute int,
  p_window_seconds int,
  p_estimated_usd numeric,
  p_month text,
  p_limit_usd numeric,
  p_suspend_usd numeric,
  p_stale_seconds int default 120
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_spent numeric;
  v_used int;
  v_recent int;
  v_inflight int;
  v_event uuid;
  v_counted boolean := false;
begin
  insert into public.ai_budget (month, limit_usd, suspend_usd, spent_usd)
    values (p_month, p_limit_usd, p_suspend_usd, 0)
    on conflict (month) do nothing;

  -- Le verrou sur la ligne budgétaire sérialise les réservations simultanées.
  select spent_usd into v_spent
    from public.ai_budget where month = p_month for update;

  -- Réservations périmées (fonction tuée avant finalize/release) : marquées
  -- « failed ». Le budget réservé n'est PAS remboursé (l'appel a pu être facturé).
  update public.ai_usage_events
    set status = 'failed', finalized_at = now()
    where status = 'pending'
      and created_at < now() - make_interval(secs => greatest(p_stale_seconds, 30));

  select count(*) into v_inflight
    from public.ai_usage_events
    where actor = p_actor and status = 'pending';
  if v_inflight > 0 then
    return jsonb_build_object('ok', false, 'reason', 'in_flight');
  end if;

  if v_spent >= p_suspend_usd or v_spent + p_estimated_usd > p_limit_usd then
    return jsonb_build_object('ok', false, 'reason', 'budget');
  end if;

  if p_per_minute > 0 then
    select count(*) into v_recent
      from public.ai_usage_events
      where actor = p_actor
        and status in ('pending','succeeded')
        and created_at > now() - make_interval(secs => p_window_seconds);
    if v_recent >= p_per_minute then
      return jsonb_build_object('ok', false, 'reason', 'rate');
    end if;
  end if;

  if p_daily_limit > 0 then
    insert into public.ai_daily_usage (actor, day, used)
      values (p_actor, v_day, 0)
      on conflict (actor, day) do nothing;

    select used into v_used
      from public.ai_daily_usage where actor = p_actor and day = v_day for update;

    if v_used >= p_daily_limit then
      return jsonb_build_object('ok', false, 'reason', 'quota');
    end if;

    update public.ai_daily_usage set used = used + 1
      where actor = p_actor and day = v_day;
    v_counted := true;
  end if;

  insert into public.ai_usage_events (actor, status, reserved_usd, day, counted_daily)
    values (p_actor, 'pending', p_estimated_usd, v_day, v_counted)
    returning id into v_event;

  update public.ai_budget
    set spent_usd = spent_usd + p_estimated_usd, updated_at = now()
    where month = p_month;

  return jsonb_build_object('ok', true, 'event_id', v_event);
end;
$$;

-- 3) Libération : rembourse le budget ET le quota quotidien ---------------------
create or replace function public.ai_release_explain(p_event uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reserved numeric;
  v_month text;
  v_actor text;
  v_day date;
  v_counted boolean;
begin
  select e.reserved_usd, to_char(e.created_at at time zone 'utc', 'YYYY-MM'),
         e.actor, e.day, e.counted_daily
    into v_reserved, v_month, v_actor, v_day, v_counted
    from public.ai_usage_events e
    where e.id = p_event and e.status = 'pending'
    for update;
  if not found then return; end if;

  update public.ai_usage_events
    set status = 'released', finalized_at = now()
    where id = p_event;

  update public.ai_budget
    set spent_usd = greatest(0, spent_usd - v_reserved), updated_at = now()
    where month = v_month;

  if v_counted and v_day is not null then
    update public.ai_daily_usage set used = greatest(0, used - 1)
      where actor = v_actor and day = v_day;
  end if;
end;
$$;

-- 4) Limitation distribuée de la connexion admin ------------------------------
create table if not exists public.admin_login_attempts (
  id uuid primary key default gen_random_uuid(),
  ip text not null,
  username text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_admin_login_attempts_ip on public.admin_login_attempts (ip, created_at desc);
create index if not exists idx_admin_login_attempts_user on public.admin_login_attempts (username, created_at desc);

alter table public.admin_login_attempts enable row level security;
revoke all on table public.admin_login_attempts from anon, authenticated;

-- Enregistre une tentative et indique si elle est autorisée (fenêtre glissante
-- par IP et par identifiant). Une tentative réussie est retirée via
-- admin_login_clear : seuls les échecs comptent durablement.
create or replace function public.admin_login_attempt(
  p_ip text,
  p_username text,
  p_max_ip int,
  p_max_user int,
  p_window_seconds int
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_since timestamptz := now() - make_interval(secs => p_window_seconds);
  v_ip_count int;
  v_user_count int;
  v_oldest timestamptz;
  v_id uuid;
begin
  -- Sérialise les tentatives concurrentes sur la même IP / le même identifiant.
  perform pg_advisory_xact_lock(hashtext('admin_login_ip:' || p_ip));
  perform pg_advisory_xact_lock(hashtext('admin_login_user:' || p_username));

  delete from public.admin_login_attempts where created_at < now() - interval '1 day';

  select count(*), min(created_at) into v_ip_count, v_oldest
    from public.admin_login_attempts where ip = p_ip and created_at > v_since;
  select count(*) into v_user_count
    from public.admin_login_attempts where username = p_username and created_at > v_since;

  if v_ip_count >= p_max_ip or v_user_count >= p_max_user then
    return jsonb_build_object(
      'ok', false,
      'retry_after',
      greatest(1, ceil(extract(epoch from (coalesce(v_oldest, now()) + make_interval(secs => p_window_seconds) - now())))::int)
    );
  end if;

  insert into public.admin_login_attempts (ip, username) values (p_ip, p_username)
    returning id into v_id;
  return jsonb_build_object('ok', true, 'attempt_id', v_id);
end;
$$;

create or replace function public.admin_login_clear(p_attempt uuid)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.admin_login_attempts where id = p_attempt;
$$;

-- Exécution réservée au serveur -------------------------------------------
revoke all on function public.ai_reserve_explain(text,int,int,int,numeric,text,numeric,numeric,int) from public, anon, authenticated;
revoke all on function public.ai_release_explain(uuid) from public, anon, authenticated;
revoke all on function public.admin_login_attempt(text,text,int,int,int) from public, anon, authenticated;
revoke all on function public.admin_login_clear(uuid) from public, anon, authenticated;

-- ===== user_data.sql =====
-- Données personnelles des utilisateurs connectés : historique des tentatives et
-- cartes de révision espacée (Leitner). À exécuter dans l'éditeur SQL Supabase.
-- Idempotent.
--
-- Contrairement aux tables IA, ces tables sont lues et écrites DIRECTEMENT par
-- le navigateur avec le jeton de l'utilisateur : la sécurité repose sur la RLS
-- (chaque utilisateur ne voit et ne modifie que ses lignes). Les visiteurs
-- anonymes (rôle anon) n'ont aucun accès.

create table if not exists public.user_attempts (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  question_id text not null,
  part int not null check (part in (2, 5, 6, 7)),
  category text,
  selected_key text not null check (char_length(selected_key) = 1),
  correct boolean not null,
  time_ms int not null default 0 check (time_ms >= 0),
  mode text not null check (mode in ('practice','review','exam','diagnostic','listening')),
  created_at timestamptz not null default now()
);
create index if not exists idx_user_attempts_user_time
  on public.user_attempts (user_id, created_at desc);

create table if not exists public.user_review_cards (
  user_id uuid not null references auth.users(id) on delete cascade,
  question_id text not null,
  part int not null check (part in (2, 5, 6, 7)),
  box int not null check (box between 1 and 5),
  due timestamptz not null,
  mastered boolean not null default false,
  lapses int not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, question_id)
);

alter table public.user_attempts enable row level security;
alter table public.user_review_cards enable row level security;

revoke all on table public.user_attempts from anon;
revoke all on table public.user_review_cards from anon;
grant select, insert, delete on table public.user_attempts to authenticated;
grant select, insert, update, delete on table public.user_review_cards to authenticated;

drop policy if exists "Tentatives : lecture par le propriétaire" on public.user_attempts;
create policy "Tentatives : lecture par le propriétaire"
  on public.user_attempts for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Tentatives : ajout par le propriétaire" on public.user_attempts;
create policy "Tentatives : ajout par le propriétaire"
  on public.user_attempts for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "Tentatives : suppression par le propriétaire" on public.user_attempts;
create policy "Tentatives : suppression par le propriétaire"
  on public.user_attempts for delete to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Cartes : accès par le propriétaire" on public.user_review_cards;
create policy "Cartes : accès par le propriétaire"
  on public.user_review_cards for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ===== user_vocab.sql =====
-- Carnet de vocabulaire des utilisateurs connectés. À exécuter après user_data.sql.
-- Idempotent. Lu et écrit par le navigateur avec le jeton de l'utilisateur :
-- la RLS limite chaque utilisateur à ses propres lignes (aucun accès anonyme).
-- Les suppressions sont des « pierres tombales » (deleted = true) pour se synchroniser.

create table if not exists public.user_vocab (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  term text not null check (char_length(term) between 1 and 80),
  meaning text not null check (char_length(meaning) between 1 and 300),
  example text not null default '' check (char_length(example) <= 300),
  source_question_id text,
  box int not null check (box between 1 and 5),
  due timestamptz not null,
  mastered boolean not null default false,
  lapses int not null default 0,
  deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_user_vocab_user on public.user_vocab (user_id, updated_at desc);

alter table public.user_vocab enable row level security;
revoke all on table public.user_vocab from anon;
grant select, insert, update, delete on table public.user_vocab to authenticated;

drop policy if exists "Vocabulaire : accès par le propriétaire" on public.user_vocab;
create policy "Vocabulaire : accès par le propriétaire"
  on public.user_vocab for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ===== user_goals.sql =====
-- Objectifs d'étude des utilisateurs connectés (date d'examen, score visé, objectif
-- quotidien). À exécuter après user_data.sql. Idempotent. RLS : chaque utilisateur
-- ne voit et ne modifie que sa propre ligne ; aucun accès anonyme.

create table if not exists public.user_goals (
  user_id uuid primary key references auth.users(id) on delete cascade,
  exam_date date,
  target_score int check (target_score between 5 and 495),
  daily_goal int not null default 10 check (daily_goal between 1 and 200),
  updated_at timestamptz not null default now()
);

alter table public.user_goals enable row level security;
revoke all on table public.user_goals from anon;
grant select, insert, update, delete on table public.user_goals to authenticated;

drop policy if exists "Objectifs : accès par le propriétaire" on public.user_goals;
create policy "Objectifs : accès par le propriétaire"
  on public.user_goals for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ===== question_reports.sql =====
-- Signalements de questions erronées. À exécuter dans l'éditeur SQL Supabase. Idempotent.
--
-- Écriture et lecture par le serveur uniquement (service_role) : RLS activée,
-- aucun droit pour anon/authenticated. L'adresse IP n'est pas stockée, seulement
-- une empreinte salée (reporter_hash) servant à limiter les abus.

create table if not exists public.question_reports (
  id uuid primary key default gen_random_uuid(),
  question_id text not null,
  part int check (part in (2, 5, 6, 7)),
  question_prompt text,
  reason text not null check (reason in ('wrong_answer','typo','ambiguous','unclear_audio','other')),
  comment text not null default '' check (char_length(comment) <= 500),
  reporter_id uuid,
  reporter_hash text not null,
  status text not null default 'open' check (status in ('open','resolved','rejected')),
  handled_by text,
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_question_reports_status on public.question_reports (status, created_at desc);
create index if not exists idx_question_reports_reporter on public.question_reports (reporter_hash, created_at desc);
create index if not exists idx_question_reports_question on public.question_reports (question_id);

alter table public.question_reports enable row level security;
revoke all on table public.question_reports from anon, authenticated;

-- ===== admin_audit.sql =====
-- Journal d'audit de l'administration + préparation de la MFA (TOTP).
-- À exécuter après admin_users.sql. Idempotent. Service_role uniquement.

create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  actor_id uuid,
  actor_username text,
  action text not null,
  target text,
  details jsonb not null default '{}'::jsonb,
  ip_hash text
);
create index if not exists idx_admin_audit_at on public.admin_audit_log (at desc);
create index if not exists idx_admin_audit_action on public.admin_audit_log (action, at desc);

alter table public.admin_audit_log enable row level security;
revoke all on table public.admin_audit_log from anon, authenticated;

-- Le journal est en ajout seul : on interdit la modification et la suppression,
-- même au service_role, tant que ce déclencheur est en place (à retirer pour purger).
create or replace function public.admin_audit_immutable() returns trigger
language plpgsql as $$
begin
  raise exception 'admin_audit_log est en ajout seul';
end;
$$;
drop trigger if exists trg_admin_audit_immutable on public.admin_audit_log;
create trigger trg_admin_audit_immutable
  before update or delete on public.admin_audit_log
  for each row execute function public.admin_audit_immutable();

-- Préparation MFA (non imposée, non utilisée par la connexion pour l'instant).
-- Voir docs/admin-mfa.md : le secret doit être chiffré côté serveur avant stockage.
alter table public.lexora_admin_users add column if not exists totp_secret_enc text;
alter table public.lexora_admin_users add column if not exists totp_enabled boolean not null default false;
alter table public.lexora_admin_users add column if not exists totp_recovery_hashes text[] not null default '{}';

-- ===== listening_bank.sql =====
-- Bibliothèque centralisée du Listening (Partie 2 aujourd'hui, Parties 1, 3 et 4 demain).
-- À exécuter APRÈS supabase/question_bank.sql (réutilise bank_norm). Idempotent, non destructif.
--
-- Le fonctionnement actuel est CONSERVÉ pendant la migration : tant que cette table est vide ou
-- que Supabase est inaccessible, l'application continue de lire data/listening.json.
-- Aucun fichier audio n'est fabriqué ici : une piste n'existe que si un enregistrement (ou une
-- synthèse vocale configurée) a été fourni et référencé par son URL.

create table if not exists public.listening_tracks (
  id uuid primary key default gen_random_uuid(),
  audio_url text not null check (audio_url ~ '^(https://|/)[^ ]+[.](mp3|m4a|ogg|wav)$'),
  mime text,
  duration_ms int check (duration_ms is null or duration_ms between 500 and 600000),
  speaker text,                                    -- voix / locuteur
  language text not null default 'en',
  transcript text,                                 -- transcription de la piste
  provider text not null default 'recording' check (provider in ('recording', 'tts', 'external')),
  status text not null default 'published' check (status in ('draft', 'published', 'archived')),
  created_at timestamptz not null default now()
);
create unique index if not exists idx_listening_tracks_url on public.listening_tracks (audio_url);

create table if not exists public.listening_items (
  id uuid primary key default gen_random_uuid(),
  slug text unique,                                -- identifiant stable (ex. « l2-01 ») : clé de l'historique
  part int not null default 2 check (part in (1, 2, 3, 4)),
  prompt text not null,                            -- phrase prononcée (partie 2) ou question écrite
  transcript text,                                 -- transcription affichée après la réponse
  options jsonb not null,
  correct_key char(1) not null check (correct_key in ('A', 'B', 'C', 'D')),
  difficulty int not null default 2 check (difficulty between 1 and 3),
  category text,
  theme text,
  track_id uuid references public.listening_tracks(id) on delete set null,
  status text not null default 'draft' check (status in ('draft', 'review', 'published', 'archived')),
  source text not null default 'manual' check (source in ('json', 'import', 'manual', 'ai')),
  content_hash text,
  version int not null default 1,
  rand_key double precision not null default random(),
  needs_review boolean not null default false,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  constraint listening_options_check check (
    jsonb_typeof(options) = 'array' and jsonb_array_length(options) = case when part = 2 then 3 else 4 end
  ),
  constraint listening_correct_in_options check (
    correct_key <= case when part = 2 then 'C' else 'D' end
  )
);
create index if not exists idx_listening_pick on public.listening_items (part, rand_key) where status = 'published';
create index if not exists idx_listening_status on public.listening_items (status, part, created_at desc);
create unique index if not exists idx_listening_hash on public.listening_items (content_hash) where status <> 'archived';

create or replace function public.listening_items_biu() returns trigger
language plpgsql as $$
begin
  new.content_hash := encode(sha256(convert_to(new.part::text || '|' || public.bank_norm(new.prompt) || '|' ||
    coalesce((select string_agg(public.bank_norm(o->>'text'), '|' order by public.bank_norm(o->>'text') collate "C")
              from jsonb_array_elements(new.options) o), ''), 'UTF8')), 'hex');
  if tg_op = 'UPDATE' then
    new.updated_at := now();
    if new.prompt is distinct from old.prompt or new.options is distinct from old.options
       or new.correct_key is distinct from old.correct_key or new.transcript is distinct from old.transcript then
      new.version := old.version + 1;
    end if;
  end if;
  if new.status = 'published' and new.published_at is null then new.published_at := now(); end if;
  if new.slug is null then new.slug := 'l' || new.part || '-' || substr(new.content_hash, 1, 10); end if;
  return new;
end $$;

drop trigger if exists trg_listening_items_biu on public.listening_items;
create trigger trg_listening_items_biu before insert or update on public.listening_items
  for each row execute function public.listening_items_biu();

alter table public.listening_tracks enable row level security;
alter table public.listening_items enable row level security;
revoke all on table public.listening_tracks, public.listening_items from anon, authenticated;
grant select on table public.listening_tracks, public.listening_items to anon, authenticated;

drop policy if exists "Lecture publique des pistes publiées" on public.listening_tracks;
create policy "Lecture publique des pistes publiées" on public.listening_tracks
  for select using (status in ('published', 'archived'));
drop policy if exists "Lecture publique des exercices Listening publiés" on public.listening_items;
create policy "Lecture publique des exercices Listening publiés" on public.listening_items
  for select using (status in ('published', 'archived'));

-- Tirage d'une série (élèves) : exercices publiés, inédits d'abord, avec leur piste audio.
create or replace function public.listening_pick(
  p_part int default 2, p_limit int default 12, p_difficulty int default null, p_category text default null,
  p_exclude text[] default '{}', p_seed double precision default null
) returns jsonb language plpgsql stable as $$
declare
  v_r double precision := coalesce(p_seed, random());
  v_ids uuid[] := '{}';
  v_phase int;
  v_limit int := least(greatest(coalesce(p_limit, 12), 1), 60);
  v_ex text[] := coalesce(p_exclude, '{}');
begin
  for v_phase in 1 .. 4 loop
    exit when cardinality(v_ids) >= v_limit;
    exit when v_phase > 2 and cardinality(v_ex) = 0;
    v_ids := v_ids || array(
      select i.id from public.listening_items i
       where i.status = 'published' and i.part = p_part
         and (p_difficulty is null or i.difficulty = p_difficulty)
         and (p_category is null or i.category = p_category)
         and (cardinality(v_ex) > 0 and i.slug = any(v_ex)) = (v_phase > 2)
         and ((v_phase in (1, 3) and i.rand_key >= v_r) or (v_phase in (2, 4) and i.rand_key < v_r))
       order by i.rand_key limit v_limit - cardinality(v_ids));
  end loop;
  return jsonb_build_object('items', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', i.id, 'slug', i.slug, 'part', i.part, 'prompt', i.prompt, 'transcript', i.transcript,
      'options', i.options, 'correct_key', i.correct_key, 'difficulty', i.difficulty, 'category', i.category,
      'theme', i.theme, 'audio_url', t.audio_url, 'duration_ms', t.duration_ms) order by i.rand_key)
    from public.listening_items i left join public.listening_tracks t on t.id = i.track_id and t.status = 'published'
    where i.id = any(v_ids)), '[]'::jsonb));
end $$;

-- Insertion en masse (serveur) : [{ref, item:{slug,prompt,transcript,options,correct_key,difficulty,
-- category,theme,audio_url,duration_ms,speaker,provider,needs_review}}]. Les doublons exacts
-- (même énoncé et mêmes réponses) sont ignorés : rejouer un lot est sans danger.
create or replace function public.listening_insert_items(p_items jsonb, p_ctx jsonb) returns jsonb
language plpgsql as $$
declare
  v_it jsonb;
  v_x jsonb;
  v_track uuid;
  v_new public.listening_items;
  v_inserted int := 0;
  v_dups int := 0;
  v_results jsonb := '[]'::jsonb;
  v_status text := coalesce(p_ctx->>'status', 'draft');
  v_source text := coalesce(p_ctx->>'source', 'import');
  v_actor text := coalesce(p_ctx->>'actor', 'system');
begin
  if v_status not in ('draft', 'review') then raise exception 'Statut initial invalide'; end if;
  for v_it in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    v_x := v_it->'item';
    v_track := null;
    if nullif(v_x->>'audio_url', '') is not null then
      insert into public.listening_tracks (audio_url, duration_ms, speaker, provider, transcript, status)
        values (v_x->>'audio_url', nullif(v_x->>'duration_ms', '')::int, v_x->>'speaker',
                coalesce(nullif(v_x->>'provider', ''), 'recording'), v_x->>'transcript', 'published')
        on conflict (audio_url) do update set audio_url = excluded.audio_url
        returning id into v_track;
    end if;
    begin
      insert into public.listening_items (slug, part, prompt, transcript, options, correct_key, difficulty, category, theme,
                                          track_id, status, source, needs_review, created_by)
        values (nullif(v_x->>'slug', ''), coalesce((v_it->>'part')::int, 2), v_x->>'prompt', v_x->>'transcript', v_x->'options',
                v_x->>'correct_key', coalesce((v_x->>'difficulty')::int, 2), nullif(v_x->>'category', ''), nullif(v_x->>'theme', ''),
                v_track, v_status, v_source, coalesce((v_x->>'needs_review')::boolean, false), v_actor)
        returning * into v_new;
      v_inserted := v_inserted + 1;
      v_results := v_results || jsonb_build_object('ref', v_it->'ref', 'outcome', 'inserted', 'id', v_new.id, 'slug', v_new.slug);
    exception when unique_violation then
      v_dups := v_dups + 1;
      v_results := v_results || jsonb_build_object('ref', v_it->'ref', 'outcome', 'duplicate');
    end;
  end loop;
  return jsonb_build_object('inserted', v_inserted, 'duplicates', v_dups, 'results', v_results);
end $$;

create or replace function public.listening_set_status(p_ids uuid[], p_status text, p_actor text, p_ack boolean default false)
returns jsonb language plpgsql as $$
declare
  v_changed int := 0;
  v_skipped jsonb := '[]'::jsonb;
  v_i public.listening_items;
  v_id uuid;
begin
  if p_status not in ('draft', 'review', 'published', 'archived') then raise exception 'Statut invalide'; end if;
  foreach v_id in array p_ids loop
    select * into v_i from public.listening_items where id = v_id for update;
    if not found or v_i.status = p_status then continue; end if;
    if p_status = 'published' and v_i.needs_review and not p_ack then
      v_skipped := v_skipped || jsonb_build_object('id', v_id, 'reason', 'needs_review'); continue;
    end if;
    update public.listening_items set status = p_status,
      needs_review = case when p_status = 'published' and p_ack then false else needs_review end where id = v_id;
    v_changed := v_changed + 1;
  end loop;
  return jsonb_build_object('changed', v_changed, 'skipped', v_skipped);
end $$;

create or replace function public.listening_admin_list(p_status text default null, p_limit int default 25, p_offset int default 0)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'total', (select count(*) from public.listening_items where p_status is null or status = p_status),
    'rows', coalesce((select jsonb_agg(to_jsonb(x)) from (
        select i.id, i.slug, i.part, i.prompt, i.options, i.correct_key, i.difficulty, i.category, i.status, i.source,
               i.needs_review, i.created_at, t.audio_url
          from public.listening_items i left join public.listening_tracks t on t.id = i.track_id
         where p_status is null or i.status = p_status
         order by i.created_at desc, i.id
         limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0)) x), '[]'::jsonb))
$$;

do $$
declare f text;
begin
  foreach f in array array['listening_insert_items(jsonb,jsonb)', 'listening_set_status(uuid[],text,text,boolean)', 'listening_admin_list(text,int,int)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  execute 'revoke all on function public.listening_pick(int,int,int,text,text[],double precision) from public';
  execute 'grant execute on function public.listening_pick(int,int,int,text,text[],double precision) to anon, authenticated, service_role';
end $$;

-- ===== listening_seed.sql =====
-- Listening Partie 2 : données de départ générées depuis data/listening.json (npm run listening:generate).
-- À exécuter après supabase/listening_bank.sql. Idempotent : relancer ne crée aucun doublon (clé : slug).
-- Les exercices sont PUBLIÉS (contenu déjà validé) ; aucun fichier audio n'est créé : la synthèse vocale
-- du navigateur reste utilisée tant qu'un enregistrement n'est pas référencé (champ `audio` du JSON).

insert into public.listening_items (slug, part, prompt, transcript, options, correct_key, difficulty, category, track_id, status, source) values ('l2-01', 2, 'When does the new accountant start working here?', 'When does the new accountant start working here? A. On the second floor. B. Next Monday, I think. C. She has ten years of experience.', '[{"key":"A","text":"On the second floor."},{"key":"B","text":"Next Monday, I think."},{"key":"C","text":"She has ten years of experience."}]'::jsonb, 'B', 2, 'listening-wh', null, 'published', 'json') on conflict (slug) do nothing;
insert into public.listening_items (slug, part, prompt, transcript, options, correct_key, difficulty, category, track_id, status, source) values ('l2-02', 2, 'Where should I put these shipping boxes?', 'Where should I put these shipping boxes? A. I''d like to order two of them. B. They shipped them yesterday. C. Just leave them by the loading dock.', '[{"key":"A","text":"I''d like to order two of them."},{"key":"B","text":"They shipped them yesterday."},{"key":"C","text":"Just leave them by the loading dock."}]'::jsonb, 'C', 2, 'listening-wh', null, 'published', 'json') on conflict (slug) do nothing;
insert into public.listening_items (slug, part, prompt, transcript, options, correct_key, difficulty, category, track_id, status, source) values ('l2-03', 2, 'Who is organizing the staff retreat this year?', 'Who is organizing the staff retreat this year? A. Ms. Alvarez from Human Resources. B. In late September, I believe. C. It''s at a lakeside resort.', '[{"key":"A","text":"Ms. Alvarez from Human Resources."},{"key":"B","text":"In late September, I believe."},{"key":"C","text":"It''s at a lakeside resort."}]'::jsonb, 'A', 2, 'listening-wh', null, 'published', 'json') on conflict (slug) do nothing;
insert into public.listening_items (slug, part, prompt, transcript, options, correct_key, difficulty, category, track_id, status, source) values ('l2-04', 2, 'Why was the client meeting postponed?', 'Why was the client meeting postponed? A. At two o''clock in the afternoon. B. The presenter is stuck at the airport. C. I''ve already sent the invitation.', '[{"key":"A","text":"At two o''clock in the afternoon."},{"key":"B","text":"The presenter is stuck at the airport."},{"key":"C","text":"I''ve already sent the invitation."}]'::jsonb, 'B', 2, 'listening-wh', null, 'published', 'json') on conflict (slug) do nothing;
insert into public.listening_items (slug, part, prompt, transcript, options, correct_key, difficulty, category, track_id, status, source) values ('l2-05', 2, 'How can I reserve a conference room?', 'How can I reserve a conference room? A. Use the online booking system. B. It holds about twenty people. C. Yes, the projector works well.', '[{"key":"A","text":"Use the online booking system."},{"key":"B","text":"It holds about twenty people."},{"key":"C","text":"Yes, the projector works well."}]'::jsonb, 'A', 2, 'listening-wh', null, 'published', 'json') on conflict (slug) do nothing;
insert into public.listening_items (slug, part, prompt, transcript, options, correct_key, difficulty, category, track_id, status, source) values ('l2-06', 2, 'Have you finished the sales presentation yet?', 'Have you finished the sales presentation yet? A. Almost, I only need to add the charts. B. No, the presentation room is full. C. She presented it last year.', '[{"key":"A","text":"Almost, I only need to add the charts."},{"key":"B","text":"No, the presentation room is full."},{"key":"C","text":"She presented it last year."}]'::jsonb, 'A', 2, 'listening-yes-no', null, 'published', 'json') on conflict (slug) do nothing;
insert into public.listening_items (slug, part, prompt, transcript, options, correct_key, difficulty, category, track_id, status, source) values ('l2-07', 2, 'Is the printer on the third floor working?', 'Is the printer on the third floor working? A. I''ll print three copies. B. Yes, the third quarter was strong. C. The technician fixed it this morning.', '[{"key":"A","text":"I''ll print three copies."},{"key":"B","text":"Yes, the third quarter was strong."},{"key":"C","text":"The technician fixed it this morning."}]'::jsonb, 'C', 2, 'listening-yes-no', null, 'published', 'json') on conflict (slug) do nothing;
insert into public.listening_items (slug, part, prompt, transcript, options, correct_key, difficulty, category, track_id, status, source) values ('l2-08', 2, 'Would you like to meet on Tuesday or Wednesday?', 'Would you like to meet on Tuesday or Wednesday? A. Wednesday works better for me. B. Yes, I would like some tea. C. At the downtown office.', '[{"key":"A","text":"Wednesday works better for me."},{"key":"B","text":"Yes, I would like some tea."},{"key":"C","text":"At the downtown office."}]'::jsonb, 'A', 2, 'listening-choice', null, 'published', 'json') on conflict (slug) do nothing;
insert into public.listening_items (slug, part, prompt, transcript, options, correct_key, difficulty, category, track_id, status, source) values ('l2-09', 2, 'Should we send the contract by e-mail or by courier?', 'Should we send the contract by e-mail or by courier? A. The contract is thirty pages long. B. It needs an original signature, so by courier. C. No, I don''t have the e-mail address.', '[{"key":"A","text":"The contract is thirty pages long."},{"key":"B","text":"It needs an original signature, so by courier."},{"key":"C","text":"No, I don''t have the e-mail address."}]'::jsonb, 'B', 2, 'listening-choice', null, 'published', 'json') on conflict (slug) do nothing;
insert into public.listening_items (slug, part, prompt, transcript, options, correct_key, difficulty, category, track_id, status, source) values ('l2-10', 2, 'Could you help me carry these files to the archive room?', 'Could you help me carry these files to the archive room? A. The files are in alphabetical order. B. Yes, he carries a briefcase. C. Sure, I''ll take half of them.', '[{"key":"A","text":"The files are in alphabetical order."},{"key":"B","text":"Yes, he carries a briefcase."},{"key":"C","text":"Sure, I''ll take half of them."}]'::jsonb, 'C', 2, 'listening-request', null, 'published', 'json') on conflict (slug) do nothing;
insert into public.listening_items (slug, part, prompt, transcript, options, correct_key, difficulty, category, track_id, status, source) values ('l2-11', 2, 'Why don''t we order lunch for the training session?', 'Why don''t we order lunch for the training session? A. The training starts at nine. B. Good idea. I''ll check the menu options. C. He ordered it last week.', '[{"key":"A","text":"The training starts at nine."},{"key":"B","text":"Good idea. I''ll check the menu options."},{"key":"C","text":"He ordered it last week."}]'::jsonb, 'B', 2, 'listening-request', null, 'published', 'json') on conflict (slug) do nothing;
insert into public.listening_items (slug, part, prompt, transcript, options, correct_key, difficulty, category, track_id, status, source) values ('l2-12', 2, 'I think the projector in Room B needs a new bulb.', 'I think the projector in Room B needs a new bulb. A. Room B is on the left. B. The meeting starts in an hour. C. I''ll tell maintenance right away.', '[{"key":"A","text":"Room B is on the left."},{"key":"B","text":"The meeting starts in an hour."},{"key":"C","text":"I''ll tell maintenance right away."}]'::jsonb, 'C', 2, 'listening-statement', null, 'published', 'json') on conflict (slug) do nothing;

-- ===== app_settings.sql =====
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

-- ===== organizations.sql =====
-- Organisations (écoles, entreprises, centres de formation) et leurs élèves.
-- À exécuter dans Supabase > SQL Editor, après user_data.sql. Idempotent. Service_role uniquement :
-- les élèves et les visiteurs n'ont aucun accès à ces listes.

create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 120),
  created_by text,
  created_at timestamptz not null default now()
);
create unique index if not exists idx_organizations_name on public.organizations (lower(name));

create table if not exists public.organization_students (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null,
  first_name text not null default '',
  last_name text not null default '',
  group_name text not null default '',
  -- Vrai si le compte a été créé par l'administration : seul cas où elle peut changer son mot de passe.
  managed boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create index if not exists idx_organization_students_user on public.organization_students (user_id);

alter table public.organizations enable row level security;
alter table public.organization_students enable row level security;
revoke all on table public.organizations, public.organization_students from anon, authenticated;
grant select, insert, update, delete on table public.organizations, public.organization_students to service_role;

create or replace function public.org_save(p_id uuid, p_name text, p_actor text) returns jsonb
language plpgsql set search_path = '' as $$
declare r public.organizations;
begin
  if p_id is null then
    insert into public.organizations (name, created_by) values (p_name, p_actor) returning * into r;
  else
    update public.organizations set name = p_name where id = p_id returning * into r;
    if r.id is null then raise exception 'Organisation introuvable.'; end if;
  end if;
  return jsonb_build_object('id', r.id, 'name', r.name, 'createdAt', r.created_at);
exception when unique_violation then
  raise exception 'Une organisation porte déjà ce nom.';
end;
$$;

-- Comptes déjà inscrits parmi les adresses d'un bloc. Security definer : auth.users n'est pas exposée.
create or replace function public.org_find_accounts(p_org uuid, p_emails text[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_name text;
begin
  select name into v_name from public.organizations where id = p_org;
  if v_name is null then raise exception 'Organisation introuvable.'; end if;
  return jsonb_build_object('name', v_name, 'accounts', (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', u.id, 'email', lower(u.email),
      'managed', coalesce(u.raw_app_meta_data->>'lernoviq_managed', '') = 'true',
      'member', exists (select 1 from public.organization_students s where s.organization_id = p_org and s.user_id = u.id)
    )), '[]'::jsonb)
    from auth.users u where lower(u.email) = any(p_emails)));
end;
$$;

create or replace function public.org_add_student(
  p_org uuid, p_user uuid, p_email text, p_first text, p_last text, p_group text, p_managed boolean
) returns jsonb
language plpgsql set search_path = '' as $$
begin
  insert into public.organization_students (organization_id, user_id, email, first_name, last_name, group_name, managed)
  values (p_org, p_user, p_email, p_first, p_last, p_group, p_managed)
  on conflict (organization_id, user_id) do update set
    email = excluded.email,
    -- Une colonne absente du nouveau fichier n'efface pas l'information connue.
    first_name = coalesce(nullif(excluded.first_name, ''), organization_students.first_name),
    last_name = coalesce(nullif(excluded.last_name, ''), organization_students.last_name),
    group_name = coalesce(nullif(excluded.group_name, ''), organization_students.group_name),
    managed = excluded.managed;
  return jsonb_build_object('ok', true);
end;
$$;

-- Le compte de l'élève est conservé : seul le rattachement disparaît.
create or replace function public.org_remove_student(p_org uuid, p_user uuid) returns jsonb
language plpgsql set search_path = '' as $$
begin
  delete from public.organization_students where organization_id = p_org and user_id = p_user;
  if not found then raise exception 'Élève introuvable dans cette organisation.'; end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- ===== Gestion : fiche client, paiements, activation des comptes =====

alter table public.organizations add column if not exists status text not null default 'active';
alter table public.organizations drop constraint if exists organizations_status_check;
alter table public.organizations add constraint organizations_status_check check (status in ('trial', 'active', 'paused', 'ended'));
alter table public.organizations add column if not exists contact_name text not null default '';
alter table public.organizations add column if not exists contact_email text not null default '';
alter table public.organizations add column if not exists contact_phone text not null default '';
alter table public.organizations add column if not exists address text not null default '';
alter table public.organizations add column if not exists seats int check (seats > 0);
alter table public.organizations add column if not exists starts_on date;
alter table public.organizations add column if not exists ends_on date;
alter table public.organizations add column if not exists notes text not null default '';

-- Suivi manuel des sommes dues : aucun encaissement n'est effectué par le site.
create table if not exists public.organization_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  label text not null check (char_length(label) between 1 and 160),
  reference text not null default '',
  amount_cents bigint not null check (amount_cents between 1 and 100000000000),
  due_on date not null,
  paid_on date,
  method text not null default '' check (method in ('', 'transfer', 'card', 'check', 'cash', 'other')),
  note text not null default '',
  created_by text,
  created_at timestamptz not null default now()
);
-- L'école signale son virement ; l'administration confirme ensuite que l'argent est bien arrivé.
alter table public.organization_payments add column if not exists declared_on date;
alter table public.organization_payments add column if not exists declared_method text not null default '';
-- Accès d'un seul élève suspendu par son établissement ; ses progrès sont conservés.
alter table public.organization_students add column if not exists suspended boolean not null default false;
create index if not exists idx_organization_payments_org on public.organization_payments (organization_id, due_on desc);

-- Lien d'activation : l'élève choisit lui-même son mot de passe. Seule l'empreinte du lien est conservée.
create table if not exists public.student_activations (
  user_id uuid primary key references auth.users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.organization_payments enable row level security;
alter table public.student_activations enable row level security;
revoke all on table public.organization_payments, public.student_activations from anon, authenticated;
grant select, insert, update, delete on table public.organization_payments, public.student_activations to service_role;

create or replace function public.org_today() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'Europe/Paris')::date $$;

create or replace function public.org_list() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id, 'name', o.name, 'createdAt', o.created_at, 'status', o.status,
    'contactName', o.contact_name, 'contactEmail', o.contact_email, 'contactPhone', o.contact_phone,
    'address', o.address, 'seats', o.seats, 'startsOn', o.starts_on, 'endsOn', o.ends_on, 'notes', o.notes,
    'students', s.students, 'groups', s.groups,
    'payments', p.payments, 'paidCents', p.paid, 'pendingCents', p.pending, 'lateCents', p.late, 'declaredCents', p.declared
  ) order by lower(o.name)), '[]'::jsonb)
  from public.organizations o
  cross join lateral (
    select count(*) as students, count(distinct nullif(m.group_name, '')) as groups
    from public.organization_students m where m.organization_id = o.id) s
  cross join lateral (
    select count(*) as payments,
      coalesce(sum(y.amount_cents) filter (where y.paid_on is not null), 0) as paid,
      coalesce(sum(y.amount_cents) filter (where y.paid_on is null and y.declared_on is null and y.due_on >= public.org_today()), 0) as pending,
      coalesce(sum(y.amount_cents) filter (where y.paid_on is null and y.declared_on is not null), 0) as declared,
      coalesce(sum(y.amount_cents) filter (where y.paid_on is null and y.declared_on is null and y.due_on < public.org_today()), 0) as late
    from public.organization_payments y where y.organization_id = o.id) p;
$$;

create or replace function public.org_update(p_id uuid, p_details jsonb) returns jsonb
language plpgsql set search_path = '' as $$
begin
  update public.organizations set
    name = p_details->>'name', status = p_details->>'status',
    contact_name = p_details->>'contactName', contact_email = p_details->>'contactEmail', contact_phone = p_details->>'contactPhone',
    address = p_details->>'address', notes = p_details->>'notes',
    seats = (p_details->>'seats')::int, starts_on = (p_details->>'startsOn')::date, ends_on = (p_details->>'endsOn')::date
  where id = p_id;
  if not found then raise exception 'Organisation introuvable.'; end if;
  return jsonb_build_object('ok', true);
exception when unique_violation then
  raise exception 'Une organisation porte déjà ce nom.';
end;
$$;

-- L'historique des paiements n'est jamais effacé par la suppression d'une organisation.
create or replace function public.org_delete(p_id uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare v_name text;
begin
  if exists (select 1 from public.organization_payments where organization_id = p_id) then
    raise exception 'Cette organisation a des paiements enregistrés : passez-la au statut « Terminée » pour garder l''historique.';
  end if;
  delete from public.organizations where id = p_id returning name into v_name;
  if v_name is null then raise exception 'Organisation introuvable.'; end if;
  return jsonb_build_object('name', v_name);
end;
$$;

-- Security definer : la date de connexion vient de auth.users, qui n'est pas exposée.
create or replace function public.org_students(p_org uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.user_id, 'email', s.email, 'firstName', s.first_name, 'lastName', s.last_name,
    'group', s.group_name, 'managed', s.managed, 'suspended', s.suspended, 'createdAt', s.created_at,
    'active', not s.managed or u.last_sign_in_at is not null or a.used_at is not null,
    'linkExpiresAt', case when a.used_at is null then a.expires_at end,
    'answers', t.answers, 'correct', t.correct, 'lastAnswerAt', t.last_at
  ) order by lower(s.group_name), lower(s.last_name), lower(s.first_name), s.email), '[]'::jsonb)
  from public.organization_students s
  join auth.users u on u.id = s.user_id
  left join public.student_activations a on a.user_id = s.user_id
  cross join lateral (
    select count(*) as answers, count(*) filter (where x.correct) as correct, max(x.created_at) as last_at
    from public.user_attempts x where x.user_id = s.user_id) t
  where s.organization_id = p_org;
$$;

create or replace function public.org_update_student(p_org uuid, p_user uuid, p_first text, p_last text, p_group text) returns jsonb
language plpgsql set search_path = '' as $$
begin
  update public.organization_students set first_name = p_first, last_name = p_last, group_name = p_group
  where organization_id = p_org and user_id = p_user;
  if not found then raise exception 'Élève introuvable dans cette organisation.'; end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.org_payments(p_org uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', y.id, 'label', y.label, 'reference', y.reference, 'amountCents', y.amount_cents,
    'dueOn', y.due_on, 'paidOn', y.paid_on, 'method', y.method, 'note', y.note,
    'declaredOn', y.declared_on, 'declaredMethod', y.declared_method,
    'state', case when y.paid_on is not null then 'paid' when y.declared_on is not null then 'declared' when y.due_on < public.org_today() then 'late' else 'pending' end
  ) order by y.due_on desc, y.created_at desc), '[]'::jsonb)
  from public.organization_payments y where y.organization_id = p_org;
$$;

create or replace function public.org_payment_save(p_org uuid, p_id uuid, p_payment jsonb, p_actor text) returns jsonb
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.organizations where id = p_org) then raise exception 'Organisation introuvable.'; end if;
  if p_id is null then
    insert into public.organization_payments (organization_id, label, reference, amount_cents, due_on, paid_on, method, note, created_by)
    values (p_org, p_payment->>'label', p_payment->>'reference', (p_payment->>'amountCents')::bigint, (p_payment->>'dueOn')::date,
      (p_payment->>'paidOn')::date, p_payment->>'method', p_payment->>'note', p_actor);
  else
    update public.organization_payments set
      label = p_payment->>'label', reference = p_payment->>'reference', amount_cents = (p_payment->>'amountCents')::bigint,
      due_on = (p_payment->>'dueOn')::date, paid_on = (p_payment->>'paidOn')::date, method = p_payment->>'method', note = p_payment->>'note'
    where id = p_id and organization_id = p_org;
    if not found then raise exception 'Paiement introuvable.'; end if;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.org_payment_delete(p_org uuid, p_id uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare v_label text;
begin
  delete from public.organization_payments where id = p_id and organization_id = p_org returning label into v_label;
  if v_label is null then raise exception 'Paiement introuvable.'; end if;
  return jsonb_build_object('label', v_label);
end;
$$;

-- Nouveaux liens (les précédents cessent de fonctionner), uniquement pour les comptes créés par l'administration.
create or replace function public.org_activation_create(p_org uuid, p_links jsonb, p_days int) returns jsonb
language plpgsql set search_path = '' as $$
declare v_done jsonb;
begin
  with created as (
    insert into public.student_activations as a (user_id, token_hash, expires_at)
    select s.user_id, l.value->>'hash', now() + make_interval(days => p_days)
    from jsonb_array_elements(p_links) l
    join public.organization_students s on s.user_id = (l.value->>'userId')::uuid and s.organization_id = p_org and s.managed
    on conflict (user_id) do update set token_hash = excluded.token_hash, expires_at = excluded.expires_at, used_at = null, created_at = now()
    returning a.user_id)
  select coalesce(jsonb_agg(user_id), '[]'::jsonb) into v_done from created;
  return v_done;
end;
$$;

create or replace function public.activation_check(p_hash text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('email', u.email, 'firstName', coalesce(
    (select s.first_name from public.organization_students s where s.user_id = a.user_id and s.first_name <> '' limit 1), ''))
  from public.student_activations a join auth.users u on u.id = a.user_id
  where a.token_hash = p_hash and a.used_at is null and a.expires_at > now();
$$;

-- Consomme le lien en une seule opération : deux envois simultanés ne peuvent pas réussir tous les deux.
create or replace function public.activation_claim(p_hash text) returns jsonb
language sql security definer set search_path = '' as $$
  with claimed as (
    update public.student_activations set used_at = now()
    where token_hash = p_hash and used_at is null and expires_at > now() returning user_id)
  select jsonb_build_object('userId', u.id, 'email', u.email) from claimed c join auth.users u on u.id = c.user_id;
$$;

create or replace function public.activation_release(p_hash text) returns jsonb
language sql set search_path = '' as $$
  update public.student_activations set used_at = null where token_hash = p_hash returning jsonb_build_object('ok', true);
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'org_list()', 'org_save(uuid, text, text)', 'org_delete(uuid)', 'org_students(uuid)', 'org_find_accounts(uuid, text[])',
    'org_add_student(uuid, uuid, text, text, text, text, boolean)', 'org_remove_student(uuid, uuid)',
    'org_today()', 'org_update(uuid, jsonb)', 'org_update_student(uuid, uuid, text, text, text)', 'org_payments(uuid)',
    'org_payment_save(uuid, uuid, jsonb, text)', 'org_payment_delete(uuid, uuid)', 'org_activation_create(uuid, jsonb, int)',
    'activation_check(text)', 'activation_claim(text)', 'activation_release(text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end;
$$;

notify pgrst, 'reload schema';

-- ===== limits_quotes.sql =====
-- Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
-- Limites IA en euros par élève et par mois, et devis.
-- À exécuter après ai_hardening.sql, app_settings.sql et organizations.sql. Idempotent. Service_role uniquement.

-- ===== Limites =====
-- Règle appliquée : limite de l'élève, sinon celle de son organisation, sinon celle du site.
alter table public.organizations add column if not exists ai_limit_cents int check (ai_limit_cents between 0 and 100000);
alter table public.organizations add column if not exists ai_daily int check (ai_daily between 1 and 500);
alter table public.organizations add column if not exists ai_course_daily int check (ai_course_daily between 1 and 500);
alter table public.organization_students add column if not exists ai_limit_cents int check (ai_limit_cents between 0 and 100000);

create or replace function public.setting_read(p_key text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select value from public.app_settings where key = p_key;
$$;

create or replace function public.setting_write(p_key text, p_value jsonb, p_actor text) returns jsonb
language sql security definer set search_path = '' as $$
  insert into public.app_settings (key, value, updated_at, updated_by) values (p_key, p_value, now(), p_actor)
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by
  returning value;
$$;

-- Un élève rattaché à plusieurs organisations bénéficie de la limite la plus haute.
create or replace function public.ai_student_rules(p_user uuid, p_default_cents int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'cents', coalesce(max(coalesce(s.ai_limit_cents, o.ai_limit_cents, p_default_cents)), p_default_cents),
    'daily', max(o.ai_daily), 'course', max(o.ai_course_daily))
  from public.organization_students s join public.organizations o on o.id = s.organization_id
  where s.user_id = p_user;
$$;

-- Dépense du mois (UTC). Un appel interrompu compte pour sa réservation : il a pu être facturé.
create or replace function public.ai_student_spent(p_user uuid) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(case when e.status = 'succeeded' then coalesce(e.actual_usd, e.reserved_usd) else e.reserved_usd end), 0)
  from public.ai_usage_events e
  where e.actor in ('user:' || p_user, 'user:' || p_user || ':course') and e.status <> 'released'
    and e.created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc';
$$;

-- Compte créé pour une école dont l'accès est coupé, ou élève suspendu par son école (et par aucune autre école ouverte). Un compte personnel n'est jamais coupé.
create or replace function public.account_suspended(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(bool_and(o.status in ('paused', 'ended') or s.suspended) and bool_and(s.managed), false)
  from public.organization_students s join public.organizations o on o.id = s.organization_id
  where s.user_id = p_user;
$$;

-- Réservation d'un élève connecté : limite personnelle, puis contrôles habituels (ai_reserve_explain).
create or replace function public.ai_reserve_explain_student(
  p_user uuid, p_default_cents int, p_eur_per_usd numeric,
  p_actor text, p_daily_limit int, p_per_minute int, p_window_seconds int,
  p_estimated_usd numeric, p_month text, p_limit_usd numeric, p_suspend_usd numeric
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_rules jsonb;
begin
  -- Un cours et une explication demandés en même temps ne doivent pas dépasser la limite à deux.
  perform pg_advisory_xact_lock(hashtext('ai_student:' || p_user));
  if public.account_suspended(p_user) then return jsonb_build_object('ok', false, 'reason', 'suspended'); end if;
  v_rules := public.ai_student_rules(p_user, p_default_cents);
  if (v_rules->>'cents')::int = 0
    or (public.ai_student_spent(p_user) + p_estimated_usd) * p_eur_per_usd * 100 > (v_rules->>'cents')::int then
    return jsonb_build_object('ok', false, 'reason', 'student_budget');
  end if;
  return public.ai_reserve_explain(
    p_actor => p_actor,
    p_daily_limit => coalesce((v_rules->>(case when p_actor like '%:course' then 'course' else 'daily' end))::int, p_daily_limit),
    p_per_minute => p_per_minute, p_window_seconds => p_window_seconds, p_estimated_usd => p_estimated_usd,
    p_month => p_month, p_limit_usd => p_limit_usd, p_suspend_usd => p_suspend_usd);
end;
$$;

create or replace function public.org_limits(p_org uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('limitCents', o.ai_limit_cents, 'daily', o.ai_daily, 'course', o.ai_course_daily,
    'students', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', s.user_id, 'email', s.email, 'firstName', s.first_name, 'lastName', s.last_name, 'group', s.group_name,
      'limitCents', s.ai_limit_cents, 'spentUsd', public.ai_student_spent(s.user_id)
    ) order by lower(s.group_name), lower(s.last_name), lower(s.first_name), s.email), '[]'::jsonb)
    from public.organization_students s where s.organization_id = o.id))
  from public.organizations o where o.id = p_org;
$$;

create or replace function public.org_limits_save(p_org uuid, p_cents int, p_daily int, p_course int) returns jsonb
language plpgsql set search_path = '' as $$
declare v_name text;
begin
  update public.organizations set ai_limit_cents = p_cents, ai_daily = p_daily, ai_course_daily = p_course
  where id = p_org returning name into v_name;
  if v_name is null then raise exception 'Organisation introuvable.'; end if;
  return jsonb_build_object('name', v_name);
end;
$$;

create or replace function public.org_student_limit_save(p_org uuid, p_user uuid, p_cents int) returns jsonb
language plpgsql set search_path = '' as $$
begin
  update public.organization_students set ai_limit_cents = p_cents where organization_id = p_org and user_id = p_user;
  if not found then raise exception 'Élève introuvable dans cette organisation.'; end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Vue d'ensemble : dépense du site, engagement maximal des élèves rattachés, taille moyenne des explications.
create or replace function public.limits_overview(p_default_cents int, p_month text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'spentUsd', coalesce((select spent_usd from public.ai_budget where month = p_month), 0),
    'students', (select count(distinct user_id) from public.organization_students),
    'maxCents', (select coalesce(sum((public.ai_student_rules(u.user_id, p_default_cents)->>'cents')::bigint), 0)
                 from (select distinct user_id from public.organization_students) u),
    'explain', (select jsonb_build_object('count', count(*), 'input', round(avg(x.prompt_tokens)), 'output', round(avg(x.completion_tokens)))
                from (select prompt_tokens, completion_tokens from public.ai_explanations
                      where completion_tokens > 0 order by created_at desc limit 300) x));
$$;

-- ===== Devis =====
create table if not exists public.quotes (
  id uuid primary key default gen_random_uuid(),
  number text not null unique,
  organization_id uuid references public.organizations(id) on delete set null,
  status text not null default 'draft' check (status in ('draft', 'sent', 'accepted', 'refused')),
  -- Copie complète (émetteur, client, prix) : changer les paramètres ne modifie pas un devis existant.
  data jsonb not null,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.quotes enable row level security;
revoke all on table public.quotes from anon, authenticated;
grant select, insert, update, delete on table public.quotes to service_role;

-- Paiements créés automatiquement à l'acceptation d'un devis (quote_bill, school_management.sql).
alter table public.organization_payments add column if not exists quote_id uuid references public.quotes(id) on delete set null;
create index if not exists idx_organization_payments_quote on public.organization_payments (quote_id);

create or replace function public.quote_list() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'number', q.number, 'organizationId', q.organization_id,
    'status', q.status, 'data', q.data, 'createdAt', q.created_at) order by q.created_at desc), '[]'::jsonb)
  from public.quotes q;
$$;

create or replace function public.quote_save(p_id uuid, p_org uuid, p_data jsonb, p_prefix text, p_actor text) returns jsonb
language plpgsql set search_path = '' as $$
declare
  r public.quotes;
  v_base text := p_prefix || '-' || to_char(now() at time zone 'Europe/Paris', 'YYYY') || '-';
  v_next int;
begin
  if p_id is null then
    perform pg_advisory_xact_lock(hashtext('quote_number'));
    select coalesce(max(substr(number, length(v_base) + 1)::int), 0) + 1 into v_next
      from public.quotes where left(number, length(v_base)) = v_base and substr(number, length(v_base) + 1) ~ '^\d{1,8}$';
    insert into public.quotes (number, organization_id, data, created_by)
    values (v_base || case when v_next < 1000 then lpad(v_next::text, 3, '0') else v_next::text end, p_org, p_data, p_actor)
    returning * into r;
  else
    update public.quotes set organization_id = p_org, data = p_data, updated_at = now()
    where id = p_id and status = 'draft' returning * into r;
    if r.id is null then raise exception 'Seul un devis en brouillon peut être modifié : dupliquez-le ou repassez-le en brouillon.'; end if;
  end if;
  return jsonb_build_object('id', r.id, 'number', r.number);
end;
$$;

create or replace function public.quote_status(p_id uuid, p_status text) returns jsonb
language plpgsql set search_path = '' as $$
declare v_number text; v_before text; v_request uuid;
begin
  select number, status into v_number, v_before from public.quotes where id = p_id for update;
  if v_number is null then raise exception 'Devis introuvable.'; end if;
  -- Revenir sur un devis accepté annule ses échéances, sauf si l'école a déjà payé ou signalé un paiement.
  if v_before = 'accepted' and p_status <> 'accepted' then
    if exists (select 1 from public.organization_payments where quote_id = p_id and (paid_on is not null or declared_on is not null)) then
      raise exception 'Ce devis a déjà un paiement reçu ou signalé : son statut ne peut plus changer.';
    end if;
    delete from public.organization_payments where quote_id = p_id;
  end if;
  update public.quotes set status = p_status, updated_at = now() where id = p_id;
  if p_status = 'accepted' and v_before <> 'accepted' then
    -- Renouvellement ou places demandés par une école cliente : son contrat suit le devis.
    select id into v_request from public.quote_requests where quote_id = p_id and organization_id is not null and claimed_at is null;
    if v_request is not null then perform public.org_quote_apply(v_request);
    else perform public.quote_bill(p_id, public.org_today()); end if;
  end if;
  return jsonb_build_object('number', v_number);
end;
$$;

create or replace function public.quote_delete(p_id uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare v_number text;
begin
  delete from public.quotes where id = p_id and status = 'draft' returning number into v_number;
  if v_number is null then raise exception 'Seul un devis en brouillon peut être supprimé.'; end if;
  return jsonb_build_object('number', v_number);
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'setting_read(text)', 'setting_write(text, jsonb, text)', 'ai_student_rules(uuid, int)', 'ai_student_spent(uuid)', 'account_suspended(uuid)',
    'ai_reserve_explain_student(uuid, int, numeric, text, int, int, int, numeric, text, numeric, numeric)',
    'org_limits(uuid)', 'org_limits_save(uuid, int, int, int)', 'org_student_limit_save(uuid, uuid, int)', 'limits_overview(int, text)',
    'quote_list()', 'quote_save(uuid, uuid, jsonb, text, text)', 'quote_status(uuid, text)', 'quote_delete(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end;
$$;

notify pgrst, 'reload schema';

-- ===== quote_requests.sql =====
-- Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
-- Demandes de devis : reçues par le formulaire public ou notées par l'administration.
-- À exécuter après limits_quotes.sql. Idempotent. Service_role uniquement.
-- L'adresse IP n'est pas stockée, seulement une empreinte salée qui limite les abus.

create table if not exists public.quote_requests (
  id uuid primary key default gen_random_uuid(),
  client text not null check (char_length(client) between 2 and 120),
  contact text not null default '' check (char_length(contact) <= 120),
  email text not null default '' check (char_length(email) <= 255),
  phone text not null default '' check (char_length(phone) <= 40),
  students int check (students between 1 and 100000),
  months int check (months between 1 and 60),
  message text not null default '' check (char_length(message) <= 2000),
  status text not null default 'new' check (status in ('new', 'in_progress', 'closed')),
  source text not null default 'site' check (source in ('site', 'admin')),
  requester_hash text,
  -- Une demande avec devis est traitée ; si le brouillon est supprimé, elle redevient à traiter.
  quote_id uuid references public.quotes(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_quote_requests_created on public.quote_requests (created_at desc);
create index if not exists idx_quote_requests_quote on public.quote_requests (quote_id);
-- Simulation faite par l'école (prix par élève et par mois, remise d'engagement affichée) et suivi de sa demande.
-- Seules les empreintes des liens de suivi sont conservées.
alter table public.quote_requests add column if not exists kind text not null default '' check (kind in ('', 'school', 'administration', 'company', 'other'));
alter table public.quote_requests add column if not exists price_cents int check (price_cents between 0 and 1000000);
alter table public.quote_requests add column if not exists discount_pct numeric not null default 0 check (discount_pct between 0 and 100);
alter table public.quote_requests add column if not exists reply text not null default '' check (char_length(reply) <= 1000);
alter table public.quote_requests add column if not exists track_hash text unique;
alter table public.quote_requests add column if not exists access_hash text unique;
alter table public.quote_requests add column if not exists claimed_at timestamptz;
-- Rythme de paiement choisi, et demandes faites depuis l'espace d'une école déjà cliente.
alter table public.quote_requests add column if not exists schedule text not null default 'once' check (schedule in ('once', 'quarter', 'month'));
alter table public.quote_requests add column if not exists organization_id uuid references public.organizations(id) on delete cascade;
alter table public.quote_requests add column if not exists purpose text not null default 'new' check (purpose in ('new', 'renew', 'seats'));
create index if not exists idx_quote_requests_org on public.quote_requests (organization_id);
alter table public.quote_requests drop constraint if exists quote_requests_status_check;
alter table public.quote_requests add constraint quote_requests_status_check check (status in ('new', 'in_progress', 'refused', 'closed'));
alter table public.quote_requests enable row level security;
revoke all on table public.quote_requests from anon, authenticated;
grant select, insert, update, delete on table public.quote_requests to service_role;

-- Formulaire public : 5 demandes par heure et par empreinte, 200 par jour pour tout le site.
create or replace function public.quote_request_add(p_data jsonb, p_source text, p_hash text) returns jsonb
language plpgsql set search_path = '' as $$
declare v_id uuid;
begin
  if p_source = 'site' then
    perform pg_advisory_xact_lock(hashtext('quote_request_add'));
    if (select count(*) from public.quote_requests where requester_hash = p_hash and created_at > now() - interval '1 hour') >= 5
      or (select count(*) from public.quote_requests where source = 'site' and created_at > now() - interval '1 day') >= 200 then
      return jsonb_build_object('ok', false, 'reason', 'rate');
    end if;
  end if;
  insert into public.quote_requests (client, contact, email, phone, students, months, message, source, requester_hash, kind, price_cents, discount_pct, track_hash, schedule)
  values (p_data->>'client', p_data->>'contact', p_data->>'email', p_data->>'phone',
    (p_data->>'students')::int, (p_data->>'months')::int, p_data->>'message', p_source, p_hash,
    coalesce(p_data->>'kind', ''), (p_data->>'priceCents')::int, coalesce((p_data->>'discountPct')::numeric, 0), p_data->>'trackHash', coalesce(p_data->>'schedule', 'once'))
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

create or replace function public.quote_request_list() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'client', r.client, 'contact', r.contact, 'email', r.email,
    'phone', r.phone, 'students', r.students, 'months', r.months, 'message', r.message, 'status', r.status,
    'source', r.source, 'quoteId', r.quote_id, 'createdAt', r.created_at, 'kind', r.kind, 'priceCents', r.price_cents,
    'discountPct', r.discount_pct, 'reply', r.reply, 'claimedAt', r.claimed_at, 'quoteStatus', q.status,
    'schedule', r.schedule, 'organizationId', r.organization_id, 'purpose', r.purpose) order by r.created_at desc), '[]'::jsonb)
  from public.quote_requests r left join public.quotes q on q.id = r.quote_id;
$$;

create or replace function public.quote_request_status(p_id uuid, p_status text) returns jsonb
language plpgsql set search_path = '' as $$
begin
  update public.quote_requests set status = p_status, updated_at = now() where id = p_id;
  if not found then raise exception 'Demande introuvable.'; end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.quote_request_link(p_id uuid, p_quote uuid) returns jsonb
language plpgsql set search_path = '' as $$
begin
  update public.quote_requests set quote_id = p_quote, status = 'in_progress', updated_at = now() where id = p_id;
  if not found then raise exception 'Demande introuvable.'; end if;
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.quote_request_delete(p_id uuid) returns jsonb
language plpgsql set search_path = '' as $$
begin
  delete from public.quote_requests where id = p_id;
  if not found then raise exception 'Demande introuvable.'; end if;
  return jsonb_build_object('ok', true);
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['quote_request_add(jsonb, text, text)', 'quote_request_list()', 'quote_request_status(uuid, text)',
    'quote_request_link(uuid, uuid)', 'quote_request_delete(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end;
$$;

notify pgrst, 'reload schema';

-- ===== school_access.sql =====
-- Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
-- Espace école : une demande de devis acceptée ouvre une organisation et son responsable.
-- À exécuter après quote_requests.sql. Idempotent. Service_role uniquement.

create table if not exists public.organization_managers (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null,
  name text not null default '',
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create index if not exists idx_organization_managers_user on public.organization_managers (user_id);
alter table public.organization_managers enable row level security;
revoke all on table public.organization_managers from anon, authenticated;
grant select, insert, update, delete on table public.organization_managers to service_role;

-- Devis tel que l'école le voit : le prix est donné en bloc, sans la part réservée à l'IA.
create or replace function public.quote_public(p_number text, p_status text, p_data jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select (p_data - 'limitCents' - 'feeCents') || jsonb_build_object('number', p_number, 'status', p_status,
    'unitCents', (p_data->>'limitCents')::int + (p_data->>'feeCents')::int);
$$;

-- Demande vue depuis un lien de suivi. Security definer : auth.users n'est pas exposée.
create or replace function public.quote_request_track(p_hash text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('client', r.client, 'contact', r.contact, 'email', r.email, 'createdAt', r.created_at,
    'students', r.students, 'months', r.months, 'priceCents', r.price_cents, 'discountPct', r.discount_pct,
    'schedule', r.schedule, 'status', r.status, 'reply', r.reply, 'claimed', r.claimed_at is not null,
    'quote', case when q.status in ('sent', 'accepted', 'refused') then public.quote_public(q.number, q.status, q.data) end,
    'expired', coalesce(q.status = 'sent' and (q.data->>'validUntil')::date < public.org_today(), false),
    'hasAccount', exists (select 1 from auth.users u where lower(u.email) = lower(r.email)))
  from public.quote_requests r left join public.quotes q on q.id = r.quote_id
  where r.track_hash = p_hash or r.access_hash = p_hash;
$$;

create or replace function public.quote_request_get(p_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('client', r.client, 'contact', r.contact, 'email', r.email, 'students', r.students, 'months', r.months,
    'priceCents', r.price_cents, 'discountPct', r.discount_pct, 'schedule', r.schedule, 'organizationId', r.organization_id, 'purpose', r.purpose)
  from public.quote_requests r where r.id = p_id;
$$;

-- Nouveau lien à envoyer à l'école ; celui qu'elle a reçu en faisant sa demande reste valable.
create or replace function public.quote_request_access(p_id uuid, p_hash text) returns jsonb
language plpgsql set search_path = '' as $$
begin
  update public.quote_requests set access_hash = p_hash, updated_at = now() where id = p_id and organization_id is null;
  if not found then raise exception 'Demande introuvable, ou école déjà cliente : elle valide ce devis depuis son espace.'; end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- Accepter une demande telle quelle : le devis est créé et proposé en une seule opération (un double clic n'en crée qu'un).
create or replace function public.quote_request_accept(p_id uuid, p_data jsonb, p_prefix text, p_hash text, p_actor text) returns jsonb
language plpgsql set search_path = '' as $$
declare r public.quote_requests; v jsonb;
begin
  select * into r from public.quote_requests where id = p_id for update;
  if r.id is null then raise exception 'Demande introuvable.'; end if;
  if r.quote_id is not null then raise exception 'Cette demande a déjà un devis.'; end if;
  v := public.quote_save(null, r.organization_id, p_data, p_prefix, p_actor);
  update public.quotes set status = 'sent' where id = (v->>'id')::uuid;
  update public.quote_requests set quote_id = (v->>'id')::uuid, status = 'in_progress', reply = '', access_hash = case when r.organization_id is null then p_hash end, updated_at = now() where id = p_id;
  return v;
end;
$$;

create or replace function public.quote_request_refuse(p_id uuid, p_reply text) returns jsonb
language plpgsql set search_path = '' as $$
declare r public.quote_requests;
begin
  select * into r from public.quote_requests where id = p_id for update;
  if r.id is null then raise exception 'Demande introuvable.'; end if;
  if r.claimed_at is not null then raise exception 'Cette école a déjà ouvert son espace : coupez son accès depuis Organisations.'; end if;
  update public.quotes set status = 'refused', updated_at = now() where id = r.quote_id and status <> 'draft';
  update public.quote_requests set status = 'refused', reply = p_reply, updated_at = now() where id = p_id;
  return jsonb_build_object('ok', true);
end;
$$;

-- L'école décline la proposition reçue.
create or replace function public.quote_request_decline(p_hash text) returns jsonb
language plpgsql set search_path = '' as $$
declare r public.quote_requests;
begin
  select * into r from public.quote_requests where track_hash = p_hash or access_hash = p_hash for update;
  if r.id is null or r.claimed_at is not null or r.status not in ('new', 'in_progress') then raise exception 'Cette proposition n''est plus disponible.'; end if;
  update public.quotes set status = 'refused', updated_at = now() where id = r.quote_id and status = 'sent';
  if not found then raise exception 'Cette proposition n''est plus disponible.'; end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- L'école valide le devis : son organisation, ses places, ses limites et son responsable sont créés ensemble, une seule fois.
create or replace function public.quote_request_claim(p_hash text, p_user uuid, p_email text) returns jsonb
language plpgsql set search_path = '' as $$
declare
  r public.quote_requests; q public.quotes; v_org uuid; v_name text; v_n int := 1;
  v_end date;
begin
  select * into r from public.quote_requests where track_hash = p_hash or access_hash = p_hash for update;
  if r.id is null or r.organization_id is not null then raise exception 'Ce lien n''est pas valable.'; end if;
  if r.claimed_at is not null then raise exception 'Cet espace est déjà ouvert : connectez-vous.'; end if;
  select * into q from public.quotes where id = r.quote_id for update;
  if q.id is null or q.status not in ('sent', 'accepted') or r.status not in ('new', 'in_progress') then raise exception 'Cette proposition n''est plus disponible.'; end if;
  if q.status = 'sent' and (q.data->>'validUntil')::date < public.org_today() then raise exception 'Cette proposition a expiré. Faites une nouvelle demande.'; end if;
  v_end := (public.org_today() + make_interval(months => (q.data->>'months')::int))::date;
  v_org := q.organization_id;
  if v_org is null then
    -- Jamais de rattachement à une école du même nom : ce serait lui donner accès aux élèves d'une autre.
    perform pg_advisory_xact_lock(hashtext('organization_name'));
    v_name := q.data->'client'->>'name';
    while exists (select 1 from public.organizations where lower(name) = lower(v_name)) loop
      v_n := v_n + 1;
      v_name := left(q.data->'client'->>'name', 110) || ' (' || v_n || ')';
    end loop;
    insert into public.organizations (name, created_by, contact_name, contact_email, contact_phone, address)
    values (v_name, 'devis ' || q.number, r.contact, r.email, r.phone, coalesce(q.data->'client'->>'address', '')) returning id into v_org;
  end if;
  update public.organizations set status = 'active', seats = (q.data->>'students')::int, starts_on = coalesce(starts_on, public.org_today()), ends_on = v_end,
    ai_limit_cents = (q.data->>'limitCents')::int, ai_daily = coalesce((q.data->>'daily')::int, ai_daily)
  where id = v_org returning name into v_name;
  insert into public.organization_managers (organization_id, user_id, email, name) values (v_org, p_user, p_email, r.contact) on conflict do nothing;
  update public.quotes set status = 'accepted', organization_id = v_org, updated_at = now() where id = q.id;
  update public.quote_requests set claimed_at = now(), updated_at = now() where id = r.id;
  -- Les échéances apparaissent aussitôt dans l'espace de l'école et dans l'administration.
  perform public.quote_bill(q.id, public.org_today());
  return jsonb_build_object('organizationId', v_org, 'name', v_name, 'number', q.number);
end;
$$;

-- Contrat en cours : dernier devis accepté, sans les simples ajouts de places.
create or replace function public.org_main_quote(p_org uuid) returns public.quotes
language sql stable set search_path = '' as $$
  select q from public.quotes q left join public.quote_requests r on r.quote_id = q.id
  where q.organization_id = p_org and q.status = 'accepted' and coalesce(r.purpose, 'new') <> 'seats'
  order by q.updated_at desc limit 1;
$$;

-- Ce que le compte connecté peut ouvrir : les écoles qu'il gère, et si son propre accès est coupé.
create or replace function public.school_context(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('suspended', public.account_suspended(p_user), 'schools', coalesce((
    select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'open', o.status in ('trial', 'active'), 'seats', o.seats,
      'startsOn', o.starts_on, 'endsOn', o.ends_on,
      'students', (select count(*) from public.organization_students s where s.organization_id = o.id),
      'quote', (select public.quote_public(q.number, q.status, q.data) from public.org_main_quote(o.id) q where q.id is not null)) order by lower(o.name))
    from public.organization_managers m join public.organizations o on o.id = m.organization_id where m.user_id = p_user), '[]'::jsonb));
$$;

-- Ajout par l'école : jamais au-delà des places de son devis, même avec deux imports en même temps.
create or replace function public.school_add_student(
  p_org uuid, p_user uuid, p_email text, p_first text, p_last text, p_group text, p_managed boolean
) returns jsonb
language plpgsql set search_path = '' as $$
declare o public.organizations;
begin
  select * into o from public.organizations where id = p_org for update;
  if o.id is null or o.status not in ('trial', 'active') then raise exception 'L''accès de votre établissement est suspendu.'; end if;
  if o.seats is not null and not exists (select 1 from public.organization_students where organization_id = p_org and user_id = p_user)
    and (select count(*) from public.organization_students where organization_id = p_org) >= o.seats then
    raise exception 'Vos % places sont toutes utilisées. Contactez Lernoviq pour en ajouter.', o.seats;
  end if;
  return public.org_add_student(p_org, p_user, p_email, p_first, p_last, p_group, p_managed);
end;
$$;

create or replace function public.student_shared(p_org uuid, p_user uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from public.organization_students where user_id = p_user and organization_id <> p_org);
$$;

-- ===== Administration =====
create or replace function public.manager_invited(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.users u where u.id = p_user and coalesce(u.raw_app_meta_data->>'lernoviq_invited', '') = 'true' and u.last_sign_in_at is null
    and not exists (select 1 from public.student_activations a where a.user_id = u.id and a.used_at is not null));
$$;

create or replace function public.org_set_status(p_id uuid, p_status text) returns jsonb
language plpgsql set search_path = '' as $$
declare v_name text;
begin
  update public.organizations set status = p_status where id = p_id returning name into v_name;
  if v_name is null then raise exception 'Organisation introuvable.'; end if;
  return jsonb_build_object('name', v_name);
end;
$$;

-- `canInvite` : compte créé par invitation et jamais ouvert, seul cas où un nouveau lien est possible.
create or replace function public.org_managers(p_org uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', m.user_id, 'email', m.email, 'name', m.name, 'createdAt', m.created_at,
    'canInvite', public.manager_invited(m.user_id)) order by m.created_at), '[]'::jsonb)
  from public.organization_managers m where m.organization_id = p_org;
$$;

create or replace function public.org_manager_remove(p_org uuid, p_user uuid) returns jsonb
language plpgsql set search_path = '' as $$
begin
  delete from public.organization_managers where organization_id = p_org and user_id = p_user;
  if not found then raise exception 'Responsable introuvable.'; end if;
  return jsonb_build_object('ok', true);
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['quote_public(text, text, jsonb)', 'quote_request_track(text)', 'quote_request_get(uuid)', 'quote_request_access(uuid, text)',
    'quote_request_accept(uuid, jsonb, text, text, text)', 'quote_request_refuse(uuid, text)', 'quote_request_decline(text)',
    'quote_request_claim(text, uuid, text)', 'school_context(uuid)', 'school_add_student(uuid, uuid, text, text, text, text, boolean)',
    'student_shared(uuid, uuid)', 'org_set_status(uuid, text)', 'org_managers(uuid)', 'org_manager_remove(uuid, uuid)',
    'org_main_quote(uuid)', 'manager_invited(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end;
$$;

notify pgrst, 'reload schema';

-- ===== school_management.sql =====
-- Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
-- Gestion autonome des écoles : échéances automatiques, renouvellement, places, responsables et consommation.
-- À exécuter après school_access.sql. Idempotent. Service_role uniquement.

-- ===== Échéances =====
-- Crée les paiements d'un devis accepté, une seule fois. Mêmes arrondis que quoteTotals (src/lib/quotes.ts).
create or replace function public.quote_bill(p_quote uuid, p_start date) returns int
language plpgsql set search_path = '' as $$
declare
  q public.quotes; v_months int; v_step int; v_n int; v_sub numeric; v_net numeric; v_total bigint; v_amount bigint; v_done int := 0;
begin
  select * into q from public.quotes where id = p_quote for update;
  if q.id is null or q.status <> 'accepted' or q.organization_id is null
    or exists (select 1 from public.organization_payments where quote_id = p_quote) then return 0; end if;
  v_months := (q.data->>'months')::int;
  v_step := case q.data->>'schedule' when 'month' then 1 when 'quarter' then 3 else v_months end;
  v_n := ceil(v_months::numeric / v_step)::int;
  v_sub := ((q.data->>'limitCents')::numeric + (q.data->>'feeCents')::numeric) * (q.data->>'students')::numeric * v_months
    + coalesce((select sum((e->>'quantity')::numeric * (e->>'unitCents')::numeric) from jsonb_array_elements(coalesce(q.data->'extras', '[]'::jsonb)) e), 0);
  v_net := v_sub - round(v_sub * coalesce((q.data->>'discountPct')::numeric, 0) / 100);
  v_total := v_net + round(v_net * coalesce((q.data->>'vatPct')::numeric, 0) / 100);
  for k in 0..v_n - 1 loop
    -- Les centimes restants vont sur les premières échéances : la somme est toujours exacte.
    v_amount := v_total / v_n + case when k < v_total % v_n then 1 else 0 end;
    continue when v_amount < 1;
    insert into public.organization_payments (organization_id, label, reference, amount_cents, due_on, created_by, quote_id)
    values (q.organization_id, 'Devis ' || q.number || case when v_n > 1 then ', paiement ' || (k + 1) || ' sur ' || v_n else '' end,
      q.number || case when v_n > 1 then '-' || (k + 1) else '' end, v_amount,
      (p_start + make_interval(months => k * v_step))::date + coalesce((q.data->>'dueDays')::int, 30), 'automatique', q.id);
    v_done := v_done + 1;
  end loop;
  return v_done;
end;
$$;

-- Devis acceptés avant la création automatique : l'administration ajoute leurs échéances en un clic.
create or replace function public.org_bill(p_org uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare q record; v_done int := 0;
begin
  for q in select x.id, coalesce(r.claimed_at, x.updated_at) as at from public.quotes x left join public.quote_requests r on r.quote_id = x.id
    where x.organization_id = p_org and x.status = 'accepted' order by x.created_at loop
    v_done := v_done + public.quote_bill(q.id, (q.at at time zone 'Europe/Paris')::date);
  end loop;
  if v_done = 0 then raise exception 'Aucun devis accepté sans paiement prévu.'; end if;
  return jsonb_build_object('created', v_done);
end;
$$;

-- L'école signale (ou retire) un paiement ; elle ne peut jamais le marquer comme reçu.
create or replace function public.org_payment_declare(p_org uuid, p_id uuid, p_on date, p_method text) returns jsonb
language plpgsql set search_path = '' as $$
declare v_label text;
begin
  update public.organization_payments set declared_on = p_on, declared_method = case when p_on is null then '' else p_method end
  where id = p_id and organization_id = p_org and paid_on is null returning label into v_label;
  if v_label is null then raise exception 'Paiement introuvable ou déjà reçu.'; end if;
  return jsonb_build_object('label', v_label);
end;
$$;

-- L'administration confirme la réception, ou indique que rien n'est arrivé (p_on vide).
create or replace function public.org_payment_mark(p_org uuid, p_id uuid, p_on date) returns jsonb
language plpgsql set search_path = '' as $$
declare v_label text; v_cents bigint;
begin
  update public.organization_payments set
    paid_on = p_on,
    method = case when p_on is not null and method = '' then declared_method else method end,
    declared_on = case when p_on is null then null else declared_on end,
    declared_method = case when p_on is null then '' else declared_method end
  where id = p_id and organization_id = p_org returning label, amount_cents into v_label, v_cents;
  if v_label is null then raise exception 'Paiement introuvable.'; end if;
  return jsonb_build_object('label', v_label, 'amountCents', v_cents);
end;
$$;

create or replace function public.payments_all() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(p.value || jsonb_build_object('organizationId', o.id, 'organization', o.name)
    order by p.value->>'dueOn' desc, lower(o.name)), '[]'::jsonb)
  from public.organizations o cross join lateral jsonb_array_elements(public.org_payments(o.id)) p;
$$;

-- ===== Demandes d'une école déjà cliente =====
create or replace function public.org_contract(p_org uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('name', o.name, 'seats', o.seats, 'endsOn', o.ends_on, 'phone', o.contact_phone, 'today', public.org_today(),
    'late', exists (select 1 from public.organization_payments y where y.organization_id = o.id and y.paid_on is null and y.declared_on is null and y.due_on < public.org_today()),
    'quote', (select q.data from public.org_main_quote(o.id) q where q.id is not null))
  from public.organizations o where o.id = p_org;
$$;

create or replace function public.org_quote_request(p_org uuid, p_data jsonb, p_purpose text) returns jsonb
language plpgsql set search_path = '' as $$
declare v_id uuid;
begin
  perform 1 from public.organizations where id = p_org for update;
  if not found then raise exception 'Organisation introuvable.'; end if;
  if exists (select 1 from public.quote_requests r left join public.quotes q on q.id = r.quote_id
    where r.organization_id = p_org and r.claimed_at is null and r.status in ('new', 'in_progress')
      and coalesce(q.status, 'draft') <> 'refused'
      and not (coalesce(q.status, 'draft') = 'sent' and (q.data->>'validUntil')::date < public.org_today())) then
    raise exception 'Vous avez déjà une demande en cours : validez-la ou annulez-la d''abord.';
  end if;
  v_id := (public.quote_request_add(p_data, 'admin', null)->>'id')::uuid;
  update public.quote_requests set organization_id = p_org, purpose = p_purpose, source = 'site' where id = v_id;
  return jsonb_build_object('id', v_id);
end;
$$;

create or replace function public.org_quote_requests(p_org uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'purpose', r.purpose, 'createdAt', r.created_at, 'students', r.students, 'months', r.months,
    'priceCents', r.price_cents, 'discountPct', r.discount_pct, 'schedule', r.schedule, 'status', r.status, 'reply', r.reply, 'claimed', r.claimed_at is not null,
    'expired', coalesce(q.status = 'sent' and (q.data->>'validUntil')::date < public.org_today(), false),
    'quote', case when q.status in ('sent', 'accepted', 'refused') then public.quote_public(q.number, q.status, q.data) end) order by r.created_at desc), '[]'::jsonb)
  from public.quote_requests r left join public.quotes q on q.id = r.quote_id where r.organization_id = p_org;
$$;

-- Applique un devis de renouvellement ou de places au contrat, et crée ses échéances.
create or replace function public.org_quote_apply(p_request uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare r public.quote_requests; q public.quotes; o public.organizations; v_start date := public.org_today();
begin
  select * into r from public.quote_requests where id = p_request for update;
  if r.id is null or r.organization_id is null then raise exception 'Demande introuvable.'; end if;
  if r.claimed_at is not null then raise exception 'Ce devis est déjà validé.'; end if;
  select * into q from public.quotes where id = r.quote_id for update;
  if q.id is null or q.status not in ('sent', 'accepted') or r.status not in ('new', 'in_progress') then raise exception 'Cette proposition n''est plus disponible.'; end if;
  if q.status = 'sent' and (q.data->>'validUntil')::date < public.org_today() then raise exception 'Cette proposition a expiré. Faites une nouvelle demande.'; end if;
  select * into o from public.organizations where id = r.organization_id for update;
  if r.purpose = 'seats' then
    update public.organizations set seats = seats + (q.data->>'students')::int where id = o.id;
  else
    -- Le nouveau contrat commence à la fin de l'ancien : aucun mois payé n'est perdu.
    v_start := greatest(v_start, coalesce(o.ends_on, v_start));
    update public.organizations set seats = (q.data->>'students')::int, starts_on = coalesce(starts_on, v_start),
      ends_on = (v_start + make_interval(months => (q.data->>'months')::int))::date, status = case when status = 'trial' then 'active' else status end,
      ai_limit_cents = (q.data->>'limitCents')::int, ai_daily = coalesce((q.data->>'daily')::int, ai_daily)
    where id = o.id;
  end if;
  update public.quotes set status = 'accepted', organization_id = o.id, updated_at = now() where id = q.id;
  update public.quote_requests set claimed_at = now(), updated_at = now() where id = r.id;
  perform public.quote_bill(q.id, v_start);
  return jsonb_build_object('number', q.number);
end;
$$;

create or replace function public.org_quote_accept(p_org uuid, p_request uuid) returns jsonb
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.quote_requests where id = p_request and organization_id = p_org) then raise exception 'Demande introuvable.'; end if;
  return public.org_quote_apply(p_request);
end;
$$;

create or replace function public.org_quote_cancel(p_org uuid, p_request uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare v_quote uuid;
begin
  update public.quote_requests set status = 'closed', updated_at = now()
  where id = p_request and organization_id = p_org and claimed_at is null and status in ('new', 'in_progress') returning coalesce(quote_id, id) into v_quote;
  if v_quote is null then raise exception 'Cette demande n''est plus en cours.'; end if;
  update public.quotes set status = 'refused', updated_at = now() where id = v_quote and status = 'sent';
  return jsonb_build_object('ok', true);
end;
$$;

-- ===== Élèves et responsables =====
create or replace function public.org_students_suspend(p_org uuid, p_users uuid[], p_on boolean) returns int
language plpgsql set search_path = '' as $$
declare v_n int;
begin
  -- Un compte créé par l'élève lui-même ne dépend pas de l'école : elle ne peut que le retirer.
  update public.organization_students set suspended = p_on where organization_id = p_org and user_id = any(p_users) and managed;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

create or replace function public.org_students_group(p_org uuid, p_users uuid[], p_group text) returns int
language plpgsql set search_path = '' as $$
declare v_n int;
begin
  update public.organization_students set group_name = p_group where organization_id = p_org and user_id = any(p_users);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

create or replace function public.org_manager_add(p_org uuid, p_user uuid, p_email text, p_name text) returns jsonb
language plpgsql set search_path = '' as $$
begin
  perform 1 from public.organizations where id = p_org for update;
  if not found then raise exception 'Organisation introuvable.'; end if;
  if exists (select 1 from public.organization_managers where organization_id = p_org and user_id = p_user) then raise exception 'Cette personne est déjà responsable.'; end if;
  if (select count(*) from public.organization_managers where organization_id = p_org) >= 10 then raise exception '10 responsables maximum par établissement.'; end if;
  insert into public.organization_managers (organization_id, user_id, email, name) values (p_org, p_user, p_email, p_name);
  return jsonb_build_object('ok', true);
end;
$$;

-- Jamais pour un compte déjà ouvert : un responsable pourrait sinon prendre le compte d'un collègue.
create or replace function public.org_manager_link(p_org uuid, p_user uuid, p_hash text, p_days int) returns jsonb
language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.organization_managers where organization_id = p_org and user_id = p_user) or not public.manager_invited(p_user) then
    raise exception 'Cette personne a déjà ouvert son compte : elle peut utiliser « Mot de passe oublié » à la connexion.';
  end if;
  insert into public.student_activations as a (user_id, token_hash, expires_at) values (p_user, p_hash, now() + make_interval(days => p_days))
  on conflict (user_id) do update set token_hash = excluded.token_hash, expires_at = excluded.expires_at, used_at = null, created_at = now();
  return jsonb_build_object('ok', true);
end;
$$;

-- ===== Consommation du mois et contrat, pour une école ou pour toutes (p_org vide) =====
create or replace function public.org_usage(p_org uuid, p_default_cents int, p_rate numeric) returns jsonb
language sql stable security definer set search_path = '' as $$
  with bounds as (select date_trunc('month', now() at time zone 'utc') at time zone 'utc' as since),
  members as (
    select s.organization_id, s.user_id, coalesce(s.ai_limit_cents, o.ai_limit_cents, p_default_cents) as cents
    from public.organization_students s join public.organizations o on o.id = s.organization_id where p_org is null or o.id = p_org),
  ai as (
    select split_part(e.actor, ':', 2) as uid, count(*) filter (where e.status = 'succeeded') as n,
      sum(case when e.status = 'succeeded' then coalesce(e.actual_usd, e.reserved_usd) else e.reserved_usd end) * p_rate * 100 as cents
    from public.ai_usage_events e, bounds b where e.actor like 'user:%' and e.status <> 'released' and e.created_at >= b.since group by 1),
  work as (
    select t.user_id, count(*) as n from public.user_attempts t, bounds b
    where t.created_at >= b.since and t.user_id in (select user_id from members) group by 1),
  per as (
    select m.organization_id, m.user_id, m.cents, coalesce(ai.n, 0) as requests, coalesce(ai.cents, 0) as spent, coalesce(work.n, 0) as answers
    from members m left join ai on ai.uid = m.user_id::text left join work on work.user_id = m.user_id)
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id,
    'requests', t.requests, 'spentCents', t.spent, 'maxCents', t.cents, 'answers', t.answers, 'activeStudents', t.active,
    'unbilled', exists (select 1 from public.quotes q where q.organization_id = o.id and q.status = 'accepted'
      and not exists (select 1 from public.organization_payments y where y.quote_id = q.id)),
    'contract', (select public.quote_public(q.number, q.status, q.data) from public.org_main_quote(o.id) q where q.id is not null),
    'students', case when p_org is not null then t.students end)), '[]'::jsonb)
  from public.organizations o cross join lateral (
    select coalesce(sum(p.requests), 0) as requests, coalesce(sum(p.spent), 0) as spent, coalesce(sum(p.cents), 0) as cents,
      coalesce(sum(p.answers), 0) as answers, count(*) filter (where p.answers > 0 or p.requests > 0) as active,
      coalesce(jsonb_agg(jsonb_build_object('id', p.user_id, 'requests', p.requests, 'spentCents', p.spent, 'maxCents', p.cents, 'answers', p.answers)), '[]'::jsonb) as students
    from per p where p.organization_id = o.id) t
  where p_org is null or o.id = p_org;
$$;

do $$
declare f text;
begin
  foreach f in array array['quote_bill(uuid, date)', 'org_bill(uuid)', 'org_payment_declare(uuid, uuid, date, text)', 'org_payment_mark(uuid, uuid, date)',
    'payments_all()', 'org_contract(uuid)', 'org_quote_request(uuid, jsonb, text)', 'org_quote_requests(uuid)', 'org_quote_apply(uuid)',
    'org_quote_accept(uuid, uuid)', 'org_quote_cancel(uuid, uuid)', 'org_students_suspend(uuid, uuid[], boolean)', 'org_students_group(uuid, uuid[], text)',
    'org_manager_add(uuid, uuid, text, text)', 'org_manager_link(uuid, uuid, text, int)', 'org_usage(uuid, int, numeric)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end;
$$;

notify pgrst, 'reload schema';

-- L'API prend en compte les nouvelles tables immédiatement.
notify pgrst, 'reload schema';
