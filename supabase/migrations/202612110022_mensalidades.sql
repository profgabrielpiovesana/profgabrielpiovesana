begin;

alter table public.alunos
  add column cobranca_automatica boolean not null default false;

create table public.responsaveis_financeiros (
  aluno_id uuid primary key references public.alunos(user_id) on delete cascade,
  nome text not null check (char_length(btrim(nome)) between 1 and 160),
  email text check (char_length(btrim(email)) between 3 and 320)
);

create table public.mensalidades (
  id uuid primary key default gen_random_uuid(),
  aluno_id uuid not null references public.alunos(user_id) on delete cascade,
  competencia date not null check (extract(day from competencia) = 1),
  valor_centavos integer not null check (valor_centavos > 0),
  vencimento date not null,
  acesso_ate timestamptz not null,
  asaas_cliente_id text not null check (char_length(btrim(asaas_cliente_id)) between 1 and 100),
  asaas_payment_id text unique,
  fatura_url text,
  emissao_iniciada_em timestamptz,
  pago_em timestamptz,
  estornado_em timestamptz,
  unique (aluno_id, competencia)
);

create index mensalidades_acesso_pago_idx on public.mensalidades (aluno_id, acesso_ate desc)
  where pago_em is not null and estornado_em is null;

alter table public.mensalidades enable row level security;
alter table public.responsaveis_financeiros enable row level security;
revoke all on public.mensalidades, public.responsaveis_financeiros from public, anon, authenticated;
grant select (id, aluno_id, competencia, valor_centavos, vencimento, acesso_ate, fatura_url, pago_em, estornado_em)
  on public.mensalidades to authenticated;
grant select, insert, update, delete on public.mensalidades, public.responsaveis_financeiros to service_role;

-- Payment remains available for the owner even after their access expires.
create policy mensalidades_proprias on public.mensalidades for select to authenticated
  using (aluno_id = (select auth.uid()));

create function private.acesso_aluno_atual()
returns table (habilitada boolean, acesso_ate timestamptz, acesso_valido boolean)
language sql stable security definer set search_path = '' as $$
  select a.cobranca_automatica, m.acesso_ate,
    a.ativo and (not a.cobranca_automatica or coalesce(m.acesso_ate > statement_timestamp(), false))
  from public.alunos a
  left join lateral (
    select f.acesso_ate
    from public.mensalidades f
    where a.cobranca_automatica and f.aluno_id = a.user_id
      and f.pago_em is not null and f.estornado_em is null
    order by f.acesso_ate desc
    limit 1
  ) m on true
  where a.user_id = (select auth.uid());
$$;
revoke all on function private.acesso_aluno_atual() from public, anon, authenticated;

create or replace function private.aluno_ativo() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select a.acesso_valido from private.acesso_aluno_atual() a), false);
$$;

create function public.meu_status_mensalidade() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select to_jsonb(a) from private.acesso_aluno_atual() a),
    jsonb_build_object('habilitada', false, 'acesso_ate', null, 'acesso_valido', false)
  ) || jsonb_build_object('tem_faturas', exists (
    select 1 from public.mensalidades where aluno_id = (select auth.uid())
  ));
$$;
revoke all on function public.meu_status_mensalidade() from public, anon, authenticated;
grant execute on function public.meu_status_mensalidade() to authenticated;

-- The PDF function reads materiais_privados under the caller's JWT before streaming the file.
create or replace function private.can_read_material(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select private.aluno_ativo()) and exists (
    select 1 from public.materiais_privados m
    where m.id = p_id and m.publicado and (
      m.publico = 'geral' or exists (
        select 1 from public.acessos_materiais x
        where x.material_id = m.id and x.aluno_id = (select auth.uid())
      )
    )
  );
$$;

create or replace function private.can_read_object(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select (select private.aluno_ativo()) and exists (
    select 1 from public.materiais_privados m
    join public.acessos_materiais x on x.material_id = m.id
    where m.object_path = p_path and m.publicado and x.aluno_id = (select auth.uid())
  );
$$;

commit;
