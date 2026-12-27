import { editor39 } from './tabelas39.mjs';
import { iniciarComercial } from './comercial.mjs?v=39';
import { getSessionClient } from './client.mjs';
import { createPortalApi } from './api.mjs?v=matricula34';
import {
  CONFIG_INDICACOES_PADRAO,
  calcularComposicaoMensalidade,
} from './indicacoes-motor.mjs?v=36';

const PROGRAMA_LABEL = Object.freeze({
  nenhum: 'Sem benefício',
  indicacao_comum: 'Indicação comum',
  organizador_turma: 'Organizador de turma',
  irmaos: 'Irmãos',
});

const STATUS_VINCULO_LABEL = Object.freeze({
  aguardando_primeiro_pagamento: 'Aguardando 1ª mensalidade paga',
  ativa: 'Ativa',
  em_tolerancia: 'Em tolerância',
  perda_confirmada: 'Perda confirmada',
  suspensa_conferencia: 'Suspensa (conferência)',
  encerrada: 'Encerrada',
  cancelada: 'Cancelada',
});

const STATUS_COMP_LABEL = Object.freeze({
  calculada: 'Calculada',
  congelada_pix: 'Pix emitido (congelado)',
  divergencia_pix: 'Divergência Pix',
  aguardando_conferencia_legado: 'Aguardando conferência',
  aguardando_conferencia_valor: 'Conferência docente (fora da faixa Pix)',
  aguardando_conferencia_base: 'Conferência docente (base / renovação líquida)',
  aguardando_retorno_agosto: 'Aguardando retorno em agosto (sem Pix)',
  recesso_preservado: 'Recesso de julho',
});

const ACAO_HISTORICO_LABEL = Object.freeze({
  criar_vinculo: 'Vínculo criado',
  corrigir_vinculo: 'Vínculo corrigido',
  encerrar_vinculo: 'Vínculo encerrado',
  conferir_legado: 'Legado conferido',
  calcular_competencia: 'Competência calculada',
  registrar_feriado: 'Feriado atualizado',
  configurar_plano_beneficio: 'Base bruta / recesso atualizado',
  emitir_reserva_julho: 'Reserva de julho emitida',
  sincronizar_competencia: 'Competência sincronizada',
  vincular_matricula_beneficios: 'Vínculo de matrícula registrado',
  ativar_vinculo_matricula27: 'Vínculo ativado pela 1ª mensalidade',
  cancelar_vinculo_estorno_matricula27: 'Vínculo cancelado por estorno',
  registrar_evento_financeiro: 'Evento financeiro registrado',
});

const CATEGORIA_AVISO_LABEL = Object.freeze({
  ciclo_beneficio_indisponivel: 'Benefício indisponível no ciclo',
  ciclo_beneficio_reativado: 'Benefício reativado no ciclo',
  beneficio_encerrado: 'Benefício encerrado',
  alteracao_elegibilidade: 'Alteração de elegibilidade',
  conferencia_docente: 'Conferência docente',
  atualizacao_mensalidade: 'Atualização de mensalidade',
  recesso_julho: 'Recesso de julho',
  recesso_preservado: 'Recesso de julho',
});

const ERROS_MSG = Object.freeze({
  ACESSO_NEGADO: 'Acesso negado. Esta área é exclusiva da conta do professor.',
  AUTOINDICACAO_PROIBIDA: 'Não é permitido vincular um aluno como indicador de si mesmo.',
  VINCULO_DUPLICADO_OU_DUPLA_ATRIBUICAO: 'Já existe vínculo ativo duplicado ou dupla atribuição para este aluno neste programa.',
  CONFLITO_VERSAO: 'Este vínculo foi alterado em outra aba ou sessão. Atualize os dados antes de tentar novamente.',
  ACAO_KEY_DIVERGENTE: 'A chave de idempotência já foi usada com outros dados. Revise o formulário e tente novamente.',
  ACAO_KEY_OBRIGATORIA: 'Chave de idempotência ausente ou inválida.',
  MOTIVO_OBRIGATORIO: 'Informe um motivo entre 3 e 500 caracteres.',
  VERSAO_OBRIGATORIA: 'Versão esperada obrigatória para alterar este vínculo.',
  BASE_NAO_ENCONTRADA: 'Nenhuma base contratada foi encontrada. Informe um valor-base em reais para simular.',
  BASE_NAO_CONFIAVEL: 'A base bruta contratada não está confirmada ou é ambígua (possível renovação líquida). Confirme a base bruta antes de continuar.',
  BASE_BRUTA_NAO_CONFIRMADA: 'A base bruta contratada não está confirmada para este aluno. Salve e confirme a base bruta antes de continuar.',
  AJUSTE_MANUAL_INVALIDO: 'O ajuste manual deve ser positivo ou ficar em branco para manter a base.',
  TOTAL_DEVE_SER_POSITIVO: 'O valor final da mensalidade deve ser maior que zero.',
  FORA_FAIXA_PIX: 'Valor final fora da faixa Pix (R$ 5,00 a R$ 10.000,00). Requer conferência docente, sem emissão de Pix e sem arredondar para o piso.',
  ALUNO_SEM_RECESSO_JULHO: 'Este aluno está em contrato legado sem recesso de julho; a reserva opcional de julho não se aplica.',
  SEM_RECESSO_JULHO: 'Este aluno está em contrato legado sem recesso de julho; a reserva opcional de julho não se aplica.',
  RECESSO_OBRIGATORIO_CONTRATO27: 'Contratos de 2027 com termo aceito possuem recesso obrigatório em julho.',
  RESERVA_JULHO_JA_EMITIDA: 'Já existe uma reserva opcional de julho emitida ou paga para este aluno neste ano.',
  RESERVA_JULHO_JA_EXISTE: 'Já existe uma reserva opcional de julho emitida ou paga para este aluno neste ano.',
  MATRICULA_NAO_ENCONTRADA: 'Matrícula vinculada não encontrada para esta operação.',
  TURMA_INCOMPATIVEL: 'A turma informada é incompatível com a matrícula ativa do aluno.',
  EVENTO_ID_DIVERGENTE: 'Este identificador de evento financeiro já foi registrado com dados diferentes.',
  EVENTO_INVALIDO: 'Evento financeiro inválido. Revise o tipo, a competência e a data efetiva.',
  DATA_EFETIVA_OBRIGATORIA: 'Informe uma data efetiva válida para o evento financeiro.',
  PERCENTUAL_RESERVA_INVALIDO: 'O percentual da reserva opcional de julho deve estar entre 1% e 100%.',
  ALUNO_INEXISTENTE: 'Aluno selecionado não encontrado.',
  DATA_INVALIDA: 'Informe uma data válida.',
});

const moeda = cents =>
  Number.isFinite(cents)
    ? (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
    : '—';

const compCurta = valor => {
  if (!valor) return '—';
  const s = String(valor);
  return /^\d{4}-\d{2}/.test(s) ? s.slice(0, 7) : s;
};

const compParaMes = valor => {
  const c = compCurta(valor);
  if (!/^\d{4}-\d{2}$/.test(c)) return c;
  const [ano, mes] = c.split('-');
  return `${mes}/${ano}`;
};

const dataBR = valor => {
  if (!valor) return '—';
  const s = String(valor).slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.split('-').reverse().join('/');
  const dt = new Date(valor);
  return Number.isNaN(dt.getTime())
    ? '—'
    : dt.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
};

const paraCentavos = str => {
  const limpo = String(str ?? '').trim().replace(',', '.');
  if (!limpo) return null;
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(limpo)) return Number.NaN;
  const val = Math.round(Number(limpo) * 100);
  return Number.isSafeInteger(val) && val > 0 ? val : Number.NaN;
};

