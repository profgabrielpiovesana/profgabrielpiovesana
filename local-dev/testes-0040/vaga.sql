-- Inserido no caso de matrícula real da suíte 0036 após o estorno da adesão.
  update public.mensalidades set estornado_em=estornado_em where id=v_fatura;
  if not exists (
    select from private.matricula_link27 m join private.fila27 f on f.id=m.pedido
    where m.fatura=v_fatura and m.situacao='estornada' and f.estado='desistiu'
      and (select count(*) from private.log27 l where l.id=f.id
           and l.detalhes->>'origem'='estorno_integral')=1
  ) then raise exception 'Estorno não liberou a vaga exatamente uma vez'; end if;
  if exists(select from private.planos_pix where aluno_id=v_mat_alu) then
    raise exception 'Plano residual após estorno da adesão';
  end if;
  -- Recontratação em subtransação isolada do restante do caso 2.
  begin
    perform public.inscrever27(jsonb_build_object(
      'modalidade','turma-enem','nome','Nova proposta','whatsapp','31999990400',
      'serie','3o EM','disciplina','matematica','formatoPreferido','online',
      'ehMenor',false,'turmasInteresseIds',jsonb_build_array('turma-enem-manha')));
    select id,versao into strict v_fila_id,v_fila_ver from private.fila27
      where contato->>'whatsapp'='31999990400';
    v_prop:=public.propor_matricula27(v_fila_id,jsonb_build_object(
      'modalidade','turma-enem','versao',v_fila_ver,'inicio','2027-02-10','proxima','2027-03-10',
      'email','c2-matalu@local.invalid','total',25000,'renovacao',25000,'termo',v_termo,
      'aluno',v_mat_alu,'turno','turma-enem-manha','formato','online','calendario','{}'::jsonb));
    assert v_prop->>'chave' is not null;
    raise sqlstate 'Z0040';
  exception when sqlstate 'Z0040' then null;
  end;
