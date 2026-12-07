begin;

create function public.portal_save_recipient(p_user uuid, p_name text, p_payload text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare receiving_id uuid;
begin
  -- Share the member lock with QR generation and recipient revocation.
  perform 1 from public.portal_members where user_id = p_user and active for update;
  if not found then return null; end if;

  select id into receiving_id from public.portal_recipients
    where user_id = p_user and status = 'approved' and payload = p_payload;
  if found then return receiving_id; end if;

  update public.portal_recipients set status = 'revoked'
    where user_id = p_user and status in ('pending', 'approved');
  insert into public.portal_recipients (user_id, name, payload, status)
    values (p_user, p_name, p_payload, 'approved') returning id into receiving_id;
  return receiving_id;
end;
$$;

revoke execute on function public.portal_save_recipient(uuid, text, text) from public, anon, authenticated;
grant execute on function public.portal_save_recipient(uuid, text, text) to service_role;

-- Activate waiting first accounts while preserving any user's current receiving account.
update public.portal_recipients pending set status = 'approved'
  from public.portal_members member
  where pending.user_id = member.user_id and member.active and pending.status = 'pending'
    and not exists (
      select 1 from public.portal_recipients current_account
      where current_account.user_id = pending.user_id and current_account.status = 'approved'
    );

notify pgrst, 'reload schema';
commit;
