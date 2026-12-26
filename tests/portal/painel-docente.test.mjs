import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from '../../scripts/portal/painel-docente.mjs';

test('painel soma apenas cobranças pagas com vencimento no mês, incluindo Pix avulso',()=>{
  const invoices=['Paga','Paga','Estornada','Cancelada','Em emissão'].map(estado=>({estado,vencimento:'2027-02-02',valor:1060}));
  invoices.push({estado:'Paga',vencimento:'2026-02-15',valor:9999});
  assert.deepEqual(summarize(invoices,'2027-02-01'),{paid:2120,open:0,late:0});
});
test('painel separa títulos em aberto e vencidos sem contar o dia de vencimento como atraso',()=>{
  const invoices=['2026-12-31','2027-01-01','2027-01-02'].map(vencimento=>({estado:'Em aberto',vencimento}));
  assert.deepEqual(summarize(invoices,'2027-01-01'),{paid:0,open:3,late:1});
});
