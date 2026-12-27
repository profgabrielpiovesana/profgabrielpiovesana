import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  calcularComposicaoMensalidade,
  calcularReservaJulho,
  gerarAvisoAnonimizado,
} from '../../scripts/portal/indicacoes-motor.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const EVIDENCIAS_DIR = path.join(ROOT, 'local-dev', 'evidencias-0036');
const CHROME_BIN = process.env.CHROME_BIN || process.env.HOME + '/.cache/puppeteer/chrome/linux-156.0.8078.47/chrome-linux64/chrome';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

const ALUNOS = Object.freeze([
  { user_id: '11111111-1111-4111-8111-111111111101', nome: 'Ana Martins', email: 'ana.martins@exemplo.test', ativo: true },
  { user_id: '22222222-2222-4222-8222-222222222202', nome: 'Lucas Rocha', email: 'lucas.rocha@exemplo.test', ativo: true },
  { user_id: '33333333-3333-4333-8333-333333333303', nome: 'Clara Silva', email: 'familia.silva@exemplo.test', ativo: true },
  { user_id: '44444444-4444-4444-8444-444444444404', nome: 'Bruno Silva', email: 'familia.silva@exemplo.test', ativo: true },
  { user_id: '55555555-5555-4555-8555-555555555505', nome: 'Sofia Silva', email: 'sofia.silva@exemplo.test', ativo: true },
  { user_id: '66666666-6666-4666-8666-666666666606', nome: 'Pedro Alves', email: 'pedro.alves@exemplo.test', ativo: true },
]);

function criarEstadoMock() {
  const avisoInicial = gerarAvisoAnonimizado({
    alunoId: ALUNOS[0].user_id,
    competencia: '2027-03',
    tipo: 'alteracao_elegibilidade',
    percentualAnterior: 20,
    percentualNovo: 10,
    motivoCategoria: 'ciclo_beneficio_indisponivel',
    acaoKey: 'seed-aviso-01',
  });
  const avisoConferencia = gerarAvisoAnonimizado({
    alunoId: ALUNOS[0].user_id,
    competencia: '2027-04',
    tipo: 'conferencia_docente',
    percentualAnterior: 10,
    percentualNovo: 10,
    motivoCategoria: 'conferencia_docente',
    acaoKey: 'seed-aviso-02',
  });

  return {
    mode: 'ok', // 'ok' | 'denied' | 'missing'
    role: 'professor', // 'professor' | 'aluno'
    currentAlunoId: ALUNOS[0].user_id,
    seq: 20,
    idem: new Map(),
    vinculos: [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01',
        tipo: 'indicacao_comum',
        indicador_aluno_id: ALUNOS[0].user_id,
        indicado_aluno_id: ALUNOS[1].user_id,
        turma_id: null,
        status: 'ativa',
        motivo: 'Indicação validada após 1ª mensalidade quitada em fevereiro',
        competencia_inicial: '2027-03-01',
        competencia_final: null,
        perda_confirmada_ciclo: null,
        reativar_subsequente: true,
        origem_legado_ambigua: false,
        versao: 1,
        criado_em: '2027-01-20T14:00:00.000Z',
        atualizado_em: '2027-01-20T14:00:00.000Z',
      },
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa02',
        tipo: 'irmaos',
        indicador_aluno_id: ALUNOS[2].user_id,
        indicado_aluno_id: ALUNOS[3].user_id,
        turma_id: null,
        status: 'ativa',
        motivo: 'Irmãos matriculados com o mesmo contato do responsável',
        competencia_inicial: '2027-02-01',
        competencia_final: null,
        perda_confirmada_ciclo: null,
        reativar_subsequente: true,
        origem_legado_ambigua: false,
        versao: 1,
        criado_em: '2027-01-22T15:30:00.000Z',
        atualizado_em: '2027-01-22T15:30:00.000Z',
      },
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa03',
        tipo: 'indicacao_comum',
        indicador_aluno_id: ALUNOS[0].user_id,
        indicado_aluno_id: ALUNOS[5].user_id,
        turma_id: null,
        status: 'suspensa_conferencia',
        motivo: 'Registro legado sem data inequívoca de vencimento',
        competencia_inicial: '2027-01-01',
        competencia_final: null,
        perda_confirmada_ciclo: null,
        reativar_subsequente: true,
        origem_legado_ambigua: true,
        versao: 1,
        criado_em: '2027-01-10T10:00:00.000Z',
        atualizado_em: '2027-01-10T10:00:00.000Z',
      },
    ],
    planosBase: [
      {
        aluno_id: ALUNOS[2].user_id,
        valor_bruto_centavos: 30000,
        base_confiavel: true,
        origem_base: 'docente_confirmada',
        recesso_julho: true,
        reserva_julho_pct: 20,
        retorno_agosto_confirmado: true,
        modalidade: 'turma-ifmg',
        turma_id: 'ifmg-manha',
        atualizado_em: '2027-01-25T10:00:00.000Z',
      },
      {
        aluno_id: ALUNOS[3].user_id,
        valor_bruto_centavos: 30000,
        base_confiavel: true,
        origem_base: 'docente_confirmada',
        recesso_julho: true,
        reserva_julho_pct: 20,
        retorno_agosto_confirmado: true,
        modalidade: 'turma-ifmg',
        turma_id: 'ifmg-manha',
        atualizado_em: '2027-01-25T10:05:00.000Z',
      },
    ],
    reservasJulho: [],
    competencias: [
      {
        aluno_id: ALUNOS[0].user_id,
        competencia: '2027-03-01',
        base_centavos: 40000,
        ajuste_manual_centavos: 35000,
        base_ajustada_centavos: 35000,
        programa_aplicado: 'indicacao_comum',
        percentual_aplicado: 10,
        desconto_centavos: 3500,
        total_centavos: 31500,
        arredondamento: 'nearest',
        fora_faixa_pix: false,
        requer_conferencia_legado: false,
        requer_conferencia_docente: false,
        recesso_julho: false,
        reserva_julho_opcional_centavos: null,
        pix_emitido_centavos: 28000,
        divergencia_pix: true,
        status_competencia: 'divergencia_pix',
      },
      {
        aluno_id: ALUNOS[0].user_id,
        competencia: '2027-02-01',
        base_centavos: 40000,
        ajuste_manual_centavos: null,
        base_ajustada_centavos: 40000,
        programa_aplicado: 'indicacao_comum',
        percentual_aplicado: 20,
        desconto_centavos: 8000,
        total_centavos: 32000,
        arredondamento: 'nearest',
        fora_faixa_pix: false,
        requer_conferencia_legado: false,
        requer_conferencia_docente: false,
        recesso_julho: false,
        reserva_julho_opcional_centavos: null,
        pix_emitido_centavos: 32000,
        divergencia_pix: false,
        status_competencia: 'congelada_pix',
      },
    ],
    feriados: [
      { data: '2027-01-01', escopo: 'nacional', uf: '', municipio: '', nome: 'Confraternização Universal', ativo: true },
      { data: '2027-03-26', escopo: 'nacional', uf: '', municipio: '', nome: 'Paixão de Cristo', ativo: true },
      { data: '2027-04-21', escopo: 'nacional', uf: '', municipio: '', nome: 'Tiradentes', ativo: true },
      { data: '2027-09-07', escopo: 'nacional', uf: '', municipio: '', nome: 'Independência do Brasil', ativo: true },
    ],
    avisos: [
      {
        aviso_id: avisoConferencia.avisoId,
        aluno_id: avisoConferencia.alunoId,
        competencia: '2027-04-01',
        tipo: avisoConferencia.tipo,
        percentual_anterior: avisoConferencia.percentualAnterior,
        percentual_novo: avisoConferencia.percentualNovo,
        motivo_categoria: avisoConferencia.motivoCategoria,
        mensagem_aluno: avisoConferencia.mensagem,
        canal_externo_simulado: 'portal_interno',
        status_simulacao: 'pendente_envio_simulado',
        anonimizado: true,
        criado_em: '2027-03-10T11:00:00.000Z',
      },
      {
        aviso_id: avisoInicial.avisoId,
        aluno_id: avisoInicial.alunoId,
        competencia: '2027-03-01',
        tipo: avisoInicial.tipo,
        percentual_anterior: avisoInicial.percentualAnterior,
        percentual_novo: avisoInicial.percentualNovo,
        motivo_categoria: avisoInicial.motivoCategoria,
        mensagem_aluno: avisoInicial.mensagem,
        canal_externo_simulado: 'portal_interno',
        status_simulacao: 'pendente_envio_simulado',
        anonimizado: true,
        criado_em: '2027-02-20T09:15:00.000Z',
      },
    ],
    historico: [
      {
        id: 2,
        aluno_id: ALUNOS[0].user_id,
        vinculo_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01',
        competencia: '2027-03-01',
        acao: 'calcular_competencia',
        origem: 'painel_docente',
        motivo: 'Fechamento de março com ajuste manual aplicado antes do desconto',
        criado_em: '2027-02-24T12:00:00.000Z',
      },
      {
        id: 1,
        aluno_id: ALUNOS[0].user_id,
        vinculo_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01',
        competencia: '2027-02-01',
        acao: 'criar_vinculo',
        origem: 'painel_docente',
        motivo: 'Indicação validada após 1ª mensalidade quitada em fevereiro',
        criado_em: '2027-01-20T14:00:00.000Z',
      },
    ],
  };
}

/**
 * Resolve o grupo simétrico (componente conexa não-direcionada) de irmãos elegíveis para `alunoId`.
 */
function resolverIrmaosSimetricos(state, alunoId, compStr) {
  const arestas = state.vinculos.filter(v =>
    v.tipo === 'irmaos' &&
    ['ativa', 'em_tolerancia'].includes(v.status) &&
    !v.origem_legado_ambigua &&
    String(v.competencia_inicial).slice(0, 7) <= compStr &&
    (!v.competencia_final || String(v.competencia_final).slice(0, 7) > compStr),
  );
  const adj = new Map();
  for (const v of arestas) {
    if (!adj.has(v.indicador_aluno_id)) adj.set(v.indicador_aluno_id, new Set());
    if (!adj.has(v.indicado_aluno_id)) adj.set(v.indicado_aluno_id, new Set());
    adj.get(v.indicador_aluno_id).add(v.indicado_aluno_id);
    adj.get(v.indicado_aluno_id).add(v.indicador_aluno_id);
  }
  if (!adj.has(alunoId)) return [];
  const visitados = new Set([alunoId]);
  const fila = [alunoId];
  while (fila.length > 0) {
    const atual = fila.shift();
    for (const viz of adj.get(atual) || []) {
      if (!visitados.has(viz)) {
        visitados.add(viz);
        fila.push(viz);
      }
    }
  }
  visitados.delete(alunoId);
  return [...visitados];
}

