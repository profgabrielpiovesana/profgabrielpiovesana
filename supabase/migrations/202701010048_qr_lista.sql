-- Identificador da lista para o QR. Nunca expor o ticket ou o token de execução.
create or replace function public.retirar_pdf44(p_ticket text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_aluno uuid;
  r private.fila_listas44;
  t uuid := gen_random_uuid();
  v_limite integer;
  v_dia date;
  v_usadas integer;
begin
  if p_ticket is null or length(p_ticket) = 0 then
    return null;
  end if;

  -- Localiza o aluno sem lock de linha para manter ordem fixa: lock_aluno -> row lock
  select aluno into v_aluno
  from private.fila_listas44
  where ticket = p_ticket
    and estado = 'pendente';

  if not found then
    return null;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('gp.fila_listas44:' || v_aluno::text, 0));
  perform private.expirar_fila46(v_aluno);

  select * into r
  from private.fila_listas44
  where aluno = v_aluno
    and ticket = p_ticket
    and estado = 'pendente'
    and criado_em > statement_timestamp() - interval '120 seconds'
  for update;

  if not found then
    return null;
  end if;

  v_limite := private.limite45(r.aluno);
  v_dia := (r.criado_em at time zone 'America/Sao_Paulo')::date;

  select count(*) into v_usadas
  from private.fila_listas44
  where aluno = r.aluno
    and estado <> 'falhou'
    and criado_em >= v_dia::timestamp at time zone 'America/Sao_Paulo'
    and criado_em < (v_dia + 1)::timestamp at time zone 'America/Sao_Paulo';

  if v_limite = 0 or v_usadas > v_limite or not private.edicao_valida46(r.filtros,false) then
    update private.fila_listas44
       set estado = 'falhou',
           ticket = null,
           pdf = null
     where id = r.id;
    return null;
  end if;

  update private.fila_listas44
     set ticket = null,
         estado = 'executando',
         tentativa = t,
         tentativas = tentativas + 1,
         vence_em = statement_timestamp() + interval '100 seconds'
   where id = r.id;

  return jsonb_build_object(
    'lista_id', r.id, 'token', t,
    'ids', r.filtros->'ids',
    'edicao', r.filtros->>'edicao', 'hash_pacote',r.filtros->>'hash_pacote'
  );
end $$;
revoke all on function public.retirar_pdf44(text) from public, anon, authenticated;
grant execute on function public.retirar_pdf44(text) to anon;
