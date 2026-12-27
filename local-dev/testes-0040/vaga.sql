-- Inserido no caso de matrícula real da suíte 0036 após o estorno da adesão.
  update public.mensalidades set estornado_em=estornado_em where id=v_fatura;
  if not exists (
    select from private.matricula_link27 m join private.fila27 f on f.id=m.pedido
    where m.fatura=v_fatura and m.situacao='estornada' and f.estado='desistiu'
      and (select count(*) from private.log27 l where l.id=f.id
           and l.detalhes->>'origem'='estorno_integral')=1
  ) then raise exception 'Estorno não liberou a vaga exatamente uma vez'; end if;