function executarCalculoMock(state, dados, persistir) {
  const alunoId = dados.aluno_id;
  const compStr = String(dados.competencia || '2027-03-01').slice(0, 7);
  const compDate = `${compStr}-01`;
  const planoBase = state.planosBase.find(pb => pb.aluno_id === alunoId) || null;
  const baseCentavos = dados.base_centavos != null
    ? Number(dados.base_centavos)
    : (planoBase?.valor_bruto_centavos ?? 40000);
  const existente = state.competencias.find(c => c.aluno_id === alunoId && c.competencia === compDate);
  const ajusteManualCentavos = dados.ajuste_manual_centavos != null
    ? Number(dados.ajuste_manual_centavos)
    : dados.limpar_ajuste === true
      ? null
      : (existente?.ajuste_manual_centavos ?? null);
  const contratoComRecessoJulho = Boolean(planoBase?.recesso_julho);
  const retornoAgostoConfirmado = Boolean(planoBase?.retorno_agosto_confirmado);
  const baseConfiavel = dados.base_centavos != null ? true : (planoBase ? planoBase.base_confiavel !== false : true);

  const ativosDirecionais = state.vinculos.filter(v =>
    v.indicador_aluno_id === alunoId &&
    ['ativa', 'em_tolerancia', 'suspensa_conferencia'].includes(v.status) &&
    String(v.competencia_inicial).slice(0, 7) <= compStr &&
    (!v.competencia_final || String(v.competencia_final).slice(0, 7) > compStr),
  );
  const irmaosLegado = state.vinculos.some(v =>
    v.tipo === 'irmaos' &&
    (v.indicador_aluno_id === alunoId || v.indicado_aluno_id === alunoId) &&
    (v.origem_legado_ambigua || v.status === 'suspensa_conferencia') &&
    String(v.competencia_inicial).slice(0, 7) <= compStr &&
    (!v.competencia_final || String(v.competencia_final).slice(0, 7) > compStr),
  );
  const legado = ativosDirecionais.some(v => v.origem_legado_ambigua || v.status === 'suspensa_conferencia') || irmaosLegado;
  const irmaosSimetricos = resolverIrmaosSimetricos(state, alunoId, compStr);

  const calc = calcularComposicaoMensalidade({
    alunoId,
    baseCentavos,
    ajusteManualCentavos,
    beneficiosElegiveis: {
      indicadosPagos: ativosDirecionais
        .filter(v => v.tipo === 'indicacao_comum' && !v.origem_legado_ambigua && v.status !== 'suspensa_conferencia')
        .map(v => v.indicado_aluno_id),
      organizadosEmDia: ativosDirecionais
        .filter(v => v.tipo === 'organizador_turma' && !v.origem_legado_ambigua && v.status !== 'suspensa_conferencia')
        .map(v => v.indicado_aluno_id),
      irmaosVinculados: irmaosSimetricos,
    },
    arredondamento: dados.arredondamento || 'nearest',
    origemLegadoAmbigua: legado,
    baseConfiavel,
    contratoComRecessoJulho,
    reservaJulhoPct: planoBase?.reserva_julho_pct ?? 20,
    competencia: compStr,
  });

  const pixEmitidoCentavos = existente?.pix_emitido_centavos ?? null;
  const divergenciaPix = pixEmitidoCentavos != null && (
    calc.statusCompetencia === 'recesso_preservado' ||
    (calc.totalCentavos != null && pixEmitidoCentavos !== calc.totalCentavos)
  );

  let statusCompetencia = calc.statusCompetencia;
  if (contratoComRecessoJulho && !retornoAgostoConfirmado && compStr.slice(5, 7) >= '08' && !divergenciaPix) {
    statusCompetencia = 'aguardando_retorno_agosto';
  } else if (divergenciaPix) {
    statusCompetencia = 'divergencia_pix';
  } else if (pixEmitidoCentavos != null && statusCompetencia === 'calculada') {
    statusCompetencia = 'congelada_pix';
  }

  const foraFaixaPix = Boolean(calc.foraFaixaPix);
  const requerConferenciaDocente = Boolean(
    calc.requerConferenciaDocente || divergenciaPix || foraFaixaPix || statusCompetencia === 'aguardando_retorno_agosto',
  );
  const bloquearPix = Boolean(
    calc.bloquearPix || divergenciaPix || foraFaixaPix || statusCompetencia === 'aguardando_retorno_agosto',
  );
  const recessoJulho = statusCompetencia === 'recesso_preservado';
  const reservaJulhoOpcionalCentavos = calc.reservaJulhoOpcionalCentavos ?? null;

  const result = {
    alunoId,
    competencia: compStr,
    baseCentavos: calc.baseCentavos,
    ajusteManualCentavos: calc.ajusteManualCentavos,
    baseAjustadaCentavos: calc.baseAjustadaCentavos,
    programaAplicado: calc.programaAplicado,
    percentualAplicado: calc.percentualAplicado,
    descontoCentavos: calc.descontoCentavos,
    totalCentavos: calc.totalCentavos,
    arredondamento: calc.arredondamento,
    foraFaixaPix,
    requerConferenciaLegado: legado,
    requerConferenciaDocente,
    bloquearPix,
    recessoJulho,
    reservaJulhoOpcionalCentavos,
    pixEmitidoCentavos,
    divergenciaPix,
    statusCompetencia,
  };

  if (persistir) {
    const row = {
      aluno_id: alunoId,
      competencia: compDate,
      base_centavos: result.baseCentavos,
      ajuste_manual_centavos: result.ajusteManualCentavos,
      base_ajustada_centavos: result.baseAjustadaCentavos,
      programa_aplicado: result.programaAplicado,
      percentual_aplicado: result.percentualAplicado,
      desconto_centavos: result.descontoCentavos,
      total_centavos: result.totalCentavos,
      arredondamento: result.arredondamento,
      fora_faixa_pix: foraFaixaPix,
      requer_conferencia_legado: legado,
      requer_conferencia_docente: requerConferenciaDocente,
      recesso_julho: recessoJulho,
      reserva_julho_opcional_centavos: reservaJulhoOpcionalCentavos,
      pix_emitido_centavos: pixEmitidoCentavos,
      divergencia_pix: divergenciaPix,
      status_competencia: statusCompetencia,
    };
    const idx = state.competencias.findIndex(c => c.aluno_id === alunoId && c.competencia === compDate);
    if (idx >= 0) state.competencias[idx] = row;
    else state.competencias.unshift(row);
    state.competencias.sort((a, b) => b.competencia.localeCompare(a.competencia) || a.aluno_id.localeCompare(b.aluno_id));
    state.historico.unshift({
      id: ++state.seq,
      aluno_id: alunoId,
      vinculo_id: null,
      competencia: compDate,
      acao: dados._acaoHistorico || 'calcular_competencia',
      origem: 'painel_docente',
      motivo: dados.motivo || 'Recálculo manual',
      criado_em: new Date().toISOString(),
    });
  }
  return result;
}

