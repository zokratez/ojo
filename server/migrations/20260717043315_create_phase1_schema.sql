create table public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.scans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  image_key text not null,
  capture jsonb not null,
  status text not null default 'processing'
    check (status in ('processing', 'identified', 'dossier_ready', 'failed')),
  latency_ms integer check (latency_ms is null or latency_ms >= 0),
  error jsonb,
  created_at timestamptz not null default now()
);

create table public.identifications (
  scan_id uuid primary key references public.scans(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  payload jsonb not null,
  confidence double precision not null check (confidence >= 0 and confidence <= 1),
  created_at timestamptz not null default now()
);

create table public.dossiers (
  scan_id uuid primary key references public.scans(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  tier text not null default 'fast' check (tier = 'fast'),
  payload jsonb not null,
  cost_usd numeric(10, 6) not null check (cost_usd >= 0),
  latency_ms integer not null check (latency_ms >= 0),
  truncated boolean not null default false,
  created_at timestamptz not null default now()
);

create index scans_user_id_created_at_idx on public.scans(user_id, created_at desc);
create index identifications_user_id_idx on public.identifications(user_id);
create index dossiers_user_id_idx on public.dossiers(user_id);

alter table public.users enable row level security;
alter table public.scans enable row level security;
alter table public.identifications enable row level security;
alter table public.dossiers enable row level security;

create policy "users_select_own" on public.users for select to authenticated
  using ((select auth.uid()) = id);
create policy "users_insert_own" on public.users for insert to authenticated
  with check ((select auth.uid()) = id);
create policy "users_update_own" on public.users for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

create policy "scans_select_own" on public.scans for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "scans_insert_own" on public.scans for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "scans_update_own" on public.scans for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy "identifications_select_own" on public.identifications for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "identifications_insert_own" on public.identifications for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.scans
      where scans.id = scan_id and scans.user_id = (select auth.uid())
    )
  );

create policy "dossiers_select_own" on public.dossiers for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "dossiers_insert_own" on public.dossiers for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.scans
      where scans.id = scan_id and scans.user_id = (select auth.uid())
    )
  );
create policy "dossiers_update_own" on public.dossiers for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

grant select, insert, update on public.users to authenticated;
grant select, insert, update on public.scans to authenticated;
grant select, insert on public.identifications to authenticated;
grant select, insert, update on public.dossiers to authenticated;

insert into storage.buckets (id, name, public)
values ('scan-images', 'scan-images', false)
on conflict (id) do update set public = false;

create policy "scan_images_select_own" on storage.objects for select to authenticated
  using (
    bucket_id = 'scan-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "scan_images_insert_own" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'scan-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "scan_images_update_own" on storage.objects for update to authenticated
  using (
    bucket_id = 'scan-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'scan-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
create policy "scan_images_delete_own" on storage.objects for delete to authenticated
  using (
    bucket_id = 'scan-images'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
