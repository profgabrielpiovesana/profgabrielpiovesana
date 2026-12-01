-- Existing rows keep their individually granted access and library placement.
begin;

alter table public.materiais_privados
  add column publico text not null default 'legado' check (publico in ('legado','geral','individual')),
  add column tema text check (length(btrim(tema)) between 1 and 100),
  add constraint materiais_gerais_com_tema check (publico <> 'geral' or tema is not null);

create or replace function private.can_read_material(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.materiais_privados m
    join public.alunos a on a.user_id = (select auth.uid()) and a.ativo
    where m.id = p_id and m.publicado and (
      m.publico = 'geral' or exists (
        select 1 from public.acessos_materiais x where x.material_id = m.id and x.aluno_id = a.user_id
      )
    )
  );
$$;

create or replace function public.save_material(p_id uuid, p_metadata jsonb, p_student_ids uuid[])
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  v_id uuid;
  v_audience text := coalesce(p_metadata->>'publico', 'legado');
  v_topic text := nullif(btrim(p_metadata->>'tema'), '');
  v_title text := btrim(p_metadata->>'titulo');
  v_type text := p_metadata->>'tipo';
  v_subject text := p_metadata->>'disciplina';
  v_description text := coalesce(p_metadata->>'descricao', '');
  v_date date;
  v_path text := p_metadata->>'object_path';
  v_name text := p_metadata->>'nome_original';
  v_published boolean;
  v_count integer;
begin
  if not private.is_professor() then raise exception 'Not authorized' using errcode='42501'; end if;
  if p_metadata is null or jsonb_typeof(p_metadata) <> 'object' then raise exception 'Invalid metadata'; end if;
  if v_audience not in ('legado','geral','individual')
     or length(v_topic) > 100 or (v_audience = 'geral' and v_topic is null)
     then raise exception 'Invalid audience or topic'; end if;
  if p_id is not null and not (p_metadata ? 'publico') then
    select publico, tema into v_audience, v_topic
      from public.materiais_privados where id = p_id for update;
    if not found then raise exception 'Material not found'; end if;
  end if;
  if v_subject is null or v_subject not in ('matematica','fisica') then raise exception 'Invalid subject'; end if;
  if v_title is null or length(v_title) not between 1 and 200 or v_type not in ('aula','lista')
     or length(v_description) > 2000 or p_metadata->>'data_referencia' is null then raise exception 'Invalid material fields'; end if;
  v_date := (p_metadata->>'data_referencia')::date;
  if p_student_ids is null or (v_audience = 'geral' and cardinality(p_student_ids) <> 0)
     or (v_audience <> 'geral' and cardinality(p_student_ids) = 0)
     or array_position(p_student_ids,null) is not null then raise exception 'Recipients required'; end if;
  select count(distinct id) into v_count from unnest(p_student_ids) as ids(id);
  if v_count <> cardinality(p_student_ids) then raise exception 'Duplicate recipient'; end if;
  select count(*) into v_count from public.alunos a where a.user_id = any(p_student_ids) and a.ativo;
  if v_count <> cardinality(p_student_ids) then raise exception 'Invalid or inactive recipient'; end if;
  if p_id is null then
    if p_metadata->>'publicado' is null or p_metadata->>'publicado' not in ('true','false') then
      raise exception 'Invalid publication state';
    end if;
    v_published := (p_metadata->>'publicado')::boolean;
    if v_path is null or v_path !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$'
       or v_name is null or length(btrim(v_name)) not between 1 and 255 then raise exception 'Invalid PDF identity'; end if;
    insert into public.materiais_privados(titulo,tipo,disciplina,descricao,data_referencia,object_path,nome_original,publicado,publico,tema)
      values (v_title,v_type,v_subject,v_description,v_date,v_path,v_name,v_published,v_audience,v_topic) returning id into v_id;
  else
    select id into v_id from public.materiais_privados where id=p_id for update;
    if v_id is null then raise exception 'Material not found'; end if;
    if (p_metadata ? 'object_path' and v_path is distinct from (select object_path from public.materiais_privados where id=v_id))
       or (p_metadata ? 'nome_original' and v_name is distinct from (select nome_original from public.materiais_privados where id=v_id)) then
       raise exception 'The stored file identity cannot be changed';
    end if;
    update public.materiais_privados set titulo=v_title,tipo=v_type,disciplina=v_subject,descricao=v_description,data_referencia=v_date,publico=v_audience,tema=v_topic where id=v_id;
    delete from public.acessos_materiais where material_id=v_id;
  end if;
  insert into public.acessos_materiais(material_id,aluno_id) select v_id, id from unnest(p_student_ids) as ids(id);
  return v_id;
end;
$$;
revoke all on function public.save_material(uuid,jsonb,uuid[]) from public, anon, authenticated;
grant execute on function public.save_material(uuid,jsonb,uuid[]) to authenticated, service_role;

commit;
