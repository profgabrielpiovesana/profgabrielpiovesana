-- Tabelas internas de orçamento. Nunca substituem o contrato de uma matrícula.
create table if not exists private.tabelas39 (
 ano integer not null check (ano between 2028 and 2100),
 versao integer not null check (versao > 0),
 regras jsonb not null,
 autor uuid not null,
 criado timestamptz not null default clock_timestamp(),
 primary key (ano,versao)
);
alter table private.tabelas39 enable row level security;
alter table private.tabelas39 force row level security;
revoke all on private.tabelas39 from public,anon,authenticated;

create or replace function public.tabela_comercial39(p_ano int, p_versao int default null, p_regras jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 atual integer;
 chave text;
 valor integer;
 limites jsonb := '{"avulsa":[500,1000000],"i1":[500,1000000],"i2":[500,1000000],"i3":[500,1000000],"i4":[500,1000000],"i5":[500,1000000],"serie":[500,1000000],"enem":[500,1000000],"ifmg":[500,1000000],"indicacao":[0,99],"teto":[0,99],"irmaos2":[0,99],"irmaos3":[0,99],"org2":[0,99],"org3":[0,99],"org4":[0,99],"minimo":[1,100],"maximo":[1,100],"prazo":[1,720],"julho":[0,100],"tolerancia":[0,30],"antecedencia":[0,28]}';
begin
 if auth.uid() is null or not coalesce(private.is_professor(),false) then
   raise exception 'ACESSO_NEGADO' using errcode='42501';
 end if;
 if p_ano is null or p_ano not between 2028 and 2100 then raise exception 'ANO_INVALIDO'; end if;
 if p_regras is not null then
   perform pg_advisory_xact_lock(390027,p_ano);
   select coalesce(max(versao),0) into atual from private.tabelas39 where ano=p_ano;
   if atual is distinct from p_versao then raise exception 'VERSAO_DESATUALIZADA'; end if;
   if jsonb_typeof(p_regras)<>'object' then raise exception 'REGRA_INVALIDA'; end if;
   for chave in select jsonb_object_keys(limites) loop
     if jsonb_typeof(p_regras->chave) is distinct from 'number'
        or (p_regras->>chave) !~ '^[0-9]{1,7}$' then raise exception 'REGRA_INVALIDA %',chave; end if;
     valor := (p_regras->>chave)::int;
     if valor not between (limites->chave->>0)::int and (limites->chave->>1)::int then
       raise exception 'REGRA_INVALIDA %',chave;
     end if;
   end loop;
   if p_regras - array(select jsonb_object_keys(limites)) <> '{}'::jsonb
      or p_regras->'minimo' > p_regras->'maximo'
      or p_regras->'indicacao' > p_regras->'teto'
      or p_regras->'irmaos2' > p_regras->'irmaos3'
      or p_regras->'org2' > p_regras->'org3' or p_regras->'org3' > p_regras->'org4'
   then raise exception 'REGRAS_INCONSISTENTES'; end if;
   insert into private.tabelas39(ano,versao,regras,autor) values(p_ano,atual+1,p_regras,auth.uid());
 end if;
 return coalesce((select jsonb_agg(jsonb_build_object('versao',versao,'regras',regras,'criado',criado) order by versao desc)
 from private.tabelas39 where ano=p_ano),'[]'::jsonb);
end$$;
revoke all on function public.tabela_comercial39(int,int,jsonb) from public,anon,authenticated;
grant execute on function public.tabela_comercial39(int,int,jsonb) to authenticated;
