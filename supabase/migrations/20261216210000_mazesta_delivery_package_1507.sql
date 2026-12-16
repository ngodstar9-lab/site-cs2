-- Restrict MAZESTA ASTRAL 15.0.7 package management to authenticated administrators.
-- Public bucket reads remain public by design; object write/list permissions stay admin-only.
drop policy if exists mazesta_admin_delivery_select on storage.objects;
drop policy if exists mazesta_admin_delivery_insert on storage.objects;
drop policy if exists mazesta_admin_delivery_update on storage.objects;

create policy mazesta_admin_delivery_select
on storage.objects
for select
to authenticated
using (
  bucket_id = 'mazesta-deliveries'
  and name = 'releases/MAZESTA_ASTRAL_15_0_7_WINDOWS_INSTALL_BUNDLE.zip'
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  )
);

create policy mazesta_admin_delivery_insert
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'mazesta-deliveries'
  and name = 'releases/MAZESTA_ASTRAL_15_0_7_WINDOWS_INSTALL_BUNDLE.zip'
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  )
);

create policy mazesta_admin_delivery_update
on storage.objects
for update
to authenticated
using (
  bucket_id = 'mazesta-deliveries'
  and name = 'releases/MAZESTA_ASTRAL_15_0_7_WINDOWS_INSTALL_BUNDLE.zip'
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  )
)
with check (
  bucket_id = 'mazesta-deliveries'
  and name = 'releases/MAZESTA_ASTRAL_15_0_7_WINDOWS_INSTALL_BUNDLE.zip'
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  )
);
