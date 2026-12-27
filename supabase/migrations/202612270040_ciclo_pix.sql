begin;
set local lock_timeout='4s';
alter table public.mensalidades add column if not exists devolvido_centavos integer not null default 0 check(devolvido_centavos>=0);
grant select(devolvido_centavos) on public.mensalidades to authenticated;

-- A agenda contratual explícita continua prevalecendo no gatilho agenda_link27.
create or replace function private.util40(d date, aluno uuid) returns date
language sql stable security definer set search_path='' as $$
 select private.proximo_dia_util_ind36(d,coalesce(b.uf,'MG'),coalesce(b.municipio,'congonhas'))
 from (select 1) x left join private.planos_base_beneficios36 b on b.aluno_id=aluno
$$;
revoke all on function private.util40(date,uuid) from public,anon,authenticated;

create or replace function private.acertar_ciclo40() returns trigger
language plpgsql security definer set search_path='' as $$
declare seguinte date;
begin
 if exists(select from private.planos_pix p where p.aluno_id=new.aluno_id) then
   new.vencimento:=private.util40(new.vencimento,new.aluno_id);
   seguinte:=(new.acesso_ate at time zone 'America/Sao_Paulo')::date-3;
   new.acesso_ate:=(private.util40(seguinte,new.aluno_id)+3)::timestamp at time zone 'America/Sao_Paulo';
 end if;
 return new;
end $$;
revoke all on function private.acertar_ciclo40() from public,anon,authenticated;
drop trigger if exists acertar_ciclo40 on public.mensalidades;
create trigger acertar_ciclo40 before insert on public.mensalidades for each row
 when(new.competencia is not null and new.descricao_avulsa is null) execute function private.acertar_ciclo40();

create or replace function private.acesso_por_pagamento()
returns table (habilitada boolean, acesso_ate timestamptz, acesso_valido boolean)
language sql stable security definer set search_path = '' as $$
  select a.cobranca_automatica, prazo.limite,
    a.ativo and (not a.cobranca_automatica or coalesce(prazo.limite > statement_timestamp(), false))
  from public.alunos a
  left join private.planos_pix p on p.aluno_id = a.user_id and a.cobranca_automatica
  left join public.mensalidades inicial on inicial.aluno_id = p.aluno_id and inicial.competencia = p.inicio
  cross join lateral (
    select greatest(
      (select max(case when p.aluno_id is not null and f.competencia is not null then
          (private.util40((f.acesso_ate at time zone 'America/Sao_Paulo')::date-3,a.user_id)+3)::timestamp at time zone 'America/Sao_Paulo'
          else f.acesso_ate end) from public.mensalidades f
       where a.cobranca_automatica and f.aluno_id = a.user_id
         and f.pago_em is not null and f.estornado_em is null),
      case when inicial.estornado_em is null then
        (private.util40(coalesce(inicial.vencimento, private.vencimento_pix(p.inicio, p.dia)),a.user_id) + 3)::timestamp
          at time zone 'America/Sao_Paulo'
      end
    ) as limite
  ) prazo
  where a.user_id = (select auth.uid());
$$;

