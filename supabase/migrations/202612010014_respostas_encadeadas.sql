begin;

create or replace function private.identificar_comentario()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  new.professor := private.is_professor();
  new.autor_nome := case when new.professor then 'Professor' else (
    select split_part(btrim(nome), ' ', 1) from public.alunos where user_id = auth.uid() and ativo
  ) end;
  new.texto := btrim(new.texto);
  if new.resposta_a is not null and not exists (
    select from public.comentarios_aulas
    where aula_id = new.aula_id and id = new.resposta_a
  ) then
    raise exception 'Comentário indisponível para resposta';
  end if;
  return new;
end;
$$;

commit;
