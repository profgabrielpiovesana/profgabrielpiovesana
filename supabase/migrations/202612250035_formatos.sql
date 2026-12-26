begin;
set local lock_timeout='4s';
create table private.formatos27(
 turno text primary key check(turno ~ '^turma-(serie|ifmg|enem)-(manha|tarde)$'),
 formato text not null check(formato in ('definir','online','presencial')));
alter table private.formatos27 enable row level security;
alter table private.formatos27 force row level security;
revoke all on private.formatos27 from public,anon,authenticated;
create function private.formato27(t text) returns text language sql stable set search_path='' as $$
 select coalesce((select formato from private.formatos27 where turno=t),'definir')
$$;
create function private.exigir_formato27(t text,c jsonb) returns void language plpgsql set search_path='' as $$
begin
 if private.formato27(t)='definir' then raise exception 'DEFINA_FORMATO'; end if;
 if not coalesce(c->>'formato' in ('qualquer',private.formato27(t)),false) then raise exception 'FORMATO_INCOMPATIVEL'; end if;
end $$;
revoke all on function private.formato27(text),private.exigir_formato27(text,jsonb) from public,anon,authenticated;
create function public.definir_formato27(p_turno text,p_formato text,p_anterior text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not coalesce(private.is_professor(),false) then raise exception 'ACESSO_NEGADO' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(26012027);
 if private.formato27(p_turno) is distinct from p_anterior then raise exception 'ATUALIZE_FORMATO'; end if;
 if exists(select from private.fila27 f where f.escolhido=p_turno and private.situacao27(f) in ('reserva','confirmado')
   and (p_anterior<>'definir' or p_formato='definir' or not coalesce(f.contato->>'formato' in ('qualquer',p_formato),false)))
 then raise exception 'FORMATO_OCUPADO'; end if;
 insert into private.formatos27 values(p_turno,p_formato) on conflict(turno) do update set formato=excluded.formato;
 insert into private.log27(professor,evento,turno,detalhes) values(auth.uid(),'formato',p_turno,jsonb_build_object('de',p_anterior,'para',p_formato));
end $$;
revoke all on function public.definir_formato27(text,text,text) from public,anon;
grant execute on function public.definir_formato27(text,text,text) to authenticated;
create or replace function public.ofertas27() returns jsonb
language sql stable security definer set search_path = '' as $$
  with opcoes as (
    select m, m || '-' || t as id, t
    from unnest(array['turma-serie', 'turma-ifmg', 'turma-enem']) m
    cross join unnest(array['manha', 'tarde']) t
  ), ativos as (
    select f.*, private.situacao27(f) as s from private.fila27 f
  ), resumo as (
    select o.id, o.m, o.t,
      count(*) filter (where a.s in ('reserva', 'confirmado') and a.escolhido = o.id) as ocupadas,
      count(*) filter (where a.s in ('novo', 'atendimento')) as interessados
    from opcoes o
    left join ativos a on o.id = any(a.turnos)
    group by o.id, o.m, o.t
  )
  select jsonb_build_object(
    'turmas', jsonb_agg(jsonb_build_object(
      'id', id, 'formato',private.formato27(id),
      'modalidade', m,
      'turno', case t when 'manha' then 'Manhã' else 'Tarde' end,
      'vagasDisponiveis', greatest(0, 5 - ocupadas),
      'lotada', ocupadas >= 5,
      'interessadosDistintosAtivos', interessados,
      'emEspera', interessados
    ) order by t, m desc),
    'totais', (
      select coalesce(jsonb_object_agg(modalidade, n), '{}'::jsonb)
      from (
        select modalidade, count(*) as n
        from ativos
        where s in ('novo', 'atendimento')
        group by modalidade
      ) a
    )
  )
  from resumo
$$;
create or replace function public.painel27(p_id uuid default null, acao text default null, turno text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r private.fila27;
  s text;
  r_serie text;
  agora timestamptz;
begin
  if not coalesce(private.is_professor(), false) then
    raise exception 'ACESSO_NEGADO' using errcode = '42501';
  end if;

  if p_id is not null then
    perform pg_advisory_xact_lock(26012027);
    select * into strict r from private.fila27 where id = p_id for update;
    s := private.situacao27(r);
    r_serie := coalesce(r.serie_chave, nullif(private.normalizar_serie27(r.contato->>'serie'), ''));

    if acao = 'prorrogar' then
      -- Caminho legado desprotegido bloqueado: prorrogação exige acao_key + versao_esperada via painel27_reconciliar.
      raise exception 'EXIGE_RECONCILIAR_IDEMPOTENTE';
    elsif acao = 'reserva' and s in ('novo', 'atendimento') then
      if cardinality(r.turnos) > 0 then
        if turno is null or not turno = any(r.turnos) then
          raise exception 'TURNO_INVALIDO';
        end if;
        perform private.exigir_formato27(turno,r.contato);
        if r.modalidade = 'turma-serie' then
          if r_serie is null then
            raise exception 'SERIE_INCOMPATIVEL';
          end if;
          if exists (
            select 1 from private.fila27 f
            where f.escolhido = turno
              and private.situacao27(f) in ('confirmado', 'reserva')
              and coalesce(f.serie_chave, nullif(private.normalizar_serie27(f.contato->>'serie'), '')) is distinct from r_serie
          ) then
            raise exception 'SERIE_INCOMPATIVEL';
          end if;
          if exists (
            select 1 from private.fila27 f
            where turno = any(f.turnos) and f.contato->>'formato' in ('qualquer',private.formato27(turno))
              and private.situacao27(f) in ('novo', 'atendimento')
              and coalesce(f.serie_chave, nullif(private.normalizar_serie27(f.contato->>'serie'), '')) = r_serie
              and (f.criado, f.id) < (r.criado, r.id)
          ) then
            raise exception 'FILA';
          end if;
        else
          if exists (
            select 1 from private.fila27 f
            where turno = any(f.turnos) and f.contato->>'formato' in ('qualquer',private.formato27(turno))
              and private.situacao27(f) in ('novo', 'atendimento')
              and (f.criado, f.id) < (r.criado, r.id)
          ) then
            raise exception 'FILA';
          end if;
        end if;
        if (select count(*) from private.fila27 f
            where f.escolhido = turno
              and private.situacao27(f) in ('confirmado', 'reserva')) >= 5 then
          raise exception 'LOTADA';
        end if;
      elsif turno is not null then
        raise exception 'TURNO_INVALIDO';
      end if;
      agora := clock_timestamp();
      r.escolhido := turno;
      r.oferta_id := gen_random_uuid();
      r.reservado_em := agora;
      r.prazo := agora + interval '48 hours';
      r.expira_em := r.prazo;
    elsif not coalesce(
      (acao = 'atendimento' and s = 'novo')
      or (acao = 'confirmado' and s = 'reserva')
      or (acao = 'desistiu' and s in ('novo', 'atendimento', 'reserva', 'confirmado', 'expirada')),
      false
    ) then
      raise exception 'ESTADO_INVALIDO';
    end if;

    update private.fila27
    set estado = acao,
        escolhido = r.escolhido,
        oferta_id = r.oferta_id,
        reservado_em = r.reservado_em,
        prazo = r.prazo,
        expira_em = r.expira_em,
        serie_chave = r_serie,
        versao = versao + 1
    where id = p_id;

    insert into private.log27 (id, professor, evento, turno, prazo, detalhes)
    values (
      p_id, auth.uid(), acao, r.escolhido, r.prazo,
      case when acao = 'reserva' then
        jsonb_build_object('oferta_id', r.oferta_id, 'reservado_em', r.reservado_em, 'expira_em', r.expira_em)
      else null end
    );
  end if;

  return (
    select coalesce(
      jsonb_agg(to_jsonb(f) || jsonb_build_object('estado', private.situacao27(f)) order by criado, id),
      '[]'::jsonb
    )
    from private.fila27 f
  );
end
$$;
create or replace function public.painel27_reconciliar(
  p_id uuid,
  p_acao text,
  p_motivo text,
  p_acao_key text,
  p_versao_esperada integer,
  p_pago_em timestamptz default null,
  p_comprovante_ref text default null,
  p_oferta_id uuid default null,
  p_esperado_estado text default null,
  p_esperado_prazo timestamptz default null,
  p_turno text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r private.fila27;
  s text;
  r_serie text;
  v_expira_em timestamptz;
  v_novo_prazo timestamptz;
  agora timestamptz;
  motivo_limpo text := btrim(coalesce(p_motivo, ''));
  v_acao_key text := btrim(coalesce(p_acao_key, ''));
  v_comp_norm text := private.normalizar_comprovante27(p_comprovante_ref);
  v_payload_hash text;
  v_prev_acao private.acoes_painel27;
  v_versao_final integer;
  v_registro_json jsonb;
  v_resultado jsonb;
  novos_turnos text[];
begin
  if not coalesce(private.is_professor(), false) then
    raise exception 'ACESSO_NEGADO' using errcode = '42501';
  end if;

  if length(v_acao_key) < 8 or length(v_acao_key) > 128 or v_acao_key !~ '^[A-Za-z0-9._:-]+$' then
    raise exception 'ACAO_KEY_OBRIGATORIA';
  end if;

  if p_versao_esperada is null or p_versao_esperada < 1 then
    raise exception 'VERSAO_OBRIGATORIA';
  end if;

  if p_id is null or length(motivo_limpo) < 5 or length(motivo_limpo) > 500 then
    raise exception 'MOTIVO_OBRIGATORIO';
  end if;

  if p_acao not in ('prorrogar', 'confirmar_tardio', 'renovar_expirada', 'remover_turno') then
    raise exception 'ACAO_INVALIDA';
  end if;

  v_payload_hash := private.hash_payload27(jsonb_build_object(
    'fila_id', p_id,
    'acao', p_acao,
    'motivo', motivo_limpo,
    'versao_esperada', p_versao_esperada,
    'pago_em', p_pago_em,
    'comprovante_ref', v_comp_norm,
    'oferta_id', p_oferta_id,
    'esperado_estado', p_esperado_estado,
    'esperado_prazo', p_esperado_prazo,
    'turno', p_turno
  ));

  perform pg_advisory_xact_lock(26012027);

  -- Checa idempotência antes de ler/mutar o estado da reserva
  select * into v_prev_acao from private.acoes_painel27 where acao_key = v_acao_key;
  if found then
    if v_prev_acao.fila_id = p_id
       and v_prev_acao.acao = p_acao
       and v_prev_acao.payload_hash = v_payload_hash then
      return v_prev_acao.resultado_json || jsonb_build_object('replay', true);
    end if;
    raise exception 'ACAO_KEY_DIVERGENTE';
  end if;

  select * into strict r from private.fila27 where id = p_id for update;
  s := private.situacao27(r);
  r_serie := coalesce(r.serie_chave, nullif(private.normalizar_serie27(r.contato->>'serie'), ''));
  v_expira_em := coalesce(r.expira_em, r.prazo);

  -- Concorrência otimista obrigatória por versão (+ estado/prazo quando informados)
  if r.versao <> p_versao_esperada then
    raise exception 'CONFLITO_VERSAO';
  end if;
  if p_esperado_estado is not null and s is distinct from p_esperado_estado then
    raise exception 'CONFLITO_VERSAO';
  end if;
  if p_esperado_prazo is not null and v_expira_em is distinct from p_esperado_prazo then
    raise exception 'CONFLITO_VERSAO';
  end if;

  if p_acao = 'prorrogar' then
    if s <> 'reserva' or v_expira_em is null then
      raise exception 'ESTADO_INVALIDO';
    end if;
    v_novo_prazo := v_expira_em + interval '48 hours';
    v_versao_final := r.versao + 1;

    update private.fila27
    set estado = 'reserva',
        prazo = v_novo_prazo,
        expira_em = v_novo_prazo,
        motivo_acao = motivo_limpo,
        versao = v_versao_final
    where id = p_id;

    insert into private.log27 (id, professor, evento, turno, prazo, detalhes)
    values (
      p_id, auth.uid(), 'prorrogar', r.escolhido, v_novo_prazo,
      jsonb_build_object(
        'acao_key', v_acao_key,
        'oferta_id', r.oferta_id,
        'prazo_anterior', v_expira_em,
        'versao_anterior', r.versao,
        'versao_final', v_versao_final,
        'motivo', motivo_limpo
      )
    );

    select to_jsonb(f) || jsonb_build_object('estado', private.situacao27(f))
    into v_registro_json
    from private.fila27 f
    where f.id = p_id;

    v_resultado := jsonb_build_object(
      'ok', true,
      'replay', false,
      'acaoKey', v_acao_key,
      'versaoFinal', v_versao_final,
      'registro', v_registro_json
    );

  elsif p_acao = 'confirmar_tardio' then
    if s <> 'expirada' then
      raise exception 'ESTADO_INVALIDO';
    end if;

    -- Exige evidência completa da oferta original (oferta_id, reservado_em, expira_em),
    -- vínculo explícito à oferta/prazo, comprovante não vazio e data do pagamento.
    if r.oferta_id is null
       or r.reservado_em is null
       or v_expira_em is null
       or r.reservado_em >= v_expira_em then
      raise exception 'EVIDENCIA_INSUFICIENTE';
    end if;

    if p_pago_em is null then
      raise exception 'EVIDENCIA_INSUFICIENTE';
    end if;

    if v_comp_norm is null or length(v_comp_norm) < 6 or length(v_comp_norm) > 120
       or v_comp_norm !~ '^[A-Z0-9._:/-]+$' then
      raise exception 'EVIDENCIA_INSUFICIENTE';
    end if;

    if p_oferta_id is null and p_esperado_prazo is null then
      raise exception 'EVIDENCIA_INSUFICIENTE';
    end if;
    if p_oferta_id is not null and r.oferta_id is distinct from p_oferta_id then
      raise exception 'EVIDENCIA_INSUFICIENTE';
    end if;

    -- Pagamento deve ter ocorrido estritamente dentro da janela [reservado_em, expira_em] da oferta
    if p_pago_em < r.reservado_em or p_pago_em > v_expira_em then
      raise exception 'PAGAMENTO_FORA_DA_JANELA';
    end if;

    -- Impede reuso de comprovante entre interessados ou ofertas diferentes
    if exists (select 1 from private.comprovantes_reserva27 where comprovante_ref = v_comp_norm)
       or exists (select 1 from private.fila27 where comprovante_ref = v_comp_norm) then
      raise exception 'COMPROVANTE_JA_UTILIZADO';
    end if;

    if r.escolhido is not null then
      perform private.exigir_formato27(r.escolhido,r.contato);
      if r.modalidade = 'turma-serie' and exists (
        select 1 from private.fila27 f
        where f.escolhido = r.escolhido
          and f.id <> r.id
          and private.situacao27(f) in ('confirmado', 'reserva')
          and coalesce(f.serie_chave, nullif(private.normalizar_serie27(f.contato->>'serie'), '')) is distinct from r_serie
      ) then
        raise exception 'SERIE_INCOMPATIVEL';
      end if;

      -- Nunca faz overbooking (> 5 alunos). Em vez de lançar exceção (que desfazeria o log),
      -- registra conferência humana em private.log27 e retorna ok=false / LOTADA_PAGAMENTO_TARDIO.
      if (select count(*) from private.fila27 f
          where f.escolhido = r.escolhido
            and f.id <> r.id
            and private.situacao27(f) in ('confirmado', 'reserva')) >= 5 then
        v_versao_final := r.versao;
        insert into private.log27 (id, professor, evento, turno, prazo, detalhes)
        values (
          p_id, auth.uid(), 'confirmar_tardio_lotada', r.escolhido, v_expira_em,
          jsonb_build_object(
            'acao_key', v_acao_key,
            'oferta_id', r.oferta_id,
            'reservado_em', r.reservado_em,
            'expira_em', v_expira_em,
            'pago_em', p_pago_em,
            'comprovante_ref', v_comp_norm,
            'motivo', motivo_limpo,
            'necessita_conferencia_humana', true,
            'resultado', 'LOTADA_PAGAMENTO_TARDIO'
          )
        );

        select to_jsonb(f) || jsonb_build_object('estado', private.situacao27(f))
        into v_registro_json
        from private.fila27 f
        where f.id = p_id;

        v_resultado := jsonb_build_object(
          'ok', false,
          'erro', 'LOTADA_PAGAMENTO_TARDIO',
          'codigo', 'LOTADA_PAGAMENTO_TARDIO',
          'requerConferenciaHumana', true,
          'replay', false,
          'acaoKey', v_acao_key,
          'versaoFinal', v_versao_final,
          'registro', v_registro_json
        );

        insert into private.acoes_painel27 (
          acao_key, fila_id, acao, payload_hash, versao_esperada, versao_final, resultado_json, autor_id
        ) values (
          v_acao_key, p_id, p_acao, v_payload_hash, p_versao_esperada, v_versao_final, v_resultado, auth.uid()
        );
        return v_resultado;
      end if;
    end if;

    -- Registra comprovante com unicidade estrita antes de confirmar
    insert into private.comprovantes_reserva27 (
      comprovante_ref, fila_id, oferta_id, pago_em, autor_id, motivo
    ) values (
      v_comp_norm, p_id, r.oferta_id, p_pago_em, auth.uid(), motivo_limpo
    );

    v_versao_final := r.versao + 1;
    update private.fila27
    set estado = 'confirmado',
        pago_em_comprovado = p_pago_em,
        comprovante_ref = v_comp_norm,
        motivo_acao = motivo_limpo,
        versao = v_versao_final
    where id = p_id;

    insert into private.log27 (id, professor, evento, turno, prazo, detalhes)
    values (
      p_id, auth.uid(), 'confirmar_tardio', r.escolhido, v_expira_em,
      jsonb_build_object(
        'acao_key', v_acao_key,
        'oferta_id', r.oferta_id,
        'reservado_em', r.reservado_em,
        'expira_em', v_expira_em,
        'pago_em', p_pago_em,
        'comprovante_ref', v_comp_norm,
        'motivo', motivo_limpo
      )
    );

    select to_jsonb(f) || jsonb_build_object('estado', private.situacao27(f))
    into v_registro_json
    from private.fila27 f
    where f.id = p_id;

    v_resultado := jsonb_build_object(
      'ok', true,
      'replay', false,
      'acaoKey', v_acao_key,
      'versaoFinal', v_versao_final,
      'registro', v_registro_json
    );

  elsif p_acao = 'renovar_expirada' then
    if s <> 'expirada' then
      raise exception 'ESTADO_INVALIDO';
    end if;
    if r.escolhido is not null then
      perform private.exigir_formato27(r.escolhido,r.contato);
      if r.modalidade = 'turma-serie' then
        if r_serie is null then
          raise exception 'SERIE_INCOMPATIVEL';
        end if;
        if exists (
          select 1 from private.fila27 f
          where f.escolhido = r.escolhido
            and f.id <> r.id
            and private.situacao27(f) in ('confirmado', 'reserva')
            and coalesce(f.serie_chave, nullif(private.normalizar_serie27(f.contato->>'serie'), '')) is distinct from r_serie
        ) then
          raise exception 'SERIE_INCOMPATIVEL';
        end if;
        -- Expiração é diferente de pagamento tempestivo comprovado: qualquer interessado elegível
        -- aguardando na fila compatível impede renovação automática da reserva expirada.
        if exists (
          select 1 from private.fila27 f
          where r.escolhido = any(f.turnos) and f.contato->>'formato' in ('qualquer',private.formato27(r.escolhido))
            and f.id <> r.id
            and private.situacao27(f) in ('novo', 'atendimento')
            and coalesce(f.serie_chave, nullif(private.normalizar_serie27(f.contato->>'serie'), '')) = r_serie
        ) then
          raise exception 'FILA';
        end if;
      else
        if exists (
          select 1 from private.fila27 f
          where r.escolhido = any(f.turnos) and f.contato->>'formato' in ('qualquer',private.formato27(r.escolhido))
            and f.id <> r.id
            and private.situacao27(f) in ('novo', 'atendimento')
        ) then
          raise exception 'FILA';
        end if;
      end if;
      if (select count(*) from private.fila27 f
          where f.escolhido = r.escolhido
            and f.id <> r.id
            and private.situacao27(f) in ('confirmado', 'reserva')) >= 5 then
        raise exception 'LOTADA';
      end if;
    end if;

    agora := clock_timestamp();
    r.oferta_id := gen_random_uuid();
    r.reservado_em := agora;
    r.prazo := agora + interval '48 hours';
    r.expira_em := r.prazo;
    v_versao_final := r.versao + 1;

    update private.fila27
    set estado = 'reserva',
        oferta_id = r.oferta_id,
        reservado_em = r.reservado_em,
        prazo = r.prazo,
        expira_em = r.expira_em,
        motivo_acao = motivo_limpo,
        versao = v_versao_final
    where id = p_id;

    insert into private.log27 (id, professor, evento, turno, prazo, detalhes)
    values (
      p_id, auth.uid(), 'renovar_expirada', r.escolhido, r.prazo,
      jsonb_build_object(
        'acao_key', v_acao_key,
        'oferta_id', r.oferta_id,
        'reservado_em', r.reservado_em,
        'expira_em', r.expira_em,
        'motivo', motivo_limpo
      )
    );

    select to_jsonb(f) || jsonb_build_object('estado', private.situacao27(f))
    into v_registro_json
    from private.fila27 f
    where f.id = p_id;

    v_resultado := jsonb_build_object(
      'ok', true,
      'replay', false,
      'acaoKey', v_acao_key,
      'versaoFinal', v_versao_final,
      'registro', v_registro_json
    );

  elsif p_acao = 'remover_turno' then
    if s not in ('novo', 'atendimento') or p_turno is null or not p_turno = any(r.turnos) then
      raise exception 'TURNO_INVALIDO';
    end if;
    novos_turnos := array_remove(r.turnos, p_turno);
    if cardinality(novos_turnos) = 0 then
      raise exception 'TURNO_INVALIDO';
    end if;

    v_versao_final := r.versao + 1;
    update private.fila27
    set turnos = novos_turnos,
        motivo_acao = motivo_limpo,
        versao = v_versao_final
    where id = p_id;

    insert into private.log27 (id, professor, evento, turno, detalhes)
    values (
      p_id, auth.uid(), 'remover_turno', p_turno,
      jsonb_build_object('acao_key', v_acao_key, 'motivo', motivo_limpo, 'turnos_restantes', novos_turnos)
    );

    select to_jsonb(f) || jsonb_build_object('estado', private.situacao27(f))
    into v_registro_json
    from private.fila27 f
    where f.id = p_id;

    v_resultado := jsonb_build_object(
      'ok', true,
      'replay', false,
      'acaoKey', v_acao_key,
      'versaoFinal', v_versao_final,
      'registro', v_registro_json
    );
  end if;

  insert into private.acoes_painel27 (
    acao_key, fila_id, acao, payload_hash, versao_esperada, versao_final, resultado_json, autor_id
  ) values (
    v_acao_key, p_id, p_acao, v_payload_hash, p_versao_esperada, v_versao_final, v_resultado, auth.uid()
  );

  return v_resultado;
exception
  when unique_violation then
    -- Proteção final contra corrida improvável em chaves únicas
    if exists (select 1 from private.comprovantes_reserva27 where comprovante_ref = v_comp_norm) then
      raise exception 'COMPROVANTE_JA_UTILIZADO';
    end if;
    if exists (select 1 from private.acoes_painel27 where acao_key = v_acao_key) then
      raise exception 'ACAO_KEY_DIVERGENTE';
    end if;
    raise;
end
$$;
create or replace function public.propor_matricula27(p_id uuid,p_dados jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 f private.fila27; m private.matricula_link27; a public.alunos;
 inicio date; proxima date; email text; total integer; documento text;
begin
 if not coalesce(private.is_professor(),false) then raise exception 'ACESSO_NEGADO' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(26012027);
 select * into strict f from private.fila27 where id=p_id for update;
 select * into m from private.matricula_link27 where oferta=f.oferta_id;
 if found then
  if p_dados is not null then raise exception 'JA_EXISTE'; end if;
  return jsonb_build_object('estado',m.situacao,'prazo',f.prazo,'aluno',m.aluno,'total',m.total,
    'chave',case when f.estado='reserva' and f.prazo>clock_timestamp() then m.chave end);
 end if;
 if p_dados is null then return null; end if;
 inicio:=(p_dados->>'inicio')::date; proxima:=(p_dados->>'proxima')::date;
 email:=lower(trim(p_dados->>'email')); total:=(p_dados->>'total')::integer; documento:=p_dados->>'termo';
 if not coalesce(f.modalidade in ('individual','turma-ifmg','turma-enem','turma-serie')
    and p_dados->>'modalidade'=f.modalidade and (p_dados->>'versao')::int=f.versao
    and inicio between '2027-01-01' and '2027-12-31' and extract(month from inicio)<>7
    and (p_dados->>'renovacao' is null or extract(month from inicio) not in (6,12))
    and inicio>=(now() at time zone 'America/Sao_Paulo')::date
    and proxima between inicio+26 and inicio+case when extract(month from inicio)=6 then 68 else 38 end
    and char_length(documento) between 500 and 16000 and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    and char_length(email)<=254 and total between 500 and 1000000,false) then raise exception 'REVISAR_PROPOSTA'; end if;
 select * into strict a from public.alunos where user_id=(p_dados->>'aluno')::uuid and ativo for update;
 if exists(select from private.planos_pix where aluno_id=a.user_id)
  or exists(select from public.mensalidades where aluno_id=a.user_id and competencia is not null and acesso_ate>now() and cancelada_em is null and estornado_em is null)
  or exists(select from private.matricula_link27 x join private.fila27 y on y.oferta_id=x.oferta
    where x.aluno=a.user_id and ((y.estado='reserva' and y.prazo>clock_timestamp()) or
     (y.estado='confirmado' and x.situacao='paga' and x.proxima+3>current_date)))
  then raise exception 'ALUNO_COM_PLANO'; end if;
 if f.estado in ('novo','atendimento') then
  perform public.painel27(p_id,'reserva',p_dados->>'turno');
  select * into strict f from private.fila27 where id=p_id;
 end if;
 if f.estado<>'reserva' or f.oferta_id is null or f.prazo is null or f.prazo<=clock_timestamp()
  or f.escolhido is distinct from (p_dados->>'turno') then raise exception 'RESERVA_INVALIDA'; end if;
 if f.escolhido is not null then
  perform private.exigir_formato27(f.escolhido,f.contato);
  if p_dados->>'formato' is distinct from private.formato27(f.escolhido) then raise exception 'ATUALIZE_FORMATO'; end if;
 end if;
 insert into private.matricula_link27(oferta,pedido,professor,aluno,destinatario,inicio,proxima,total,termo,modalidade,renovacao,calendario)
 values(f.oferta_id,p_id,auth.uid(),a.user_id,email,inicio,proxima,total,documento,f.modalidade,(p_dados->>'renovacao')::int,p_dados->'calendario') returning * into m;
 return jsonb_build_object('chave',m.chave,'prazo',f.prazo,'estado',m.situacao);
end $$;
commit;
