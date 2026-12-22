-- Organisations (écoles, entreprises, centres de formation) et leurs élèves.
-- À exécuter dans Supabase > SQL Editor. Idempotent. Service_role uniquement :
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

create or replace function public.org_list() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', o.id, 'name', o.name, 'createdAt', o.created_at,
    'students', (select count(*) from public.organization_students s where s.organization_id = o.id),
    'groups', (select count(distinct s.group_name) from public.organization_students s where s.organization_id = o.id and s.group_name <> '')
  ) order by lower(o.name)), '[]'::jsonb) from public.organizations o;
$$;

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

-- Supprime l'organisation et ses rattachements ; les comptes des élèves sont conservés.
create or replace function public.org_delete(p_id uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare v_name text;
begin
  delete from public.organizations where id = p_id returning name into v_name;
  if v_name is null then raise exception 'Organisation introuvable.'; end if;
  return jsonb_build_object('name', v_name);
end;
$$;

create or replace function public.org_students(p_org uuid) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.user_id, 'email', s.email, 'firstName', s.first_name, 'lastName', s.last_name,
    'group', s.group_name, 'managed', s.managed, 'createdAt', s.created_at
  ) order by lower(s.group_name), lower(s.last_name), lower(s.first_name), s.email), '[]'::jsonb)
  from public.organization_students s where s.organization_id = p_org;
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

do $$
declare f text;
begin
  foreach f in array array[
    'org_list()', 'org_save(uuid, text, text)', 'org_delete(uuid)', 'org_students(uuid)', 'org_find_accounts(uuid, text[])',
    'org_add_student(uuid, uuid, text, text, text, text, boolean)', 'org_remove_student(uuid, uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end;
$$;

notify pgrst, 'reload schema';
