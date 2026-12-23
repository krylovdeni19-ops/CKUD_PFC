-- СКУД ПФЦ: геоконтроль 100 м
-- Выполнить один раз в Supabase → SQL Editor → New query.

create table if not exists public.pfc_geofence_settings (
  id boolean primary key default true check (id = true),
  latitude double precision,
  longitude double precision,
  radius_m integer not null default 100 check (radius_m between 20 and 1000),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id)
);

insert into public.pfc_geofence_settings (id, radius_m)
values (true, 100)
on conflict (id) do nothing;

alter table public.pfc_geofence_settings enable row level security;

alter table public.attendance_events
  add column if not exists latitude double precision,
  add column if not exists longitude double precision,
  add column if not exists accuracy_m double precision,
  add column if not exists distance_m double precision,
  add column if not exists geofence_verified boolean not null default false;

create table if not exists public.pfc_geofence_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id),
  event_type text not null check (event_type in ('check_in','check_out')),
  attempted_at timestamptz not null default now(),
  latitude double precision,
  longitude double precision,
  accuracy_m double precision,
  distance_m double precision,
  reason text not null
);

alter table public.pfc_geofence_attempts enable row level security;

create or replace function public.get_pfc_geofence_settings()
returns table (is_configured boolean, latitude double precision, longitude double precision, radius_m integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  select role into v_role from public.profiles
  where id = auth.uid() and is_active = true;

  if v_role is null then
    raise exception 'Нет активного профиля пользователя.';
  end if;

  return query
  select (s.latitude is not null and s.longitude is not null),
         s.latitude, s.longitude, s.radius_m
  from public.pfc_geofence_settings s
  where s.id = true;
end;
$$;

create or replace function public.manager_set_pfc_geofence(
  p_latitude double precision,
  p_longitude double precision,
  p_radius_m integer default 100
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'manager' and is_active = true
  ) then
    raise exception 'Только руководитель может менять геонастройки.';
  end if;

  if p_latitude is null or p_longitude is null
     or p_latitude < -90 or p_latitude > 90
     or p_longitude < -180 or p_longitude > 180 then
    raise exception 'Некорректные координаты ПФЦ.';
  end if;

  if p_radius_m is null or p_radius_m < 20 or p_radius_m > 1000 then
    raise exception 'Радиус должен быть от 20 до 1000 метров.';
  end if;

  insert into public.pfc_geofence_settings (id, latitude, longitude, radius_m, updated_at, updated_by)
  values (true, p_latitude, p_longitude, p_radius_m, now(), auth.uid())
  on conflict (id) do update
    set latitude = excluded.latitude,
        longitude = excluded.longitude,
        radius_m = excluded.radius_m,
        updated_at = now(),
        updated_by = auth.uid();

  return jsonb_build_object('success', true, 'radius_m', p_radius_m);
end;
$$;

create or replace function public.record_attendance_geofenced(
  p_event_type text,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy_m double precision
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_role text;
  v_lat double precision;
  v_lng double precision;
  v_radius integer;
  v_distance double precision;
  v_last_type text;
  v_now timestamptz := now();
  v_event_id uuid;
begin
  if p_event_type not in ('check_in','check_out') then
    raise exception 'Неизвестный тип отметки.';
  end if;

  select role into v_role from public.profiles
  where id = v_user_id and is_active = true;

  if v_role is distinct from 'employee' then
    raise exception 'Отметки доступны только активным сотрудникам.';
  end if;

  select latitude, longitude, radius_m
    into v_lat, v_lng, v_radius
  from public.pfc_geofence_settings
  where id = true;

  if v_lat is null or v_lng is null then
    raise exception 'Руководитель ещё не установил координаты ПФЦ.';
  end if;

  if p_latitude is null or p_longitude is null
     or p_latitude < -90 or p_latitude > 90
     or p_longitude < -180 or p_longitude > 180
     or p_accuracy_m is null or p_accuracy_m <= 0 then
    raise exception 'Не удалось получить корректную геолокацию. Разрешите доступ к местоположению и повторите попытку.';
  end if;

  if p_accuracy_m > 100 then
    insert into public.pfc_geofence_attempts
      (user_id,event_type,latitude,longitude,accuracy_m,reason)
    values (v_user_id,p_event_type,p_latitude,p_longitude,p_accuracy_m,'Низкая точность GPS');
    return jsonb_build_object('success',false,'message','Слабый сигнал GPS. Включите точную геолокацию и попробуйте ещё раз.');
  end if;

  v_distance := 6371000 * acos(least(1,greatest(-1,
    sin(radians(v_lat)) * sin(radians(p_latitude)) +
    cos(radians(v_lat)) * cos(radians(p_latitude)) *
    cos(radians(p_longitude - v_lng))
  )));

  if v_distance > v_radius then
    insert into public.pfc_geofence_attempts
      (user_id,event_type,latitude,longitude,accuracy_m,distance_m,reason)
    values (v_user_id,p_event_type,p_latitude,p_longitude,p_accuracy_m,v_distance,'За пределами разрешённой зоны');
    return jsonb_build_object('success',false,'message',
      'Вы за пределами разрешённой зоны ПФЦ. Расстояние: ' || round(v_distance)::text || ' м.');
  end if;

  select event_type into v_last_type
  from public.attendance_events
  where user_id = v_user_id
  order by occurred_at desc, created_at desc
  limit 1;

  if p_event_type = 'check_in' and v_last_type = 'check_in' then
    raise exception 'У вас уже открыта смена. Сначала отметьте уход.';
  end if;
  if p_event_type = 'check_out' and v_last_type is distinct from 'check_in' then
    raise exception 'Нельзя отметить уход: открытая смена не найдена.';
  end if;

  insert into public.attendance_events
    (user_id,event_type,occurred_at,source,latitude,longitude,accuracy_m,distance_m,geofence_verified)
  values
    (v_user_id,p_event_type,v_now,'nfc',p_latitude,p_longitude,p_accuracy_m,v_distance,true)
  returning id into v_event_id;

  return jsonb_build_object(
    'success',true,
    'id',v_event_id,
    'event_type',p_event_type,
    'occurred_at',v_now,
    'distance_m',round(v_distance)::integer,
    'accuracy_m',round(p_accuracy_m)::integer
  );
end;
$$;

-- Убираем возможность обойти геоконтроль вызовом старой RPC без координат.
revoke execute on function public.record_attendance(text) from public, anon, authenticated;

revoke all on function public.get_pfc_geofence_settings() from public, anon;
revoke all on function public.manager_set_pfc_geofence(double precision,double precision,integer) from public, anon;
revoke all on function public.record_attendance_geofenced(text,double precision,double precision,double precision) from public, anon;

grant execute on function public.get_pfc_geofence_settings() to authenticated;
grant execute on function public.manager_set_pfc_geofence(double precision,double precision,integer) to authenticated;
grant execute on function public.record_attendance_geofenced(text,double precision,double precision,double precision) to authenticated;
