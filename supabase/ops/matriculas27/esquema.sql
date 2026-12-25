-- Instalação separada após a 0033. Não executado pelo deploy do site.
-- Não substitui políticas de leitura nem habilita cobrança.
begin;
set local lock_timeout='3s';
create table private.propostas27(
 oferta uuid primary key, pedido uuid references private.fila27 not null,
 aluno uuid references public.alunos not null, token_hash text unique not null,
 documento jsonb not null, criado timestamptz default clock_timestamp());
create table private.aceites27(
 oferta uuid primary key references private.propostas27,
 documento jsonb not null, dados_restritos jsonb not null);
create table private.recebimentos27(
 liquidacao text primary key, oferta uuid references private.aceites27 not null,
 evento jsonb not null, resultado jsonb not null);
create table private.vinculos27(
 oferta uuid primary key references private.propostas27,
 pedido uuid unique references private.fila27, aluno uuid references public.alunos,
 inicio date not null, proxima date not null, ativo boolean not null default true);
do $$ declare t text; begin
 foreach t in array array['propostas27','aceites27','recebimentos27','vinculos27'] loop
 execute format('alter table private.%I enable row level security',t);
 execute format('alter table private.%I force row level security',t);
 execute format('revoke all on private.%I from public,anon,authenticated',t);
 end loop;
end $$;
create table private.identidades27(
 pedido uuid primary key references private.fila27, aluno uuid references public.alunos not null,
 professor uuid references public.professores not null, criado timestamptz default clock_timestamp());
create table private.pix27(
 oferta uuid primary key references private.aceites27, cliente text, pagamento text unique,
 estado text not null default 'pendente', inicio timestamptz default clock_timestamp(),
 estorno timestamptz);
create table private.destinos27(oferta uuid references private.vinculos27, material uuid,primary key(oferta,material));
do $$ declare t text; begin
 foreach t in array array['identidades27','pix27','destinos27'] loop
 execute format('alter table private.%I enable row level security',t);
 execute format('alter table private.%I force row level security',t);
 execute format('revoke all on private.%I from public,anon,authenticated',t);
 end loop;
end $$;

create function private.direito27(material_id uuid default null) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(
  select from private.vinculos27 v
  join public.alunos a on a.user_id=v.aluno
  join private.fila27 f on f.id=v.pedido and f.oferta_id=v.oferta
  join private.pix27 pix on pix.oferta=v.oferta
  where v.aluno=auth.uid() and a.ativo and v.ativo and f.estado='confirmado'
  and pix.estado='pago' and pix.estorno is null
  and statement_timestamp() < ((v.proxima+3)::timestamp at time zone 'America/Sao_Paulo')
  and (case when material_id is null then f.modalidade='individual'
       else exists(select from private.destinos27 d where d.oferta=v.oferta and d.material=material_id) end)
 )
$$;
revoke all on function private.direito27(uuid) from public,anon;
grant execute on function private.direito27(uuid) to authenticated;
create table private.divulgacao27(
 oferta uuid references private.aceites27, autor uuid not null, opcoes text[] not null,
 texto text not null, instante timestamptz default clock_timestamp(), revogado boolean not null default false,
 primary key(oferta,revogado));
alter table private.divulgacao27 enable row level security;
alter table private.divulgacao27 force row level security;
revoke all on private.divulgacao27 from public,anon,authenticated;
commit;
