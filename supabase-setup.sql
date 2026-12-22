-- 9 SẠCH YEP 2026 • REALTIME VOTING
-- Chạy TOÀN BỘ file này MỘT LẦN trong Supabase > SQL Editor.
-- Không chạy trên database chứa bảng trùng tên của dự án khác.
-- Không lưu service_role key hoặc mật khẩu trong website.

create extension if not exists pgcrypto;

create table if not exists public.poll_rounds (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'main' check (kind in ('main','runoff')),
  state text not null default 'ready' check (state in ('ready','live','paused','closed')),
  started_at timestamptz,
  ends_at timestamptz,
  paused_remaining_ms integer,
  closed_at timestamptz,
  reveal_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.event_settings (
  id integer primary key check (id = 1),
  title text not null default '9 SẠCH YEAR END PARTY 2026',
  subtitle text not null default 'THE VOICE OF 9 SẠCH',
  background_path text,
  current_round_id uuid references public.poll_rounds(id),
  updated_at timestamptz not null default now()
);
create table if not exists public.contestants (
  id uuid primary key default gen_random_uuid(),
  slot integer not null unique check (slot between 1 and 5),
  name text not null check (char_length(name) between 1 and 80)
);
create table if not exists public.round_entries (
  round_id uuid not null references public.poll_rounds(id),
  contestant_id uuid not null references public.contestants(id),
  slot integer not null,
  name_snapshot text not null,
  primary key (round_id, contestant_id),
  unique (round_id, slot)
);
create table if not exists public.votes (
  round_id uuid not null,
  voter_id uuid not null,
  contestant_id uuid not null,
  cast_at timestamptz not null default now(),
  primary key (round_id, voter_id),
  foreign key (round_id, contestant_id)
    references public.round_entries(round_id, contestant_id)
);
create index if not exists votes_tally_idx on public.votes (round_id, contestant_id);
create table if not exists public.event_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

-- Mặc định có 5 thí sinh; tên có thể thay trong trang Admin.
insert into public.contestants(slot,name) values
 (1,'Thí sinh 01'),(2,'Thí sinh 02'),(3,'Thí sinh 03'),
 (4,'Thí sinh 04'),(5,'Thí sinh 05')
on conflict (slot) do nothing;

do $$
declare v_round uuid;
begin
  if not exists (select 1 from public.event_settings where id = 1) then
    insert into public.poll_rounds(kind,state) values('main','ready') returning id into v_round;
    insert into public.event_settings(id,current_round_id) values(1,v_round);
    insert into public.round_entries(round_id, contestant_id, slot, name_snapshot)
      select v_round,id,slot,name from public.contestants order by slot;
  end if;
end;
$$;

-- Không cho phép khách đọc trực tiếp bảng phiếu hoặc danh sách admin.
alter table public.event_settings enable row level security;
alter table public.contestants enable row level security;
alter table public.poll_rounds enable row level security;
alter table public.round_entries enable row level security;
alter table public.votes enable row level security;
alter table public.event_admins enable row level security;

revoke all on public.event_settings, public.contestants,
  public.poll_rounds, public.round_entries, public.votes,
  public.event_admins from anon, authenticated;
grant select on public.event_settings, public.contestants,
  public.poll_rounds, public.round_entries to anon, authenticated;

drop policy if exists "read event" on public.event_settings;
create policy "read event" on public.event_settings for select to anon,authenticated using (true);
drop policy if exists "read contestants" on public.contestants;
create policy "read contestants" on public.contestants for select to anon,authenticated using (true);
drop policy if exists "read round state" on public.poll_rounds;
create policy "read round state" on public.poll_rounds for select to anon,authenticated using (true);
drop policy if exists "read round entries" on public.round_entries;
create policy "read round entries" on public.round_entries for select to anon,authenticated using (true);
-- Không tạo SELECT/INSERT policy nào cho votes: chỉ RPC kiểm tra thời gian mới được ghi.

create or replace function public.is_event_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null
    and coalesce(auth.jwt() ->> 'is_anonymous','false') <> 'true'
    and exists (select 1 from public.event_admins a where a.user_id = auth.uid());
$$;

-- Hàm server kiểm tra trạng thái và thời gian, không phụ thuộc đồng hồ người xem.
create or replace function public.get_public_state()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_event public.event_settings%rowtype;
  v_round public.poll_rounds%rowtype;
  v_now timestamptz := clock_timestamp();
  v_phase text;
  v_entries jsonb;
  v_results jsonb := null;
  v_voted boolean;
begin
  select * into v_event from public.event_settings where id=1;
  if not found then raise exception 'Chưa khởi tạo sự kiện'; end if;
  select * into v_round from public.poll_rounds where id=v_event.current_round_id;
  if not found then raise exception 'Chưa có vòng bình chọn'; end if;

  v_phase := case
    when v_round.state='ready' then 'ready'
    when v_round.state='paused' then 'paused'
    when v_round.state='live' and v_now < v_round.ends_at then 'live'
    when v_round.state='live' and v_now < v_round.ends_at + interval '3 seconds' then 'countdown'
    when v_round.state='closed' and v_now < v_round.reveal_at then 'countdown'
    else 'results' end;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', e.contestant_id, 'slot', e.slot, 'name', e.name_snapshot
  ) order by e.slot), '[]'::jsonb) into v_entries
  from public.round_entries e where e.round_id=v_round.id;

  -- BẢO MẬT KẾT QUẢ: không trả bất kỳ lượt phiếu hoặc điểm nào trước khi đến thời điểm công bố.
  if v_phase = 'results' then
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', e.contestant_id, 'slot', e.slot, 'name', e.name_snapshot,
      'votes', (select count(*)::integer from public.votes v
                where v.round_id=e.round_id and v.contestant_id=e.contestant_id)
    ) order by e.slot), '[]'::jsonb) into v_results
    from public.round_entries e where e.round_id=v_round.id;
  end if;

  select exists(select 1 from public.votes
                where round_id=v_round.id and voter_id=auth.uid()) into v_voted;

  return jsonb_build_object(
    'server_now', floor(extract(epoch from v_now)*1000),
    'event', jsonb_build_object('title',v_event.title,
      'subtitle',v_event.subtitle,'background_path',v_event.background_path),
    'round', jsonb_build_object('id',v_round.id,'kind',v_round.kind,
      'state',v_round.state,'phase',v_phase,
      'started_at',v_round.started_at,'ends_at',v_round.ends_at,
      'paused_remaining_ms',v_round.paused_remaining_ms,
      'reveal_at',v_round.reveal_at),
    'entries',v_entries,'results',v_results,'has_voted',v_voted
  );
