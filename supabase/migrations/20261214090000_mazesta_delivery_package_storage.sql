-- MAZESTA ASTRAL: customer delivery package storage.
-- The bucket is public for download links, but only profiles with the server-managed
-- role=admin can list, upload, or replace the single current package object.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'mazesta-deliveries',
  'mazesta-deliveries',
  true,
  20971520,
  array['application/zip', 'application/x-zip-compressed', 'application/octet-stream']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "mazesta_admin_delivery_select" on storage.objects;
drop policy if exists "mazesta_admin_delivery_insert" on storage.objects;
drop policy if exists "mazesta_admin_delivery_update" on storage.objects;

create policy "mazesta_admin_delivery_select"
on storage.objects for select to authenticated
using (
  bucket_id = 'mazesta-deliveries'
  and name = 'releases/MAZESTA_ASTRAL_15_0_3_WINDOWS_INSTALL_BUNDLE.zip'
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  )
);

create policy "mazesta_admin_delivery_insert"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'mazesta-deliveries'
  and name = 'releases/MAZESTA_ASTRAL_15_0_3_WINDOWS_INSTALL_BUNDLE.zip'
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  )
);

create policy "mazesta_admin_delivery_update"
on storage.objects for update to authenticated
using (
  bucket_id = 'mazesta-deliveries'
  and name = 'releases/MAZESTA_ASTRAL_15_0_3_WINDOWS_INSTALL_BUNDLE.zip'
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  )
)
with check (
  bucket_id = 'mazesta-deliveries'
  and name = 'releases/MAZESTA_ASTRAL_15_0_3_WINDOWS_INSTALL_BUNDLE.zip'
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  )
);
