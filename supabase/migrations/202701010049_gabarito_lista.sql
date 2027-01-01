-- Apenas o conteúdo já incluído na edição do PDF. Sem resoluções ou vídeos.
create table if not exists private.gabaritos49 (
  edicao text not null,
  hash_pacote text not null,
  questao text not null,
  alternativas int not null check (alternativas between 0 and 10),
  resposta text not null check (btrim(resposta)<>''),
  imagem bytea not null check(octet_length(imagem) between 1 and 1000000),
  primary key(edicao,hash_pacote,questao),
  check(alternativas=0 or (resposta ~ '^[A-J]$' and ascii(resposta)-64<=alternativas))
);
alter table private.gabaritos49 add column if not exists aula_id uuid references public.aulas_portal(id) on delete set null;
alter table private.gabaritos49 enable row level security;
alter table private.gabaritos49 force row level security;
revoke all on private.gabaritos49 from public,anon,authenticated;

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
      jsonb_agg(jsonb_build_object('aula',g.aula_id) order by t.pos)
    else (jsonb_agg(jsonb_build_object('alternativas',g.alternativas,'resposta',g.resposta,'imagem',encode(g.imagem,'base64'))) filter(where t.pos=p_pos))->0
    end end into resultado
  from jsonb_array_elements_text(f->'ids') with ordinality t(id,pos)
  join private.gabaritos49 g on g.edicao=f->>'edicao' and g.hash_pacote=f->>'hash_pacote' and g.questao=t.id;
  return resultado;
end $$;
revoke all on function public.gabarito_lista49(uuid,integer) from public,anon;
grant execute on function public.gabarito_lista49(uuid,integer) to authenticated;
