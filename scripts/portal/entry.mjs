import { montarGerador } from './gerador.mjs?v=49.1';
import { mountPlans } from './planos.mjs?v=20261214-avulso';
import { lessonProgressLabel, mountCatalogEditor, renderLessonPanel } from './catalog.mjs?v=38';
import { mountNotifications } from './notifications.mjs?v=20261202-notificacoes';
import { mountStudentProfile } from './profile.mjs?v=20261204-polir';
import { filterMaterials } from './rules.mjs';
import { getSessionClient as getClient } from './client.mjs';
import { createPortalApi } from './api.mjs?v=43';
import { createAuthController } from './auth.mjs';
import { mountStudentTour } from './tour.mjs?v=20261215-pagamentos';
import { createAlunoController } from './aluno.mjs?v=20261214-avulso';
import { mountProfessorPanel } from './professor.mjs?v=45';
import { mountDashboard } from './painel-docente.mjs?v=39';

const studyPhrases = [
  [
    'Um passo de cada vez, uma ideia de cada vez.',
    'O que você entendeu hoje ajuda na próxima aula.',
  ],
  [
    'Uma dúvida da última aula é um bom ponto de partida.',
    'Uma boa pergunta já é parte da resposta.',
  ],
  [
    'Hoje é um bom dia para retomar de onde você parou.',
    'Voltar a um assunto também faz parte de aprender.',
  ],
  [
    'Escolha um exercício e veja até onde você consegue ir.',
    'Cada tentativa mostra um pouco mais do caminho.',
  ],
  [
    'Comece por um assunto que você quer entender melhor.',
    'Quando uma ideia faz sentido, fica mais fácil lembrar dela.',
  ],
  [
    'Se a questão parecer grande, comece pelo que você já sabe.',
    'Um problema fica mais claro quando você divide em partes.',
  ],
  [
    'Pegue o caderno e anote o que chamar sua atenção.',
    'Escrever com suas palavras ajuda a organizar o raciocínio.',
  ],
  [
    'Aquela questão que ficou pela metade merece mais uma olhada.',
    'Refazer um exercício ajuda a enxergar o que passou batido.',
  ],
  [
    'Tente ligar a ideia de hoje a algo que você já conhece.',
    'A Física e a Matemática aparecem em mais lugares do que a gente imagina.',
  ],
  [
    'Se uma resposta te surpreender, descubra de onde ela veio.',
    'Explicar por que a resposta funciona é parte de resolver a questão.',
  ],
];

const $ = selector => document.querySelector(selector);
const loginView = $('#login-view');
const studentView = $('#student-view');
const paymentsView = $('#payments-view');
const teacherView = $('#teacher-view');
const status = $('#portal-status');
let dashboard;
const showTeacherPage = id => {
  dashboard?.navigate(id);
  for (const button of document.querySelectorAll('[data-teacher-page]')) {
    if (!button.getAttribute) continue;
    const page = button.getAttribute('data-teacher-page');
    button.setAttribute('aria-pressed', String(page === id));
    $('#' + page).hidden = page !== id;
  }
};
for (const button of document.querySelectorAll('[data-teacher-page]')) {
  if (!button.getAttribute) continue;
  button.addEventListener('click', () => showTeacherPage(button.getAttribute('data-teacher-page')));
}
let notifications;
const show = view => {
  document.documentElement.classList.remove('portal-restoring');
  loginView.hidden = view !== 'login';
  studentView.hidden = view !== 'student';
  paymentsView.hidden = view !== 'payments';
  teacherView.hidden = view !== 'teacher';
  if (teacherView.hidden) dashboard?.clear();
  const account = $('#student-profile');
  account.hidden = view === 'login';
  account.open = false;
  $('[data-open-profile]').hidden = view !== 'student';
  $('#open-enrollment').hidden = view !== 'student' && view !== 'payments';
  if ($('#enrollment').open) $('#enrollment').close();
  const benefitsLink = $('#student-benefits-link');
  if (benefitsLink) benefitsLink.hidden = view !== 'student' && view !== 'payments';
  $('#student-tour-replay').hidden = view !== 'student';
  notifications?.show(view === 'student' || view === 'teacher');
};
const message = text => { status.textContent = text; if (text) status.focus(); };

