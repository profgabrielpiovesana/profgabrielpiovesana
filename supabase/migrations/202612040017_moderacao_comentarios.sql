begin;

alter table public.comentarios_aulas add column oculto boolean not null default false;
grant select (oculto), update (oculto) on public.comentarios_aulas to authenticated;
create policy comentarios_moderacao on public.comentarios_aulas for update to authenticated
using ((select private.is_professor()))
with check ((select private.is_professor()));

create function private.comentario_visivel(p_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  with recursive conversa as (
    select id, resposta_a, oculto from public.comentarios_aulas where id = p_id
    union
    select c.id, c.resposta_a, c.oculto from public.comentarios_aulas c
    join conversa ramo on c.id = ramo.resposta_a
  )
  select exists (select 1 from conversa)
    and not exists (select 1 from conversa where oculto);
$$;
revoke all on function private.comentario_visivel(uuid) from public, anon, authenticated;
grant execute on function private.comentario_visivel(uuid) to authenticated;

create policy comentarios_visibilidade on public.comentarios_aulas as restrictive
for select to authenticated
using ((select private.is_professor()) or private.comentario_visivel(id));

create policy notificacoes_comentarios_visiveis on public.notificacoes_portal as restrictive
for all to authenticated
using (comentario_id is null or private.comentario_visivel(comentario_id));

-- Moderators may inspect hidden text, but cannot create new links for hidden attachments.
drop policy comentario_imagem_leitura on storage.objects;
create policy comentario_imagem_leitura on storage.objects for select to authenticated
using (
  bucket_id = 'imagens-comentarios'
  and exists (
    select 1 from public.comentarios_aulas c
    where c.imagem = storage.objects.name and private.comentario_visivel(c.id)
  )
);

commit;
