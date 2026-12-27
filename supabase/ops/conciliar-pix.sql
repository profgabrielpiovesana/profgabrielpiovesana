begin;
create or replace function private.conciliar_pix() returns void
language plpgsql security definer set search_path='' as $$
declare item record;
begin
  for item in
    insert into private.consultas_pix(fatura)
    select id from public.mensalidades where asaas_payment_id is not null
      and estornado_em is null and cancelada_em is null
      -- Pendentes em toda rodada. Pagas recentes e uma faixa diária das antigas.
      and (pago_em is null or pago_em>=now()-interval '7 days'
        or (extract(hour from now() at time zone 'America/Sao_Paulo')=6
          and mod(abs(hashtext(id::text)::bigint),7)=extract(isodow from now() at time zone 'America/Sao_Paulo')-1))
    on conflict(fatura) do update set criada=now(),chave=gen_random_uuid()
    returning chave
  loop
    perform net.http_post(url:='https://PROJECT_REF.supabase.co/functions/v1/faturar-mensalidade',
      headers:=jsonb_build_object('Content-Type','application/json','x-consulta-pix',item.chave),
      body:='{}'::jsonb,timeout_milliseconds:=15000);
  end loop;
end $$;
revoke all on function private.conciliar_pix() from public,anon,authenticated;
select cron.schedule('portal-conciliar-pix','0 0,9,12,15,18,21 * * *','select private.conciliar_pix()');
commit;
