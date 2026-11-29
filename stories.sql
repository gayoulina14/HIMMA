-- Himma : stories visibles seulement par les amis (à coller dans Supabase > SQL Editor > Run)

create or replace function public.himma_friends(a text, b text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.docs
    where path in ('fr/' || a || '_' || b, 'fr/' || b || '_' || a)
      and data->>'status' = 'ok'
  )
$$;

create or replace function public.doc_ok(p text, d jsonb, w boolean)
returns boolean language sql stable as $$
  select case
    when auth.uid() is null then false
    when p like 'data/users/%' then split_part(p, '/', 3) = auth.uid()::text
    when p like 'usernames/%' then (not w) or d->>'uid' = auth.uid()::text
    when p like 'groups/%' or p like 'posts/%' or p like 'fcm/%' then true
    when p ~ '^(gfu|pub|ex|pres)/' then (not w) or split_part(p, '/', 2) = auth.uid()::text
    when p like 'fr/%' or p like 'dm/%' then position(auth.uid()::text in split_part(p, '/', 2)) > 0
    -- stories : st/<auteur>/<story>
    when p like 'st/%' then
      split_part(p, '/', 2) = auth.uid()::text
      or ((not w) and public.himma_friends(split_part(p, '/', 2), auth.uid()::text))
    -- vues et j'aime : sr/<auteur>/<story>_<spectateur>
    when p like 'sr/%' then
      ((not w) and split_part(p, '/', 2) = auth.uid()::text)
      or (right(p, 36) = auth.uid()::text and public.himma_friends(split_part(p, '/', 2), auth.uid()::text))
    else false
  end
$$;
