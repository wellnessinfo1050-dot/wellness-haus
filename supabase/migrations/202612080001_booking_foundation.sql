-- Wellness Haus booking foundation. Run once in the Supabase SQL Editor.
-- Client booking submissions are added in the next migration.
begin;

create table if not exists public.wh_staff (
  user_id uuid primary key references auth.users(id) on delete cascade
);
alter table public.wh_staff enable row level security;
revoke all on public.wh_staff from anon, authenticated;
grant select on public.wh_staff to authenticated;
drop policy if exists staff_self on public.wh_staff;
create policy staff_self on public.wh_staff for select to authenticated
using (user_id = (select auth.uid()));

create or replace function public.wh_is_staff()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists(select 1 from public.wh_staff where user_id = (select auth.uid())); $$;
revoke all on function public.wh_is_staff() from public;
grant execute on function public.wh_is_staff() to authenticated;

create table if not exists public.wh_services (
  id text not null,
  duration_minutes integer not null check(duration_minutes in (20,60,90,120)),
  name text not null,
  price_cents integer not null check(price_cents >= 0),
  primary key(id,duration_minutes)
);
create table if not exists public.wh_addons (
  id text primary key,
  name text not null,
  price_cents integer not null check(price_cents >= 0)
);
create table if not exists public.wh_weekly_hours (
  weekday integer primary key check(weekday between 0 and 6),
  opens_at time not null,
  closes_at time not null,
  check(closes_at > opens_at)
);
create table if not exists public.wh_booking_settings (
  id integer primary key check(id=1),
  timezone text not null default 'America/New_York',
  notice_minutes integer not null default 1440 check(notice_minutes >= 0),
  buffer_minutes integer not null default 60 check(buffer_minutes >= 0),
  start_interval_minutes integer not null default 30 check(start_interval_minutes > 0)
);
create table if not exists public.wh_clients (
  id uuid primary key default gen_random_uuid(),
  first_name text not null,
  last_name text not null default '',
  email text not null,
  phone text not null,
  created_at timestamptz not null default now()
);
create table if not exists public.wh_appointments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references public.wh_clients(id),
  kind text not null default 'massage' check(kind in ('massage','consultation','block')),
  service_id text,
  duration_minutes integer,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reserved_until timestamptz not null,
  status text not null default 'pending' check(status in ('pending','confirmed','completed','cancelled','no_show')),
  address text,
  scraping_notes text,
  addons jsonb not null default '[]'::jsonb check(jsonb_typeof(addons)='array'),
  total_cents integer check(total_cents >= 0),
  created_at timestamptz not null default now(),
  foreign key(service_id,duration_minutes) references public.wh_services(id,duration_minutes),
  check(ends_at > starts_at),
  check(reserved_until >= ends_at),
  check(kind='block' or (client_id is not null and service_id is not null and duration_minutes is not null))
);
-- A single therapist's occupied windows cannot overlap, even under concurrent writes.
-- Travel time is represented by reserved_until and enforced by a trigger.
create or replace function public.wh_set_reserved_until()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.reserved_until := new.ends_at + interval '1 hour';
  return new;
end;
$$;
revoke all on function public.wh_set_reserved_until() from public;
drop trigger if exists wh_reservation_buffer on public.wh_appointments;
create trigger wh_reservation_buffer before insert or update of ends_at,reserved_until
on public.wh_appointments for each row execute function public.wh_set_reserved_until();

do $$ begin
  if not exists(select 1 from pg_constraint where conname='wh_no_overlapping_appointments'
    and conrelid='public.wh_appointments'::regclass) then
    alter table public.wh_appointments add constraint wh_no_overlapping_appointments
      exclude using gist (tstzrange(starts_at,reserved_until,'[)') with &&)
      where (status <> 'cancelled');
  end if;
end $$;

insert into public.wh_services(id,duration_minutes,name,price_cents) values
('swedish',60,'Swedish',8000),('swedish',90,'Swedish',11000),('swedish',120,'Swedish',16000),
('deep-tissue',60,'Deep Tissue',8000),('deep-tissue',90,'Deep Tissue',11000),('deep-tissue',120,'Deep Tissue',16000),
('sports-stretch',60,'Sports Stretch',8000),('sports-stretch',90,'Sports Stretch',11000),
('happy-feet',60,'Happy Feet',8000),('back-treatment',60,'Back Treatment',8000),
('consultation',20,'Pre-booking Consultation',2000)
on conflict do nothing;
insert into public.wh_addons(id,name,price_cents) values
('stretch','Stretch',1500),('scalp','Scalp Massage',1500),('aromatherapy','Aromatherapy',1500),
('reflexology','Reflexology Foot Massage',2500),('scraping','Targeted Scraping',2000)
on conflict do nothing;
insert into public.wh_weekly_hours values
(5,'18:00','21:00'),(6,'10:00','17:00'),(0,'16:00','18:00')
on conflict do nothing;
insert into public.wh_booking_settings(id) values(1) on conflict do nothing;

-- Catalog and hours are public. Personal records require an explicitly enrolled staff user.
do $$
declare tab text;
begin
  foreach tab in array array['wh_services','wh_addons','wh_weekly_hours','wh_booking_settings'] loop
    execute format('alter table public.%I enable row level security',tab);
    execute format('revoke all on public.%I from anon, authenticated',tab);
    execute format('grant select on public.%I to anon, authenticated',tab);
    execute format('grant insert,update,delete on public.%I to authenticated',tab);
    execute format('drop policy if exists catalog_read on public.%I',tab);
    execute format('create policy catalog_read on public.%I for select to anon,authenticated using (true)',tab);
    execute format('drop policy if exists staff_manage on public.%I',tab);
    execute format('create policy staff_manage on public.%I for all to authenticated using ((select public.wh_is_staff())) with check ((select public.wh_is_staff()))',tab);
  end loop;
  foreach tab in array array['wh_clients','wh_appointments'] loop
    execute format('alter table public.%I enable row level security',tab);
    execute format('revoke all on public.%I from anon, authenticated',tab);
    execute format('grant select,insert,update,delete on public.%I to authenticated',tab);
    execute format('drop policy if exists staff_manage on public.%I',tab);
    execute format('create policy staff_manage on public.%I for all to authenticated using ((select public.wh_is_staff())) with check ((select public.wh_is_staff()))',tab);
  end loop;
end $$;
commit;
