begin;
alter table private.planos_pix alter column cliente drop not null;
alter table public.mensalidades alter column asaas_cliente_id drop not null;
create table private.links_pix (
  fatura uuid primary key references public.mensalidades on delete cascade,
  token uuid unique not null default gen_random_uuid()
);
alter table private.links_pix enable row level security;
revoke all on private.links_pix from public,anon,authenticated;
alter table private.planos_pix add column cadastro_iniciado timestamptz;
create or replace function public.salvar_plano_base(p_aluno uuid, p_dados jsonb default null) returns jsonb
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
      values(p_aluno,mes,(p_dados->>'dia')::integer,v,coalesce(p.cliente,nullif(p_dados->>'cliente','')))
      on conflict(aluno_id) do update set dia=excluded.dia,valor=excluded.valor,cliente=excluded.cliente,ativo=true;
    insert into public.responsaveis_financeiros(aluno_id,nome,email)
      values(p_aluno,coalesce(nullif(btrim(p_dados->>'nome'),''),(select nome from public.alunos where user_id=p_aluno)),nullif(btrim(p_dados->>'email'),''))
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
      'vencimento',f.vencimento,'link',case when f.pago_em is null and f.estornado_em is null then f.fatura_url end,'estado',case when f.estornado_em is not null then 'Estornada'
      when f.pago_em is not null then 'Paga' when f.fatura_url is not null then 'Em aberto'
      else 'Em emissão ou conciliação' end) order by f.competencia desc),'[]')
      from public.mensalidades f where f.aluno_id=t.aluno_id))
    from private.planos_pix t join public.responsaveis_financeiros r using(aluno_id) where t.aluno_id=p_aluno);
end $$;
create or replace function private.reservar_pix(hoje date) returns void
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
      if f is not null then
        insert into private.fila_pix(fatura) values(f);
        if p.cliente is null then
          insert into private.links_pix(fatura) values(f);
          update public.mensalidades set fatura_url='https://profgabrielpiovesana.github.io/profgabrielpiovesana/pagar.html#'||l.token
          from private.links_pix l where l.fatura=f and id=f;
        end if;
      end if;
    end loop;
  end loop;
end $$;
create or replace view private.avisos_elegiveis as
select m.*, p.whatsapp, (now() at time zone 'America/Sao_Paulo')::date-m.vencimento as dia
from public.mensalidades m join private.planos_pix p using(aluno_id)
join public.alunos a on a.user_id=m.aluno_id
where a.ativo and a.cobranca_automatica and p.ativo and p.whatsapp is not null
  and m.pago_em is null and m.estornado_em is null and m.fatura_url is not null
  and (m.asaas_payment_id is not null or m.asaas_cliente_id is null)
  and (now() at time zone 'America/Sao_Paulo')::date-m.vencimento in (-5,0,3)
  and (m.vencimento >= (now() at time zone 'America/Sao_Paulo')::date or not exists (
    select from public.mensalidades x where x.aluno_id=m.aluno_id and x.pago_em is not null
      and x.estornado_em is null and x.acesso_ate>now()));

create function public.adesao_pix(p_token uuid, p_acao text default 'ler', p_cliente text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  f public.mensalidades;
  p private.planos_pix;
  aluno uuid;
  criar boolean := false;
begin
  select m.aluno_id into aluno from private.links_pix l join public.mensalidades m on m.id=l.fatura
    where l.token=p_token;
  if aluno is null then return null; end if;
  perform from public.alunos where user_id=aluno and ativo and cobranca_automatica for update;
  if not found then return null; end if;
  select * into p from private.planos_pix where aluno_id=aluno and ativo for update;
  if not found then return null; end if;
  select m.* into f from private.links_pix l join public.mensalidades m on m.id=l.fatura
    where l.token=p_token and m.estornado_em is null for update of m;
  if not found or f.acesso_ate<=now() then return null; end if;
  if f.pago_em is not null then return jsonb_build_object('paga',true); end if;
  if p_acao='reservar' and p.cliente is null and (p.cadastro_iniciado is null or p.cadastro_iniciado < now() - interval '10 minutes') then
    update private.planos_pix set cadastro_iniciado=now() where aluno_id=aluno;
    criar:=true;
  elsif p_acao='vincular' and p.cliente is null and p.cadastro_iniciado is not null
    and p_cliente ~ '^cus_[a-zA-Z0-9_]{1,96}$' then
    update private.planos_pix set cliente=p_cliente where aluno_id=aluno;
    update public.mensalidades set asaas_cliente_id=p_cliente,fatura_url=null
      where aluno_id=aluno and asaas_cliente_id is null and pago_em is null and estornado_em is null;
    select * into f from public.mensalidades where id=f.id;
  end if;
  return to_jsonb(f)||jsonb_build_object('criar',criar);
end $$;
revoke all on function public.adesao_pix(uuid,text,text) from public,anon,authenticated;
grant execute on function public.adesao_pix(uuid,text,text) to service_role;
commit;