try {
  const client = await getClient();
  const api = createPortalApi(client);
  const gerador = montarGerador(client);
  const auth = createAuthController({ client, getAccess: () => api.getAccess(),
    callbackUrl: new URL('conta.html', location.href).href });
  const profile = mountStudentProfile({ root: $('#student-profile'), client, auth,
    onName: name => { $('#student-name').textContent = name; } });
  const library = createAlunoController({ api });
  const teacher = mountProfessorPanel({ root: teacherView, api, message,
    onSnapshot(students, materials) {
      if (teacherView.hidden) return;
      dashboard ??= mountDashboard(teacherView, api, client);
      if (students) void dashboard.update(students, materials);
      else dashboard.unavailable();
    }
  });
  const catalog = mountCatalogEditor({ root: teacherView, api, onTopics: topics => teacher.setTopics(topics) });
  notifications = mountNotifications({
    root: $('#portal-notifications'), client,
    async openTarget(item) {
      if (!teacherView.hidden) {
        showTeacherPage('teacher-catalog');
        return catalog.openComment(item.aula_id, item.comentario_id);
      }
      if (item.material_id) {
        if (!library.items.some(material => material.id === item.material_id)) await library.refresh();
        if (!studentActive || !library.items.some(material => material.id === item.material_id)) throw new Error('Material indisponível');
        navigate('individual');
        document.getElementById('material-' + item.material_id)?.focus();
        return;
      }
      let target = catalogTopics.find(row => row.aulas_portal.some(lesson => lesson.id === item.aula_id));
      if (!target) {
        const topics = await api.listTopics();
        if (!studentActive) throw new Error('Sessão encerrada');
        catalogTopics = topics;
        target = topics.find(row => row.aulas_portal.some(lesson => lesson.id === item.aula_id));
      }
      if (!target) throw new Error('Aula indisponível');
      navigate(target.disciplina, target.nome, 'videos', true, item);
    },
  });
  let catalogTopics = [];
  let stopLessons;
  let expandedTopic;
  let studentId;
  const lastLessonKey = discipline => `portal:last-lesson:${studentId}:${discipline}`;
  const unitStorageKey = 'portal-prof-gabriel:expanded-units';
  let expandedUnits = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem(unitStorageKey) || '[]');
    if (Array.isArray(saved)) expandedUnits = new Set(saved.filter(value => typeof value === 'string'));
  } catch { /* preference is optional */ }
  let busy = false;
  let authBusy = false;
  const logoutKey = 'portal-prof-gabriel:logout';
  let studentActive = false;
  let somenteEnviados = false;
  let individualSubjects = [];
  const subjectAllowed = id => !somenteEnviados || individualSubjects.includes(id);
  let paymentAccess;
  let paymentsRequest = 0;
  let accessTimer;
  let invoiceKey;
  let invoiceRequest = 0;
  let invoiceStudentsRequest = 0;
  const plans = api.billingPlan ? mountPlans(api) : null;
  const resetInvoiceForm = () => {
    plans?.clear();
    invoiceRequest++;
    invoiceStudentsRequest++;
    hideIssuedInvoice();
    $('#invoice-access').hidden = true;
    $('#invoice-fields').disabled = false;
    $('#invoice-submit').disabled = false;
    $('#invoice-student').replaceChildren();
    $('#teacher-invoice-form').reset?.();
  };
  const asaasInvoiceUrl = value => {
    try {
      const url = new URL(value);
      if (url.href.startsWith('https://profgabrielpiovesana.github.io/profgabrielpiovesana/pagar.html#') &&
          /^#[0-9a-f-]{36}$/.test(url.hash)) return url.href;
      if (url.protocol === 'https:' && !url.username && !url.password &&
          ['www.asaas.com', 'asaas.com', 'sandbox.asaas.com'].includes(url.host) &&
          /^\/i\/[\w-]+$/.test(url.pathname)) return url.href;
    } catch { /* The payment link can still be requested from the professor. */ }
    return '';
  };
  const renderPayments = async access => {
    const request = ++paymentsRequest;
    const feedback = $('#payments-feedback');
    const list = $('#payments-list');
    const accessMessage = $('#payments-access-message');
    const expiration = Date.parse(access.accessUntil);
    const showExpiry = access.status === 'aluno' && access.billing && Number.isFinite(expiration);
    accessMessage.hidden = access.status === 'aluno' && !showExpiry;
    accessMessage.textContent = access.manualSuspension
      ? 'Seu acesso às aulas foi desativado. Fale com o professor.'
      : 'Seu acesso às aulas está suspenso. Você pode pagar a mensalidade pendente abaixo.';
    if (showExpiry) {
      const lastDay = new Date(expiration - 1).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
      accessMessage.textContent = 'Acesso às aulas liberado até ' + lastDay + ', inclusive.';
    }
    $('#payments-back').hidden = access.status !== 'aluno';
    const refresh = $('#payments-refresh');
    refresh.disabled = true;
    feedback.textContent = 'Carregando cobranças…';
    list.replaceChildren();
    try {
      const invoices = await api.listInvoices();
      if (request !== paymentsRequest || paymentsView.hidden) return;
      const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
      const month = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeZone: 'UTC' });
      for (const invoice of invoices) {
        const item = document.createElement('li'); item.className = 'portal-item';
        const title = document.createElement('h3'); title.textContent = invoice.descricao_avulsa ? "Avulsa · " + invoice.descricao_avulsa : month.format(new Date(invoice.competencia));
        const state = invoice.estornado_em ? 'Estornada' : invoice.devolvido_centavos > 0 ? 'Estorno parcial de ' + money.format(invoice.devolvido_centavos / 100) : invoice.pago_em ? 'Paga' : invoice.cancelada_em ? 'Cancelada' : 'Em aberto';
        const detail = document.createElement('p');
        detail.textContent = `${money.format(invoice.valor_centavos / 100)} · Vencimento em ${date.format(new Date(invoice.vencimento))} · ${state}`;
        item.append(title, detail);
        if (!invoice.pago_em && !invoice.estornado_em && !invoice.cancelada_em) {
          const url = asaasInvoiceUrl(invoice.fatura_url);
          if (url) {
            const actions = document.createElement('div'); actions.className = 'actions';
            const link = document.createElement('a');
            link.className = 'btn dark'; link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer';
            link.textContent = 'Pagar com Pix'; link.setAttribute('aria-label', `Pagar ${title.textContent} com Pix`);
            actions.append(link); item.append(actions);
          } else {
            const issuing = document.createElement('p');
            issuing.textContent = 'Fatura indisponível. Se o link não aparecer, fale com o professor.';
            item.append(issuing);
          }
        }
        list.append(item);
      }
      feedback.textContent = invoices.length ? '' : 'Nenhuma cobrança disponível. Se você esperava uma cobrança, fale com o professor.';
    } catch {
      if (request === paymentsRequest) {
        list.replaceChildren();
        feedback.textContent = 'Não foi possível carregar as cobranças. Tente atualizar.';
      }
    } finally {
      if (request === paymentsRequest) refresh.disabled = false;
    }
  };
  const studyPhraseKey = 'portal-prof-gabriel:study-phrase';
  let studyPhraseIndex = -1;
  try {
    const saved = Number.parseInt(globalThis.sessionStorage.getItem(studyPhraseKey), 10);
    if (studyPhrases[saved]) studyPhraseIndex = saved;
  } catch { /* session storage is optional */ }
  const showStudyPhrases = freshLogin => {
    if (freshLogin || studyPhraseIndex < 0) {
      const choices = studyPhrases.map((_, index) => index).filter(index => index !== studyPhraseIndex);
      studyPhraseIndex = choices[Math.floor(Math.random() * choices.length)];
      try { globalThis.sessionStorage.setItem(studyPhraseKey, String(studyPhraseIndex)); }
      catch { /* session storage is optional */ }
    }
    const [greeting, footer] = studyPhrases[studyPhraseIndex];
    $('#student-greeting-phrase').textContent = greeting + ' Vamos estudar?';
    $('#student-footer-phrase').textContent = footer;
  };
  const setLogoutPending = pending => {
    try {
      if (pending) globalThis.sessionStorage.setItem(logoutKey, '1');
      else globalThis.sessionStorage.removeItem(logoutKey);
    } catch { /* session storage is optional */ }
  };
  const logoutPending = () => {
    try { return globalThis.sessionStorage.getItem(logoutKey) === '1'; }
    catch { return false; }
  };
  let subject = '';
  let category = '';
  let topic = null;
  const subjects = { matematica: 'Matemática', fisica: 'Física', outros: 'Outros materiais', individual: 'Enviados para mim' };
  const categories = { lista: 'Listas', aula: 'Materiais de aula', videos: 'Vídeos' };
  const countLabel = count => `${count} ${count === 1 ? 'material' : 'materiais'}`;
  const resetNavigation = () => {
    tour.clear();
    profile?.clear();
    gerador.fechar();
    studentId = undefined;
    paymentAccess = undefined;
    paymentsRequest++;
    if (accessTimer !== undefined) clearTimeout(accessTimer);
    accessTimer = undefined;
    $('#student-payments-open').hidden = true;
    $('#open-enrollment').hidden = true;
    if ($('#enrollment').open) $('#enrollment').close();
    const benefitsLink = $('#student-benefits-link');
    if (benefitsLink) benefitsLink.hidden = true;
    $('#payments-list').replaceChildren();
    $('#payments-feedback').textContent = '';
    closeShortcuts();
    studentActive = false;
    stopLessons?.(); stopLessons = undefined;
    catalogTopics = []; expandedTopic = undefined;
    $('#library-lessons').hidden = true;
    subject = ''; topic = null; category = ''; $('#material-search').value = ''; $('#student-name').textContent = '';
  };
  const render = () => {
    const list = $('#material-list');
    list.replaceChildren();
    const individual = subject === 'individual';
    const personal = library.items.filter(item => item.audience === 'individual');
    const general = library.items.filter(item => item.audience !== 'individual');
    const disciplineFiles = filterMaterials(general, { subject });
    const disciplineTopics = catalogTopics.filter(item => item.disciplina === subject);
    const registered = new Set(disciplineTopics.map(item => item.nome));
    const previousTopics = [...new Set(disciplineFiles.map(item => item.topic || ''))]
      .filter(name => !registered.has(name))
      .sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const topics = [...disciplineTopics, ...previousTopics.map(nome => ({
      nome, unidade: 'Outros temas', aulas_portal: [],
    }))];
    const inTopics = Boolean(subject && !individual && topic === null);
    $('#library-shortcut-card').hidden = !inTopics;
    $('#shortcut-toggle').hidden = !inTopics;
    const inLessons = category === 'videos';
    const inFiles = individual || (Boolean(category) && !inLessons);
    const currentFiles = individual ? personal : disciplineFiles.filter(item => (item.topic || '') === topic);
    const topicLabel = topic || 'Sem tema';
    $('#student-greeting').hidden = Boolean(subject);
    $('[data-hub="payments"]').hidden = !paymentAccess;
    $('#library-step').hidden = Boolean(subject);
    $('#subject-choices').hidden = Boolean(subject);
    $('#topic-choices').hidden = !inTopics;
    $('#category-choices').hidden = !subject || individual || inTopics || Boolean(category);
    $('#library-lessons').hidden = !inLessons;
    $('#library-files').hidden = !inFiles;
    $('#library-breadcrumb').hidden = !subject;
    $('#breadcrumb-divider').hidden = individual;
    $('#back-categories').hidden = individual;
    $('#back-categories').textContent = subjects[subject] || '';
    $('#back-categories').disabled = inTopics || (!category && !topics.some(item => item.nome));
    const breadcrumb = $('#breadcrumb-category');
    $('#back-topic').textContent = topicLabel;
    $('#back-topic').hidden = !category;
    $('#breadcrumb-topic-divider').hidden = !category;
    breadcrumb.textContent = category ? categories[category] : individual ? subjects.individual : topic !== null ? topicLabel : '';
    $('#breadcrumb-current-divider').hidden = !breadcrumb.textContent;
    breadcrumb.setAttribute('aria-current', breadcrumb.textContent ? 'page' : 'false');
    $('#back-categories').setAttribute('aria-current', $('#back-categories').disabled ? 'page' : 'false');
    $('#library-step').textContent = subject && !individual ? subjects[subject] : 'Sua biblioteca';
    $('#library-title').textContent = categories[category] || (topic ? topicLabel : subjects[subject]) || 'Por onde vamos começar?';
    $('#library-description').textContent = inTopics ? (topics.length ? 'Escolha um tema.' : 'Ainda não há materiais nesta disciplina.') : '';
    for (const id of ['matematica', 'fisica']) {
      const videos = catalogTopics.filter(row => row.disciplina === id).reduce((count, row) => count + row.aulas_portal.length, 0);
      const files = filterMaterials(general, { subject: id });
      const lists = files.filter(file => file.type === 'lista').length;
      const pdfs = files.length - lists;
      $('#count-' + id).textContent = [
        pdfs > 0 && `${pdfs} ${pdfs === 1 ? 'PDF' : 'PDFs'}`,
        lists > 0 && `${lists} ${lists === 1 ? 'lista' : 'listas'}`,
        videos > 0 && `${videos} ${videos === 1 ? 'videoaula' : 'videoaulas'}`,
      ].filter(Boolean).join(' · ') || 'Sem conteúdo ainda';
      $('#subject-' + id).setAttribute('data-empty', String(!files.length && !videos));
    }
    $('#count-individual').textContent = countLabel(personal.length);
    $('#subject-outros').hidden = somenteEnviados || !general.some(item => !item.subject);
    const topicChoices = $('#topic-choices');
    topicChoices.replaceChildren();
    if (inTopics) {
      const sections = new Map();
      for (const item of topics) {
        if (!sections.has(item.unidade)) {
          const section = document.createElement('details');
          section.className = 'topic-unit';
          const unitKey = JSON.stringify([subject, item.unidade]);
          section.open = expandedUnits.has(unitKey);
          const heading = document.createElement('summary');
          heading.className = 'topic-unit-heading';
          const title = document.createElement('h3');
          title.textContent = item.unidade;
          heading.append(title);
          section.append(heading);
          section.addEventListener('toggle', () => {
            if (!section.isConnected) return;
            if (section.open) expandedUnits.add(unitKey);
            else expandedUnits.delete(unitKey);
            try { localStorage.setItem(unitStorageKey, JSON.stringify([...expandedUnits])); }
            catch { /* preference is optional */ }
          });
          sections.set(item.unidade, section);
          topicChoices.append(section);
        }
        const details = document.createElement('details');
        details.className = 'topic-row';
        details.setAttribute('data-topic', item.nome);
        details.open = expandedTopic === item.nome;
        details.addEventListener('toggle', () => {
          if (details.open) expandedTopic = item.nome;
          else if (expandedTopic === item.nome) expandedTopic = undefined;
        });
        const name = document.createElement('summary');
        const topicName = document.createElement('span');
        topicName.className = 'topic-name';
        topicName.textContent = item.nome || 'Sem tema';
        name.append(topicName);
        const totalVideos = item.aulas_portal.length;
        const completed = item.aulas_portal.filter(lesson => lesson.concluido || lesson.visto).length;
        if (totalVideos || !disciplineFiles.some(file => (file.topic || '') === item.nome)) {
          const progress = document.createElement('span');
          progress.className = 'topic-progress-label';
          progress.textContent = totalVideos ? `${completed}/${totalVideos} concluídos` : 'Sem conteúdo ainda';
          name.append(progress);
        }
        const cards = document.createElement('div');
        cards.className = 'topic-actions';
        for (const id of ['videos', 'aula', 'lista']) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'student-card topic-action';
          const label = document.createElement('strong');
          label.textContent = categories[id];
          const count = document.createElement('span');
          if (id === 'videos') {
            button.disabled = item.aulas_portal.length === 0;
            count.textContent = button.disabled ? '' : lessonProgressLabel(item.aulas_portal);
          } else {
            const files = disciplineFiles.filter(file => (file.topic || '') === item.nome && file.type === id).length;
            button.disabled = files === 0;
            count.textContent = files ? countLabel(files) : '';
          }
          button.append(label, count);
          button.addEventListener('click', () => navigate(subject, item.nome, id));
          cards.append(button);
        }
        if (item.aulas_portal.length) {
          const bar = document.createElement('progress');
          bar.max = item.aulas_portal.length;
          bar.value = completed;
          bar.setAttribute('aria-label', `Progresso em ${item.nome}`);
          bar.className = 'topic-progress';
          cards.append(bar);
        }
        details.append(name, cards);
        sections.get(item.unidade).append(details);
      }
    }
    for (const id of ['lista', 'aula']) $('#count-' + id).textContent = countLabel(filterMaterials(currentFiles, { type: id }).length);
    const total = inFiles ? filterMaterials(currentFiles, { type: category }).length : 0;
    const filtered = inFiles ? filterMaterials(currentFiles, { query: $('#material-search').value, type: category }) : [];
    $('#material-count').textContent = countLabel(filtered.length);
    $('#material-empty').hidden = !inFiles || total > 0;
    $('#filter-empty').hidden = !inFiles || total === 0 || filtered.length > 0;
    for (const item of filtered) {
      const li = document.createElement('li'); li.className = 'portal-item';
      li.id = 'material-' + item.id;
      li.tabIndex = -1;
      const type = document.createElement('p'); type.textContent = item.type === 'lista' ? 'Lista' : 'Material de aula';
      const title = document.createElement('h3'); title.textContent = item.title;
      const date = document.createElement('p');
      const formattedDate = (item.date || '').replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3/$2/$1');
      date.textContent = [formattedDate, individual ? item.topic : ''].filter(Boolean).join(' · ');
      const description = document.createElement('p'); description.textContent = item.description || '';
      const actions = document.createElement('div'); actions.className = 'actions';
      for (const [label, mode] of [['Abrir PDF', 'open'], ['Baixar PDF', 'download']]) {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
        button.addEventListener('click', async () => {
          if (busy) return;
          busy = true; button.disabled = true; message('Preparando o PDF...');
          const result = await library.download(item.id, mode);
          if (result.status === 'cancelled') { button.disabled = false; busy = false; return; }
          if (result.status === 'mensalidade') await showAccess(result);
          else if (result.status === 'inativo' || result.status === 'sem-acesso') {
            resetNavigation(); history.replaceState(null, '');
            show('login'); render(); message('Seu acesso à biblioteca não está ativo. Fale com o professor.');
          } else if (result.status === 'popup-blocked') message('O navegador bloqueou a nova aba. Permita pop-ups e tente novamente.');
          else if (result.status !== 'ok') message('Não foi possível obter este PDF. Tente novamente.');
          else message('');
          button.disabled = false; busy = false;
        });
        actions.append(button);
      }
      li.append(type, title, date, description, actions); list.append(li);
    }
  };
  const showAccess = async (access, { restore, freshLogin } = {}) => {
    library.clear(); resetNavigation();
    if (access.status === 'professor') {
      show('teacher');
      showTeacherPage(globalThis.location?.search && new URLSearchParams(globalThis.location.search).get('aba') === 'turmas' ? 'teacher-turmas' : 'teacher-home');
      await Promise.all([teacher.open(), catalog.open()]);
      return;
    }
    if (access.status === 'mensalidade') {
      paymentAccess = access;
      show('payments');
      render();
      message('');
      $('#payments-title').focus();
      await renderPayments(access);
      return;
    }
    if (access.status !== 'aluno') {
      show('login');
      message(access.status === 'inativo' ? 'Seu acesso está desativado. Fale com o professor.' :
        access.status === 'sem-acesso' ? 'Esta conta não tem matrícula ativa. Fale com o professor.' :
        access.status === 'expired' ? 'Sua sessão terminou. Entre novamente.' : 'Não foi possível consultar o acesso. Tente novamente.');
      return;
    }
    const topicsRequest = access.somenteEnviados && !access.individualSubjects?.length ? Promise.resolve({topics:[]}) : api.listTopics().then(topics => ({ topics }), () => ({ topics: [], failed: true }));
    const [result, catalogResult] = await Promise.all([library.refresh(), topicsRequest]);
    if (result.status === 'cancelled') return;
    if (result.status !== 'aluno') return showAccess(result);
    catalogTopics = catalogResult.topics;
    somenteEnviados = !!access.somenteEnviados;
    individualSubjects = access.individualSubjects ?? [];
    for (const id of ['matematica','fisica']) {
      $('#subject-' + id).hidden = !subjectAllowed(id);
      $('[data-conhecer="' + id + '"]').hidden = subjectAllowed(id);
    }
    $('#future-guide span').textContent = somenteEnviados
      ? 'Planejamento exclusivo do acompanhamento individual.'
      : 'Organize as aulas e as listas de acordo com seu tempo.';
    studentId = access.studentId;
    $('#student-name').textContent = access.name || 'estudante';
    void profile?.open(access.name || 'estudante');
    studentActive = true;
    gerador.abrirAluno(studentId);
    paymentAccess = access.billing || access.hasInvoices ? access : undefined;
    $('#student-payments-open').hidden = !paymentAccess;
    scheduleAccessCheck(access);
    showStudyPhrases(freshLogin);
    show('student');
    if (restore) restoreNavigation(restore);
    else {
      history.replaceState({ portal: {} }, '');
      render();
    }
    message(catalogResult.failed ? 'Não foi possível carregar as videoaulas. Os PDFs continuam disponíveis.' : '');
    if (!access.somenteEnviados) tour.offer(studentId);
    if (!catalogResult.failed) $('#student-title').focus();
  };
  const scheduleAccessCheck = access => {
    if (accessTimer !== undefined) clearTimeout(accessTimer);
    const expiry = Date.parse(access.accessUntil);
    if (!access.billing || !Number.isFinite(expiry)) return;
    const delay = Math.min(2_147_000_000, Math.max(1000, expiry - Date.now()));
    accessTimer = setTimeout(() => refreshPaymentAccess(), delay);
  };
  const refreshPaymentAccess = async ({ openLibrary = false, reloadInvoices = false } = {}) => {
    if (!paymentAccess || authBusy) return;
    const previous = paymentAccess;
    authBusy = true;
    try {
      const access = await auth.refresh();
      if (access.status === 'error') {
        if (!paymentsView.hidden) $('#payments-feedback').textContent = 'Não foi possível verificar seu acesso agora. Tente atualizar.';
        if (studentActive && previous.billing) accessTimer = setTimeout(() => refreshPaymentAccess(), 30_000);
        return;
      }
      if (access.status !== 'aluno' && access.status !== 'mensalidade') return await showAccess(access);
      if (access.status === 'mensalidade' && studentActive) return await showAccess(access);
      if (access.status === 'aluno' && (openLibrary || (studentActive && (!!access.somenteEnviados !== somenteEnviados || String(access.individualSubjects ?? []) !== String(individualSubjects))) || (!studentActive && access.status !== previous.status))) {
        return await showAccess(access, { restore: history.state?.portal });
      }
      paymentAccess = access;
      if (studentActive) {
        scheduleAccessCheck(access);
        gerador.sincronizar?.();
      }
      if (!paymentsView.hidden && reloadInvoices) await renderPayments(access);
    } finally {
      authBusy = false;
    }
  };
  $('#student-payments-open').addEventListener('click', async () => {
    if (!studentActive || !paymentAccess || authBusy) return;
    tour.stop();
    closeShortcuts();
    stopLessons?.(); stopLessons = undefined;
    show('payments');
    $('#payments-title').focus();
    await renderPayments(paymentAccess);
  });
  $('#payments-refresh').addEventListener('click', () => refreshPaymentAccess({ reloadInvoices: true }));
  $('#payments-back').addEventListener('click', () => refreshPaymentAccess({ openLibrary: true, reloadInvoices: true }));
  globalThis.addEventListener('focus', () => {
    if (paymentAccess) void refreshPaymentAccess({ reloadInvoices: !paymentsView.hidden });
    else if (studentActive) gerador.sincronizar?.();
  });
  $('#teacher-payments-open').addEventListener('click', async () => {
    if (teacherView.hidden) return;
    const request = ++invoiceStudentsRequest;
    try {
      const students = await api.listStudents();
      if (request !== invoiceStudentsRequest || teacherView.hidden) return;
      plans?.populate(students);
      const picker = $('#invoice-student');
      const selected = picker.value;
      const placeholder = document.createElement('option');
      placeholder.value = ''; placeholder.textContent = 'Selecione o aluno';
      picker.replaceChildren(placeholder);
      for (const student of students) {
        const option = document.createElement('option');
        option.value = student.user_id;
        option.textContent = `${student.nome} (${student.email})`;
        picker.append(option);
      }
      picker.value = selected;
    } catch {
      if (request === invoiceStudentsRequest) $('#invoice-feedback').textContent = 'Não foi possível carregar os alunos. Reabra Pagamentos para tentar novamente.';
    }
  });
  function hideIssuedInvoice() {
    invoiceKey = null;
    $('#invoice-feedback').textContent = '';
    $('#invoice-result').hidden = true;
    $('#invoice-result').removeAttribute('href');
  }
  $('#teacher-invoice-form').addEventListener('input', hideIssuedInvoice);
  $('#invoice-student').addEventListener('change', async () => {
    const student = $('#invoice-student').value;
    for (const field of ['description', 'amount', 'due']) $('#invoice-' + field).value = '';
    $('#invoice-enable').checked = false;
    $('#invoice-access').hidden = true;
    hideIssuedInvoice();
    if (!student || !api.billingPlan) return;
    try {
      const data = await api.billingPlan(student);
      if ($('#invoice-student').value === student) $('#invoice-access').hidden = Boolean(data.plano);
    } catch {
      $('#invoice-feedback').textContent = 'Não foi possível verificar o plano. A cobrança será independente.';
    }
  });
  $('#teacher-invoice-form').addEventListener('submit', async event => {
    event.preventDefault();
    const button = $('#invoice-submit');
    if (teacherView.hidden || button.disabled) return;
    const feedback = $('#invoice-feedback');
    const resultLink = $('#invoice-result');
    resultLink.hidden = true;
    resultLink.removeAttribute('href');
    const due = $('#invoice-due').value;
    const description = $('#invoice-description').value.trim();
    if (!description || !due) {
      feedback.textContent = 'Informe a descrição e o vencimento.';
      return;
    }
    invoiceKey ??= crypto.randomUUID();
    const request = ++invoiceRequest;
    button.disabled = true;
    const fields = $('#invoice-fields');
    fields.disabled = true;
    feedback.textContent = 'Emitindo cobrança Pix…';
    try {
      const data = await api.issueInvoice({
        aluno_id: $('#invoice-student').value,
        pedido: invoiceKey,
        descricao: description,
        valor_centavos: Math.round(Number($('#invoice-amount').value) * 100),
        vencimento: due,
        ativar_cobranca: !$('#invoice-access').hidden && $('#invoice-enable').checked,
      });
      if (request !== invoiceRequest || teacherView.hidden) return;
      const href = asaasInvoiceUrl(data?.fatura_url);
      if (!href) throw new Error('A cobrança ainda está sem link de pagamento. Confira a fatura no Asaas.');
      resultLink.href = href; resultLink.hidden = false;
      feedback.textContent = 'Link criado. Compartilhe com o pagador para gerar o Pix.';
      plans?.refreshStudent($('#invoice-student').value);
    } catch (error) {
      if (request === invoiceRequest) feedback.textContent = error.message || 'Não foi possível emitir a cobrança.';
    } finally {
      if (request === invoiceRequest) { button.disabled = false; fields.disabled = false; }
    }
  });
  $('#login-form').addEventListener('submit', async event => {
    event.preventDefault(); if (busy || authBusy) return;
    authBusy = true;
    busy = true;
    const button = $('#login-form button');
    const feedback = $('#login-feedback');
    const label = button.textContent;
    button.disabled = true;
    button.textContent = 'Entrando…';
    feedback.textContent = 'Verificando acesso…';
    message('');
    try {
      const result = await auth.login($('#email').value.trim(), $('#password').value);
      if (result.status === 'invalid') feedback.textContent = 'E-mail ou senha inválidos.';
      else {
        if (['professor', 'aluno', 'mensalidade'].includes(result.status)) setLogoutPending(false);
        await showAccess(result, { freshLogin: true });
        feedback.textContent = loginView.hidden ? '' : status.textContent;
        if (!loginView.hidden) message('');
      }
    } catch {
      feedback.textContent = 'Não foi possível entrar agora. Tente novamente.';
    } finally {
      $('#password').value = '';
      button.textContent = label;
      button.disabled = false;
      busy = false;
      authBusy = false;
    }
  });
  $('#recover-toggle').addEventListener('click', () => {
    $('#recover-form').hidden = !$('#recover-form').hidden;
    if (!$('#recover-form').hidden) $('#recover-email').focus();
  });
  $('#recover-form').addEventListener('submit', async event => {
    event.preventDefault(); if (busy || authBusy) return;
    busy = true; const button = $('#recover-form button'); button.disabled = true;
    const result = await auth.recover($('#recover-email').value.trim());
    message(result.status === 'sent' ? 'Se esta conta existir, enviaremos um link de recuperação.' : 'Não foi possível enviar o link agora. Tente novamente.');
    button.disabled = false; busy = false;
  });
  for (const button of document.querySelectorAll('[data-logout]')) button.addEventListener('click', async () => {
    if (authBusy) return;
    authBusy = true; $('#login-form button').disabled = true;
    setLogoutPending(true);
    history.replaceState(null, '');
    library.clear(); resetNavigation(); teacher.clear(); catalog.clear(); resetInvoiceForm(); show('login'); render();
    const result = await auth.logout();
    authBusy = false; $('#login-form button').disabled = false;
    $('#logout-retry').hidden = result.status === 'signed-out';
    message(result.status === 'signed-out' ? 'Você saiu da conta.' : 'Não foi possível sair. Tente sair novamente.');
  });
  $('#material-search').addEventListener('input', render);
  const lessonDirectory = $('#lesson-directory');
  const shortcutToggle = $('#shortcut-toggle');
  const shortcutCard = $('#library-shortcut-card');
  const setShortcutMenu = open => {
    shortcutToggle.setAttribute('aria-expanded', String(open));
    shortcutCard.setAttribute('data-menu-open', String(open));
  };
  const closeShortcuts = () => {
    setShortcutMenu(false);
    $('#shortcut-panel').hidden = true;
    $('#shortcut-search').setAttribute('aria-expanded', 'false');
    if (lessonDirectory.open) lessonDirectory.close();
  };
  const renderShortcuts = () => {
    const query = $('#shortcut-input').value.trim();
    const list = $('#shortcut-results');
    list.replaceChildren();
    const results = [];
    for (const row of catalogTopics) {
      for (const lesson of row.aulas_portal) {
        const details = [subjects[row.disciplina], row.nome].join(' · ');
        if (query && filterMaterials([{ title: lesson.titulo, description: details }], { query }).length) {
          results.push({ title: lesson.titulo, details,
            open: () => navigate(row.disciplina, row.nome, 'videos', true, { aula_id: lesson.id }) });
        }
      }
    }
    if (query) {
      for (const item of filterMaterials(library.items, { query })) {
        const personal = item.audience === 'individual';
        results.push({ title: item.title, details: personal ? subjects.individual : subjects[item.subject] || 'Outros materiais',
          open: () => {
            navigate(personal ? 'individual' : item.subject || 'outros', personal ? null : item.topic || '', personal ? '' : item.type);
            document.getElementById('material-' + item.id)?.focus();
          } });
      }
    }
    for (const result of results) {
      const row = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn outline';
      button.textContent = `${result.title} — ${result.details}`;
      button.addEventListener('click', result.open);
      row.append(button);
      list.append(row);
    }
    $('#shortcut-status').textContent = results.length ? '' : !query
      ? 'Digite para buscar aulas e materiais.' : 'Nenhum conteúdo encontrado.';
  };
  const directoryPending = new Set();
  const renderLessonDirectory = () => {
    const query = $('#lesson-directory-search').value.trim();
    const list = $('#lesson-directory-topics');
    list.replaceChildren();
    for (const topic of catalogTopics.filter(row => row.disciplina === subject)) {
      const matches = topic.aulas_portal.map((lesson, index) => ({ lesson, index })).filter(({ lesson }) =>
        !query || filterMaterials([{ title: lesson.titulo, description: [topic.nome, topic.unidade].join(' ') }], { query }).length);
      if (!matches.length) continue;
      const group = document.createElement('details');
      group.open = true;
      const heading = document.createElement('summary');
      const title = document.createElement('strong');
      title.textContent = topic.nome;
      const count = document.createElement('span');
      const updateCount = () => {
        const seen = topic.aulas_portal.filter(lesson => lesson.concluido || lesson.visto).length;
        count.textContent = `${seen}/${topic.aulas_portal.length} concluídas`;
      };
      updateCount();
      heading.append(title, count);
      const rows = document.createElement('ol');
      for (const { lesson, index } of matches) {
        const row = document.createElement('li');
        const number = document.createElement('span');
        number.textContent = String(index + 1).padStart(2, '0');
        const open = document.createElement('button');
        open.type = 'button';
        open.textContent = lesson.titulo;
        open.addEventListener('click', () => navigate(topic.disciplina, topic.nome, 'videos', true, { aula_id: lesson.id }));
        const status = document.createElement('button');
        status.type = 'button';
        status.className = 'lesson-directory-status';
        const updateStatus = () => {
          const seen = Boolean(lesson.concluido || lesson.visto);
          status.textContent = seen ? '✓' : '○';
          const automatic = Boolean(lesson.concluido && !lesson.visto);
          status.disabled = automatic || directoryPending.has(lesson);
          status.setAttribute('aria-pressed', String(seen));
          status.setAttribute('aria-label', `${automatic ? 'Concluído por reprodução' : 'Aula vista'}: ${lesson.titulo}`);
          status.title = automatic ? 'Concluído por reprodução' : seen ? 'Desmarcar como visto' : 'Marcar como visto';
        };
        updateStatus();
        status.addEventListener('click', async () => {
          if (status.disabled || directoryPending.has(lesson)) return;
          const forStudent = studentId;
          const seen = !lesson.visto;
          directoryPending.add(lesson);
          updateStatus();
          $('#lesson-directory-status').textContent = '';
          try {
            await api.setLessonSeen(lesson.id, seen);
            if (!studentActive || studentId !== forStudent) return;
            lesson.visto = seen;
            updateCount();
            render();
          } catch {
            if (studentActive && studentId === forStudent) $('#lesson-directory-status').textContent = 'Não foi possível atualizar o status. Tente novamente.';
          } finally {
            directoryPending.delete(lesson);
            updateStatus();
            if (!list.contains(row) && lessonDirectory.open) renderLessonDirectory();
          }
        });
        const play = document.createElement('button');
        play.type = 'button';
        play.textContent = '▷';
        play.setAttribute('aria-label', `Abrir vídeo: ${lesson.titulo}`);
        play.addEventListener('click', () => open.click());
        row.append(number, open, status, play);
        rows.append(row);
      }
      group.append(heading, rows);
      list.append(group);
    }
    $('#lesson-directory-status').textContent = list.children.length ? '' : 'Nenhuma aula encontrada.';
  };
  $('#shortcut-home').addEventListener('click', () => navigate(''));
  $('#shortcut-search').addEventListener('click', () => {
    if (!studentActive) return;
    const panel = $('#shortcut-panel');
    panel.hidden = !panel.hidden;
    $('#shortcut-search').setAttribute('aria-expanded', String(!panel.hidden));
    if (!panel.hidden) {
      renderShortcuts();
      $('#shortcut-input').focus();
    }
  });
  $('#shortcut-lessons').addEventListener('click', () => {
    if (!studentActive || !subject || topic !== null || category || lessonDirectory.open) return;
    $('#lesson-directory-subject').textContent = subjects[subject];
    $('#lesson-directory-search').value = '';
    renderLessonDirectory();
    lessonDirectory.showModal();
    $('#lesson-directory-search').focus();
  });
  $('#lesson-directory-search').addEventListener('input', renderLessonDirectory);
  $('#shortcut-input').addEventListener('input', renderShortcuts);
  shortcutToggle.addEventListener('click', () => {
    if (shortcutToggle.getAttribute('aria-expanded') === 'true') closeShortcuts();
    else setShortcutMenu(true);
  });
  shortcutCard.addEventListener('keydown', event => {
    if (event.key === 'Escape' && shortcutToggle.getAttribute('aria-expanded') === 'true') {
      closeShortcuts();
      shortcutToggle.focus();
    }
  });
  const navigate = (nextSubject, nextTopic = null, nextCategory = '', record = true, notification) => {
    if (!studentActive) return;
    if (nextSubject && nextSubject !== 'individual' && !subjectAllowed(nextSubject)) {
      nextSubject = '';
      nextTopic = null;
      nextCategory = '';
    }
    closeShortcuts();
    if (record) tour.stop();
    if (record) history.pushState({ portal: { subject: nextSubject, topic: nextTopic, category: nextCategory } }, '');
    stopLessons?.(); stopLessons = undefined;
    if (subject !== nextSubject) expandedTopic = undefined;
    subject = nextSubject;
    const hasTopics = catalogTopics.some(item => item.disciplina === subject) || library.items.some(item => item.audience !== 'individual' && item.subject === subject && item.topic);
    topic = subject && subject !== 'individual' && !hasTopics && nextTopic === null ? '' : nextTopic;
    if (nextTopic !== null && hasTopics) expandedTopic = nextTopic;
    if (nextTopic === null && hasTopics && !expandedTopic && studentId) {
      try {
        const lastLesson = localStorage.getItem(lastLessonKey(subject));
        const lastTopic = catalogTopics.find(row => row.disciplina === subject && row.aulas_portal.some(lesson => lesson.id === lastLesson));
        if (lastTopic) {
          expandedTopic = lastTopic.nome;
          expandedUnits.add(JSON.stringify([subject, lastTopic.unidade]));
        }
      } catch { /* The topic can still be opened manually. */ }
    }
    category = nextCategory; $('#material-search').value = '';
    render();
    if (category === 'videos') {
      const item = catalogTopics.find(item => item.disciplina === subject && item.nome === topic);
      const playbackKey = studentId && lastLessonKey(subject);
      stopLessons = renderLessonPanel({
        root: $('#library-lessons'), lessons: item?.aulas_portal || [], api,
        initialLesson: notification?.aula_id, commentId: notification?.comentario_id,
        onPlay: lessonId => {
          if (!playbackKey) return;
          try { localStorage.setItem(playbackKey, lessonId); } catch { /* Remembering playback is optional. */ }
        },
      });
    }
    if (!notification?.comentario_id) $('#library-title').focus();
  };
  const restoreNavigation = state => {
    const nextSubject = Object.hasOwn(subjects, state?.subject) ? state.subject : '';
    const nextTopic = typeof state?.topic === 'string' ? state.topic : null;
    const exists = nextTopic !== null && (
      catalogTopics.some(item => item.disciplina === nextSubject && item.nome === nextTopic) ||
      library.items.some(item => item.audience !== 'individual' && (item.subject || 'outros') === nextSubject && (item.topic || '') === nextTopic)
    );
    const category = Object.hasOwn(categories, state?.category) ? state.category : '';
    const hasVideos = catalogTopics.some(item => item.disciplina === nextSubject && item.nome === nextTopic && item.aulas_portal.length);
    navigate(nextSubject, exists ? nextTopic : null, (exists || nextTopic === '') && (category !== 'videos' || hasVideos) ? category : '', false);
  };
  const tour = mountStudentTour({
    root: studentView,
    document,
    restore: () => restoreNavigation(history.state?.portal),
    navigate: (discipline, name, section, lessonId) =>
      navigate(discipline, name, section, false, lessonId ? { aula_id: lessonId } : undefined),
    getTopics: () => catalogTopics,
  });
  globalThis.addEventListener('popstate', event => {
    tour.stop();
    restoreNavigation(event.state?.portal);
  });
  for (const id of Object.keys(subjects)) $('#subject-' + id).addEventListener('click', () => navigate(id));
  for (const id of ['lista', 'aula']) $('#category-' + id).addEventListener('click', () => navigate(subject, topic, id));
  $('#back-subjects').addEventListener('click', () => navigate(''));
  $('#back-categories').addEventListener('click', () => navigate(subject));
  $('#back-topic').addEventListener('click', () => {
    expandedTopic = topic;
    navigate(subject);
  });
  if (new URL(location.href).searchParams.get('senha') === 'atualizada') {
    history.replaceState(null, '', location.pathname);
    setLogoutPending(true);
    show('login');
    message('Senha salva. Entre com seu e-mail e a nova senha.');
  } else if (!logoutPending()) {
    authBusy = true;
    const savedNavigation = history.state?.portal || null;
    try {
      const access = await auth.refresh();
      if (access.status === 'expired') show('login');
      else await showAccess(access, { restore: savedNavigation });
    } finally {
      authBusy = false;
    }
  } else {
    show('login');
  }
} catch {
  show('login'); message('A área do aluno ainda não foi configurada. Volte mais tarde.');
  $('#login-form button').disabled = true;
  $('#recover-toggle').disabled = true;
}
