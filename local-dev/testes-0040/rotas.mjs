// Exercita o handler verdadeiro em Node 24 com transporte e cliente local, sem rede.
import {stripTypeScriptTypes} from 'node:module';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import * as shared from '../../supabase/functions/_shared/asaas-portal.mjs';
const handler = readFileSync(new URL('../../supabase/functions/faturar-mensalidade/index.ts',import.meta.url),'utf8');
const code = stripTypeScriptTypes(handler.replace(/^import .*$/gm,''));
let serve;
const id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const row = {id,aluno_id:id,asaas_payment_id:'pay_1',asaas_cliente_id:'cus_1',valor_centavos:12000,
  pago_em:'original',estornado_em:null,devolvido_centavos:0};
const payment = {id:'pay_1',customer:'cus_1',externalReference:id,value:120,
  billingType:'PIX',status:'RECEIVED',refunds:[{status:'DONE',value:10}]};
const db = {
  auth:{getUser:async()=>({data:{user:{id}}})},
  rpc:async name=>{assert.equal(name,'consumir_consulta_pix');return {data:row};},
  from(table) {
    let match=true, patch;
    return {
      select(){return this;},update(v){patch=v;return this;},
      eq(k,v){match &&= row[k]===v;return this;},
      is(k,v){return this.eq(k,v);},
      not(k,_,v){match &&= row[k]!==v;return this;},
      lt(k,v){match &&= row[k]<v;return this;},
      maybeSingle(){assert.equal(table,'professores');return {data:{user_id:id}};},
      then(resolve){assert.equal(table,'mensalidades');if(match && patch) Object.assign(row,patch);resolve({data:match?[row]:[]});}
    };
  }
};
const bindings={...shared,createClient:()=>db,asaasRequest:async path=>{
  assert.equal(path,'/payments/pay_1');return payment;
},Deno:{env:{get:()=>''},serve:fn=>{serve=fn;}}};
new Function(...Object.keys(bindings),code)(...Object.values(bindings));
for(const manual of [true,false]) {
  Object.assign(row,{pago_em:'original',estornado_em:null,devolvido_centavos:0});
  const run=async()=>{
    const r=await serve(new Request('http://localhost/',{method:'POST',
      headers:manual?{authorization:'Bearer ficticio'}:{'x-consulta-pix':id},
      body:JSON.stringify({acao:'sincronizar',aluno_id:id})}));
    assert.equal(r.status,200);
  };
  payment.status='RECEIVED';
  await run();await run();
  assert.equal(row.devolvido_centavos,1000);
  assert.equal(row.pago_em,'original');
  payment.status='REFUNDED';
  await run();
  assert.ok(row.estornado_em);
  assert.equal(row.devolvido_centavos,12000);
}
console.log('Conciliação manual e por ticket OK');
const issuer=readFileSync(new URL('../../supabase/functions/_shared/emitir.ts',import.meta.url),'utf8');
const compiled=stripTypeScriptTypes(issuer.replace(/^import .*$/gm,'').replace('export async','async'));
const saved={...row,competencia:'2025-01-01',vencimento:'2025-01-03',emissao_iniciada_em:null};
let sent;
const issue=new Function('payloadEmissao','asaasRequest','asaasId','matchesInvoice',compiled+'\nreturn issue;')(
  shared.payloadEmissao,async(path,payload)=>{
    assert.equal(path,'/payments');
    sent=payload.dueDate;
    return {...payment,status:'PENDING',dueDate:sent,invoiceUrl:'https://sandbox.asaas.com/i/ficticio'};
  },shared.asaasId,shared.matchesInvoice);
const mock={
  rpc:async(name,{fatura})=>{assert.equal(name,'vencimento_emissao40');assert.equal(fatura,id);return {data:'2099-01-05'};},
  from:()=>({
    update(p){Object.assign(saved,p);return this;},eq(){return this;},is(){return this;},select(){return this;},maybeSingle(){return {data:{id}};}
  })
};
await issue(mock,saved);
assert.equal(sent,'2099-01-05');
assert.equal(saved.vencimento,sent);
assert.equal(saved.vencimento_anterior41,'2025-01-03');
console.log('Data útil calculada antes do POST e persistida OK');
