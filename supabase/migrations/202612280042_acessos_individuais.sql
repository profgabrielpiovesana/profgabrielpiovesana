begin;

create table private.acessos_individuais42 (
  aluno_id uuid not null references public.alunos(user_id) on delete cascade,
  recurso text not null check (recurso in ('fisica','matematica','guia','gerador')),
  ate date check (ate is null or isfinite(ate)),
  atualizado_em timestamptz not null default statement_timestamp(),
  primary key (aluno_id,recurso)
);
alter table private.acessos_individuais42 enable row level security;
revoke all on private.acessos_individuais42 from public,anon,authenticated;

create function public.acessos_individuais42(p_aluno uuid, p_recurso text default null,
  p_conceder boolean default null, p_ate date default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not coalesce(private.is_professor(),false) then
    raise exception 'Acesso reservado ao professor' using errcode='42501';
  end if;
  if p_recurso is not null then
    if p_conceder is null or p_recurso not in ('fisica','matematica','guia','gerador') then
      raise exception 'Recurso ou ação inválida' using errcode='22023';
    end if;
    if p_conceder then
      if p_ate is not null and (not isfinite(p_ate) or p_ate < (statement_timestamp() at time zone 'America/Sao_Paulo')::date) then
        raise exception 'Informe uma data de validade a partir de hoje' using errcode='22023';
      end if;
      insert into private.acessos_individuais42(aluno_id,recurso,ate) values(p_aluno,p_recurso,p_ate)
      on conflict (aluno_id,recurso) do update set ate=excluded.ate, atualizado_em=statement_timestamp();
    else
      delete from private.acessos_individuais42 where aluno_id=p_aluno and recurso=p_recurso;
    end if;
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('recurso',recurso,'ate',ate,
    'vigente',ate is null or ate >= (statement_timestamp() at time zone 'America/Sao_Paulo')::date) order by recurso)
    from private.acessos_individuais42 where aluno_id=p_aluno),'[]'::jsonb);
end;
$$;
revoke all on function public.acessos_individuais42(uuid,text,boolean,date) from public,anon,authenticated;
grant execute on function public.acessos_individuais42(uuid,text,boolean,date) to authenticated;

create function private.acesso_individual42(p_recurso text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from private.acessos_individuais42 g
    join public.alunos a on a.user_id=g.aluno_id
    where g.aluno_id=auth.uid() and a.ativo and g.recurso=p_recurso
    and (g.ate is null or g.ate >= (statement_timestamp() at time zone 'America/Sao_Paulo')::date))
    and coalesce((private.direito_link27()->>'acesso_valido')::boolean,
      (select a.acesso_valido from private.acesso_aluno_atual() a),false)
$$;
revoke all on function private.acesso_individual42(text) from public,anon,authenticated;
grant execute on function private.acesso_individual42(text) to authenticated;

create or replace function public.meu_status_mensalidade() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(private.direito_link27(),coalesce(
   (select to_jsonb(a) from private.acesso_aluno_atual() a),
   jsonb_build_object('habilitada',false,'acesso_ate',null,'acesso_valido',false))
   || jsonb_build_object('tem_faturas',exists(select 1 from public.mensalidades where aluno_id=auth.uid())))
   || jsonb_build_object('disciplinas_individuais',array(
     select r from unnest(array['fisica','matematica']) r where private.acesso_individual42(r)))
$$;

alter policy temas_leitura on public.temas_portal using (
  (select private.is_professor()) or (select private.aluno_ativo()) or private.acesso_individual42(disciplina));
alter policy aulas_leitura on public.aulas_portal using (
  (select private.is_professor()) or (publicado and ((select private.aluno_ativo()) or exists(
    select from public.temas_portal t where t.id=tema_id and private.acesso_individual42(t.disciplina)))));

create or replace function private.can_read_material(p_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.materiais_privados m where m.id=p_id and m.publicado and (
   (m.publico='geral' and ((select private.aluno_ativo()) or private.acesso_individual42(m.disciplina))) or
   (exists(select from public.acessos_materiais x where x.material_id=m.id and x.aluno_id=auth.uid())
    and ((select private.aluno_ativo()) or (m.publico='individual' and
      (select (private.direito_link27()->>'acesso_valido')::boolean))))))
$$;

commit;
