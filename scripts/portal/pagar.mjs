const token = location.hash.slice(1);
const form = document.querySelector('form');
const estado = document.querySelector('#estado');
const dados = document.querySelector('#dados');
const botao = form.querySelector('button');
async function consultar(continuar) {
  botao.disabled = true;
  try {
    const config = await (await fetch('dados/portal-config.json')).json();
    const body = { token, continuar };
    if (continuar && !dados.hidden) {
      body.nome = form.elements.nome.value;
      body.cpf = form.elements.cpf.value.replace(/[.\s-]/g,'');
    }
    const response = await fetch(config.supabaseUrl + '/functions/v1/adesao-pix', {
      method:'POST', headers:{apikey:config.supabasePublishableKey,'Content-Type':'application/json'},
      body:JSON.stringify(body), redirect:'error',
    });
    if (response.status === 404) {
      form.hidden = true;
      estado.textContent = 'Link indisponível. Solicite um link atualizado ao professor.';
      return;
    }
    if (response.status === 400) {
      estado.textContent = 'Confira o nome e os 11 dígitos do CPF.';
      return;
    }
    if (!response.ok) throw new Error();
    const result = await response.json();
    if (result.paga) {
      form.hidden = true;
      estado.textContent = 'Pagamento recebido. Obrigado!';
      return;
    }
    if (result.link) {
      if (!/^https:\/\/((www|sandbox)\.)?asaas\.com\/i\/[\w-]+$/.test(result.link)) throw new Error();
      location.replace(result.link);
      return;
    }
    if (result.descricao) document.querySelector("h1").textContent = result.descricao;
    const valor = (result.valor/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
    document.querySelector('#resumo').textContent = valor + ' · Vencimento em ' + result.vencimento.split('-').reverse().join('/');
    dados.hidden = !result.cadastro;
    for (const field of dados.querySelectorAll('input')) field.disabled = dados.hidden;
    estado.textContent = '';
    form.hidden = false;
  } catch {
    estado.textContent = 'Não foi possível abrir a cobrança. Atualize a página em instantes ou fale com o professor.';
  } finally { botao.disabled = false; }
}
form.onsubmit = event => {
  event.preventDefault();
  estado.textContent = 'Consultando o Asaas…';
  void consultar(true);
};
void consultar(false);
