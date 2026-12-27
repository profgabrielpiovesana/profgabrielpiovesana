import { getSessionClient } from './client.mjs';
import { contratoPDF } from './contrato-pdf.mjs?v=38';

const planos = {
  individual: 'Acompanhamento individual',
  'turma-enem': 'Preparatório ENEM',
  'turma-ifmg': 'Preparatório IFMG',
  'turma-serie': 'Acompanhamento por série',
};
const estados = {
  ativa: 'Ativa', aguardando: 'Aguardando pagamento', restrita: 'Acesso restrito',
  encerrada: 'Encerrada', estornada: 'Pagamento estornado', revisar: 'Em conferência',
};
const reais = n => (n/100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const local = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo',
});

// O resumo salvo na proposta é a fonte histórica. Não inferir frequência pelo preço.
export function resumo(m) {
  const linhas = m.termo.split(/\r?\n/);
  const freq = linhas.find(l => / · \d+ encontros? por semana$/.test(l))?.split(' · ').at(-1);
  const turma = linhas.find(l => /^Turma · (Manhã|Tarde) · (On-line|Presencial)$/.test(l));
  const fatos = [['Início',m.inicio.split('-').reverse().join('/')]];
  if (freq) fatos.push(['Frequência',freq]);
  if (turma) fatos.push(['Turma contratada',turma.slice(8)]);
  fatos.push(['Primeira mensalidade',reais(m.primeira)],
    ['Renovação mensal',m.renovacao == null ? 'A combinar' : reais(m.renovacao)]);
  if (linhas.some(l => l.startsWith('Em julho haverá recesso integral, sem aulas nem mensalidade regular.'))) {
    fatos.push(['Recesso', 'Julho · sem mensalidade regular']);
  }
  return { plano: planos[m.modalidade] || 'Aulas particulares', estado: estados[m.estado] || 'Em conferência',
    aceite: 'Aceito em ' + local.format(new Date(m.aceite)) + ' (horário de Brasília)', fatos };
}

export function iniciarMatricula(client) {
  const id = key => document.getElementById(key);
  const modal = id('enrollment'), data = id('enroll-data'), feedback = id('enroll-message');
  const retry = id('enroll-retry'), pdf = id('enroll-pdf');
  let geracao = 0;
  let atual;
  function limpar() {
    geracao++;
    atual = undefined;
    data.hidden = true;
    retry.hidden = true;
    pdf.disabled = false;
    id('enroll-details').open = false;
    for (const key of ['message','facts','plan','state','text','when']) id('enroll-'+key).replaceChildren();
  }
  function fechar() {
    if (modal.open) modal.close();
    limpar();
  }
  async function abrir() {
    if (id('open-enrollment').hidden) return;
    limpar();
    const ciclo = geracao;
    id('student-profile').open = false;
    if (!modal.open) modal.showModal();
    modal.scrollTop = 0;
    feedback.textContent = 'Consultando sua matrícula…';
    try {
      const response = await client.rpc('minha_matricula38');
      if (ciclo !== geracao || !modal.open) return;
      if (response.error) throw response.error;
      const m = response.data;
      if (m?.estado === 'sem_aceite') {
        feedback.textContent = 'Ainda não há um contrato aceito pelo portal nesta conta. Se você já faz aulas, peça uma cópia ao professor.';
        return;
      }
      const info = resumo(m);
      id('enroll-plan').textContent = info.plano;
      id('enroll-state').textContent = info.estado;
      id('enroll-when').textContent = info.aceite;
      for (const [label,value] of info.fatos) {
        const row = document.createElement('div');
        const dt = document.createElement('dt'), dd = document.createElement('dd');
        dt.textContent = label;
        dd.textContent = value;
        row.append(dt,dd);
        id('enroll-facts').append(row);
      }
      id('enroll-text').textContent = m.termo;
      atual = { texto:m.termo, aceite:info.aceite, plano:info.plano };
      feedback.textContent = '';
      data.hidden = false;
    } catch (e) {
      if (ciclo !== geracao) return;
      limpar();
      const negado = e?.code === '42501';
      feedback.textContent = negado ? 'Esta conta não tem acesso à matrícula.' : 'Não foi possível consultar sua matrícula agora.';
      retry.hidden = negado;
    }
  }
  pdf.onclick = async () => {
    if (!atual || pdf.disabled) return;
    const ciclo = geracao;
    pdf.disabled = true;
    feedback.textContent = 'Preparando PDF…';
    try {
      const arquivo = await contratoPDF(atual);
      if (ciclo !== geracao || !modal.open) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(arquivo);
      link.download = 'minha-matricula.pdf';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      feedback.textContent = '';
    } catch {
      if (ciclo === geracao) feedback.textContent = 'Não foi possível gerar o PDF. O contrato completo está disponível abaixo.';
    } finally { if (ciclo === geracao) pdf.disabled = false; }
  };
  id('open-enrollment').onclick = abrir;
  document.querySelector('[data-hub="enrollment"]').onclick = abrir;
  document.querySelector('[data-hub="payments"]').onclick = () => id('student-payments-open').click();
  id('enroll-close').onclick = fechar;
  retry.onclick = abrir;
  modal.onclose = () => { if (!modal.open) limpar(); };
  window.addEventListener('pagehide',fechar);
  client.auth.onAuthStateChange(event => {
    if (event === 'SIGNED_OUT' || event === 'SIGNED_IN' || event === 'USER_UPDATED') fechar();
  });
}
if (typeof document !== 'undefined') {
  getSessionClient().then(iniciarMatricula).catch(() => {
    document.getElementById('open-enrollment').disabled = true;
    document.querySelector('[data-hub="enrollment"]').disabled = true;
  });
}
