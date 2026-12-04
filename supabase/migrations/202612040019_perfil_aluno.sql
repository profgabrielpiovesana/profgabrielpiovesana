begin;

create table public.perfis_alunos (
  aluno_id uuid primary key default auth.uid() references public.alunos(user_id) on delete cascade,
  nome_exibicao text not null check (char_length(btrim(nome_exibicao)) between 1 and 60),
  foto text check (foto is null or (length(foto) <= 100000 and foto ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$'))
);
alter table public.perfis_alunos enable row level security;
revoke all on public.perfis_alunos from public, anon, authenticated;
grant select on public.perfis_alunos to authenticated;
grant insert (nome_exibicao, foto), update (nome_exibicao, foto) on public.perfis_alunos to authenticated;
create policy perfis_alunos_proprios on public.perfis_alunos for all to authenticated
using (aluno_id = (select auth.uid()) and (select private.aluno_ativo()))
with check (aluno_id = (select auth.uid()) and (select private.aluno_ativo()));

-- Professor retains the enrollment name. Future comments use the display name.
create or replace function private.identificar_comentario()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  new.professor := private.is_professor();
  new.autor_nome := case when new.professor then 'Professor' else (
    select coalesce(p.nome_exibicao, split_part(btrim(a.nome), ' ', 1))
    from public.alunos a left join public.perfis_alunos p on p.aluno_id = a.user_id
    where a.user_id = auth.uid() and a.ativo
  ) end;
  new.texto := btrim(new.texto);
  if new.resposta_a is not null and not exists (
    select from public.comentarios_aulas where aula_id = new.aula_id and id = new.resposta_a
  ) then
    raise exception 'Comentário indisponível para resposta';
  end if;
  return new;
end;
$$;

commit;