function processarIndicacoesPainel(state, acao, dados = {}) {
  if (state.mode === 'denied' || state.role !== 'professor') {
    return { error: { code: '42501', message: 'ACESSO_NEGADO' } };
  }
  if (state.mode === 'missing') {
    return { error: { code: 'PGRST202', message: 'Could not find the function public.indicacoes_painel' } };
  }
  if (acao === 'listar') {
    return {
      data: {
        vinculos: state.vinculos,
        competencias: state.competencias,
        planosBase: state.planosBase,
        reservasJulho: state.reservasJulho,
      },
    };
  }
  if (acao === 'listar_planos_base') {
    return {
      data: dados.aluno_id
        ? state.planosBase.filter(pb => pb.aluno_id === dados.aluno_id)
        : state.planosBase,
    };
  }
  if (acao === 'listar_reservas_julho') {
    return {
      data: dados.aluno_id
        ? state.reservasJulho.filter(rj => rj.aluno_id === dados.aluno_id)
        : state.reservasJulho,
    };
  }
  if (acao === 'listar_divergencias_pix') {
    return {
      data: state.competencias.filter(c =>
        c.divergencia_pix ||
        c.requer_conferencia_legado ||
        c.requer_conferencia_docente ||
        c.fora_faixa_pix,
      ),
    };
  }
  if (acao === 'listar_feriados') {
    return { data: state.feriados.filter(f => f.ativo) };
  }
  if (acao === 'listar_avisos') {
    return { data: state.avisos };
  }
  if (acao === 'listar_historico') {
    return { data: state.historico.slice(0, Number(dados.limite || 50)) };
  }
  if (acao === 'previa_competencia') {
    return { data: executarCalculoMock(state, dados, false) };
  }
  if (!dados.acao_key || String(dados.acao_key).length < 8) {
    return { error: { code: 'P0001', message: 'ACAO_KEY_OBRIGATORIA' } };
  }
  if (!dados.motivo || String(dados.motivo).trim().length < 3) {
    return { error: { code: 'P0001', message: 'MOTIVO_OBRIGATORIO' } };
  }
  if (state.idem.has(dados.acao_key)) {
    return { data: { ...state.idem.get(dados.acao_key), replay: true } };
  }

  let res;
  if (acao === 'criar_vinculo') {
    if (dados.indicador_aluno_id === dados.indicado_aluno_id) {
      return { error: { code: 'P0001', message: 'AUTOINDICACAO_PROIBIDA' } };
    }
    const duplicado = state.vinculos.some(v => {
      if (!['ativa', 'em_tolerancia', 'perda_confirmada', 'suspensa_conferencia', 'aguardando_primeiro_pagamento'].includes(v.status)) {
        return false;
      }
      if (v.tipo !== dados.tipo) return false;
      if (v.tipo === 'irmaos') {
        const mesmoPar =
          (v.indicador_aluno_id === dados.indicador_aluno_id && v.indicado_aluno_id === dados.indicado_aluno_id) ||
          (v.indicador_aluno_id === dados.indicado_aluno_id && v.indicado_aluno_id === dados.indicador_aluno_id);
        return mesmoPar;
      }
      return (
        v.indicador_aluno_id === dados.indicador_aluno_id &&
        v.indicado_aluno_id === dados.indicado_aluno_id &&
        (v.turma_id || '') === (dados.turma_id || '')
      );
    });
    if (duplicado) {
      return { error: { code: 'P0001', message: 'VINCULO_DUPLICADO_OU_DUPLA_ATRIBUICAO' } };
    }
    const vinculo = {
      id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(++state.seq).padStart(12, '0')}`,
      tipo: dados.tipo,
      indicador_aluno_id: dados.indicador_aluno_id,
      indicado_aluno_id: dados.indicado_aluno_id,
      turma_id: dados.turma_id || null,
      status: dados.status || 'ativa',
      motivo: dados.motivo,
      competencia_inicial: dados.competencia_inicial,
      competencia_final: dados.competencia_final || null,
      perda_confirmada_ciclo: null,
      reativar_subsequente: dados.reativar_subsequente !== false,
      origem_legado_ambigua: Boolean(dados.origem_legado_ambigua),
      versao: 1,
      criado_em: new Date().toISOString(),
      atualizado_em: new Date().toISOString(),
    };
    state.vinculos.unshift(vinculo);
    state.historico.unshift({
      id: ++state.seq,
      aluno_id: vinculo.indicador_aluno_id,
      vinculo_id: vinculo.id,
      competencia: vinculo.competencia_inicial,
      acao: 'criar_vinculo',
      origem: 'painel_docente',
      motivo: vinculo.motivo,
      criado_em: new Date().toISOString(),
    });
    res = { ok: true, replay: false, vinculo };
  } else if (['corrigir_vinculo', 'encerrar_vinculo', 'conferir_legado'].includes(acao)) {
    const v = state.vinculos.find(item => item.id === dados.id);
    if (!v) return { error: { code: 'P0002', message: 'VINCULO_INEXISTENTE' } };
    if (v.versao !== dados.versao_esperada) {
      return { error: { code: 'P0001', message: 'CONFLITO_VERSAO' } };
    }
    if (acao === 'conferir_legado') {
      v.origem_legado_ambigua = false;
      v.status = dados.status || 'ativa';
    } else if (acao === 'encerrar_vinculo') {
      v.status = dados.status_final || 'encerrada';
      v.competencia_final = dados.competencia_final || v.competencia_final || '2027-03-01';
    } else {
      if (dados.status) v.status = dados.status;
      if (Object.hasOwn(dados, 'competencia_final')) v.competencia_final = dados.competencia_final;
      if (Object.hasOwn(dados, 'turma_id')) v.turma_id = dados.turma_id;
      if (Object.hasOwn(dados, 'reativar_subsequente')) v.reativar_subsequente = Boolean(dados.reativar_subsequente);
    }
    v.motivo = dados.motivo;
    v.versao += 1;
    v.atualizado_em = new Date().toISOString();
    state.historico.unshift({
      id: ++state.seq,
      aluno_id: v.indicador_aluno_id,
      vinculo_id: v.id,
      competencia: v.competencia_inicial,
      acao,
      origem: 'painel_docente',
      motivo: dados.motivo,
      criado_em: new Date().toISOString(),
    });
    res = { ok: true, replay: false, vinculo: v };
  } else if (acao === 'recalcular_competencia') {
    const calculo = executarCalculoMock(state, dados, true);
    res = { ok: true, replay: false, calculo };
  } else if (acao === 'configurar_plano_beneficio') {
    const alunoId = dados.aluno_id;
    if (!ALUNOS.some(a => a.user_id === alunoId)) {
      return { error: { code: 'P0002', message: 'ALUNO_INEXISTENTE' } };
    }
    const plano = {
      aluno_id: alunoId,
      valor_bruto_centavos: dados.valor_bruto_centavos != null ? Number(dados.valor_bruto_centavos) : null,
      base_confiavel: Boolean(dados.base_confiavel),
      origem_base: dados.base_confiavel ? 'docente_confirmada' : 'legado_ambiguo',
      recesso_julho: Boolean(dados.recesso_julho),
      reserva_julho_pct: Number(dados.reserva_julho_pct ?? 20),
      retorno_agosto_confirmado: Boolean(dados.retorno_agosto_confirmado),
      modalidade: dados.modalidade || null,
      turma_id: dados.turma_id || null,
      uf: dados.uf ? String(dados.uf).toUpperCase() : 'MG',
      municipio: dados.municipio ? String(dados.municipio) : 'Congonhas',
      atualizado_em: new Date().toISOString(),
    };
    const idx = state.planosBase.findIndex(pb => pb.aluno_id === alunoId);
    if (idx >= 0) state.planosBase[idx] = plano;
    else state.planosBase.unshift(plano);
    state.historico.unshift({
      id: ++state.seq,
      aluno_id: alunoId,
      vinculo_id: null,
      competencia: null,
      acao: 'configurar_plano_beneficio',
      origem: 'painel_docente',
      motivo: dados.motivo,
      criado_em: new Date().toISOString(),
    });
    res = { ok: true, replay: false, planoBase: plano };
  } else if (acao === 'emitir_reserva_julho') {
    const alunoId = dados.aluno_id;
    const ano = Number(dados.ano || 2027);
    const pct = Number(dados.percentual ?? 20);
    if (!ALUNOS.some(a => a.user_id === alunoId)) {
      return { error: { code: 'P0002', message: 'ALUNO_INEXISTENTE' } };
    }
    const plano = state.planosBase.find(pb => pb.aluno_id === alunoId);
    if (!plano?.recesso_julho) {
      return { error: { code: 'P0001', message: 'ALUNO_SEM_RECESSO_JULHO' } };
    }
    if (state.reservasJulho.some(r => r.aluno_id === alunoId && r.ano === ano && ['emitida', 'paga'].includes(r.status))) {
      return { error: { code: 'P0001', message: 'RESERVA_JULHO_JA_EXISTE' } };
    }
    if (!plano.base_confiavel || !plano.valor_bruto_centavos) {
      return { error: { code: 'P0001', message: 'BASE_BRUTA_NAO_CONFIRMADA' } };
    }
    const calcRes = calcularReservaJulho({
      baseCentavos: plano.valor_bruto_centavos,
      percentual: pct,
      contratoComRecesso: true,
      competencia: `${ano}-07`,
    });
    if (calcRes.foraFaixaPix) {
      return { error: { code: 'P0001', message: 'FORA_FAIXA_PIX' } };
    }
    const reserva = {
      aluno_id: alunoId,
      ano,
      base_bruta_centavos: plano.valor_bruto_centavos,
      percentual: pct,
      valor_centavos: calcRes.valorCentavos,
      modalidade: plano.modalidade || 'turma-ifmg',
      fatura_id: `bbbbbbbb-bbbb-4bbb-8bbb-${String(++state.seq).padStart(12, '0')}`,
      preserva_acesso_ate: `${ano}-08-01T03:00:00.000Z`,
      status: 'emitida',
      criado_em: new Date().toISOString(),
    };
    state.reservasJulho.unshift(reserva);
    state.historico.unshift({
      id: ++state.seq,
      aluno_id: alunoId,
      vinculo_id: null,
      competencia: `${ano}-07-01`,
      acao: 'emitir_reserva_julho',
      origem: 'painel_docente',
      motivo: dados.motivo,
      criado_em: new Date().toISOString(),
    });
    res = {
      ok: true,
      replay: false,
      reserva,
      faturaId: reserva.fatura_id,
      faturaUrl: `https://exemplo.test/pagar.html#${reserva.fatura_id}`,
    };
  } else if (acao === 'sincronizar_competencia') {
    const compStr = String(dados.competencia || '2027-03-01').slice(0, 7);
    const refData = dados.referencia_data || '2027-03-14';
    const alvos = dados.aluno_id
      ? [dados.aluno_id]
      : [...new Set([
        ...state.vinculos.map(v => v.indicador_aluno_id),
        ...state.vinculos.filter(v => v.tipo === 'irmaos').map(v => v.indicado_aluno_id),
      ])];
    const calculos = alvos.map(uid =>
      executarCalculoMock(state, {
        aluno_id: uid,
        competencia: `${compStr}-01`,
        motivo: dados.motivo,
        _acaoHistorico: 'sincronizar_competencia',
      }, true),
    );
    res = {
      ok: true,
      replay: false,
      competencia: compStr,
      referenciaData: refData,
      vinculosAtualizados: 1,
      calculos,
    };
  } else if (acao === 'registrar_feriado') {
    const f = {
      data: dados.data,
      escopo: dados.escopo,
      uf: dados.escopo === 'nacional' ? '' : String(dados.uf || '').toUpperCase(),
      municipio: dados.escopo === 'municipal' ? String(dados.municipio || '').toLowerCase() : '',
      nome: dados.nome,
      ativo: dados.ativo !== false,
    };
    const idx = state.feriados.findIndex(x =>
      x.data === f.data && x.escopo === f.escopo && x.uf === f.uf && x.municipio === f.municipio,
    );
    if (idx >= 0) state.feriados[idx] = f;
    else state.feriados.push(f);
    state.feriados.sort((a, b) => a.data.localeCompare(b.data));
    state.historico.unshift({
      id: ++state.seq,
      aluno_id: null,
      vinculo_id: null,
      competencia: `${String(dados.data).slice(0, 7)}-01`,
      acao: 'registrar_feriado',
      origem: 'painel_docente',
      motivo: dados.motivo,
      criado_em: new Date().toISOString(),
    });
    res = { ok: true, replay: false, data: f.data, escopo: f.escopo };
  } else if (acao === 'simular_aviso') {
    const aviso = gerarAvisoAnonimizado({
      alunoId: dados.aluno_id,
      competencia: String(dados.competencia).slice(0, 7),
      tipo: dados.tipo || 'alteracao_elegibilidade',
      percentualAnterior: Number(dados.percentual_anterior || 0),
      percentualNovo: Number(dados.percentual_novo || 0),
      motivoCategoria: dados.motivo_categoria || 'atualizacao_mensalidade',
      acaoKey: dados.acao_key,
    });
    state.avisos.unshift({
      aviso_id: aviso.avisoId,
      aluno_id: aviso.alunoId,
      competencia: `${aviso.competencia}-01`,
      tipo: aviso.tipo,
      percentual_anterior: aviso.percentualAnterior,
      percentual_novo: aviso.percentualNovo,
      motivo_categoria: aviso.motivoCategoria,
      mensagem_aluno: aviso.mensagem,
      canal_externo_simulado: 'portal_interno',
      status_simulacao: 'pendente_envio_simulado',
      anonimizado: true,
      criado_em: new Date().toISOString(),
    });
    res = { ok: true, replay: false, avisoId: aviso.avisoId, simulado: true };
  } else {
    return { error: { code: 'P0001', message: 'ACAO_INVALIDA' } };
  }
  state.idem.set(dados.acao_key, res);
  return { data: res };
}

/**
 * Contrato fiel a `public.meu_extrato_beneficios()` da migração 0036:
 * - Avisos estritamente neutros SEM `percentualAnterior` / `percentualNovo` e SEM PII de terceiros.
 */
