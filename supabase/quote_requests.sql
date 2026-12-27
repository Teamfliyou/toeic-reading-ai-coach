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
