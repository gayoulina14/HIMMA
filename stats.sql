-- Himma : compteur de comptes (seulement des nombres, aucune info personnelle)
create or replace function public.himma_stats()
returns json language sql security definer set search_path = public, auth as $$
  select json_build_object(
    'total', (select count(*) from auth.users),
    'aujourdhui', (select count(*) from auth.users
                   where (created_at at time zone 'Europe/Madrid')::date = (now() at time zone 'Europe/Madrid')::date)
  )
$$;
revoke all on function public.himma_stats() from public;
grant execute on function public.himma_stats() to anon, authenticated;
