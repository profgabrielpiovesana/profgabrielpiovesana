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
  gerarAvisoAnonimizado,
} from '../../scripts/portal/indicacoes-motor.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const EVIDENCIAS_DIR = path.join(ROOT, 'local-dev', 'evidencias-0036');
const CHROME_BIN = '/home/gabriel/.cache/puppeteer/chrome/linux-156.0.8078.47/chrome-linux64/chrome';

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
  { user_id: '55555555-5555-4555-8555-555555555505', nome: 'Pedro Alves', email: 'pedro.alves@exemplo.test', ativo: true },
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
  const avisoRetomada = gerarAvisoAnonimizado({
    alunoId: ALUNOS[0].user_id,
    competencia: '2027-04',
    tipo: 'beneficio_reativado_ciclo',
    percentualAnterior: 10,
    percentualNovo: 20,
    motivoCategoria: 'ciclo_beneficio_reativado',
    acaoKey: 'seed-aviso-02',
  });

  return {
    mode: 'ok', // 'ok' | 'denied' | 'missing'
    role: 'professor', // 'professor' | 'aluno'
    currentAlunoId: ALUNOS[0].user_id,
    seq: 10,
    idem: new Map(),
    vinculos: [
      {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01',
        tipo: 'indicacao_comum',
        indicador_aluno_id: ALUNOS[0].user_id,
        indicado_aluno_id: ALUNOS[1].user_id,
        turma_id: null,
        status: 'ativa',
        motivo: 'Indicação validada na matrícula de fevereiro',
        competencia_inicial: '2027-02-01',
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
        indicado_aluno_id: ALUNOS[4].user_id,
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
        requer_conferencia_legado: false,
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
        requer_conferencia_legado: false,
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
        aviso_id: avisoRetomada.avisoId,
        aluno_id: avisoRetomada.alunoId,
        competencia: '2027-04-01',
        tipo: avisoRetomada.tipo,
        percentual_anterior: avisoRetomada.percentualAnterior,
        percentual_novo: avisoRetomada.percentualNovo,
        motivo_categoria: avisoRetomada.motivoCategoria,
        mensagem_aluno: avisoRetomada.mensagem,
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
        motivo: 'Indicação validada na matrícula de fevereiro',
        criado_em: '2027-01-20T14:00:00.000Z',
      },
    ],
  };
}

