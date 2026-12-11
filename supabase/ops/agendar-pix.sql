-- Replace PROJECT_REF with the verified Supabase project reference.
begin;
create extension if not exists pg_cron;
create extension if not exists pg_net;
create or replace function private.processar_pix() returns void
language plpgsql security definer set search_path='' as $$
declare
  item record;
begin
  if not pg_try_advisory_xact_lock(880552211) then return; end if;
  perform private.reservar_pix((now() at time zone 'America/Sao_Paulo')::date);
  for item in
    update private.fila_pix q set tentativa=now(),chave=gen_random_uuid()
    from public.mensalidades f join private.planos_pix t on t.aluno_id=f.aluno_id
      join public.alunos a on a.user_id=f.aluno_id
    where f.id=q.fatura and f.fatura_url is null and f.pago_em is null and f.estornado_em is null
      and a.ativo and a.cobranca_automatica and t.ativo
      and (q.tentativa is null or q.tentativa < now()-interval '50 minutes')
    returning q.fatura,q.chave
  loop
    perform net.http_post(url:='https://PROJECT_REF.supabase.co/functions/v1/faturar-mensalidade',
      headers:=jsonb_build_object('Content-Type','application/json','x-pix-ticket',item.chave),
      body:=jsonb_build_object('id',item.fatura),timeout_milliseconds:=30000);
  end loop;
end $$;
revoke all on function private.processar_pix() from public,anon,authenticated;
select cron.schedule('portal-pix-horario','7 * * * *','select private.processar_pix()');
commit;
