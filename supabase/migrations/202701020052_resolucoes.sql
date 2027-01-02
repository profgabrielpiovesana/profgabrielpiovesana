alter table private.gabaritos49 add column if not exists video_esperado text;

create or replace function public.cobertura_resolucoes52()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(private.is_professor(),false) then
   raise exception 'Acesso reservado ao professor' using errcode='42501';
 end if;
 return (
   select coalesce(jsonb_agg(jsonb_build_object(
     'id',g.questao,'disciplina',q->>'disciplina','tema',q->>'tema',
     'video',a.id is not null
   ) order by q->>'disciplina',q->>'tema',g.questao),'[]'::jsonb)
   from private.catalogo_gerador46 c cross join lateral jsonb_array_elements(c.questoes) q
   join private.gabaritos49 g on g.edicao=c.edicao and g.hash_pacote=c.hash_pacote and g.questao=q->>'id'
   left join public.aulas_portal a on a.id=g.aula_id and a.publicado and a.youtube_id=g.video_esperado
   where c.ativo and c.retirado_em is null and q->>'ativa'='true'
 );
end $$;
revoke all on function public.cobertura_resolucoes52() from public,anon;
grant execute on function public.cobertura_resolucoes52() to authenticated;
create or replace function public.gabarito_lista49(p_id uuid,p_pos integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  a uuid := auth.uid();
  f jsonb;
  resultado jsonb;
begin
  if a is null or p_id is null then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('gp.fila_listas44:' || a::text, 0));
  if coalesce(private.limite45(a),0)<=0 then return null; end if;
  perform private.expirar_fila46(a);
  select filtros into f from private.fila_listas44
    where aluno=a and id=p_id and estado='concluido' and concluido_em is not null
      and pdf is not null and pdf_expirado_em is null and private.edicao_valida46(filtros,true);
  if not found then return null; end if;

  select case when count(*)=jsonb_array_length(f->'ids') then
    case when p_pos is null then
      jsonb_agg(jsonb_build_object('aula',(select a.id from public.aulas_portal a where a.id=g.aula_id and a.publicado and a.youtube_id=g.video_esperado)) order by t.pos)
    else (jsonb_agg(jsonb_build_object('alternativas',g.alternativas,'resposta',g.resposta,'imagem',encode(g.imagem,'base64'))) filter(where t.pos=p_pos))->0
    end end into resultado
  from jsonb_array_elements_text(f->'ids') with ordinality t(id,pos)
  join private.gabaritos49 g on g.edicao=f->>'edicao' and g.hash_pacote=f->>'hash_pacote' and g.questao=t.id;
  return resultado;
end $$;
revoke all on function public.gabarito_lista49(uuid,integer) from public,anon;
grant execute on function public.gabarito_lista49(uuid,integer) to authenticated;
