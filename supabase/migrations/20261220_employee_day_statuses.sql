-- Выполнить один раз в Supabase SQL Editor
create table if not exists public.employee_day_statuses (
 id uuid primary key default gen_random_uuid(),
 employee_id uuid not null references public.profiles(id) on delete cascade,
 status text not null check(status in ('time_off','sick_leave')),
 from_date date not null,
 to_date date not null,
 comment text,
 manager_id uuid not null references public.profiles(id),
 created_at timestamptz not null default now(),
 constraint employee_day_statuses_dates_check check(to_date>=from_date)
);
create index if not exists employee_day_statuses_employee_dates_idx on public.employee_day_statuses(employee_id,from_date,to_date);
alter table public.employee_day_statuses enable row level security;
drop policy if exists "Managers read employee day statuses" on public.employee_day_statuses;
create policy "Managers read employee day statuses" on public.employee_day_statuses for select to authenticated using(public.is_manager());
drop policy if exists "Managers insert employee day statuses" on public.employee_day_statuses;
create policy "Managers insert employee day statuses" on public.employee_day_statuses for insert to authenticated with check(public.is_manager() and manager_id=auth.uid() and exists(select 1 from public.profiles p where p.id=employee_id and p.role='employee'));
drop policy if exists "Managers update employee day statuses" on public.employee_day_statuses;
create policy "Managers update employee day statuses" on public.employee_day_statuses for update to authenticated using(public.is_manager()) with check(public.is_manager() and manager_id=auth.uid());
drop policy if exists "Managers delete employee day statuses" on public.employee_day_statuses;
create policy "Managers delete employee day statuses" on public.employee_day_statuses for delete to authenticated using(public.is_manager());
grant select,insert,update,delete on public.employee_day_statuses to authenticated;
