import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {cotar, resumo} from '../../scripts/campanhas/proposta27.mjs'
import {termo} from '../../scripts/campanhas/termo27.mjs'
import {
  CalendarioFeriados,
  calcularVencimentoEfetivo,
  calcularDataNominalCompetencia,
} from '../../scripts/campanhas/calendario27.mjs'

const pgsock = process.argv[2]
if (!pgsock) {
  console.error('Uso: node integracao_formulario_pg.mjs <PGSOCK>')
  process.exit(1)
}

function psql(sql) {
  return execFileSync(
    'psql',
    ['-X', '-h', pgsock, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-tAq'],
    {input: sql, encoding: 'utf8'}
  ).trim()
}

function moeda(n) {
  return (n / 100).toLocaleString('pt-BR', {style: 'currency', currency: 'BRL'})
}

function agenda(inicio) {
  const cal = new CalendarioFeriados({autoCarregarNacionais: true})
  const datas = {}
  for (let i = 1; i <= 13; i++) {
    const d = calcularDataNominalCompetencia(i === 13 ? 2028 : 2027, i === 13 ? 1 : i, +inicio.slice(-2))
    datas[d.slice(0, 7)] = calcularVencimentoEfetivo(d, cal).vencimentoEfetivo
  }
  return datas
}

// 1) Monta proposta real com proposta27.mjs + termo27.mjs + calendario27.mjs
//    Individual 2x/semana (tabela > 24000), renovação negociada 24000 (abaixo da tabela), sem desconto
const entrada = {
  modalidade: 'individual',
  frequencia: 2,
  inicio: '2027-02-10',
  horario: 'Quarta e Sexta 15h',
  valorAjustado: '',
}
const plano = cotar(entrada, {})
const resumoTexto = resumo(entrada, plano)
assert.ok(plano.valores.tabela > 24000, `Tabela individual 2x deve ser > 24000 (obtido ${plano.valores.tabela})`)
assert.equal(plano.valores.total, plano.valores.tabela, 'Total inicial sem desconto deve igualar tabela')

const profId = '00000000-0000-0000-0000-000000000001'
const alunoId = '99000000-0000-0000-0000-000000000001'
const email = 'integ-form-27@local.invalid'
const nome = 'Integracao Formulario 27'
const valorRenovacao = 24000
const descontoLiquidoEmRenovacao = Boolean(
  valorRenovacao && valorRenovacao < plano.valores.tabela && plano.valores.percentual > 0
)
const renovacaoTexto =
  'Renovação mensal via Pix de ' +
  moeda(valorRenovacao) +
  ' até junho de 2027, sujeita aos ajustes e descontos combinados.'
const textoTermo = [termo.versao, resumoTexto, '', renovacaoTexto, termo.texto].join('\n\n')

// Payload EXATO que liberar27.mjs envia a public.propor_matricula27
const calendario = {
  ...agenda(entrada.inicio),
  _beneficios36: {
    valor_tabela_centavos: plano.valores.tabela,
    valor_renovacao_centavos: valorRenovacao,
    valor_bruto_centavos: valorRenovacao ?? plano.valores.base,
    ajuste_manual_centavos: plano.valores.base !== plano.valores.tabela ? plano.valores.base : null,
    percentual_aplicado: plano.valores.percentual,
    desconto_liquido_em_renovacao: descontoLiquidoEmRenovacao,
    renovacao_bruta_confirmada: Boolean(valorRenovacao && plano.valores.percentual === 0),
    recesso_julho: true,
    turma_id: null,
    indicador_aluno_id: null,
    organizador_aluno_id: null,
    irmaos_ids: [],
  },
}

// 2) Executa fluxo completo no PG 16.16 real:
//    inscrever27 -> propor_matricula27 -> matricula27 (aceite) -> pagamento 1ª mensalidade -> reservar_pix('2027-03-06')
const payloadJson = JSON.stringify({
  aluno: alunoId,
  email,
  modalidade: 'individual',
  turno: null,
  inicio: entrada.inicio,
  proxima: plano.proxima,
  total: plano.valores.total,
  termo: textoTermo,
  renovacao: valorRenovacao,
  calendario,
})

const resultadoJson = psql(`
with setup as (
  select set_config('request.jwt.claim.sub', '${profId}', true)
)
select 1 from setup;

insert into auth.users (id, email)
values ('${alunoId}', '${email}')
on conflict (id) do nothing;

insert into public.alunos (user_id, nome, email, ativo, cobranca_automatica)
values ('${alunoId}', '${nome}', '${email}', true, false)
on conflict (user_id) do nothing;

do $$
declare
  v_fila_id uuid;
  v_fila_ver integer;
  v_dados jsonb := $JSON$${payloadJson}$JSON$::jsonb;
  v_prop jsonb;
  v_chave uuid;
  v_mat_read jsonb;
  v_fatura uuid;
  v_aceito timestamptz;
begin
  perform set_config('request.jwt.claim.sub', '${profId}', true);

  perform public.inscrever27(jsonb_build_object(
    'modalidade', 'individual',
    'nome', '${nome}',
    'whatsapp', '31999999901',
    'serie', '3o EM',
    'disciplina', 'matematica',
    'formatoPreferido', 'online',
    'ehMenor', false,
    'turmasInteresseIds', '[]'::jsonb
  ));

  select id, versao into strict v_fila_id, v_fila_ver
  from private.fila27
  where contato->>'whatsapp' = '31999999901'
  order by criado desc
  limit 1;

  v_dados := jsonb_set(v_dados, '{versao}', to_jsonb(v_fila_ver), true);

  v_prop := public.propor_matricula27(v_fila_id, v_dados);
  v_chave := (v_prop->>'chave')::uuid;

  v_mat_read := public.matricula27(v_chave, '${email}');
  perform public.matricula27(v_chave, '${email}', '${nome}', v_mat_read->>'hash');

  select fatura, aceito into strict v_fatura, v_aceito
  from private.matricula_link27
  where chave = v_chave;

  update public.mensalidades
  set asaas_cliente_id = 'cus_integ_form_27',
      asaas_payment_id = 'pay_integ_form_27_01',
      pago_em = v_aceito + interval '1 second'
  where id = v_fatura;

  perform private.reservar_pix(date '2027-03-06');
end $$;

select jsonb_build_object(
  'contrato', (
    select jsonb_build_object('situacao', situacao, 'renovacao', renovacao)
    from private.matricula_link27
    where aluno = '${alunoId}'
    order by criado desc
    limit 1
  ),
  'plano_pix', (
    select jsonb_build_object('valor', valor, 'ativo', ativo)
    from private.planos_pix
    where aluno_id = '${alunoId}'
  ),
  'plano_base', (
    select jsonb_build_object(
      'valor_bruto_centavos', valor_bruto_centavos,
      'base_confiavel', base_confiavel,
      'origem_base', origem_base,
      'recesso_julho', recesso_julho
    )
    from private.planos_base_beneficios36
    where aluno_id = '${alunoId}'
  ),
  'mensalidade', (
    select jsonb_build_object('id', id, 'valor_centavos', valor_centavos)
    from public.mensalidades
    where aluno_id = '${alunoId}'
      and competencia = date '2027-03-01'
      and descricao_avulsa is null
  ),
  'fila_pix_count', (
    select count(*)
    from private.fila_pix fp
    join public.mensalidades m on m.id = fp.fatura
    where m.aluno_id = '${alunoId}'
      and m.competencia = date '2027-03-01'
      and m.descricao_avulsa is null
  )
)::text;
`)

const res = JSON.parse(resultadoJson.split('\n').filter(Boolean).pop())

// 3) Verifica contrato, plano, mensalidade e fila_pix
assert.deepEqual(res.contrato, {situacao: 'paga', renovacao: 24000}, 'Contrato inválido')
assert.deepEqual(res.plano_pix, {valor: 24000, ativo: true}, 'Plano Pix inválido')
assert.equal(res.plano_base.valor_bruto_centavos, 24000, 'valor_bruto_centavos deve ser 24000')
assert.equal(res.plano_base.base_confiavel, true, 'base_confiavel deve ser true')
assert.equal(res.plano_base.recesso_julho, true, 'recesso_julho deve ser true')
assert.equal(res.mensalidade.valor_centavos, 24000, 'Mensalidade de março deve ser 24000')
assert.equal(res.fila_pix_count, 1, 'Deve haver exatamente 1 registro em private.fila_pix para a fatura')

// 4) Verifica extrato do aluno sob SET LOCAL ROLE authenticated (zero PII de terceiros)
const extratoJson = psql(`
begin;
select set_config('request.jwt.claim.sub', '${alunoId}', true);
set local role authenticated;
select public.meu_extrato_beneficios()::text;
commit;
`)

const extratoLinha = extratoJson.split('\n').filter(Boolean).pop()
const extrato = JSON.parse(extratoLinha)
const compMar = (extrato.competencias || []).find(c => c.competencia === '2027-03')
assert.ok(compMar, 'Extrato deve conter competência 2027-03')
assert.equal(compMar.totalCentavos, 24000, 'Extrato 2027-03 totalCentavos deve ser 24000')
assert.equal(compMar.statusCompetencia, 'congelada_pix', 'Extrato 2027-03 statusCompetencia deve ser congelada_pix')
assert.ok(!extratoJson.includes('@local.invalid'), 'Extrato não deve vazar e-mails/PII')

console.log('OK: integracao_formulario_pg (proposta27 + termo27 + calendario27 + liberar27 payload -> PG 16.16) passou.')
