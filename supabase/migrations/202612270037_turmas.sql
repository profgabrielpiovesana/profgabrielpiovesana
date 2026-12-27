begin;
set local lock_timeout='4s';

-- Organização docente. Não cria matrícula financeira, conta ou direito de biblioteca.
create table if not exists private.turmas37 (
 id uuid primary key default gen_random_uuid(),
 nome text not null check(length(btrim(nome)) between 1 and 80),
 modalidade text not null check(modalidade in ('turma-serie','turma-ifmg','turma-enem')),
 turno text not null check(turno in ('manha','tarde','indefinido')),
 formato text not null check(formato in ('online','presencial','indefinido')),
 capacidade int not null check(capacidade between 3 and 5),
 versao bigint not null default 1,
 encerrada_em timestamptz
);
create unique index if not exists turmas37_nome on private.turmas37(lower(btrim(nome))) where encerrada_em is null;
create table if not exists private.integrantes37 (
 turma uuid not null references private.turmas37,
 aluno uuid not null references public.alunos(user_id) on delete cascade,
 entrada timestamptz not null default clock_timestamp(),
 saida timestamptz,
 autor uuid not null,
 primary key(turma,aluno,entrada)
);
create unique index if not exists integrantes37_ativos on private.integrantes37(turma,aluno) where saida is null;
-- Um PDF por edição. A lista de destinatários não depende da composição futura.
-- A entrega não comprova leitura. A cobertura de questões aguarda mapeamento.
create table if not exists private.entregas37 (
 material uuid primary key,
 turma uuid not null references private.turmas37,
 versao bigint not null,
 titulo text not null,
 caminho text not null unique,
 autor uuid not null,
 criado timestamptz not null default clock_timestamp()
);
create table if not exists private.destinos37 (
 material uuid references private.entregas37,
 aluno uuid not null references public.alunos(user_id) on delete cascade,
 cobertura_pendente boolean not null default true,
 primary key(material,aluno)
);
create index if not exists destinos37_aluno on private.destinos37(aluno);
create index if not exists entregas37_turma on private.entregas37(turma,criado);
alter table private.turmas37 enable row level security;
alter table private.integrantes37 enable row level security;
alter table private.entregas37 enable row level security;
alter table private.destinos37 enable row level security;
alter table private.turmas37 force row level security;
alter table private.integrantes37 force row level security;
alter table private.entregas37 force row level security;
alter table private.destinos37 force row level security;
revoke all on private.turmas37,private.integrantes37,private.entregas37,private.destinos37 from public,anon,authenticated,service_role;

create or replace function public.turmas37(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 t private.turmas37;
 d private.turmas37;
 aluno_id uuid;
 ativos uuid[];
 pdf uuid;
begin
 if not private.is_professor() or auth.uid() is null then
   raise exception 'Acesso docente necessário' using errcode='42501';
 end if;
 if acao='listar' then
   return coalesce((select jsonb_agg(to_jsonb(g)||jsonb_build_object(
     'alunos',array(select i.aluno from private.integrantes37 i where i.turma=g.id and i.saida is null order by i.aluno),
     'envios',coalesce((select jsonb_agg(jsonb_build_object('id',e.material,'titulo',e.titulo,'data',e.criado,
       'alunos',array(select x.aluno from private.destinos37 x where x.material=e.material))
       order by e.criado desc) from private.entregas37 e where e.turma=g.id),'[]'::jsonb)
   ) order by g.encerrada_em nulls first,g.nome) from private.turmas37 g),'[]'::jsonb);
 end if;

 -- A mesma barreira serializa alteração, transferência e publicação do lote.
 perform pg_advisory_xact_lock(37012027);
 if acao='criar' then
   insert into private.turmas37(nome,modalidade,turno,formato,capacidade)
   values(btrim(dados->>'nome'),dados->>'modalidade',dados->>'turno',dados->>'formato',(dados->>'capacidade')::int)
   returning id into pdf;
   return to_jsonb(pdf);
 end if;
 select * into t from private.turmas37 where id=(dados->>'id')::uuid for update;
 if not found or t.encerrada_em is not null or t.versao is distinct from (dados->>'versao')::bigint then
   raise exception 'Turma alterada ou encerrada. Atualize antes de continuar.';
 end if;
 if acao='publicar' then
   perform 1 from public.alunos a join private.integrantes37 i on i.aluno=a.user_id
     where i.turma=t.id and i.saida is null order by a.user_id for share of a;
   ativos:=array(select i.aluno from private.integrantes37 i join public.alunos a on a.user_id=i.aluno
     where i.turma=t.id and i.saida is null and a.ativo order by i.aluno);
   if cardinality(ativos)=0 or ativos is distinct from array(
     select x::uuid from jsonb_array_elements_text(dados->'alunos') x order by x::uuid
   ) then raise exception 'Destinatários alterados. Confira a turma novamente.'; end if;
   pdf:=public.save_material(null,(dados->'metadata')||'{"publico":"individual","publicado":true}'::jsonb,ativos);
   insert into private.entregas37(material,turma,versao,titulo,caminho,autor)
     select id,t.id,t.versao,titulo,object_path,auth.uid() from public.materiais_privados where id=pdf;
   insert into private.destinos37 select pdf,x,true from unnest(ativos) x;
   return to_jsonb(pdf);
 elsif acao='editar' then
   if (dados->>'capacidade')::int < (select count(*) from private.integrantes37 where turma=t.id and saida is null)
     then raise exception 'Capacidade menor que o número de integrantes.'; end if;
   update private.turmas37 set nome=btrim(dados->>'nome'),turno=dados->>'turno',
     formato=dados->>'formato',capacidade=(dados->>'capacidade')::int where id=t.id;
 elsif acao='encerrar' then
   update private.turmas37 set encerrada_em=clock_timestamp() where id=t.id;
   update private.integrantes37 set saida=clock_timestamp() where turma=t.id and saida is null;
 elsif acao in ('adicionar','remover','transferir') then
   aluno_id:=(dados->>'aluno')::uuid;
   if acao in ('remover','transferir') then
     update private.integrantes37 set saida=clock_timestamp() where turma=t.id and aluno=aluno_id and saida is null;
     if not found then raise exception 'Integrante não encontrado.'; end if;
   end if;
   if acao='transferir' then
     select * into d from private.turmas37 where id=(dados->>'destino')::uuid for update;
     if not found or d.id=t.id or d.encerrada_em is not null or d.modalidade<>t.modalidade
       or d.versao is distinct from (dados->>'destinoVersao')::bigint then raise exception 'Confira a turma de destino.'; end if;
     update private.turmas37 set versao=versao+1 where id=d.id;
   else d:=t; end if;
   if acao<>'remover' then
     perform 1 from public.alunos where user_id=aluno_id and ativo for share;
     if not found then raise exception 'Escolha um aluno ativo.'; end if;
     if exists(select from private.integrantes37 i join private.turmas37 g on g.id=i.turma
        where i.aluno=aluno_id and i.saida is null and g.modalidade=d.modalidade)
        then raise exception 'Aluno já vinculado nesta modalidade. Use Transferir.'; end if;
     if (select count(*) from private.integrantes37 where turma=d.id and saida is null)>=d.capacidade
       then raise exception 'Turma lotada.'; end if;
     insert into private.integrantes37(turma,aluno,autor) values(d.id,aluno_id,auth.uid());
   end if;
 else raise exception 'Operação inválida.'; end if;
 update private.turmas37 set versao=versao+1 where id=t.id;
 return to_jsonb(t.id);
end $$;
revoke all on function public.turmas37(text,jsonb) from public,anon,service_role;
grant execute on function public.turmas37(text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
