import { instalarSemana } from './semana.mjs?v=37';
let lerDisponibilidade;
import { getSessionClient } from '../portal/client.mjs';
import {
  MODALIDADES,
  MODALIDADE_POR_ID,
  ORIGEM_POR_ID,
  montarLinkWhatsApp,
} from './dados-oficiais.mjs';

const TEXTOS_MATERIAL_COMERCIAL = Object.freeze({
  avulsa: 'Encontro focado nas dúvidas e exercícios combinados para a aula.',
  individual: 'Acesso à biblioteca de videoaulas, listas de exercícios e materiais disponibilizados pelo professor.',
  'turma-serie': 'Acesso ao portal com materiais exclusivos da turma, disponibilizados pelo professor.',
  'turma-ifmg': 'Acesso ao portal com materiais selecionados para a preparação, disponibilizados pelo professor.',
  'turma-enem': 'Acesso ao portal com materiais selecionados para a preparação, disponibilizados pelo professor.',
});

const SVG_SHARE_ICON = `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>`;

function svgDot(corHex) {
  return `<svg class="camp-status-dot" aria-hidden="true" width="10" height="10" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="${corHex}"/></svg>`;
}

function escapeHtml(valor) {
  return String(valor ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatarDataHora(iso) {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      dateStyle: 'short',
      timeStyle: 'short',
      timeZone: 'America/Sao_Paulo',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

let turmasAtuais = [];
let resumoModalidadesAtual = [];
let toastTimer = null;
let enviandoFormulario = false;
let carregandoTurmasPromise = null;
let ultimaAtualizacaoMs = 0;
let usuarioAlterouModalidade = false;
const INTERVALO_ATUALIZACAO_MS = 30_000;
const CHAVE_STORAGE_CLIENT_REQUEST = 'campanhas27.clientRequest';
let tentativaEnvioAtual = { assinatura: null, clientRequestId: null };

export function gerarClientRequestId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function assinaturaPayloadInteresse(payload = {}) {
  const turnos = Array.isArray(payload.turmasInteresseIds)
    ? [...new Set(payload.turmasInteresseIds.map((t) => String(t ?? '').trim()).filter(Boolean))].sort()
    : [];
  const norm = {
    nome: String(payload.nome ?? '').trim().replace(/\s+/g, ' ').toLowerCase(),
    whatsapp: String(payload.whatsapp ?? '').replace(/\D+/g, '').replace(/^55(?=\d{10,11}$)/, ''),
    email: String(payload.email ?? '').trim().toLowerCase(),
    serie: String(payload.serie ?? '').trim().replace(/\s+/g, ' ').toLowerCase(),
    disciplina: String(payload.disciplina ?? ''),
    modalidade: String(payload.modalidade ?? ''),
    formatoPreferido: String(payload.formatoPreferido ?? ''),
    origem: String(payload.origem ?? 'site').toLowerCase(),
    turmasInteresseIds: turnos,
    disponibilidade: String(payload.disponibilidade ?? '').trim(),
    ehMenor: Boolean(payload.ehMenor),
    responsavelNome: payload.ehMenor ? String(payload.responsavelNome ?? '').trim().replace(/\s+/g, ' ').toLowerCase() : '',
    responsavelWhatsapp: payload.ehMenor ? String(payload.responsavelWhatsapp ?? '').replace(/\D+/g, '').replace(/^55(?=\d{10,11}$)/, '') : '',
    observacoes: String(payload.observacoes ?? '').trim(),
  };
  return JSON.stringify(norm);
}

function lerTentativaStorage() {
  try {
    const raw = globalThis.sessionStorage?.getItem(CHAVE_STORAGE_CLIENT_REQUEST);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (/^[a-f0-9]{64}$/.test(parsed?.assinatura) && parsed.expira > Date.now() && typeof parsed.clientRequestId === 'string' && parsed.clientRequestId) {
      return parsed;
    }
  } catch {
    // Ambiente sem sessionStorage (Node/privado)
  }
  return null;
}

// Descarta também formatos antigos com dados do formulário em claro.
let timerTentativa;
function agendarLimpeza(tentativa) {
  clearTimeout(timerTentativa);
  if (tentativa && typeof window !== 'undefined') {
    timerTentativa = setTimeout(limparClientRequestId, Math.max(0, tentativa.expira - Date.now()));
  }
}
const tentativaSalva = lerTentativaStorage();
if (tentativaSalva) agendarLimpeza(tentativaSalva);
else salvarTentativaStorage(null);
function salvarTentativaStorage(tentativa) {
  agendarLimpeza(tentativa);
  try {
    if (!tentativa) {
      globalThis.sessionStorage?.removeItem(CHAVE_STORAGE_CLIENT_REQUEST);
    } else {
      globalThis.sessionStorage?.setItem(CHAVE_STORAGE_CLIENT_REQUEST, JSON.stringify(tentativa));
    }
  } catch {
    // Ignora falha de storage
  }
}

const validadeTentativa = 30 * 60 * 1000;
export async function obterOuCriarClientRequestId(payload) {
  const bytes = new TextEncoder().encode(assinaturaPayloadInteresse(payload));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const assinatura = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('');
  if (!tentativaEnvioAtual.clientRequestId) {
    const salvo = lerTentativaStorage();
    if (salvo) tentativaEnvioAtual = salvo;
  }
  if (tentativaEnvioAtual.expira > Date.now() && tentativaEnvioAtual.assinatura === assinatura && tentativaEnvioAtual.clientRequestId) {
    return tentativaEnvioAtual.clientRequestId;
  }
  const clientRequestId = gerarClientRequestId();
  tentativaEnvioAtual = { assinatura, clientRequestId, expira: Date.now()+validadeTentativa };
  salvarTentativaStorage(tentativaEnvioAtual);
  return clientRequestId;
}

export function limparClientRequestId() {
  tentativaEnvioAtual = { assinatura: null, clientRequestId: null };
  salvarTentativaStorage(null);
}

function mostrarToast(msg) {
  const el = document.querySelector('#camp-toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 3000);
}

export function obterIndicadorDisponibilidade({
  tipo,
  vagasDisponiveis,
  statusDisponibilidade,
  interessados = 0,
  emEspera = 0,
  possuiFilaDisputada = undefined,
  possuiFilaAtiva = false,
}) {
  if (tipo !== 'turma' || statusDisponibilidade === 'consultar' || vagasDisponiveis === null || vagasDisponiveis === undefined) {
    return {
      classe: 'camp-status-blue',
      cor: '#176ca6',
      texto: 'Consultar disponibilidade',
      cta: 'Consultar disponibilidade',
      lotada: false,
      disputada: false,
      filaAtiva: false,
    };
  }
  const n = Math.max(0, Number(vagasDisponiveis));
  const fila = Math.max(0, Number(emEspera || interessados || 0));
  if (n <= 0) {
    return {
      classe: 'camp-status-red',
      cor: '#dc2626',
      texto: 'Turma lotada',
      cta: 'Entrar na lista de espera',
      lotada: true,
      disputada: true,
      filaAtiva: fila > 0,
    };
  }
  const disputada = possuiFilaDisputada ?? (fila >= n);
  const filaAtiva = Boolean(possuiFilaAtiva) || fila > 0;
  if (disputada) {
    const base = n === 1 ? '1 vaga sem reserva' : `${n} vagas sem reserva`;
    return {
      classe: 'camp-status-orange',
      cor: '#ea580c',
      texto: `${base} · disputada pela fila`,
      cta: 'Entrar na fila de prioridade',
      lotada: false,
      disputada: true,
      filaAtiva: true,
    };
  }
  if (filaAtiva) {
    const base = n === 1 ? 'Última vaga sem reserva' : `${n} vagas sem reserva`;
    return {
      classe: 'camp-status-yellow',
      cor: '#d97706',
      texto: `${base} · fila ativa`,
      cta: possuiFilaDisputada === false ? 'Escolher turno' : 'Entrar na fila de prioridade',
      lotada: false,
      disputada: false,
      filaAtiva: true,
    };
  }
  if (n === 1) {
    return {
      classe: 'camp-status-orange',
      cor: '#ea580c',
      texto: 'Última vaga sem reserva',
      cta: 'Tenho interesse',
      lotada: false,
      disputada: false,
      filaAtiva: false,
    };
  }
  if (n === 2) {
    return {
      classe: 'camp-status-yellow',
      cor: '#d97706',
      texto: 'Restam 2 vagas sem reserva',
      cta: 'Tenho interesse',
      lotada: false,
      disputada: false,
      filaAtiva: false,
    };
  }
  return {
    classe: 'camp-status-green',
    cor: '#16a34a',
    texto: `${n} vagas sem reserva`,
    cta: 'Tenho interesse',
    lotada: false,
    disputada: false,
    filaAtiva: false,
  };
}

export function textoProcuraSecundario({
  lotada,
  vagasDisponiveis = null,
  interessados = 0,
  emEspera = 0,
  escopo = 'turma',
}) {
  const q = Math.max(0, Number(lotada ? (emEspera || interessados || 0) : (interessados || emEspera || 0)));
  if (q <= 0) return '';
  if (lotada) {
    return q === 1
      ? '1 pessoa na lista de espera.'
      : `${q} pessoas na lista de espera.`;
  }
  const n = vagasDisponiveis === null || vagasDisponiveis === undefined ? null : Math.max(0, Number(vagasDisponiveis));
  const disputada = n !== null && n > 0 && q >= n;
  if (escopo === 'modalidade') {
    if (disputada) {
      return q === 1
        ? '1 pessoa na fila com prioridade sobre a vaga.'
        : `${q} pessoas na fila com prioridade sobre as vagas.`;
    }
    return q === 1
      ? '1 pessoa na fila com prioridade nesta modalidade.'
      : `${q} pessoas na fila com prioridade nesta modalidade.`;
  }
  if (disputada) {
    return q === 1
      ? '1 pessoa na fila com prioridade sobre esta vaga.'
      : `${q} pessoas na fila com prioridade sobre esta vaga.`;
  }
  return q === 1
    ? '1 pessoa na fila com prioridade nesta turma.'
    : `${q} pessoas na fila com prioridade nesta turma.`;
}

export function normalizarResumoOfertas27(dados) {
  const turmas = Array.isArray(dados?.turmas)
    ? dados.turmas.map((t) => ({
        ...t,
        vagasDisponiveis: Math.max(0, Number(t.vagasDisponiveis ?? 0)),
        interessadosDistintosAtivos: Math.max(0, Number(t.interessadosDistintosAtivos ?? t.emEspera ?? 0)),
        emEspera: Math.max(0, Number(t.emEspera ?? t.interessadosDistintosAtivos ?? 0)),
        lotada: Boolean(t.lotada) || Number(t.vagasDisponiveis ?? 0) <= 0,
        nome: `${MODALIDADE_POR_ID[t.modalidade]?.nomeCurto || t.modalidade} · ${t.turno}`,
        horario: 'A combinar',
      }))
    : [];
  const totais = dados?.totais && typeof dados.totais === 'object' ? dados.totais : {};
  const resumoModalidades = MODALIDADES.map(({ id, tipo }) => {
    const ts = turmas.filter((t) => t.modalidade === id);
    const n = Math.max(0, Number(totais[id] || 0));
    const totalVagas = ts.reduce((acc, t) => acc + t.vagasDisponiveis, 0);
    const turnosComVaga = ts.filter((t) => t.vagasDisponiveis > 0);
    const possuiFilaAtiva = tipo === 'turma' && (n > 0 || ts.some((t) => t.emEspera > 0));
    const possuiFilaDisputada = tipo === 'turma' && totalVagas > 0 && (
      (turnosComVaga.length > 0 && turnosComVaga.every((t) => t.emEspera >= t.vagasDisponiveis))
    );
    return {
      modalidade: id,
      interessadosDistintosAtivos: n,
      emEspera: n,
      vagasDisponiveisParaNovos: totalVagas,
      possuiFilaAtiva,
      possuiFilaDisputada,
    };
  });
  return { turmas, resumoModalidades };
}

function linkCompartilhavelModalidade(modalidadeId) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = 'solicitar';
  if (MODALIDADE_POR_ID[modalidadeId]) {
    url.searchParams.set('modalidade', modalidadeId);
  }
  const origemAtual = document.querySelector('#f-origem')?.value;
  if (origemAtual && origemAtual !== 'site') {
    url.searchParams.set('origem', origemAtual);
  }
  return url.toString();
}

async function compartilharOuCopiarLink(texto, titulo = 'Aulas — Prof. Gabriel Piovesana') {
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ title: titulo, url: texto });
      mostrarToast('Link compartilhado!');
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(texto);
    mostrarToast('Link copiado para compartilhar!');
  } catch {
    mostrarToast('Não foi possível copiar automaticamente. Copie pela barra de endereço.');
  }
}

