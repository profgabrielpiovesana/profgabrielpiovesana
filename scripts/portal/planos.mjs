const currency = cents => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const cents = value => value ? Math.round(Number(value) * 100) : null;
const dateBR = date => date.split('-').reverse().join('/');

export function billingDates(month, day) {
  const [year, number] = month.split('-').map(Number);
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month) || !Number.isInteger(day) || day < 1 || day > 31) return null;
  const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const due = Date.UTC(year, number - 1, Math.min(day, last));
  const iso = ms => new Date(ms).toISOString().slice(0, 10);
  return { due: iso(due), issue: iso(due - 5 * 86400000) };
}

export function mountPlans(api) {
  const el = key => document.getElementById('plan-' + key);
  const student = el('student');
  let plan, version = 0;
  function preview() {
    const dates = billingDates(el('start').value, Number(el('day').value));
    el('preview').textContent = dates && !plan
      ? 'Primeira emissão em ' + dateBR(dates.issue) + ' para vencer em ' + dateBR(dates.due) + '. Se a data de emissão já passou, o sistema tentará na próxima execução.'
      : '';
  }
  function adjustment() {
    const month = el('month').value;
    const key = month + '-01';
    const dates = plan && billingDates(month, plan.dia);
    const locked = plan?.faturas.some(f => f.mes === key);
    el('adjust').disabled = !dates || locked || key < plan.inicio;
    el('override').value = plan?.ajustes[key] ? (plan.ajustes[key] / 100).toFixed(2) : '';
    el('note').textContent = !dates ? '' : locked ? 'Esta cobrança já entrou em emissão. O valor está fechado.'
      : key < plan.inicio ? 'Escolha um mês a partir do início do plano.'
      : 'Emissão em ' + dateBR(dates.issue) + ' · Vence em ' + dateBR(dates.due) + ' · Valor previsto ' + currency(plan.ajustes[key] ?? plan.valor);
  }
  const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  function renderHistory(invoices) {
    const history = el('history');
    history.replaceChildren();
    const months = new Map(invoices.map(f => [f.mes ?? f.id, f]));
    const current = today().slice(0, 7) + '-01';
    if (plan) {
      const start = new Date(plan.inicio > current ? plan.inicio : current);
      const keys = new Set(Object.keys(plan.ajustes));
      for (let i = 0; i < 12; i++) {
        keys.add(start.toISOString().slice(0, 10));
        start.setUTCMonth(start.getUTCMonth() + 1);
      }
      for (const mes of keys) {
        if (months.has(mes)) continue;
        const vencimento = billingDates(mes.slice(0, 7), plan.dia).due;
        months.set(mes, { mes, vencimento, valor: plan.ajustes[mes] ?? plan.valor,
          estado: plan.ativo ? 'Prevista' : 'Pausada', prevista: true });
      }
    }
    el('empty').hidden = months.size > 0;
    el('table').hidden = !months.size;
    for (const f of [...months.values()].sort((a, b) => a.vencimento.localeCompare(b.vencimento))) {
      const mes = f.mes;
      const label = f.descricao ? 'Avulsa · ' + f.descricao : dateBR(mes).slice(3);
      const row = history.insertRow();
      for (const text of [label, currency(f.valor), dateBR(f.vencimento), f.estado]) {
        row.insertCell().textContent = text;
      }
      const actions = row.insertCell();
      function button(label, action) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn outline';
        b.textContent = label;
        b.onclick = action;
        actions.append(b);
        return b;
      }
      if (f.prevista) button('Editar', () => {
        el('month').value = mes.slice(0, 7);
        adjustment();
        el('override').focus();
      });
      if (f.link) {
        const copy = button('Copiar link', async () => {
          try { await navigator.clipboard.writeText(f.link); copy.textContent = 'Link copiado'; }
          catch { prompt('Copie o link de pagamento', f.link); }
        });
      }
      if (f.estado === 'Cancelada') {
        if (mes) button('Liberar acesso', () => {
          el('mode').value = 'data';
          updateMode();
          el('until').focus();
        });
        button('Reemitir Pix', () => {
          el('replacement').hidden = false;
          el('replacement').dataset.id = f.id;
          el('replacement-title').textContent = 'Reemitir Pix · ' + label;
          el('new-value').value = (f.valor / 100).toFixed(2);
          el('new-due').min = today();
          el('new-due').value = f.vencimento < today() ? today() : f.vencimento;
          el('new-value').focus();
        });
      }
    }
  }
  function updateMode() {
    const dated = el('mode').value === 'data';
    el('until-row').hidden = !dated;
    el('until').disabled = !dated;
    el('until').min = today();
  }
  function render(data) {
    plan = data.plano;
    if (plan) plan.faturas = data.faturas;
    el('replacement').hidden = true;
    el('mode').value = !data.liberacao ? 'automatico' : data.liberacao.ate ? 'data' : 'livre';
    el('until').value = data.liberacao?.ate || '';
    updateMode();
    renderHistory(data.faturas);
    el('form').reset();
    el('phone').required = false;
    el('start').disabled = Boolean(plan);
    el('first-row').hidden = Boolean(plan);
    el('extra').hidden = !plan;
    el('pause').hidden = !plan?.ativo;
    el('save').textContent = !plan ? 'Ativar cobrança mensal' : plan.ativo ? 'Salvar plano' : 'Reativar cobrança mensal';
    el('summary').textContent = plan ? (plan.ativo ? 'Ativo' : 'Pausado') + ' · ' + currency(plan.valor) + ' · Dia ' + plan.dia : 'Sem plano automático';
    el('month').min = '';
    if (plan) {
      el('start').value = plan.inicio.slice(0, 7);
      el('day').value = plan.dia;
      el('amount').value = (plan.valor / 100).toFixed(2);
      el('payer').value = plan.nome;
      el('email').value = plan.email || '';
      el('phone').value = plan.whatsapp || '';
      el('optin').checked = Boolean(plan.whatsapp);
      el('month').min = el('start').value;
      if (!el('month').value) el('month').value = [today().slice(0, 7), el('month').min].sort().pop();
    }
    preview(); adjustment();
  }
  function clear() {
    version++;
    student.disabled = false;
    el('body').hidden = true;
    el('month').value = '';
    el('feedback').textContent = '';
    render({ plano: null, faturas: [] });
  }
  async function request(payload) {
    if (!student.value || student.disabled) return;
    const token = ++version;
    const remote = ['sincronizar', 'reemitir'].includes(payload?.acao);
    student.disabled = true;
    el('body').inert = true;
    el('feedback').textContent = payload ? 'Salvando…' : 'Consultando plano…';
    try {
      if (remote) await api.syncPix(student.value, payload);
      const result = await api.billingPlan(student.value, remote ? null : payload);
      if (token !== version) return;
      render(result);
      el('body').hidden = false;
      el('feedback').textContent = remote ? 'Histórico atualizado.' : payload ? 'Alteração salva.' : '';
    } catch (error) {
      if (token === version) el('feedback').textContent = error.message;
    } finally {
      if (token === version) { student.disabled = false; el('body').inert = false; }
    }
  }
  el('mode').addEventListener('change', updateMode);
  el('access').onsubmit = event => {
    event.preventDefault();
    void request({ acao: 'acesso', modo: el('mode').value, ate: el('until').value });
  };
  el('sync').onclick = () => request({ acao: 'sincronizar' });
  el('cancel').onclick = () => { el('replacement').hidden = true; };
  el('replacement').onsubmit = event => {
    event.preventDefault();
    const valor = cents(el('new-value').value);
    const vencimento = el('new-due').value;
    if (confirm('Emitir um novo Pix de ' + currency(valor) + ' para ' + dateBR(vencimento) + '?')) {
      void request({ acao: 'reemitir', id: el('replacement').dataset.id, valor, vencimento });
    }
  };
  student.addEventListener('change', () => { clear(); void request(); });
  el('form').addEventListener('input', preview);
  el('month').addEventListener('change', adjustment);
  el('phone').addEventListener('input', () => { el('optin').checked = false; });
  el('optin').addEventListener('change', () => { el('phone').required = el('optin').checked; });
  el('form').addEventListener('submit', event => {
    event.preventDefault();
    if (!plan && !confirm('Ativar a cobrança automática? Sem pagamento, o bloqueio começa no terceiro dia após o primeiro vencimento.')) return;
    void request({ acao: 'salvar', mes: el('start').value + '-01', dia: Number(el('day').value),
      valor: cents(el('amount').value), primeiro_valor: plan ? null : cents(el('first').value),
      whatsapp: el('optin').checked ? el('phone').value : null,
      nome: el('payer').value.trim(), email: el('email').value.trim() });
  });
  el('adjustment').addEventListener('submit', event => {
    event.preventDefault();
    if (!el('adjust').disabled) void request({ acao: 'ajustar', mes: el('month').value + '-01', valor: cents(el('override').value) });
  });
  el('pause').addEventListener('click', () => {
    if (confirm('Pausar novas emissões? As faturas existentes e a validade do acesso não mudam.')) void request({ acao: 'pausar' });
  });
  return {
    clear() { clear(); student.replaceChildren(); },
    refreshStudent(id) {
      if (student.value === id) void request();
    },
    populate(students) {
      if (student.disabled) return;
      const current = student.value;
      student.replaceChildren(new Option('Selecione o aluno', ''));
      for (const s of students) student.add(new Option(s.nome + ' (' + s.email + ')', s.user_id));
      student.value = current;
      if (!student.value) clear();
      else void request();
    },
  };
}
