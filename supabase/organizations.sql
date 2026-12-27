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
