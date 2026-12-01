begin;

create table public.temas_portal (
  id uuid primary key default gen_random_uuid(),
  disciplina text not null check (disciplina in ('fisica', 'matematica')),
  unidade text not null check (length(btrim(unidade)) between 1 and 100),
  nome text not null check (length(btrim(nome)) between 1 and 100),
  unique (disciplina, nome)
);

create table public.aulas_portal (
  id uuid primary key default gen_random_uuid(),
  tema_id uuid not null references public.temas_portal(id) on delete cascade,
  titulo text not null check (length(btrim(titulo)) between 1 and 160),
  youtube_id text not null check (youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
  publicado boolean not null default false,
  created_at timestamptz not null default now(),
  unique (tema_id, youtube_id)
);

create table public.progresso_aulas (
  aluno_id uuid not null default auth.uid() references public.alunos(user_id) on delete cascade,
  aula_id uuid not null references public.aulas_portal(id) on delete cascade,
  trechos int4multirange not null,
  duracao integer not null check (duracao between 1 and 432000),
  concluido boolean not null,
  primary key (aluno_id, aula_id)
);
create index progresso_aulas_aula_idx on public.progresso_aulas(aula_id);

alter table public.temas_portal enable row level security;
alter table public.aulas_portal enable row level security;
alter table public.progresso_aulas enable row level security;
revoke all on public.temas_portal, public.aulas_portal, public.progresso_aulas from public, anon, authenticated;
grant select, insert on public.temas_portal to authenticated;
grant select, insert on public.aulas_portal to authenticated;
grant update (publicado, titulo) on public.aulas_portal to authenticated;
grant select, insert, update on public.progresso_aulas to authenticated;

create function private.aluno_ativo() returns boolean
language sql stable set search_path = '' as $$
  select exists (select from public.alunos where user_id = (select auth.uid()) and ativo);
$$;
revoke all on function private.aluno_ativo() from public, anon, authenticated;
grant execute on function private.aluno_ativo() to authenticated;

create policy temas_leitura on public.temas_portal for select to authenticated
using ((select private.is_professor()) or (select private.aluno_ativo()));
create policy temas_cadastro on public.temas_portal for insert to authenticated
with check ((select private.is_professor()));
create policy aulas_leitura on public.aulas_portal for select to authenticated
using ((select private.is_professor()) or (publicado and (select private.aluno_ativo())));
create policy aulas_cadastro on public.aulas_portal for insert to authenticated
with check ((select private.is_professor()));
create policy aulas_publicacao on public.aulas_portal for update to authenticated
using ((select private.is_professor())) with check ((select private.is_professor()));

create policy progresso_proprio on public.progresso_aulas for all to authenticated
using (aluno_id = (select auth.uid()) and (select private.aluno_ativo()) and exists (
  select from public.aulas_portal where id = aula_id and publicado
))
with check (aluno_id = (select auth.uid()) and (select private.aluno_ativo()) and exists (
  select from public.aulas_portal where id = aula_id and publicado
));

create function public.salvar_progresso_aula(p_aula uuid, p_duracao integer, p_trechos jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  v_trechos int4multirange;
  v_concluido boolean;
begin
  if p_duracao is null or p_duracao not between 1 and 432000
     or p_trechos is null or jsonb_typeof(p_trechos) <> 'array' then
    raise exception 'Progresso inválido';
  end if;
  if jsonb_array_length(p_trechos) not between 1 and 100 then
    raise exception 'Quantidade de trechos inválida';
  end if;
  if not exists (select from public.aulas_portal where id = p_aula and publicado) then
    raise exception 'Aula indisponível';
  end if;
  select range_agg(int4range(i, f)) into v_trechos
    from jsonb_to_recordset(p_trechos) as trecho(i integer, f integer)
    where i >= 0 and f <= p_duracao and f > i;
  if v_trechos is null then raise exception 'Nenhum trecho válido'; end if;

  insert into public.progresso_aulas as anterior (aula_id, trechos, duracao, concluido)
  values (p_aula, v_trechos, p_duracao,
    (select sum(upper(r) - lower(r)) * 100 >= p_duracao * 95 from unnest(v_trechos) as r))
  on conflict (aluno_id, aula_id) do update
    set trechos = anterior.trechos + excluded.trechos,
        duracao = excluded.duracao,
        concluido = (
          select coalesce(sum(upper(r) - lower(r)) * 100 >= excluded.duracao * 95, false)
          from unnest((anterior.trechos + excluded.trechos) * int4multirange(int4range(0, excluded.duracao))) as r
        )
  returning concluido into v_concluido;
  return v_concluido;
end;
$$;
revoke all on function public.salvar_progresso_aula(uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.salvar_progresso_aula(uuid, integer, jsonb) to authenticated;

commit;
