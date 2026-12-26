import test from 'node:test';
import assert from 'node:assert/strict';
import {gravarSemana,lerSemana} from '../../scripts/campanhas/semana.mjs';
test('grade semanal cabe no limite da fila até com os sete dias completos',()=>{
  const nota='á'.repeat(140);
  const texto=gravarSemana(Array(7).fill('1'.repeat(32)),nota);
  assert.equal(texto.length,200);
  const {linhas,nota:volta}=lerSemana(texto);
  assert.equal(volta,nota);
  assert.equal(linhas.length,7);
  assert.equal(linhas[6],'Domingo · 06:00–22:00');
});
test('intervalos contíguos são agrupados sem preencher lacunas',()=>{
  const grade=Array(7).fill('0'.repeat(32));
  grade[1]='0'.repeat(16)+'1101'+'0'.repeat(12);
  assert.deepEqual(lerSemana(gravarSemana(grade,'')),{linhas:['Terça · 14:00–15:00, 15:30–16:00'],nota:''});
});
test('aceita disponibilidade em branco e preserva texto livre legado',()=>{
  for(const nota of ['','A combinar','S1: incompleto']){
    const texto=gravarSemana(Array(7).fill('0'.repeat(32)),nota);
    assert.equal(texto,nota);
    assert.deepEqual(lerSemana(texto),{linhas:[],nota});
  }
});
