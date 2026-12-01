import { filterMaterials } from './rules.mjs';
import { getClient } from './client.mjs';
import { createPortalApi } from './api.mjs';
import { createAuthController } from './auth.mjs';
import { createAlunoController } from './aluno.mjs';
import { mountProfessorPanel } from './professor.mjs';

const $ = selector => document.querySelector(selector);
const loginView = $('#login-view');
const studentView = $('#student-view');
const teacherView = $('#teacher-view');
const status = $('#portal-status');
const show = view => {
  loginView.hidden = view !== 'login';
  studentView.hidden = view !== 'student';
  teacherView.hidden = view !== 'teacher';
};
const message = text => { status.textContent = text; if (text) status.focus(); };

try {
  const client = await getClient();
  const api = createPortalApi(client);
  const auth = createAuthController({ client, getAccess: () => api.getAccess(),
    callbackUrl: new URL('conta.html', location.href).href });
  const library = createAlunoController({ api });
  const teacher = mountProfessorPanel({ root: teacherView, api, message });
  let busy = false;
  let authBusy = false;
  let subject = '';
  let category = '';
  let topic = null;
  const subjects = { matematica: 'Matemática', fisica: 'Física', outros: 'Outros materiais', individual: 'Enviados para mim' };
  const categories = { lista: 'Listas', aula: 'Materiais de aula' };
  const countLabel = count => `${count} ${count === 1 ? 'material' : 'materiais'}`;
  const resetNavigation = () => {
    subject = ''; topic = null; category = ''; $('#material-search').value = ''; $('#student-name').textContent = '';
  };
  const render = () => {
    const list = $('#material-list');
    list.replaceChildren();
    const individual = subject === 'individual';
    const personal = library.items.filter(item => item.audience === 'individual');
    const general = library.items.filter(item => item.audience !== 'individual');
    const disciplineFiles = filterMaterials(general, { subject });
    const topics = [...new Set(disciplineFiles.map(item => item.topic || ''))]
      .sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const inTopics = Boolean(subject && !individual && topic === null);
    const inFiles = individual || Boolean(category);
    const currentFiles = individual ? personal : disciplineFiles.filter(item => (item.topic || '') === topic);
    const topicLabel = topic || 'Sem tema';
    $('#subject-choices').hidden = Boolean(subject);
    $('#topic-choices').hidden = !inTopics;
    $('#category-choices').hidden = !subject || individual || inTopics || inFiles;
    $('#library-files').hidden = !inFiles;
    $('#library-breadcrumb').hidden = !subject;
    $('#breadcrumb-divider').hidden = individual;
    $('#back-categories').hidden = individual;
    $('#back-categories').textContent = category && topic ? topicLabel : subjects[subject] || '';
    $('#back-categories').disabled = inTopics || (!category && !topics.some(Boolean));
    const breadcrumb = $('#breadcrumb-category');
    breadcrumb.textContent = category ? ` / ${categories[category]}` : topic ? ` / ${topicLabel}` : '';
    breadcrumb.setAttribute('aria-current', breadcrumb.textContent ? 'page' : 'false');
    $('#back-categories').setAttribute('aria-current', $('#back-categories').disabled ? 'page' : 'false');
    $('#library-step').textContent = subject && !individual ? subjects[subject] : 'Sua biblioteca';
    $('#library-title').textContent = categories[category] || (topic ? topicLabel : subjects[subject]) || 'Seus materiais';
    $('#library-description').textContent = inTopics ? (topics.length ? 'Escolha um tema.' : 'Ainda não há materiais nesta disciplina.') : '';
    for (const id of ['matematica', 'fisica']) $('#count-' + id).textContent = countLabel(filterMaterials(general, { subject: id }).length);
    $('#count-individual').textContent = countLabel(personal.length);
    $('#subject-outros').hidden = !general.some(item => !item.subject);
    const topicChoices = $('#topic-choices');
    topicChoices.replaceChildren();
    if (inTopics) {
      for (const name of topics) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'student-card legacy-card';
        const label = document.createElement('strong'); label.textContent = name || 'Sem tema';
        const count = document.createElement('span'); count.textContent = countLabel(disciplineFiles.filter(item => (item.topic || '') === name).length);
        button.append(label, count);
        button.addEventListener('click', () => navigate(subject, name));
        topicChoices.append(button);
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
      const type = document.createElement('p'); type.textContent = item.type === 'lista' ? 'Lista' : 'Material de aula';
      const title = document.createElement('h3'); title.textContent = item.title;
      const date = document.createElement('p'); date.textContent = [item.date, individual ? item.topic : ''].filter(Boolean).join(' · ');
      const description = document.createElement('p'); description.textContent = item.description || '';
      const actions = document.createElement('div'); actions.className = 'actions';
      for (const [label, mode] of [['Abrir PDF', 'open'], ['Baixar PDF', 'download']]) {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = label;
        button.addEventListener('click', async () => {
          if (busy) return;
          busy = true; button.disabled = true; message('Preparando o PDF...');
          const result = await library.download(item.id, mode);
          if (result.status === 'cancelled') { button.disabled = false; busy = false; return; }
          if (result.status === 'inativo' || result.status === 'sem-acesso') {
            show('login'); render(); message('Seu acesso à biblioteca não está ativo. Fale com o professor.');
          } else if (result.status === 'popup-blocked') message('O navegador bloqueou a nova aba. Permita pop-ups e tente novamente.');
          else if (result.status !== 'ok') message('Não foi possível obter este PDF. Tente novamente.');
          else message('PDF preparado.');
          button.disabled = false; busy = false;
        });
        actions.append(button);
      }
      li.append(type, title, date, description, actions); list.append(li);
    }
  };
  const showAccess = async access => {
    library.clear(); resetNavigation();
    if (access.status === 'professor') { show('teacher'); await teacher.open(); return; }
    if (access.status !== 'aluno') {
      show('login');
      message(access.status === 'inativo' ? 'Seu acesso está desativado. Fale com o professor.' :
        access.status === 'sem-acesso' ? 'Esta conta não tem matrícula ativa. Fale com o professor.' :
        access.status === 'expired' ? 'Sua sessão terminou. Entre novamente.' : 'Não foi possível consultar o acesso. Tente novamente.');
      return;
    }
    const result = await library.refresh();
    if (result.status === 'cancelled') return;
    if (result.status !== 'aluno') return showAccess(result);
    $('#student-name').textContent = access.name || 'estudante';
    show('student'); render(); message(''); $('#student-title').focus();
  };
  $('#login-form').addEventListener('submit', async event => {
    event.preventDefault(); if (busy || authBusy) return;
    authBusy = true;
    busy = true; const button = $('#login-form button'); button.disabled = true; message('Verificando acesso...');
    const result = await auth.login($('#email').value.trim(), $('#password').value);
    $('#password').value = '';
    if (result.status === 'invalid') message('E-mail ou senha inválidos.');
    else await showAccess(result);
    button.disabled = false; busy = false; authBusy = false;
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
    library.clear(); resetNavigation(); teacher.clear(); show('login'); render();
    const result = await auth.logout();
    authBusy = false; $('#login-form button').disabled = false;
    $('#logout-retry').hidden = result.status === 'signed-out';
    message(result.status === 'signed-out' ? 'Você saiu da conta.' : 'Não foi possível sair. Tente sair novamente.');
  });
  $('#material-search').addEventListener('input', render);
  const navigate = (nextSubject, nextTopic = null, nextCategory = '') => {
    subject = nextSubject;
    const hasTopics = library.items.some(item => item.audience !== 'individual' && item.subject === subject && item.topic);
    topic = subject && subject !== 'individual' && !hasTopics && nextTopic === null ? '' : nextTopic;
    category = nextCategory; $('#material-search').value = '';
    render(); $('#library-title').focus();
  };
  for (const id of Object.keys(subjects)) $('#subject-' + id).addEventListener('click', () => navigate(id));
  for (const id of Object.keys(categories)) $('#category-' + id).addEventListener('click', () => navigate(subject, topic, id));
  $('#back-subjects').addEventListener('click', () => navigate(''));
  $('#back-categories').addEventListener('click', () => navigate(subject, category ? topic : null));
  show('login');
  if (new URL(location.href).searchParams.get('senha') === 'atualizada') {
    history.replaceState(null, '', location.pathname);
    message('Senha salva. Entre com seu e-mail e a nova senha.');
  }
} catch {
  show('login'); message('A área do aluno ainda não foi configurada. Volte mais tarde.');
  $('#login-form button').disabled = true;
  $('#recover-toggle').disabled = true;
}
