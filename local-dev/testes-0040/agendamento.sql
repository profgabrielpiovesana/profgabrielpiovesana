-- Somente no cluster descartável. Nenhum POST sai do PostgreSQL.
create schema net;
create schema cron;
create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer)
returns bigint language sql as $$ select 1::bigint $$;
create function cron.schedule(text,text,text) returns bigint language sql as $$ select 1::bigint $$;
\ir ../../supabase/ops/conciliar-pix.sql
