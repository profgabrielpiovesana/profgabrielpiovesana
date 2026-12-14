begin;
set local lock_timeout='3s';
alter table public.mensalidades add column cancelada_em timestamptz;
grant select(cancelada_em) on public.mensalidades to authenticated;
create table private.liberacoes (
  aluno_id uuid primary key references public.alunos on delete cascade,
  ate date
);
alter table private.liberacoes enable row level security;
revoke all on private.liberacoes from public,anon,authenticated;

alter function private.acesso_aluno_atual() rename to acesso_por_pagamento;
create function private.acesso_aluno_atual()
returns table(habilitada boolean, acesso_ate timestamptz, acesso_valido boolean)
language sql stable security definer set search_path='' as $$
  select b.habilitada,
    case when l.aluno_id is not null and l.ate is null then null
         else greatest(b.acesso_ate,(l.ate+1)::timestamp at time zone 'America/Sao_Paulo') end,
    b.acesso_valido or (l.aluno_id is not null and
      (l.ate is null or l.ate >= (now() at time zone 'America/Sao_Paulo')::date))
  from private.acesso_por_pagamento() b
  left join private.liberacoes l on l.aluno_id=auth.uid()
    and exists(select from public.alunos where user_id=l.aluno_id and ativo)
$$;
revoke all on function private.acesso_aluno_atual() from public,anon,authenticated;

create function public.painel_pix(p_aluno uuid,p_dados jsonb default null) returns jsonb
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
      'id',id,'mes',competencia,'valor',valor_centavos,'vencimento',vencimento,
      'link',case when coalesce(pago_em,estornado_em,cancelada_em) is null then fatura_url end,
      'estado',case when estornado_em is not null then 'Estornada' when pago_em is not null then 'Paga'
        when cancelada_em is not null then 'Cancelada' when fatura_url is not null then 'Em aberto'
        else 'Em emissão' end) order by competencia desc),'[]')
      from public.mensalidades where aluno_id=p_aluno));
end $$;
revoke all on function public.painel_pix(uuid,jsonb) from public,anon;
grant execute on function public.painel_pix(uuid,jsonb) to authenticated;

-- Uma cobrança excluída não pode voltar à fila de emissão nem usar o link de adesão.
create function private.retirar_pix() returns trigger language plpgsql set search_path='' as $$
begin
  delete from private.fila_pix where fatura=new.id;
  delete from private.links_pix where fatura=new.id;
  new.fatura_url:=null;
  return new;
end $$;
create trigger retirar_pix before update of cancelada_em on public.mensalidades
  for each row when (new.cancelada_em is not null) execute function private.retirar_pix();

-- Reemissão com nova referência para isolar eventos atrasados da cobrança anterior.
create table private.pix_substituidos (
  id uuid primary key, aluno_id uuid references public.alunos on delete cascade,
  competencia date, pagamento text unique, valor integer, cancelada_em timestamptz
);
alter table private.pix_substituidos enable row level security;
revoke all on private.pix_substituidos from public,anon,authenticated;
create function public.substituir_pix(p_id uuid,p_pagamento text,p_valor integer,p_vencimento date)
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
  insert into private.fila_pix(fatura) values(f.id);
  return to_jsonb(f);
end $$;
revoke all on function public.substituir_pix(uuid,text,integer,date) from public,anon,authenticated;
grant execute on function public.substituir_pix(uuid,text,integer,date) to service_role;
create or replace view private.avisos_elegiveis as
select m.id,m.aluno_id,m.competencia,m.valor_centavos,m.vencimento,m.acesso_ate,m.asaas_cliente_id,
  m.asaas_payment_id,m.fatura_url,m.emissao_iniciada_em,m.pago_em,m.estornado_em, p.whatsapp, (now() at time zone 'America/Sao_Paulo')::date-m.vencimento as dia
from public.mensalidades m join private.planos_pix p using(aluno_id)
join public.alunos a on a.user_id=m.aluno_id
where a.ativo and a.cobranca_automatica and p.ativo and p.whatsapp is not null
  and (m.vencimento >= (now() at time zone 'America/Sao_Paulo')::date or not exists (
    select from private.liberacoes l where l.aluno_id=m.aluno_id and
      (l.ate is null or l.ate >= (now() at time zone 'America/Sao_Paulo')::date)))
  and m.pago_em is null and m.estornado_em is null and m.fatura_url is not null
  and (m.asaas_payment_id is not null or m.asaas_cliente_id is null)
  and (now() at time zone 'America/Sao_Paulo')::date-m.vencimento in (-5,0,3)
  and (m.vencimento >= (now() at time zone 'America/Sao_Paulo')::date or not exists (
    select from public.mensalidades x where x.aluno_id=m.aluno_id and x.pago_em is not null
      and x.estornado_em is null and x.acesso_ate>now()));

create table private.consultas_pix (
  fatura uuid primary key references public.mensalidades on delete cascade on update cascade,
  chave uuid unique default gen_random_uuid(),
  criada timestamptz default now()
);
alter table private.consultas_pix enable row level security;
revoke all on private.consultas_pix from public,anon,authenticated;
create function public.consumir_consulta_pix(ticket uuid) returns jsonb
language sql security definer set search_path='' as $$
  with item as (
    delete from private.consultas_pix where chave=ticket and criada>now()-interval '10 minutes' returning fatura
  )
  select to_jsonb(m) from public.mensalidades m join item on m.id=item.fatura
    where m.pago_em is null and m.estornado_em is null and m.asaas_payment_id is not null
$$;
revoke all on function public.consumir_consulta_pix(uuid) from public,anon,authenticated;
grant execute on function public.consumir_consulta_pix(uuid) to service_role;
commit;