function processarMeuExtrato(state) {
  if (state.mode === 'denied') {
    return { error: { code: '42501', message: 'ACESSO_NEGADO' } };
  }
  if (state.mode === 'missing') {
    return { error: { code: 'PGRST202', message: 'Could not find the function public.meu_extrato_beneficios' } };
  }
  const uid = state.currentAlunoId;
  return {
    data: {
      competencias: state.competencias
        .filter(c => c.aluno_id === uid)
        .sort((a, b) => b.competencia.localeCompare(a.competencia))
        .map(c => ({
          competencia: c.competencia.slice(0, 7),
          baseCentavos: c.base_centavos,
          ajusteManualCentavos: c.ajuste_manual_centavos,
          baseAjustadaCentavos: c.base_ajustada_centavos,
          programaAplicado: c.programa_aplicado,
          percentualAplicado: c.percentual_aplicado,
          descontoCentavos: c.desconto_centavos,
          totalCentavos: c.total_centavos,
          foraFaixaPix: Boolean(c.fora_faixa_pix),
          requerConferenciaLegado: Boolean(c.requer_conferencia_legado),
          requerConferenciaDocente: Boolean(c.requer_conferencia_docente),
          recessoJulho: Boolean(c.recesso_julho),
          reservaJulhoOpcionalCentavos: c.reserva_julho_opcional_centavos ?? null,
          divergenciaPix: Boolean(c.divergencia_pix),
          statusCompetencia: c.status_competencia,
        })),
      historico: state.historico
        .filter(h => h.aluno_id === uid)
        .map(h => ({
          competencia: h.competencia ? h.competencia.slice(0, 7) : null,
          acao: h.acao,
          criadoEm: h.criado_em,
        })),
      avisos: state.avisos
        .filter(a => a.aluno_id === uid && a.status_simulacao !== 'invalidado')
        .map(a => ({
          avisoId: a.aviso_id,
          competencia: a.competencia.slice(0, 7),
          tipo: a.tipo,
          motivoCategoria: a.motivo_categoria,
          mensagem: a.mensagem_aluno,
          criadoEm: a.criado_em,
        })),
    },
  };
}

const PROPOSTA_HARNESS_HTML = `<!doctype html>
<html lang="pt-BR"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Harness Proposta 2027 · E2E 0036</title>
<script src="/scripts/tema.js"></script>
<link rel="stylesheet" href="/estilos/site.css">
<link rel="stylesheet" href="/estilos/campanhas.css">
<link rel="stylesheet" href="/estilos/proposta27.css">
</head><body>
<main class="container camp-section">
  <h1>Harness de proposta e matrícula 2027</h1>
  <button type="button" id="atualizar" class="btn outline">Atualizar</button>
  <button type="button" id="abrir-proposta" class="btn">Preparar proposta</button>
</main>
<script type="module">
  import { abrirProposta } from '/scripts/campanhas/editar-proposta27.mjs';
  const leadFicticio = {
    id: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
    estado: 'atendimento',
    versao: 1,
    modalidade: 'turma-ifmg',
    escolhido: 'ifmg-manha',
    turnos: ['ifmg-manha'],
    formatos: { 'ifmg-manha': 'online' },
    contato: { formato: 'online' },
  };
  document.getElementById('abrir-proposta').addEventListener('click', () => {
    abrirProposta(leadFicticio, 'Ana Martins');
  });
  window.__propostaReady = true;
</script>
</body></html>`;

function startMockServer(state) {
  const clientStub = `
    export async function getSessionClient() {
      const jsonPost = (url, body) => fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body || {}),
      }).then(r => r.json());
      return {
        auth: {
          async getUser() { return jsonPost('/__mock/user'); },
        },
        async rpc(name, params) {
          return jsonPost('/__mock/rpc/' + encodeURIComponent(name), params);
        },
        from(table) {
          return {
            select() {
              const chain = {
                eq() { return chain; },
                order() { return chain; },
                then(resolve, reject) {
                  return jsonPost('/__mock/table/' + encodeURIComponent(table)).then(resolve, reject);
                },
              };
              return chain;
            },
          };
        },
      };
    }
    export const getClient = getSessionClient;
  `;

  const apiStub = `
    export function createPortalApi(client) {
      return {
        async getAccess() {
          const { data } = await client.rpc('__get_access');
          return data;
        },
        async listStudents() {
          const { data, error } = await client.from('alunos').select('user_id,nome,email,ativo').order('nome');
          if (error) throw error;
          return data;
        },
      };
    }
  `;

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/__test/proposta-harness.html') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(PROPOSTA_HARNESS_HTML);
        return;
      }
      if (url.pathname.startsWith('/__mock/')) {
        const chunks = [];
        for await (const ch of req) chunks.push(ch);
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        if (url.pathname === '/__mock/user') {
          res.end(JSON.stringify({ data: { user: { id: state.role === 'professor' ? 'prof-1' : state.currentAlunoId } }, error: null }));
          return;
        }
        if (url.pathname === '/__mock/table/alunos') {
          if (state.mode === 'denied' || state.role !== 'professor') {
            res.end(JSON.stringify({ data: null, error: { code: '42501', message: 'ACESSO_NEGADO' } }));
          } else {
            res.end(JSON.stringify({ data: ALUNOS, error: null }));
          }
          return;
        }
        if (url.pathname === '/__mock/rpc/__get_access') {
          res.end(JSON.stringify({ data: { status: state.role === 'professor' ? 'professor' : 'aluno' }, error: null }));
          return;
        }
        // TABELAS39
        if (url.pathname === '/__mock/rpc/tabela_comercial39') {
          state.tabelas ??= {};
          const rows = state.tabelas[body.p_ano] ??= [];
          if (body.p_regras && !state.pedido39) {
            state.pedido39=body.p_pedido;
            rows.unshift({versao:rows.length+1,regras:body.p_regras,criado:new Date().toISOString()});
            res.end(JSON.stringify({error:{message:'Resposta perdida'}}));
            return;
          }
          if (body.p_regras && (!body.p_pedido || state.pedido39!==body.p_pedido)) {
            res.end(JSON.stringify({error:{message:'VERSAO_DESATUALIZADA'}}));
            return;
          }
          res.end(JSON.stringify({data:rows,error:null}));
          return;
        }
        if (url.pathname === '/__mock/rpc/indicacoes_painel') {
          const out = processarIndicacoesPainel(state, body.p_acao, body.p_dados || {});
          res.end(JSON.stringify({ data: out.data ?? null, error: out.error ?? null }));
          return;
        }
        if (url.pathname === '/__mock/rpc/meu_extrato_beneficios') {
          const out = processarMeuExtrato(state);
          res.end(JSON.stringify({ data: out.data ?? null, error: out.error ?? null }));
          return;
        }
        if (url.pathname === '/__mock/rpc/propor_matricula27') {
          res.end(JSON.stringify({ data: null, error: null }));
          return;
        }
        res.statusCode = 404;
        res.end(JSON.stringify({ error: { message: 'mock route not found' } }));
        return;
      }

      if (url.pathname === '/scripts/portal/client.mjs') {
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        res.end(clientStub);
        return;
      }
      if (url.pathname === '/scripts/portal/api.mjs') {
        res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        res.end(apiStub);
        return;
      }

      const rel = url.pathname === '/' ? 'indicacoes.html' : decodeURIComponent(url.pathname.replace(/^\/+/, ''));
      const fullPath = path.resolve(ROOT, rel);
      if (!fullPath.startsWith(ROOT)) {
        res.statusCode = 403;
        res.end('forbidden');
        return;
      }
      const data = await fs.readFile(fullPath);
      res.setHeader('Content-Type', MIME[path.extname(fullPath)] || 'application/octet-stream');
      res.end(data);
    } catch {
      res.statusCode = 404;
      res.end('not found');
    }
  });

  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function launchChrome() {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gp-ind-chrome-'));
  const proc = spawn(CHROME_BIN, [
    '--headless=new',
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--remote-debugging-port=0',
    '--remote-allow-origins=*',
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });

  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = '';
    const timer = setTimeout(() => reject(new Error(`Timeout aguardando DevTools: ${stderr}`)), 15000);
    proc.stderr.on('data', chunk => {
      stderr += chunk.toString('utf8');
      const m = stderr.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.once('exit', code => {
      clearTimeout(timer);
      reject(new Error(`Chrome encerrou cedo (${code}): ${stderr}`));
    });
  });

  return { proc, wsUrl, userDataDir };
}

function httpGetJson(urlStr) {
  return new Promise((resolve, reject) => {
    const req = http.get(urlStr, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch (err) { reject(err); }
      });
    });
    req.on('error', reject);
  });
}

class SimpleWs {
  constructor(wsUrl) {
    const u = new URL(wsUrl);
    this.listeners = { open: [], message: [], error: [], close: [] };
    this.buf = Buffer.alloc(0);
    this.upgraded = false;
    this.closed = false;
    this.fragOpcode = 0;
    this.fragParts = [];

    const key = crypto.randomBytes(16).toString('base64');
    this.socket = net.createConnection({ host: u.hostname, port: Number(u.port) }, () => {
      this.socket.write(
        `GET ${u.pathname}${u.search} HTTP/1.1\r\n` +
        `Host: ${u.host}\r\n` +
        `Upgrade: websocket\r\n` +
        `Connection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${key}\r\n` +
        `Sec-WebSocket-Version: 13\r\n\r\n`,
      );
    });
    this.socket.on('data', chunk => this.#onData(chunk));
    this.socket.on('error', err => this.#emit('error', err));
    this.socket.on('close', () => {
      this.closed = true;
      this.#emit('close', {});
    });
  }
  addEventListener(type, fn, opts) {
    if (opts?.once) {
      const wrap = ev => { this.removeEventListener(type, wrap); fn(ev); };
      this.listeners[type]?.push(wrap);
    } else {
      this.listeners[type]?.push(fn);
    }
  }
  removeEventListener(type, fn) {
    const arr = this.listeners[type];
    if (!arr) return;
    const i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
  }
  #emit(type, ev) {
    for (const fn of [...(this.listeners[type] || [])]) fn(ev);
  }
  #onData(chunk) {
    this.buf = Buffer.concat([this.buf, chunk]);
    if (!this.upgraded) {
      const sep = this.buf.indexOf('\r\n\r\n');
      if (sep < 0) return;
      const header = this.buf.subarray(0, sep).toString('utf8');
      if (!/^HTTP\/1\.1 101\b/i.test(header)) {
        this.#emit('error', new Error(`WebSocket upgrade falhou: ${header.split('\r\n')[0]}`));
        this.socket.destroy();
        return;
      }
      this.buf = this.buf.subarray(sep + 4);
      this.upgraded = true;
      this.#emit('open', {});
    }
    while (this.buf.length >= 2) {
      const b0 = this.buf[0];
      const b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        len = Number(this.buf.readBigUInt64BE(2));
        offset = 10;
      }
      const maskLen = masked ? 4 : 0;
      if (this.buf.length < offset + maskLen + len) return;
      let payload = this.buf.subarray(offset + maskLen, offset + maskLen + len);
      if (masked) {
        const mask = this.buf.subarray(offset, offset + 4);
        const out = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i += 1) out[i] = payload[i] ^ mask[i & 3];
        payload = out;
      }
      this.buf = this.buf.subarray(offset + maskLen + len);
      if (opcode === 0x09) {
        this.#sendFrame(0x0a, payload);
      } else if (opcode === 0x08) {
        this.close();
      } else if (opcode === 0x01 || opcode === 0x00) {
        if (opcode === 0x01) {
          this.fragOpcode = opcode;
          this.fragParts = [payload];
        } else {
          this.fragParts.push(payload);
        }
        if (fin && this.fragOpcode === 0x01) {
          const text = Buffer.concat(this.fragParts).toString('utf8');
          this.fragOpcode = 0;
          this.fragParts = [];
          this.#emit('message', { data: text });
        }
      }
    }
  }
  #sendFrame(opcode, payloadBuf) {
    if (this.closed) return;
    const len = payloadBuf.length;
    const mask = crypto.randomBytes(4);
    let header;
    if (len < 126) {
      header = Buffer.allocUnsafe(2);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | len;
    } else if (len < 65536) {
      header = Buffer.allocUnsafe(4);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.allocUnsafe(10);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    const maskedPayload = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i += 1) maskedPayload[i] = payloadBuf[i] ^ mask[i & 3];
    this.socket.write(Buffer.concat([header, mask, maskedPayload]));
  }
  send(str) {
    this.#sendFrame(0x01, Buffer.from(str, 'utf8'));
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    try { this.socket.end(); } catch {}
    try { this.socket.destroy(); } catch {}
  }
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new SimpleWs(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method) {
        this.events.push(msg);
      }
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    this.ws.close();
  }
}

