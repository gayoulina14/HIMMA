-- Himma : groupes de discussion entre amis (à coller dans Supabase > SQL Editor > Run)
-- Version 2 : corrige la création d'un groupe.
-- Seuls les membres d'un groupe peuvent lire et écrire ses messages.

create or replace function public.himma_gc_member(g text, u text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.docs where path = 'gc/' || g || '/meta' and data->'members' ? u)
$$;

create or replace function public.himma_gc_exists(g text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.docs where path = 'gc/' || g || '/meta')
$$;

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
    when p like 'st/%' then
      split_part(p, '/', 2) = auth.uid()::text
      or ((not w) and public.himma_friends(split_part(p, '/', 2), auth.uid()::text))
    when p like 'sr/%' then
      ((not w) and split_part(p, '/', 2) = auth.uid()::text)
      or (right(p, 36) = auth.uid()::text and public.himma_friends(split_part(p, '/', 2), auth.uid()::text))
    -- groupes entre amis : gc/<groupe>/meta et gc/<groupe>/msgs/...
    when p ~ '^gc/[^/]+/meta$' then
      public.himma_gc_member(split_part(p, '/', 2), auth.uid()::text)
      or ((d->'members') ? auth.uid()::text and ((not w) or not public.himma_gc_exists(split_part(p, '/', 2))))
    when p like 'gc/%' then public.himma_gc_member(split_part(p, '/', 2), auth.uid()::text)
    else false
  end
$$;
