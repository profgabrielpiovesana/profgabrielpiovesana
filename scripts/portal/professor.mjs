import { mountTurmas } from './turmas.mjs?v=37';
import { validatePdf, validDate } from './rules.mjs?v=20261215-pdfs';

const brazilianDate = iso => iso.split('-').reverse().join('/');
const isoDate = br => br.split('/').reverse().join('-');

export function createProfessorController(api) {
  let generation = 0;
  const state = { students: [], materials: [], busy: false };
  return {
    get students() { return state.students; },
    get materials() { return state.materials; },
    get busy() { return state.busy; },
    clear() { generation++; state.students = []; state.materials = []; state.busy = false; },
    async refresh() {
      const turn = ++generation;
      state.busy = true;
      try {
        const [students, materials] = await Promise.all([api.listStudents(), api.listTeacherMaterials()]);
        if (turn !== generation) return { status: 'cancelled' };
        state.students = students; state.materials = materials;
        return { status: 'ok' };
      } catch (error) {
        if (turn !== generation) return { status: 'cancelled' };
        return { status: 'error', error };
      } finally { if (turn === generation) state.busy = false; }
    },
  };
}

export function mountProfessorPanel({ root, api, message, onSnapshot }) {
  const $ = selector => root.querySelector(selector);
  const controller = createProfessorController(api);
  const clearCoverage = mountCoverage($('#coverage52'), api);
  const studentForm = $('#student-form');
  const materialForm = $('#teacher-material-form');
  let generation = 0;
  let busy = false;
  let selectedFiles = [];
  let catalogTopics = [];
  const dateInput = $('#teacher-material-date');
  const calendar = $('#material-calendar');
  const calendarButton = $('#open-material-calendar');
  calendarButton.hidden = !calendar.showPicker;
  calendarButton.addEventListener('click', () => calendar.showPicker());
  const setDate = iso => {
    calendar.value = iso;
    dateInput.value = brazilianDate(iso);
    dateInput.setCustomValidity('');
  };
  calendar.addEventListener('change', () => setDate(calendar.value));
  dateInput.addEventListener('input', () => {
    const digits = dateInput.value.replace(/\D/g, '').slice(0, 8);
    const formatted = digits.replace(/^(\d{2})(\d)/, '$1/$2').replace(/^(\d{2}\/\d{2})(\d)/, '$1/$2');
    if (dateInput.value !== formatted) dateInput.value = formatted;
    const iso = isoDate(formatted);
    calendar.value = validDate(iso) ? iso : '';
    dateInput.setCustomValidity(formatted && !calendar.value ? 'Informe uma data válida no formato DD/MM/AAAA.' : '');
  });
  const fileInput = $('#teacher-material-file');
  const announce = text => message(text);
  const audienceInput = $('#teacher-material-audience');
  const topicInput = $('#teacher-material-topic');
  const selectedRecipients = () => [...root.querySelectorAll('input[name="recipient"]:checked')].map(input => input.value);
  const turmas = api.turmas && $('#tur-form') && mountTurmas(root, api, () => controller.students, () => {
    const target = $('#tur-target').value;
    if ($('#editing-material-id').value) clearEdit();
    $('#tur-target').value = target;
    audienceInput.value = 'turma';
    root.querySelector('[data-teacher-page="teacher-pdfs"]').click();
    $('#teacher-upload-panel').open = true;
    renderDestination();
    $('#teacher-material-title').focus();
  }, () => renderDestination());
  const renderDestination = () => {
    const audience = audienceInput.value;
    const general = audience === 'geral';
    const subject = $('#teacher-material-subject').value;
    const type = $('#teacher-material-type').value === 'lista' ? 'Listas' : 'Materiais';
    const topic = topicInput.value.trim();
    const collective = audience === 'turma';
    if (turmas) {
      $('#tur-picker').hidden = !collective;
      $('#tur-target').required = collective;
      audienceInput.querySelector('[value="turma"]').hidden = Boolean($('#editing-material-id').value);
    }
    $('#teacher-recipients').hidden = !audience || general || collective;
    topicInput.required = general;
    $('#teacher-topic-optional').hidden = general;
    const ids = selectedRecipients();
    const names = controller.students.filter(student => ids.includes(student.user_id)).map(student => student.nome);
    const destination = $('#teacher-material-destination');
    if (collective) {
      const group = turmas.current();
      const list = turmas.recipients();
      destination.textContent = !group ? 'Escolha uma turma.' : list.length
        ? group.nome + ' · ' + list.length + ' destinatário(s) → Enviados pra mim · ' + list.map(s => s.nome).join(', ') +
          (list.length < group.alunos.length ? ' · Contas inativas excluídas.' : '')
        : 'Nenhum aluno ativo nesta turma.';
      return;
    }
    destination.textContent = general
      ? ['Todos os alunos ativos', ({ matematica: 'Matemática', fisica: 'Física' })[subject], topic, type].filter(Boolean).join(' → ')
      : audience && names.length
        ? `${names.join(', ')} → ${audience === 'legado' ? 'Biblioteca' : 'Enviados para mim'}`
        : audience ? 'Selecione os destinatários.' : 'Escolha quem vai receber este arquivo.';
  };
  const renderTopicOptions = () => {
    const subject = $('#teacher-material-subject').value;
    const names = [
      ...catalogTopics.filter(item => item.disciplina === subject).map(item => item.nome),
      ...controller.materials.filter(item => item.subject === subject && item.topic).map(item => item.topic),
    ];
    const previous = topicInput.value;
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Selecione um tema';
    topicInput.replaceChildren(placeholder);
    for (const name of [...new Set(names)].sort((a, b) => a.localeCompare(b, 'pt-BR'))) {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = name;
      topicInput.append(option);
    }
    topicInput.value = names.includes(previous) ? previous : '';
  };
  $('#teacher-material-subject').addEventListener('change', () => { renderTopicOptions(); renderDestination(); });
  materialForm.addEventListener('input', renderDestination);

  const renderFiles = () => {
    const list = $('#teacher-selected-files'); list.replaceChildren();
    const count = selectedFiles.length;
    $('#teacher-file-count').textContent = count === 0 ? 'Nenhum PDF selecionado'
      : count === 1 ? '1 PDF selecionado' : `${count} PDFs selecionados`;
    $('#teacher-file-drop').hidden = !!$('#editing-material-id').value;
    fileInput.required = !$('#editing-material-id').value && selectedFiles.length === 0;
    for (const file of selectedFiles) {
      const row = document.createElement('li'); row.className = 'portal-item';
      const name = document.createElement('span'); name.textContent = file.name;
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Remover';
      remove.setAttribute('aria-label', `Remover ${file.name}`); remove.disabled = busy;
      remove.addEventListener('click', () => {
        if (busy) return;
        selectedFiles = selectedFiles.filter(item => item !== file); renderFiles();
        announce(`Arquivo ${file.name} removido da seleção.`); fileInput.focus();
      });
      row.append(name, remove); list.append(row);
    }
  };
  const addFiles = files => {
    if (busy || fileInput.disabled) return;
    for (const file of files) {
      if (!selectedFiles.some(item => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified)) selectedFiles.push(file);
    }
    fileInput.value = ''; renderFiles();
  };
  fileInput.addEventListener('change', () => addFiles(fileInput.files));
  const dropTarget = $('#teacher-file-drop');
  dropTarget.addEventListener('dragover', event => event.preventDefault());
  dropTarget.addEventListener('drop', event => {
    event.preventDefault();
    addFiles(event.dataTransfer.files);
  });
  const clearEdit = () => {
    selectedFiles = [];
    materialForm.reset();
    setDate('');
    $('#editing-material-id').value = '';
    $('#teacher-material-file').required = true;
    $('#teacher-material-file').disabled = false;
    $('#cancel-material-edit').hidden = true;
    for (const box of root.querySelectorAll('input[name="recipient"]')) box.checked = false;
    materialForm.querySelector('[type="submit"]').textContent = 'Publicar material';
    audienceInput.value = ''; topicInput.value = '';
    renderFiles(); renderTopicOptions(); renderDestination();
  };
  const renderStudents = () => {
    const studentList = $('#teacher-students'); studentList.replaceChildren();
    const search = $('#teacher-student-search').value.trim().toLocaleLowerCase('pt-BR');
    const students = controller.students.filter(student => `${student.nome} ${student.email}`.toLocaleLowerCase('pt-BR').includes(search));
    const empty = $('#teacher-students-empty');
    empty.hidden = students.length > 0;
    empty.textContent = search ? 'Nenhum aluno encontrado.' : 'Nenhum aluno matriculado.';
    for (const student of students) {
      const li = document.createElement('li'); li.className = 'portal-item';
      const name = document.createElement('strong'); name.textContent = student.nome;
      const details = document.createElement('p'); details.textContent = `${student.email} · ${student.ativo ? 'Ativo' : 'Inativo'} · ${student.invitationStatus === 'pending' ? 'Convite pendente' : 'Conta confirmada'}`;
      const toggle = document.createElement('button'); toggle.type = 'button'; toggle.textContent = student.ativo ? 'Desativar' : 'Reativar';
      toggle.addEventListener('click', () => run(async () => { await api.setStudentActive(student.user_id, !student.ativo); return `Aluno ${student.ativo ? 'desativado' : 'reativado'}.`; }));
      const resend = document.createElement('button'); resend.type = 'button'; resend.textContent = 'Reenviar convite';
      resend.addEventListener('click', () => run(async () => { await api.resendInvite(student.user_id); return 'Convite reenviado.'; }));
      li.append(name, details, toggle);
      if (student.invitationStatus === 'pending') li.append(resend);
      const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Excluir aluno';
      remove.className = 'teacher-danger';
      remove.addEventListener('click', () => {
        if (busy || !globalThis.confirm(`Excluir definitivamente ${student.nome} (${student.email})? A conta de login, a matrícula e os acessos serão removidos. Os PDFs serão preservados. Esta ação não pode ser desfeita.`)) return;
        run(async () => { await api.deleteStudent(student.user_id); return 'Aluno e conta de login excluídos.'; });
      });
      const options = document.createElement('details');
      options.className = 'student-options';
      const summary = document.createElement('summary');
      summary.textContent = '⋯';
      summary.setAttribute('aria-label', `Mais opções de ${student.nome}`);
      options.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !options.open) return;
        event.preventDefault();
        options.open = false;
        summary.focus();
      });
      const access = document.createElement('details');
      const accessTitle = document.createElement('summary');
      accessTitle.textContent = 'Acessos individuais';
      const accessBody = document.createElement('div');
      access.append(accessTitle, accessBody);
      access.addEventListener('toggle', async () => {
        if (!access.open || accessBody.dataset.loading) return;
        accessBody.dataset.loading = 'true';
        accessBody.textContent = 'Carregando acessos…';
        const renderAccess = rows => {
          accessBody.replaceChildren();
          for (const [resource, label] of Object.entries({
            fisica: 'Física', matematica: 'Matemática', guia: 'Guia de estudos (em breve)', gerador: 'Gerador de listas',
          })) {
            const row = rows.find(item => item.recurso === resource);
            const form = document.createElement('form');
            const title = document.createElement('strong');
            title.textContent = label + (row ? (row.vigente ? ' · Liberado' : ' · Expirado') : ' · Sem liberação individual');
            const dateLabel = document.createElement('label');
            dateLabel.textContent = 'Validade (deixe em branco para liberar sem prazo)';
            const date = document.createElement('input');
            date.type = 'date';
            date.value = row?.ate ?? '';
            dateLabel.append(date);
            const modeLabel = document.createElement('label');
            modeLabel.textContent = 'Tipo de acesso ao gerador';
            const mode = document.createElement('select');
            mode.required = resource === 'gerador';
            for (const [value, text] of [
              ['', 'Selecione o tipo de acesso'], ['pago', 'Pago · 5 listas por dia'], ['cortesia', 'Cortesia · 3 listas por dia'],
            ]) {
              const option = document.createElement('option');
              option.value = value;
              option.textContent = text;
              mode.append(option);
            }
            mode.value = row?.modalidade ?? '';
            modeLabel.append(mode);
            const save = document.createElement('button');
            save.textContent = 'Salvar liberação';
            const revoke = document.createElement('button');
            revoke.type = 'button';
            revoke.textContent = 'Revogar liberação';
            const status = document.createElement('p');
            status.setAttribute('role', 'status');
            const change = async allow => {
              accessBody.querySelectorAll('button').forEach(button => { button.disabled = true; });
              try {
                renderAccess(await api.individualAccess(student.user_id, {resource, allow, until: allow ? date.value || null : null, mode: allow && resource === 'gerador' ? mode.value : null}));
                accessBody.querySelector('[role=status]').textContent = allow ? 'Liberação salva.' : 'Liberação revogada.';
              } catch (error) {
                status.textContent = error.message;
              } finally {
                accessBody.querySelectorAll('button').forEach(button => { button.disabled = false; });
              }
            };
            form.addEventListener('submit', event => { event.preventDefault(); void change(true); });
            revoke.addEventListener('click', () => void change(false));
            form.append(title);
            if (resource === 'gerador') form.append(modeLabel);
            form.append(dateLabel, save);
            if (row) form.append(revoke);
            form.append(status);
            accessBody.append(form);
          }
        };
        try {
          renderAccess(await api.individualAccess(student.user_id));
        } catch (error) {
          accessBody.textContent = error.message;
        } finally {
          delete accessBody.dataset.loading;
        }
      });
      options.append(summary, access, remove);
      li.append(options);
      studentList.append(li);
    }
  };
  $('#teacher-student-search').addEventListener('input', renderStudents);
  const render = () => {
    renderStudents();
    const selected = new Set([...root.querySelectorAll('input[name="recipient"]:checked')].map(box => box.value));
    const removed = [...selected].some(id => !controller.students.some(student => student.user_id === id && student.ativo));
    const recipients = $('#teacher-recipient-list'); recipients.replaceChildren();
    for (const student of controller.students.filter(item => item.ativo)) {
      const label = document.createElement('label');
      const checkbox = document.createElement('input'); checkbox.type = 'checkbox'; checkbox.name = 'recipient'; checkbox.value = student.user_id;
      checkbox.checked = selected.has(student.user_id);
      label.append(checkbox, document.createTextNode(`${student.nome} (${student.email})`)); recipients.append(label);
    }
    renderTopicOptions();
    renderDestination();
    const studentFilter = $('#teacher-filter-student');
    const previousFilter = studentFilter.value;
    studentFilter.replaceChildren();
    for (const [value, label] of [['', 'Todos os destinos'], ['geral', 'Todos os alunos'], ...controller.students.map(student => [student.user_id, student.nome])]) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      studentFilter.append(option);
    }
    studentFilter.value = previousFilter;
    renderMaterials();
    onSnapshot?.(controller.students, controller.materials);
    return removed;
  };
  const renderMaterials = () => {
    const materials = $('#teacher-materials');
    const search = $('#teacher-material-search').value.trim().toLocaleLowerCase('pt-BR');
    const recipient = $('#teacher-filter-student').value;
    const subject = $('#teacher-filter-subject').value;
    const type = $('#teacher-filter-type').value;
    const filtering = Boolean(search || recipient || subject || type);
    const matching = controller.materials.filter(material =>
      material.title.toLocaleLowerCase('pt-BR').includes(search) &&
      (!subject || material.subject === subject) &&
      (!type || material.type === type) &&
      (!recipient || (recipient === 'geral' ? material.audience === 'geral' : material.studentIds.includes(recipient))));
    const expanded = new Set(Array.from(materials.querySelectorAll('details[open][data-group]'), group => group.getAttribute('data-group')));
    materials.replaceChildren();
    const groups = new Map();
    const group = (parent, path, label) => {
      const key = JSON.stringify(path);
      if (groups.has(key)) return groups.get(key);
      const details = document.createElement('details');
      details.setAttribute('data-group', key);
      details.open = filtering || expanded.has(key);
      const title = document.createElement('summary');
      title.textContent = label;
      details.append(title);
      parent.append(details);
      groups.set(key, details);
      return details;
    };
    const lists = new Map();
    const listFor = (parent, path, material) => {
      const subject = material.subject || '';
      const key = JSON.stringify([...path, subject]);
      if (!lists.has(key)) {
        const label = ({ matematica: 'Matemática', fisica: 'Física' })[subject] || 'Sem disciplina';
        const details = group(parent, [...path, subject], label);
        const list = document.createElement('ul');
        list.className = 'portal-list';
        details.append(list);
        lists.set(key, list);
      }
      return lists.get(key);
    };
    const empty = $('#teacher-materials-empty');
    empty.hidden = matching.length > 0;
    empty.textContent = filtering ? 'Nenhum material corresponde aos filtros.' : 'Nenhum material cadastrado.';
    const materialCard = material => {
      const li = document.createElement('li'); li.className = 'portal-item';
      const title = document.createElement('strong'); title.textContent = material.title;
      const info = document.createElement('p'); info.textContent = `${({ matematica: 'Matemática', fisica: 'Física' })[material.subject] || 'Sem disciplina'} · ${material.type === 'lista' ? 'Lista' : 'Material de aula'} · ${brazilianDate(material.date)} · ${material.published ? 'Publicado' : 'Retirado'} · ${material.audience === 'geral' ? 'Todos os alunos ativos' : `${material.studentIds.length} destinatário(s)`}${material.topic ? ` · ${material.topic}` : ''}`;
      const edit = document.createElement('button'); edit.type = 'button'; edit.textContent = 'Editar';
      edit.addEventListener('click', () => {
        if (material.studentIds.some(id => !controller.students.some(student => student.user_id === id && student.ativo))) {
          announce('Reative todos os destinatários atuais antes de editar este material.');
          return;
        }
        $('#editing-material-id').value = material.id;
        $('#teacher-material-title').value = material.title;
        $('#teacher-material-type').value = material.type;
        $('#teacher-material-subject').value = material.subject || '';
        audienceInput.value = material.audience || 'legado';
        renderTopicOptions();
        topicInput.value = material.topic || '';
        setDate(material.date);
        $('#teacher-material-description').value = material.description;
        selectedFiles = []; fileInput.value = ''; renderFiles();
        $('#teacher-material-file').required = false;
        $('#teacher-material-file').disabled = true;
        $('#cancel-material-edit').hidden = false;
        materialForm.querySelector('[type="submit"]').textContent = 'Salvar alterações';
        for (const box of $('#teacher-recipient-list').querySelectorAll('input[name="recipient"]')) box.checked = material.studentIds.includes(box.value);
        renderDestination();
        $('#teacher-upload-panel').open = true;
        $('#teacher-material-title').focus();
      });
      const toggle = document.createElement('button'); toggle.type = 'button'; toggle.textContent = material.published ? 'Retirar publicação' : 'Republicar';
      toggle.addEventListener('click', () => run(async () => { await api.setMaterialPublished(material.id, !material.published); return material.published ? 'Material retirado.' : 'Material republicado.'; }));
      li.append(title, info, edit, toggle);
      return li;
    };
    const general = matching.filter(material => material.audience === 'geral');
    const personal = matching.filter(material => material.audience !== 'geral');
    if (general.length) {
      const parent = group(materials, ['geral'], 'Todos os alunos');
      for (const material of general) listFor(parent, ['geral'], material).append(materialCard(material));
    }
    if (personal.length) {
      const parent = group(materials, ['individual'], 'Por aluno');
      const students = new Map(controller.students.map(student => [student.user_id, student.nome]));
      for (const material of personal) {
        const recipients = new Set(material.studentIds.map(id => students.has(id) ? id : null));
        if (!recipients.size) recipients.add(null);
        for (const id of recipients) {
          if (recipient && id !== recipient) continue;
          const path = ['individual', id];
          const student = group(parent, path, students.get(id) || 'Sem destinatário identificado');
          listFor(student, path, material).append(materialCard(material));
        }
      }
    }
  };
  for (const id of ['#teacher-material-search', '#teacher-filter-student', '#teacher-filter-subject', '#teacher-filter-type']) {
    $(id).addEventListener('input', renderMaterials);
  }
  const run = async (action, resetMaterial = false) => {
    if (busy) return;
    busy = true; const turn = generation;
    root.setAttribute('aria-busy', 'true');
    for (const button of root.querySelectorAll('button:not([data-logout])')) button.disabled = true;
    fileInput.disabled = true;
    announce('Salvando...');
    try {
      const success = await action();
      if (turn !== generation) return;
      const refreshed = await controller.refresh();
      if (turn !== generation) return;
      if (refreshed.status !== 'ok') throw refreshed.error;
      if (resetMaterial && success) clearEdit();
      const removed = render();
      if (turmas && turn === generation) void turmas.load();
      announce(removed ? `${success} Um destinatário removido ou desativado foi removido da seleção.` : success);
    } catch (error) { if (turn === generation) announce(error?.message || 'Não foi possível concluir. Tente novamente.'); }
    finally {
      if (turn === generation) {
        busy = false; fileInput.disabled = !!$('#editing-material-id').value; root.removeAttribute('aria-busy');
        for (const button of root.querySelectorAll('button:not([data-logout])')) button.disabled = false;
      }
    }
  };
  studentForm.addEventListener('submit', event => {
    event.preventDefault();
    run(async () => { await api.inviteStudent({ name: $('#teacher-student-name').value, email: $('#teacher-student-email').value }); studentForm.reset(); return 'Convite enviado e matrícula salva.'; });
  });
  $('[data-student-action="complete"]').addEventListener('click', () => run(async () => {
    await api.completeEnrollment({ name: $('#teacher-student-name').value, email: $('#teacher-student-email').value }); studentForm.reset(); return 'Matrícula completada.';
  }));
  materialForm.addEventListener('submit', event => {
    event.preventDefault();
    run(async () => {
      const metadata = { title: $('#teacher-material-title').value, type: $('#teacher-material-type').value,
        subject: $('#teacher-material-subject').value,
        date: isoDate(dateInput.value), description: $('#teacher-material-description').value };
      const turma = audienceInput.value === 'turma' ? turmas.current() : null;
      if (audienceInput.value === 'turma' && (!turma || $('#editing-material-id').value)) throw Error('Confira a turma antes de publicar.');
      const roster = turma ? turmas.recipients() : [];
      const studentIds = turma ? roster.map(s => s.user_id) : audienceInput.value === 'geral' ? [] : selectedRecipients();
      metadata.audience = turma ? 'individual' : audienceInput.value;
      metadata.topic = topicInput.value;
      if (!metadata.audience) throw Error('Escolha quem vai receber os arquivos.');
      if (metadata.audience !== 'geral' && !studentIds.length) throw Error('Selecione os destinatários.');
      const notificationIds = metadata.audience === 'geral'
        ? controller.students.filter(student => student.ativo).map(student => student.user_id)
        : studentIds;
      const id = $('#editing-material-id').value;
      if (id) { await api.updateMaterial(id, { metadata, studentIds }); return 'Alterações salvas.'; }
      // Snapshot the batch; only confirmed successes leave the pending selection.
      const files = selectedFiles.length ? [...selectedFiles] : [...fileInput.files];
      if (!files.length) throw Error('Selecione pelo menos um PDF.');
      const turn = generation;
      for (const file of files) {
        if (turn !== generation) return '';
        const checked = await validatePdf(file);
        if (!checked.ok) throw Error(`${file.name}: ${Object.values(checked.errors).join(' ')}`);
      }
      if (turn !== generation) return '';
      if (turma && !confirm('Enviar ' + files.length + ' PDF(s) para ' + turma.nome + '?\n' + roster.map(s => s.nome + ' · ' + s.email).join('\n'))) return '';
      let published = 0;
      try {
        for (const file of files) {
          if (turn !== generation) return '';
          const title = files.length > 1 ? `${metadata.title} — ${file.name.replace(/\.pdf$/iu, '')}`.slice(0, 200) : metadata.title;
          await api.publishMaterial({ metadata: { ...metadata, title }, studentIds, file, turma });
          if (turn !== generation) return '';
          published++;
          selectedFiles = selectedFiles.filter(item => item !== file); renderFiles();
        }
      } catch (error) {
        if (turma && turn === generation) void turmas.load();
        throw Error(`${published} arquivo(s) publicado(s). ${error.message} Os arquivos restantes continuam selecionados.`);
      }
      let notice = '';
      if (published > 0 && notificationIds.length > 0 && typeof api.notifyMaterial === 'function') {
        try {
          const res = await api.notifyMaterial(notificationIds);
          if (res?.ok) notice = ' Alunos notificados por e-mail.';
        } catch {
          // notificação não bloqueia a publicação confirmada
        }
      }
      return `${published} arquivo(s) publicado(s).${notice}`;
    }, true);
  });
  $('#cancel-material-edit').addEventListener('click', () => { clearEdit(); render(); });
  return {
    setTopics(topics) { catalogTopics = topics; renderTopicOptions(); },
    async open() {
      const turn = ++generation;
      if (!onSnapshot) announce('Carregando painel...');
      const result = await controller.refresh();
      if (turn !== generation) return;
      if (result.status === 'ok') { render(); announce(''); if (turmas) void turmas.load(); }
      else {
        onSnapshot?.(null, null);
        announce(result.error?.message || 'Não foi possível carregar o painel.');
      }
    },
    clear() { generation++; clearCoverage(); if (turmas) turmas.clear(); controller.clear(); busy = false; root.removeAttribute('aria-busy'); for (const button of root.querySelectorAll('button:not([data-logout])')) button.disabled = false; clearEdit(); $('#teacher-students').replaceChildren(); $('#teacher-materials').replaceChildren(); $('#teacher-recipient-list').replaceChildren(); },
  };
}

