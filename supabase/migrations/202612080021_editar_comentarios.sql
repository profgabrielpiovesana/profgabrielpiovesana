begin;

alter table public.comentarios_aulas add column editado_em timestamptz;
grant select (editado_em) on public.comentarios_aulas to authenticated;

create function public.meus_comentarios(p_aula uuid)
returns setof uuid
language sql stable security definer set search_path = '' as $$
  select c.id
  from public.comentarios_aulas c
  join public.aulas_portal a on a.id = c.aula_id
  where a.id = p_aula and a.publicado
    and c.autor_id = (select auth.uid())
    and (private.is_professor() or private.aluno_ativo())
    and private.comentario_visivel(c.id);
$$;

create function public.editar_comentario(p_id uuid, p_texto text)
returns table (texto text, editado_em timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  revisado text := btrim(p_texto, E' \t\n\r');
begin
  if revisado is null or length(revisado) not between 1 and 2000 then
    raise exception 'O comentário deve ter entre 1 e 2.000 caracteres.';
  end if;

  return query
  update public.comentarios_aulas as c
  set texto = revisado,
      editado_em = case when c.texto <> revisado then statement_timestamp() else c.editado_em end
  from public.aulas_portal a
  where c.id = p_id and a.id = c.aula_id and a.publicado
    and c.autor_id = (select auth.uid())
    and (private.is_professor() or private.aluno_ativo())
    and private.comentario_visivel(c.id)
  returning c.texto, c.editado_em;

  if not found then
    raise exception 'Comentário indisponível para edição.' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.meus_comentarios(uuid), public.editar_comentario(uuid, text)
  from public, anon, authenticated;
grant execute on function public.meus_comentarios(uuid), public.editar_comentario(uuid, text) to authenticated;

commit;
