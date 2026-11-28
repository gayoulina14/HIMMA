-- Himma : base de données et stockage des fichiers (à coller dans Supabase > SQL Editor > Run)

-- 1. Une seule table qui range toutes les données de l'app par "chemin"
create table if not exists public.docs (
  path text primary key,
  coll text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists docs_coll_idx on public.docs (coll);

-- 2. Qui a le droit de lire / écrire quoi
create or replace function public.doc_ok(p text, d jsonb, w boolean)
returns boolean language sql stable as $$
  select case
    when auth.uid() is null then false
    when p like 'data/users/%' then split_part(p, '/', 3) = auth.uid()::text
    when p like 'usernames/%' then (not w) or d->>'uid' = auth.uid()::text
    when p like 'groups/%' or p like 'posts/%' or p like 'fcm/%' then true
    when p ~ '^(gfu|pub|ex|pres)/' then (not w) or split_part(p, '/', 2) = auth.uid()::text
    when p like 'fr/%' or p like 'dm/%' then position(auth.uid()::text in split_part(p, '/', 2)) > 0
    else false
  end
$$;

alter table public.docs enable row level security;
drop policy if exists docs_read on public.docs;
drop policy if exists docs_insert on public.docs;
drop policy if exists docs_update on public.docs;
drop policy if exists docs_delete on public.docs;
create policy docs_read on public.docs for select to authenticated using (public.doc_ok(path, data, false));
create policy docs_insert on public.docs for insert to authenticated with check (public.doc_ok(path, data, true));
create policy docs_update on public.docs for update to authenticated using (public.doc_ok(path, data, true)) with check (public.doc_ok(path, data, true));
create policy docs_delete on public.docs for delete to authenticated using (public.doc_ok(path, data, true));
grant select, insert, update, delete on public.docs to authenticated;

-- 3. Mises à jour en direct (chat, fil, calendrier partagé…)
do $$ begin
  alter publication supabase_realtime add table public.docs;
exception when duplicate_object then null; end $$;

-- 4. Stockage des fichiers (50 Mo max par fichier)
insert into storage.buckets (id, name, public, file_size_limit)
values ('files', 'files', true, 52428800)
on conflict (id) do update set public = true, file_size_limit = 52428800;

drop policy if exists "himma upload" on storage.objects;
drop policy if exists "himma delete" on storage.objects;
drop policy if exists "himma read" on storage.objects;
create policy "himma upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "himma delete" on storage.objects for delete to authenticated
  using (bucket_id = 'files' and owner = auth.uid());
create policy "himma read" on storage.objects for select
  using (bucket_id = 'files');