function obterResumoPorModalidade(modalidadeId) {
  return resumoModalidadesAtual.find((r) => r.modalidade === modalidadeId) || null;
}

function renderizarModalidades(modalidadeSelecionada = '') {
  const grid = document.querySelector('#modalidades-grid');
  const tbody = document.querySelector('#comparativo-body');
  const selectMod = document.querySelector('#f-modalidade');

  const valorSelectAtual = modalidadeSelecionada || selectMod?.value || '';

  if (selectMod && selectMod.options.length === 0) {
    selectMod.innerHTML = MODALIDADES.map(
      (m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.nome)} — ${escapeHtml(m.id === 'individual' ? 'R$ 220 a R$ 880/mês' : m.precoLabel)}</option>`
    ).join('');
  }

  if (grid) {
    grid.innerHTML = MODALIDADES.map((m) => {
      const sel = m.id === valorSelectAtual ? ' is-selected' : '';
      const resumoMod = obterResumoPorModalidade(m.id);
      const indicador = obterIndicadorDisponibilidade({
        tipo: m.tipo,
        vagasDisponiveis: resumoMod ? resumoMod.vagasDisponiveisParaNovos : null,
        statusDisponibilidade: resumoMod ? resumoMod.statusDisponibilidade : 'consultar',
        interessados: resumoMod ? resumoMod.interessadosDistintosAtivos : 0,
        emEspera: resumoMod ? resumoMod.emEspera : 0,
        possuiFilaDisputada: Boolean(resumoMod?.possuiFilaDisputada),
        possuiFilaAtiva: Boolean(resumoMod?.possuiFilaAtiva),
      });
      const procura = resumoMod
        ? textoProcuraSecundario({
            lotada: indicador.lotada,
            vagasDisponiveis: m.tipo === 'turma' ? resumoMod.vagasDisponiveisParaNovos : null,
            interessados: resumoMod.interessadosDistintosAtivos,
            emEspera: resumoMod.emEspera,
            escopo: 'modalidade',
          })
        : '';

      const precoHtml = m.id === 'individual'
        ? `<p class="camp-price camp-price-range">R$ 220 a R$ 880<span class="camp-price-unit">/mês</span></p>
           <details class="camp-faixas-details">
             <summary>Ver valores por frequência</summary>
             <table class="camp-faixas-table" aria-label="Valores mensais do plano individual por frequência semanal">
               <tbody>
                 ${(m.faixas || [])
                   .map(
                     (f) => `<tr><th scope="row">${escapeHtml(f.encontros)}×/sem</th><td>R$ ${escapeHtml(f.valor)}</td></tr>`
                   )
                   .join('')}
               </tbody>
             </table>
           </details>`
        : `<p class="camp-price">${escapeHtml(m.precoLabel)}</p>
           <p class="camp-price-note">${escapeHtml(m.precoDetalhe)}</p>`;

      return `
        <article class="camp-card${sel}" data-modalidade-card="${escapeHtml(m.id)}">
          <div class="camp-card-status-row">
            <span class="camp-status-pill ${indicador.classe}">
              ${svgDot(indicador.cor)}
              <span>${escapeHtml(indicador.texto)}</span>
            </span>
          </div>
          ${procura ? `<p class="camp-procura">${escapeHtml(procura)}</p>` : ''}
          <div class="camp-card-top">
            <h3>${escapeHtml(m.nome)}</h3>
            <span class="camp-tag">${m.tipo === 'turma' ? 'Turma 3–5' : 'Individual'}</span>
          </div>
          ${precoHtml}
          <p class="camp-desc">${escapeHtml(m.resumo)}</p>
          <div class="camp-card-actions">
            <button type="button" class="btn ${indicador.lotada || indicador.disputada ? 'outline' : 'dark'} camp-btn-sm camp-card-cta" data-action="selecionar-modalidade" data-modalidade="${escapeHtml(m.id)}">${escapeHtml(indicador.cta)}</button>
            <button type="button" class="btn outline camp-icon-btn" data-action="copiar-link" data-modalidade="${escapeHtml(m.id)}" aria-label="Compartilhar link de ${escapeHtml(m.nome)}" title="Compartilhar link">
              ${SVG_SHARE_ICON}
            </button>
          </div>
        </article>`;
    }).join('');
  }

  if (tbody) {
    tbody.innerHTML = MODALIDADES.map((m) => {
      const materialTexto = TEXTOS_MATERIAL_COMERCIAL[m.id] || m.material;
      const precoTabela = m.id === 'individual'
        ? `R$ 220 a R$ 880/mês<br><small>1× R$ 220 · 2× R$ 400 · 3× R$ 570 · 4× R$ 720 · 5× R$ 880</small>`
        : `${escapeHtml(m.precoLabel)}<br><small>${escapeHtml(m.precoDetalhe)}</small>`;
      return `
        <tr>
          <td data-label="Modalidade"><strong>${escapeHtml(m.nome)}</strong></td>
          <td data-label="Valor-base">${precoTabela}</td>
          <td data-label="Formato">${escapeHtml(m.formato)}</td>
          <td data-label="Encontros/semana">${escapeHtml(m.encontrosSemanais)} (${escapeHtml(m.duracao)})</td>
          <td data-label="Disciplinas e público">${escapeHtml(m.disciplinas)}<br><small>${escapeHtml(m.publico)}</small></td>
          <td data-label="Material">${escapeHtml(materialTexto)}</td>
        </tr>`;
    }).join('');
  }
}

function destacarCardModalidade(modalidadeId) {
  document.querySelectorAll('[data-modalidade-card]').forEach((card) => {
    card.classList.toggle('is-selected', card.dataset.modalidadeCard === modalidadeId);
  });
}

function renderizarCheckboxesTurmas({ preservarSelecao = true } = {}) {
  const checks = document.querySelector('#turmas-checkboxes');
  if (!checks) return;
  const modAtual = document.querySelector('#f-modalidade')?.value || '';
  const infoMod = MODALIDADE_POR_ID[modAtual];
  const selecionadasAntes = preservarSelecao
    ? new Set([...document.querySelectorAll('input[name="turmasInteresseIds"]:checked')].map((el) => el.value))
    : new Set();

  if (infoMod && infoMod.tipo !== 'turma') {
    checks.innerHTML = '<p class="camp-help" style="margin:0;">Esta modalidade é individual e não exige escolha de turma. Informe seus horários preferidos no campo de disponibilidade abaixo.</p>';
    return;
  }

  const compativeis = modAtual
    ? turmasAtuais.filter((t) => t.modalidade === modAtual)
    : turmasAtuais;

  if (compativeis.length === 0) {
    checks.innerHTML = '<p class="camp-help" style="margin:0;">Nenhuma turma aberta para esta modalidade no momento. Você ainda pode registrar seu interesse abaixo.</p>';
    return;
  }

  checks.innerHTML = compativeis
    .map((t) => {
      const checked = selecionadasAntes.has(t.id) ? ' checked' : '';
      const indicador = obterIndicadorDisponibilidade({
        tipo: 'turma',
        vagasDisponiveis: t.vagasDisponiveis,
        statusDisponibilidade: t.statusDisponibilidade,
        interessados: t.interessadosDistintosAtivos,
        emEspera: t.emEspera,
      });
      const fila = Math.max(0, Number(t.emEspera || t.interessadosDistintosAtivos || 0));
      let status = '';
      if (t.lotada) {
        status = fila > 0 ? ` (lotada — ${fila} na lista de espera)` : ' (lotada — lista de espera)';
      } else if (indicador.disputada) {
        status = ` (${indicador.texto} — ${fila} na fila com prioridade)`;
      } else if (indicador.filaAtiva) {
        status = ` (${t.vagasDisponiveis === 1 ? '1 vaga sem reserva' : `${t.vagasDisponiveis} vagas sem reserva`} — ${fila} na fila com prioridade)`;
      } else {
        status = ` (${indicador.texto})`;
      }
      return `
        <label class="camp-checkline">
          <input type="checkbox" name="turmasInteresseIds" value="${escapeHtml(t.id)}"${checked}>
          <span><strong>${escapeHtml(t.nome)} · ${t.formato==='online'?'On-line':t.formato==='presencial'?'Presencial':'Formato a definir'}</strong>${escapeHtml(status)}</span>
        </label>`;
    })
    .join('');
}

function renderizarTurmas(turmas, { preservarSelecao = true } = {}) {
  turmasAtuais = Array.isArray(turmas) ? turmas : [];
  const grid = document.querySelector('#turmas-grid');

  if (grid) {
    if (turmasAtuais.length === 0) {
      grid.innerHTML = '<p class="camp-help">Nenhuma turma publicada no momento. Use o formulário abaixo para registrar seu interesse.</p>';
    } else {
      grid.innerHTML = turmasAtuais
        .map((t) => {
          const indicador = obterIndicadorDisponibilidade({
            tipo: 'turma',
            vagasDisponiveis: t.vagasDisponiveis,
            statusDisponibilidade: t.statusDisponibilidade,
            interessados: t.interessadosDistintosAtivos,
            emEspera: t.emEspera,
          });
          const procura = textoProcuraSecundario({
            lotada: indicador.lotada,
            vagasDisponiveis: t.vagasDisponiveis,
            interessados: t.interessadosDistintosAtivos,
            emEspera: t.emEspera,
            escopo: 'turma',
          });
          const btnTexto = indicador.cta;
          return `
            <article class="camp-turma-card" data-turma-card="${escapeHtml(t.id)}">
              <div class="camp-turma-badges">
                <span class="camp-status-pill ${indicador.classe}">
                  ${svgDot(indicador.cor)}
                  <span>${escapeHtml(indicador.texto)}</span>
                </span>
                ${t.exemploLocal ? '<span class="camp-badge camp-badge-demo">Exemplo local</span>' : ''}
              </div>
              ${procura ? `<p class="camp-procura">${escapeHtml(procura)}</p>` : ''}
              <h3>${escapeHtml(t.nome)}</h3>
              <p class="camp-help" style="margin:0;">
                ${t.formato==='online'?'On-line':t.formato==='presencial'?'Presencial':'Formato a definir'} · horário a combinar.
              </p>
              ${t.observacao ? `<p class="camp-help" style="margin:0;">${escapeHtml(t.observacao)}</p>` : ''}
              <div class="camp-turma-actions">
                <button type="button" class="btn ${indicador.lotada || indicador.disputada ? 'outline' : 'dark'} camp-btn-sm" data-action="escolher-turma" data-turma-id="${escapeHtml(t.id)}" data-modalidade="${escapeHtml(t.modalidade)}">
                  ${escapeHtml(btnTexto)}
                </button>
              </div>
            </article>`;
        })
        .join('');
    }
  }

  renderizarCheckboxesTurmas({ preservarSelecao });
}

async function carregarTurmas({ preservarSelecao = true, notificarFalha = false } = {}) {
  if (carregandoTurmasPromise) return carregandoTurmasPromise;
  carregandoTurmasPromise = (async () => {
    try {
      const db = await getSessionClient();
      const { data: dados, error } = await db.rpc('ofertas27');
      if (error || dados?.turmas?.length !== 6) throw Error('agenda');
      const { turmas, resumoModalidades } = normalizarResumoOfertas27(dados);
      resumoModalidadesAtual = resumoModalidades;
      renderizarModalidades(document.querySelector('#f-modalidade')?.value || '');
      renderizarTurmas(turmas, { preservarSelecao });
      const btnEnviar = document.querySelector('#btn-enviar-interesse');
      if (btnEnviar && !enviandoFormulario) btnEnviar.disabled = false;
      ultimaAtualizacaoMs = Date.now();
      return true;
    } catch {
      if (turmasAtuais.length === 0) {
        const grid = document.querySelector('#turmas-grid');
        if (grid) {
          grid.innerHTML = '<p class="camp-help">Não foi possível atualizar a agenda. <a href="aulas-estatico.html">Consultar os planos e falar pelo WhatsApp</a>.</p>';
        }
      } else if (notificarFalha) {
        mostrarToast('Não foi possível atualizar os contadores agora. Exibindo a última consulta.');
      }
      return false;
    } finally {
      carregandoTurmasPromise = null;
    }
  })();
  return carregandoTurmasPromise;
}

function sincronizarBlocoMenor() {
  const chk = document.querySelector('#f-menor');
  const bloco = document.querySelector('#responsavel-bloco');
  const respNome = document.querySelector('#f-resp-nome');
  const respWhats = document.querySelector('#f-resp-whats');
  if (!chk || !bloco) return;
  const mostrar = chk.checked;
  bloco.hidden = !mostrar;
  if (respNome) respNome.required = mostrar;
  if (respWhats) respWhats.required = mostrar;
}

function aplicarParametrosUrl() {
  const params = new URLSearchParams(window.location.search);
  const mod = params.get('modalidade') || '';
  const ori = (params.get('origem') || '').toLowerCase();
  const turmaParam = params.get('turma') || '';

  const selectMod = document.querySelector('#f-modalidade');
  const selectOri = document.querySelector('#f-origem');

  if (mod && MODALIDADE_POR_ID[mod] && selectMod) {
    selectMod.value = mod;
    destacarCardModalidade(mod);
  } else if (selectMod) {
    destacarCardModalidade(selectMod.value);
  }

  if (ori && ORIGEM_POR_ID[ori] && selectOri) {
    selectOri.value = ori;
  }

  if (turmaParam && turmasAtuais.some((t) => t.id === turmaParam)) {
    const turma = turmasAtuais.find((t) => t.id === turmaParam);
    if (selectMod && turma && MODALIDADE_POR_ID[turma.modalidade]) {
      selectMod.value = turma.modalidade;
      destacarCardModalidade(turma.modalidade);
    }
    renderizarCheckboxesTurmas({ preservarSelecao: true });
    const chk = document.querySelector(`input[name="turmasInteresseIds"][value="${CSS.escape(turmaParam)}"]`);
    if (chk) chk.checked = true;
  }
}

function renderizarFeedback(tipo, htmlConteudo) {
  const box = document.querySelector('#interesse-feedback');
  if (!box) return;
  box.hidden = false;
  box.className = `camp-feedback is-${tipo}`;
  box.innerHTML = htmlConteudo;
  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function enviarFormulario(ev) {
  ev.preventDefault();
  if (enviandoFormulario) return;
  const form = ev.currentTarget;
  const btn = document.querySelector('#btn-enviar-interesse');
  const turmasMarcadas = [...form.querySelectorAll('input[name="turmasInteresseIds"]:checked')].map((el) => el.value);

  const payloadBase = {
    nome: form.nome.value.trim(),
    whatsapp: form.whatsapp.value.trim(),
    email: form.email.value.trim(),
    serie: form.serie.value.trim(),
    disciplina: form.disciplina.value,
    modalidade: form.modalidade.value,
    formatoPreferido: form.formatoPreferido.value,
    origem: form.origem.value,
    turmasInteresseIds: turmasMarcadas,
    disponibilidade: lerDisponibilidade?.() ?? form.disponibilidade.value.trim(),
    ehMenor: Boolean(form.ehMenor.checked),
    responsavelNome: form.responsavelNome.value.trim(),
    responsavelWhatsapp: form.responsavelWhatsapp.value.trim(),
    observacoes: form.observacoes.value.trim(),
    website: form.website.value,
  };

  if (payloadBase.modalidade.startsWith('turma-') && !turmasMarcadas.length) {
    renderizarFeedback('wait', 'Selecione pelo menos um turno para entrar na fila.');
    return;
  }


  enviandoFormulario = true;
  if (btn) btn.disabled = true;
  let registrado = false;
  try {
    const db = await getSessionClient();
    const clientRequestId = await obterOuCriarClientRequestId(payloadBase);
    const payload = { ...payloadBase, clientRequestId };
    const { data, error } = await db.rpc('inscrever27', { p: payload });
    const sucesso = !error && (data === true || data?.ok === true);
    if (!sucesso) {
      const errMsg = String(error?.message || '');
      const erroRede = /fetch|network|offline|timeout|abort/i.test(errMsg) && !error?.code;
      if (erroRede) {
        renderizarFeedback(
          'error',
          '<strong>Erro de conexão</strong><p>Não foi possível confirmar o envio agora. Seus dados continuam no formulário; você pode tentar novamente em instantes (reenvios duplicados mantêm a mesma chave de envio e não criam outro pedido).</p>'
        );
        return;
      }
      if (errMsg === 'CLIENT_REQUEST_ID_DIVERGENTE') {
        limparClientRequestId();
        renderizarFeedback(
          'error',
          'Os dados foram alterados em relação à tentativa anterior. Clique em enviar novamente para registrar o pedido atualizado.'
        );
        return;
      }
      const msg = errMsg === 'LIMITE'
        ? 'Muitas tentativas em pouco tempo. Aguarde alguns minutos e tente novamente — seus dados continuam preenchidos.'
        : errMsg === 'TURNO_INVALIDO'
          ? 'Confira o turno selecionado para esta modalidade e tente novamente.'
          : 'Não foi possível registrar. Confira o telefone com DDD e os dados do responsável ou fale pelo WhatsApp.';
      renderizarFeedback('error', escapeHtml(msg));
      return;
    }
    registrado = true;
    limparClientRequestId();
    const nomeMod = MODALIDADE_POR_ID[payload.modalidade]?.nome || 'aulas';
    const wa = montarLinkWhatsApp('Olá, professor Gabriel! Enviei meu interesse em ' + nomeMod + '. Podemos conversar sobre os horários?');
    renderizarFeedback(
      'ok',
      '<strong>Interesse registrado!</strong><p>Se você já tinha enviado, mantive o pedido anterior. Vou falar com você pelo WhatsApp. A vaga ainda não está reservada.</p><a class="btn whatsapp" href="' + escapeHtml(wa) + '" target="_blank" rel="noopener noreferrer">Falar pelo WhatsApp</a>'
    );
    form.reset();
    usuarioAlterouModalidade = false;
    sincronizarBlocoMenor();
    aplicarParametrosUrl();
  } catch {
    if (!registrado) {
      renderizarFeedback(
        'error',
        '<strong>Erro de conexão</strong><p>Não foi possível confirmar o envio agora. Seus dados continuam no formulário; você pode tentar novamente em instantes (reenvios duplicados mantêm a mesma chave de envio e não criam outro pedido).</p>'
      );
      return;
    }
  } finally {
    enviandoFormulario = false;
    if (btn) btn.disabled = false;
  }

  if (registrado) {
    const atualizado = await carregarTurmas({ preservarSelecao: false });
    if (!atualizado) {
      const box = document.querySelector('#interesse-feedback');
      if (box && !box.hidden) {
        const aviso = document.createElement('p');
        aviso.className = 'camp-help';
        aviso.style.marginTop = '.5rem';
        aviso.textContent = 'Seu pedido já foi salvo. Não foi possível atualizar os contadores agora.';
        box.append(aviso);
      }
    }
  }
}

if (typeof document !== 'undefined') {
document.addEventListener('DOMContentLoaded', async () => {
  const yearEl = document.querySelector('#year');
  if (yearEl) yearEl.textContent = `© ${new Date().getFullYear()}`;

  renderizarModalidades();
  aplicarParametrosUrl();
  sincronizarBlocoMenor();
  lerDisponibilidade=instalarSemana(document.querySelector('#interesse-form'));
  document.querySelector('#interesse-form').addEventListener('submit', enviarFormulario);
  carregarTurmas().then((ok) => {
    if (ok && !usuarioAlterouModalidade && new URLSearchParams(location.search).has('turma')) {
      aplicarParametrosUrl();
    }
  });

  document.querySelector('#btn-atualizar-vagas')?.addEventListener('click', () => {
    carregarTurmas({ preservarSelecao: true, notificarFalha: true }).then((ok) => {
      if (ok) mostrarToast('Disponibilidade atualizada!');
    });
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - ultimaAtualizacaoMs >= INTERVALO_ATUALIZACAO_MS) {
      carregarTurmas({ preservarSelecao: true });
    }
  });
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) carregarTurmas({ preservarSelecao: true });
  });

  document.querySelector('#f-menor')?.addEventListener('change', sincronizarBlocoMenor);
  document.querySelector('#f-modalidade')?.addEventListener('change', (ev) => {
    usuarioAlterouModalidade = true;
    destacarCardModalidade(ev.target.value);
    renderizarCheckboxesTurmas({ preservarSelecao: false });
  });
  document.querySelector('#btn-copiar-link-atual')?.addEventListener('click', () => {
    const mod = document.querySelector('#f-modalidade')?.value || '';
    const nome = MODALIDADE_POR_ID[mod]?.nome || 'Aulas';
    compartilharOuCopiarLink(linkCompartilhavelModalidade(mod), `${nome} — Prof. Gabriel Piovesana`);
  });


  // Delegação de eventos para cards de modalidades e turmas (zero handlers inline)
  document.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-action]');
    if (!btn) return;
    const acao = btn.dataset.action;

    if (acao === 'selecionar-modalidade') {
      const mod = btn.dataset.modalidade || '';
      const selectMod = document.querySelector('#f-modalidade');
      if (selectMod && MODALIDADE_POR_ID[mod]) {
        usuarioAlterouModalidade = true;
        selectMod.value = mod;
        destacarCardModalidade(mod);
        renderizarCheckboxesTurmas({ preservarSelecao: false });
      }
      document.querySelector('#solicitar')?.scrollIntoView({ behavior: 'smooth' });
      document.querySelector('#f-nome')?.focus({ preventScroll: true });
    }

    if (acao === 'copiar-link') {
      const mod = btn.dataset.modalidade || '';
      const nome = MODALIDADE_POR_ID[mod]?.nome || 'Aulas';
      compartilharOuCopiarLink(linkCompartilhavelModalidade(mod), `${nome} — Prof. Gabriel Piovesana`);
    }

    if (acao === 'escolher-turma') {
      const turmaId = btn.dataset.turmaId || '';
      const mod = btn.dataset.modalidade || '';
      const selectMod = document.querySelector('#f-modalidade');
      if (selectMod && MODALIDADE_POR_ID[mod]) {
        usuarioAlterouModalidade = true;
        selectMod.value = mod;
        destacarCardModalidade(mod);
      }
      renderizarCheckboxesTurmas({ preservarSelecao: false });
      const chk = document.querySelector(`input[name="turmasInteresseIds"][value="${CSS.escape(turmaId)}"]`);
      if (chk) chk.checked = true;
      document.querySelector('#solicitar')?.scrollIntoView({ behavior: 'smooth' });
      document.querySelector('#f-nome')?.focus({ preventScroll: true });
    }
  });
});
}
