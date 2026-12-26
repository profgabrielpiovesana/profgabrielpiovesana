import { getSessionClient } from './client.mjs';

const PROGRAMA_LABEL = Object.freeze({
  nenhum: 'Sem benefício ativo',
  indicacao_comum: 'Indicação',
  organizador_turma: 'Organização de turma',
  irmaos: 'Irmãos',
});

const STATUS_LABEL = Object.freeze({
  calculada: 'Prevista',
  congelada_pix: 'Confirmada na cobrança',
  divergencia_pix: 'Em conferência',
  aguardando_conferencia_legado: 'Aguardando conferência',
  recesso_preservado: 'Recesso de julho',
});

const ACAO_ALUNO_LABEL = Object.freeze({
  criar_vinculo: 'Benefício registrado',
  corrigir_vinculo: 'Benefício atualizado',
  encerrar_vinculo: 'Benefício encerrado',
  conferir_legado: 'Benefício conferido',
  calcular_competencia: 'Composição da mensalidade atualizada',
});

const moeda = cents =>
  Number.isFinite(cents)
    ? (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
    : '—';

const compParaMes = valor => {
  const s = String(valor || '').slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(s)) return s || '—';
  const [ano, mes] = s.split('-');
  return `${mes}/${ano}`;
};

const dataBR = valor => {
  if (!valor) return '';
  const dt = new Date(valor);
  return Number.isNaN(dt.getTime())
    ? ''
    : dt.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
};

function isFuncaoAusente(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '');
  if (code === '42883' || code === 'PGRST202') return true;
  return /meu_extrato_beneficios/i.test(msg) && /(does not exist|could not find|not found)/i.test(msg);
}

function isAcessoNegado(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '');
  return code === '42501' || /ACESSO_NEGADO|permission denied/i.test(msg);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = String(text);
  return node;
}

function badge(text, variant = 'neutral') {
  return el('span', `ind-badge ind-badge-${variant}`, text);
}

function varianteStatus(status) {
  if (status === 'congelada_pix') return 'info';
  if (status === 'divergencia_pix' || status === 'aguardando_conferencia_legado') return 'warn';
  if (status === 'recesso_preservado') return 'neutral';
  return 'ok';
}

/**
 * Sanitiza explicitamente o extrato retornado por `public.meu_extrato_beneficios()`,
 * descartando quaisquer IDs internos, chaves de terceiros ou campos não previstos.
 */
export function sanitizarExtratoAluno(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const competencias = Array.isArray(src.competencias)
    ? src.competencias.map(c => ({
      competencia: String(c?.competencia || '').slice(0, 7),
      baseCentavos: Number(c?.baseCentavos ?? 0),
      ajusteManualCentavos: c?.ajusteManualCentavos == null ? null : Number(c.ajusteManualCentavos),
      baseAjustadaCentavos: Number(c?.baseAjustadaCentavos ?? c?.baseCentavos ?? 0),
      programaAplicado: String(c?.programaAplicado || 'nenhum'),
      percentualAplicado: Number(c?.percentualAplicado ?? 0),
      descontoCentavos: Number(c?.descontoCentavos ?? 0),
      totalCentavos: Number(c?.totalCentavos ?? 0),
      requerConferenciaLegado: Boolean(c?.requerConferenciaLegado),
      divergenciaPix: Boolean(c?.divergenciaPix),
      statusCompetencia: String(c?.statusCompetencia || 'calculada'),
    }))
    : [];

  const historico = Array.isArray(src.historico)
    ? src.historico.map(h => ({
      competencia: h?.competencia ? String(h.competencia).slice(0, 7) : '',
      acao: String(h?.acao || ''),
      criadoEm: h?.criadoEm || '',
    }))
    : [];

  const avisos = Array.isArray(src.avisos)
    ? src.avisos.map(a => ({
      competencia: String(a?.competencia || '').slice(0, 7),
      mensagem: String(a?.mensagem || '').trim(),
      criadoEm: a?.criadoEm || '',
    })).filter(a => a.mensagem.length > 0)
    : [];

  return { competencias, historico, avisos };
}

