import test from 'node:test'
import assert from 'node:assert/strict'
import {cotar,resumo} from '../../scripts/campanhas/proposta27.mjs'
const d={modalidade:'individual',frequencia:1,inicio:'2027-02-01',horario:'Segunda às 14h'}
test('primeira mensalidade na matrícula sem cobrar fevereiro duas vezes',()=>{
 for(const [i,total] of [22000,40000,57000,72000,88000].entries()){
  const p=cotar({...d,frequencia:i+1})
  assert.equal(p.valores.total,total)
  assert.equal(p.proxima,'2027-03-01')
  assert.match(resumo(d,p),/02\/2027/)
 }
})
test('usa maior benefício após ajuste e não acumula indicação duplicada',()=>{
 const p=cotar({...d,modalidade:'turma-enem',valorAjustado:23000},{irmaos:3,indicadosPagos:[1,1],organizadosEmDia:[1,2,3,4]})
 assert.equal(p.valores.total,19550)
 assert.equal(p.valores.beneficio,'organizador')
 assert.equal(cotar(d,{irmaos:2}).valores.total,20900)
 assert.equal(cotar({...d,valorAjustado:""},{irmaos:2}).valores.total,20900)
})
test('vencimento efetivo e recesso',()=>{
 assert.equal(cotar({...d,inicio:'2027-02-14'}).proxima,'2027-03-15')
 assert.equal(cotar({...d,inicio:'2027-06-01'}).nominal,'2027-08-01')
 assert.equal(cotar({...d,inicio:'2027-03-21'}).proxima,'2027-04-22')
 for(const inicio of ['2027-07-01','2027-02-30','2026-01-01'])assert.throws(()=>cotar({...d,inicio}))
 assert.throws(()=>cotar({...d,valorAjustado:0}))
 assert.throws(()=>cotar({...d,modalidade:'avulsa'}))
})
