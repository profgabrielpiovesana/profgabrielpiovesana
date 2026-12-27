begin;
do $$
declare u uuid:=gen_random_uuid(); t timestamptz; f uuid;
begin
execute replace(pg_get_functiondef('private.acesso_por_pagamento()'::regprocedure),'statement_timestamp()', 'current_setting(''teste.agora'')::timestamptz');
insert into auth.users(id,email) values(u,'ciclo@example.invalid');
insert into public.alunos(user_id,nome,email,ativo,cobranca_automatica) values(u,'Ciclo','ciclo@example.invalid',true,true);
perform set_config('request.jwt.claim.sub',u::text,true);
insert into private.planos_pix(aluno_id,inicio,dia,valor,cliente) values(u,'2026-12-01',17,12000,'cus_ciclo');
insert into private.planos_base_beneficios36(aluno_id,valor_bruto_centavos,base_confiavel,origem_base) values(u,12000,true,'docente_confirmada');
perform private.reservar_pix('2026-12-12');
select id,acesso_ate into strict f,t from public.mensalidades where aluno_id=u;
perform set_config('teste.agora','2026-12-19 23:59:59-03',true);
assert (select acesso_valido from private.acesso_por_pagamento());
perform set_config('teste.agora','2026-12-20 00:00-03',true);
assert not (select acesso_valido from private.acesso_por_pagamento());
update public.mensalidades set vencimento_anterior41=vencimento,vencimento='2026-12-21',asaas_payment_id='pay_retro41' where id=f;
perform set_config('teste.agora','2026-12-23 23:59:59-03',true);
assert (select acesso_valido from private.acesso_por_pagamento());
perform set_config('teste.agora','2026-12-24 00:00-03',true);
assert not (select acesso_valido from private.acesso_por_pagamento());
perform set_config('teste.agora','2026-12-27 12:00-03',true);
update public.mensalidades set pago_em=current_setting('teste.agora')::timestamptz where id=f;
update public.mensalidades set pago_em=now() where id=f;
perform private.conciliar_pix();
assert public.consumir_consulta_pix((select chave from private.consultas_pix where fatura=f)) is not null;
assert not exists(select from private.consultas_pix where fatura=f);
insert into public.mensalidades(aluno_id,competencia,vencimento,vencimento_anterior41,valor_centavos,acesso_ate,asaas_cliente_id,asaas_payment_id)
values(u,'2027-06-01','2027-06-29','2027-06-10',12000,'2027-07-01 00:00-03','cus_ciclo','pay_jun41');
update public.mensalidades set acesso_ate='2027-07-01 00:00-03' where aluno_id=u and competencia='2027-06-01';
assert private.prazo_retro41(u,'2027-06-13 00:00-03')='2027-07-01 00:00-03'::timestamptz;
execute replace(pg_get_functiondef('public.vencimento_emissao40(uuid)'::regprocedure),'statement_timestamp()', 'current_setting(''teste.agora'')::timestamptz');
perform set_config('teste.agora','2027-05-01 12:00-03',true);
assert public.vencimento_emissao40(f)=date '2027-05-03';
perform set_config('teste.agora','2027-04-21 12:00-03',true);
assert public.vencimento_emissao40(f)=date '2027-04-22';
perform set_config('teste.agora','2026-12-27 12:00-03',true);
assert (select acesso_valido from private.acesso_por_pagamento());
perform private.reservar_pix('2027-01-12');
assert t='2027-01-21 00:00-03'::timestamptz; assert (select vencimento=date '2027-01-18' from public.mensalidades where aluno_id=u and competencia='2027-01-01');
update public.mensalidades set vencimento_anterior41=vencimento,vencimento='2027-01-22',asaas_payment_id='pay_ren41'
 where aluno_id=u and competencia='2027-01-01';
perform set_config('teste.agora','2027-01-24 23:59:59-03',true);
assert (select acesso_valido from private.acesso_por_pagamento());
perform set_config('teste.agora','2027-01-25 00:00-03',true);
assert not (select acesso_valido from private.acesso_por_pagamento());
perform private.reservar_pix('2027-02-12');
assert (select vencimento=date '2027-02-17' from public.mensalidades where aluno_id=u and competencia='2027-02-01');
-- 31/01 é domingo. O limite de 04/02 pertence à competência de janeiro.
update public.mensalidades set vencimento_anterior41='2027-02-01',vencimento='2027-02-05'
 where aluno_id=u and competencia='2027-01-01';
assert private.prazo_retro41(u,'2027-02-04 00:00-03')='2027-02-08 00:00-03'::timestamptz;
assert private.prazo_retro41(u,'2027-01-21 00:00-03')='2027-01-21 00:00-03'::timestamptz;
update public.mensalidades set cancelada_em=now() where aluno_id=u and competencia='2027-01-01';
assert private.prazo_retro41(u,'2027-02-04 00:00-03')='2027-02-04 00:00-03'::timestamptz;
perform set_config('teste.agora','2026-12-27 12:00-03',true);
update public.mensalidades set estornado_em=now() where id=f;
assert not (select acesso_valido from private.acesso_por_pagamento());
raise notice 'D+2 D+3 tardio estorno OK';
end $$;
rollback;
