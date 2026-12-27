begin;
set local lock_timeout = '4s';

-- A consulta não aceita identificador de aluno, chave do convite ou e-mail.
create or replace function public.minha_matricula38()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  titular uuid := auth.uid();
  atual private.matricula_link27;
  confirmado boolean;
  acesso boolean;
begin
  if titular is null or private.is_professor() or not exists (
    select from public.alunos a where a.user_id = titular and a.ativo
  ) then
    raise exception 'Acesso indisponível' using errcode='42501';
  end if;
  select * into atual from private.matricula_link27 m
    where m.aluno = titular and m.aceito is not null
    order by m.aceito desc, m.criado desc, m.oferta limit 1;

  if not found then return jsonb_build_object('estado','sem_aceite'); end if;
  select exists(select from private.fila27 f where f.id=atual.pedido
    and f.oferta_id=atual.oferta and f.estado='confirmado') into confirmado;
  acesso := coalesce((private.direito_link27()->>'acesso_valido')::boolean,false);
  return jsonb_build_object(
    'estado', case
      when atual.situacao='estornada' then 'estornada'
      when atual.situacao='revisar' then 'revisar'
      when atual.situacao='aguardando' and exists(select from private.fila27 f
        where f.id=atual.pedido and f.oferta_id=atual.oferta and f.estado='reserva'
          and f.prazo>=statement_timestamp()) then 'aguardando'
      when not confirmado then 'encerrada'
      when atual.situacao='paga' and acesso then 'ativa'
      else 'restrita' end,
    'modalidade',atual.modalidade,'inicio',atual.inicio,
    'primeira',atual.total,'renovacao',atual.renovacao,
    'aceite',atual.aceito,'termo',atual.termo
  );
end $$;
revoke all on function public.minha_matricula38() from public,anon,service_role;
grant execute on function public.minha_matricula38() to authenticated;
notify pgrst,'reload schema';
commit;
