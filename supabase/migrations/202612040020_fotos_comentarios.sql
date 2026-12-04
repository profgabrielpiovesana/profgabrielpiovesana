begin;

create function public.fotos_comentarios(p_aula uuid)
returns table (comentario_id uuid, foto text)
language sql stable security definer set search_path = '' as $$
  select c.id, p.foto
  from public.comentarios_aulas c
  join public.perfis_alunos p on p.aluno_id = c.autor_id
  join public.aulas_portal a on a.id = c.aula_id
  where a.id = p_aula and a.publicado
    and (private.is_professor() or private.aluno_ativo())
    and private.comentario_visivel(c.id)
    and p.foto is not null;
$$;

revoke all on function public.fotos_comentarios(uuid) from public, anon, authenticated;
grant execute on function public.fotos_comentarios(uuid) to authenticated;

commit;
