-- Aluno sintético. Executar exclusivamente dentro de transação descartável.
do $$
declare
  pessoa uuid:=gen_random_uuid();
  pedido uuid:=gen_random_uuid();
  t text:=gen_random_uuid()::text;
  dados jsonb;
  hoje date:=(now() at time zone 'America/Sao_Paulo')::date;
  mes date:=date_trunc('month',hoje)::date;
  cliente text:='cus_'||left(replace(pessoa::text,'-',''),14);
  email_teste text:=pessoa::text||'@example.invalid';
begin
  insert into auth.users(id,email) values(pessoa,email_teste);
  insert into public.alunos(user_id,nome,email,ativo,cobranca_automatica)
    values(pessoa,'Teste QR',email_teste,true,true);
  insert into private.acessos_individuais42(aluno_id,recurso,modalidade_gerador) values(pessoa,'gerador','pago');
  insert into private.planos_pix(aluno_id,inicio,dia,valor,cliente,ativo) values(pessoa,mes,10,25000,cliente,true);
  insert into public.mensalidades(aluno_id,competencia,valor_centavos,vencimento,acesso_ate,asaas_cliente_id,pago_em)
    values(pessoa,mes,25000,hoje,now()+interval '20 days',cliente,now());
  insert into private.fila_listas44(aluno,chave,id,filtros,ticket)
    select pessoa,gen_random_uuid(),pedido,jsonb_build_object('ids',jsonb_build_array('Q000016'),'repetir',true,'edicao',edicao,'hash_pacote',hash_pacote),t
    from private.catalogo_gerador46 where ativo;
  dados:=public.retirar_pdf44(t);
  if (dados->>'lista_id')::uuid is distinct from pedido or public.retirar_pdf44(t) is not null then raise exception 'QR_ID'; end if;
  if not public.entregar_pdf44((dados->>'token')::uuid,encode(convert_to('%PDF-1.4'||repeat(' ',256)||'%%EOF','UTF8'),'base64')) then raise exception 'ENTREGA';end if;
  perform set_config('request.jwt.claim.sub',pessoa::text,true);
  if public.minhas_listas45(pedido)->>'pdf' is null then raise exception 'ACESSO';end if;
  perform set_config('request.jwt.claim.sub',gen_random_uuid()::text,true);
  if public.minhas_listas45(pedido) is not null then raise exception 'OUTRA_CONTA';end if;
  perform set_config('request.jwt.claim.sub',pessoa::text,true);
  delete from private.acessos_individuais42 where aluno_id=pessoa and recurso='gerador';
  if public.minhas_listas45(pedido) is not null then raise exception 'REVOGADO';end if;
end $$;