export function mountBeneficiosAluno({ root, client } = {}) {
  const $ = id => root.ownerDocument.getElementById(id);
  const statusEl = $('ben-status');
  const fallbackSection = $('ben-fallback');
  const contentSection = $('ben-content');
  let generation = 0;

  const setStatus = (text, tone = '') => {
    statusEl.textContent = text;
    if (tone) statusEl.dataset.tone = tone;
    else delete statusEl.dataset.tone;
  };

  const limpar = (mensagem = '') => {
    generation += 1;
    $('ben-destaque').replaceChildren();
    $('ben-outras-body').replaceChildren();
    $('ben-avisos-list').replaceChildren();
    $('ben-historico-list').replaceChildren();
    contentSection.hidden = true;
    fallbackSection.hidden = true;
    setStatus(mensagem);
  };

  const renderDestaque = comp => {
    const box = $('ben-destaque');
    box.replaceChildren();

    const head = el('div', 'ind-item-head');
    head.append(el('h3', '', `Referência ${compParaMes(comp.competencia)}`));
    head.append(badge(STATUS_LABEL[comp.statusCompetencia] || 'Atualizada', varianteStatus(comp.statusCompetencia)));
    box.append(head);

    if (comp.statusCompetencia === 'recesso_preservado') {
      box.append(el('p', 'ind-note', 'Julho é mês de recesso, sem mensalidade regular.'));
      return;
    }

    const totalCard = el('div', 'ind-student-total-card');
    totalCard.style.marginTop = '.75rem';
    totalCard.append(el('span', '', 'Valor final da mensalidade'));
    totalCard.append(el('strong', '', moeda(comp.totalCentavos)));
    box.append(totalCard);

    if (comp.requerConferenciaLegado) {
      box.append(el(
        'p',
        'ind-note ind-note-warn',
        'A aplicação de benefícios desta competência está em conferência pelo professor.',
      ));
    } else if (comp.divergenciaPix) {
      box.append(el(
        'p',
        'ind-note ind-note-warn',
        'Sua cobrança já foi emitida. Caso exista algum ajuste de benefício, o professor fará a conferência.',
      ));
    }

    const dl = el('dl', 'ind-comp-rows');
    const linha = (rotulo, valor, cls = '') => {
      const row = el('div', `ind-comp-row ${cls}`.trim());
      row.append(el('dt', '', rotulo), el('dd', '', valor));
      dl.append(row);
    };

    linha('Valor-base', moeda(comp.baseCentavos));
    if (comp.ajusteManualCentavos != null) {
      linha('Valor ajustado', moeda(comp.ajusteManualCentavos));
    }
    const beneficioTexto = comp.percentualAplicado > 0
      ? `${PROGRAMA_LABEL[comp.programaAplicado] || 'Benefício'} (${comp.percentualAplicado}%)`
      : 'Sem benefício aplicado';
    linha('Benefício aplicado', beneficioTexto);
    linha('Desconto', comp.descontoCentavos > 0 ? `− ${moeda(comp.descontoCentavos)}` : moeda(0));
    linha('Total', moeda(comp.totalCentavos), 'ind-comp-total');
    box.append(dl);
  };

  const render = extrato => {
    // Composições
    if (extrato.competencias.length) {
      $('ben-comp-empty').hidden = true;
      renderDestaque(extrato.competencias[0]);
      const outras = extrato.competencias.slice(1);
      const body = $('ben-outras-body');
      body.replaceChildren();
      for (const c of outras) {
        const tr = body.insertRow();
        tr.insertCell().textContent = compParaMes(c.competencia);
        tr.insertCell().textContent = c.ajusteManualCentavos != null
          ? `${moeda(c.baseCentavos)} → ${moeda(c.baseAjustadaCentavos)}`
          : moeda(c.baseCentavos);
        tr.insertCell().textContent = c.percentualAplicado > 0
          ? `${PROGRAMA_LABEL[c.programaAplicado] || 'Benefício'} (${c.percentualAplicado}%)`
          : 'Sem benefício';
        tr.insertCell().textContent = c.descontoCentavos > 0 ? `− ${moeda(c.descontoCentavos)}` : moeda(0);
        tr.insertCell().textContent = moeda(c.totalCentavos);
        const stCell = tr.insertCell();
        stCell.append(badge(STATUS_LABEL[c.statusCompetencia] || 'Atualizada', varianteStatus(c.statusCompetencia)));
      }
      $('ben-outras-section').hidden = outras.length === 0;
    } else {
      $('ben-destaque').replaceChildren();
      $('ben-comp-empty').hidden = false;
      $('ben-outras-section').hidden = true;
    }

    // Avisos anonimizados
    const avList = $('ben-avisos-list');
    avList.replaceChildren();
    for (const a of extrato.avisos) {
      const li = el('li', 'ind-item');
      const head = el('div', 'ind-item-head');
      head.append(el('p', 'ind-item-title', `Mensalidade ${compParaMes(a.competencia)}`));
      const data = dataBR(a.criadoEm);
      if (data) head.append(el('span', 'ind-badge ind-badge-neutral', data));
      li.append(head, el('p', '', a.mensagem));
      avList.append(li);
    }
    $('ben-avisos-empty').hidden = extrato.avisos.length > 0;

    // Histórico sanitizado
    const histList = $('ben-historico-list');
    histList.replaceChildren();
    for (const h of extrato.historico) {
      const li = el('li', 'ind-item');
      const head = el('div', 'ind-item-head');
      head.append(el('p', 'ind-item-title', ACAO_ALUNO_LABEL[h.acao] || 'Atualização de benefício'));
      const data = dataBR(h.criadoEm);
      if (data) head.append(el('span', 'ind-badge ind-badge-neutral', data));
      li.append(head);
      if (h.competencia) li.append(el('p', '', `Competência: ${compParaMes(h.competencia)}`));
      histList.append(li);
    }
    $('ben-historico-empty').hidden = extrato.historico.length > 0;
  };

  const carregar = async () => {
    const turn = ++generation;
    setStatus('Carregando seu extrato…');
    try {
      const { data, error } = await client.rpc('meu_extrato_beneficios');
      if (turn !== generation) return;
      if (error) {
        if (isAcessoNegado(error)) {
          limpar('Entre com sua conta de aluno para consultar seus benefícios.');
          return;
        }
        if (isFuncaoAusente(error)) {
          contentSection.hidden = true;
          fallbackSection.hidden = false;
          setStatus('');
          return;
        }
        contentSection.hidden = true;
        fallbackSection.hidden = true;
        setStatus('Não foi possível carregar seu extrato agora. Tente atualizar em instantes.', 'warn');
        return;
      }

      const extrato = sanitizarExtratoAluno(data);
      fallbackSection.hidden = true;
      contentSection.hidden = false;
      render(extrato);
      setStatus('');
    } catch (error) {
      if (turn !== generation) return;
      if (isAcessoNegado(error)) {
        limpar('Entre com sua conta de aluno para consultar seus benefícios.');
        return;
      }
      if (isFuncaoAusente(error)) {
        contentSection.hidden = true;
        fallbackSection.hidden = false;
        setStatus('');
        return;
      }
      setStatus('Não foi possível carregar seu extrato agora.', 'warn');
    }
  };

  $('ben-refresh').addEventListener('click', () => void carregar());
  const onPageHide = () => limpar('');
  root.ownerDocument.defaultView?.addEventListener('pagehide', onPageHide);

  return {
    carregar,
    limpar,
    destroy() {
      root.ownerDocument.defaultView?.removeEventListener('pagehide', onPageHide);
      limpar('');
    },
  };
}

if (typeof document !== 'undefined') {
  const root = document.querySelector('[data-ind-aluno]');
  if (root) {
    (async () => {
      try {
        const client = await getSessionClient();
        const view = mountBeneficiosAluno({ root, client });
        await view.carregar();
      } catch {
        const statusEl = document.getElementById('ben-status');
        if (statusEl) {
          statusEl.textContent = 'Não foi possível conectar à Área do Aluno agora.';
          statusEl.dataset.tone = 'warn';
        }
      }
    })();
  }
}
