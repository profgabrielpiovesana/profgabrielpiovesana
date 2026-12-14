begin;
set local lock_timeout='3s';

-- Competência nula identifica extras independentes. A unicidade mensal continua valendo.
alter table public.mensalidades
  alter column competencia drop not null,
  alter column acesso_ate drop not null,
  add column descricao_avulsa text,
  add column pedido_avulso uuid unique,
  add column cadastro_avulso_em timestamptz,
  add constraint tipo_cobranca check (
    (competencia is not null and acesso_ate is not null) or
    (competencia is null and acesso_ate is null and descricao_avulsa is not null)
  );
grant select(descricao_avulsa) on public.mensalidades to authenticated;

create function public.criar_pix_avulso(p_aluno uuid, p_pedido uuid, p_descricao text,
  p_valor integer, p_vencimento date, p_vincular boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  f public.mensalidades;
  mes date;
  limite timestamptz;
  chave uuid;
begin
  if not private.is_professor() then raise exception 'forbidden' using errcode='42501'; end if;
  perform from public.alunos where user_id=p_aluno for update;
  if not found or p_pedido is null or coalesce(length(btrim(p_descricao)),0) not between 1 and 120
    or coalesce(p_valor,0) not between 500 and 1000000 or p_vencimento is null
    or not isfinite(p_vencimento) or p_vencimento < (now() at time zone 'America/Sao_Paulo')::date
    then raise exception 'dados_invalidos'; end if;
  select * into f from public.mensalidades where pedido_avulso=p_pedido;
  if found then
    if f.aluno_id<>p_aluno or f.valor_centavos<>p_valor or f.vencimento<>p_vencimento
      or f.descricao_avulsa<>btrim(p_descricao) or (f.competencia is not null) is distinct from p_vincular
      or f.cancelada_em is not null or f.estornado_em is not null then raise exception 'pedido_invalido'; end if;
    return jsonb_build_object('id',f.id,'fatura_url',f.fatura_url);
  end if;
  if p_vincular then
    if exists(select from private.planos_pix where aluno_id=p_aluno) then raise exception 'aluno_com_plano'; end if;
    mes:=date_trunc('month',p_vencimento)::date;
    limite:=(private.vencimento_pix((mes+interval '1 month')::date,extract(day from p_vencimento)::int)+3)::timestamp at time zone 'America/Sao_Paulo';
    update public.alunos set cobranca_automatica=true where user_id=p_aluno;
  end if;
  chave:=gen_random_uuid();
  insert into public.mensalidades(aluno_id,pedido_avulso,descricao_avulsa,valor_centavos,vencimento,competencia,acesso_ate,fatura_url)
    values(p_aluno,p_pedido,btrim(p_descricao),p_valor,p_vencimento,mes,limite,
      'https://profgabrielpiovesana.github.io/profgabrielpiovesana/pagar.html#'||chave)
    returning * into f;
  insert into private.links_pix(fatura,token) values(f.id,chave);
  return jsonb_build_object('id',f.id,'fatura_url',f.fatura_url);
end $$;
revoke all on function public.criar_pix_avulso(uuid,uuid,text,integer,date,boolean) from public,anon;
grant execute on function public.criar_pix_avulso(uuid,uuid,text,integer,date,boolean) to authenticated;

create or replace function public.adesao_pix(p_token uuid, p_acao text default 'ler', p_cliente text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  f public.mensalidades;
  p private.planos_pix;
  aluno uuid;
  criar boolean := false;
begin
  select m.aluno_id into aluno from private.links_pix l join public.mensalidades m on m.id=l.fatura
    where l.token=p_token;
  if aluno is null then return null; end if;
  perform from public.alunos where user_id=aluno and ativo for update;
  if not found then return null; end if;
  select m.* into f from private.links_pix l join public.mensalidades m on m.id=l.fatura
    where l.token=p_token and m.descricao_avulsa is not null
      and m.cancelada_em is null and m.estornado_em is null for update of m;
  if found then
    if f.pago_em is not null then return jsonb_build_object('paga',true); end if;
    if p_acao='reservar' and f.asaas_cliente_id is null and
       (f.cadastro_avulso_em is null or f.cadastro_avulso_em<now()-interval '10 minutes') then
      update public.mensalidades set cadastro_avulso_em=now() where id=f.id;
      criar:=true;
    elsif p_acao='vincular' and f.asaas_cliente_id is null and f.cadastro_avulso_em is not null
       and p_cliente ~ '^cus_[a-zA-Z0-9_]{1,96}$' then
      update public.mensalidades set asaas_cliente_id=p_cliente where id=f.id returning * into f;
    end if;
    return to_jsonb(f)||jsonb_build_object('criar',criar);
  end if;
  perform from public.alunos where user_id=aluno and cobranca_automatica;
  if not found then return null; end if;
  select * into p from private.planos_pix where aluno_id=aluno and ativo for update;
  if not found then return null; end if;
  select m.* into f from private.links_pix l join public.mensalidades m on m.id=l.fatura
    where l.token=p_token and m.estornado_em is null for update of m;
  if not found or f.acesso_ate<=now() then return null; end if;
  if f.pago_em is not null then return jsonb_build_object('paga',true); end if;
  if p_acao='reservar' and p.cliente is null and (p.cadastro_iniciado is null or p.cadastro_iniciado < now() - interval '10 minutes') then
    update private.planos_pix set cadastro_iniciado=now() where aluno_id=aluno;
    criar:=true;
  elsif p_acao='vincular' and p.cliente is null and p.cadastro_iniciado is not null
    and p_cliente ~ '^cus_[a-zA-Z0-9_]{1,96}$' then
    update private.planos_pix set cliente=p_cliente where aluno_id=aluno;
    update public.mensalidades set asaas_cliente_id=p_cliente,fatura_url=null
      where aluno_id=aluno and descricao_avulsa is null and asaas_cliente_id is null and pago_em is null and estornado_em is null;
    select * into f from public.mensalidades where id=f.id;
  end if;
  return to_jsonb(f)||jsonb_build_object('criar',criar);
end $$;
create or replace function public.painel_pix(p_aluno uuid,p_dados jsonb default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  plano jsonb;
  prazo date;
begin
  if not private.is_professor() then raise exception 'forbidden' using errcode='42501'; end if;
  perform from public.alunos where user_id=p_aluno for update;
  if not found then raise exception 'aluno_invalido'; end if;
  if p_dados->>'acao'='acesso' then
    case p_dados->>'modo'
      when 'automatico' then delete from private.liberacoes where aluno_id=p_aluno;
      when 'data','livre' then
        if p_dados->>'modo'='data' then
          prazo:=(p_dados->>'ate')::date;
          if prazo is null or not isfinite(prazo) or prazo<(now() at time zone 'America/Sao_Paulo')::date then
            raise exception 'prazo_invalido';
          end if;
        end if;
        insert into private.liberacoes values(p_aluno,prazo)
          on conflict(aluno_id) do update set ate=excluded.ate;
      else raise exception 'modo_invalido';
    end case;
    plano:=public.plano_pix(p_aluno);
  else
    plano:=public.plano_pix(p_aluno,p_dados);
  end if;
  return jsonb_build_object('plano',plano - 'faturas',
    'liberacao',(select jsonb_build_object('ate',ate) from private.liberacoes where aluno_id=p_aluno
      and (ate is null or ate>=(now() at time zone 'America/Sao_Paulo')::date)),
    'faturas',(select coalesce(jsonb_agg(jsonb_build_object(
      'descricao',descricao_avulsa,'id',id,'mes',competencia,'valor',valor_centavos,'vencimento',vencimento,
      'link',case when coalesce(pago_em,estornado_em,cancelada_em) is null then fatura_url end,
      'estado',case when estornado_em is not null then 'Estornada' when pago_em is not null then 'Paga'
        when cancelada_em is not null then 'Cancelada' when fatura_url is not null then 'Em aberto'
        else 'Em emissão' end) order by competencia desc),'[]')
      from public.mensalidades where aluno_id=p_aluno));
end $$;
create or replace view private.avisos_elegiveis as
select m.id,m.aluno_id,m.competencia,m.valor_centavos,m.vencimento,m.acesso_ate,m.asaas_cliente_id,
  m.asaas_payment_id,m.fatura_url,m.emissao_iniciada_em,m.pago_em,m.estornado_em, p.whatsapp, (now() at time zone 'America/Sao_Paulo')::date-m.vencimento as dia
from public.mensalidades m join private.planos_pix p using(aluno_id)
join public.alunos a on a.user_id=m.aluno_id
where m.descricao_avulsa is null and a.ativo and a.cobranca_automatica and p.ativo and p.whatsapp is not null
  and (m.vencimento >= (now() at time zone 'America/Sao_Paulo')::date or not exists (
    select from private.liberacoes l where l.aluno_id=m.aluno_id and
      (l.ate is null or l.ate >= (now() at time zone 'America/Sao_Paulo')::date)))
  and m.pago_em is null and m.estornado_em is null and m.fatura_url is not null
  and (m.asaas_payment_id is not null or m.asaas_cliente_id is null)
  and (now() at time zone 'America/Sao_Paulo')::date-m.vencimento in (-5,0,3)
  and (m.vencimento >= (now() at time zone 'America/Sao_Paulo')::date or not exists (
    select from public.mensalidades x where x.aluno_id=m.aluno_id and x.pago_em is not null
      and x.estornado_em is null and x.acesso_ate>now()));

create or replace function public.substituir_pix(p_id uuid,p_pagamento text,p_valor integer,p_vencimento date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare f public.mensalidades;
begin
  select * into f from public.mensalidades where id=p_id and asaas_payment_id=p_pagamento
    and cancelada_em is not null and pago_em is null and estornado_em is null for update;
  if not found or p_valor not between 500 and 1000000 or p_vencimento<(now() at time zone 'America/Sao_Paulo')::date
    or p_vencimento>= (f.acesso_ate at time zone 'America/Sao_Paulo')::date-3
    then raise exception 'reemissao_invalida'; end if;
  insert into private.pix_substituidos values(f.id,f.aluno_id,f.competencia,f.asaas_payment_id,f.valor_centavos,f.cancelada_em);
  delete from private.avisos where fatura=f.id;
  update public.mensalidades set id=gen_random_uuid(),valor_centavos=p_valor,vencimento=p_vencimento,
    cancelada_em=null,asaas_payment_id=null,emissao_iniciada_em=null,fatura_url=null
    where id=p_id returning * into f;
  if f.descricao_avulsa is null then
    insert into private.fila_pix(fatura) values(f.id);
  end if;
  return to_jsonb(f);
end $$;
commit;
