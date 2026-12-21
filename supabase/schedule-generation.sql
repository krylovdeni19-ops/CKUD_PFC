-- Генерация календарного плана из индивидуальных настроек графика.
-- Повторный запуск безопасен: пересоздаются только generated-записи в выбранном диапазоне.
create or replace function public.pfc_generate_schedule(p_from date, p_to date)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  s record;
  d date;
  dow integer;
  is_work boolean;
  cycle_len integer;
  cycle_pos integer;
  day_cfg jsonb;
  v_start time;
  v_end time;
  v_break integer;
  v_status text;
  v_hours numeric(6,2);
  inserted_count integer := 0;
  inserted_id uuid;
begin
  if not public.pfc_schedule_is_manager() then
    raise exception 'Недостаточно прав';
  end if;
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Некорректный диапазон дат';
  end if;
  if p_to - p_from > 92 then
    raise exception 'За один раз можно сформировать не более 93 дней';
  end if;

  delete from public.pfc_schedule_entries
   where work_date between p_from and p_to and source = 'generated';

  for s in
    select st.*, pr.full_name
      from public.pfc_employee_schedule_settings st
      join public.profiles pr on pr.id = st.employee_id
     where st.is_active = true
       and pr.role = 'employee'
       and pr.is_active = true
       and st.valid_from <= p_to
       and (st.valid_to is null or st.valid_to >= p_from)
  loop
    for d in
      select gs::date
        from generate_series(greatest(p_from, s.valid_from)::timestamp,
                             least(p_to, coalesce(s.valid_to, p_to))::timestamp,
                             interval '1 day') gs
    loop
      dow := extract(isodow from d)::integer;
      is_work := false;
      v_start := null;
      v_end := null;
      v_break := 0;
      v_status := 'day_off';
      v_hours := null;

      if s.pattern_type = 'five_two' then
        is_work := coalesce((s.config->'work_days') @> to_jsonb(array[dow]), false);
        if is_work then
          v_start := nullif(s.config->>'start_time','')::time;
          v_end := nullif(s.config->>'end_time','')::time;
          v_break := coalesce((s.config->>'break_minutes')::integer,0);
        end if;
      elsif s.pattern_type in ('weekly_custom','individual') then
        day_cfg := s.config->'days'->dow::text;
        is_work := coalesce((day_cfg->>'working')::boolean,false);
        if is_work then
          v_start := nullif(day_cfg->>'start_time','')::time;
          v_end := nullif(day_cfg->>'end_time','')::time;
          v_break := coalesce((day_cfg->>'break_minutes')::integer,0);
        end if;
      elsif s.pattern_type = 'rotation' then
        cycle_len := coalesce((s.config->>'work_days')::integer,0)
                   + coalesce((s.config->>'off_days')::integer,0);
        if cycle_len > 0 and nullif(s.config->>'cycle_start','') is not null then
          cycle_pos := mod((d - (s.config->>'cycle_start')::date),cycle_len);
          is_work := cycle_pos < (s.config->>'work_days')::integer;
        end if;
        if is_work then
          v_start := nullif(s.config->>'start_time','')::time;
          v_end := nullif(s.config->>'end_time','')::time;
          v_break := coalesce((s.config->>'break_minutes')::integer,0);
        end if;
      elsif s.pattern_type in ('free_norm','free_unlimited') then
        v_status := 'free_visit';
      end if;

      if s.pattern_type not in ('free_norm','free_unlimited') then
        v_status := case when is_work then 'work' else 'day_off' end;
      end if;

      if v_status = 'work' and v_start is not null and v_end is not null then
        v_hours := greatest(0, extract(epoch from (v_end - v_start))/3600 - v_break/60.0);
      end if;

      if not exists (
        select 1 from public.pfc_schedule_entries e
         where e.employee_id = s.employee_id
           and e.work_date = d
           and e.source in ('manual','copied')
      ) then
        insert into public.pfc_schedule_entries
          (employee_id,work_date,status,planned_start,planned_end,break_minutes,planned_hours,
           note,source,created_by,updated_by)
        values
          (s.employee_id,d,v_status,v_start,v_end,v_break,v_hours,
           case when s.pattern_type in ('free_norm','free_unlimited')
                then case when s.pattern_type='free_norm'
                          then 'Свободное посещение · норма '||coalesce(s.config->>'norm_hours','')||' ч'
                          else 'Свободное посещение без нормы' end
                else null end,
           'generated',auth.uid(),auth.uid())
        returning id into inserted_id;
        inserted_count := inserted_count + 1;
      end if;
    end loop;
  end loop;
  return inserted_count;
end;
$$;

grant execute on function public.pfc_generate_schedule(date,date) to authenticated;
