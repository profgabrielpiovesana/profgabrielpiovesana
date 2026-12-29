begin;
insert into auth.users(id,email) values
 ('43000000-0000-0000-0000-000000000001','docente43@example.invalid'),
 ('43000000-0000-0000-0000-000000000002','aluno43@example.invalid');
insert into public.professores values('43000000-0000-0000-0000-000000000001');
insert into public.alunos(user_id,nome,email)
values('43000000-0000-0000-0000-000000000002','Aluno fictício','aluno43@example.invalid');
set local request.jwt.claim.sub='43000000-0000-0000-0000-000000000001';
do $$
declare a uuid:='43000000-0000-0000-0000-000000000002';
begin
  begin
    perform public.acessos_individuais43(a,'gerador',true,null,null);
    raise exception 'Aceitou concessão sem modalidade';
  exception when invalid_parameter_value then null;
  end;
  assert public.acessos_individuais43(a,'gerador',true,null,'pago')->0->>'modalidade'='pago';
  perform set_config('request.jwt.claim.sub',a::text,true);
  assert private.cota_gerador43()=5;
  begin
    perform public.acessos_individuais43(a,'gerador',true,null,'cortesia');
    raise exception 'Aluno alterou a modalidade';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub','43000000-0000-0000-0000-000000000001',true);
  assert public.acessos_individuais43(a,'gerador',true,null,'cortesia')->0->>'modalidade'='cortesia';
  perform set_config('request.jwt.claim.sub',a::text,true);
  assert private.cota_gerador43()=3;
  update private.acessos_individuais42 set ate=current_date-2 where aluno_id=a;
  assert private.cota_gerador43()=0;
  perform set_config('request.jwt.claim.sub','43000000-0000-0000-0000-000000000001',true);
  assert public.acessos_individuais43(a,'gerador',false)='[]'::jsonb;
  perform set_config('request.jwt.claim.sub',a::text,true);
  assert private.cota_gerador43()=0;
end $$;
rollback;
