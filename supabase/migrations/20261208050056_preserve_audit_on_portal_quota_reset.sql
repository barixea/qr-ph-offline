begin;

alter table public.portal_activity add column counts_toward_quota boolean not null default true;

create or replace function public.portal_generate(
  p_user uuid, p_recipient uuid, p_name text, p_amount text, p_payload text, p_network text,
  p_fingerprint text, p_ip inet, p_device text
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  member_email text;
  approved_name text;
  qr_id uuid;
  generated_today integer;
  generated_at timestamptz;
  expires timestamptz;
begin
  select email into member_email from public.portal_members where user_id = p_user and active for update;
  if not found then return jsonb_build_object('error', 'access'); end if;
  select name into approved_name from public.portal_recipients
    where id = p_recipient and user_id = p_user and status = 'approved';
  if not found then return jsonb_build_object('error', 'recipient'); end if;

  generated_at := clock_timestamp();
  select count(*) into generated_today from public.portal_activity
    where user_id = p_user and event = 'generate' and counts_toward_quota
      and created_at >= date_trunc('day', generated_at, 'Asia/Manila');
  if generated_today >= 5 then return jsonb_build_object('error', 'limit'); end if;

  expires := generated_at + interval '5 hours';
  insert into public.portal_activity
    (user_id, email, event, ip, device, recipient_id, recipient_name, name, amount, payload, network,
      fingerprint, created_at, expires_at)
    values (p_user, member_email, 'generate', p_ip, p_device, p_recipient, approved_name,
      p_name, p_amount, p_payload, p_network, p_fingerprint, generated_at, expires)
    returning id into qr_id;
  return jsonb_build_object('id', qr_id, 'remaining', 4 - generated_today, 'expires_at', expires);
end;
$$;

notify pgrst, 'reload schema';
commit;
