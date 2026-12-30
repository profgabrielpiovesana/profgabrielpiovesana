begin;
set local lock_timeout='4s';
create extension if not exists pg_net;
create table private.destino45(url text primary key check(url ~ '^https://gp44-[a-z0-9-]+[.]a[.]run[.]app/pdf$'), segredo uuid not null);
alter table private.destino45 enable row level security;
revoke all on private.destino45 from public,anon,authenticated;
alter table private.fila_listas44 add column ticket text unique, add column concluido_em timestamptz;
create unique index tentativa45 on private.fila_listas44(tentativa) where tentativa is not null;

create function private.limite45() returns integer language sql stable security definer set search_path='' as $$
 select case when exists(select from private.matricula_link27 m where m.aluno=auth.uid() and m.situacao='paga' and m.aceito is not null and m.inicio<=(statement_timestamp() at time zone 'America/Sao_Paulo')::date and m.modalidade in ('individual','turma-serie','turma-ifmg','turma-enem') and (private.direito_link27()->>'acesso_valido')::boolean)
 or exists(select from private.integrantes37 i join private.turmas37 t on t.id=i.turma where i.aluno=auth.uid() and i.saida is null and t.encerrada_em is null)
 or exists(select from private.planos_pix p where p.aluno_id=auth.uid() and p.ativo and exists(select from public.mensalidades f where f.aluno_id=p.aluno_id and f.competencia>=p.inicio and f.pago_em is not null and f.estornado_em is null and f.cancelada_em is null and f.acesso_ate>statement_timestamp()))
 then private.cota_gerador43() else 0 end
$$;
revoke all on function private.limite45() from public,anon,authenticated;

