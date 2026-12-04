begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('imagens-comentarios', 'imagens-comentarios', false, 5242880,
  array['image/png', 'image/jpeg', 'image/webp']);

alter table public.comentarios_aulas add column imagem text;
alter table public.comentarios_aulas add constraint comentario_imagem_propria check (
  imagem is null or imagem ~ ('^' || aula_id || '/' || autor_id || '/[0-9a-f-]{36}$')
);
grant select (imagem), insert (imagem) on public.comentarios_aulas to authenticated;

create policy comentario_imagem_upload on storage.objects for insert to authenticated
with check (
  bucket_id = 'imagens-comentarios'
  and split_part(name, '/', 2) = (select auth.uid())::text
  and split_part(name, '/', 3) ~ '^[0-9a-f-]{36}$'
  and exists (select 1 from public.aulas_portal a
    where a.id::text = split_part(name, '/', 1) and a.publicado)
  and ((select private.is_professor()) or (select private.aluno_ativo()))
);
create policy comentario_imagem_leitura on storage.objects for select to authenticated
using (
  bucket_id = 'imagens-comentarios'
  and exists (select 1 from public.comentarios_aulas c where c.imagem = name)
);
create index on public.comentarios_aulas (imagem) where imagem is not null;

commit;
