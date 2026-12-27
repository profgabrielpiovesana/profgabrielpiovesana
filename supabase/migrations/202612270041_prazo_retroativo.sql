begin;
set local lock_timeout='4s';

-- Data anterior à emissão tardia. O vencimento corrente alimenta avisos e extratos.
alter table public.mensalidades add column if not exists vencimento_anterior41 date;

create or replace function private.prazo_retro41(aluno uuid, cobertura timestamptz)
returns timestamptz language sql stable security definer set search_path='' as $$
 select greatest(cobertura, (
   select max(least((private.util40(f.vencimento,aluno)+3)::timestamp at time zone 'America/Sao_Paulo', f.acesso_ate))
   from public.mensalidades f
   join private.planos_pix p on p.aluno_id=f.aluno_id and p.ativo
   where f.aluno_id=aluno and f.competencia>=p.inicio and f.descricao_avulsa is null
     and f.vencimento_anterior41 < f.vencimento and f.asaas_payment_id is not null
     and f.cancelada_em is null and f.estornado_em is null and f.pago_em is null
     -- Uma renovação tardia não deve cobrir uma lacuna de meses em aberto.
     and private.util40(f.vencimento_anterior41,aluno)+3 = (cobertura at time zone 'America/Sao_Paulo')::date
 ))
$$;
revoke all on function private.prazo_retro41(uuid,timestamptz) from public,anon,authenticated;

-- Uma substituição autorizada gera outro ID, sem herdar o prazo excepcional.
create or replace function private.reset_retro41() returns trigger language plpgsql set search_path='' as $$
begin
 new.vencimento_anterior41:=null;
 return new;
end $$;
revoke all on function private.reset_retro41() from public,anon,authenticated;
drop trigger if exists reset_retro41 on public.mensalidades;
create trigger reset_retro41 before update of id on public.mensalidades
 for each row when (old.id is distinct from new.id) execute function private.reset_retro41();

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
      case when inicial.estornado_em is null then
        (private.util40(coalesce(inicial.vencimento_anterior41,inicial.vencimento, private.vencimento_pix(p.inicio, p.dia)),a.user_id) + 3)::timestamp
          at time zone 'America/Sao_Paulo'
      end
    )) as limite
  ) prazo
  where a.user_id = (select auth.uid());
$$;

create or replace function private.direito_link27()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with ultima as (
    select m.*, a.ativo, a.cobranca_automatica, f.estado, f.oferta_id
    from private.matricula_link27 m
    join public.alunos a on a.user_id = m.aluno
    join private.fila27 f on f.id = m.pedido
    where m.aluno = auth.uid() and m.aceito is not null
    order by m.aceito desc
    limit 1
  ), direito as (
    select u.*,
      case when extract(month from u.inicio) = 6
           then timestamptz '2027-07-01 00:00:00-03'
           else (private.util40(u.proxima,u.aluno) + 3)::timestamp at time zone 'America/Sao_Paulo'
      end as limite,
      exists (
        select 1 from private.liberacoes l
        where l.aluno_id = u.aluno
          and (l.ate is null or l.ate >= (now() at time zone 'America/Sao_Paulo')::date)
      ) as manual,
      (
        select max(case when extract(month from b.competencia)=6 then b.acesso_ate
          else (private.util40((b.acesso_ate at time zone 'America/Sao_Paulo')::date-3,u.aluno)+3)::timestamp
          at time zone 'America/Sao_Paulo' end)
        from public.mensalidades b
        where b.aluno_id = u.aluno
          and b.competencia > date_trunc('month', u.inicio)::date
          and b.pago_em is not null
          and b.estornado_em is null
          and b.cancelada_em is null
      ) as pago_ate,
      (
        select max(r.preserva_acesso_ate)
        from private.reservas_julho36 r
        join public.mensalidades rf on rf.id = r.fatura_id
        where r.aluno_id = u.aluno
          and r.status = 'paga'
          and rf.pago_em is not null
          and rf.estornado_em is null
          and rf.cancelada_em is null
          and r.preserva_acesso_ate > statement_timestamp()
      ) as reserva_ate
    from ultima u
  )
  select jsonb_build_object(
    'habilitada', true,
    'tem_faturas', true,
    'somente_enviados', modalidade <> 'individual',
    'acesso_ate', case when manual then null else private.prazo_retro41(aluno,greatest(limite, pago_ate, reserva_ate)) end,
    'acesso_valido', coalesce(
      ativo and (
        manual or (
          situacao = 'paga'
          and estado = 'confirmado'
          and oferta_id = oferta
          and private.prazo_retro41(aluno,greatest(limite, pago_ate, reserva_ate)) > statement_timestamp()
        )
      ),
      false
    )
  )
  from direito
$$;

commit;
