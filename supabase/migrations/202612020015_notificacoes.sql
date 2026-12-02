begin;

create table public.notificacoes_portal (
  id bigint generated always as identity primary key,
  destinatario uuid not null references auth.users(id) on delete cascade,
  aula_id uuid references public.aulas_portal(id) on delete cascade,
  comentario_id uuid references public.comentarios_aulas(id) on delete cascade,
  material_id uuid references public.materiais_privados(id) on delete cascade,
  titulo text not null,
  lida boolean not null default false,
  unique (destinatario, comentario_id),
  unique (destinatario, material_id)
);
create index on public.notificacoes_portal (destinatario, id desc);
alter table public.notificacoes_portal enable row level security;
revoke all on public.notificacoes_portal from anon, authenticated, public;
grant select on public.notificacoes_portal to authenticated;
grant update (lida) on public.notificacoes_portal to authenticated;
create policy notificacoes_proprias on public.notificacoes_portal for all to authenticated
using (
  destinatario = (select auth.uid())
  and ((select private.is_professor()) or (select private.aluno_ativo()))
  and (material_id is null or exists (
    select 1 from public.materiais_privados m
    join public.acessos_materiais x on x.material_id = m.id
    where m.id = notificacoes_portal.material_id and m.publicado and m.publico = 'individual'
      and x.aluno_id = (select auth.uid())
  ))
  and (aula_id is null or exists (select 1 from public.aulas_portal where id = aula_id and publicado))
);

create function private.notificar_comentario()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notificacoes_portal (destinatario, aula_id, comentario_id, titulo)
  select destinatario, new.aula_id, new.id,
    case when destinatario in (select user_id from public.professores)
      then 'Novo comentário · ' else 'Nova resposta · ' end || a.titulo
  from public.aulas_portal a
  cross join (
    select user_id as destinatario from public.professores where not new.professor
    union
    select autor_id from public.comentarios_aulas where id = new.resposta_a
  ) d
  where a.id = new.aula_id and destinatario <> new.autor_id;
  return new;
end;
$$;
revoke all on function private.notificar_comentario() from public, anon, authenticated;
create trigger notificar_comentario after insert on public.comentarios_aulas
for each row execute function private.notificar_comentario();

create function private.notificar_material()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notificacoes_portal (destinatario, material_id, titulo)
  select x.aluno_id, m.id, 'Material novo · ' || m.titulo
  from public.materiais_privados m
  join public.acessos_materiais x on x.material_id = m.id
  join public.alunos a on a.user_id = x.aluno_id and a.ativo
  where m.id = case when tg_table_name = 'acessos_materiais'
    then (to_jsonb(new)->>'material_id')::uuid else (to_jsonb(new)->>'id')::uuid end
    and m.publicado and m.publico = 'individual'
  on conflict (destinatario, material_id) do nothing;
  return new;
end;
$$;
revoke all on function private.notificar_material() from public, anon, authenticated;
create trigger notificar_acesso after insert on public.acessos_materiais
for each row execute function private.notificar_material();
create trigger notificar_publicacao after update of publicado on public.materiais_privados
for each row when (new.publicado and not old.publicado) execute function private.notificar_material();

commit;
