begin;

alter table public.team_members
  add column if not exists nickname text not null default '' check (char_length(nickname) <= 40),
  add column if not exists history_nickname_only boolean not null default false
    check (not history_nickname_only or btrim(nickname) <> '');

grant update (nickname, history_nickname_only) on public.team_members to service_role;

create or replace view public.team_history_display
with (security_invoker = true) as
select h.id, h.name, h.amount, h.created_at,
  case
    when m.user_id is null then 'Former admin'
    when m.history_nickname_only then m.nickname
    else h.issuer
  end as issuer
from public.team_qr_history h
left join public.team_members m on m.user_id = h.issued_by;

revoke all on public.team_history_display from public, anon, authenticated;
grant select on public.team_history_display to service_role;

notify pgrst, 'reload schema';

commit;
