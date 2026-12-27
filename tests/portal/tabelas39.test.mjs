import test from 'node:test'
import assert from 'node:assert/strict'
import {referencia,cotacao39} from '../../scripts/portal/tabelas39.mjs'
import {calcular} from '../../scripts/campanhas/proposta27.mjs'

test('Tabela de partida reproduz as mensalidades da campanha vigente',()=>{
  for(const plano of ['i1','i2','i3','i4','i5','enem','serie','ifmg']){
    const freq=Number(plano.slice(1))
    for(const ajuste of [null,33001]){
      const atual=calcular({modalidade:freq?'individual':'turma-'+plano,frequencia:freq,valorAjustado:ajuste,
        indicadosPagos:[1],organizadosEmDia:[1,2,3,4],irmaos:2})
      assert.equal(cotacao39(referencia,plano,{ajuste,indicacoes:1,organizados:4,irmaos:2}).total,atual.total)
    }
  }
})
test('Nova tabela aplica o maior benefício, teto, ajuste, reserva e avulsa',()=>{
  const r={...referencia,indicacao:12,teto:30,julho:25,enem:31000}
  const dados={ajuste:30000,indicacoes:4,irmaos:3,organizados:4}
  assert.deepEqual(cotacao39(r,'enem',dados),{base:30000,percentual:30,total:21000,reserva:7750})
  assert.equal(cotacao39(r,'avulsa',{indicacoes:4}).total,6000)
  assert.equal(cotacao39(r,'i1',{organizados:4}).percentual,0)
  assert.equal(referencia.enem,25000)
})
