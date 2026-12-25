// Fonte única dos dados comerciais reais documentados em PLANEJAMENTO-CAMPANHAS.md (tabela 2027).
// Não alterar preços, descontos ou condições sem atualização formal do planejamento.

export const WHATSAPP_NUMERO = '5531999929813';
export const WHATSAPP_BASE_URL = `https://wa.me/${WHATSAPP_NUMERO}`;
export const INSTAGRAM_HANDLE = '@prof.gabrielpiovesana';
export const INSTAGRAM_URL = 'https://instagram.com/prof.gabrielpiovesana';
export const LOCAL_PRESENCIAL = 'Jardim Profeta, Congonhas/MG';

// Prazo padrão de reserva formal de vaga (em horas corridas, configurável administrativamente).
// Distinto da tolerância de 3 dias de mensalidades recorrentes.
export const PRAZO_RESERVA_HORAS_PADRAO = 48;
export const TOLERANCIA_MENSALIDADE_RECORRENTE_DIAS = 3;

// Permissões pedagógicas definitivas por modalidade.
// Gerador de listas e guia individual são recursos futuros do plano Individual (NÃO anunciar como disponíveis).
export const PERMISSOES_MODALIDADE = Object.freeze({
  avulsa: Object.freeze({
    aulasContratadas: true,
    enviadosPraMim: false,
    bibliotecaVideoaulas: false,
    bibliotecaListas: false,
    gabaritosResolucoesGerais: false,
    geradorListas: false,
    guiaIndividual: false,
  }),
  'turma-serie': Object.freeze({
    aulasContratadas: true,
    enviadosPraMim: true,
    bibliotecaVideoaulas: false,
    bibliotecaListas: false,
    gabaritosResolucoesGerais: false,
    geradorListas: false,
    guiaIndividual: false,
  }),
  'turma-ifmg': Object.freeze({
    aulasContratadas: true,
    enviadosPraMim: true,
    bibliotecaVideoaulas: false,
    bibliotecaListas: false,
    gabaritosResolucoesGerais: false,
    geradorListas: false,
    guiaIndividual: false,
  }),
  'turma-enem': Object.freeze({
    aulasContratadas: true,
    enviadosPraMim: true,
    bibliotecaVideoaulas: false,
    bibliotecaListas: false,
    gabaritosResolucoesGerais: false,
    geradorListas: false,
    guiaIndividual: false,
  }),
  individual: Object.freeze({
    aulasContratadas: true,
    enviadosPraMim: true,
    bibliotecaVideoaulas: true,
    bibliotecaListas: true,
    gabaritosResolucoesGerais: true,
    geradorListas: false,
    guiaIndividual: false,
    futuros: Object.freeze({
      geradorListas: true,
      guiaIndividual: true,
    }),
  }),
});