export function mountCoverage(panel, api) {
  if (!panel) return () => {};
  const find = tag => panel.querySelector(tag);
  const search = find('input'), filter = find('select'), list = find('ul'), status = find('p');
  let rows = null, version = 0;
  const key = value => value.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim();
  function render() {
    if (!rows) return;
    const query = key(search.value);
    const matches = rows.filter(row => (!filter.value || String(row.video) === filter.value)
      && key([row.id,row.disciplina,row.tema].join(' ')).includes(query));
    const count = rows.filter(row => row.video).length;
    status.textContent = rows.length
      ? count + ' de ' + rows.length + ' com vídeo · ' + (rows.length-count) + ' sem vídeo · ' +
        (matches.length ? 'Exibindo ' + matches.length : 'Nenhuma questão encontrada')
      : 'Nenhuma questão ativa.';
    list.replaceChildren(...matches.map(row => {
      const li = document.createElement('li');
      const subject = row.disciplina === 'fisica' ? 'Física' : 'Matemática';
      li.textContent = [row.id,subject,row.tema,row.video ? 'Com vídeo' : 'Sem vídeo'].join(' · ');
      return li;
    }));
  }
  async function load() {
    const current = ++version;
    rows = null;
    list.replaceChildren();
    status.textContent = 'Consultando o catálogo…';
    try {
      const data = await api.coverage();
      if (version !== current) return;
      rows = data;
      render();
    } catch {
      if (version === current) status.textContent = 'Não foi possível consultar o catálogo. Tente atualizar.';
    }
  }
  panel.addEventListener('toggle', () => { if (panel.open) void load(); });
  find('button').onclick = load;
  search.oninput = filter.onchange = render;
  return () => {
    version++;
    rows = null;
    panel.open = false;
    search.value = filter.value = status.textContent = '';
    list.replaceChildren();
  };
}