end;
$$;

-- Mỗi tài khoản khách ẩn danh = 1 phiếu / vòng. Ràng buộc unique nằm ở DB.
create or replace function public.cast_vote(p_contestant_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_round public.poll_rounds%rowtype;
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Vui lòng bật đăng nhập ẩn danh'; end if;
  select r.* into v_round from public.poll_rounds r
    join public.event_settings e on e.current_round_id=r.id and e.id=1
    for share of r;
  if not found then raise exception 'Không tìm thấy vòng bình chọn'; end if;
  if v_round.state <> 'live' or clock_timestamp() >= v_round.ends_at then
    raise exception 'Vòng bình chọn đã đóng hoặc chưa mở';
  end if;
  if not exists (select 1 from public.round_entries
      where round_id=v_round.id and contestant_id=p_contestant_id) then
    raise exception 'Thí sinh không hợp lệ';
  end if;
  if exists (select 1 from public.votes where round_id=v_round.id and voter_id=v_uid) then
    raise exception 'Bạn đã bình chọn trong vòng này';
  end if;
  insert into public.votes(round_id,voter_id,contestant_id)
    values(v_round.id,v_uid,p_contestant_id);
  return jsonb_build_object('ok',true);
end;
$$;

create or replace function public.admin_get_stats()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_round_id uuid;
  v_list jsonb;
  v_total integer;
begin
  if not public.is_event_admin() then raise exception 'Không có quyền quản trị'; end if;
  select current_round_id into v_round_id from public.event_settings where id=1;
  select count(*)::integer into v_total from public.votes where round_id=v_round_id;
  select coalesce(jsonb_agg(jsonb_build_object('id',e.contestant_id,
    'name',e.name_snapshot,'slot',e.slot,
    'votes',(select count(*)::integer from public.votes v
             where v.round_id=e.round_id and v.contestant_id=e.contestant_id)
  ) order by e.slot),'[]'::jsonb) into v_list
  from public.round_entries e where e.round_id=v_round_id;
  return jsonb_build_object('round_id',v_round_id,'total',v_total,'entries',v_list);
end;
$$;

create or replace function public.admin_save_details(
  p_title text, p_subtitle text, p_names text[]
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_round public.poll_rounds%rowtype; v_i integer;
begin
  if not public.is_event_admin() then raise exception 'Không có quyền quản trị'; end if;
  select r.* into v_round from public.poll_rounds r
    join public.event_settings e on e.current_round_id=r.id where e.id=1 for update of r;
  if v_round.state <> 'ready' then raise exception 'Chỉ được sửa tên trước khi mở bình chọn'; end if;
  if nullif(btrim(p_title),'') is null or char_length(p_title)>120 then
    raise exception 'Tên sự kiện không hợp lệ'; end if;
  if nullif(btrim(p_subtitle),'') is null or char_length(p_subtitle)>120 then
    raise exception 'Tên cuộc thi không hợp lệ'; end if;
  if coalesce(array_length(p_names,1),0)<>5 then raise exception 'Phải có đúng 5 thí sinh'; end if;
  for v_i in 1..5 loop
    if nullif(btrim(p_names[v_i]),'') is null or char_length(p_names[v_i])>80 then
      raise exception 'Tên thí sinh % không hợp lệ', v_i;
    end if;
    update public.contestants set name=btrim(p_names[v_i]) where slot=v_i;
  end loop;
  update public.event_settings set title=btrim(p_title),subtitle=btrim(p_subtitle),
    updated_at=clock_timestamp() where id=1;
  update public.round_entries e set name_snapshot=c.name
    from public.contestants c where e.round_id=v_round.id and e.contestant_id=c.id;
end;
$$;

create or replace function public.admin_set_background(p_path text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_event_admin() then raise exception 'Không có quyền quản trị'; end if;
  if p_path is not null and (char_length(p_path)>300 or
    p_path !~ '^[a-zA-Z0-9_./-]+$') then
    raise exception 'Đường dẫn hình nền không hợp lệ'; end if;
  update public.event_settings set background_path=p_path,
    updated_at=clock_timestamp() where id=1;
end;
$$;

create or replace function public.admin_start_round()
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_round public.poll_rounds%rowtype; v_now timestamptz := clock_timestamp();
begin
  if not public.is_event_admin() then raise exception 'Không có quyền quản trị'; end if;
  select r.* into v_round from public.poll_rounds r
    join public.event_settings e on e.current_round_id=r.id where e.id=1 for update of r;
  if v_round.state <> 'ready' then raise exception 'Vòng này đã bắt đầu'; end if;
  update public.poll_rounds set state='live',started_at=v_now,
    ends_at=v_now+interval '180 seconds',paused_remaining_ms=null,
    closed_at=null,reveal_at=null where id=v_round.id;
end;
$$;

create or replace function public.admin_pause_round()
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_round public.poll_rounds%rowtype; v_rem integer;
begin
  if not public.is_event_admin() then raise exception 'Không có quyền quản trị'; end if;
  select r.* into v_round from public.poll_rounds r
    join public.event_settings e on e.current_round_id=r.id where e.id=1 for update of r;
  if v_round.state <> 'live' or clock_timestamp()>=v_round.ends_at then
    raise exception 'Không thể tạm dừng vòng đã đóng'; end if;
  v_rem := greatest(1,ceil(extract(epoch from(v_round.ends_at-clock_timestamp()))*1000))::integer;
  update public.poll_rounds set state='paused',paused_remaining_ms=v_rem where id=v_round.id;
end;
$$;

create or replace function public.admin_resume_round()
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_round public.poll_rounds%rowtype;
begin
  if not public.is_event_admin() then raise exception 'Không có quyền quản trị'; end if;
  select r.* into v_round from public.poll_rounds r
    join public.event_settings e on e.current_round_id=r.id where e.id=1 for update of r;
  if v_round.state <> 'paused' then raise exception 'Vòng chưa tạm dừng'; end if;
  update public.poll_rounds set state='live',
    ends_at=clock_timestamp()+v_round.paused_remaining_ms * interval '1 millisecond',
    paused_remaining_ms=null where id=v_round.id;
end;
$$;

create or replace function public.admin_close_round()
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_round public.poll_rounds%rowtype; v_now timestamptz := clock_timestamp();
begin
  if not public.is_event_admin() then raise exception 'Không có quyền quản trị'; end if;
  select r.* into v_round from public.poll_rounds r
    join public.event_settings e on e.current_round_id=r.id where e.id=1 for update of r;
  if v_round.state not in ('live','paused') then raise exception 'Vòng không đang mở'; end if;
  if v_round.state='live' and v_now>=v_round.ends_at then
    raise exception 'Vòng đã tự đóng theo thời gian'; end if;
  update public.poll_rounds set state='closed',closed_at=v_now,
    reveal_at=v_now+interval '3 seconds',paused_remaining_ms=null where id=v_round.id;
end;
$$;

-- Tạo vòng mới lưu lịch sử vòng cũ, giữ đúng 5 thí sinh cấu hình.
create or replace function public.admin_prepare_new_round()
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_round public.poll_rounds%rowtype; v_id uuid; v_now timestamptz:=clock_timestamp();
begin
  if not public.is_event_admin() then raise exception 'Không có quyền quản trị'; end if;
  select r.* into v_round from public.poll_rounds r
    join public.event_settings e on e.current_round_id=r.id where e.id=1 for update of r;
  if v_round.state='paused' or (v_round.state='live' and v_now<v_round.ends_at)
    or (v_round.state='closed' and v_now<v_round.reveal_at)
    or (v_round.state='live' and v_now<v_round.ends_at+interval '3 seconds') then
    raise exception 'Cần kết thúc và công bố vòng hiện tại trước'; end if;
  insert into public.poll_rounds(kind,state) values('main','ready') returning id into v_id;
  insert into public.round_entries(round_id,contestant_id,slot,name_snapshot)
    select v_id,id,slot,name from public.contestants order by slot;
  update public.event_settings set current_round_id=v_id,updated_at=v_now where id=1;
end;
$$;

-- Chỉ tạo vòng phụ khi thực sự hòa điểm cao nhất và đã có ít nhất 1 phiếu.
create or replace function public.admin_prepare_runoff()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_round public.poll_rounds%rowtype;
  v_now timestamptz:=clock_timestamp();
  v_id uuid;
  v_max integer;
  v_winners integer;
begin
  if not public.is_event_admin() then raise exception 'Không có quyền quản trị'; end if;
  select r.* into v_round from public.poll_rounds r
    join public.event_settings e on e.current_round_id=r.id where e.id=1 for update of r;
  if v_round.state in ('ready','paused') or
    (v_round.state='live' and v_now<v_round.ends_at+interval '3 seconds') or
    (v_round.state='closed' and v_now<v_round.reveal_at) then
    raise exception 'Chưa đến thời điểm công bố'; end if;

  with tallies as (
    select e.contestant_id,count(v.voter_id)::integer as n
    from public.round_entries e left join public.votes v
      on e.round_id=v.round_id and e.contestant_id=v.contestant_id
    where e.round_id=v_round.id group by e.contestant_id
  )
  select max(n) into v_max from tallies;

  select count(*) into v_winners from public.round_entries e
    where e.round_id=v_round.id and
     (select count(*) from public.votes v where v.round_id=e.round_id
       and v.contestant_id=e.contestant_id)=v_max;
  if coalesce(v_max,0)=0 or v_winners<2 then
    raise exception 'Không có trường hợp hòa điểm cao nhất để tạo vòng phụ'; end if;

  insert into public.poll_rounds(kind,state) values('runoff','ready') returning id into v_id;
  insert into public.round_entries(round_id,contestant_id,slot,name_snapshot)
    select v_id,e.contestant_id,e.slot,e.name_snapshot from public.round_entries e
    where e.round_id=v_round.id and
     (select count(*) from public.votes v where v.round_id=e.round_id
       and v.contestant_id=e.contestant_id)=v_max order by e.slot;
  update public.event_settings set current_round_id=v_id,updated_at=v_now where id=1;
end;
$$;

-- Thu hẹp quyền gọi RPC: các thao tác Admin không được public/anon gọi.
revoke all on function public.is_event_admin() from public,anon,authenticated;
revoke all on function public.get_public_state() from public,anon,authenticated;
revoke all on function public.cast_vote(uuid) from public,anon,authenticated;
revoke all on function public.admin_get_stats() from public,anon,authenticated;
revoke all on function public.admin_save_details(text,text,text[]) from public,anon,authenticated;
revoke all on function public.admin_set_background(text) from public,anon,authenticated;
revoke all on function public.admin_start_round() from public,anon,authenticated;
revoke all on function public.admin_pause_round() from public,anon,authenticated;
revoke all on function public.admin_resume_round() from public,anon,authenticated;
revoke all on function public.admin_close_round() from public,anon,authenticated;
revoke all on function public.admin_prepare_new_round() from public,anon,authenticated;
revoke all on function public.admin_prepare_runoff() from public,anon,authenticated;

grant execute on function public.get_public_state() to anon,authenticated;
grant execute on function public.cast_vote(uuid) to authenticated;
grant execute on function public.is_event_admin() to authenticated;
grant execute on function public.admin_get_stats() to authenticated;
grant execute on function public.admin_save_details(text,text,text[]) to authenticated;
grant execute on function public.admin_set_background(text) to authenticated;
grant execute on function public.admin_start_round() to authenticated;
grant execute on function public.admin_pause_round() to authenticated;
grant execute on function public.admin_resume_round() to authenticated;
grant execute on function public.admin_close_round() to authenticated;
grant execute on function public.admin_prepare_new_round() to authenticated;
grant execute on function public.admin_prepare_runoff() to authenticated;

-- Storage: mọi người xem được hình nền, nhưng chỉ admin được tải lên/chỉnh sửa.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('stage-backgrounds','stage-backgrounds',true,5242880,
  array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public=true,file_size_limit=5242880,
  allowed_mime_types=excluded.allowed_mime_types;

drop policy if exists "9sach admin uploads backgrounds" on storage.objects;
create policy "9sach admin uploads backgrounds" on storage.objects
  for insert to authenticated
  with check (bucket_id='stage-backgrounds' and public.is_event_admin());
drop policy if exists "9sach admin removes backgrounds" on storage.objects;
create policy "9sach admin removes backgrounds" on storage.objects
  for delete to authenticated
  using (bucket_id='stage-backgrounds' and public.is_event_admin());

-- Event settings và trạng thái vòng được phát qua Realtime; KHÔNG thêm bảng votes!
do $$
begin
  if not exists (select 1 from pg_publication_tables
    where pubname='supabase_realtime' and schemaname='public' and tablename='event_settings') then
    alter publication supabase_realtime add table public.event_settings;
  end if;
  if not exists (select 1 from pg_publication_tables
    where pubname='supabase_realtime' and schemaname='public' and tablename='poll_rounds') then
    alter publication supabase_realtime add table public.poll_rounds;
  end if;
  if not exists (select 1 from pg_publication_tables
    where pubname='supabase_realtime' and schemaname='public' and tablename='contestants') then
    alter publication supabase_realtime add table public.contestants;
  end if;
end;
$$;

-- BƯỚC SAU KHI CHẠY SQL:
-- (1) Supabase > Authentication > Providers > Anonymous Sign-ins: ENABLE.
-- (2) Tạo admin email/password trong Authentication > Users.
-- (3) Thay UUID bên dưới bằng UUID của admin rồi chạy LỆNH RIÊNG NÀY:
-- insert into public.event_admins(user_id) values ('PASTE-ADMIN-UUID-HERE')
-- on conflict (user_id) do nothing;
-- (4) Cấu hình URL và PUBLISHABLE KEY trong config.js (tuyệt đối không dùng service_role).