async function esperarCondicao(cdp, expr, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result?.value) return true;
    await new Promise(res => setTimeout(res, 80));
  }
  throw new Error(`Timeout esperando condição: ${expr}`);
}

async function avaliar(cdp, expr) {
  const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) {
    throw new Error(`Erro JS na página: ${r.exceptionDetails.text}`);
  }
  return r.result?.value;
}

async function salvarCaptura(cdp, nomeArquivo, { beyondViewport = true } = {}) {
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: beyondViewport });
  const target = path.join(EVIDENCIAS_DIR, nomeArquivo);
  await fs.writeFile(target, Buffer.from(data, 'base64'));
  return target;
}

test('E2E Chromium real 0036: docente, irmãos simétricos, piso Pix R$ 4,50, base/recesso/reserva, sync, aluno privado, temas, celular e proposta27', async t => {
  await fs.mkdir(EVIDENCIAS_DIR, { recursive: true });
  const state = criarEstadoMock();
  const { server, baseUrl } = await startMockServer(state);
  const chrome = await launchChrome();
  let browserCdp;
  let pageCdp;

  t.after(async () => {
    try { pageCdp?.close(); } catch {}
    try { browserCdp?.close(); } catch {}
    try { chrome.proc.kill('SIGKILL'); } catch {}
    await new Promise(res => server.close(res));
    await fs.rm(chrome.userDataDir, { recursive: true, force: true }).catch(() => {});
  });

  browserCdp = new CdpClient(chrome.wsUrl);
  const { targetId } = await browserCdp.send('Target.createTarget', { url: 'about:blank' });
  const port = new URL(chrome.wsUrl).port;
  const targets = await httpGetJson(`http://127.0.0.1:${port}/json/list`);
  const pageTarget = targets.find(x => x.id === targetId);
  pageCdp = new CdpClient(pageTarget.webSocketDebuggerUrl);

  const consoleErrors = [];
  const pageErrors = [];
  const dialogMessages = [];
  pageCdp.ws.addEventListener('message', ev => {
    const msg = JSON.parse(ev.data);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
      consoleErrors.push(msg.params.args?.map(a => a.value ?? a.description).join(' ') || 'console.error');
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      pageErrors.push(msg.params?.exceptionDetails?.text || 'pageerror');
    }
    if (msg.method === 'Page.javascriptDialogOpening') {
      dialogMessages.push(msg.params?.message || '');
      pageCdp.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
    }
  });

  await pageCdp.send('Page.enable');
  await pageCdp.send('Runtime.enable');

  const setViewport = async (width, height, mobile = false) => {
    await pageCdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile,
    });
  };

  const assertSemOverflow = async rotulo => {
    const info = await avaliar(pageCdp, `({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })`);
    assert.ok(info.sw <= info.iw + 1, `Overflow horizontal em ${rotulo}: scrollWidth=${info.sw}, innerWidth=${info.iw}`);
  };

  // ==================== 1. DOCENTE DESKTOP CLARO ====================
  state.role = 'professor';
  state.mode = 'ok';
  await setViewport(1440, 900, false);
  await pageCdp.send('Page.navigate', {url: baseUrl + '/indicacoes.html?comercial=1'});
  await esperarCondicao(pageCdp, "document.querySelectorAll('#com-retornos article').length === 2");
  await assertSemOverflow('comercial');
  await salvarCaptura(pageCdp, '09-comercial.png', {beyondViewport:false});
  await avaliar(pageCdp, `document.querySelector('#tc-editor').open=true;document.querySelector('#tc-abrir').click()`);
  await esperarCondicao(pageCdp, "!document.querySelector('#tc-edicao').disabled");
  await avaliar(pageCdp, `(() => {
    const q = id => document.getElementById('tc-'+id);
    q('i1').value='320.50';
    q('indicacao').value='15';
    q('ind').value='2';
    q('ind').dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  assert.match(await avaliar(pageCdp, "document.querySelector('#tc-saida').textContent"), /30%.*224,35/);
  assert.equal(await avaliar(pageCdp,"document.querySelector('#tc-org').disabled"),true);
  await salvarCaptura(pageCdp, '10-tabela.png', {beyondViewport:false});
  await avaliar(pageCdp, `window.confirm=()=>true;document.querySelector('#tc-salvar').click()`);
  await esperarCondicao(pageCdp, "document.querySelector('#tc-status').textContent.includes('sem confirmação')");
  await avaliar(pageCdp, "document.querySelector('#tc-salvar').click()");
  await esperarCondicao(pageCdp, "document.querySelector('#tc-status').textContent.includes('Versão salva')");
  await avaliar(pageCdp, "document.querySelector('#tc-abrir').click()");
  await esperarCondicao(pageCdp, "document.querySelector('#tc-status').textContent.includes('carregada')");
  assert.equal(await avaliar(pageCdp, "document.querySelector('#tc-i1').valueAsNumber"),320.5);
  await setViewport(390,844,true);
  await avaliar(pageCdp, "document.querySelector('#tc-ano').value=2029;document.querySelector('#tc-abrir').click()");
  await esperarCondicao(pageCdp, "document.querySelector('#tc-status').textContent.includes('Ano novo')");
  assert.equal(await avaliar(pageCdp, "document.querySelector('#tc-i1').valueAsNumber"),220);
  await avaliar(pageCdp, "document.querySelector('#tc-copiar').click()");
  await esperarCondicao(pageCdp, "document.querySelector('#tc-status').textContent.includes('copiados')");
  assert.equal(await avaliar(pageCdp, "document.querySelector('#tc-i1').valueAsNumber"),320.5);
  await assertSemOverflow('tabela-celular');
  await setViewport(1440,900,false);
  await avaliar(pageCdp, "document.querySelector('#tc-editor').open=false;delete window.confirm");
  assert.match(await avaliar(pageCdp, `(() => {
    const q = id => document.getElementById(id);
    q('com-base').value = '200';
    q('com-ind').value = '2';
    q('com-irmaos').value = '3';
    q('com-ind').dispatchEvent(new Event('input',{bubbles:true}));
    return q('com-total').textContent;
  })()`), /20%.*160,00/);
  assert.deepEqual(await avaliar(pageCdp, `(() => {
    const q = id => document.getElementById('ind-plano-' + id);
    document.querySelector('#com-retornos button').click();
    const antes = q('base').value;
    q('motivo').value = 'Dados do anterior';
    q('aluno').value = '${ALUNOS[0].user_id}';
    q('aluno').dispatchEvent(new Event('change'));
    document.getElementById('com-pendentes').click();
    return [antes,q('base').value,q('motivo').value,q('retorno-agosto').checked,q('turma').value,
      document.querySelectorAll('#com-retornos article').length];
  })()`), ['300.00','','',false,'',0]);
  await setViewport(390,844,true);
  await assertSemOverflow('comercial-celular');
  await setViewport(1440,900,false);
  await pageCdp.send('Page.navigate', { url: `${baseUrl}/indicacoes.html` });
  await esperarCondicao(pageCdp, `!document.getElementById('ind-content').hidden && document.querySelectorAll('#ind-vinculos-list li').length === 3`);

  // Verifica desambiguação de irmãos com mesmo contato
  const textoOpcoes = await avaliar(pageCdp, `[...document.querySelectorAll('#ind-indicador option')].map(o => o.textContent).join(' | ')`);
  assert.match(textoOpcoes, /Clara Silva \(familia\.silva@exemplo\.test · ID #33333333 · contato compartilhado\)/);
  assert.match(textoOpcoes, /Bruno Silva \(familia\.silva@exemplo\.test · ID #44444444 · contato compartilhado\)/);

  // Verifica alertas de legado e divergência Pix já emitido
  assert.equal(await avaliar(pageCdp, `document.getElementById('ind-kpi-legados').textContent`), '1');
  assert.equal(await avaliar(pageCdp, `document.getElementById('ind-kpi-divergencias').textContent`), '1');
  assert.match(await avaliar(pageCdp, `document.getElementById('ind-divergencias-list').textContent`), /nunca|não foi alterado/i);
  assert.match(await avaliar(pageCdp, `document.getElementById('ind-avisos-list').textContent`), /Simulação local/);

  // Impede autoindicação no client
  await avaliar(pageCdp, `
    document.getElementById('ind-indicador').value = '${ALUNOS[0].user_id}';
    document.getElementById('ind-indicado').value = '${ALUNOS[0].user_id}';
    document.getElementById('ind-motivo').value = 'Teste autoindicação bloqueada';
    document.getElementById('ind-form-vinculo').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `/indicador de si mesmo/i.test(document.getElementById('ind-form-feedback').textContent)`);

  // ==================== 1A. IRMÃOS SIMÉTRICOS (FIX #5: 2→5%/5% e 3→10%/10%/10%) ====================
  // Verifica destaque simétrico ↔ no vínculo existente Clara ↔ Bruno
  const textoVinculosIni = await avaliar(pageCdp, `document.getElementById('ind-vinculos-list').textContent`);
  assert.match(textoVinculosIni, /Clara Silva.*↔.*Bruno Silva/);
  assert.match(textoVinculosIni, /Simétrico \(grupo familiar\)/);

  // Prévia de Bruno (que está em indicado_aluno_id) deve receber 5% simetricamente (300 -> 285)!
  await avaliar(pageCdp, `
    document.getElementById('ind-previa-feedback').textContent = '';
    document.getElementById('ind-previa-aluno').value = '${ALUNOS[3].user_id}';
    document.getElementById('ind-previa-comp').value = '2027-03';
    document.getElementById('ind-previa-base').value = '300';
    document.getElementById('ind-previa-ajuste').value = '';
    document.getElementById('ind-form-previa').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `document.getElementById('ind-previa-feedback').textContent === 'Prévia conferida com o motor de cálculo.' && document.getElementById('ind-previa-resultado').textContent.includes('285,00')`);
  const previaBruno2 = await avaliar(pageCdp, `document.getElementById('ind-previa-resultado').textContent`);
  assert.match(previaBruno2, /Irmãos \(5%\)/);
  assert.match(previaBruno2, /285,00/);

  // Cria vínculo de 3º irmão (Bruno ↔ Sofia) — grupo de 3 irmãos deve dar 10% para TODOS!
  await avaliar(pageCdp, `
    document.getElementById('ind-indicador').value = '${ALUNOS[3].user_id}';
    document.getElementById('ind-indicado').value = '${ALUNOS[4].user_id}';
    document.getElementById('ind-tipo').value = 'irmaos';
    document.getElementById('ind-comp-inicial').value = '2027-03';
    document.getElementById('ind-motivo').value = 'Terceira irmã incluída no grupo familiar E2E';
    document.getElementById('ind-form-vinculo').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `document.querySelectorAll('#ind-vinculos-list li').length === 4 && !document.getElementById('ind-btn-criar').disabled`);
  const textoVinculos3 = await avaliar(pageCdp, `document.getElementById('ind-vinculos-list').textContent`);
  assert.match(textoVinculos3, /Bruno Silva.*↔.*Sofia Silva/);

  // Valida que Clara, Bruno E Sofia recebem 10% cada (300 -> 270)
  for (const irmaoId of [ALUNOS[2].user_id, ALUNOS[3].user_id, ALUNOS[4].user_id]) {
    await avaliar(pageCdp, `
      document.getElementById('ind-previa-feedback').textContent = '';
      document.getElementById('ind-previa-aluno').value = '${irmaoId}';
      document.getElementById('ind-previa-comp').value = '2027-03';
      document.getElementById('ind-previa-base').value = '300';
      document.getElementById('ind-previa-ajuste').value = '';
      document.getElementById('ind-form-previa').requestSubmit();
    `);
    await esperarCondicao(pageCdp, `document.getElementById('ind-previa-feedback').textContent === 'Prévia conferida com o motor de cálculo.' && document.getElementById('ind-previa-resultado').textContent.includes('270,00') && document.getElementById('ind-previa-resultado').textContent.includes('Irmãos (10%)')`);
  }

  // Confere legado ambíguo de Pedro Alves
  await avaliar(pageCdp, `
    const btn = document.querySelector('#ind-legados-list button');
    btn.click();
    document.getElementById('ind-dlg-motivo').value = 'Conferência documental concluída';
    document.getElementById('ind-dialog-form').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `document.getElementById('ind-kpi-legados').textContent === '0' && !document.getElementById('ind-dialog-confirm').disabled && !document.getElementById('ind-dialog-acao').open`);

  // Encerra o vínculo conferido de Pedro para manter apenas 1 indicado (10%) para Ana Martins
  await avaliar(pageCdp, `
    const card = [...document.querySelectorAll('#ind-vinculos-list li')].find(li => li.textContent.includes('Pedro Alves'));
    const btnEnc = [...card.querySelectorAll('button')].find(b => b.textContent === 'Encerrar');
    btnEnc.click();
    document.getElementById('ind-dlg-comp-final').value = '2027-03';
    document.getElementById('ind-dlg-motivo').value = 'Encerramento administrativo E2E';
    document.getElementById('ind-dialog-form').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `document.getElementById('ind-vinculos-list').textContent.includes('Encerramento administrativo E2E') && !document.getElementById('ind-dialog-confirm').disabled && !document.getElementById('ind-dialog-acao').open`);

  // ==================== 1B. CONFERÊNCIA DE BASE BRUTA E RECESSO DE JULHO (FIXES #1 E #6) ====================
  // Configura plano base de Ana Martins COM recesso de julho (R$ 250,00) e uf/municipio
  await avaliar(pageCdp, `
    document.getElementById('ind-plano-aluno').value = '${ALUNOS[0].user_id}';
    document.getElementById('ind-plano-base').value = '250.00';
    document.getElementById('ind-plano-turma').value = 'ifmg-manha';
    document.getElementById('ind-plano-uf').value = 'MG';
    document.getElementById('ind-plano-municipio').value = 'Congonhas';
    document.getElementById('ind-plano-recesso').checked = true;
    document.getElementById('ind-plano-retorno-agosto').checked = false;
    document.getElementById('ind-plano-confiavel').checked = true;
    document.getElementById('ind-plano-motivo').value = 'Base bruta 2027 com recesso de julho (aguardando retorno agosto)';
    document.getElementById('ind-form-plano-base').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `document.getElementById('ind-planos-base-body').textContent.includes('Ana Martins') && document.getElementById('ind-planos-base-body').textContent.includes('250,00') && !document.getElementById('ind-btn-salvar-plano').disabled`);

  // Prévia em agosto sem retorno confirmado -> aguardando_retorno_agosto
  await avaliar(pageCdp, `
    document.getElementById('ind-previa-feedback').textContent = '';
    document.getElementById('ind-previa-aluno').value = '${ALUNOS[0].user_id}';
    document.getElementById('ind-previa-comp').value = '2027-08';
    document.getElementById('ind-previa-base').value = '';
    document.getElementById('ind-previa-ajuste').value = '';
    document.getElementById('ind-calc-limpar-ajuste').checked = false;
    document.getElementById('ind-form-previa').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `document.getElementById('ind-previa-resultado').textContent.includes('Aguardando retorno em agosto (sem Pix)')`);
  const previaAgostoSemRetorno = await avaliar(pageCdp, `document.getElementById('ind-previa-resultado').textContent`);
  assert.match(previaAgostoSemRetorno, /Retorno em agosto ainda não confirmado/);

  // Atualiza plano base de Ana Martins confirmando retorno em agosto e testando uf/municipio customizados
  await avaliar(pageCdp, `
    document.getElementById('ind-plano-aluno').value = '${ALUNOS[0].user_id}';
    document.getElementById('ind-plano-base').value = '250.00';
    document.getElementById('ind-plano-turma').value = 'ifmg-manha';
    document.getElementById('ind-plano-uf').value = 'SP';
    document.getElementById('ind-plano-municipio').value = 'Campinas';
    document.getElementById('ind-plano-recesso').checked = true;
    document.getElementById('ind-plano-retorno-agosto').checked = true;
    document.getElementById('ind-plano-confiavel').checked = true;
    document.getElementById('ind-plano-motivo').value = 'Base bruta 2027 com recesso de julho e retorno agosto confirmados';
    document.getElementById('ind-form-plano-base').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `document.getElementById('ind-planos-base-body').textContent.includes('Confirmado') && !document.getElementById('ind-btn-salvar-plano').disabled`);

  // Configura plano base de Lucas Rocha como contrato LEGADO (sem recesso de julho, R$ 300,00)
  await avaliar(pageCdp, `
    document.getElementById('ind-plano-aluno').value = '${ALUNOS[1].user_id}';
    document.getElementById('ind-plano-base').value = '300.00';
    document.getElementById('ind-plano-turma').value = '';
    document.getElementById('ind-plano-uf').value = 'MG';
    document.getElementById('ind-plano-municipio').value = 'Congonhas';
    document.getElementById('ind-plano-recesso').checked = false;
    document.getElementById('ind-plano-retorno-agosto').checked = false;
    document.getElementById('ind-plano-confiavel').checked = true;
    document.getElementById('ind-plano-motivo').value = 'Contrato legado sem recesso de julho';
    document.getElementById('ind-form-plano-base').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `document.getElementById('ind-planos-base-body').textContent.includes('Lucas Rocha') && document.getElementById('ind-planos-base-body').textContent.includes('Legado (sem recesso)') && !document.getElementById('ind-btn-salvar-plano').disabled`);

  // Valida que RPC listar_planos_base reflete os planos configurados (incluindo uf e municipio)
  const planosRpc = await avaliar(pageCdp, `
    fetch('/__mock/rpc/indicacoes_painel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_acao: 'listar_planos_base', p_dados: {} }),
    }).then(r => r.json())
  `);
  assert.ok(planosRpc.data.some(p => p.aluno_id === ALUNOS[0].user_id && p.recesso_julho === true && p.valor_bruto_centavos === 25000 && p.uf === 'SP' && p.municipio === 'Campinas'));
  assert.ok(planosRpc.data.some(p => p.aluno_id === ALUNOS[1].user_id && p.recesso_julho === false && p.valor_bruto_centavos === 30000 && p.uf === 'MG' && p.municipio === 'Congonhas'));

  // Valida manter vs limpar ajuste manual salvo (#ind-calc-limpar-ajuste) na competência 2027-03 de Ana (ajuste salvo = R$ 350,00)
  await avaliar(pageCdp, `
    document.getElementById('ind-previa-feedback').textContent = '';
    document.getElementById('ind-previa-aluno').value = '${ALUNOS[0].user_id}';
    document.getElementById('ind-previa-comp').value = '2027-03';
    document.getElementById('ind-previa-base').value = '';
    document.getElementById('ind-previa-ajuste').value = '';
    document.getElementById('ind-calc-limpar-ajuste').checked = false;
    document.getElementById('ind-form-previa').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `document.getElementById('ind-previa-resultado').textContent.includes('350,00')`);
  const previaAjusteMantido = await avaliar(pageCdp, `document.getElementById('ind-previa-resultado').textContent`);
  assert.match(previaAjusteMantido, /350,00/);

  await avaliar(pageCdp, `
    document.getElementById('ind-previa-feedback').textContent = '';
    document.getElementById('ind-calc-limpar-ajuste').checked = true;
    document.getElementById('ind-calc-limpar-ajuste').dispatchEvent(new Event('change'));
    document.getElementById('ind-form-previa').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `document.getElementById('ind-previa-resultado').textContent.includes('Mantido o valor-base')`);
  const previaAjusteLimpo = await avaliar(pageCdp, `document.getElementById('ind-previa-resultado').textContent`);
  assert.match(previaAjusteLimpo, /Mantido o valor-base/);
  assert.doesNotMatch(previaAjusteLimpo, /350,00/);
  await avaliar(pageCdp, `document.getElementById('ind-calc-limpar-ajuste').checked = false;`);

  // Prévia em julho: Ana (com recesso) -> recesso_preservado com reserva opcional de 20% (R$ 50,00)
  await avaliar(pageCdp, `
    document.getElementById('ind-previa-feedback').textContent = '';
    document.getElementById('ind-previa-aluno').value = '${ALUNOS[0].user_id}';
    document.getElementById('ind-previa-comp').value = '2027-07';
    document.getElementById('ind-previa-base').value = '';
    document.getElementById('ind-previa-ajuste').value = '';
    document.getElementById('ind-form-previa').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `/Recesso de julho preservado/.test(document.getElementById('ind-previa-feedback').textContent) && document.getElementById('ind-previa-resultado').textContent.includes('50,00')`);
  const previaJulhoRecesso = await avaliar(pageCdp, `document.getElementById('ind-previa-resultado').textContent`);
  assert.match(previaJulhoRecesso, /Bloqueado \(recesso preservado\)/);

  // Grava julho de Ana para aparecer também no extrato do aluno
  await avaliar(pageCdp, `
    document.getElementById('ind-previa-feedback').textContent = '';
    document.getElementById('ind-previa-motivo').value = 'Registro contratual de recesso de julho';
    document.getElementById('ind-btn-recalcular').click();
  `);
  await esperarCondicao(pageCdp, `document.getElementById('ind-previa-feedback').textContent === 'Cálculo gravado.' && document.getElementById('ind-competencias-body').textContent.includes('07/2027') && document.getElementById('ind-competencias-body').textContent.includes('Sem mensalidade')`);

  // Prévia em julho: Lucas (legado sem recesso) -> mensalidade regular de R$ 300,00!
  await avaliar(pageCdp, `
    document.getElementById('ind-previa-feedback').textContent = '';
    document.getElementById('ind-previa-aluno').value = '${ALUNOS[1].user_id}';
    document.getElementById('ind-previa-comp').value = '2027-07';
    document.getElementById('ind-previa-base').value = '';
    document.getElementById('ind-previa-ajuste').value = '';
    document.getElementById('ind-form-previa').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `document.getElementById('ind-previa-feedback').textContent === 'Prévia conferida com o motor de cálculo.' && document.getElementById('ind-previa-resultado').textContent.includes('300,00') && document.getElementById('ind-previa-resultado').textContent.includes('Calculada')`);

  // Emite reserva opcional de julho (20% = R$ 50,00) para Ana Martins
  await avaliar(pageCdp, `
    document.getElementById('ind-reserva-aluno').value = '${ALUNOS[0].user_id}';
    document.getElementById('ind-reserva-ano').value = '2027';
    document.getElementById('ind-reserva-venc').value = '2027-07-10';
    document.getElementById('ind-reserva-motivo').value = 'Reserva opcional de vaga solicitada para julho';
    document.getElementById('ind-form-reserva-julho').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `document.getElementById('ind-reservas-julho-body').textContent.includes('Ana Martins') && document.getElementById('ind-reservas-julho-body').textContent.includes('50,00') && !document.getElementById('ind-btn-reserva-julho').disabled`);
  assert.ok(dialogMessages.some(m => /20%/.test(m) && /agosto/i.test(m)), 'Confirmação de reserva opcional de julho não exibida');

  // Valida que RPC listar_reservas_julho reflete a reserva emitida
  const reservasRpc = await avaliar(pageCdp, `
    fetch('/__mock/rpc/indicacoes_painel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_acao: 'listar_reservas_julho', p_dados: {} }),
    }).then(r => r.json())
  `);
  assert.ok(reservasRpc.data.some(r => r.aluno_id === ALUNOS[0].user_id && r.ano === 2027 && r.valor_centavos === 5000));

  // Bloqueia reserva opcional de julho em contrato legado (Lucas Rocha)
  await avaliar(pageCdp, `
    document.getElementById('ind-reserva-aluno').value = '${ALUNOS[1].user_id}';
    document.getElementById('ind-reserva-ano').value = '2027';
    document.getElementById('ind-reserva-motivo').value = 'Tentativa em contrato legado';
    document.getElementById('ind-form-reserva-julho').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `/contrato legado sem recesso de julho/i.test(document.getElementById('ind-reserva-feedback').textContent) && !document.getElementById('ind-btn-reserva-julho').disabled`);

  // ==================== 1C. SINCRONIZAÇÃO DE ELEGIBILIDADE ====================
  await avaliar(pageCdp, `
    document.getElementById('ind-sinc-aluno').value = '${ALUNOS[0].user_id}';
    document.getElementById('ind-sinc-comp').value = '2027-03';
    document.getElementById('ind-sinc-ref').value = '2027-03-14';
    document.getElementById('ind-sinc-motivo').value = 'Sincronização de elegibilidade e corte D+3 E2E';
    document.getElementById('ind-form-sincronizar').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `/Sincronização concluída/i.test(document.getElementById('ind-sinc-feedback').textContent) && !document.getElementById('ind-btn-sincronizar').disabled`);
  assert.match(await avaliar(pageCdp, `document.getElementById('ind-historico-body').textContent`), /Competência sincronizada/);

  // ==================== 1D. TESTE DO PISO PIX (FIX #4: R$ 5,00 − 10% = R$ 4,50) ====================
  await avaliar(pageCdp, `
    document.getElementById('ind-previa-feedback').textContent = '';
    document.getElementById('ind-previa-aluno').value = '${ALUNOS[0].user_id}';
    document.getElementById('ind-previa-comp').value = '2027-04';
    document.getElementById('ind-previa-base').value = '5.00';
    document.getElementById('ind-previa-ajuste').value = '';
    document.getElementById('ind-form-previa').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `/fora da faixa Pix/i.test(document.getElementById('ind-previa-feedback').textContent) && document.getElementById('ind-previa-resultado').textContent.includes('4,50')`);
  const previaPisoPix = await avaliar(pageCdp, `document.getElementById('ind-previa-resultado').textContent`);
  assert.match(previaPisoPix, /R\$\s*4,50/);
  assert.match(previaPisoPix, /Conferência docente \(fora da faixa Pix\)/);
  assert.match(previaPisoPix, /sem emissão de Pix e sem arredondar para o piso/i);
  assert.match(previaPisoPix, /Bloqueada \(requer conferência docente\)/);
  // Confirma que o total final previsto é exatamente R$ 4,50 e NÃO arredondado para R$ 5,00
  const totalPrevistoText = await avaliar(pageCdp, `document.querySelector('#ind-previa-resultado .ind-comp-total dd').textContent`);
  assert.match(totalPrevistoText, /R\$\s*4,50/);
  assert.doesNotMatch(totalPrevistoText, /5,00/);

  // Grava o cálculo de R$ 4,50 para verificar tabela de competências e card de conferência pendente
  await avaliar(pageCdp, `
    document.getElementById('ind-previa-feedback').textContent = '';
    document.getElementById('ind-previa-motivo').value = 'Validação piso Pix R$ 4,50 sem arredondar';
    document.getElementById('ind-btn-recalcular').click();
  `);
  await esperarCondicao(pageCdp, `document.getElementById('ind-previa-feedback').textContent === 'Cálculo gravado.' && document.getElementById('ind-competencias-body').textContent.includes('04/2027') && document.getElementById('ind-competencias-body').textContent.includes('4,50')`);
  const textoDivergencias = await avaliar(pageCdp, `document.getElementById('ind-divergencias-list').textContent`);
  assert.match(textoDivergencias, /Fora da faixa Pix/);
  assert.match(textoDivergencias, /R\$\s*4,50/);
  assert.match(textoDivergencias, /Nenhum Pix foi emitido nem arredondado para o piso/);

  // Registra feriado municipal
  await avaliar(pageCdp, `
    document.getElementById('ind-feriado-feedback').textContent = '';
    document.getElementById('ind-feriado-data').value = '2027-12-17';
    document.getElementById('ind-feriado-escopo').value = 'municipal';
    document.getElementById('ind-feriado-escopo').dispatchEvent(new Event('change'));
    document.getElementById('ind-feriado-uf').value = 'MG';
    document.getElementById('ind-feriado-mun').value = 'Congonhas';
    document.getElementById('ind-feriado-nome').value = 'Aniversário de Congonhas';
    document.getElementById('ind-feriado-motivo').value = 'Inclusão do feriado municipal 2027';
    document.getElementById('ind-form-feriado').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `document.getElementById('ind-feriado-feedback').textContent === 'Feriado salvo.' && document.getElementById('ind-feriados-body').textContent.includes('Aniversário de Congonhas')`);

  // Captura específica da área de conferência R$ 4,50 + base bruta / recesso / reserva opcional
  await setViewport(1440, 1150, false);
  await avaliar(pageCdp, `document.getElementById('ind-previa-resultado').scrollIntoView({ block: 'start' })`);
  await new Promise(res => setTimeout(res, 120));
  await assertSemOverflow('docente-conferencia-recesso-claro');
  await salvarCaptura(pageCdp, '08-docente-conferencia-pix-recesso-claro.png', { beyondViewport: false });

  // Volta ao topo para captura completa desktop claro (1440x900)
  await setViewport(1440, 900, false);
  await avaliar(pageCdp, `window.scrollTo(0, 0)`);
  await new Promise(res => setTimeout(res, 100));
  await assertSemOverflow('docente-desktop-claro');
  await salvarCaptura(pageCdp, '01-docente-indicacoes-desktop-claro.png');

  // ==================== 2. DOCENTE DESKTOP ESCURO ====================
  await avaliar(pageCdp, `document.getElementById('theme-toggle').click()`);
  await esperarCondicao(pageCdp, `document.documentElement.dataset.theme === 'dark'`);
  await assertSemOverflow('docente-desktop-escuro');
  await salvarCaptura(pageCdp, '02-docente-indicacoes-desktop-escuro.png');

  // ==================== 3. DOCENTE CELULAR 390 (ESCURO E CLARO) ====================
  await setViewport(390, 844, true);
  await esperarCondicao(pageCdp, `window.innerWidth === 390`);
  await new Promise(res => setTimeout(res, 150));
  await assertSemOverflow('docente-celular-390-escuro');

  await avaliar(pageCdp, `document.getElementById('theme-toggle').click()`);
  await esperarCondicao(pageCdp, `document.documentElement.dataset.theme === 'light'`);
  await new Promise(res => setTimeout(res, 150));
  await assertSemOverflow('docente-celular-390-claro');
  await salvarCaptura(pageCdp, '03-docente-indicacoes-celular-390-claro.png');

  // ==================== 7. DOCENTE BLOQUEIO 42501 ====================
  await setViewport(1440, 900, false);
  state.mode = 'denied';
  await avaliar(pageCdp, `document.getElementById('ind-refresh').click()`);
  await esperarCondicao(pageCdp, `document.getElementById('ind-content').hidden && !document.getElementById('ind-access-denied').hidden`);
  const textoAposBloqueio = await avaliar(pageCdp, `document.body.innerText`);
  assert.doesNotMatch(textoAposBloqueio, /Ana Martins|Lucas Rocha|Clara Silva|Bruno Silva|Sofia Silva|Pedro Alves|familia\.silva/);
  await assertSemOverflow('docente-bloqueio-42501');
  await salvarCaptura(pageCdp, '07-docente-bloqueio-42501-claro.png');

  // Fallback gracioso 42883/PGRST202 (docente)
  state.mode = 'missing';
  await pageCdp.send('Page.navigate', { url: `${baseUrl}/indicacoes.html` });
  await esperarCondicao(pageCdp, `!document.getElementById('ind-fallback').hidden && document.getElementById('ind-content').hidden`);

  // ==================== 4. ALUNO DESKTOP CLARO (beneficios.html) ====================
  state.role = 'aluno';
  state.mode = 'ok';
  state.currentAlunoId = ALUNOS[0].user_id;

  // Primeiro valida o payload bruto da RPC meu_extrato_beneficios (zero percentualAnterior/percentualNovo!)
  const extratoBruto = processarMeuExtrato(state);
  assert.ok(Array.isArray(extratoBruto.data.avisos) && extratoBruto.data.avisos.length >= 2);
  for (const av of extratoBruto.data.avisos) {
    assert.equal(Object.hasOwn(av, 'percentualAnterior'), false, 'meu_extrato_beneficios não deve expor percentualAnterior');
    assert.equal(Object.hasOwn(av, 'percentualNovo'), false, 'meu_extrato_beneficios não deve expor percentualNovo');
    assert.doesNotMatch(av.mensagem, /%|Lucas|Clara|Bruno|Sofia|Pedro|inadimpl|atraso/i);
  }

  await setViewport(1440, 900, false);
  await pageCdp.send('Page.navigate', { url: `${baseUrl}/beneficios.html` });
  await esperarCondicao(pageCdp, `!document.getElementById('ben-content').hidden && document.getElementById('ben-destaque').textContent.includes('07/2027')`);

  const validarPrivacidadeAluno = async rotulo => {
    const textoAluno = await avaliar(pageCdp, `document.body.innerText`);
    // Composição natural + recesso + conferência docente visíveis
    assert.match(textoAluno, /Recesso de julho/);
    assert.match(textoAluno, /50,00/);
    assert.match(textoAluno, /4,50/);
    assert.match(textoAluno, /Em conferência pelo professor/);
    // ZERO códigos técnicos internos expostos ao aluno
    assert.doesNotMatch(
      textoAluno,
      /aguardando_conferencia_valor|aguardando_conferencia_base|aguardando_conferencia_legado|divergencia_pix|recesso_preservado|congelada_pix/,
      `Código técnico vazado para aluno em ${rotulo}`,
    );
    // ZERO PII de outros alunos, UUIDs, IDs internos ou exposição de inadimplência alheia!
    assert.doesNotMatch(
      textoAluno,
      /Lucas Rocha|Clara Silva|Bruno Silva|Sofia Silva|Pedro Alves|familia\.silva|lucas\.rocha|sofia\.silva|pedro\.alves/,
      `PII de terceiro vazado em ${rotulo}`,
    );
    assert.doesNotMatch(
      textoAluno,
      /11111111-|22222222-|33333333-|44444444-|55555555-|66666666-|aaaaaaaa-|bbbbbbbb-|aviso_ben_/,
      `ID interno vazado em ${rotulo}`,
    );
    assert.doesNotMatch(
      textoAluno,
      /inadimpl|dívida|divida|estorno|devedor|atraso|20%\s*→\s*10%|10%\s*→\s*20%/i,
      `Texto que expõe terceiros/deltas vazado em ${rotulo}`,
    );
  };

  await validarPrivacidadeAluno('aluno-desktop-claro-recesso');

  // Também verifica destaque direto da competência 2027-04 (R$ 4,50 fora da faixa Pix -> mensagem natural sem códigos)
  const backupJulho = state.competencias.filter(c => c.aluno_id === ALUNOS[0].user_id && c.competencia === '2027-07-01');
  state.competencias = state.competencias.filter(c => !(c.aluno_id === ALUNOS[0].user_id && c.competencia === '2027-07-01'));
  await avaliar(pageCdp, `document.getElementById('ben-refresh').click()`);
  await esperarCondicao(pageCdp, `document.getElementById('ben-destaque').textContent.includes('04/2027') && document.getElementById('ben-destaque').textContent.includes('4,50')`);
  const destaqueValorForaFaixa = await avaliar(pageCdp, `document.getElementById('ben-destaque').textContent`);
  assert.match(destaqueValorForaFaixa, /O valor desta mensalidade está em conferência pelo professor antes da emissão da cobrança Pix/);
  assert.match(destaqueValorForaFaixa, /Em conferência pelo professor/);
  assert.doesNotMatch(destaqueValorForaFaixa, /aguardando_conferencia_valor/);

  // Restaura julho para capturas completas (recesso no destaque + 04/2027 R$ 4,50 e demais meses na tabela)
  state.competencias.unshift(...backupJulho);
  await avaliar(pageCdp, `document.getElementById('ben-refresh').click()`);
  await esperarCondicao(pageCdp, `document.getElementById('ben-destaque').textContent.includes('07/2027')`);
  await validarPrivacidadeAluno('aluno-desktop-claro-completo');

  await assertSemOverflow('aluno-desktop-claro');
  await salvarCaptura(pageCdp, '04-aluno-beneficios-desktop-claro.png');

  // ==================== 5. ALUNO DESKTOP ESCURO ====================
  await avaliar(pageCdp, `document.getElementById('theme-toggle').click()`);
  await esperarCondicao(pageCdp, `document.documentElement.dataset.theme === 'dark'`);
  await assertSemOverflow('aluno-desktop-escuro');
  await salvarCaptura(pageCdp, '05-aluno-beneficios-desktop-escuro.png');

  // ==================== 6. ALUNO CELULAR 390 (ESCURO E CLARO) ====================
  await setViewport(390, 844, true);
  await esperarCondicao(pageCdp, `window.innerWidth === 390`);
  await new Promise(res => setTimeout(res, 150));
  await assertSemOverflow('aluno-celular-390-escuro');

  await avaliar(pageCdp, `document.getElementById('theme-toggle').click()`);
  await esperarCondicao(pageCdp, `document.documentElement.dataset.theme === 'light'`);
  await new Promise(res => setTimeout(res, 150));
  await assertSemOverflow('aluno-celular-390-claro');
  await salvarCaptura(pageCdp, '06-aluno-beneficios-celular-390-claro.png');

  // Fallback gracioso 42883/PGRST202 (aluno)
  state.mode = 'missing';
  await pageCdp.send('Page.navigate', { url: `${baseUrl}/beneficios.html` });
  await esperarCondicao(pageCdp, `!document.getElementById('ben-fallback').hidden && document.getElementById('ben-content').hidden`);

  // ==================== 9. PROPOSTA27 + EDITAR-PROPOSTA27 + LIBERAR27 (FIX #4 + FIX #1 + FIX #2) ====================
  state.role = 'professor';
  state.mode = 'ok';
  await setViewport(1440, 900, false);
  await pageCdp.send('Page.navigate', { url: `${baseUrl}/__test/proposta-harness.html` });
  await esperarCondicao(pageCdp, `window.__propostaReady === true`);

  await avaliar(pageCdp, `document.getElementById('abrir-proposta').click()`);
  await esperarCondicao(pageCdp, `Boolean(document.querySelector('dialog.proposta27 #liberar27')) && !document.querySelector('dialog.proposta27 .entrada').hidden`);

  // Preenche R$ 5,00 − 10% = R$ 4,50 -> deve exibir alerta de conferência e bloquear #liberar27
  await avaliar(pageCdp, `{
    const f = document.querySelector('dialog.proposta27 form');
    f.elements.inicio.value = '2027-03-10';
    f.elements.horario.value = 'Segunda e quarta às 14h, on-line';
    f.elements.ajuste.value = '5,00';
    f.elements.indicacoes.value = '1';
    f.dispatchEvent(new Event('input', { bubbles: true }));
  }`);
  await esperarCondicao(pageCdp, `document.querySelector('dialog.proposta27 output').textContent.includes('4,50') && !document.getElementById('avisoFaixaPix27').hidden`);

  const estadoPropostaForaFaixa = await avaliar(pageCdp, `({
    out: document.querySelector('dialog.proposta27 output').textContent,
    status: document.querySelector('dialog.proposta27 form [role=status]').textContent,
    avisoPix: document.getElementById('avisoFaixaPix27').textContent,
    btnDisabled: document.getElementById('liberar27').disabled,
  })`);
  assert.match(estadoPropostaForaFaixa.out, /R\$\s*4,50/);
  assert.match(estadoPropostaForaFaixa.out, /fora da faixa Pix/i);
  assert.match(estadoPropostaForaFaixa.status, /fora da faixa Pix/i);
  assert.match(estadoPropostaForaFaixa.avisoPix, /Bloqueado.*fora da faixa Pix/i);
  assert.equal(estadoPropostaForaFaixa.btnDisabled, true, 'Botão #liberar27 deve ficar bloqueado para R$ 4,50');

  await assertSemOverflow('proposta27-fora-faixa-pix');
  await salvarCaptura(pageCdp, '09-proposta27-fora-faixa-pix-claro.png');

  // Volta para base tabela (R$ 250,00 − 10% = R$ 225,00) -> libera botão e testa alerta de renovação líquida + bloqueio autoindicação
  await avaliar(pageCdp, `{
    const f = document.querySelector('dialog.proposta27 form');
    f.elements.ajuste.value = '';
    f.dispatchEvent(new Event('input', { bubbles: true }));
    const ren = document.getElementById('renovar27');
    ren.value = '225,00';
    ren.dispatchEvent(new Event('input', { bubbles: true }));
    const conta = document.getElementById('conta27');
    conta.value = '${ALUNOS[0].user_id}';
    conta.dispatchEvent(new Event('change', { bubbles: true }));
  }`);
  await esperarCondicao(pageCdp, `!document.getElementById('liberar27').disabled && !document.getElementById('avisoRenovacao36').hidden`);

  const estadoPropostaValida = await avaliar(pageCdp, `({
    out: document.querySelector('dialog.proposta27 output').textContent,
    avisoRen: document.getElementById('avisoRenovacao36').textContent,
    selfIndDisabled: [...document.getElementById('indicador36').options].find(o => o.value === '${ALUNOS[0].user_id}')?.disabled,
    selfIrmaoDisabled: document.querySelector('#irmaos36 input[value="${ALUNOS[0].user_id}"]')?.disabled,
    recessoCheckboxExiste: document.getElementById('recessoJulho36') !== null,
    notaRecessoVisivel: /Contrato 2027 com recesso obrigatório em julho/i.test(document.getElementById('beneficios36').textContent),
  })`);
  assert.match(estadoPropostaValida.out, /R\$\s*225,00/);
  assert.match(estadoPropostaValida.avisoRen, /base bruta contratada/i);
  assert.equal(estadoPropostaValida.selfIndDisabled, true);
  assert.equal(estadoPropostaValida.selfIrmaoDisabled, true);
  assert.equal(estadoPropostaValida.recessoCheckboxExiste, false, 'Checkbox #recessoJulho36 não deve existir em contratos 2027');
  assert.equal(estadoPropostaValida.notaRecessoVisivel, true, 'Nota somente leitura de recesso obrigatório em julho deve estar visível');

  // Zero erros JS/console em todo o percurso!
  assert.deepEqual(consoleErrors, [], `console.error detectados: ${consoleErrors.join('; ')}`);
  assert.deepEqual(pageErrors, [], `pageerror detectados: ${pageErrors.join('; ')}`);
});
