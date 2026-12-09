begin;

create table public.aulas_vistas (
  aluno_id uuid not null default auth.uid() references public.alunos(user_id) on delete cascade,
  aula_id uuid not null references public.aulas_portal(id) on delete cascade,
  primary key (aluno_id, aula_id)
);
create index aulas_vistas_aula_idx on public.aulas_vistas(aula_id);
alter table public.aulas_vistas enable row level security;
revoke all on public.aulas_vistas from public, anon, authenticated;
grant select, delete on public.aulas_vistas to authenticated;
grant insert (aula_id) on public.aulas_vistas to authenticated;
create policy aulas_vistas_proprias on public.aulas_vistas for all to authenticated
using (aluno_id = (select auth.uid()) and (select private.aluno_ativo()) and exists (
  select from public.aulas_portal where id = aula_id and publicado
))
with check (aluno_id = (select auth.uid()) and (select private.aluno_ativo()) and exists (
  select from public.aulas_portal where id = aula_id and publicado
));

create table public.comentarios_aulas (
  id uuid primary key default gen_random_uuid(),
  aula_id uuid not null references public.aulas_portal(id) on delete cascade,
  resposta_a uuid,
  autor_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  autor_nome text not null,
  professor boolean not null,
  texto text not null check (length(btrim(texto)) between 1 and 2000),
  criado_em timestamptz not null default now(),
  unique (aula_id, id),
  foreign key (aula_id, resposta_a) references public.comentarios_aulas(aula_id, id) on delete cascade
);
create index comentarios_aulas_ordem_idx on public.comentarios_aulas(aula_id, criado_em, id);
alter table public.comentarios_aulas enable row level security;
revoke all on public.comentarios_aulas from public, anon, authenticated;
grant select (id, aula_id, resposta_a, autor_nome, professor, texto, criado_em) on public.comentarios_aulas to authenticated;
grant insert (aula_id, resposta_a, texto) on public.comentarios_aulas to authenticated;
create policy comentarios_leitura on public.comentarios_aulas for select to authenticated
using (exists (
  select from public.aulas_portal where id = aula_id and publicado
) and ((select private.is_professor()) or (select private.aluno_ativo())));
create policy comentarios_envio on public.comentarios_aulas for insert to authenticated
with check (autor_id = (select auth.uid()) and exists (
  select from public.aulas_portal where id = aula_id and publicado
) and ((select private.is_professor()) or (select private.aluno_ativo())));

create function private.identificar_comentario()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  new.professor := private.is_professor();
  new.autor_nome := case when new.professor then 'Professor' else (
    select split_part(btrim(nome), ' ', 1) from public.alunos where user_id = auth.uid() and ativo
  ) end;
  new.texto := btrim(new.texto);
  if new.resposta_a is not null and not exists (
    select from public.comentarios_aulas
    where aula_id = new.aula_id and id = new.resposta_a and resposta_a is null
  ) then
    raise exception 'Comentário indisponível para resposta';
  end if;
  return new;
end;
$$;
revoke all on function private.identificar_comentario() from public, anon, authenticated;
create trigger identificar_comentario before insert on public.comentarios_aulas
for each row execute function private.identificar_comentario();

commit;
