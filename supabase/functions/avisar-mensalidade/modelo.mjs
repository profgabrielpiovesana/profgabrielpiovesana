import { matchesInvoice } from '../_shared/asaas-portal.mjs';

const modelos = new Map([[-5,'mensalidade_cinco_dias'],[0,'mensalidade_hoje'],[3,'mensalidade_bloqueada']]);

export function aviso(fatura, pagamento) {
  const name = modelos.get(fatura.dia);
  const cadastro = !fatura.asaas_cliente_id && !fatura.asaas_payment_id &&
    /^https:\/\/profgabrielpiovesana\.github\.io\/profgabrielpiovesana\/pagar\.html#[a-f0-9-]{36}$/.test(fatura.fatura_url);
  if (!name || (!cadastro && (!pagamento || !matchesInvoice(pagamento, fatura) || pagamento.deleted ||
      !['PENDING','OVERDUE'].includes(pagamento.status) ||
      pagamento.dueDate !== fatura.vencimento || pagamento.invoiceUrl !== fatura.fatura_url ||
      !/^https:\/\/(www\.)?asaas\.com\/i\/[a-zA-Z0-9_-]+$/.test(fatura.fatura_url)))) return null;
  const textos = [
    new Date(fatura.competencia).toLocaleDateString('pt-BR',{month:'long',year:'numeric',timeZone:'UTC'}),
    fatura.vencimento.split('-').reverse().join('/'),
    (fatura.valor_centavos / 100).toFixed(2).replace('.',','),
    fatura.fatura_url,
  ];
  return {
    messaging_product:'whatsapp', to:'55' + fatura.whatsapp, type:'template',
    template:{ name, language:{code:'pt_BR'}, components:[
      {type:'body',parameters:textos.map(text => ({type:'text',text}))},
    ] },
  };
}
