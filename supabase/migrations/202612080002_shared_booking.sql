-- Run after 202612080001_booking_foundation.sql in the Supabase SQL Editor.
-- This adds the API; the website is connected after the migration succeeds.
begin;

alter table public.wh_appointments add column if not exists request_id uuid;
alter table public.wh_appointments add column if not exists request_payload jsonb;
alter table public.wh_appointments add column if not exists meeting_type text
  check(meeting_type in ('Phone call','Video call'));
create unique index if not exists wh_appointment_request_id
  on public.wh_appointments(request_id) where request_id is not null;

create or replace function public.wh_set_reserved_until()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.reserved_until := new.ends_at + make_interval(mins =>
    (select buffer_minutes from public.wh_booking_settings where id=1));
  return new;
end;
$$;
revoke all on function public.wh_set_reserved_until() from public,anon,authenticated;

-- Only free times are returned. No names, addresses, or appointment records.
create or replace function public.wh_available_slots(
  p_service_id text, p_duration_minutes integer,
  p_from date default null, p_days integer default 29
)
returns table(starts_at timestamptz, ends_at timestamptz, local_date date, price_cents integer)
language plpgsql stable security definer set search_path = '' as $$
declare
  settings public.wh_booking_settings%rowtype;
  today date;
  first_day date;
  service_price integer;
begin
  select * into strict settings from public.wh_booking_settings where id=1;
  today := (now() at time zone settings.timezone)::date;
  first_day := coalesce(p_from,today);
  if p_days is null or p_days < 1 or p_days > 29
    or first_day < today or first_day > today + 60 then
    raise exception 'Invalid availability date range.' using errcode='22023';
  end if;
  select s.price_cents into service_price from public.wh_services s
    where s.id=p_service_id and s.duration_minutes=p_duration_minutes;
  if not found then
    raise exception 'Choose a valid service and duration.' using errcode='22023';
  end if;
  return query
  select slot.start_time,
    slot.start_time + make_interval(mins=>p_duration_minutes),
    first_day + d.n, service_price
  from generate_series(0,p_days-1) as d(n)
  join public.wh_weekly_hours h on h.weekday=extract(dow from first_day+d.n)::integer
  cross join lateral generate_series(
    (first_day+d.n)+h.opens_at,
    (first_day+d.n)+h.closes_at-make_interval(mins=>p_duration_minutes),
    make_interval(mins=>settings.start_interval_minutes)
  ) as clock(local_start)
  cross join lateral (select clock.local_start at time zone settings.timezone as start_time) slot
  where slot.start_time >= now()+make_interval(mins=>settings.notice_minutes)
    and not exists (
      select 1 from public.wh_appointments a
      where a.status <> 'cancelled'
        and slot.start_time < a.reserved_until
        and slot.start_time+make_interval(mins=>p_duration_minutes+settings.buffer_minutes)>a.starts_at
    )
  order by slot.start_time;
end;
$$;
revoke all on function public.wh_available_slots(text,integer,date,integer) from public,anon,authenticated;
grant execute on function public.wh_available_slots(text,integer,date,integer) to anon,authenticated;

