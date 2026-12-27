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
perform set_config('teste.agora','2026-12-27 12:00-03',true);
update public.mensalidades set pago_em=current_setting('teste.agora')::timestamptz where id=f;
assert (select acesso_valido from private.acesso_por_pagamento());
perform private.reservar_pix('2027-01-12');
assert t='2027-01-21 00:00-03'::timestamptz; assert (select vencimento=date '2027-01-18' from public.mensalidades where aluno_id=u and competencia='2027-01-01');
update public.mensalidades set estornado_em=now() where id=f;
assert not (select acesso_valido from private.acesso_por_pagamento());
raise notice 'D+2 D+3 tardio estorno OK';
end $$;
rollback;
