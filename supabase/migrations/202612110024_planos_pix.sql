begin;
set local lock_timeout = '3s';

create table private.planos_pix (
  aluno_id uuid primary key references public.alunos(user_id) on delete cascade,
  inicio date not null check (extract(day from inicio) = 1),
  dia integer not null check (dia between 1 and 31),
  valor integer not null check (valor between 500 and 1000000),
  cliente text not null check (cliente ~ '^cus_[a-zA-Z0-9_]{1,96}$'),
  ativo boolean not null default true
);
create table private.valores_pix (
  aluno_id uuid references private.planos_pix on delete cascade,
  mes date check (extract(day from mes) = 1),
  valor integer not null check (valor between 500 and 1000000),
  primary key (aluno_id, mes)
);
create table private.fila_pix (
  fatura uuid primary key references public.mensalidades on delete cascade,
  chave uuid not null default gen_random_uuid(),
  tentativa timestamptz
);
alter table private.planos_pix enable row level security;
alter table private.valores_pix enable row level security;
alter table private.fila_pix enable row level security;
revoke all on private.planos_pix, private.valores_pix, private.fila_pix from public, anon, authenticated;

create function private.vencimento_pix(mes date, dia integer) returns date
language sql immutable strict set search_path='' as $$
  select least(mes + (dia-1), (mes + interval '1 month' - interval '1 day')::date)
$$;

-- The same lock protects reservation and edits. A saved price never changes an existing invoice.
create function public.plano_pix(p_aluno uuid, p_dados jsonb default null) returns jsonb
language plpgsql security definer set search_path='' as $$
<<plano_pix>>
declare
  p private.planos_pix;
  acao text := p_dados->>'acao';
  mes date := (p_dados->>'mes')::date;
  v integer := (p_dados->>'valor')::integer;
begin
  if not private.is_professor() then raise exception 'forbidden' using errcode='42501'; end if;
  perform 1 from public.alunos where user_id=p_aluno for update;
  if not found then raise exception 'aluno_invalido'; end if;
  select * into p from private.planos_pix where aluno_id=p_aluno for update;
  if acao='salvar' then
    if p.inicio is not null and p.inicio is distinct from mes then raise exception 'inicio_fixo'; end if;
    insert into private.planos_pix(aluno_id,inicio,dia,valor,cliente)
      values(p_aluno,mes,(p_dados->>'dia')::integer,v,p_dados->>'cliente')
      on conflict(aluno_id) do update set dia=excluded.dia,valor=excluded.valor,cliente=excluded.cliente,ativo=true;
    insert into public.responsaveis_financeiros(aluno_id,nome,email)
      values(p_aluno,btrim(p_dados->>'nome'),nullif(btrim(p_dados->>'email'),''))
      on conflict(aluno_id) do update set nome=excluded.nome,email=excluded.email;
    if p.inicio is null and p_dados->>'primeiro_valor' is not null then
      if exists(select from public.mensalidades where aluno_id=p_aluno and competencia=mes) then
        raise exception 'mes_emitido';
      end if;
      insert into private.valores_pix values(p_aluno,mes,(p_dados->>'primeiro_valor')::integer);
    end if;
    update public.alunos set cobranca_automatica=true where user_id=p_aluno;
  elsif acao='pausar' then
    update private.planos_pix set ativo=false where aluno_id=p_aluno;
  elsif acao='ajustar' then
    if mes is null or p.inicio is null or mes < p.inicio then raise exception 'mes_invalido'; end if;
    if exists(select from public.mensalidades where aluno_id=p_aluno and competencia=mes) then
      raise exception 'mes_emitido';
    end if;
    if v is null then
      delete from private.valores_pix where aluno_id=p_aluno and private.valores_pix.mes=plano_pix.mes;
    else
      insert into private.valores_pix values(p_aluno,mes,v)
        on conflict on constraint valores_pix_pkey do update set valor=excluded.valor;
    end if;
  elsif p_dados is not null then raise exception 'acao_invalida';
  end if;
  return (select to_jsonb(t) || jsonb_build_object('nome',r.nome,'email',r.email,
    'ajustes',(select coalesce(jsonb_object_agg(x.mes,x.valor),'{}') from private.valores_pix x where x.aluno_id=t.aluno_id),
    'faturas',(select coalesce(jsonb_agg(jsonb_build_object('mes',f.competencia,'valor',f.valor_centavos,
      'vencimento',f.vencimento,'estado',case when f.estornado_em is not null then 'Estornada'
      when f.pago_em is not null then 'Paga' when f.fatura_url is not null then 'Em aberto'
      else 'Em emissão ou conciliação' end) order by f.competencia desc),'[]')
      from public.mensalidades f where f.aluno_id=t.aluno_id))
    from private.planos_pix t join public.responsaveis_financeiros r using(aluno_id) where t.aluno_id=p_aluno);
end $$;
revoke all on function public.plano_pix(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.plano_pix(uuid,jsonb) to authenticated;

-- Current and following calendar months include the January/December crossing.
create function private.reservar_pix(hoje date) returns void
language plpgsql security definer set search_path='' as $$
declare
  p private.planos_pix;
  m date;
  d date;
  f uuid;
begin
  for p in select t.* from private.planos_pix t join public.alunos a on a.user_id=t.aluno_id
    where t.ativo and a.ativo and a.cobranca_automatica order by t.aluno_id for update of a,t
  loop
    foreach m in array array[date_trunc('month',hoje)::date,(date_trunc('month',hoje)+interval '1 month')::date]
    loop
      d:=private.vencimento_pix(m,p.dia);
      if m<p.inicio or hoje<d-5 then continue; end if;
      insert into public.mensalidades(aluno_id,competencia,valor_centavos,vencimento,acesso_ate,asaas_cliente_id)
        values(p.aluno_id,m,coalesce((select x.valor from private.valores_pix x where x.aluno_id=p.aluno_id and x.mes=m),p.valor),
          d,(private.vencimento_pix((m+interval '1 month')::date,p.dia)+3)::timestamp at time zone 'America/Sao_Paulo',p.cliente)
        on conflict(aluno_id,competencia) do nothing returning id into f;
      if f is not null then insert into private.fila_pix(fatura) values(f); end if;
    end loop;
  end loop;
end $$;
revoke all on function private.reservar_pix(date) from public,anon,authenticated;

create function public.obter_emissao_pix(p_id uuid,p_chave uuid) returns jsonb
language sql security definer set search_path='' as $$
  with ticket as (
    update private.fila_pix set chave=gen_random_uuid()
    where fatura=p_id and chave=p_chave and tentativa>now()-interval '10 minutes' returning fatura
  )
  select to_jsonb(f) from ticket join public.mensalidades f on f.id=ticket.fatura
  join private.planos_pix t on t.aluno_id=f.aluno_id join public.alunos a on a.user_id=f.aluno_id
  where t.ativo and a.ativo and a.cobranca_automatica and f.fatura_url is null and f.estornado_em is null and f.pago_em is null;
$$;
revoke all on function public.obter_emissao_pix(uuid,uuid) from public,anon,authenticated;
grant execute on function public.obter_emissao_pix(uuid,uuid) to service_role;
commit;
