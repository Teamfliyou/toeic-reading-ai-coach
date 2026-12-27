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
