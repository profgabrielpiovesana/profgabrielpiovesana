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

function obterIndicadorDisponibilidade({ tipo, vagasDisponiveis, statusDisponibilidade }) {
  if (tipo !== 'turma' || statusDisponibilidade === 'consultar' || vagasDisponiveis === null || vagasDisponiveis === undefined) {
    return {
      classe: 'camp-status-blue',
      cor: '#176ca6',
      texto: 'Consultar disponibilidade',
      cta: 'Consultar disponibilidade',
      lotada: false,
    };
  }
  const n = Number(vagasDisponiveis);
  if (n <= 0) {
    return {
      classe: 'camp-status-red',
      cor: '#dc2626',
      texto: 'Turma lotada',
      cta: 'Entrar na lista de espera',
      lotada: true,
    };
  }
  if (n === 1) {
    return {
      classe: 'camp-status-orange',
      cor: '#ea580c',
      texto: 'Última vaga disponível',
      cta: 'Tenho interesse',
      lotada: false,
    };
  }
  if (n === 2) {
    return {
      classe: 'camp-status-yellow',
      cor: '#d97706',
      texto: 'Restam 2 vagas',
      cta: 'Tenho interesse',
      lotada: false,
    };
  }
  return {
    classe: 'camp-status-green',
    cor: '#16a34a',
    texto: `${n} vagas disponíveis`,
    cta: 'Tenho interesse',
    lotada: false,
  };
}

