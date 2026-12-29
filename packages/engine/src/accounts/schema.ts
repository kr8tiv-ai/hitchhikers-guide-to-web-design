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

create policy listings_public_read on listings
  for select using (published = true);

create policy listings_owner_write on listings
  for all using (auth.uid() = owner) with check (auth.uid() = owner);

create policy listing_media_public_read on listing_media
  for select using (
    exists (select 1 from listings where listings.id = listing_id and listings.published = true)
  );

create policy listing_media_owner_write on listing_media
  for all using (auth.uid() = owner) with check (auth.uid() = owner);

grant select on table listings to anon, authenticated;
grant select, insert, update, delete on table listings to authenticated;
grant select on table listing_media to anon, authenticated;
grant select, insert, update, delete on table listing_media to authenticated;

insert into storage.buckets (id, name, public)
values ('listing-media', 'listing-media', true)
on conflict (id) do nothing;

create policy listing_media_public_objects on storage.objects
  for select using (bucket_id = 'listing-media');

create policy listing_media_owner_objects on storage.objects
  for all using (bucket_id = 'listing-media' and auth.uid()::text = (storage.foldername(name))[1])
  with check (bucket_id = 'listing-media' and auth.uid()::text = (storage.foldername(name))[1]);
`;

export function ownerMayEdit(ownerId: string, actorId: string | null): boolean {
  return actorId !== null && actorId !== "" && actorId === ownerId;
}
