begin;

create table public.portal_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  active boolean not null default true
);

create table public.portal_recipients (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.portal_members(user_id) on delete cascade,
  name text not null,
  payload text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'revoked')),
  created_at timestamptz not null default now()
);

create unique index portal_one_pending on public.portal_recipients(user_id) where status = 'pending';
create unique index portal_one_approved on public.portal_recipients(user_id) where status = 'approved';

create table public.portal_activity (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  email text not null,
  event text not null check (event in ('login', 'generate')),
  ip inet,
  device text,
  recipient_id uuid,
  recipient_name text,
  name text,
  amount text,
  payload text,
  network text,
  fingerprint text,
  created_at timestamptz not null default clock_timestamp(),
  check (
    (event = 'login' and recipient_id is null and payload is null)
    or (event = 'generate' and recipient_id is not null and recipient_name is not null
      and name is not null and amount is not null and payload is not null
      and network is not null and fingerprint is not null)
  )
);

create index portal_activity_recent on public.portal_activity(created_at desc, id desc);
create index portal_user_generated on public.portal_activity(user_id, created_at desc, id desc)
  where event = 'generate';

alter table public.portal_members enable row level security;
alter table public.portal_recipients enable row level security;
alter table public.portal_activity enable row level security;
revoke all on public.portal_members, public.portal_recipients, public.portal_activity from public, anon, authenticated, service_role;
grant select, insert, update on public.portal_members, public.portal_recipients to service_role;
grant select, insert on public.portal_activity to service_role;

create function public.portal_set_access(p_email text, p_active boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  select id into target from auth.users
  where lower(email) = lower(p_email) and email_confirmed_at is not null and deleted_at is null;
  if target is null or exists (select 1 from public.team_members where user_id = target) then
    return null;
  end if;
  insert into public.portal_members (user_id, email, active) values (target, lower(p_email), p_active)
    on conflict (user_id) do update set active = excluded.active, email = excluded.email;
  return target;
end;
$$;

create function public.portal_review_recipient(p_id uuid, p_decision text)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare target uuid;
  enabled boolean;
begin
  select user_id into target from public.portal_recipients where id = p_id;
  select active into enabled from public.portal_members where user_id = target for update;
  if not found then return false; end if;
  if p_decision = 'revoked' then
    update public.portal_recipients set status = 'revoked' where id = p_id and status = 'approved';
    return found;
  end if;
  if p_decision is null or p_decision not in ('approved', 'rejected') or not exists (
    select 1 from public.portal_recipients where id = p_id and status = 'pending'
  ) then return false; end if;
  if p_decision = 'approved' then
    if not enabled then return false; end if;
    update public.portal_recipients set status = 'revoked' where user_id = target and status = 'approved';
  end if;
  update public.portal_recipients set status = p_decision where id = p_id and status = 'pending';
  return found;
end;
$$;

create function public.portal_login(p_user uuid, p_ip inet, p_device text)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.portal_activity (user_id, email, event, ip, device)
    select user_id, email, 'login', p_ip, p_device
    from public.portal_members where user_id = p_user and active;
  return found;
end;
$$;

create function public.portal_generate(
  p_user uuid, p_recipient uuid, p_name text, p_amount text, p_payload text, p_network text,
  p_fingerprint text, p_ip inet, p_device text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  member_email text;
  approved_name text;
  qr_id uuid;
  generated_today integer;
  day_start timestamptz;
begin
  select email into member_email from public.portal_members where user_id = p_user and active for update;
  if not found then return jsonb_build_object('error', 'access'); end if;
  select name into approved_name from public.portal_recipients
    where id = p_recipient and user_id = p_user and status = 'approved';
  if not found then return jsonb_build_object('error', 'recipient'); end if;

  day_start := date_trunc('day', clock_timestamp(), 'Asia/Manila');
  select count(*) into generated_today from public.portal_activity
    where user_id = p_user and event = 'generate' and created_at >= day_start;
  if generated_today >= 20 then return jsonb_build_object('error', 'limit'); end if;

  insert into public.portal_activity
    (user_id, email, event, ip, device, recipient_id, recipient_name, name, amount, payload, network, fingerprint)
    values (p_user, member_email, 'generate', p_ip, p_device, p_recipient, approved_name,
      p_name, p_amount, p_payload, p_network, p_fingerprint)
    returning id into qr_id;
  return jsonb_build_object('id', qr_id, 'remaining', 19 - generated_today);
end;
$$;

revoke all on function public.portal_set_access(text, boolean), public.portal_review_recipient(uuid, text),
  public.portal_login(uuid, inet, text), public.portal_generate(uuid, uuid, text, text, text, text, text, inet, text)
  from public, anon, authenticated;
grant execute on function public.portal_set_access(text, boolean), public.portal_review_recipient(uuid, text),
  public.portal_login(uuid, inet, text), public.portal_generate(uuid, uuid, text, text, text, text, text, inet, text)
  to service_role;

notify pgrst, 'reload schema';
commit;