function executarCalculoMock(state, dados, persistir) {
  const alunoId = dados.aluno_id;
  const compStr = String(dados.competencia || '2027-03-01').slice(0, 7);
  const compDate = `${compStr}-01`;
  if (compStr.endsWith('-07')) {
    return {
      alunoId,
      competencia: compStr,
      statusCompetencia: 'recesso_preservado',
      requerConferenciaLegado: false,
      programaAplicado: 'nenhum',
      percentualAplicado: 0,
      descontoCentavos: 0,
      divergenciaPix: false,
    };
  }
  const baseCentavos = Number(dados.base_centavos || 40000);
  const ajusteManualCentavos = dados.ajuste_manual_centavos == null ? null : Number(dados.ajuste_manual_centavos);
  const ativos = state.vinculos.filter(v =>
    v.indicador_aluno_id === alunoId &&
    ['ativa', 'em_tolerancia', 'perda_confirmada', 'suspensa_conferencia'].includes(v.status) &&
    String(v.competencia_inicial).slice(0, 7) <= compStr &&
    (!v.competencia_final || String(v.competencia_final).slice(0, 7) > compStr),
  );
  const legado = ativos.some(v => v.origem_legado_ambigua);
  const calc = calcularComposicaoMensalidade({
    alunoId,
    baseCentavos,
    ajusteManualCentavos,
    beneficiosElegiveis: {
      indicadosPagos: ativos.filter(v => v.tipo === 'indicacao_comum' && !v.origem_legado_ambigua).map(v => v.indicado_aluno_id),
      organizadosEmDia: ativos.filter(v => v.tipo === 'organizador_turma' && !v.origem_legado_ambigua).map(v => v.indicado_aluno_id),
      irmaosVinculados: ativos.filter(v => v.tipo === 'irmaos' && !v.origem_legado_ambigua).map(v => v.indicado_aluno_id),
    },
    arredondamento: dados.arredondamento || 'nearest',
    origemLegadoAmbigua: legado,
    competencia: compStr,
  });
  const existente = state.competencias.find(c => c.aluno_id === alunoId && c.competencia === compDate);
  const pixEmitidoCentavos = existente?.pix_emitido_centavos ?? null;
  const divergenciaPix = pixEmitidoCentavos != null && pixEmitidoCentavos !== calc.totalCentavos;
  const statusCompetencia = divergenciaPix
    ? 'divergencia_pix'
    : legado
      ? 'aguardando_conferencia_legado'
      : pixEmitidoCentavos != null
        ? 'congelada_pix'
        : 'calculada';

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
    requerConferenciaLegado: legado,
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
      requer_conferencia_legado: legado,
      pix_emitido_centavos: pixEmitidoCentavos,
      divergencia_pix: divergenciaPix,
      status_competencia: statusCompetencia,
    };
    const idx = state.competencias.findIndex(c => c.aluno_id === alunoId && c.competencia === compDate);
    if (idx >= 0) state.competencias[idx] = row;
    else state.competencias.unshift(row);
    state.historico.unshift({
      id: ++state.seq,
      aluno_id: alunoId,
      vinculo_id: null,
      competencia: compDate,
      acao: 'calcular_competencia',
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
    return { data: { vinculos: state.vinculos, competencias: state.competencias } };
  }
  if (acao === 'listar_divergencias_pix') {
    return { data: state.competencias.filter(c => c.divergencia_pix || c.requer_conferencia_legado) };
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
    const duplicado = state.vinculos.some(v =>
      ['ativa', 'em_tolerancia', 'perda_confirmada', 'suspensa_conferencia'].includes(v.status) &&
      v.tipo === dados.tipo &&
      v.indicador_aluno_id === dados.indicador_aluno_id &&
      v.indicado_aluno_id === dados.indicado_aluno_id &&
      (v.turma_id || '') === (dados.turma_id || ''),
    );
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
        .map(c => ({
          competencia: c.competencia.slice(0, 7),
          baseCentavos: c.base_centavos,
          ajusteManualCentavos: c.ajuste_manual_centavos,
          baseAjustadaCentavos: c.base_ajustada_centavos,
          programaAplicado: c.programa_aplicado,
          percentualAplicado: c.percentual_aplicado,
          descontoCentavos: c.desconto_centavos,
          totalCentavos: c.total_centavos,
          requerConferenciaLegado: c.requer_conferencia_legado,
          divergenciaPix: c.divergencia_pix,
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
          percentualAnterior: a.percentual_anterior,
          percentualNovo: a.percentual_novo,
          motivoCategoria: a.motivo_categoria,
          mensagem: a.mensagem_aluno,
          criadoEm: a.criado_em,
        })),
    },
  };
}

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

