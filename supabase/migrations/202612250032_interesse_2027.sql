-- Captação independente. Não cria conta, matrícula ou cobrança.
begin;
create table if not exists private.fila27 (
 id uuid primary key default gen_random_uuid(),
 criado timestamptz not null default clock_timestamp(),
 contato jsonb not null,
 modalidade text not null,
 turnos text[] not null,
 estado text not null default 'novo' check (estado in ('novo','atendimento','reserva','confirmado','desistiu')),
 escolhido text, prazo timestamptz,
 check (escolhido is null or escolhido=any(turnos))
);
create table if not exists private.log27 (
 id uuid references private.fila27, instante timestamptz default clock_timestamp(),
 professor uuid, evento text, turno text, prazo timestamptz
);
alter table private.fila27 enable row level security;
alter table private.log27 enable row level security;
revoke all on private.fila27, private.log27 from public,anon,authenticated;
create index if not exists fila27_data on private.fila27(criado);
create or replace function private.situacao27(f private.fila27) returns text
language sql stable set search_path='' as $$
 select case when f.estado='reserva' and f.prazo<=now() then 'expirada' else f.estado end
$$;
revoke all on function private.situacao27 from public,anon,authenticated;

create or replace function public.ofertas27() returns jsonb
language sql stable security definer set search_path='' as $$
 with opcoes as (
 select m,m||'-'||t id,t from unnest(array['turma-serie','turma-ifmg','turma-enem']) m
 cross join unnest(array['manha','tarde']) t
 ), ativos as (
 select f.*,private.situacao27(f) s from private.fila27 f
 ), resumo as (
 select o.id,o.m,o.t,
 count(*) filter(where a.s in ('reserva','confirmado') and a.escolhido=o.id) ocupadas,
 count(*) filter(where a.s in ('novo','atendimento')) interessados
 from opcoes o left join ativos a on o.id=any(a.turnos) group by o.id,o.m,o.t
 )
 select jsonb_build_object('turmas',jsonb_agg(jsonb_build_object(
 'id',id,'modalidade',m,'turno',case t when 'manha' then 'Manhã' else 'Tarde' end,
 'vagasDisponiveis',5-ocupadas,'lotada',ocupadas>=5,'interessadosDistintosAtivos',interessados,
 'emEspera',interessados) order by t,m desc),
 'totais',(select coalesce(jsonb_object_agg(modalidade,n),'{}') from (
 select modalidade,count(*) n from ativos where s in ('novo','atendimento') group by modalidade) a))
 from resumo
$$;

