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
