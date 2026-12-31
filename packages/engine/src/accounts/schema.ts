/** Listings schema and row rules. One user cannot edit another user's listing. */

export const LISTINGS_SCHEMA_SQL = `-- Accounts and listings. The public anon key is enough for the site.
-- Never put a service-role secret in the site or in chat.

create table if not exists listings (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users (id),
  title text not null,
  body text not null default '',
  place text not null default '',
  published boolean not null default false,
  submission_id text,
  created_at timestamptz not null default now()
);

create table if not exists listing_media (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references listings (id) on delete cascade,
  owner uuid not null references auth.users (id),
  path text not null,
  kind text not null,
  bytes integer not null
);

alter table listings enable row level security;
alter table listing_media enable row level security;

-- Reapplying the generated schema also updates an existing project.
alter table listings add column if not exists submission_id text;
drop policy if exists listings_public_read on listings;
drop policy if exists listings_owner_write on listings;
drop policy if exists listing_media_public_read on listing_media;
drop policy if exists listing_media_owner_write on listing_media;

create policy listings_public_read on listings
  for select using (published = true);

create policy listings_owner_write on listings
  for all to authenticated using (auth.uid() = owner) with check (auth.uid() = owner);

create policy listing_media_public_read on listing_media
  for select using (
    exists (select 1 from listings where listings.id = listing_media.listing_id
      and listings.owner = listing_media.owner and listings.published = true)
  );

create policy listing_media_owner_write on listing_media
  for all to authenticated using (
    auth.uid() = owner and exists (select 1 from listings
      where listings.id = listing_media.listing_id and listings.owner = auth.uid())
  ) with check (
    auth.uid() = owner and exists (select 1 from listings
      where listings.id = listing_media.listing_id and listings.owner = auth.uid())
  );

-- Retries share the same submission and object path, even after a lost response.
create unique index if not exists listings_owner_submission on listings (owner, submission_id);
create unique index if not exists listing_media_listing_path on listing_media (listing_id, path);

grant select on table listings to anon, authenticated;
grant select, insert, update, delete on table listings to authenticated;
grant select on table listing_media to anon, authenticated;
grant select, insert, update, delete on table listing_media to authenticated;

insert into storage.buckets (id, name, public)
values ('listing-media', 'listing-media', false)
on conflict (id) do update set public = false;

drop policy if exists listing_media_public_objects on storage.objects;
drop policy if exists listing_media_owner_objects on storage.objects;
create policy listing_media_public_objects on storage.objects
  for select using (
    bucket_id = 'listing-media' and exists (
      select 1 from public.listing_media m
      join public.listings l on l.id = m.listing_id and l.owner = m.owner
      where l.published = true and m.path = storage.objects.name
        and m.owner::text = (storage.foldername(storage.objects.name))[1]
        and m.listing_id::text = (storage.foldername(storage.objects.name))[2]
    )
  );

create policy listing_media_owner_objects on storage.objects
  for all to authenticated using (bucket_id = 'listing-media' and auth.uid()::text = (storage.foldername(name))[1])
  with check (bucket_id = 'listing-media' and auth.uid()::text = (storage.foldername(name))[1]);
`;

export function ownerMayEdit(ownerId: string, actorId: string | null): boolean {
  return actorId !== null && actorId !== "" && actorId === ownerId;
}
