begin;

alter table public.temas_portal add column ordem integer, add column created_at timestamptz not null default now();
alter table public.aulas_portal add column ordem integer;
with ordem_atual as (
  select id, row_number() over (partition by disciplina order by unidade, nome) as posicao
  from public.temas_portal
)
update public.temas_portal t set ordem = o.posicao from ordem_atual o where t.id = o.id;

grant update (ordem) on public.temas_portal to authenticated;
grant update (ordem) on public.aulas_portal to authenticated;
create policy temas_ordenacao on public.temas_portal for update to authenticated
using ((select private.is_professor())) with check ((select private.is_professor()));

create function public.ordenar_catalogo(p_ids uuid[], p_disciplina text default null, p_tema uuid default null)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  v_total integer;
  v_encontrados integer;
begin
  if not private.is_professor() then raise exception 'Acesso indisponível' using errcode = '42501'; end if;
  if (p_disciplina is null) = (p_tema is null) or coalesce(cardinality(p_ids), 0) = 0 then
    raise exception 'Ordem inválida';
  end if;
  if p_disciplina is not null then
    perform id from public.temas_portal where disciplina = p_disciplina order by id for update;
    select count(*), count(*) filter (where id = any(p_ids)) into v_total, v_encontrados
    from public.temas_portal where disciplina = p_disciplina;
  else
    perform id from public.aulas_portal where tema_id = p_tema order by id for update;
    select count(*), count(*) filter (where id = any(p_ids)) into v_total, v_encontrados
    from public.aulas_portal where tema_id = p_tema;
  end if;
  if v_encontrados <> v_total or v_total <> cardinality(p_ids) then
    raise exception 'O catálogo mudou. Reabra o painel e tente novamente.';
  end if;
  if p_disciplina is not null then
    update public.temas_portal t set ordem = o.posicao
    from unnest(p_ids) with ordinality as o(id, posicao)
    where t.id = o.id and t.disciplina = p_disciplina;
  else
    update public.aulas_portal a set ordem = o.posicao
    from unnest(p_ids) with ordinality as o(id, posicao)
    where a.id = o.id and a.tema_id = p_tema;
  end if;
end;
$$;
revoke all on function public.ordenar_catalogo(uuid[], text, uuid) from public, anon, authenticated;
grant execute on function public.ordenar_catalogo(uuid[], text, uuid) to authenticated;
commit;