-- Validates and prices each request in the database. Nothing is charged here.
-- The UUID makes a network retry return the same receipt without a second booking.
create or replace function public.wh_request_booking(
  p_request_id uuid, p_service_id text, p_duration_minutes integer,
  p_starts_at timestamptz, p_first_name text, p_last_name text,
  p_email text, p_phone text, p_addon_ids text[] default '{}',
  p_address text default null, p_scraping_notes text default null,
  p_meeting_type text default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  settings public.wh_booking_settings%rowtype;
  existing public.wh_appointments%rowtype;
  payload jsonb;
  appointment_id uuid;
  customer_id uuid;
  base_price integer;
  addon_price integer;
  addon_details jsonb;
  request_end timestamptz;
  local_start timestamp;
  customer_first text := btrim(coalesce(p_first_name,''));
  customer_last text := btrim(coalesce(p_last_name,''));
  customer_email text := lower(btrim(coalesce(p_email,'')));
  customer_phone text := btrim(coalesce(p_phone,''));
  customer_address text := nullif(btrim(coalesce(p_address,'')),'');
  area text := nullif(btrim(coalesce(p_scraping_notes,'')),'');
  addon_ids text[] := coalesce(p_addon_ids,'{}');
begin
  if p_request_id is null or p_starts_at is null or not isfinite(p_starts_at)
    or length(customer_first) not between 1 and 100 or length(customer_last)>100
    or length(customer_email)>254 or customer_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or length(customer_phone) not between 7 and 40
    or length(regexp_replace(customer_phone,'[^0-9]','','g')) not between 7 and 15
    or length(coalesce(customer_address,''))>1000 or length(coalesce(area,''))>1000
    or cardinality(addon_ids)>5 or array_ndims(addon_ids)>1
  then
    raise exception 'Check your contact and appointment details.' using errcode='22023';
  end if;
  if (select count(distinct x) from unnest(addon_ids) x) <> cardinality(addon_ids)
    or exists(select 1 from unnest(addon_ids) x where x is null
      or not exists(select 1 from public.wh_addons a where a.id=x)) then
    raise exception 'Choose valid add-ons.' using errcode='22023';
  end if;
  if p_service_id='consultation' then
    if cardinality(addon_ids)>0 or p_meeting_type is null
      or p_meeting_type not in ('Phone call','Video call') then
      raise exception 'Choose phone or video for your consultation.' using errcode='22023';
    end if;
    customer_address := null;
  elsif customer_address is null then
    raise exception 'Enter your service address.' using errcode='22023';
  elsif p_meeting_type is not null then
    raise exception 'Meeting type is only for consultations.' using errcode='22023';
  end if;
  if not ('scraping'=any(addon_ids)) then area := null; end if;
  payload := jsonb_build_object('service',p_service_id,'minutes',p_duration_minutes,
    'start',p_starts_at,'first',customer_first,'last',customer_last,'email',customer_email,
    'phone',customer_phone,'address',customer_address,'area',area,
    'addons',(select coalesce(jsonb_agg(x order by x),'[]'::jsonb) from unnest(addon_ids) x),
    'meeting',p_meeting_type);

  -- Serialize public submissions; the exclusion constraint also protects staff writes.
  perform pg_advisory_xact_lock(773820401);
  select * into existing from public.wh_appointments where request_id=p_request_id;
  if found then
    if existing.request_payload is distinct from payload then
      raise exception 'Start a new request for changed details.' using errcode='22023';
    end if;
    return jsonb_build_object('appointment_id',existing.id,'status',existing.status,
      'starts_at',existing.starts_at,'total_cents',existing.total_cents);
  end if;

  select * into strict settings from public.wh_booking_settings where id=1;
  select s.price_cents into base_price from public.wh_services s
    where s.id=p_service_id and s.duration_minutes=p_duration_minutes;
  if not found then
    raise exception 'Choose a valid service and duration.' using errcode='22023';
  end if;
  local_start := p_starts_at at time zone settings.timezone;
  request_end := p_starts_at+make_interval(mins=>p_duration_minutes);
  if p_starts_at < now()+make_interval(mins=>settings.notice_minutes)
    or local_start::date > (now() at time zone settings.timezone)::date+60
    or extract(second from local_start)<>0
    or mod(extract(minute from local_start)::integer,settings.start_interval_minutes)<>0
    or not exists(select 1 from public.wh_weekly_hours h
      where h.weekday=extract(dow from local_start)::integer
        and local_start::time>=h.opens_at
        and (request_end at time zone settings.timezone)::date=local_start::date
        and (request_end at time zone settings.timezone)::time<=h.closes_at)
  then
    raise exception 'Choose an available time at least 24 hours ahead.' using errcode='22023';
  end if;
  if exists(select 1 from public.wh_appointments a where a.status<>'cancelled'
    and p_starts_at<a.reserved_until
    and request_end+make_interval(mins=>settings.buffer_minutes)>a.starts_at) then
    raise exception 'That time is no longer available. Choose another time.' using errcode='23P01';
  end if;
  select coalesce(sum(a.price_cents),0)::integer,
    coalesce(jsonb_agg(jsonb_build_object('id',a.id,'name',a.name,'price_cents',a.price_cents)
      order by a.id),'[]'::jsonb)
    into addon_price,addon_details from public.wh_addons a where a.id=any(addon_ids);

  -- Reuse a client only when BOTH email and phone match; never return their record.
  select id into customer_id from public.wh_clients
    where lower(email)=customer_email and phone=customer_phone order by created_at limit 1;
  if customer_id is null then
    insert into public.wh_clients(first_name,last_name,email,phone)
      values(customer_first,customer_last,customer_email,customer_phone) returning id into customer_id;
  end if;
  insert into public.wh_appointments(client_id,kind,service_id,duration_minutes,starts_at,ends_at,
    reserved_until,status,address,scraping_notes,addons,total_cents,request_id,request_payload,meeting_type)
    values(customer_id,case when p_service_id='consultation' then 'consultation' else 'massage' end,
      p_service_id,p_duration_minutes,p_starts_at,request_end,
      request_end+make_interval(mins=>settings.buffer_minutes),'pending',customer_address,area,
      addon_details,base_price+addon_price,p_request_id,payload,p_meeting_type)
    returning id into appointment_id;
  return jsonb_build_object('appointment_id',appointment_id,'status','pending',
    'starts_at',p_starts_at,'total_cents',base_price+addon_price);
end;
$$;
revoke all on function public.wh_request_booking(uuid,text,integer,timestamptz,text,text,text,text,text[],text,text,text)
  from public,anon,authenticated;
grant execute on function public.wh_request_booking(uuid,text,integer,timestamptz,text,text,text,text,text[],text,text,text)
  to anon,authenticated;

-- Existing private tables retain their staff-only RLS policies and grants.
notify pgrst, 'reload schema';
commit;
