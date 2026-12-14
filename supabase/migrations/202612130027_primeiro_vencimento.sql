begin;
set local lock_timeout = '3s';

create or replace function private.acesso_aluno_atual()
returns table (habilitada boolean, acesso_ate timestamptz, acesso_valido boolean)
language sql stable security definer set search_path = '' as $$
  select a.cobranca_automatica, prazo.limite,
    a.ativo and (not a.cobranca_automatica or coalesce(prazo.limite > statement_timestamp(), false))
  from public.alunos a
  left join private.planos_pix p on p.aluno_id = a.user_id and a.cobranca_automatica
  left join public.mensalidades inicial on inicial.aluno_id = p.aluno_id and inicial.competencia = p.inicio
  cross join lateral (
    select greatest(
      (select max(f.acesso_ate) from public.mensalidades f
       where a.cobranca_automatica and f.aluno_id = a.user_id
         and f.pago_em is not null and f.estornado_em is null),
      case when inicial.estornado_em is null then
        (coalesce(inicial.vencimento, private.vencimento_pix(p.inicio, p.dia)) + 3)::timestamp
          at time zone 'America/Sao_Paulo'
      end
    ) as limite
  ) prazo
  where a.user_id = (select auth.uid());
$$;

commit;