function textoProcuraSecundario({ lotada, interessados = 0, emEspera = 0, escopo = 'turma' }) {
  if (lotada) {
    const q = Number(emEspera || 0);
    if (q <= 0) return '';
    return q === 1
      ? '1 pessoa na lista de espera.'
      : `${q} pessoas na lista de espera.`;
  }
  const q = Number(interessados || 0);
  if (q <= 0) return '';
  if (escopo === 'modalidade') {
    return q === 1
      ? '1 pessoa demonstrou interesse.'
      : `${q} pessoas demonstraram interesse.`;
  }
  return q === 1
    ? '1 pessoa demonstrou interesse nesta turma.'
    : `${q} pessoas demonstraram interesse nesta turma.`;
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
      });
      const procura = resumoMod
        ? textoProcuraSecundario({
            lotada: indicador.lotada,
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
            <button type="button" class="btn ${indicador.lotada ? 'outline' : 'dark'} camp-btn-sm camp-card-cta" data-action="selecionar-modalidade" data-modalidade="${escapeHtml(m.id)}">${escapeHtml(indicador.cta)}</button>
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
      });
      const status = t.lotada ? ' (lotada — lista de espera)' : ` (${indicador.texto})`;
      return `
        <label class="camp-checkline">
          <input type="checkbox" name="turmasInteresseIds" value="${escapeHtml(t.id)}"${checked}>
          <span><strong>${escapeHtml(t.nome)}</strong>${escapeHtml(status)}</span>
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
          });
          const procura = textoProcuraSecundario({
            lotada: indicador.lotada,
            interessados: t.interessadosDistintosAtivos,
            emEspera: t.emEspera,
            escopo: 'turma',
          });
          const btnTexto = t.lotada ? 'Entrar na lista de espera' : 'Tenho interesse';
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
                Dias, horários e formato a combinar.
              </p>
              ${t.observacao ? `<p class="camp-help" style="margin:0;">${escapeHtml(t.observacao)}</p>` : ''}
              <div class="camp-turma-actions">
                <button type="button" class="btn ${t.lotada ? 'outline' : 'dark'} camp-btn-sm" data-action="escolher-turma" data-turma-id="${escapeHtml(t.id)}" data-modalidade="${escapeHtml(t.modalidade)}">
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

async function carregarTurmas({ preservarSelecao = true } = {}) {
  try {
    const db = await getSessionClient()
    const {data:dados,error} = await db.rpc('ofertas27')
    if(error || dados?.turmas?.length !== 6) throw Error('agenda')
    for(const t of dados.turmas){
      t.nome = MODALIDADE_POR_ID[t.modalidade].nomeCurto + ' · ' + t.turno
      t.horario = 'A combinar'
    }
    resumoModalidadesAtual = MODALIDADES.map(({id})=>{
      const ts = dados.turmas.filter(t=>t.modalidade===id)
      const n = dados.totais[id] || 0
      return { modalidade:id, interessadosDistintosAtivos:n, emEspera:n,
        vagasDisponiveisParaNovos:ts.reduce((n,t)=>n+t.vagasDisponiveis,0) }
    })
    renderizarModalidades(document.querySelector('#f-modalidade')?.value || '');
    renderizarTurmas(dados.turmas || [], { preservarSelecao });
    document.querySelector('#btn-enviar-interesse').disabled=false;
  } catch {
    const grid = document.querySelector('#turmas-grid');
    if (grid) {
      grid.innerHTML = '<p class="camp-help">Não foi possível atualizar a agenda. <a href="aulas-estatico.html">Consultar os planos e falar pelo WhatsApp</a>.</p>';
    }
  }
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
  const form = ev.currentTarget;
  const btn = document.querySelector('#btn-enviar-interesse');
  const turmasMarcadas = [...form.querySelectorAll('input[name="turmasInteresseIds"]:checked')].map((el) => el.value);

  const payload = {
    nome: form.nome.value.trim(),
    whatsapp: form.whatsapp.value.trim(),
    email: form.email.value.trim(),
    serie: form.serie.value.trim(),
    disciplina: form.disciplina.value,
    modalidade: form.modalidade.value,
    formatoPreferido: form.formatoPreferido.value,
    origem: form.origem.value,
    turmasInteresseIds: turmasMarcadas,
    disponibilidade: form.disponibilidade.value.trim(),
    ehMenor: Boolean(form.ehMenor.checked),
    responsavelNome: form.responsavelNome.value.trim(),
    responsavelWhatsapp: form.responsavelWhatsapp.value.trim(),
    observacoes: form.observacoes.value.trim(),
    website: form.website.value,
  };

  if (btn) btn.disabled = true;
  try {
    if(payload.modalidade.startsWith('turma-') && !turmasMarcadas.length){
      renderizarFeedback('wait','Selecione pelo menos um turno para entrar na fila.')
      return
    }
    const db = await getSessionClient()
    const {data,error} = await db.rpc('inscrever27',{p:payload})
    if(error || data!==true){
      renderizarFeedback('error','Não foi possível registrar. Confira o telefone com DDD e os dados do responsável ou fale pelo WhatsApp.')
      return
    }
    const wa = montarLinkWhatsApp('Olá, professor Gabriel! Enviei meu interesse em ' + MODALIDADE_POR_ID[payload.modalidade].nome + '. Podemos conversar sobre os horários?')
    renderizarFeedback('ok', '<strong>Interesse registrado!</strong><p>Se você já tinha enviado, mantive o pedido anterior. Vou falar com você pelo WhatsApp. A vaga ainda não está reservada.</p><a class="btn whatsapp" href="'+escapeHtml(wa)+'">Falar pelo WhatsApp</a>')
    form.reset();
    sincronizarBlocoMenor();
    aplicarParametrosUrl();
    await carregarTurmas({ preservarSelecao: false });
  } catch {
    renderizarFeedback(
      'error',
      '<strong>Erro de conexão</strong><p>Não foi possível falar com o site agora. Tente novamente em instantes.</p>'
    );
  } finally {
    if (btn) btn.disabled = false;
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  const yearEl = document.querySelector('#year');
  if (yearEl) yearEl.textContent = `© ${new Date().getFullYear()}`;

  renderizarModalidades();
  aplicarParametrosUrl();
  sincronizarBlocoMenor();
  document.querySelector('#interesse-form').addEventListener('submit', enviarFormulario);
  carregarTurmas().then(()=>{if(new URLSearchParams(location.search).has('turma')) aplicarParametrosUrl()});

  document.querySelector('#f-menor')?.addEventListener('change', sincronizarBlocoMenor);
  document.querySelector('#f-modalidade')?.addEventListener('change', (ev) => {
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