async function esperarCondicao(cdp, expr, timeoutMs = 6000) {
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

async function salvarCaptura(cdp, nomeArquivo) {
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
  const target = path.join(EVIDENCIAS_DIR, nomeArquivo);
  await fs.writeFile(target, Buffer.from(data, 'base64'));
  return target;
}

test('E2E Chromium real: painel docente, portal do aluno, temas, celular, fallback e bloqueio 42501', async t => {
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
  pageCdp.ws.addEventListener('message', ev => {
    const msg = JSON.parse(ev.data);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
      consoleErrors.push(msg.params.args?.map(a => a.value ?? a.description).join(' ') || 'console.error');
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      pageErrors.push(msg.params?.exceptionDetails?.text || 'pageerror');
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

  // Cria vínculo válido (Lucas -> Clara)
  await avaliar(pageCdp, `
    document.getElementById('ind-indicador').value = '${ALUNOS[1].user_id}';
    document.getElementById('ind-indicado').value = '${ALUNOS[2].user_id}';
    document.getElementById('ind-tipo').value = 'indicacao_comum';
    document.getElementById('ind-comp-inicial').value = '2027-03';
    document.getElementById('ind-motivo').value = 'Indicação confirmada no painel E2E';
    document.getElementById('ind-form-vinculo').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `document.querySelectorAll('#ind-vinculos-list li').length === 4`);

  // Confere legado ambíguo
  await avaliar(pageCdp, `
    const btn = document.querySelector('#ind-legados-list button');
    btn.click();
    document.getElementById('ind-dlg-motivo').value = 'Conferência documental concluída';
    document.getElementById('ind-dialog-form').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `document.getElementById('ind-kpi-legados').textContent === '0'`);

  // Encerra o vínculo recém-criado com histórico
  await avaliar(pageCdp, `
    const card = [...document.querySelectorAll('#ind-vinculos-list li')].find(li => li.textContent.includes('Indicação confirmada no painel E2E'));
    const btnEnc = [...card.querySelectorAll('button')].find(b => b.textContent === 'Encerrar');
    btnEnc.click();
    document.getElementById('ind-dlg-motivo').value = 'Encerramento administrativo E2E';
    document.getElementById('ind-dialog-form').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `document.getElementById('ind-vinculos-list').textContent.includes('Encerramento administrativo E2E')`);

  // Simula prévia (ajuste manual antes do desconto)
  await avaliar(pageCdp, `
    document.getElementById('ind-previa-aluno').value = '${ALUNOS[0].user_id}';
    document.getElementById('ind-previa-comp').value = '2027-03';
    document.getElementById('ind-previa-base').value = '400';
    document.getElementById('ind-previa-ajuste').value = '350';
    document.getElementById('ind-form-previa').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `!document.getElementById('ind-previa-resultado').hidden && document.getElementById('ind-previa-resultado').textContent.includes('280,00')`);

  // Registra feriado municipal
  await avaliar(pageCdp, `
    document.getElementById('ind-feriado-data').value = '2027-12-17';
    document.getElementById('ind-feriado-escopo').value = 'municipal';
    document.getElementById('ind-feriado-escopo').dispatchEvent(new Event('change'));
    document.getElementById('ind-feriado-uf').value = 'MG';
    document.getElementById('ind-feriado-mun').value = 'Congonhas';
    document.getElementById('ind-feriado-nome').value = 'Aniversário de Congonhas';
    document.getElementById('ind-feriado-motivo').value = 'Inclusão do feriado municipal 2027';
    document.getElementById('ind-form-feriado').requestSubmit();
  `);
  await esperarCondicao(pageCdp, `document.getElementById('ind-feriados-body').textContent.includes('Aniversário de Congonhas')`);

  await assertSemOverflow('docente-desktop-claro');
  // Volta ao topo para captura limpa
  await avaliar(pageCdp, `window.scrollTo(0, 0)`);
  await salvarCaptura(pageCdp, '01-docente-indicacoes-desktop-claro.png');

  // ==================== 2. DOCENTE DESKTOP ESCURO ====================
  await avaliar(pageCdp, `document.getElementById('theme-toggle').click()`);
  await esperarCondicao(pageCdp, `document.documentElement.dataset.theme === 'dark'`);
  await assertSemOverflow('docente-desktop-escuro');
  await salvarCaptura(pageCdp, '02-docente-indicacoes-desktop-escuro.png');

  // ==================== 3. DOCENTE CELULAR 390 CLARO ====================
  await avaliar(pageCdp, `document.getElementById('theme-toggle').click()`);
  await esperarCondicao(pageCdp, `document.documentElement.dataset.theme === 'light'`);
  await setViewport(390, 844, true);
  await esperarCondicao(pageCdp, `window.innerWidth === 390`);
  await new Promise(res => setTimeout(res, 150));
  await assertSemOverflow('docente-celular-390-claro');
  await salvarCaptura(pageCdp, '03-docente-indicacoes-celular-390-claro.png');

  // ==================== 7. DOCENTE BLOQUEIO 42501 ====================
  await setViewport(1440, 900, false);
  state.mode = 'denied';
  await avaliar(pageCdp, `document.getElementById('ind-refresh').click()`);
  await esperarCondicao(pageCdp, `document.getElementById('ind-content').hidden && !document.getElementById('ind-access-denied').hidden`);
  const textoAposBloqueio = await avaliar(pageCdp, `document.body.innerText`);
  assert.doesNotMatch(textoAposBloqueio, /Ana Martins|Lucas Rocha|Clara Silva|Bruno Silva|Pedro Alves|familia\.silva/);
  await assertSemOverflow('docente-bloqueio-42501');
  await salvarCaptura(pageCdp, '07-docente-bloqueio-42501-claro.png');

  // Fallback gracioso 42883/PGRST202 (docente)
  state.mode = 'missing';
  await pageCdp.send('Page.navigate', { url: `${baseUrl}/indicacoes.html` });
  await esperarCondicao(pageCdp, `!document.getElementById('ind-fallback').hidden && document.getElementById('ind-content').hidden`);

  // ==================== 4. ALUNO DESKTOP CLARO ====================
  state.role = 'aluno';
  state.mode = 'ok';
  state.currentAlunoId = ALUNOS[0].user_id;
  await setViewport(1440, 900, false);
  await pageCdp.send('Page.navigate', { url: `${baseUrl}/beneficios.html` });
  await esperarCondicao(pageCdp, `!document.getElementById('ben-content').hidden && document.getElementById('ben-destaque').textContent.includes('315,00')`);

  const textoAluno = await avaliar(pageCdp, `document.body.innerText`);
  assert.match(textoAluno, /400,00/);
  assert.match(textoAluno, /350,00/);
  assert.match(textoAluno, /35,00/);
  assert.match(textoAluno, /315,00/);
  // ZERO vazamento de terceiros, IDs internos ou dívida alheia!
  assert.doesNotMatch(textoAluno, /Lucas Rocha|Clara Silva|Bruno Silva|Pedro Alves|familia\.silva|lucas\.rocha|pedro\.alves/);
  assert.doesNotMatch(textoAluno, /11111111-|22222222-|33333333-|aaaaaaaa-|aviso_ben_/);
  assert.doesNotMatch(textoAluno, /inadimpl|dívida|divida|estorno|devedor/i);

  await assertSemOverflow('aluno-desktop-claro');
  await salvarCaptura(pageCdp, '04-aluno-beneficios-desktop-claro.png');

  // ==================== 5. ALUNO DESKTOP ESCURO ====================
  await avaliar(pageCdp, `document.getElementById('theme-toggle').click()`);
  await esperarCondicao(pageCdp, `document.documentElement.dataset.theme === 'dark'`);
  await assertSemOverflow('aluno-desktop-escuro');
  await salvarCaptura(pageCdp, '05-aluno-beneficios-desktop-escuro.png');

  // ==================== 6. ALUNO CELULAR 390 CLARO ====================
  await avaliar(pageCdp, `document.getElementById('theme-toggle').click()`);
  await esperarCondicao(pageCdp, `document.documentElement.dataset.theme === 'light'`);
  await setViewport(390, 844, true);
  await new Promise(res => setTimeout(res, 150));
  await assertSemOverflow('aluno-celular-390-claro');
  await salvarCaptura(pageCdp, '06-aluno-beneficios-celular-390-claro.png');

  // Fallback gracioso 42883/PGRST202 (aluno)
  state.mode = 'missing';
  await pageCdp.send('Page.navigate', { url: `${baseUrl}/beneficios.html` });
  await esperarCondicao(pageCdp, `!document.getElementById('ben-fallback').hidden && document.getElementById('ben-content').hidden`);

  // Zero erros JS/console
  assert.deepEqual(consoleErrors, [], `console.error detectados: ${consoleErrors.join('; ')}`);
  assert.deepEqual(pageErrors, [], `pageerror detectados: ${pageErrors.join('; ')}`);
});