create function public.minhas_listas45(p_id uuid default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid(); c integer:=private.limite45(); d date:=(statement_timestamp() at time zone 'America/Sao_Paulo')::date;
begin
 if c=0 then return null; end if;
 if p_id is not null then
   return (select jsonb_build_object('pdf',encode(pdf,'base64'),'sha',sha256) from private.fila_listas44 where aluno=a and id=p_id and estado='concluido' and concluido_em is not null);
 end if;
 update private.fila_listas44 set estado='falhou',ticket=null where aluno=a and estado in ('pendente','executando') and criado_em<statement_timestamp()-interval '4 minutes';
 return jsonb_build_object('limite',c,'usadas',(select count(*) from private.fila_listas44 where aluno=a and estado<>'falhou' and criado_em>=d::timestamp at time zone 'America/Sao_Paulo'),
 'itens',coalesce((select jsonb_agg(jsonb_build_object('id',id,'data',criado_em,'estado',estado,'quantidade',jsonb_array_length(filtros->'ids')) order by criado_em desc) from (select * from private.fila_listas44 where aluno=a and filtros->>'edicao'='GP45-1' order by criado_em desc limit 100) s),'[]'::jsonb));
end $$;

create function public.gerar_lista45(p_chave uuid,p_quantidade integer,p_repetir boolean) returns jsonb language plpgsql security definer set search_path='' as $$
declare a uuid:=auth.uid(); r private.fila_listas44; sel text[]; pedido jsonb; destino text; senha text; v uuid:=gen_random_uuid();
begin
 if a is null or p_chave is null or p_quantidade is null or p_quantidade not between 1 and 5 or p_repetir is null then raise exception 'PEDIDO_INVALIDO';end if;
 perform pg_advisory_xact_lock(hashtextextended('gp.fila_listas44:'||a::text,0));
 if private.limite45()=0 then raise exception 'SEM_ACESSO' using errcode='42501';end if;
 perform public.minhas_listas45();
 select * into r from private.fila_listas44 where aluno=a and chave=p_chave;
 if found then
   if r.filtros->'repetir' is distinct from to_jsonb(p_repetir) or jsonb_array_length(r.filtros->'ids')<>p_quantidade then return jsonb_build_object('erro','CHAVE_DIVERGENTE');end if;
   return jsonb_build_object('id',r.id,'estado',r.estado);
 end if;
 if (select count(*) from private.fila_listas44 where aluno=a and criado_em>statement_timestamp()-interval '24 hours')>=10 then return jsonb_build_object('erro','TENTATIVAS');end if;
 if exists(select from private.fila_listas44 where aluno=a and estado in ('pendente','executando')) then return jsonb_build_object('erro','AGUARDE');end if;
 select array(select q from (select 'Q'||lpad(i::text,6,'0') q from generate_series(16,29)i) t where p_repetir or not exists(select from private.fila_listas44 f where f.aluno=a and f.estado<>'falhou' and (f.filtros->'ids') ? q) order by random() limit p_quantidade) into sel;
 if cardinality(sel)<>p_quantidade then return jsonb_build_object('erro','ESTOQUE','restam',cardinality(sel));end if;
 pedido:=public.pedir_lista44(p_chave,jsonb_build_object('ids',sel,'repetir',p_repetir,'edicao','GP45-1'));
 if pedido ? 'erro' then return pedido;end if;
 select url,decrypted_secret into strict destino,senha from private.destino45 join vault.decrypted_secrets on segredo=id;
 update private.fila_listas44 set ticket=encode(extensions.hmac('claim:'||v::text,senha,'sha256'),'hex') where aluno=a and chave=p_chave;
 perform net.http_post(url:=destino,headers:=jsonb_build_object('Content-Type','application/json','X-GP',encode(extensions.hmac('dispatch:'||v::text,senha,'sha256'),'hex')),body:=jsonb_build_object('ticket',v),timeout_milliseconds:=80000);
 return pedido;
end $$;

create function public.retirar_pdf44(p_ticket text) returns jsonb language plpgsql security definer set search_path='' as $$
declare r private.fila_listas44; t uuid:=gen_random_uuid();
begin
 update private.fila_listas44 set ticket=null,estado='executando',tentativa=t,tentativas=1,vence_em=statement_timestamp()+interval '100 seconds'
 where ticket=p_ticket and estado='pendente' and criado_em>statement_timestamp()-interval '120 seconds' returning * into r;
 if not found then return null;end if;
 perform set_config('request.jwt.claim.sub',r.aluno::text,true);
 if private.limite45()=0 then update private.fila_listas44 set estado='falhou' where id=r.id; return null;end if;
 return jsonb_build_object('token',t,'ids',r.filtros->'ids');
end $$;

create function public.entregar_pdf44(p_token uuid,p_pdf text) returns boolean language plpgsql security definer set search_path='' as $$
declare r private.fila_listas44; dados bytea;
begin
 select * into r from private.fila_listas44 where tentativa=p_token and estado='executando' and vence_em>statement_timestamp() for update;
 if not found then return false; end if;
 perform set_config('request.jwt.claim.sub',r.aluno::text,true);
 perform 1 from private.acessos_individuais42 where aluno_id=r.aluno and recurso='gerador' for share;
 if private.limite45()>0 and length(p_pdf) between 100 and 2800000 then
   dados:=decode(p_pdf,'base64');
   if position(convert_to('%%EOF','UTF8') in dados)=0 then dados:=null; end if;
 end if;
 if not private.finalizar_lista44(r.id,p_token,dados) then return false;end if;
 update private.fila_listas44 set concluido_em=statement_timestamp() where id=r.id and estado='concluido';
 return found;
end $$;
revoke all on function public.gerar_lista45(uuid,integer,boolean), public.minhas_listas45(uuid),public.retirar_pdf44(text),public.entregar_pdf44(uuid,text) from public,anon,authenticated;
grant execute on function public.minhas_listas45(uuid),public.gerar_lista45(uuid,integer,boolean) to authenticated;
grant execute on function public.retirar_pdf44(text),public.entregar_pdf44(uuid,text) to anon;
commit;
