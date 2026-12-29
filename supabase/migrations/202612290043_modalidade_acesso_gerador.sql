begin;

-- Sem plano Pix, não há vencimento inicial para ajustar.
create or replace function private.acesso_por_pagamento()
returns table (habilitada boolean, acesso_ate timestamptz, acesso_valido boolean)
language sql stable security definer set search_path = '' as $$
  select a.cobranca_automatica, prazo.limite,
    a.ativo and (not a.cobranca_automatica or coalesce(prazo.limite > statement_timestamp(), false))
  from public.alunos a
  left join private.planos_pix p on p.aluno_id = a.user_id and a.cobranca_automatica
  left join public.mensalidades inicial on inicial.aluno_id = p.aluno_id and inicial.competencia = p.inicio
  cross join lateral (
    select private.prazo_retro41(a.user_id,greatest(
      (select max(case when p.aluno_id is not null and f.competencia is not null then
          (private.util40((f.acesso_ate at time zone 'America/Sao_Paulo')::date-3,a.user_id)+3)::timestamp at time zone 'America/Sao_Paulo'
          else f.acesso_ate end) from public.mensalidades f
       where a.cobranca_automatica and f.aluno_id = a.user_id
         and f.pago_em is not null and f.estornado_em is null),
      case when p.aluno_id is not null and inicial.estornado_em is null then
        (private.util40(coalesce(inicial.vencimento_anterior41,inicial.vencimento, private.vencimento_pix(p.inicio, p.dia)),a.user_id) + 3)::timestamp
          at time zone 'America/Sao_Paulo'
      end
    )) as limite
  ) prazo
  where a.user_id = (select auth.uid());
$$;


alter table private.acessos_individuais42
  add column modalidade_gerador text
  check (modalidade_gerador is null or
    (recurso = 'gerador' and modalidade_gerador in ('pago', 'cortesia')));

create function public.acessos_individuais43(
  p_aluno uuid, p_recurso text default null, p_conceder boolean default null,
  p_ate date default null, p_modalidade text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  acessos jsonb;
begin
  if auth.uid() is null or not coalesce(private.is_professor(), false) then
    raise exception 'Acesso reservado ao professor' using errcode='42501';
  end if;
  if (p_recurso = 'gerador' and p_conceder is true and
        (p_modalidade is null or p_modalidade not in ('pago','cortesia')))
     or (p_modalidade is not null and (p_recurso is distinct from 'gerador' or p_conceder is distinct from true)) then
    raise exception 'Escolha Pago ou Cortesia para liberar o gerador' using errcode='22023';
  end if;

  acessos := public.acessos_individuais42(p_aluno,p_recurso,p_conceder,p_ate);
  if p_recurso = 'gerador' and p_conceder is true then
    update private.acessos_individuais42
       set modalidade_gerador=p_modalidade
     where aluno_id=p_aluno and recurso='gerador';
  end if;

  return coalesce((
    select jsonb_agg(x.item || jsonb_build_object('modalidade',g.modalidade_gerador) order by x.item->>'recurso')
    from jsonb_array_elements(acessos) x(item)
    join private.acessos_individuais42 g
      on g.aluno_id=p_aluno and g.recurso=x.item->>'recurso'
  ),'[]'::jsonb);
end;
$$;
revoke all on function public.acessos_individuais43(uuid,text,boolean,date,text) from public,anon,authenticated;
grant execute on function public.acessos_individuais43(uuid,text,boolean,date,text) to authenticated;

create function private.cota_gerador43() returns integer
language sql stable security definer set search_path='' as $$
  select coalesce((
    select case modalidade_gerador when 'pago' then 5 when 'cortesia' then 3 else 0 end
    from private.acessos_individuais42
    where aluno_id=auth.uid() and recurso='gerador' and private.acesso_individual42('gerador')
  ),0)
$$;
revoke all on function private.cota_gerador43() from public,anon,authenticated;

commit;