export const MODALIDADES = Object.freeze([
  Object.freeze({
    id: 'avulsa',
    nome: 'Aula avulsa individual',
    nomeCurto: 'Avulsa individual',
    tipo: 'individual',
    encontrosSemanais: '1 encontro independente',
    duracao: '1h',
    precoLabel: 'R$ 60',
    precoDetalhe: 'antecipados por encontro',
    publico: 'Fundamental II e Médio',
    disciplinas: 'Matemática ou Física',
    formato: `Presencial (${LOCAL_PRESENCIAL}) ou on-line`,
    material: 'Encontro focado nas dúvidas e exercícios combinados para a aula',
    resumo: 'Ideal para tirar dúvidas pontuais ou revisar uma prova específica.',
  }),
  Object.freeze({
    id: 'individual',
    nome: 'Individual mensal',
    nomeCurto: 'Individual mensal',
    tipo: 'individual',
    encontrosSemanais: '1 a 5 encontros por semana',
    duracao: '1h por encontro',
    precoLabel: 'R$ 220 a R$ 880',
    precoDetalhe: 'por mês (1x R$ 220 · 2x R$ 400 · 3x R$ 570 · 4x R$ 720 · 5x R$ 880)',
    publico: 'Fundamental II e Médio',
    disciplinas: 'Matemática e Física incluídas na carga contratada',
    formato: `Presencial (${LOCAL_PRESENCIAL}) ou on-line`,
    material: 'Acesso completo às videoaulas, listas, gabaritos, resoluções e materiais enviados pelo professor',
    resumo: 'Acompanhamento personalizado no ritmo do estudante, com Matemática e Física na mesma mensalidade.',
    faixas: Object.freeze([
      Object.freeze({ encontros: 1, valor: 220, label: '1 encontro/semana — R$ 220/mês' }),
      Object.freeze({ encontros: 2, valor: 400, label: '2 encontros/semana — R$ 400/mês' }),
      Object.freeze({ encontros: 3, valor: 570, label: '3 encontros/semana — R$ 570/mês' }),
      Object.freeze({ encontros: 4, valor: 720, label: '4 encontros/semana — R$ 720/mês' }),
      Object.freeze({ encontros: 5, valor: 880, label: '5 encontros/semana — R$ 880/mês' }),
    ]),
  }),
  Object.freeze({
    id: 'turma-serie',
    nome: 'Acompanhamento por série',
    nomeCurto: 'Turma por série',
    tipo: 'turma',
    encontrosSemanais: '2 encontros por semana',
    duracao: '1h por encontro',
    precoLabel: 'R$ 250',
    precoDetalhe: 'por aluno/mês (turma de 3 a 5 alunos)',
    publico: 'Fundamental II e Médio (mesma série)',
    disciplinas: 'Matemática e Física incluídas na carga contratada',
    formato: `Presencial (${LOCAL_PRESENCIAL}) ou on-line`,
    material: 'Materiais enviados pelo professor na seção Enviados pra mim',
    resumo: 'Acompanhamento contínuo com colegas da mesma série, fortalecendo base, dúvidas e ritmo de estudo.',
  }),
  Object.freeze({
    id: 'turma-ifmg',
    nome: 'Preparatório IFMG',
    nomeCurto: 'Preparatório IFMG',
    tipo: 'turma',
    encontrosSemanais: '2 encontros por semana',
    duracao: '1h por encontro',
    precoLabel: 'R$ 250',
    precoDetalhe: 'por aluno/mês (turma de 3 a 5 alunos)',
    publico: 'Estudantes que se preparam para o processo seletivo do IFMG',
    disciplinas: 'Matemática e Física incluídas na carga contratada',
    formato: `Presencial (${LOCAL_PRESENCIAL}) ou on-line`,
    material: 'Materiais enviados pelo professor na seção Enviados pra mim',
    resumo: 'Preparação orientada para o processo seletivo do IFMG, com foco nos temas essenciais e resolução guiada de questões.',
  }),
  Object.freeze({
    id: 'turma-enem',
    nome: 'Preparatório ENEM',
    nomeCurto: 'Preparatório ENEM',
    tipo: 'turma',
    encontrosSemanais: '2 encontros por semana',
    duracao: '1h por encontro',
    precoLabel: 'R$ 250',
    precoDetalhe: 'por aluno/mês (turma de 3 a 5 alunos)',
    publico: 'Ensino Médio e vestibulandos',
    disciplinas: 'Matemática e Física incluídas na carga contratada',
    formato: `Presencial (${LOCAL_PRESENCIAL}) ou on-line`,
    material: 'Materiais enviados pelo professor na seção Enviados pra mim',
    resumo: 'Preparação focada no ENEM, combinando interpretação, base conceitual e prática guiada de questões.',
  }),
]);

export const MODALIDADE_POR_ID = Object.freeze(
  Object.fromEntries(MODALIDADES.map((m) => [m.id, m]))
);

export const ESTADOS_INTERESSADO = Object.freeze([
  Object.freeze({ id: 'novo', label: 'Novo interessado', cor: 'azul', ocupaVaga: false }),
  Object.freeze({ id: 'em_atendimento', label: 'Em atendimento', cor: 'celeste', ocupaVaga: false }),
  Object.freeze({ id: 'aguardando_confirmacao', label: 'Aguardando confirmação inicial de interesse', cor: 'ambar', ocupaVaga: false }),
  Object.freeze({ id: 'lista_espera', label: 'Lista de espera', cor: 'roxo', ocupaVaga: false }),
  Object.freeze({ id: 'vaga_oferecida', label: 'Vaga oferecida com reserva ativa', cor: 'turquesa', ocupaVaga: true }),
  Object.freeze({ id: 'aguardando_pagamento', label: 'Aguardando pagamento com reserva ativa', cor: 'laranja', ocupaVaga: true }),
  Object.freeze({ id: 'matriculado', label: 'Matrícula confirmada', cor: 'verde', ocupaVaga: true }),
  Object.freeze({ id: 'reserva_expirada', label: 'Reserva expirada', cor: 'cinza', ocupaVaga: false }),
  Object.freeze({ id: 'desistiu', label: 'Desistiu', cor: 'cinza', ocupaVaga: false }),
  Object.freeze({ id: 'cancelado', label: 'Cancelamento efetivado', cor: 'vermelho', ocupaVaga: false }),
]);

export const ESTADO_POR_ID = Object.freeze(
  Object.fromEntries(ESTADOS_INTERESSADO.map((e) => [e.id, e]))
);

export const ORIGENS_CONTATO = Object.freeze([
  Object.freeze({ id: 'whatsapp', label: 'WhatsApp' }),
  Object.freeze({ id: 'instagram', label: 'Instagram Direct' }),
  Object.freeze({ id: 'site', label: 'Site' }),
  Object.freeze({ id: 'indicacao', label: 'Indicação' }),
  Object.freeze({ id: 'outro', label: 'Outro' }),
]);