create or replace function private.recebimento_matricula27() returns trigger language plpgsql security definer set search_path='' as $$
declare m private.matricula_link27; f private.fila27;
begin
 if not exists(select from private.matricula_link27 where fatura=new.id) then return new; end if;
 perform pg_advisory_xact_lock(26012027);
 select * into strict m from private.matricula_link27 where fatura=new.id for update;
 select * into strict f from private.fila27 where id=m.pedido for update;
 if new.estornado_em is not null or new.cancelada_em is not null then
  if new.estornado_em is not null and f.oferta_id=m.oferta and f.estado in ('confirmado','reserva') then
   update private.fila27 set estado='desistiu',versao=versao+1 where id=m.pedido;
   insert into private.log27(id,professor,evento,turno,prazo,detalhes)
    values(m.pedido,m.professor,'desistiu',f.escolhido,f.prazo,jsonb_build_object('origem','estorno_integral','oferta_id',m.oferta));
  end if;
  -- O plano também pode ser manual ou pertencer a outra contratação.
  if new.estornado_em is not null and m.situacao='paga' and m.renovacao is not null then
   perform 1 from private.planos_pix p join private.planos_base_beneficios36 b using(aluno_id)
    where p.aluno_id=m.aluno and b.matricula_oferta_id=m.oferta
      and p.cliente=new.asaas_cliente_id and p.inicio=date_trunc('month',m.proxima)::date
    for update of p;
   if found then
    -- Não apagar histórico nem ajustes de um ciclo com cobrança em circulação.
    if exists(select from public.mensalidades r where r.aluno_id=m.aluno
      and r.competencia>=date_trunc('month',m.proxima)::date and r.descricao_avulsa is null
      and r.estornado_em is null and r.cancelada_em is null) then
     update private.planos_pix set ativo=false where aluno_id=m.aluno;
    else
     delete from private.planos_pix where aluno_id=m.aluno;
    end if;
   end if;
  end if;
  update private.matricula_link27 set situacao='estornada' where oferta=m.oferta;
 elsif new.pago_em is not null and m.situacao='aguardando' then
  if f.oferta_id=m.oferta and f.estado='reserva' and new.pago_em between m.aceito and f.prazo
    and clock_timestamp()<f.prazo and new.asaas_payment_id is not null and new.valor_centavos=m.total
    and new.aluno_id=m.aluno and new.pedido_avulso=m.oferta and exists(select from public.alunos where user_id=m.aluno and ativo) then
   if m.renovacao is not null and new.asaas_cliente_id is not null then
    insert into private.planos_pix(aluno_id,inicio,dia,valor,cliente)
    values(m.aluno,date_trunc('month',m.proxima)::date,extract(day from m.inicio)::int,m.renovacao,new.asaas_cliente_id)
    on conflict(aluno_id) do nothing;
    if found then
     insert into public.responsaveis_financeiros(aluno_id,nome) select user_id,nome from public.alunos where user_id=m.aluno on conflict do nothing;
     update public.alunos set cobranca_automatica=true where user_id=m.aluno;
    end if;
   end if;
   update private.matricula_link27 set situacao='paga' where oferta=m.oferta;
   update private.fila27 set estado='confirmado',versao=versao+1 where id=m.pedido;
   insert into private.log27(id,professor,evento,turno,prazo,detalhes)
    values(m.pedido,m.professor,'confirmado',f.escolhido,f.prazo,jsonb_build_object('origem','pix','oferta_id',m.oferta));
  else
   update private.matricula_link27 set situacao='revisar' where oferta=m.oferta;
  end if;
 end if;
 return new;
