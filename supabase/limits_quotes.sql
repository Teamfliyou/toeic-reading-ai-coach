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