export const ORIGEM_POR_ID = Object.freeze(
  Object.fromEntries(ORIGENS_CONTATO.map((o) => [o.id, o]))
);

export const DISCIPLINAS = Object.freeze([
  Object.freeze({ id: 'matematica', label: 'Matemática' }),
  Object.freeze({ id: 'fisica', label: 'Física' }),
  Object.freeze({ id: 'ambas', label: 'Ambas (Matemática e Física)' }),
]);

export const FORMATOS_AULA = Object.freeze([
  Object.freeze({ id: 'presencial', label: `Presencial (${LOCAL_PRESENCIAL})` }),
  Object.freeze({ id: 'online', label: 'On-line' }),
  Object.freeze({ id: 'qualquer', label: 'Tanto faz (presencial ou on-line)' }),
]);

const STATUS_MATRICULA_INATIVA = new Set([
  'cancelado',
  'expirado',
  'encerrado',
  'desistiu',
  'reserva_expirada',
]);

/**
 * Avalia permissões pedagógicas agregadas para um conjunto de matrículas ativas.
 * Regra: aluno com matrícula Individual válida + Turma mantém todos os direitos do plano Individual.
 * Recursos futuros (geradorListas, guiaIndividual) permanecem desabilitados até liberação oficial.
 */
export function avaliarPermissoesAgregadas(matriculasAtivas = []) {
  const permissoes = {
    aulasContratadas: false,
    enviadosPraMim: false,
    bibliotecaVideoaulas: false,
    bibliotecaListas: false,
    gabaritosResolucoesGerais: false,
    geradorListas: false,
    guiaIndividual: false,
  };
  const futuros = {
    geradorListas: false,
    guiaIndividual: false,
  };
  const modalidadesAtivas = [];

  for (const entrada of Array.isArray(matriculasAtivas) ? matriculasAtivas : []) {
    let modalidade = '';
    let ativa = true;
    if (typeof entrada === 'string') {
      modalidade = entrada;
    } else if (entrada && typeof entrada === 'object') {
      modalidade = String(entrada.modalidade || '').trim();
      if (entrada.ativa === false) ativa = false;
      if (entrada.status && STATUS_MATRICULA_INATIVA.has(String(entrada.status))) ativa = false;
    }
    if (!ativa || !PERMISSOES_MODALIDADE[modalidade]) continue;

    if (!modalidadesAtivas.includes(modalidade)) modalidadesAtivas.push(modalidade);
    const p = PERMISSOES_MODALIDADE[modalidade];
    permissoes.aulasContratadas = permissoes.aulasContratadas || Boolean(p.aulasContratadas);
    permissoes.enviadosPraMim = permissoes.enviadosPraMim || Boolean(p.enviadosPraMim);
    permissoes.bibliotecaVideoaulas = permissoes.bibliotecaVideoaulas || Boolean(p.bibliotecaVideoaulas);
    permissoes.bibliotecaListas = permissoes.bibliotecaListas || Boolean(p.bibliotecaListas);
    permissoes.gabaritosResolucoesGerais = permissoes.gabaritosResolucoesGerais || Boolean(p.gabaritosResolucoesGerais);
    // Gerador e guia permanecem false até implementação/liberação oficial.
    permissoes.geradorListas = false;
    permissoes.guiaIndividual = false;
    if (p.futuros?.geradorListas) futuros.geradorListas = true;
    if (p.futuros?.guiaIndividual) futuros.guiaIndividual = true;
  }

  return {
    ...permissoes,
    modalidadesAtivas,
    possuiPlanoIndividual: modalidadesAtivas.includes('individual'),
    futuros,
  };
}

export function formatarHorarioBrasilia(valor) {
  if (!valor) return '';
  const data = valor instanceof Date ? valor : new Date(valor);
  if (Number.isNaN(data.getTime())) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(data);
}

export function normalizarTelefone(valor) {
  const digitos = String(valor ?? '').replace(/\D+/g, '');
  if (!digitos) return '';
  if (digitos.startsWith('55') && digitos.length >= 12 && digitos.length <= 13) {
    return digitos.slice(2);
  }
  return digitos;
}

export function montarLinkWhatsApp(numeroOuTexto, textoOpcional) {
  if (textoOpcional !== undefined) {
    const digitos = normalizarTelefone(numeroOuTexto);
    if (digitos.length < 10 || digitos.length > 11) return '';
    const msg = String(textoOpcional || '').trim();
    const qs = msg ? `?text=${encodeURIComponent(msg)}` : '';
    return `https://wa.me/55${digitos}${qs}`;
  }
  const msg = String(numeroOuTexto || '').trim();
  const qs = msg ? `?text=${encodeURIComponent(msg)}` : '';
  return `${WHATSAPP_BASE_URL}${qs}`;
}