export function gerarAcaoKey(prefixo = 'ind36') {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `${prefixo}-${globalThis.crypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(12);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  return `${prefixo}-${hex}`;
}

export function isAcessoNegado(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '');
  return code === '42501' || /ACESSO_NEGADO|permission denied/i.test(msg);
}

export function isFuncaoAusente(error) {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '');
  if (code === '42883' || code === 'PGRST202') return true;
  return /indicacoes_painel/i.test(msg) && /(does not exist|could not find|not found)/i.test(msg);
}

export function formatarErroIndicacoes(error) {
  const msg = String(error?.message || error || '');
  for (const [chave, texto] of Object.entries(ERROS_MSG)) {
    if (msg.includes(chave)) return texto;
  }
  return 'Não foi possível concluir a operação. Revise os campos e tente novamente.';
}

export function montarMapaAlunos(alunos = []) {
  const contagemContato = new Map();
  for (const a of alunos) {
    const contato = String(a.email || '').trim().toLowerCase();
    if (contato) contagemContato.set(contato, (contagemContato.get(contato) || 0) + 1);
  }
  const mapa = new Map();
  for (const a of alunos) {
    const id = String(a.user_id || a.id || '');
    if (!id) continue;
    const nome = String(a.nome || 'Aluno sem nome').trim();
    const email = String(a.email || '').trim();
    const contatoKey = email.toLowerCase();
    const contatoCompartilhado = Boolean(contatoKey && (contagemContato.get(contatoKey) || 0) > 1);
    const sufixo = id.slice(0, 8);
    const label = contatoCompartilhado
      ? `${nome} (${email} · ID #${sufixo} · contato compartilhado)`
      : email
        ? `${nome} (${email} · #${sufixo})`
        : `${nome} (#${sufixo})`;
    const curto = contatoCompartilhado ? `${nome} (#${sufixo})` : nome;
    mapa.set(id, { id, nome, email, sufixo, contatoCompartilhado, label, curto });
  }
  return mapa;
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

function varianteStatusVinculo(status, legado) {
  if (legado || status === 'suspensa_conferencia' || status === 'aguardando_primeiro_pagamento') return 'warn';
  if (status === 'ativa') return 'ok';
  if (status === 'em_tolerancia') return 'warn';
  if (status === 'perda_confirmada') return 'danger';
  return 'neutral';
}

function varianteStatusComp(status, divergencia, legado, foraFaixaPix = false) {
  if (divergencia || status === 'divergencia_pix' || foraFaixaPix || status === 'aguardando_conferencia_valor') {
    return 'danger';
  }
  if (
    legado
    || status === 'aguardando_conferencia_legado'
    || status === 'aguardando_conferencia_base'
    || status === 'aguardando_retorno_agosto'
  ) {
    return 'warn';
  }
  if (status === 'congelada_pix') return 'info';
  if (status === 'recesso_preservado') return 'neutral';
  return 'ok';
}

function normalizarCompetenciaObj(row) {
  const statusCompetencia = row.statusCompetencia ?? row.status_competencia ?? 'calculada';
  const totalBruto = row.totalCentavos ?? row.total_centavos ?? null;
  const foraFaixaPix = Boolean(
    row.foraFaixaPix
    ?? row.fora_faixa_pix
    ?? (statusCompetencia === 'aguardando_conferencia_valor'),
  );
  return {
    alunoId: row.alunoId ?? row.aluno_id ?? '',
    competencia: compCurta(row.competencia),
    baseCentavos: row.baseCentavos ?? row.base_centavos ?? null,
    ajusteManualCentavos: row.ajusteManualCentavos ?? row.ajuste_manual_centavos ?? null,
    baseAjustadaCentavos: row.baseAjustadaCentavos ?? row.base_ajustada_centavos ?? null,
    programaAplicado: row.programaAplicado ?? row.programa_aplicado ?? 'nenhum',
    percentualAplicado: row.percentualAplicado ?? row.percentual_aplicado ?? 0,
    descontoCentavos: row.descontoCentavos ?? row.desconto_centavos ?? 0,
    totalCentavos: totalBruto,
    arredondamento: row.arredondamento ?? CONFIG_INDICACOES_PADRAO.arredondamento,
    requerConferenciaLegado: Boolean(row.requerConferenciaLegado ?? row.requer_conferencia_legado),
    foraFaixaPix,
    requerConferenciaDocente: Boolean(
      row.requerConferenciaDocente
      ?? row.requer_conferencia_docente
      ?? foraFaixaPix
      ?? (statusCompetencia === 'aguardando_conferencia_base'),
    ),
    bloquearPix: Boolean(
      row.bloquearPix
      ?? row.bloquear_pix
      ?? foraFaixaPix
      ?? ['aguardando_conferencia_valor', 'aguardando_conferencia_base', 'aguardando_conferencia_legado', 'aguardando_retorno_agosto', 'recesso_preservado'].includes(statusCompetencia),
    ),
    recessoJulho: Boolean(
      row.recessoJulho
      ?? row.recesso_julho
      ?? (statusCompetencia === 'recesso_preservado'),
    ),
    reservaJulhoOpcionalCentavos: row.reservaJulhoOpcionalCentavos ?? row.reserva_julho_opcional_centavos ?? null,
    pixEmitidoCentavos: row.pixEmitidoCentavos ?? row.pix_emitido_centavos ?? null,
    divergenciaPix: Boolean(row.divergenciaPix ?? row.divergencia_pix),
    statusCompetencia,
  };
}

export function mountIndicacoesDocente({
  root,
  client,
  api,
  onDenied,
} = {}) {
  const $ = id => root.ownerDocument.getElementById(id);
  const comercial = iniciarComercial($, moeda);
  const limparEditor = new URLSearchParams(location.search).get("comercial") === "1" ? editor39($, client, moeda, error => bloquearAcesso(error)) : null;
  const statusEl = $('ind-status');
  const deniedSection = $('ind-access-denied');
  const fallbackSection = $('ind-fallback');
  const contentSection = $('ind-content');
  const dialog = $('ind-dialog-acao');
  const menuBtn = $('ind-menu-toggle');
  const sidebar = $('ind-sidebar');

  let state = {
    alunos: [],
    alunosMap: new Map(),
    vinculos: [],
    competencias: [],
    planosBase: [],
    reservasJulho: [],
    divergencias: [],
    feriados: [],
    avisos: [],
    historico: [],
  };
  let generation = 0;
  let denied = false;
  let busy = false;
  let acaoKeys = new Map();
  let dialogContext = null;

  const setStatus = (text, tone = '') => {
    statusEl.textContent = text;
    if (tone) statusEl.dataset.tone = tone;
    else delete statusEl.dataset.tone;
  };

  const obterAcaoKey = (slot, prefixo) => {
    if (!acaoKeys.has(slot)) acaoKeys.set(slot, gerarAcaoKey(prefixo));
    return acaoKeys.get(slot);
  };

  const limparAcaoKey = slot => acaoKeys.delete(slot);

  const popularSelectAlunos = (selectEl, { labelVazio = 'Selecione o aluno' } = {}) => {
    if (!selectEl) return;
    const prev = selectEl.value;
    selectEl.replaceChildren();
    const optVazio = el('option', '', labelVazio);
    optVazio.value = '';
    selectEl.append(optVazio);
    for (const info of state.alunosMap.values()) {
      const opt = el('option', '', info.label);
      opt.value = info.id;
      selectEl.append(opt);
    }
    if (prev && state.alunosMap.has(prev)) selectEl.value = prev;
  };

  const nomeAluno = id => state.alunosMap.get(id)?.curto || `Aluno #${String(id || '').slice(0, 8)}`;

  const limparTudo = ({ mostrarNegado = false, mensagem = '' } = {}) => {
    limparEditor?.();
    $('com-retornos')?.replaceChildren();
    if ($('com-pendentes')) $('com-pendentes').onchange = null;
    $('ind-form-plano-base')?.reset();
    $('ind-form-reserva-julho')?.reset();
    generation += 1;
    state = {
      alunos: [],
      alunosMap: new Map(),
      vinculos: [],
      competencias: [],
      planosBase: [],
      reservasJulho: [],
      divergencias: [],
      feriados: [],
      avisos: [],
      historico: [],
    };
    acaoKeys.clear();
    dialogContext = null;
    if (dialog?.open) dialog.close();
    for (const id of [
      'ind-legados-list',
      'ind-divergencias-list',
      'ind-vinculos-list',
      'ind-competencias-body',
      'ind-planos-base-body',
      'ind-reservas-julho-body',
      'ind-feriados-body',
      'ind-avisos-list',
      'ind-historico-body',
      'ind-previa-resultado',
      'ind-indicador',
      'ind-indicado',
      'ind-previa-aluno',
      'ind-aviso-aluno',
      'ind-plano-aluno',
      'ind-reserva-aluno',
      'ind-sinc-aluno',
    ]) {
      $(id)?.replaceChildren();
    }
    $('ind-previa-resultado').hidden = true;
    $('ind-kpi-ativos').textContent = '0';
    $('ind-kpi-legados').textContent = '0';
    $('ind-kpi-divergencias').textContent = '0';
    $('ind-kpi-feriados').textContent = '0';
    contentSection.hidden = true;
    fallbackSection.hidden = true;
    deniedSection.hidden = !mostrarNegado;
    if (mensagem) setStatus(mensagem, mostrarNegado ? 'danger' : '');
    else setStatus('');
  };

  const bloquearAcesso = error => {
    denied = true;
    limparTudo({
      mostrarNegado: true,
      mensagem: formatarErroIndicacoes(error || 'ACESSO_NEGADO'),
    });
    if (typeof onDenied === 'function') onDenied(error);
  };

  const rpc = async (acao, dados = {}) => {
    const { data, error } = await client.rpc('indicacoes_painel', {
      p_acao: acao,
      p_dados: dados,
    });
    if (error) throw error;
    return data;
  };

  const renderComposicao = (container, raw, { titulo = 'Prévia da composição' } = {}) => {
    const comp = normalizarCompetenciaObj(raw);
    container.replaceChildren();
    container.hidden = false;

    const head = el('div', 'ind-item-head');
    head.append(el('h3', '', `${titulo} · ${compParaMes(comp.competencia)}`));
    head.append(badge(
      STATUS_COMP_LABEL[comp.statusCompetencia] || comp.statusCompetencia,
      varianteStatusComp(comp.statusCompetencia, comp.divergenciaPix, comp.requerConferenciaLegado, comp.foraFaixaPix),
    ));
    container.append(head);

    if (comp.statusCompetencia === 'recesso_preservado') {
      const textoRecesso = comp.reservaJulhoOpcionalCentavos != null
        ? `Contrato com recesso de julho: sem mensalidade regular nem desconto automático (contratos legados sem recesso seguem cobrança normal). Reserva opcional de vaga (20%): ${moeda(comp.reservaJulhoOpcionalCentavos)} via cobrança avulsa separada, sem abater agosto.`
        : 'Contrato com recesso de julho: sem mensalidade regular nem desconto automático. Contratos legados (sem recesso) continuam com cobrança normal.';
      container.append(el('p', 'ind-note', textoRecesso));
      if (comp.divergenciaPix) {
        container.append(el(
          'p',
          'ind-note ind-note-danger',
          `Divergência detectada: existe Pix regular emitido em ${moeda(comp.pixEmitidoCentavos)} durante recesso contratual.`,
        ));
      }
      const dlRecesso = el('dl', 'ind-comp-rows');
      const addRecRow = (rotulo, valor) => {
        const wrap = el('div', 'ind-comp-row');
        wrap.append(el('dt', '', rotulo), el('dd', '', valor));
        dlRecesso.append(wrap);
      };
      addRecRow('Tipo de contrato', 'Com recesso de julho');
      if (comp.baseCentavos != null) addRecRow('Valor-base contratado', moeda(comp.baseCentavos));
      if (comp.reservaJulhoOpcionalCentavos != null) {
        addRecRow('Reserva opcional de julho (20%)', moeda(comp.reservaJulhoOpcionalCentavos));
      }
      addRecRow('Pix mensal regular', 'Bloqueado (recesso preservado)');
      container.append(dlRecesso);
      return;
    }

    if (comp.foraFaixaPix || comp.statusCompetencia === 'aguardando_conferencia_valor') {
      container.append(el(
        'p',
        'ind-note ind-note-danger',
        'Valor final fora da faixa Pix R$ 5,00–R$ 10.000,00 — requer conferência docente, sem emissão de Pix e sem arredondar para o piso.',
      ));
    }

    if (comp.statusCompetencia === 'aguardando_conferencia_base') {
      container.append(el(
        'p',
        'ind-note ind-note-warn',
        'Conferência docente obrigatória: confirme a base bruta contratada para evitar reaplicar desconto sobre valor líquido de renovação. Nenhum Pix foi emitido.',
      ));
    }

    if (comp.statusCompetencia === 'aguardando_retorno_agosto') {
      container.append(el(
        'p',
        'ind-note ind-note-warn',
        'Retorno em agosto ainda não confirmado para este contrato com recesso. Nenhum Pix foi emitido.',
      ));
    }

    if (comp.requerConferenciaLegado) {
      container.append(el(
        'p',
        'ind-note ind-note-warn',
        'Legado ambíguo pendente de conferência docente: nenhum desconto automático foi aplicado.',
      ));
    }

    if (comp.divergenciaPix) {
      container.append(el(
        'p',
        'ind-note ind-note-danger',
        `Divergência detectada: Pix já emitido em ${moeda(comp.pixEmitidoCentavos)} × cálculo atual em ${moeda(comp.totalCentavos)}. O Pix emitido nunca é alterado silenciosamente.`,
      ));
    }

    const dl = el('dl', 'ind-comp-rows');
    const linha = (rotulo, valor, cls = '') => {
      const wrap = el('div', `ind-comp-row ${cls}`.trim());
      wrap.append(el('dt', '', rotulo), el('dd', '', valor));
      dl.append(wrap);
    };

    linha('Valor-base contratado', moeda(comp.baseCentavos));
    linha(
      'Ajuste manual (antes do desconto)',
      comp.ajusteManualCentavos != null ? moeda(comp.ajusteManualCentavos) : 'Mantido o valor-base',
    );
    linha('Base ajustada', moeda(comp.baseAjustadaCentavos));
    linha(
      'Programa aplicado',
      `${PROGRAMA_LABEL[comp.programaAplicado] || comp.programaAplicado} (${comp.percentualAplicado}%)`,
    );
    linha('Desconto calculado', comp.descontoCentavos > 0 ? `− ${moeda(comp.descontoCentavos)}` : moeda(0));
    linha('Total final previsto', moeda(comp.totalCentavos), 'ind-comp-total');
    if (comp.bloquearPix) {
      linha('Emissão de Pix', 'Bloqueada (requer conferência docente)');
    }
    if (comp.pixEmitidoCentavos != null) {
      linha('Pix já emitido', moeda(comp.pixEmitidoCentavos));
    }
    container.append(dl);
  };

  const abrirDialogAcao = (modo, vinculo) => {
    dialogContext = {
      modo,
      vinculo,
      slot: `dlg:${modo}:${vinculo.id}:${vinculo.versao}`,
    };
    const title = $('ind-dialog-title');
    const desc = $('ind-dialog-desc');
    const statusSelect = $('ind-dlg-status');
    const turmaRow = $('ind-dlg-turma-row');
    const reativarRow = $('ind-dlg-reativar-row');
    const compFinalInput = $('ind-dlg-comp-final');
    const motivoInput = $('ind-dlg-motivo');
    const feedback = $('ind-dialog-feedback');

    statusSelect.replaceChildren();
    feedback.textContent = '';
    motivoInput.value = '';
    compFinalInput.value = vinculo.competencia_final ? compCurta(vinculo.competencia_final) : '';
    $('ind-dlg-turma').value = vinculo.turma_id || '';
    $('ind-dlg-reativar').checked = vinculo.reativar_subsequente !== false;

    const par = `${nomeAluno(vinculo.indicador_aluno_id)} → ${nomeAluno(vinculo.indicado_aluno_id)}`;

    if (modo === 'conferir') {
      title.textContent = 'Conferir vínculo legado';
      desc.textContent = `${par} · Versão ${vinculo.versao}. Ao confirmar, o vínculo sai de conferência pendente e entra no cálculo regular.`;
      for (const [val, txt] of [['ativa', 'Ativa'], ['em_tolerancia', 'Em tolerância'], ['perda_confirmada', 'Perda confirmada']]) {
        const opt = el('option', '', txt);
        opt.value = val;
        statusSelect.append(opt);
      }
      statusSelect.value = 'ativa';
      turmaRow.hidden = true;
      reativarRow.hidden = true;
      $('ind-dlg-comp-row').hidden = true;
      $('ind-dialog-confirm').textContent = 'Confirmar conferência';
    } else if (modo === 'encerrar') {
      title.textContent = 'Encerrar vínculo';
      desc.textContent = `${par} · Versão ${vinculo.versao}. O encerramento preserva o histórico append-only.`;
      for (const [val, txt] of [['encerrada', 'Encerrada'], ['cancelada', 'Cancelada']]) {
        const opt = el('option', '', txt);
        opt.value = val;
        statusSelect.append(opt);
      }
      statusSelect.value = 'encerrada';
      turmaRow.hidden = true;
      reativarRow.hidden = true;
      $('ind-dlg-comp-row').hidden = false;
      $('ind-dialog-confirm').textContent = 'Confirmar encerramento';
    } else {
      title.textContent = 'Corrigir vínculo';
      desc.textContent = `${par} · Versão ${vinculo.versao}.`;
      for (const [val, txt] of Object.entries(STATUS_VINCULO_LABEL)) {
        const opt = el('option', '', txt);
        opt.value = val;
        statusSelect.append(opt);
      }
      statusSelect.value = vinculo.status;
      turmaRow.hidden = vinculo.tipo !== 'organizador_turma';
      reativarRow.hidden = false;
      $('ind-dlg-comp-row').hidden = false;
      $('ind-dialog-confirm').textContent = 'Salvar correção';
    }

    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.open = true;
    motivoInput.focus();
  };

  const criarCardVinculo = v => {
    const li = el('li', 'ind-item');
    const head = el('div', 'ind-item-head');
    const conector = v.tipo === 'irmaos' ? ' ↔ ' : ' → ';
    const titulo = `${nomeAluno(v.indicador_aluno_id)}${conector}${nomeAluno(v.indicado_aluno_id)}`;
    head.append(el('p', 'ind-item-title', titulo));

    const badges = el('div', 'ind-badges');
    badges.append(badge(PROGRAMA_LABEL[v.tipo] || v.tipo, 'info'));
    if (v.tipo === 'irmaos') {
      badges.append(badge('Simétrico (grupo familiar)', 'ok'));
    }
    badges.append(badge(STATUS_VINCULO_LABEL[v.status] || v.status, varianteStatusVinculo(v.status, false)));
    if (v.origem_legado_ambigua) {
      badges.append(badge('Legado ambíguo', 'warn'));
    }
    head.append(badges);
    li.append(head);

    const meta = el('div', 'ind-item-meta');
    const periodo = v.competencia_final
      ? `${compParaMes(v.competencia_inicial)} até ${compParaMes(v.competencia_final)}`
      : `A partir de ${compParaMes(v.competencia_inicial)}`;
    meta.append(el('span', '', `Vigência: ${periodo}`));
    if (v.turma_id) meta.append(el('span', '', `Turma: ${v.turma_id}`));
    meta.append(el('span', '', `Versão: ${v.versao}`));
    if (v.perda_confirmada_ciclo) {
      meta.append(el('span', '', `Perda no ciclo: ${compParaMes(v.perda_confirmada_ciclo)}`));
    }
    li.append(meta);
    li.append(el('p', '', `Motivo: ${v.motivo}`));
    if (v.tipo === 'irmaos') {
      li.append(el('p', '', 'Benefício simétrico: aplica-se a ambos/todos os integrantes elegíveis do grupo familiar (5% para 2 · 10% para 3+).'));
    }

    const indInfo = state.alunosMap.get(v.indicado_aluno_id);
    const dirInfo = state.alunosMap.get(v.indicador_aluno_id);
    if (indInfo?.contatoCompartilhado || dirInfo?.contatoCompartilhado) {
      li.append(el('p', '', 'Identificação segura por UUID: alunos compartilham o mesmo contato.'));
    }

    const actions = el('div', 'ind-actions');
    if (v.origem_legado_ambigua || v.status === 'suspensa_conferencia') {
      const btnConf = el('button', 'btn dark', 'Conferir legado');
      btnConf.type = 'button';
      btnConf.addEventListener('click', () => abrirDialogAcao('conferir', v));
      actions.append(btnConf);
    }
    if (!['encerrada', 'cancelada'].includes(v.status)) {
      const btnCorrigir = el('button', 'btn outline', 'Corrigir');
      btnCorrigir.type = 'button';
      btnCorrigir.addEventListener('click', () => abrirDialogAcao('corrigir', v));

      const btnEnc = el('button', 'btn outline', 'Encerrar');
      btnEnc.type = 'button';
      btnEnc.addEventListener('click', () => abrirDialogAcao('encerrar', v));
      actions.append(btnCorrigir, btnEnc);
    }
    if (actions.childNodes.length) li.append(actions);
    return li;
  };

  const renderVinculos = () => {
    const busca = $('ind-busca').value.trim().toLowerCase();
    const filtro = $('ind-filtro-status').value;
    const list = $('ind-vinculos-list');
    list.replaceChildren();

    const filtrados = state.vinculos.filter(v => {
      if (filtro === 'legado' && !v.origem_legado_ambigua && v.status !== 'suspensa_conferencia') return false;
      if (filtro && filtro !== 'legado' && v.status !== filtro) return false;
      if (!busca) return true;
      const a1 = state.alunosMap.get(v.indicador_aluno_id);
      const a2 = state.alunosMap.get(v.indicado_aluno_id);
      const hay = [
        a1?.nome, a1?.email, a1?.sufixo,
        a2?.nome, a2?.email, a2?.sufixo,
        v.turma_id, v.motivo, v.tipo, v.status,
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(busca);
    });

    for (const v of filtrados) list.append(criarCardVinculo(v));
    $('ind-vinculos-empty').hidden = filtrados.length > 0;
  };

  const render = () => {
    comercial(state);
    const ativos = state.vinculos.filter(v =>
      ['ativa', 'em_tolerancia', 'perda_confirmada', 'suspensa_conferencia', 'aguardando_primeiro_pagamento'].includes(v.status),
    );
    const legados = state.vinculos.filter(v =>
      v.origem_legado_ambigua || v.status === 'suspensa_conferencia',
    );
    const divergenciasPix = state.divergencias.filter(d =>
      d.divergencia_pix || d.requer_conferencia_legado || d.requer_conferencia_docente || d.fora_faixa_pix,
    );

    $('ind-kpi-ativos').textContent = String(ativos.length);
    $('ind-kpi-legados').textContent = String(legados.length);
    $('ind-kpi-legado-card').dataset.alert = String(legados.length > 0);
    const qtdPendPix = divergenciasPix.filter(d => d.divergencia_pix || d.fora_faixa_pix || d.requer_conferencia_docente).length;
    $('ind-kpi-divergencias').textContent = String(qtdPendPix);
    $('ind-kpi-pix-card').dataset.alert = String(qtdPendPix > 0);
    $('ind-kpi-feriados').textContent = String(state.feriados.length);

    // Legados
    const legList = $('ind-legados-list');
    legList.replaceChildren();
    for (const v of legados) {
      const li = el('li', 'ind-item');
      const head = el('div', 'ind-item-head');
      head.append(el('p', 'ind-item-title', `${nomeAluno(v.indicador_aluno_id)} → ${nomeAluno(v.indicado_aluno_id)}`));
      head.append(badge('Conferência obrigatória', 'warn'));
      li.append(head, el('p', '', v.motivo));
      const actions = el('div', 'ind-actions');
      const b = el('button', 'btn dark', 'Conferir legado');
      b.type = 'button';
      b.addEventListener('click', () => abrirDialogAcao('conferir', v));
      actions.append(b);
      li.append(actions);
      legList.append(li);
    }
    $('ind-legados-empty').hidden = legados.length > 0;

    // Divergências Pix e conferências pendentes
    const divList = $('ind-divergencias-list');
    divList.replaceChildren();
    for (const raw of divergenciasPix) {
      const d = normalizarCompetenciaObj(raw);
      const li = el('li', 'ind-item');
      const head = el('div', 'ind-item-head');
      head.append(el('p', 'ind-item-title', `${nomeAluno(d.alunoId)} · ${compParaMes(d.competencia)}`));
      const badgeLabel = d.divergenciaPix
        ? 'Divergência Pix'
        : d.foraFaixaPix || d.statusCompetencia === 'aguardando_conferencia_valor'
          ? 'Fora da faixa Pix'
          : d.statusCompetencia === 'aguardando_conferencia_base'
            ? 'Conferência de base'
            : 'Legado pendente';
      const badgeVar = (d.divergenciaPix || d.foraFaixaPix || d.statusCompetencia === 'aguardando_conferencia_valor')
        ? 'danger'
        : 'warn';
      head.append(badge(badgeLabel, badgeVar));
      li.append(head);
      if (d.divergenciaPix) {
        li.append(el(
          'p',
          '',
          `Pix emitido: ${moeda(d.pixEmitidoCentavos)} · Cálculo atual: ${moeda(d.totalCentavos)} (${d.percentualAplicado}%). O Pix emitido não foi alterado automaticamente.`,
        ));
      } else if (d.foraFaixaPix || d.statusCompetencia === 'aguardando_conferencia_valor') {
        li.append(el(
          'p',
          '',
          `Valor calculado ${moeda(d.totalCentavos)} ficou fora da faixa Pix (R$ 5,00–R$ 10.000,00). Nenhum Pix foi emitido nem arredondado para o piso.`,
        ));
      } else if (d.statusCompetencia === 'aguardando_conferencia_base') {
        li.append(el(
          'p',
          '',
          'Base contratada pendente de conferência docente (evita reaplicar desconto sobre valor líquido de renovação).',
        ));
      } else {
        li.append(el('p', '', 'Aguardando conferência docente antes de aplicar desconto automático.'));
      }
      divList.append(li);
    }
    $('ind-divergencias-empty').hidden = divergenciasPix.length > 0;

    // Vínculos
    renderVinculos();

    // Competências apuradas
    const compBody = $('ind-competencias-body');
    compBody.replaceChildren();
    for (const raw of state.competencias) {
      const c = normalizarCompetenciaObj(raw);
      const tr = compBody.insertRow();
      tr.insertCell().textContent = compParaMes(c.competencia);
      tr.insertCell().textContent = nomeAluno(c.alunoId);
      tr.insertCell().textContent = c.ajusteManualCentavos != null
        ? `${moeda(c.baseCentavos)} → ${moeda(c.baseAjustadaCentavos)}`
        : moeda(c.baseCentavos);
      tr.insertCell().textContent = c.statusCompetencia === 'recesso_preservado'
        ? (c.reservaJulhoOpcionalCentavos != null
          ? `Recesso (reserva opcional 20%: ${moeda(c.reservaJulhoOpcionalCentavos)})`
          : 'Recesso de julho')
        : `${PROGRAMA_LABEL[c.programaAplicado] || c.programaAplicado} (${c.percentualAplicado}% · −${moeda(c.descontoCentavos)})`;
      tr.insertCell().textContent = c.statusCompetencia === 'recesso_preservado' ? 'Sem mensalidade' : moeda(c.totalCentavos);
      const statusCell = tr.insertCell();
      statusCell.append(badge(
        STATUS_COMP_LABEL[c.statusCompetencia] || c.statusCompetencia,
        varianteStatusComp(c.statusCompetencia, c.divergenciaPix, c.requerConferenciaLegado, c.foraFaixaPix),
      ));
    }
    $('ind-competencias-empty').hidden = state.competencias.length > 0;

    // Planos de base bruta e recesso
    const planosBody = $('ind-planos-base-body');
    if (planosBody) {
      planosBody.replaceChildren();
      for (const pb of state.planosBase) {
        const tr = planosBody.insertRow();
        tr.insertCell().textContent = nomeAluno(pb.aluno_id);
        tr.insertCell().textContent = pb.valor_bruto_centavos != null
          ? `${moeda(pb.valor_bruto_centavos)}${pb.base_confiavel ? '' : ' (conferir)'}`
          : 'Não confirmada';
        const contratoCell = tr.insertCell();
        contratoCell.append(badge(
          pb.recesso_julho ? 'Com recesso de julho' : 'Legado (sem recesso)',
          pb.recesso_julho ? 'info' : 'neutral',
        ));
        tr.insertCell().textContent = pb.retorno_agosto_confirmado ? 'Confirmado' : 'Pendente';
        tr.insertCell().textContent = pb.turma_id || '—';
      }
      if ($('ind-planos-base-empty')) $('ind-planos-base-empty').hidden = state.planosBase.length > 0;
    }

    // Reservas opcionais de julho
    const reservasBody = $('ind-reservas-julho-body');
    if (reservasBody) {
      reservasBody.replaceChildren();
      for (const rj of state.reservasJulho) {
        const tr = reservasBody.insertRow();
        tr.insertCell().textContent = String(rj.ano || '—');
        tr.insertCell().textContent = nomeAluno(rj.aluno_id);
        tr.insertCell().textContent = `${moeda(rj.valor_centavos)} (${rj.percentual ?? 20}%)`;
        const stCell = tr.insertCell();
        const stLabel = { emitida: 'Emitida', paga: 'Paga', cancelada: 'Cancelada', estornada: 'Estornada' }[rj.status] || rj.status || '—';
        stCell.append(badge(stLabel, rj.status === 'paga' ? 'ok' : rj.status === 'emitida' ? 'info' : 'neutral'));
      }
      if ($('ind-reservas-julho-empty')) $('ind-reservas-julho-empty').hidden = state.reservasJulho.length > 0;
    }

    // Feriados
    const ferBody = $('ind-feriados-body');
    ferBody.replaceChildren();
    for (const f of state.feriados) {
      const tr = ferBody.insertRow();
      tr.insertCell().textContent = dataBR(f.data);
      const escopoTxt = f.escopo === 'municipal'
        ? `Municipal (${f.uf}/${f.municipio})`
        : f.escopo === 'estadual'
          ? `Estadual (${f.uf})`
          : 'Nacional';
      tr.insertCell().textContent = escopoTxt;
      tr.insertCell().textContent = f.nome;
    }
    $('ind-feriados-empty').hidden = state.feriados.length > 0;

    // Avisos simulados
    const avList = $('ind-avisos-list');
    avList.replaceChildren();
    for (const a of state.avisos) {
      const li = el('li', 'ind-item');
      const head = el('div', 'ind-item-head');
      head.append(el('p', 'ind-item-title', `${nomeAluno(a.aluno_id)} · ${compParaMes(a.competencia)}`));
      const badges = el('div', 'ind-badges');
      badges.append(badge(CATEGORIA_AVISO_LABEL[a.motivo_categoria] || a.motivo_categoria, 'info'));
      badges.append(badge('Simulação local', 'neutral'));
      head.append(badges);
      li.append(head);
      li.append(el('p', '', a.mensagem_aluno));
      li.append(el('p', '', `Registrado em ${dataBR(a.criado_em)} · Anonimizado (${a.percentual_anterior}% → ${a.percentual_novo}%)`));
      avList.append(li);
    }
    $('ind-avisos-empty').hidden = state.avisos.length > 0;

    // Histórico
    const histBody = $('ind-historico-body');
    histBody.replaceChildren();
    for (const h of state.historico) {
      const tr = histBody.insertRow();
      tr.insertCell().textContent = dataBR(h.criado_em);
      tr.insertCell().textContent = ACAO_HISTORICO_LABEL[h.acao] || h.acao;
      tr.insertCell().textContent = h.competencia ? compParaMes(h.competencia) : '—';
      tr.insertCell().textContent = h.motivo;
      tr.insertCell().textContent = h.origem;
    }
    $('ind-historico-empty').hidden = state.historico.length > 0;

    // Selects de alunos
    for (const id of ['ind-indicador', 'ind-indicado', 'ind-previa-aluno', 'ind-aviso-aluno', 'ind-plano-aluno', 'ind-reserva-aluno']) {
      popularSelectAlunos($(id));
    }
    popularSelectAlunos($('ind-sinc-aluno'), { labelVazio: 'Todos os alunos com vínculos' });
  };

  const carregar = async () => {
    if (denied) return;
    const turn = ++generation;
    setStatus('Carregando painel de indicações…');
    try {
      const access = await api.getAccess();
      if (turn !== generation || denied) return;
      if (access.status !== 'professor') {
        bloquearAcesso('ACESSO_NEGADO');
        return;
      }

      const [alunos, lista, divergencias, feriados, avisos, historico] = await Promise.all([
        api.listStudents(),
        rpc('listar'),
        rpc('listar_divergencias_pix'),
        rpc('listar_feriados'),
        rpc('listar_avisos'),
        rpc('listar_historico', { limite: 50 }),
      ]);
      if (turn !== generation || denied) return;

      state = {
        alunos: Array.isArray(alunos) ? alunos : [],
        alunosMap: montarMapaAlunos(Array.isArray(alunos) ? alunos : []),
        vinculos: Array.isArray(lista?.vinculos) ? lista.vinculos : [],
        competencias: Array.isArray(lista?.competencias) ? lista.competencias : [],
        planosBase: Array.isArray(lista?.planosBase) ? lista.planosBase : [],
        reservasJulho: Array.isArray(lista?.reservasJulho) ? lista.reservasJulho : [],
        divergencias: Array.isArray(divergencias) ? divergencias : [],
        feriados: Array.isArray(feriados) ? feriados : [],
        avisos: Array.isArray(avisos) ? avisos : [],
        historico: Array.isArray(historico) ? historico : [],
      };
      deniedSection.hidden = true;
      fallbackSection.hidden = true;
      contentSection.hidden = false;
      render();
      setStatus('');
    } catch (error) {
      if (turn !== generation || denied) return;
      if (isAcessoNegado(error)) {
        bloquearAcesso(error);
        return;
      }
      if (isFuncaoAusente(error)) {
        contentSection.hidden = true;
        deniedSection.hidden = true;
        fallbackSection.hidden = false;
        setStatus('Migração 0036 ainda não aplicada neste ambiente.', 'warn');
        return;
      }
      setStatus(formatarErroIndicacoes(error), 'danger');
    }
  };

  // Menu lateral responsivo
  const mobile = globalThis.matchMedia?.('(max-width: 850px)');
  const setMenu = aberto => {
    menuBtn.setAttribute('aria-expanded', String(aberto));
    root.classList.toggle('ind-collapsed', !aberto);
  };
  if (mobile) {
    setMenu(!mobile.matches);
    mobile.addEventListener('change', () => setMenu(!mobile.matches));
  }
  menuBtn.addEventListener('click', () => setMenu(menuBtn.getAttribute('aria-expanded') !== 'true'));

  // Alternância de campos dinâmicos
  const atualizarCamposTipo = () => {
    const isOrg = $('ind-tipo').value === 'organizador_turma';
    $('ind-turma-row').hidden = !isOrg;
    $('ind-turma').required = isOrg;
  };
  $('ind-tipo').addEventListener('change', atualizarCamposTipo);
  atualizarCamposTipo();

  const atualizarCamposFeriado = () => {
    const esc = $('ind-feriado-escopo').value;
    $('ind-feriado-uf-row').hidden = esc === 'nacional';
    $('ind-feriado-mun-row').hidden = esc !== 'municipal';
  };
  $('ind-feriado-escopo').addEventListener('change', atualizarCamposFeriado);
  atualizarCamposFeriado();

  // Competência padrão atual
  const hoje = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const mesAtual = hoje.slice(0, 7);
  if (!$('ind-comp-inicial').value) $('ind-comp-inicial').value = mesAtual;
  if (!$('ind-previa-comp').value) $('ind-previa-comp').value = mesAtual;
  if (!$('ind-aviso-comp').value) $('ind-aviso-comp').value = mesAtual;
  if ($('ind-sinc-comp') && !$('ind-sinc-comp').value) $('ind-sinc-comp').value = mesAtual;
  if ($('ind-sinc-ref') && !$('ind-sinc-ref').value) $('ind-sinc-ref').value = hoje;

  // Filtros
  $('ind-busca').addEventListener('input', renderVinculos);
  $('ind-filtro-status').addEventListener('change', renderVinculos);
  $('ind-refresh').addEventListener('click', () => void carregar());

  // Limpeza de acao_key quando o usuário altera campos do formulário de criação
  $('ind-form-vinculo').addEventListener('input', () => limparAcaoKey('criar_vinculo'));
  $('ind-form-vinculo').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || denied) return;
    const fb = $('ind-form-feedback');
    const indicador = $('ind-indicador').value;
    const indicado = $('ind-indicado').value;
    const tipo = $('ind-tipo').value;
    const turma = $('ind-turma').value.trim();
    const comp = $('ind-comp-inicial').value;
    const motivo = $('ind-motivo').value.trim();
    const origemLegado = $('ind-origem-legado').checked;

    if (!indicador || !indicado) {
      fb.textContent = 'Selecione o aluno indicador e o aluno indicado.';
      return;
    }
    if (indicador === indicado) {
      fb.textContent = 'Não é permitido vincular um aluno como indicador de si mesmo.';
      setStatus(fb.textContent, 'danger');
      return;
    }
    if (tipo === 'organizador_turma' && !turma) {
      fb.textContent = 'Informe a turma para o programa de organizador.';
      return;
    }
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(comp)) {
      fb.textContent = 'Escolha uma competência inicial válida.';
      return;
    }
    if (motivo.length < 3) {
      fb.textContent = 'Informe um motivo entre 3 e 500 caracteres.';
      return;
    }

    busy = true;
    $('ind-btn-criar').disabled = true;
    fb.textContent = 'Salvando vínculo…';
    try {
      const payload = {
        acao_key: obterAcaoKey('criar_vinculo', 'vinc'),
        tipo,
        indicador_aluno_id: indicador,
        indicado_aluno_id: indicado,
        competencia_inicial: `${comp}-01`,
        motivo,
        origem_legado_ambigua: origemLegado,
      };
      if (tipo === 'organizador_turma') payload.turma_id = turma;
      if (origemLegado) payload.status = 'suspensa_conferencia';

      await rpc('criar_vinculo', payload);
      limparAcaoKey('criar_vinculo');
      $('ind-form-vinculo').reset();
      $('ind-comp-inicial').value = mesAtual;
      atualizarCamposTipo();
      fb.textContent = 'Vínculo registrado.';
      setStatus('Vínculo registrado com histórico append-only.', 'ok');
      await carregar();
    } catch (error) {
      if (isAcessoNegado(error)) {
        bloquearAcesso(error);
        return;
      }
      const msg = formatarErroIndicacoes(error);
      fb.textContent = msg;
      setStatus(msg, 'danger');
    } finally {
      busy = false;
      $('ind-btn-criar').disabled = false;
    }
  });

  // Dialog de correção / conferência / encerramento
  $('ind-dialog-cancel').addEventListener('click', () => {
    dialogContext = null;
    dialog.close();
  });
  $('ind-dialog-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!dialogContext || busy || denied) return;
    const fb = $('ind-dialog-feedback');
    const motivo = $('ind-dlg-motivo').value.trim();
    if (motivo.length < 3) {
      fb.textContent = 'Informe um motivo entre 3 e 500 caracteres.';
      return;
    }

    const { modo, vinculo, slot } = dialogContext;
    const acao = modo === 'conferir' ? 'conferir_legado' : modo === 'encerrar' ? 'encerrar_vinculo' : 'corrigir_vinculo';
    const payload = {
      id: vinculo.id,
      versao_esperada: vinculo.versao,
      acao_key: obterAcaoKey(slot, modo),
      motivo,
    };
    if (modo === 'conferir') {
      payload.status = $('ind-dlg-status').value;
    } else if (modo === 'encerrar') {
      payload.status_final = $('ind-dlg-status').value;
      const compFinal = $('ind-dlg-comp-final').value;
      if (compFinal) payload.competencia_final = `${compFinal}-01`;
    } else {
      payload.status = $('ind-dlg-status').value;
      const compFinal = $('ind-dlg-comp-final').value;
      payload.competencia_final = compFinal ? `${compFinal}-01` : null;
      if (vinculo.tipo === 'organizador_turma') {
        payload.turma_id = $('ind-dlg-turma').value.trim() || vinculo.turma_id;
      }
      payload.reativar_subsequente = $('ind-dlg-reativar').checked;
    }

    busy = true;
    $('ind-dialog-confirm').disabled = true;
    fb.textContent = 'Salvando…';
    try {
      await rpc(acao, payload);
      limparAcaoKey(slot);
      dialogContext = null;
      dialog.close();
      setStatus('Alteração registrada no histórico.', 'ok');
      await carregar();
    } catch (error) {
      if (isAcessoNegado(error)) {
        bloquearAcesso(error);
        return;
      }
      fb.textContent = formatarErroIndicacoes(error);
    } finally {
      busy = false;
      $('ind-dialog-confirm').disabled = false;
    }
  });

  // Prévia / Recalcular competência
  const limparAjusteChk = $('ind-calc-limpar-ajuste');
  if (limparAjusteChk) {
    limparAjusteChk.addEventListener('change', () => {
      if (limparAjusteChk.checked) $('ind-previa-ajuste').value = '';
    });
    $('ind-previa-ajuste')?.addEventListener('input', () => {
      if ($('ind-previa-ajuste').value.trim()) limparAjusteChk.checked = false;
    });
  }
  const montarPayloadPrevia = () => {
    const alunoId = $('ind-previa-aluno').value;
    const comp = $('ind-previa-comp').value;
    const base = paraCentavos($('ind-previa-base').value);
    const ajuste = paraCentavos($('ind-previa-ajuste').value);
    const limparAjuste = Boolean($('ind-calc-limpar-ajuste')?.checked);
    const arredondamento = $('ind-previa-arred').value;
    if (!alunoId) return { erro: 'Selecione um aluno.' };
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(comp)) return { erro: 'Escolha uma competência válida.' };
    if (Number.isNaN(base)) return { erro: 'Valor-base inválido. Use formato como 250,00.' };
    if (Number.isNaN(ajuste)) return { erro: 'Ajuste manual inválido. Deixe em branco para manter a base.' };
    const payload = {
      aluno_id: alunoId,
      competencia: `${comp}-01`,
      arredondamento,
    };
    if (base !== null) payload.base_centavos = base;
    if (ajuste !== null) payload.ajuste_manual_centavos = ajuste;
    else if (limparAjuste) payload.limpar_ajuste = true;
    return { payload };
  };

  $('ind-form-previa').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || denied) return;
    const fb = $('ind-previa-feedback');
    const { payload, erro } = montarPayloadPrevia();
    if (erro) {
      fb.textContent = erro;
      return;
    }
    busy = true;
    fb.textContent = 'Calculando prévia…';
    try {
      const resultado = await rpc('previa_competencia', payload);
      let exibicao = resultado;
      // Sanity check usando o motor JS puro quando há base conhecida
      if (
        resultado
        && resultado.statusCompetencia !== 'recesso_preservado'
        && resultado.statusCompetencia !== 'aguardando_conferencia_base'
        && !resultado.requerConferenciaLegado
        && resultado.baseCentavos > 0
      ) {
        const check = calcularComposicaoMensalidade({
          alunoId: resultado.alunoId,
          baseCentavos: resultado.baseCentavos,
          ajusteManualCentavos: resultado.ajusteManualCentavos ?? null,
          beneficiosElegiveis: {
            indicadosPagos: resultado.programaAplicado === 'indicacao_comum' ? Math.round(resultado.percentualAplicado / 10) : 0,
            organizadosEmDia: resultado.programaAplicado === 'organizador_turma'
              ? ({ 5: 2, 10: 3, 15: 4 }[resultado.percentualAplicado] || 0)
              : 0,
            totalIrmaos: resultado.programaAplicado === 'irmaos'
              ? ({ 5: 2, 10: 3 }[resultado.percentualAplicado] || 1)
              : 1,
          },
          arredondamento: resultado.arredondamento || 'nearest',
        });
        const foraFaixa = Boolean(
          resultado.foraFaixaPix
          || resultado.statusCompetencia === 'aguardando_conferencia_valor'
          || check.foraFaixaPix
          || check.statusCompetencia === 'aguardando_conferencia_valor',
        );
        if (foraFaixa) {
          exibicao = {
            ...resultado,
            foraFaixaPix: true,
            bloquearPix: true,
            requerConferenciaDocente: true,
            statusCompetencia: resultado.statusCompetencia === 'calculada' ? 'aguardando_conferencia_valor' : resultado.statusCompetencia,
          };
          fb.textContent = 'Atenção: valor final fora da faixa Pix (R$ 5,00–R$ 10.000,00) — requer conferência docente, sem emissão de Pix.';
        } else if (check.totalCentavos !== resultado.totalCentavos) {
          fb.textContent = 'Atenção: diferença entre prévia do servidor e motor local.';
        } else {
          fb.textContent = 'Prévia conferida com o motor de cálculo.';
        }
      } else if (resultado?.statusCompetencia === 'aguardando_conferencia_base') {
        fb.textContent = 'Base pendente de conferência docente — confirme a base bruta antes de emitir Pix.';
      } else if (resultado?.statusCompetencia === 'recesso_preservado') {
        fb.textContent = 'Recesso de julho preservado (sem mensalidade regular).';
      } else {
        fb.textContent = 'Prévia atualizada.';
      }
      renderComposicao($('ind-previa-resultado'), exibicao, { titulo: 'Prévia da composição' });
    } catch (error) {
      if (isAcessoNegado(error)) {
        bloquearAcesso(error);
        return;
      }
      fb.textContent = formatarErroIndicacoes(error);
    } finally {
      busy = false;
    }
  });

  $('ind-form-previa').addEventListener('input', () => limparAcaoKey('recalcular'));
  $('ind-btn-recalcular').addEventListener('click', async () => {
    if (busy || denied) return;
    const fb = $('ind-previa-feedback');
    const { payload, erro } = montarPayloadPrevia();
    if (erro) {
      fb.textContent = erro;
      return;
    }
    const motivo = $('ind-previa-motivo').value.trim();
    if (motivo.length < 3) {
      fb.textContent = 'Informe um motivo entre 3 e 500 caracteres para gravar o cálculo.';
      return;
    }
    busy = true;
    fb.textContent = 'Gravando competência…';
    try {
      const res = await rpc('recalcular_competencia', {
        ...payload,
        acao_key: obterAcaoKey('recalcular', 'calc'),
        motivo,
      });
      limparAcaoKey('recalcular');
      if (res?.calculo) {
        renderComposicao($('ind-previa-resultado'), res.calculo, { titulo: 'Competência gravada' });
      }
      fb.textContent = 'Cálculo gravado.';
      setStatus('Competência gravada com histórico append-only.', 'ok');
      await carregar();
    } catch (error) {
      if (isAcessoNegado(error)) {
        bloquearAcesso(error);
        return;
      }
      fb.textContent = formatarErroIndicacoes(error);
    } finally {
      busy = false;
    }
  });

  // Conferência de base bruta e recesso de julho (configurar_plano_beneficio)
  const formPlanoBase = $('ind-form-plano-base');
  if (formPlanoBase) {
    $('ind-plano-aluno')?.addEventListener('change', () => {
      limparAcaoKey('plano_base');
      const alunoId = $('ind-plano-aluno').value;
      const existente = state.planosBase.find(pb => pb.aluno_id === alunoId);
      formPlanoBase.reset();
      $('ind-plano-aluno').value = alunoId;
      $('ind-plano-feedback').textContent = '';
      if (!existente) return;
      $('ind-plano-base').value = existente.valor_bruto_centavos != null ? (existente.valor_bruto_centavos / 100).toFixed(2) : '';
      $('ind-plano-turma').value = existente.turma_id || '';
      if ($('ind-plano-uf')) $('ind-plano-uf').value = existente.uf || 'MG';
      if ($('ind-plano-municipio')) $('ind-plano-municipio').value = existente.municipio || 'Congonhas';
      $('ind-plano-recesso').checked = Boolean(existente.recesso_julho);
      $('ind-plano-retorno-agosto').checked = Boolean(existente.retorno_agosto_confirmado);
      $('ind-plano-confiavel').checked = existente.base_confiavel !== false;
    });
    formPlanoBase.addEventListener('input', () => limparAcaoKey('plano_base'));
    formPlanoBase.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy || denied) return;
      const fb = $('ind-plano-feedback');
      const alunoId = $('ind-plano-aluno').value;
      const baseCentavos = paraCentavos($('ind-plano-base').value);
      const turma = $('ind-plano-turma').value.trim();
      const uf = ($('ind-plano-uf')?.value || '').trim().toUpperCase() || 'MG';
      const municipio = ($('ind-plano-municipio')?.value || '').trim() || 'Congonhas';
      const recessoJulho = $('ind-plano-recesso').checked;
      const retornoAgosto = $('ind-plano-retorno-agosto').checked;
      const baseConfiavel = $('ind-plano-confiavel').checked;
      const motivo = $('ind-plano-motivo').value.trim();

      if (!alunoId) {
        fb.textContent = 'Selecione o aluno.';
        return;
      }
      if (baseCentavos === null || Number.isNaN(baseCentavos)) {
        fb.textContent = 'Informe uma base bruta contratada válida em reais (ex.: 250.00).';
        return;
      }
      if (motivo.length < 3) {
        fb.textContent = 'Informe um motivo entre 3 e 500 caracteres.';
        return;
      }

      busy = true;
      $('ind-btn-salvar-plano').disabled = true;
      fb.textContent = 'Salvando base bruta e recesso…';
      try {
        await rpc('configurar_plano_beneficio', {
          acao_key: obterAcaoKey('plano_base', 'plano'),
          aluno_id: alunoId,
          valor_bruto_centavos: baseCentavos,
          base_confiavel: baseConfiavel,
          recesso_julho: recessoJulho,
          retorno_agosto_confirmado: retornoAgosto,
          turma_id: turma || null,
          uf,
          municipio,
          motivo,
        });
        limparAcaoKey('plano_base');
        $('ind-plano-motivo').value = '';
        fb.textContent = 'Base bruta e configuração de recesso salvas.';
        setStatus('Base bruta e recesso de julho atualizados com histórico.', 'ok');
        await carregar();
      } catch (error) {
        if (isAcessoNegado(error)) {
          bloquearAcesso(error);
          return;
        }
        const msg = formatarErroIndicacoes(error);
        fb.textContent = msg;
        setStatus(msg, 'danger');
      } finally {
        busy = false;
        $('ind-btn-salvar-plano').disabled = false;
      }
    });
  }

  // Reserva opcional de julho (20%) — emitir_reserva_julho
  const formReservaJulho = $('ind-form-reserva-julho');
  if (formReservaJulho) {
    $('ind-reserva-aluno').addEventListener('change', event => {
      const aluno = event.target.value;
      formReservaJulho.reset();
      event.target.value = aluno;
      $('ind-reserva-feedback').textContent = '';
      limparAcaoKey('reserva_julho');
    });
    formReservaJulho.addEventListener('input', () => limparAcaoKey('reserva_julho'));
    formReservaJulho.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy || denied) return;
      const fb = $('ind-reserva-feedback');
      const alunoId = $('ind-reserva-aluno').value;
      const ano = Number($('ind-reserva-ano').value || 2027);
      const vencimento = $('ind-reserva-venc').value;
      const motivo = $('ind-reserva-motivo').value.trim();

      if (!alunoId) {
        fb.textContent = 'Selecione o aluno.';
        return;
      }
      if (!Number.isInteger(ano) || ano < 2026 || ano > 2035) {
        fb.textContent = 'Informe um ano válido para o recesso.';
        return;
      }
      if (motivo.length < 3) {
        fb.textContent = 'Informe um motivo entre 3 e 500 caracteres.';
        return;
      }

      const confirma = typeof globalThis.confirm === 'function'
        ? globalThis.confirm(`Emitir cobrança avulsa separada de reserva opcional de julho (20%) para ${nomeAluno(alunoId)} em ${ano}? Esta cobrança não substitui nem abate a mensalidade integral de agosto.`)
        : true;
      if (!confirma) return;

      busy = true;
      $('ind-btn-reserva-julho').disabled = true;
      fb.textContent = 'Emitindo reserva opcional de julho…';
      try {
        const payload = {
          acao_key: obterAcaoKey('reserva_julho', 'resjul'),
          aluno_id: alunoId,
          ano,
          percentual: 20,
          motivo,
        };
        if (vencimento) payload.vencimento = vencimento;
        const res = await rpc('emitir_reserva_julho', payload);
        limparAcaoKey('reserva_julho');
        $('ind-reserva-motivo').value = '';
        const valorRes = res?.reserva?.valor_centavos != null ? ` (${moeda(res.reserva.valor_centavos)})` : '';
        fb.textContent = `Reserva opcional de julho emitida${valorRes}.`;
        setStatus(`Reserva opcional de julho emitida${valorRes} como cobrança avulsa separada.`, 'ok');
        await carregar();
      } catch (error) {
        if (isAcessoNegado(error)) {
          bloquearAcesso(error);
          return;
        }
        const msg = formatarErroIndicacoes(error);
        fb.textContent = msg;
        setStatus(msg, 'danger');
      } finally {
        busy = false;
        $('ind-btn-reserva-julho').disabled = false;
      }
    });
  }

  // Sincronização de elegibilidade / relógio (sincronizar_competencia)
  const formSincronizar = $('ind-form-sincronizar');
  if (formSincronizar) {
    formSincronizar.addEventListener('input', () => limparAcaoKey('sincronizar'));
    formSincronizar.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy || denied) return;
      const fb = $('ind-sinc-feedback');
      const alunoId = $('ind-sinc-aluno').value;
      const comp = $('ind-sinc-comp').value;
      const refData = $('ind-sinc-ref').value;
      const motivo = $('ind-sinc-motivo').value.trim();

      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(comp)) {
        fb.textContent = 'Escolha uma competência válida.';
        return;
      }
      if (motivo.length < 3) {
        fb.textContent = 'Informe um motivo entre 3 e 500 caracteres.';
        return;
      }

      busy = true;
      $('ind-btn-sincronizar').disabled = true;
      fb.textContent = 'Sincronizando elegibilidade…';
      try {
        const payload = {
          acao_key: obterAcaoKey('sincronizar', 'sync'),
          competencia: `${comp}-01`,
          motivo,
        };
        if (alunoId) payload.aluno_id = alunoId;
        if (refData) payload.referencia_data = refData;
        const res = await rpc('sincronizar_competencia', payload);
        limparAcaoKey('sincronizar');
        $('ind-sinc-motivo').value = '';
        const qtdVinc = res?.vinculosAtualizados ?? 0;
        const qtdCalc = Array.isArray(res?.calculos) ? res.calculos.length : 0;
        fb.textContent = `Sincronização concluída (${qtdVinc} vínculo(s) atualizado(s), ${qtdCalc} competência(s) recalculada(s)).`;
        setStatus('Elegibilidade e competências sincronizadas.', 'ok');
        await carregar();
      } catch (error) {
        if (isAcessoNegado(error)) {
          bloquearAcesso(error);
          return;
        }
        const msg = formatarErroIndicacoes(error);
        fb.textContent = msg;
        setStatus(msg, 'danger');
      } finally {
        busy = false;
        $('ind-btn-sincronizar').disabled = false;
      }
    });
  }

  // Feriados
  $('ind-form-feriado').addEventListener('input', () => limparAcaoKey('feriado'));
  $('ind-form-feriado').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || denied) return;
    const fb = $('ind-feriado-feedback');
    const data = $('ind-feriado-data').value;
    const escopo = $('ind-feriado-escopo').value;
    const uf = $('ind-feriado-uf').value.trim().toUpperCase();
    const municipio = $('ind-feriado-mun').value.trim();
    const nome = $('ind-feriado-nome').value.trim();
    const motivo = $('ind-feriado-motivo').value.trim();

    if (!data || !nome || motivo.length < 3) {
      fb.textContent = 'Preencha data, nome e motivo (3+ caracteres).';
      return;
    }
    if (escopo !== 'nacional' && !/^[A-Z]{2}$/.test(uf)) {
      fb.textContent = 'Informe a UF com 2 letras (ex.: MG).';
      return;
    }
    if (escopo === 'municipal' && municipio.length < 2) {
      fb.textContent = 'Informe o município.';
      return;
    }
    busy = true;
    fb.textContent = 'Salvando feriado…';
    try {
      await rpc('registrar_feriado', {
        acao_key: obterAcaoKey('feriado', 'fer'),
        data,
        escopo,
        uf: escopo === 'nacional' ? '' : uf,
        municipio: escopo === 'municipal' ? municipio : '',
        nome,
        ativo: true,
        motivo,
      });
      limparAcaoKey('feriado');
      $('ind-form-feriado').reset();
      atualizarCamposFeriado();
      fb.textContent = 'Feriado salvo.';
      setStatus('Feriado registrado no calendário.', 'ok');
      await carregar();
    } catch (error) {
      if (isAcessoNegado(error)) {
        bloquearAcesso(error);
        return;
      }
      fb.textContent = formatarErroIndicacoes(error);
    } finally {
      busy = false;
    }
  });

  // Avisos simulados
  $('ind-form-aviso').addEventListener('input', () => limparAcaoKey('aviso'));
  $('ind-form-aviso').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || denied) return;
    const fb = $('ind-aviso-feedback');
    const alunoId = $('ind-aviso-aluno').value;
    const comp = $('ind-aviso-comp').value;
    const pctAnt = Number($('ind-aviso-pct-ant').value || 0);
    const pctNovo = Number($('ind-aviso-pct-novo').value || 0);
    const cat = $('ind-aviso-cat').value;
    const motivo = $('ind-aviso-motivo').value.trim();

    if (!alunoId || !/^\d{4}-(0[1-9]|1[0-2])$/.test(comp) || motivo.length < 3) {
      fb.textContent = 'Selecione o aluno, competência e informe o motivo.';
      return;
    }
    busy = true;
    fb.textContent = 'Gerando aviso simulado…';
    try {
      await rpc('simular_aviso', {
        acao_key: obterAcaoKey('aviso', 'aviso'),
        aluno_id: alunoId,
        competencia: `${comp}-01`,
        tipo: cat === 'ciclo_beneficio_reativado' ? 'beneficio_reativado_ciclo' : cat === 'conferencia_docente' ? 'conferencia_docente' : 'alteracao_elegibilidade',
        percentual_anterior: pctAnt,
        percentual_novo: pctNovo,
        motivo_categoria: cat,
        motivo,
      });
      limparAcaoKey('aviso');
      $('ind-aviso-motivo').value = '';
      fb.textContent = 'Aviso simulado salvo localmente (sem envio externo).';
      setStatus('Aviso anonimizado simulado com sucesso.', 'ok');
      await carregar();
    } catch (error) {
      if (isAcessoNegado(error)) {
        bloquearAcesso(error);
        return;
      }
      fb.textContent = formatarErroIndicacoes(error);
    } finally {
      busy = false;
    }
  });

  // Limpeza imediata em pagehide
  const onPageHide = () => limparTudo({ mostrarNegado: false, mensagem: '' });
  root.ownerDocument.defaultView?.addEventListener('pagehide', onPageHide);

  return {
    carregar,
    limpar: limparTudo,
    destroy() {
      root.ownerDocument.defaultView?.removeEventListener('pagehide', onPageHide);
      limparTudo();
    },
  };
}

if (typeof document !== 'undefined') {
  const root = document.querySelector('[data-ind-docente]');
  if (root) {
    (async () => {
      try {
        const client = await getSessionClient();
        const api = createPortalApi(client);
        const panel = mountIndicacoesDocente({ root, client, api });
        await panel.carregar();
      } catch {
        const statusEl = document.getElementById('ind-status');
        if (statusEl) {
          statusEl.textContent = 'Não foi possível conectar ao portal agora.';
          statusEl.dataset.tone = 'danger';
        }
      }
    })();
  }
}
