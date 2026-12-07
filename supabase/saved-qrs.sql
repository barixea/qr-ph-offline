begin;

create table if not exists public.team_saved_qrs (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.team_recipients(id),
  name text not null,
  amount text not null,
  payload text not null,
  network text not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists team_saved_qrs_created_at_id on public.team_saved_qrs (created_at desc, id desc);
alter table public.team_saved_qrs enable row level security;

revoke all on public.team_saved_qrs from public, anon, authenticated;
grant select, insert, update, delete on public.team_saved_qrs to service_role;
grant delete on public.team_qr_history to service_role;

-- Keep saved QRs and their generation records in the same transaction.
create or replace function public.save_team_qrs(
  p_recipient_id uuid, p_issuer text, p_issued_by uuid, p_payments jsonb
) returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  recipient_name text;
begin
  select name into recipient_name
  from public.team_recipients
  where id = p_recipient_id and active
  for share;
  if not found then
    return false;
  end if;

  with saved as (
    insert into public.team_saved_qrs (recipient_id, name, amount, payload, network)
    select p_recipient_id, name, amount, payload, network
    from pg_catalog.jsonb_to_recordset(p_payments) as qr(name text, amount text, payload text, network text)
    returning amount
  )
  insert into public.team_qr_history (recipient_id, name, amount, issuer, issued_by)
  select p_recipient_id, recipient_name, amount, p_issuer, p_issued_by from saved;

  return true;
end;
$$;

revoke all on function public.save_team_qrs(uuid, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_team_qrs(uuid, text, uuid, jsonb) to service_role;

notify pgrst, 'reload schema';

commit;
