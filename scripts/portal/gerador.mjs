import { montarCorrecao } from './correcao49.mjs';
import { montarFiltros } from './filtros47.mjs?v=47.3';
const CHAVE_PREFIXO = 'portal-gp:gerador-chave:';
const CHAVE_TTL_MS = 10 * 60 * 1000;
const ERROS_DEFINITIVOS = new Set([
  'COTA_DIARIA',
  'ESTOQUE_BLOCOS',
  'ESTOQUE',
  'TENTATIVAS',
  'LIMITE_GLOBAL',
  'MANUTENCAO',
  'CHAVE_DIVERGENTE',
]);

export function montarGerador(client, opts = {}) {
  const storage = 'storage' in opts ? opts.storage : globalThis.sessionStorage;
  const pollMs = typeof opts.pollMs === 'number' && opts.pollMs > 0 ? opts.pollMs : 3500;
  const revokeMs = typeof opts.revokeMs === 'number' && opts.revokeMs >= 0 ? opts.revokeMs : 30000;
  const retryDelays = Array.isArray(opts.retryDelays) && opts.retryDelays.length
    ? opts.retryDelays
    : [4000, 8000, 15000, 15000];

  const el = id => document.getElementById(id);
  const card = el('future-generator');
  const modal = el('listas45');
  const historico = el('history-lists');
  function abrirPainel(apenasHistorico) {
    if (historico) {
      modal.classList.toggle('history-only', apenasHistorico);
      el('titulo45').textContent = apenasHistorico ? 'Histórico de listas' : 'Monte sua lista';
    }
    if (!modal.open) modal.showModal();
    modal.scrollTop = 0;
  }
  // O QR referencia apenas o pedido. A RPC decide se a sessão pode baixar.
  const qr = new URLSearchParams(globalThis.location?.search).get('lista');
  let destino = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(qr || '') ? qr.toLowerCase() : null;
  const correcao = montarCorrecao(client);
  const form = el('pedido45');
  const aviso = el('aviso45');
  const tentarBtn = el('tentar45');
  const estoque = el('estoque45');
  const submit = form.querySelector('button[type=submit]') || form.querySelector('button');
  const filtros = montarFiltros(client,form,submit);
  const badge = card.querySelector('span:last-child');

  let sessao = 0;
  let consulta = 0;
  let timer;
  let envio = false;
  let alunoAtual = null;
  let ultimo;
  let topoAtual = null;
  let ocupadoAtual = false;
  let falhasRede = 0;
  let erroDeConsulta = false;

  const chaveStorage = () => (alunoAtual ? CHAVE_PREFIXO + alunoAtual : null);

  function salvarPendente(pedido) {
    ultimo = pedido;
    const key = chaveStorage();
    if (!key || !storage) return;
    try {
      storage.setItem(key, JSON.stringify(pedido));
    } catch { /* sessionStorage opcional */ }
  }

  function limparPendente() {
    ultimo = undefined;
    const key = chaveStorage();
    if (!key || !storage) return;
    try {
      storage.removeItem(key);
    } catch { /* sessionStorage opcional */ }
  }

  function lerPendente() {
    const key = chaveStorage();
    if (!key || !storage) return undefined;
    try {
      const raw = storage.getItem(key);
      if (!raw) return undefined;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed.p_chave !== 'string' || typeof parsed.p_quantidade !== 'number'
        || typeof parsed.p_repetir !== 'boolean') {
        storage.removeItem(key);
        return undefined;
      }
      if (typeof parsed.criadoEm === 'number' && Date.now() - parsed.criadoEm > CHAVE_TTL_MS) {
        storage.removeItem(key);
        return undefined;
      }
      return parsed;
    } catch {
      return undefined;
    }
  }

  function limparInterface() {
    clearTimeout(timer);
    timer = undefined;
    if (modal.open) modal.close();
    form.reset();
    envio = false;
    topoAtual = null;
    ocupadoAtual = false;
    falhasRede = 0;
    erroDeConsulta = false;
    if (historico) {
      historico.hidden = true;
      historico.onclick = null;
      historico.querySelector('span:last-child').textContent = 'Consultar histórico';
    }
    card.disabled = true;
    card.onclick = null;
    badge.textContent = 'Acesso adicional';
    correcao.fechar();
    el('historico45').replaceChildren();
    aviso.textContent = '';
    el('cota45').textContent = '';
    if (tentarBtn) tentarBtn.hidden = true;
  }

  function revogarLocal() {
    filtros?.reset();
    sessao++;
    consulta++;
    limparPendente();
    limparInterface();
  }

  function fechar() {
    revogarLocal();
    alunoAtual = null;
  }

  async function baixar(item, btn) {
    const atual = sessao;
    btn.disabled = true;
    try {
      const { data, error } = await client.rpc('minhas_listas45', { p_id: item.id });
      if (sessao !== atual || !modal.open) return;
      if (error || !data?.pdf) throw Error();
      const bytes = Uint8Array.from(atob(data.pdf), c => c.charCodeAt(0));
      const digest = Array.from(
        new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
        n => n.toString(16).padStart(2, '0'),
      ).join('');
      if (digest !== data.sha) throw Error();
      if (sessao !== atual || !modal.open) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      link.download = 'Lista-GP-' + item.id.slice(0, 8) + '.pdf';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), revokeMs);
    } catch {
      if (sessao === atual) aviso.textContent = 'PDF indisponível. Confira seu acesso e tente novamente.';
    } finally {
      if (sessao === atual) btn.disabled = false;
    }
  }

  function mensagemErro(data) {
    return ({
      ESTOQUE_BLOCOS: 'O estoque mudou. Confira os conteúdos antes de tentar novamente.',
      ESTOQUE: 'Restam ' + data.restam + ' questões inéditas neste gerador. Reduza a quantidade ou permita repetição.',
      AGUARDE: 'Aguarde o PDF em andamento.',
      COTA_DIARIA: 'Limite diário atingido.',
      TENTATIVAS: 'Limite de tentativas atingido nas últimas 24 horas.',
      LIMITE_GLOBAL: 'O gerador atingiu o limite temporário de uso. Tente novamente mais tarde.',
      FILA_CHEIA: 'Muitas listas estão sendo geradas agora. Aguarde alguns instantes e tente novamente.',
      MANUTENCAO: 'O gerador está temporariamente indisponível para manutenção.',
      CHAVE_DIVERGENTE: 'Este pedido já foi enviado com outra configuração. Confira as listas recentes.',
    })[data.erro] || 'Não foi possível criar a lista.';
  }

  async function atualizar({ abrirSeDisponivel = false } = {}) {
    if (!alunoAtual) return;
    const seq = ++consulta;
    const atual = sessao;
    clearTimeout(timer);
    timer = undefined;
    try {
      const { data, error } = await client.rpc('minhas_listas45');
      if (seq !== consulta || sessao !== atual) return;
      if (error) throw error;
      if (!data) {
        revogarLocal();
        if (destino) {
          const id = destino;
          destino = null;
          void correcao.abrir(id);
        }
        return;
      }

      falhasRede = 0;
      if (erroDeConsulta) {
        aviso.textContent = '';
        erroDeConsulta = false;
      }
      if (tentarBtn) tentarBtn.hidden = true;

      const {
        limite,
        usadas,
        itens = [],
        modalidade,
        edicao,
        disponiveis_ineditas: disponiveis,
        total_estoque: totalEstoque,
      } = data;

      const topoNovo = itens[0]?.id ?? null;

      // Se havia chave pendente de uma tentativa que perdeu a rede mas chegou ao servidor,
      // limpa-a apenas quando um NOVO item (distinto de topoAntes) aparece no histórico.
      if (ultimo && topoNovo && topoNovo !== ultimo.topoAntes) {
        const novoItem = itens[0];
        if (novoItem.quantidade === ultimo.p_quantidade
          && ['pendente', 'executando', 'concluido'].includes(novoItem.estado)) {
          limparPendente();
        }
      }
      topoAtual = topoNovo;

      const emManutencao = edicao === null;
      const ocupado = itens.some(x => ['pendente', 'executando'].includes(x.estado));
      ocupadoAtual = ocupado;

      const planoLabel = (modalidade || (limite === 3 ? 'cortesia' : 'pago')) === 'cortesia'
        ? 'Cortesia'
        : 'Pago';

      if (estoque) {
        if (typeof totalEstoque === 'number' && typeof disponiveis === 'number') {
          estoque.textContent = emManutencao
            ? 'Física e Matemática · Em manutenção'
            : `Física e Matemática · ${disponiveis} inéditas de ${totalEstoque} questões`;
        } else {
          estoque.textContent = 'Física e Matemática';
        }
      }

      card.disabled = false;
      card.onclick = () => {
        abrirPainel(false);
        void atualizar();
      };

      if (historico) {
        historico.hidden = false;
        const total = itens.filter(item => item.estado === 'concluido').length;
        historico.querySelector('span:last-child').textContent = total
          ? total + (total === 1 ? ' lista recente' : ' listas recentes') : 'Consultar histórico';
        historico.onclick = () => {
          abrirPainel(true);
          void atualizar();
        };
      }
      if (abrirSeDisponivel && !modal.open) abrirPainel(false);

      badge.textContent = ocupado && modal.open ? 'Gerando PDF…' : 'Abrir gerador ↗';
      el('cota45').textContent = `${planoLabel} · ${usadas} de ${limite} listas hoje. Limite renovado à meia-noite de Brasília.`;
      submit.disabled = envio || ocupado || emManutencao || usadas >= limite;
      filtros?.bloquear(submit.disabled);
      if (modal.open && !modal.classList?.contains?.('history-only') && !ocupado && !envio) void filtros?.consultar();
      submit.textContent = emManutencao
        ? 'Temporariamente indisponível'
        : ocupado
          ? 'Gerando PDF…'
          : usadas >= limite
            ? 'Limite diário atingido'
            : 'Gerar PDF';

      el('historico45').replaceChildren(...itens.map(item => {
        const linha = document.createElement('div');
        const dia = new Date(item.data).toLocaleString('pt-BR', {
          dateStyle: 'short',
          timeStyle: 'short',
          timeZone: 'America/Sao_Paulo',
        });
        linha.textContent = dia + ' · ' + item.quantidade + (item.quantidade === 1 ? ' questão' : ' questões');
        const expirado = Boolean(item.pdf_expirado)
          || (item.estado === 'concluido' && item.baixavel === false);
        if (item.estado === 'concluido' && !expirado) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'btn outline';
          btn.textContent = 'Baixar PDF';
          btn.onclick = () => baixar(item, btn);
          linha.append(btn);
          const corrigir = document.createElement("button");
          corrigir.type="button"; corrigir.className="btn outline";
          corrigir.textContent="Gabarito"; corrigir.onclick=()=>correcao.abrir(item.id);
          linha.append(corrigir);
        } else if (item.estado === 'concluido' && expirado) {
          linha.append(' · PDF expirado · histórico mantido');
        } else {
          linha.append(item.estado === 'falhou' ? ' · Falhou, sem consumir cota' : ' · Preparando…');
        }
        return linha;
      }));

      if (!itens.length) el('historico45').textContent = 'Você ainda não gerou nenhuma lista.';
      if (destino) {
        const id = destino;
        destino = null;
        void correcao.abrir(id);
      }
      if (ocupado && modal.open) {
        timer = setTimeout(() => void atualizar(), pollMs);
      }
    } catch {
      if (seq !== consulta || sessao !== atual) return;
      filtros?.bloquear(true); submit.disabled = true;
      erroDeConsulta = true;
      if (modal.open) {
        if (tentarBtn) tentarBtn.hidden = false;
        if (falhasRede < retryDelays.length) {
          const espera = retryDelays[falhasRede++];
          aviso.textContent = 'Falha de conexão ao consultar. Tentando novamente em instantes…';
          timer = setTimeout(() => void atualizar(), espera);
        } else {
          aviso.textContent = 'Falha ao consultar. Use "Tentar novamente" para atualizar.';
        }
      } else {
        aviso.textContent = 'Falha ao consultar. Tente novamente.';
        card.disabled = false;
        badge.textContent = 'Consultar acesso';
        card.onclick = () => void atualizar({ abrirSeDisponivel: true });
      }
    }
  }

  if (tentarBtn) {
    tentarBtn.onclick = () => {
      falhasRede = 0;
      tentarBtn.hidden = true;
      aviso.textContent = 'Consultando…';
      void atualizar();
    };
  }

  form.onsubmit = async e => {
    e.preventDefault();
    if (envio || submit.disabled || !alunoAtual) return;
    const atual = sessao;
    envio = true;
    filtros?.bloquear(true); submit.disabled = true;
    aviso.textContent = '';
    erroDeConsulta = false;
    if (tentarBtn) tentarBtn.hidden = true;

    const extra = filtros?.pedido();
    const n = filtros?.total() ?? Number(form.elements.quantidade.value);
    const repetir = Boolean(form.elements.repetir.checked);
    ultimo ??= lerPendente();
    if (!ultimo || ultimo.p_quantidade !== n || ultimo.p_repetir !== repetir ||
        JSON.stringify(ultimo.p_blocos)!==JSON.stringify(extra?.p_blocos) || ultimo.p_progressiva!==extra?.p_progressiva) {
      salvarPendente({
        ...extra,
        p_chave: crypto.randomUUID(),
        p_quantidade: n,
        p_repetir: repetir,
        criadoEm: Date.now(),
        topoAntes: topoAtual,
      });
    }

    const payload = {
      p_chave: ultimo.p_chave,
      p_quantidade: ultimo.p_quantidade,
      p_repetir: ultimo.p_repetir,
    };

    try {
      const { data, error } = await client.rpc(extra?'gerar_lista47':'gerar_lista45', extra?{...extra,p_chave:payload.p_chave,p_repetir:repetir}:payload);
      if (sessao !== atual) return;
      if (error || !data) throw Error();
      if (!data.erro || ERROS_DEFINITIVOS.has(data.erro)) {
        limparPendente();
      }
      if (data.erro) aviso.textContent = mensagemErro(data);
    } catch {
      if (sessao === atual) {
        aviso.textContent = 'Não consegui confirmar o pedido. Confira as listas recentes antes de tentar novamente.';
      }
    } finally {
      if (sessao === atual) {
        envio = false;
        await atualizar();
      }
    }
  };

  modal.onclose = () => {
    clearTimeout(timer);
    timer = undefined;
    falhasRede = 0;
    if (ocupadoAtual && !card.disabled) {
      badge.textContent = 'Abrir gerador ↗';
    }
  };

  return {
    fechar,
    abrirAluno(id) {
      fechar();
      alunoAtual = id || 'atual';
      ultimo = lerPendente();
      filtros?.reset(ultimo);
      void atualizar();
    },
    sincronizar() {
      if (!alunoAtual) return;
      void atualizar();
    },
  };
}
