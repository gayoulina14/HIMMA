-- Himma : Real de révision
-- Toutes les 5 minutes, Supabase prévient Himma ; Himma envoie la notif « C'est l'heure du Real ! » une fois par jour.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule(jobid) from cron.job where jobname = 'himma-real';
select cron.schedule(
  'himma-real',
  '*/5 * * * *',
  $$ select net.http_post(
       url := 'https://himma-omega.vercel.app/api/push',
       body := '{"kind":"realtick"}'::jsonb,
       headers := '{"Content-Type":"application/json"}'::jsonb
     ) $$
);