create or replace function public.inscrever27(p jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare
 m text:=p->>'modalidade'; nome text:=btrim(p->>'nome');
 tel text:=regexp_replace(p->>'whatsapp','[^0-9]','','g');
 resp text:=regexp_replace(p->>'responsavelWhatsapp','[^0-9]','','g');
 turnos text[]; chave uuid;
begin
 if p is null or length(p::text)>4800 or coalesce(p->>'website','')<>'' or
 coalesce(m,'') not in ('avulsa','individual','turma-serie','turma-ifmg','turma-enem') or
 coalesce(length(nome),0) not between 2 and 160 or
 coalesce(length(btrim(p->>'serie')),0) not between 1 and 80 or
 coalesce(p->>'disciplina','') not in ('ambas','matematica','fisica') or
 coalesce(p->>'formatoPreferido','') not in ('online','presencial','qualquer') or
 coalesce(jsonb_typeof(p->'ehMenor'),'')<>'boolean' or
 coalesce(tel,'') !~ '^(55)?[1-9][0-9]{9,10}$' or
 ((p->>'ehMenor')::boolean and (coalesce(length(btrim(p->>'responsavelNome')),0)<3 or
 coalesce(resp,'') !~ '^(55)?[1-9][0-9]{9,10}$')) then raise exception 'DADOS_INVALIDOS'; end if;
 if length(tel)>11 then tel:=substr(tel,3); end if;
 select array(select distinct x from jsonb_array_elements_text(p->'turmasInteresseIds') x order by x) into turnos;
 if array_position(turnos,null) is not null or
 (m like 'turma-%' and (cardinality(turnos)=0 or not turnos <@ array[m||'-manha',m||'-tarde'])) or
 (m not like 'turma-%' and cardinality(turnos)>0) then raise exception 'TURNO_INVALIDO'; end if;
 perform pg_advisory_xact_lock(26012027);
 if exists(select from private.fila27 f where modalidade=m and contato->>'whatsapp'=tel
 and lower(contato->>'nome')=lower(nome) and private.situacao27(f) in ('novo','atendimento','reserva','confirmado')) then
 return true; end if;
 if (select count(*) from private.fila27 where criado>now()-interval '10 minutes' and contato->>'whatsapp'=tel)>=8
 or (select count(*) from private.fila27 where criado>now()-interval '1 minute')>=80 then raise exception 'LIMITE'; end if;
 insert into private.fila27(contato,modalidade,turnos) values(jsonb_build_object(
 'nome',nome,'whatsapp',tel,'serie',p->>'serie','disciplina',p->>'disciplina',
 'formato',p->>'formatoPreferido','origem',p->>'origem','email',p->>'email',
 'disponibilidade',p->>'disponibilidade','observacoes',p->>'observacoes',
 'responsavel',case when (p->>'ehMenor')::boolean then p->>'responsavelNome' end,
 'telefoneResponsavel',case when (p->>'ehMenor')::boolean then resp end),m,turnos)
 returning id into chave;
 insert into private.log27(id,evento) values(chave,'novo');
 return true;
end $$;

create or replace function public.painel27(p_id uuid default null,acao text default null,turno text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r private.fila27; s text;
begin
 if not coalesce(private.is_professor(),false) then raise exception 'ACESSO_NEGADO' using errcode='42501'; end if;
 if p_id is not null then
 perform pg_advisory_xact_lock(26012027);
 select * into strict r from private.fila27 where id=p_id for update;
 s:=private.situacao27(r);
 if acao='reserva' and s in ('novo','atendimento') then
   if cardinality(r.turnos)>0 then
    if turno is null or not turno=any(r.turnos) then raise exception 'TURNO_INVALIDO'; end if;
    if exists(select from private.fila27 f where turno=any(f.turnos) and private.situacao27(f) in ('novo','atendimento')
      and (f.criado,f.id)<(r.criado,r.id)) then raise exception 'FILA'; end if;
    if (select count(*) from private.fila27 f where f.escolhido=turno and private.situacao27(f) in ('confirmado','reserva'))>=5 then raise exception 'LOTADA'; end if;
   elsif turno is not null then raise exception 'TURNO_INVALIDO'; end if;
   r.escolhido:=turno; r.prazo:=clock_timestamp()+interval '48 hours';
 elsif acao='prorrogar' and s='reserva' then
   r.prazo:=r.prazo+interval '48 hours';
 elsif not coalesce((acao='atendimento' and s='novo') or (acao='confirmado' and s='reserva')
 or (acao='desistiu' and s in ('novo','atendimento','reserva','confirmado')),false) then
   raise exception 'ESTADO_INVALIDO';
 end if;
 update private.fila27 set estado=case when acao='prorrogar' then 'reserva' else acao end,
 escolhido=r.escolhido,prazo=r.prazo where id=p_id;
 insert into private.log27(id,professor,evento,turno,prazo) values(p_id,auth.uid(),acao,r.escolhido,r.prazo);
 end if;
 return (select coalesce(jsonb_agg(to_jsonb(f)||jsonb_build_object('estado',private.situacao27(f)) order by criado,id),'[]') from private.fila27 f);
end $$;
revoke all on function public.ofertas27(),public.inscrever27(jsonb),public.painel27(uuid,text,text) from public,anon,authenticated;
grant execute on function public.ofertas27(),public.inscrever27(jsonb) to anon,authenticated;
grant execute on function public.painel27(uuid,text,text) to authenticated;
commit;
