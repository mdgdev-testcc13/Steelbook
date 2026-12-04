-- Steelbook : collection et wishlist synchronisées par utilisateur.
-- À exécuter une fois dans Supabase : SQL Editor → New query → coller → Run.

create table if not exists public.steelbook_collections (
  user_id    uuid primary key references auth.users (id) on delete cascade default auth.uid(),
  data       jsonb not null default '{"collection": [], "wishlist": []}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.steelbook_collections enable row level security;

-- Chaque utilisateur ne voit et ne modifie que sa propre ligne.
drop policy if exists "lecture de sa collection" on public.steelbook_collections;
create policy "lecture de sa collection" on public.steelbook_collections
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "création de sa collection" on public.steelbook_collections;
create policy "création de sa collection" on public.steelbook_collections
  for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists "mise à jour de sa collection" on public.steelbook_collections;
create policy "mise à jour de sa collection" on public.steelbook_collections
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "suppression de sa collection" on public.steelbook_collections;
create policy "suppression de sa collection" on public.steelbook_collections
  for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.steelbook_collections from anon;
grant select, insert, update, delete on public.steelbook_collections to authenticated;
