export function montarGerador(client) {
  const el = id => document.getElementById(id);
  const card = el('future-generator'), modal = el('listas45'), form = el('pedido45');
  const aviso = el('aviso45'), submit = form.querySelector('button'), badge = card.querySelector('span:last-child');
  let sessao = 0, consulta = 0, timer, envio = false, ultimo;
  function fechar() {
    sessao++; consulta++; clearTimeout(timer);
    modal.close(); form.reset(); envio = false; ultimo = undefined;
    card.disabled = true; card.onclick = null; badge.textContent = 'Acesso adicional';
    el('historico45').replaceChildren(); aviso.textContent = ''; el('cota45').textContent = '';
  }
  async function baixar(item, btn) {
    const atual = sessao;
    btn.disabled = true;
    try {
      const { data, error } = await client.rpc('minhas_listas45', { p_id: item.id });
      if (error || !data?.pdf) throw Error();
      const bytes = Uint8Array.from(atob(data.pdf), c => c.charCodeAt(0));
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2,'0')).join('');
      if (digest !== data.sha) throw Error();
      if (sessao !== atual || !modal.open) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([bytes], {type:'application/pdf'}));
      link.download = 'Propriedades-' + item.id.slice(0,8) + '.pdf';
      link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch {
      if (sessao === atual) aviso.textContent = 'PDF indisponível. Confira seu acesso e tente novamente.';
    } finally { btn.disabled = false; }
  }
  async function atualizar() {
    const seq = ++consulta;
    clearTimeout(timer);
    try {
      const { data, error } = await client.rpc('minhas_listas45');
      if (seq !== consulta) return;
      if (error) throw error;
      if (!data) return fechar();
      const { limite, usadas, itens } = data;
      const ocupado = itens.some(x => ['pendente','executando'].includes(x.estado));
      badge.textContent = ocupado ? 'Gerando PDF…' : 'Abrir gerador ↗';
      card.disabled = false;
      card.onclick = () => { modal.showModal(); atualizar(); };
      el('cota45').textContent = (limite === 3 ? 'Cortesia' : 'Pago') + ' · ' + usadas + ' de ' + limite + ' listas hoje. Limite renovado à meia-noite de Brasília.';
      submit.disabled = envio || ocupado || usadas >= limite;
      submit.textContent = ocupado ? 'Gerando PDF…' : usadas >= limite ? 'Limite diário atingido' : 'Gerar PDF';
      el('historico45').replaceChildren(...itens.map(item => {
        const linha = document.createElement('div');
        const dia = new Date(item.data).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'});
        linha.textContent = dia + ' · ' + item.quantidade + (item.quantidade === 1 ? ' questão' : ' questões');
        if (item.estado === 'concluido') {
          const btn = document.createElement('button');
          btn.className = 'btn outline'; btn.textContent = 'Baixar PDF';
          btn.onclick = () => baixar(item, btn); linha.append(btn);
        } else linha.append(item.estado === 'falhou' ? ' · Falhou, sem consumir cota' : ' · Preparando…');
        return linha;
      }));
      if (ocupado && modal.open) timer = setTimeout(atualizar, 3500);
    } catch {
      if (seq !== consulta) return;
      submit.disabled = true;
      aviso.textContent = 'Falha ao consultar. Feche e abra o gerador para tentar novamente.';
      if (!modal.open) { card.disabled = false; badge.textContent = 'Consultar acesso'; card.onclick = atualizar; }
    }
  }
  form.onsubmit = async e => {
    e.preventDefault();
    if (envio || submit.disabled) return;
    const atual = sessao;
    envio = true; submit.disabled = true; aviso.textContent = '';
    const n = Number(form.elements.quantidade.value), repetir = form.elements.repetir.checked;
    if (!ultimo || ultimo.p_quantidade !== n || ultimo.p_repetir !== repetir)
      ultimo = {p_chave:crypto.randomUUID(),p_quantidade:n,p_repetir:repetir};
    try {
      const { data, error } = await client.rpc('gerar_lista45', ultimo);
      if (sessao !== atual) return;
      if (error || !data) throw Error();
      ultimo = undefined;
      if (data.erro) aviso.textContent = ({
        ESTOQUE:'Restam ' + data.restam + ' questões inéditas neste gerador. Reduza a quantidade ou permita repetição.',
        AGUARDE:'Aguarde o PDF em andamento.', COTA_DIARIA:'Limite diário atingido.',
        TENTATIVAS:'Limite de tentativas atingido nas últimas 24 horas.'
      })[data.erro] || 'Não foi possível criar a lista.';
    } catch {
      if (sessao === atual) aviso.textContent = 'Não consegui confirmar o pedido. Confira as listas recentes antes de tentar novamente.';
    } finally {
      if (sessao === atual) { envio = false; await atualizar(); }
    }
  };
  modal.onclose = () => clearTimeout(timer);
  return { fechar, abrirAluno() { fechar(); void atualizar(); } };
}
