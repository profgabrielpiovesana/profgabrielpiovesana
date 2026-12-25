begin;
set local lock_timeout='3s';
create table private.matricula_link27(
 oferta uuid primary key, pedido uuid not null references private.fila27,
 professor uuid not null, aluno uuid not null references public.alunos,
 chave uuid not null unique default gen_random_uuid(), destinatario text not null,
 inicio date not null, proxima date not null, total integer not null check(total between 500 and 1000000),
 renovacao integer check(renovacao between 500 and 1000000), calendario jsonb,
 termo text not null, modalidade text not null, criado timestamptz not null default clock_timestamp(),
 aceito timestamptz, assinante text, fatura uuid unique, situacao text not null default 'aberta'
 check(situacao in ('aberta','aguardando','paga','revisar','estornada')));
create index matricula_link_aluno27 on private.matricula_link27(aluno);
alter table private.matricula_link27 enable row level security;
alter table private.matricula_link27 force row level security;
revoke all on private.matricula_link27 from public,anon,authenticated,service_role;

create function public.propor_matricula27(p_id uuid,p_dados jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 f private.fila27; m private.matricula_link27; a public.alunos;
 inicio date; proxima date; email text; total integer; documento text;
begin
 if not coalesce(private.is_professor(),false) then raise exception 'ACESSO_NEGADO' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(26012027);
 select * into strict f from private.fila27 where id=p_id for update;
 select * into m from private.matricula_link27 where oferta=f.oferta_id;
 if found then
  if p_dados is not null then raise exception 'JA_EXISTE'; end if;
  return jsonb_build_object('estado',m.situacao,'prazo',f.prazo,'aluno',m.aluno,'total',m.total,
    'chave',case when f.estado='reserva' and f.prazo>clock_timestamp() then m.chave end);
 end if;
 if p_dados is null then return null; end if;
 inicio:=(p_dados->>'inicio')::date; proxima:=(p_dados->>'proxima')::date;
 email:=lower(trim(p_dados->>'email')); total:=(p_dados->>'total')::integer; documento:=p_dados->>'termo';
 if not coalesce(f.modalidade in ('individual','turma-ifmg','turma-enem','turma-serie')
    and p_dados->>'modalidade'=f.modalidade and (p_dados->>'versao')::int=f.versao
    and inicio between '2027-01-01' and '2027-12-31' and extract(month from inicio)<>7
    and (p_dados->>'renovacao' is null or extract(month from inicio) not in (6,12))
    and inicio>=(now() at time zone 'America/Sao_Paulo')::date
    and proxima between inicio+26 and inicio+case when extract(month from inicio)=6 then 68 else 38 end
    and char_length(documento) between 500 and 16000 and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    and char_length(email)<=254 and total between 500 and 1000000,false) then raise exception 'REVISAR_PROPOSTA'; end if;
 select * into strict a from public.alunos where user_id=(p_dados->>'aluno')::uuid and ativo for update;
 if exists(select from private.planos_pix where aluno_id=a.user_id)
  or exists(select from public.mensalidades where aluno_id=a.user_id and competencia is not null and acesso_ate>now() and cancelada_em is null and estornado_em is null)
  or exists(select from private.matricula_link27 x join private.fila27 y on y.oferta_id=x.oferta
    where x.aluno=a.user_id and ((y.estado='reserva' and y.prazo>clock_timestamp()) or
     (y.estado='confirmado' and x.situacao='paga' and x.proxima+3>current_date)))
  then raise exception 'ALUNO_COM_PLANO'; end if;
 if f.estado in ('novo','atendimento') then
  perform public.painel27(p_id,'reserva',p_dados->>'turno');
  select * into strict f from private.fila27 where id=p_id;
 end if;
 if f.estado<>'reserva' or f.oferta_id is null or f.prazo is null or f.prazo<=clock_timestamp()
  or f.escolhido is distinct from (p_dados->>'turno') then raise exception 'RESERVA_INVALIDA'; end if;
 insert into private.matricula_link27(oferta,pedido,professor,aluno,destinatario,inicio,proxima,total,termo,modalidade,renovacao,calendario)
 values(f.oferta_id,p_id,auth.uid(),a.user_id,email,inicio,proxima,total,documento,f.modalidade,(p_dados->>'renovacao')::int,p_dados->'calendario') returning * into m;
 return jsonb_build_object('chave',m.chave,'prazo',f.prazo,'estado',m.situacao);
end $$;
revoke all on function public.propor_matricula27(uuid,jsonb) from public,anon;
grant execute on function public.propor_matricula27(uuid,jsonb) to authenticated;

create function public.matricula27(p_chave uuid,p_email text,p_nome text default null,p_aceite text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 m private.matricula_link27; f private.fila27; nome text; token uuid; saida jsonb; recibo text;
begin
 select * into m from private.matricula_link27 where chave=p_chave and destinatario=lower(trim(p_email));
 if not found then return null; end if;
 perform pg_advisory_xact_lock(26012027);
 select * into strict f from private.fila27 where id=m.pedido for update;
 select * into strict m from private.matricula_link27 where chave=p_chave for update;
 select a.nome into nome from public.alunos a where user_id=m.aluno and ativo;
 if nome is null or f.oferta_id is distinct from m.oferta or f.estado not in ('reserva','confirmado') then return null; end if;
 recibo:=encode(sha256(convert_to(m.termo||m.oferta::text||m.total::text,'UTF8')),'hex');
 saida:=jsonb_build_object('nome',nome,'texto',m.termo,'valor',m.total,'prazo',f.prazo,'hash',recibo,'estado',m.situacao);
 if m.situacao in ('paga','revisar','estornada') then
  return saida||jsonb_build_object('aceito',m.aceito,'assinante',m.assinante);
 end if;
 if f.estado<>'reserva' or not coalesce(f.prazo>clock_timestamp(),false) then return null; end if;
 if p_nome is not null then
  if char_length(trim(p_nome)) not between 5 and 150 or trim(p_nome) !~ '[^[:space:]]+[[:space:]]+[^[:space:]]+'
   or p_aceite is distinct from recibo then raise exception 'ACEITE_INVALIDO'; end if;
  if m.aceito is not null and m.assinante<>trim(p_nome) then raise exception 'ACEITE_DIVERGENTE'; end if;
  if m.aceito is null then
   if exists(select from private.planos_pix where aluno_id=m.aluno) then raise exception 'ALUNO_COM_PLANO'; end if;
   token:=gen_random_uuid();
   insert into public.mensalidades(aluno_id,pedido_avulso,descricao_avulsa,valor_centavos,vencimento,fatura_url)
   values(m.aluno,m.oferta,'Primeira mensalidade • '||to_char(m.inicio,'MM/YYYY'),m.total,
    (f.prazo at time zone 'America/Sao_Paulo')::date,
    'https://profgabrielpiovesana.github.io/profgabrielpiovesana/pagar.html#'||token) returning id into m.fatura;
   insert into private.links_pix(fatura,token) values(m.fatura,token);
   update private.matricula_link27 set aceito=clock_timestamp(),assinante=trim(p_nome),fatura=m.fatura,situacao='aguardando'
    where oferta=m.oferta returning * into m;
  end if;
 end if;
 select l.token into token from private.links_pix l join public.mensalidades b on b.id=l.fatura
 where l.fatura=m.fatura and b.pago_em is null and b.estornado_em is null and b.cancelada_em is null;
 return saida||jsonb_build_object('aceito',m.aceito,'assinante',m.assinante,'pix',token,'estado',m.situacao);
end $$;
revoke all on function public.matricula27(uuid,text,text,text) from public;
grant execute on function public.matricula27(uuid,text,text,text) to anon,authenticated;

create function private.recebimento_matricula27() returns trigger language plpgsql security definer set search_path='' as $$
declare m private.matricula_link27; f private.fila27;
begin
 if not exists(select from private.matricula_link27 where fatura=new.id) then return new; end if;
 perform pg_advisory_xact_lock(26012027);
 select * into strict m from private.matricula_link27 where fatura=new.id for update;
 select * into strict f from private.fila27 where id=m.pedido for update;
 if new.estornado_em is not null or new.cancelada_em is not null then
  update private.matricula_link27 set situacao='estornada' where oferta=m.oferta;
 elsif new.pago_em is not null and m.situacao='aguardando' then
  if f.oferta_id=m.oferta and f.estado='reserva' and new.pago_em between m.aceito and f.prazo
    and clock_timestamp()<f.prazo and new.asaas_payment_id is not null and new.valor_centavos=m.total
    and new.aluno_id=m.aluno and new.pedido_avulso=m.oferta and exists(select from public.alunos where user_id=m.aluno and ativo) then
   if m.renovacao is not null and new.asaas_cliente_id is not null then
    insert into private.planos_pix(aluno_id,inicio,dia,valor,cliente)
    values(m.aluno,date_trunc('month',m.proxima)::date,extract(day from m.inicio)::int,m.renovacao,new.asaas_cliente_id)
    on conflict(aluno_id) do nothing;
    if found then
     insert into public.responsaveis_financeiros(aluno_id,nome) select user_id,nome from public.alunos where user_id=m.aluno on conflict do nothing;
     update public.alunos set cobranca_automatica=true where user_id=m.aluno;
    end if;
   end if;
   update private.matricula_link27 set situacao='paga' where oferta=m.oferta;
   update private.fila27 set estado='confirmado',versao=versao+1 where id=m.pedido;
   insert into private.log27(id,professor,evento,turno,prazo,detalhes)
    values(m.pedido,m.professor,'confirmado',f.escolhido,f.prazo,jsonb_build_object('origem','pix','oferta_id',m.oferta));
  else
   update private.matricula_link27 set situacao='revisar' where oferta=m.oferta;
  end if;
 end if;
 return new;
end $$;
revoke all on function private.recebimento_matricula27() from public,anon,authenticated;
create trigger matricula27_pagamento after update of pago_em,estornado_em,cancelada_em on public.mensalidades
 for each row when(new.pedido_avulso is not null) execute function private.recebimento_matricula27();

-- Para cada conta com matrícula, a turma só habilita materiais individuais.
-- O retorno nulo mantém a política anterior nas contas sem matrícula.
create function private.direito_link27() returns jsonb language sql stable security definer set search_path='' as $$
 with ultima as (
 select m.*,a.ativo,a.cobranca_automatica,f.estado,f.oferta_id from private.matricula_link27 m
 join public.alunos a on a.user_id=m.aluno join private.fila27 f on f.id=m.pedido
 where m.aluno=auth.uid() and m.aceito is not null
 order by m.aceito desc limit 1
 ), direito as (
 select u.*,
 case when extract(month from u.inicio)=6 then timestamptz '2027-07-01 00:00:00-03' else (u.proxima+3)::timestamp at time zone 'America/Sao_Paulo' end as limite,
 exists(select 1 from private.liberacoes l where l.aluno_id=u.aluno and
 (l.ate is null or l.ate>=(now() at time zone 'America/Sao_Paulo')::date)) as manual,
 (select max(b.acesso_ate) from public.mensalidades b where b.aluno_id=u.aluno
   and b.competencia>date_trunc('month',u.inicio)::date and b.pago_em is not null
   and b.estornado_em is null and b.cancelada_em is null) as pago_ate
 from ultima u)
 select jsonb_build_object('habilitada',true,'tem_faturas',true,'somente_enviados',modalidade<>'individual',
 'acesso_ate',case when manual then null else greatest(limite,pago_ate) end,
 'acesso_valido',coalesce(ativo and (manual or (situacao='paga' and estado='confirmado' and oferta_id=oferta
 and greatest(limite,pago_ate)>statement_timestamp())),false)) from direito
$$;
revoke all on function private.direito_link27() from public,anon,authenticated;
create or replace function private.aluno_ativo() returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select (s->>'acesso_valido')::boolean and not (s->>'somente_enviados')::boolean
  from (select private.direito_link27() s) t),
 (select a.acesso_valido from private.acesso_aluno_atual() a),false)
