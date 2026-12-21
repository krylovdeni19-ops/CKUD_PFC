-- Ручной ввод исторических смен в СКУД ПФЦ
-- Выполнить один раз в Supabase: SQL Editor -> New query -> Run.

alter table public.attendance_events
  add column if not exists manual_shift_id uuid,
  add column if not exists note text;

create unique index if not exists attendance_events_manual_shift_event_uidx
  on public.attendance_events (manual_shift_id, event_type)
  where manual_shift_id is not null;

create or replace function public.manager_add_manual_shift(
  p_employee_id uuid, p_arrival timestamptz, p_departure timestamptz, p_note text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_shift_id uuid := gen_random_uuid();
  v_last_event_type text;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'manager') then
    raise exception 'Недостаточно прав: только руководитель может добавлять смены.';
  end if;
  if not exists (select 1 from public.profiles where id = p_employee_id and role = 'employee') then
    raise exception 'Сотрудник не найден.';
  end if;
  if p_arrival is null or p_departure is null or p_departure <= p_arrival or p_departure > now() then
    raise exception 'Укажите корректный интервал смены в прошлом.';
  end if;
  if exists (
    select 1 from public.attendance_events
    where user_id = p_employee_id and occurred_at >= p_arrival and occurred_at <= p_departure
  ) then raise exception 'В этом интервале уже есть отметки. Проверьте историю сотрудника.'; end if;
  select event_type into v_last_event_type from public.attendance_events
  where user_id = p_employee_id and occurred_at < p_arrival order by occurred_at desc limit 1;
  if v_last_event_type = 'check_in' then raise exception 'Нельзя добавить смену внутрь уже открытой смены.'; end if;
  insert into public.attendance_events(user_id,event_type,occurred_at,source,manual_shift_id,note)
  values
    (p_employee_id,'check_in',p_arrival,'manual',v_shift_id,nullif(trim(p_note),'')),
    (p_employee_id,'check_out',p_departure,'manual',v_shift_id,nullif(trim(p_note),''));
  return v_shift_id;
end; $$;

create or replace function public.manager_update_manual_shift(
  p_shift_id uuid, p_employee_id uuid, p_arrival timestamptz, p_departure timestamptz, p_note text default null
) returns void language plpgsql security definer set search_path = public as $$
declare v_last_event_type text;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'manager') then
    raise exception 'Недостаточно прав: только руководитель может изменять смены.';
  end if;
  if not exists (select 1 from public.attendance_events
    where manual_shift_id = p_shift_id and user_id = p_employee_id and event_type = 'check_in') then
    raise exception 'Ручная смена не найдена.';
  end if;
  if p_arrival is null or p_departure is null or p_departure <= p_arrival or p_departure > now() then
    raise exception 'Укажите корректный интервал смены в прошлом.';
  end if;
  if exists (
    select 1 from public.attendance_events
    where user_id = p_employee_id and (manual_shift_id is null or manual_shift_id <> p_shift_id)
      and occurred_at >= p_arrival and occurred_at <= p_departure
  ) then raise exception 'В этом интервале уже есть другие отметки. Проверьте историю сотрудника.'; end if;
  select event_type into v_last_event_type from public.attendance_events
  where user_id = p_employee_id and (manual_shift_id is null or manual_shift_id <> p_shift_id)
    and occurred_at < p_arrival order by occurred_at desc limit 1;
  if v_last_event_type = 'check_in' then raise exception 'Нельзя перенести смену внутрь уже открытой смены.'; end if;
  update public.attendance_events
  set occurred_at = case when event_type = 'check_in' then p_arrival else p_departure end,
      note = nullif(trim(p_note),'')
  where manual_shift_id = p_shift_id and user_id = p_employee_id;
end; $$;

create or replace function public.manager_delete_manual_shift(p_shift_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and role = 'manager') then
    raise exception 'Недостаточно прав: только руководитель может удалять смены.';
  end if;
  delete from public.attendance_events where manual_shift_id = p_shift_id and source = 'manual';
  if not found then raise exception 'Ручная смена не найдена.'; end if;
end; $$;

revoke all on function public.manager_add_manual_shift(uuid,timestamptz,timestamptz,text) from public;
revoke all on function public.manager_update_manual_shift(uuid,uuid,timestamptz,timestamptz,text) from public;
revoke all on function public.manager_delete_manual_shift(uuid) from public;
grant execute on function public.manager_add_manual_shift(uuid,timestamptz,timestamptz,text) to authenticated;
grant execute on function public.manager_update_manual_shift(uuid,uuid,timestamptz,timestamptz,text) to authenticated;
grant execute on function public.manager_delete_manual_shift(uuid) to authenticated;
