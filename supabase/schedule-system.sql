-- СКУД ПФЦ: новая система планирования графиков
-- Безопасная миграция: не удаляет и не изменяет старые таблицы и фактические отметки.
-- Выполнить один раз в Supabase → SQL Editor → New query → Run.

create table if not exists public.pfc_schedule_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  pattern_type text not null check (pattern_type in ('five_two','rotation','weekly_custom','individual','free_norm','free_unlimited')),
  config jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.pfc_employee_schedule_settings (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id) on delete cascade,
  pattern_type text not null check (pattern_type in ('five_two','rotation','weekly_custom','individual','free_norm','free_unlimited')),
  config jsonb not null default '{}'::jsonb,
  valid_from date not null default current_date,
  valid_to date,
  is_active boolean not null default true,
  note text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pfc_schedule_settings_dates check (valid_to is null or valid_to >= valid_from)
);
create index if not exists pfc_schedule_settings_employee_idx
  on public.pfc_employee_schedule_settings(employee_id, valid_from desc);
create unique index if not exists pfc_schedule_settings_one_active_idx
  on public.pfc_employee_schedule_settings(employee_id) where is_active;

create table if not exists public.pfc_schedule_entries (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.profiles(id) on delete cascade,
  work_date date not null,
  status text not null default 'work' check (status in ('work','day_off','vacation','sick_leave','extra_work','free_visit')),
  planned_start time,
  planned_end time,
  break_minutes integer not null default 0 check (break_minutes >= 0),
  planned_hours numeric(6,2),
  note text,
  source text not null default 'manual' check (source in ('manual','generated','copied')),
  template_id uuid references public.pfc_schedule_templates(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pfc_schedule_entry_times check (
    (status in ('work','extra_work') and planned_start is not null and planned_end is not null)
    or status not in ('work','extra_work')
  ),
  constraint pfc_schedule_entry_hours check (planned_hours is null or planned_hours >= 0)
);
create index if not exists pfc_schedule_entries_date_idx
  on public.pfc_schedule_entries(work_date, employee_id);
create index if not exists pfc_schedule_entries_employee_date_idx
  on public.pfc_schedule_entries(employee_id, work_date);

create table if not exists public.pfc_schedule_audit (
  id bigint generated always as identity primary key,
  entry_id uuid,
  employee_id uuid not null references public.profiles(id) on delete cascade,
  action text not null check (action in ('insert','update','delete')),
  old_data jsonb,
  new_data jsonb,
  changed_by uuid references public.profiles(id) on delete set null,
  changed_at timestamptz not null default now()
);
create index if not exists pfc_schedule_audit_employee_date_idx
  on public.pfc_schedule_audit(employee_id, changed_at desc);

create or replace function public.pfc_schedule_is_manager()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'manager' and is_active = true
  );
$$;

create or replace function public.pfc_schedule_audit_entry()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.pfc_schedule_audit(entry_id,employee_id,action,new_data,changed_by)
    values (new.id,new.employee_id,'insert',to_jsonb(new),auth.uid());
    return new;
  elsif tg_op = 'UPDATE' then
    insert into public.pfc_schedule_audit(entry_id,employee_id,action,old_data,new_data,changed_by)
    values (new.id,new.employee_id,'update',to_jsonb(old),to_jsonb(new),auth.uid());
    return new;
  else
    insert into public.pfc_schedule_audit(entry_id,employee_id,action,old_data,changed_by)
    values (old.id,old.employee_id,'delete',to_jsonb(old),auth.uid());
    return old;
  end if;
end;
$$;

drop trigger if exists pfc_schedule_entries_audit_trg on public.pfc_schedule_entries;
create trigger pfc_schedule_entries_audit_trg
after insert or update or delete on public.pfc_schedule_entries
for each row execute function public.pfc_schedule_audit_entry();

alter table public.pfc_schedule_templates enable row level security;
alter table public.pfc_employee_schedule_settings enable row level security;
alter table public.pfc_schedule_entries enable row level security;
alter table public.pfc_schedule_audit enable row level security;

drop policy if exists pfc_schedule_templates_manager_all on public.pfc_schedule_templates;
create policy pfc_schedule_templates_manager_all on public.pfc_schedule_templates
for all to authenticated using (public.pfc_schedule_is_manager())
with check (public.pfc_schedule_is_manager());

drop policy if exists pfc_schedule_settings_manager_all on public.pfc_employee_schedule_settings;
create policy pfc_schedule_settings_manager_all on public.pfc_employee_schedule_settings
for all to authenticated using (public.pfc_schedule_is_manager())
with check (public.pfc_schedule_is_manager());

drop policy if exists pfc_schedule_settings_employee_read on public.pfc_employee_schedule_settings;
create policy pfc_schedule_settings_employee_read on public.pfc_employee_schedule_settings
for select to authenticated using (employee_id = auth.uid());

drop policy if exists pfc_schedule_entries_manager_all on public.pfc_schedule_entries;
create policy pfc_schedule_entries_manager_all on public.pfc_schedule_entries
for all to authenticated using (public.pfc_schedule_is_manager())
with check (public.pfc_schedule_is_manager());

drop policy if exists pfc_schedule_entries_employee_read on public.pfc_schedule_entries;
create policy pfc_schedule_entries_employee_read on public.pfc_schedule_entries
for select to authenticated using (employee_id = auth.uid());

drop policy if exists pfc_schedule_audit_manager_read on public.pfc_schedule_audit;
create policy pfc_schedule_audit_manager_read on public.pfc_schedule_audit
for select to authenticated using (public.pfc_schedule_is_manager());

grant select, insert, update, delete on public.pfc_schedule_templates to authenticated;
grant select, insert, update, delete on public.pfc_employee_schedule_settings to authenticated;
grant select, insert, update, delete on public.pfc_schedule_entries to authenticated;
grant select on public.pfc_schedule_audit to authenticated;
grant usage, select on sequence public.pfc_schedule_audit_id_seq to authenticated;
grant execute on function public.pfc_schedule_is_manager() to authenticated;

-- Типы графика и параметры хранятся в config JSON:
-- five_two: {"work_days":[1,2,3,4,5],"start_time":"09:00","end_time":"18:00","break_minutes":60}
-- rotation: {"work_days":2,"off_days":2,"cycle_start":"2026-12-22","start_time":"09:00","end_time":"21:00"}
-- weekly_custom / individual: {"days":{"1":{"working":true,"start_time":"09:00","end_time":"18:00","break_minutes":60}}}
-- free_norm: {"norm_period":"week","norm_hours":20}
-- free_unlimited: {}
-- Недельные дни: 1 = понедельник ... 7 = воскресенье.
-- Плановые данные находятся только в pfc_schedule_entries и не пишутся в attendance_events.