$$;
create or replace function public.meu_status_mensalidade() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(private.direito_link27(),coalesce(
   (select to_jsonb(a) from private.acesso_aluno_atual() a),
   jsonb_build_object('habilitada',false,'acesso_ate',null,'acesso_valido',false))
   || jsonb_build_object('tem_faturas',exists(select 1 from public.mensalidades where aluno_id=auth.uid())))
$$;
create or replace function private.can_read_material(p_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.materiais_privados m where m.id=p_id and m.publicado and (
   (m.publico='geral' and (select private.aluno_ativo())) or
   (exists(select from public.acessos_materiais x where x.material_id=m.id and x.aluno_id=auth.uid())
    and ((select private.aluno_ativo()) or (m.publico='individual' and
      (select (private.direito_link27()->>'acesso_valido')::boolean))))))
$$;
-- Preservar a adesão de planos e avulsas, mas impedir abertura de um novo Pix vencido.
alter function public.adesao_pix(uuid,text,text) rename to adesao_pix_anterior27;
revoke all on function public.adesao_pix_anterior27(uuid,text,text) from public,anon,authenticated,service_role;
create function public.adesao_pix(p_token uuid,p_acao text default 'ler',p_cliente text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if exists(select from private.links_pix l join private.matricula_link27 m on m.fatura=l.fatura
 join private.fila27 f on f.id=m.pedido where l.token=p_token and m.situacao<>'paga'
 and (f.oferta_id is distinct from m.oferta or f.estado<>'reserva' or f.prazo<=clock_timestamp())) then
  return null;
 end if;
 return public.adesao_pix_anterior27(p_token,p_acao,p_cliente);
end $$;
revoke all on function public.adesao_pix(uuid,text,text) from public,anon,authenticated;
grant execute on function public.adesao_pix(uuid,text,text) to service_role;
-- Somente os planos automáticos criados por esta matrícula usam a agenda acordada.
create function private.agenda_link27() returns trigger language plpgsql security definer set search_path='' as $$
declare m private.matricula_link27; data_util date; seguinte date;
begin
 select x.* into m from private.matricula_link27 x
 join public.mensalidades b on b.id=x.fatura
 join private.planos_pix p on p.aluno_id=x.aluno and p.cliente=b.asaas_cliente_id
 and p.inicio=date_trunc('month',x.proxima)::date
 where x.aluno=new.aluno_id and x.renovacao is not null and x.aceito is not null
 order by x.aceito desc limit 1;
 if not found then return new; end if;
 if m.situacao<>'paga' or not exists(select from private.fila27 where oferta_id=m.oferta and estado='confirmado')
  or (m.inicio<date '2027-07-01' and new.competencia>=date '2027-07-01')
  or extract(month from new.competencia)=7 or new.competencia>date '2027-12-01' then return null; end if;
 data_util:=(m.calendario->>to_char(new.competencia,'YYYY-MM'))::date;
 seguinte:=(m.calendario->>to_char(new.competencia+interval '1 month','YYYY-MM'))::date;
 if data_util between new.vencimento and new.vencimento+7 then new.vencimento:=data_util; end if;
 if seguinte between new.competencia+28 and new.competencia+69 then
  new.acesso_ate:=(seguinte+3)::timestamp at time zone 'America/Sao_Paulo';
 end if;
 if extract(month from new.competencia)=6 then new.acesso_ate:=timestamptz '2027-07-01 00:00:00-03'; end if;
 return new;
end $$;
revoke all on function private.agenda_link27() from public,anon,authenticated;
create trigger agenda_link27 before insert on public.mensalidades for each row
 when(new.descricao_avulsa is null and new.competencia is not null) execute function private.agenda_link27();
notify pgrst,'reload schema';
commit;
