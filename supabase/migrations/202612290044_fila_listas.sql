begin;

create table private.fila_listas44 (
  aluno uuid not null references public.alunos(user_id) on delete cascade,
  chave uuid not null,
  id uuid not null default gen_random_uuid() unique,
  filtros jsonb not null,
  criado_em timestamptz not null default statement_timestamp(),
  estado text not null default 'pendente' check (estado in ('pendente','executando','concluido','falhou')),
  tentativa uuid,
  vence_em timestamptz,
  tentativas integer not null default 0,
  pdf bytea check (octet_length(pdf)<=2097152),
  sha256 text,
  primeira_autorizacao_download_em timestamptz,
  primary key (aluno,chave)
);
create index fila_listas44_cota on private.fila_listas44(aluno,criado_em) where estado<>'falhou';
alter table private.fila_listas44 enable row level security;
revoke all on private.fila_listas44 from public,anon,authenticated;

create function public.pedir_lista44(p_chave uuid, p_filtros jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_aluno uuid := auth.uid();
  v_cota integer;
  v_pedido private.fila_listas44%rowtype;
  v_hoje date := (statement_timestamp() at time zone 'America/Sao_Paulo')::date;
begin
  if v_aluno is null then raise exception 'ACESSO_INDISPONIVEL' using errcode='42501'; end if;
  if p_chave is null or jsonb_typeof(p_filtros) is distinct from 'object'
     or octet_length(p_filtros::text)>4096 then
    raise exception 'PEDIDO_INVALIDO' using errcode='22023';
  end if;
  -- Serializa apenas solicitações do mesmo aluno, inclusive durante a última vaga.
  perform pg_advisory_xact_lock(hashtextextended('gp.fila_listas44:'||v_aluno::text,0));
  v_cota := private.cota_gerador43();
  if v_cota=0 then raise exception 'ACESSO_INDISPONIVEL' using errcode='42501'; end if;
  select * into v_pedido from private.fila_listas44 where aluno=v_aluno and chave=p_chave;
  if found then
    if v_pedido.filtros<>p_filtros then return jsonb_build_object('erro','CHAVE_DIVERGENTE'); end if;
  else
    if (select count(*) from private.fila_listas44 where aluno=v_aluno and estado<>'falhou'
        and criado_em>=v_hoje::timestamp at time zone 'America/Sao_Paulo'
        and criado_em<(v_hoje+1)::timestamp at time zone 'America/Sao_Paulo')>=v_cota then
      return jsonb_build_object('erro','COTA_DIARIA');
    end if;
    insert into private.fila_listas44(aluno,chave,filtros) values(v_aluno,p_chave,p_filtros) returning * into v_pedido;
  end if;
  return jsonb_build_object('id',v_pedido.id,'estado',v_pedido.estado);
end $$;
revoke all on function public.pedir_lista44(uuid,jsonb) from public,anon,authenticated;
-- Operações internas. O adaptador deve usar um papel dedicado, jamais o papel do aluno.
create function private.reivindicar_lista44()
returns table(id uuid,aluno uuid,filtros jsonb,tentativa uuid)
language sql security definer set search_path='' as $$
  with expirados as (
    update private.fila_listas44
       set estado='falhou'
     where estado='executando' and vence_em<=statement_timestamp() and tentativas>=2
  ), candidato as (
    select p.id from private.fila_listas44 p
    where p.tentativas<2 and
          (p.estado='pendente' or (p.estado='executando' and p.vence_em<=statement_timestamp()))
    order by p.criado_em,p.id
    for update skip locked limit 1
  )
  update private.fila_listas44 p
     set estado='executando', tentativa=gen_random_uuid(),
         vence_em=statement_timestamp()+interval '180 seconds', tentativas=p.tentativas+1
    from candidato c where p.id=c.id
  returning p.id,p.aluno,p.filtros,p.tentativa
$$;

create function private.finalizar_lista44(p_id uuid,p_tentativa uuid,p_pdf bytea)
returns boolean language sql security definer set search_path='' as $$
  with atualizada as (
    update private.fila_listas44
       set estado=case when p_pdf is null then 'falhou' else 'concluido' end,
           pdf=p_pdf,sha256=encode(sha256(p_pdf),'hex')
     where id=p_id and tentativa=p_tentativa and estado='executando' and vence_em>statement_timestamp()
       and (p_pdf is null or
         (octet_length(p_pdf)<=2097152 and substring(p_pdf,1,5)=decode('255044462d','hex')))
    returning 1
  )
  select exists(select from atualizada)
$$;

create function public.estado_lista44(p_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('estado',estado,'sha256',sha256)
  from private.fila_listas44 where id=p_id and aluno=auth.uid() and private.cota_gerador43()>0
$$;

create function private.baixar_lista44(p_id uuid) returns bytea
language sql security definer set search_path='' as $$
  update private.fila_listas44
     set primeira_autorizacao_download_em=coalesce(primeira_autorizacao_download_em,statement_timestamp())
   where id=p_id and aluno=auth.uid() and private.cota_gerador43()>0 and estado='concluido'
  returning pdf
$$;
revoke all on function private.reivindicar_lista44(),private.finalizar_lista44(uuid,uuid,bytea),
 private.baixar_lista44(uuid),public.estado_lista44(uuid) from public,anon,authenticated;

-- A execução será concedida somente junto com a integração do worker.
commit;
