-- Instalar após agendar-pix, substituindo PROJECT_REF pelo projeto de produção.
begin;
create or replace function private.processar_avisos() returns void
language plpgsql security definer set search_path='' as $$
declare item record;
begin
  for item in
    insert into private.avisos(fatura,dia)
    select id,dia from private.avisos_elegiveis
    on conflict(fatura,dia) do update set criado=now(),chave=gen_random_uuid(),estado='fila'
      where private.avisos.estado in ('fila','consulta_falhou') and private.avisos.criado<now()-interval '30 minutes'
    returning chave
  loop
    perform net.http_post(url:='https://PROJECT_REF.supabase.co/functions/v1/avisar-mensalidade',
      headers:=jsonb_build_object('Content-Type','application/json'),
      body:=jsonb_build_object('ticket',item.chave),timeout_milliseconds:=30000);
  end loop;
end $$;
revoke all on function private.processar_avisos() from public,anon,authenticated;
select cron.schedule('portal-avisos','20 12-22 * * *','select private.processar_avisos()');
commit;
