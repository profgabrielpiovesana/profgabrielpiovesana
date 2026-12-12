begin;
alter table private.planos_pix add column whatsapp text check (whatsapp ~ '^[1-9][0-9]9[0-9]{8}$');
alter function public.plano_pix(uuid,jsonb) rename to salvar_plano_base;
revoke all on function public.salvar_plano_base(uuid,jsonb) from public,anon,authenticated;
create function public.plano_pix(p_aluno uuid,p_dados jsonb default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare resultado jsonb;
begin
  resultado := public.salvar_plano_base(p_aluno,p_dados);
  if p_dados->>'acao'='salvar' and p_dados ? 'whatsapp' then
    update private.planos_pix set whatsapp=p_dados->>'whatsapp' where aluno_id=p_aluno;
    resultado := public.salvar_plano_base(p_aluno,null);
  end if;
  return resultado;
end $$;
revoke all on function public.plano_pix(uuid,jsonb) from public,anon;
grant execute on function public.plano_pix(uuid,jsonb) to authenticated;

create table private.avisos (
  fatura uuid references public.mensalidades on delete cascade,
  dia integer check(dia in (-5,0,3)),
  chave uuid unique default gen_random_uuid(),
  criado timestamptz default now(),
  estado text default 'fila',
  primary key(fatura,dia)
);
alter table private.avisos enable row level security;
revoke all on private.avisos from public,anon,authenticated;

create view private.avisos_elegiveis as
select m.*, p.whatsapp, (now() at time zone 'America/Sao_Paulo')::date-m.vencimento as dia
from public.mensalidades m join private.planos_pix p using(aluno_id)
join public.alunos a on a.user_id=m.aluno_id
where a.ativo and a.cobranca_automatica and p.ativo and p.whatsapp is not null
  and m.pago_em is null and m.estornado_em is null and m.fatura_url is not null
  and m.asaas_payment_id is not null
  and (now() at time zone 'America/Sao_Paulo')::date-m.vencimento in (-5,0,3)
  and (m.vencimento >= (now() at time zone 'America/Sao_Paulo')::date or not exists (
    select from public.mensalidades x where x.aluno_id=m.aluno_id and x.pago_em is not null
      and x.estornado_em is null and x.acesso_ate>now()));
revoke all on private.avisos_elegiveis from public,anon,authenticated;

create function public.reservar_aviso(ticket uuid) returns jsonb language sql security definer set search_path='' as $$
  update private.avisos q set estado='processando' from private.avisos_elegiveis e
  where q.fatura=e.id and q.dia=e.dia and q.chave=ticket and q.estado='fila'
    and q.criado>now()-interval '10 minutes' returning to_jsonb(e);
$$;
create function public.finalizar_aviso(ticket uuid,resultado text) returns void language sql security definer set search_path='' as $$
  update private.avisos set estado=resultado where chave=ticket and estado='processando';
$$;
revoke all on function public.reservar_aviso(uuid),public.finalizar_aviso(uuid,text) from public,anon,authenticated;
grant execute on function public.reservar_aviso(uuid),public.finalizar_aviso(uuid,text) to service_role;
commit;