end $$;
create or replace function public.painel_pix(p_aluno uuid,p_dados jsonb default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  plano jsonb;
  prazo date;
begin
  if not private.is_professor() then raise exception 'forbidden' using errcode='42501'; end if;
  perform from public.alunos where user_id=p_aluno for update;
  if not found then raise exception 'aluno_invalido'; end if;
  if p_dados->>'acao'='acesso' then
    case p_dados->>'modo'
      when 'automatico' then delete from private.liberacoes where aluno_id=p_aluno;
      when 'data','livre' then
        if p_dados->>'modo'='data' then
          prazo:=(p_dados->>'ate')::date;
          if prazo is null or not isfinite(prazo) or prazo<(now() at time zone 'America/Sao_Paulo')::date then
            raise exception 'prazo_invalido';
          end if;
        end if;
        insert into private.liberacoes values(p_aluno,prazo)
          on conflict(aluno_id) do update set ate=excluded.ate;
      else raise exception 'modo_invalido';
    end case;
    plano:=public.plano_pix(p_aluno);
  else
    plano:=public.plano_pix(p_aluno,p_dados);
  end if;
  return jsonb_build_object('plano',plano - 'faturas',
    'liberacao',(select jsonb_build_object('ate',ate) from private.liberacoes where aluno_id=p_aluno
      and (ate is null or ate>=(now() at time zone 'America/Sao_Paulo')::date)),
    'faturas',(select coalesce(jsonb_agg(jsonb_build_object(
      'descricao',descricao_avulsa,'id',id,'mes',competencia,'valor',valor_centavos,'vencimento',vencimento,
      'link',case when coalesce(pago_em,estornado_em,cancelada_em) is null then fatura_url end,
      'estado',case when estornado_em is not null then 'Estornada' when devolvido_centavos>0 then 'Estorno parcial de R$ '||translate(to_char(devolvido_centavos/100.0,'FM999,999,990.00'),',.','.,') when pago_em is not null then 'Paga'
        when cancelada_em is not null then 'Cancelada' when fatura_url is not null then 'Em aberto'
        else 'Em emissão' end) order by competencia desc),'[]')
      from public.mensalidades where aluno_id=p_aluno));
end $$;
create or replace function private.direito_link27()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with ultima as (
    select m.*, a.ativo, a.cobranca_automatica, f.estado, f.oferta_id
    from private.matricula_link27 m
    join public.alunos a on a.user_id = m.aluno
    join private.fila27 f on f.id = m.pedido
    where m.aluno = auth.uid() and m.aceito is not null
    order by m.aceito desc
    limit 1
  ), direito as (
    select u.*,
      case when extract(month from u.inicio) = 6
           then timestamptz '2027-07-01 00:00:00-03'
           else (private.util40(u.proxima,u.aluno) + 3)::timestamp at time zone 'America/Sao_Paulo'
      end as limite,
      exists (
        select 1 from private.liberacoes l
        where l.aluno_id = u.aluno
          and (l.ate is null or l.ate >= (now() at time zone 'America/Sao_Paulo')::date)
      ) as manual,
      (
        select max(case when extract(month from b.competencia)=6 then b.acesso_ate
          else (private.util40((b.acesso_ate at time zone 'America/Sao_Paulo')::date-3,u.aluno)+3)::timestamp
          at time zone 'America/Sao_Paulo' end)
        from public.mensalidades b
        where b.aluno_id = u.aluno
          and b.competencia > date_trunc('month', u.inicio)::date
          and b.pago_em is not null
          and b.estornado_em is null
          and b.cancelada_em is null
      ) as pago_ate,
      (
        select max(r.preserva_acesso_ate)
        from private.reservas_julho36 r
        join public.mensalidades rf on rf.id = r.fatura_id
        where r.aluno_id = u.aluno
          and r.status = 'paga'
          and rf.pago_em is not null
          and rf.estornado_em is null
          and rf.cancelada_em is null
          and r.preserva_acesso_ate > statement_timestamp()
      ) as reserva_ate
    from ultima u
  )
  select jsonb_build_object(
    'habilitada', true,
    'tem_faturas', true,
    'somente_enviados', modalidade <> 'individual',
    'acesso_ate', case when manual then null else greatest(limite, pago_ate, reserva_ate) end,
    'acesso_valido', coalesce(
      ativo and (
        manual or (
          situacao = 'paga'
          and estado = 'confirmado'
          and oferta_id = oferta
          and greatest(limite, pago_ate, reserva_ate) > statement_timestamp()
        )
      ),
      false
    )
  )
  from direito
$$;

-- Consultas agendadas também reconciliam estornos após o pagamento.
create or replace function public.consumir_consulta_pix(ticket uuid) returns jsonb
language sql security definer set search_path='' as $$
  with item as (
    delete from private.consultas_pix where chave=ticket and criada>now()-interval '10 minutes' returning fatura
  )
  select to_jsonb(m) from public.mensalidades m join item on m.id=item.fatura
    where m.estornado_em is null and m.asaas_payment_id is not null
$$;
revoke all on function public.consumir_consulta_pix(uuid) from public,anon,authenticated;
grant execute on function public.consumir_consulta_pix(uuid) to service_role;

-- Calculado antes do POST para que o Pix e o portal usem a mesma data.
create or replace function public.vencimento_emissao40(fatura uuid) returns date
language sql stable security definer set search_path='' as $$
 select private.util40((statement_timestamp() at time zone 'America/Sao_Paulo')::date,m.aluno_id)
 from public.mensalidades m where m.id=fatura and m.competencia is not null
 and m.descricao_avulsa is null and m.cancelada_em is null and m.estornado_em is null
$$;
revoke all on function public.vencimento_emissao40(uuid) from public,anon,authenticated;
grant execute on function public.vencimento_emissao40(uuid) to service_role;
commit;
