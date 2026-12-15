import { mountLessonComments } from './comments.mjs?v=20261208-editar-comentarios';
import { getYouTubeId, playLesson } from './videos.mjs?v=20261204-retomar';

const subjects = { fisica: 'Física', matematica: 'Matemática' };
const units = {
  fisica: ['Mecânica', 'Termodinâmica', 'Ondulatória', 'Óptica', 'Eletromagnetismo', 'Física moderna'],
  matematica: ['Álgebra', 'Geometria', 'Funções', 'Trigonometria', 'Estatística e probabilidade'],
};

export function mountCatalogEditor({ root, api, onTopics }) {
  const $ = selector => root.querySelector(selector);
  const status = $('#catalog-status');
  const topicForm = $('#catalog-topic-form');
  const lessonForm = $('#catalog-lesson-form');
  const subject = $('#catalog-subject');
  const unit = $('#catalog-unit');
  const topic = $('#catalog-lesson-topic');
  const moderation = $('#teacher-hidden-comments');
  const hiddenList = $('#teacher-hidden-list');
  const hiddenStatus = $('#teacher-hidden-status');
  let moderationRevision = 0;
  const refreshModeration = async () => {
    if (!moderation.open) return;
    const turn = ++moderationRevision;
    hiddenStatus.textContent = 'Carregando…';
    try {
      const hidden = await api.listHiddenComments();
      if (turn !== moderationRevision) return;
      hiddenStatus.textContent = hidden.length ? '' : 'Nenhum comentário oculto nas aulas publicadas.';
      hiddenList.replaceChildren();
      for (const item of hidden) {
        const row = document.createElement('li');
        row.className = 'portal-item';
        const title = document.createElement('strong');
        const lesson = currentTopics.flatMap(topic => topic.aulas_portal).find(lesson => lesson.id === item.aula_id);
        title.textContent = `${item.autor_nome} · ${lesson?.titulo || 'Videoaula'}`;
        const text = document.createElement('p');
        text.textContent = item.texto;
        const restore = document.createElement('button');
        restore.type = 'button';
        restore.textContent = 'Restaurar';
        restore.addEventListener('click', async () => {
          restore.disabled = true;
          try {
            await api.setCommentHidden(item.id, false);
            if (turn !== moderationRevision) return;
            if (commentingOn === item.aula_id && lesson) await comments.open(lesson);
            await refreshModeration();
          } catch {
            if (turn === moderationRevision) hiddenStatus.textContent = 'Não foi possível restaurar o comentário.';
          } finally { restore.disabled = false; }
        });
        row.append(title, text, restore);
        hiddenList.append(row);
      }
    } catch {
      if (turn === moderationRevision) hiddenStatus.textContent = 'Não foi possível carregar os comentários ocultos.';
    }
  };
  moderation.addEventListener('toggle', refreshModeration);
  const comments = mountLessonComments({ root: $('[data-lesson-comments]'), api, moderate: true, onModerate: refreshModeration });
  let commentingOn;
  let currentTopics = [];
  const orderSubject = $('#catalog-order-subject');
  const orderList = $('#catalog-order-list');
  let available = [];
  let revision = 0;
  let busy = false;
  const button = form => form.querySelector('button[type="submit"]');

  const showUnits = () => {
    const choices = (units[subject.value] || []).map(name => new Option(name, name));
    $('#catalog-units').replaceChildren(...choices);
  };
  subject.addEventListener('change', () => { unit.value = ''; showUnits(); });

  const addMoveButtons = (row, items, index, label, save) => {
    for (const [offset, text] of [[-1, 'Subir'], [1, 'Descer']]) {
      const target = index + offset;
      const move = document.createElement('button');
      move.type = 'button';
      move.textContent = text;
      move.setAttribute('aria-label', `${text} ${label}`);
      move.disabled = target < 0 || target >= items.length;
      move.addEventListener('click', () => run(async () => {
        const reordered = [...items];
        [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
        await save(reordered);
        return 'Ordem atualizada para todos os alunos.';
      }));
      row.append(move);
    }
  };
  const renderOrder = () => {
    const discipline = orderSubject.value;
    const groups = new Map();
    for (const item of available.filter(row => row.disciplina === discipline)) {
      if (!groups.has(item.unidade)) groups.set(item.unidade, []);
      groups.get(item.unidade).push(item);
    }
    const units = [...groups.entries()];
    const saveUnits = items => api.reorderCatalog(items.flatMap(([, rows]) => rows.map(row => row.id)), { subject: discipline });
    orderList.replaceChildren();
    units.forEach(([name, themes], unitIndex) => {
      const row = document.createElement('li');
      row.className = 'portal-item';
      const title = document.createElement('strong');
      title.textContent = name;
      row.append(title);
      addMoveButtons(row, units, unitIndex, name, saveUnits);
      const topicList = document.createElement('ul');
      themes.forEach((theme, topicIndex) => {
        const subrow = document.createElement('li');
        const title = document.createElement('span');
        title.textContent = theme.nome;
        subrow.append(title);
        addMoveButtons(subrow, themes, topicIndex, theme.nome, reordered =>
          saveUnits(units.map((entry, index) => index === unitIndex ? [name, reordered] : entry)));
        topicList.append(subrow);
      });
      row.append(topicList);
      orderList.append(row);
    });
    $('#catalog-order-empty').hidden = units.length > 0;
  };
  orderSubject.addEventListener('change', renderOrder);

  const lessonEditor = lesson => {
    const edit = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Editar título e link';
    const form = document.createElement('form');
    const label = document.createElement('label');
    label.textContent = 'Nome da aula';
    const input = document.createElement('input');
    input.required = true;
    input.maxLength = 160;
    input.value = lesson.titulo;
    label.append(input);
    const videoLabel = document.createElement('label');
    videoLabel.textContent = 'Link do vídeo no YouTube';
    const video = document.createElement('input');
    video.required = true;
    video.inputMode = 'url';
    video.value = `https://youtu.be/${lesson.youtube_id}`;
    videoLabel.append(video);
    const save = document.createElement('button');
    save.type = 'submit';
    save.textContent = 'Salvar alterações';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancelar';
    cancel.addEventListener('click', () => {
      input.value = lesson.titulo;
      video.value = `https://youtu.be/${lesson.youtube_id}`;
      edit.open = false;
      summary.focus();
    });
    edit.addEventListener('toggle', () => { if (edit.open) input.focus(); });
    form.addEventListener('submit', event => {
      event.preventDefault();
      const title = input.value.trim();
      if (!title) {
        input.focus();
        status.textContent = 'Informe o nome da aula.';
        return;
      }
      const youtube_id = getYouTubeId(video.value);
      if (!youtube_id) {
        video.focus();
        status.textContent = 'Cole um link válido de vídeo do YouTube.';
        return;
      }
      const changes = {};
      if (title !== lesson.titulo) changes.titulo = title;
      if (youtube_id !== lesson.youtube_id) changes.youtube_id = youtube_id;
      if (!Object.keys(changes).length) {
        edit.open = false;
        status.textContent = 'Nenhuma alteração.';
        return;
      }
      void run(async () => {
        await api.updateLesson(lesson.id, changes);
        return 'Aula atualizada.';
      });
    });
    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.append(save, cancel);
    form.append(label, videoLabel, actions);
    edit.append(summary, form);
    return edit;
  };
  const render = topics => {
    currentTopics = topics;
    available = topics;
    if (commentingOn && !topics.some(row => row.aulas_portal.some(lesson => lesson.id === commentingOn && lesson.publicado))) {
      commentingOn = undefined;
      comments.clear();
    }
    renderOrder();
    const selected = topic.value;
    topic.replaceChildren(new Option('Selecione um tema cadastrado', ''));
    const lessons = $('#catalog-lessons');
    const openGroups = new Set(Array.from(lessons.querySelectorAll('details[open][data-group]'), group => group.getAttribute('data-group')));
    lessons.replaceChildren();
    const groups = new Map();
    const group = (parent, key, label) => {
      if (groups.has(key)) return groups.get(key);
      const details = document.createElement('details');
      details.setAttribute('data-group', key);
      details.open = openGroups.has(key);
      const summary = document.createElement('summary');
      summary.textContent = label;
      details.append(summary);
      parent.append(details);
      groups.set(key, details);
      return details;
    };
    for (const row of topics) {
      const path = [subjects[row.disciplina], row.unidade, row.nome].join(' → ');
      topic.append(new Option(path, row.id));
      if (!row.aulas_portal.length) continue;
      const discipline = group(lessons, row.disciplina, subjects[row.disciplina]);
      const unit = group(discipline, JSON.stringify([row.disciplina, row.unidade]), row.unidade);
      const topicGroup = group(unit, row.id, row.nome);
      const topicLessons = document.createElement('ul');
      topicLessons.className = 'portal-list';
      topicGroup.append(topicLessons);
      for (const [index, lesson] of row.aulas_portal.entries()) {
        const li = document.createElement('li');
        li.className = 'portal-item';
        const title = document.createElement('strong');
        title.textContent = lesson.titulo;
        const info = document.createElement('p');
        info.textContent = lesson.publicado ? 'Liberada' : 'Rascunho';
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.textContent = lesson.publicado ? 'Retirar do portal' : 'Liberar aula';
        toggle.addEventListener('click', () => run(async () => {
          await api.setLessonPublished(lesson.id, !lesson.publicado);
          return lesson.publicado ? 'Aula retirada.' : 'Aula liberada.';
        }));
        li.append(title, info, toggle);
        if (lesson.publicado) {
          const discuss = document.createElement('button');
          discuss.type = 'button';
          discuss.textContent = 'Comentários';
          discuss.setAttribute('aria-label', `Comentários de ${lesson.titulo}`);
          discuss.addEventListener('click', () => {
            commentingOn = lesson.id;
            void comments.open(lesson, true);
          });
          li.append(discuss);
        }
        addMoveButtons(li, row.aulas_portal, index, lesson.titulo, reordered =>
          api.reorderCatalog(reordered.map(item => item.id), { topic: row.id }));
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = 'Excluir aula';
        remove.setAttribute('aria-label', `Excluir aula ${lesson.titulo}`);
        remove.addEventListener('click', () => {
          if (busy || !globalThis.confirm(`Excluir “${lesson.titulo}” do portal? Os comentários e o progresso dessa aula serão apagados. O vídeo continuará no YouTube.`)) return;
          void run(async () => {
            await api.deleteLesson(lesson.id);
            return 'Aula excluída do portal.';
          });
        });
        li.append(remove, lessonEditor(lesson));
        topicLessons.append(li);
      }
    }
    if (!groups.size) lessons.textContent = 'Nenhuma videoaula cadastrada.';
    topic.value = topics.some(row => row.id === selected) ? selected : '';
    button(lessonForm).disabled = topics.length === 0;
    onTopics(topics);
  };

  const refresh = async turn => {
    const topics = await api.listTopics();
    if (turn === revision) render(topics);
  };
  const run = async task => {
    if (busy) return;
    const turn = revision;
    busy = true;
    $('#teacher-catalog').setAttribute('aria-busy', 'true');
    status.textContent = 'Salvando…';
    try {
      const result = await task();
      if (turn !== revision) return;
      status.textContent = result;
      try {
        await refresh(turn);
      } catch {
        if (turn === revision) status.textContent = `${result} Reabra o painel para atualizar a lista.`;
      }
    } catch (error) {
      if (turn === revision) status.textContent = error.message;
    } finally {
      if (turn === revision) {
        busy = false;
        $('#teacher-catalog').removeAttribute('aria-busy');
      }
    }
  };
  topicForm.addEventListener('submit', event => {
    event.preventDefault();
    const nome = $('#catalog-topic-name').value.trim();
    const unidade = unit.value.trim();
    const disciplina = subject.value;
    if (!nome || !unidade || !disciplina) {
      status.textContent = 'Preencha a disciplina, a unidade e o tema.';
      return;
    }
    const turn = revision;
    void run(async () => {
      await api.createTopic({ nome, unidade, disciplina });
      if (turn === revision) $('#catalog-topic-name').value = '';
      return 'Tema cadastrado.';
    });
  });
  lessonForm.addEventListener('submit', event => {
    event.preventDefault();
    const titulo = $('#catalog-lesson-title').value.trim();
    const youtube_id = getYouTubeId($('#catalog-youtube').value);
    const tema_id = topic.value;
    if (!titulo || !youtube_id || !tema_id) {
      status.textContent = 'Selecione um tema, informe o nome da aula e cole o link de um vídeo do YouTube.';
      return;
    }
    const existing = currentTopics.find(row => row.id === tema_id)?.aulas_portal.find(lesson => lesson.youtube_id === youtube_id);
    if (existing) {
      status.textContent = `Este vídeo já está no tema como “${existing.titulo}” (${existing.publicado ? 'publicado' : 'rascunho'}). Confira o link ou edite a aula existente.`;
      return;
    }
    const turn = revision;
    void run(async () => {
      await api.createLesson({ titulo, youtube_id, tema_id });
      if (turn === revision) {
        $('#catalog-lesson-title').value = '';
        $('#catalog-youtube').value = '';
      }
      return 'Aula cadastrada como rascunho.';
    });
  });
  return {
    async open() {
      const turn = ++revision;
      try {
        await refresh(turn);
      } catch {
        if (turn === revision) status.textContent = 'Não foi possível carregar os temas e as aulas.';
      }
    },
    async openComment(lessonId, commentId) {
      let lesson = currentTopics.flatMap(topic => topic.aulas_portal).find(item => item.id === lessonId && item.publicado);
      if (!lesson) {
        const turn = revision;
        await refresh(turn);
        if (turn !== revision) throw new Error('Sessão encerrada');
        lesson = currentTopics.flatMap(topic => topic.aulas_portal).find(item => item.id === lessonId && item.publicado);
      }
      if (!lesson) throw new Error('Aula indisponível');
      commentingOn = lessonId;
      await comments.open(lesson, true, commentId);
    },
    clear() {
      moderationRevision++;
      moderation.open = false;
      hiddenList.replaceChildren();
      hiddenStatus.textContent = '';
      revision++;
      busy = false;
      $('#teacher-catalog').removeAttribute('aria-busy');
      topicForm.reset();
      lessonForm.reset();
      commentingOn = undefined;
      comments.clear();
      status.textContent = '';
      render([]);
      showUnits();
    },
  };
}

const lessonDone = lesson => lesson.concluido || lesson.visto;

export function lessonProgressLabel(lessons) {
  const completed = lessons.filter(lessonDone).length;
  return `${completed} de ${lessons.length} vídeos concluídos`;
}

export function renderLessonPanel({ root, lessons, api, initialLesson, commentId, onPlay }) {
  const bar = root.querySelector('progress');
  const summary = root.querySelector('#lesson-progress-label');
  const playlist = root.querySelector('#lesson-choices');
  const playlistToggle = root.querySelector('#lesson-playlist-toggle');
  playlistToggle.setAttribute('aria-expanded', 'false');
  const togglePlaylist = () => playlistToggle.setAttribute('aria-expanded', String(playlistToggle.getAttribute('aria-expanded') !== 'true'));
  playlistToggle.addEventListener('click', togglePlaylist);
  const player = root.querySelector('#lesson-player');
  const status = root.querySelector('#lesson-status');
  const buttons = new Map();
  const seenButton = root.querySelector('#lesson-seen');
  const controls = root.querySelector('#lesson-controls');
  const previous = root.querySelector('#lesson-prev');
  const next = root.querySelector('#lesson-next');
  const seenStatus = root.querySelector('#lesson-seen-status');
  const comments = mountLessonComments({ root: root.querySelector('[data-lesson-comments]'), api });
  const pending = new Set();
  let active = true;
  let stop;
  let current;
  const currentIndex = () => lessons.findIndex(item => item.id === current);
  const move = offset => {
    const target = lessons[currentIndex() + offset];
    if (!target) return;
    const button = buttons.get(target.id);
    button.click();
    if (button.getClientRects().length) {
      button.scrollIntoView({ block: 'nearest' });
      button.focus({ preventScroll: true });
    }
  };
  const goPrevious = () => move(-1);
  const goNext = () => move(1);
  previous.addEventListener('click', goPrevious);
  next.addEventListener('click', goNext);
  const updateSeenButton = () => {
    const index = currentIndex();
    const lesson = lessons[index];
    controls.hidden = !lesson;
    seenButton.hidden = !lesson;
    if (!lesson) return;
    previous.disabled = index === 0;
    next.disabled = index === lessons.length - 1;
    seenButton.setAttribute('data-completed', String(lessonDone(lesson)));
    seenButton.textContent = lesson.visto ? 'Desfazer marcação' :
      lesson.concluido ? 'Concluído por reprodução' : 'Marcar como visto';
    seenButton.disabled = pending.has(lesson.id) || Boolean(lesson.concluido && !lesson.visto);
  };
  const toggleSeen = async () => {
    const lesson = lessons.find(item => item.id === current);
    if (!lesson || seenButton.disabled) return;
    const seen = !lesson.visto;
    pending.add(lesson.id);
    updateSeenButton();
    try {
      await api.setLessonSeen(lesson.id, seen);
      lesson.visto = seen;
      if (active && current === lesson.id) seenStatus.textContent = seen ? 'Aula marcada como vista.' : 'Marcação manual desfeita.';
    } catch {
      if (active && current === lesson.id) seenStatus.textContent = 'Não foi possível salvar a marcação. Tente novamente.';
    } finally {
      pending.delete(lesson.id);
      if (active) refresh();
    }
  };
  seenButton.addEventListener('click', toggleSeen);
  const refresh = () => {
    bar.max = Math.max(1, lessons.length);
    bar.value = lessons.filter(lessonDone).length;
    summary.textContent = lessonProgressLabel(lessons);
    updateSeenButton();
    for (const lesson of lessons) {
      const button = buttons.get(lesson.id);
      const done = lessonDone(lesson);
      button.setAttribute('aria-label', lesson.titulo + (done ? ' · Concluído' : ''));
      button.setAttribute('data-completed', String(done));
      button.lastElementChild.hidden = !done;
      button.setAttribute('aria-pressed', String(current === lesson.id));
    }
  };
  playlist.replaceChildren();
  status.textContent = '';
  seenStatus.textContent = '';
  for (const lesson of lessons) {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn outline';
    const title = document.createElement('span');
    title.textContent = lesson.titulo;
    const check = document.createElement('span');
    check.className = 'lesson-check';
    check.setAttribute('aria-hidden', 'true');
    check.textContent = '✓';
    button.append(title, check);
    button.addEventListener('click', () => {
      if (current === lesson.id) return;
      stop?.();
      current = lesson.id;
      status.textContent = '';
      seenStatus.textContent = '';
      void comments.open(lesson, lesson.id === initialLesson, lesson.id === initialLesson ? commentId : undefined);
      refresh();
      stop = playLesson({
        container: player,
        lesson,
        onPlay,
        save: (id, duration, ranges) => api.saveLessonProgress(id, duration, ranges),
        onProgress: done => {
          lesson.concluido = done;
          if (active && current === lesson.id) status.textContent = '';
          if (active) refresh();
        },
        onError: text => { status.textContent = text; },
      });
    });
    buttons.set(lesson.id, button);
    li.append(button);
    playlist.append(li);
  }
  refresh();
  if (initialLesson) buttons.get(initialLesson)?.click();
  const sidebar = root.querySelector('.lesson-sidebar');
  if (sidebar) sidebar.scrollTop = 0;
  return () => {
    active = false;
    current = null;
    seenButton.removeEventListener('click', toggleSeen);
    previous.removeEventListener('click', goPrevious);
    next.removeEventListener('click', goNext);
    playlistToggle.removeEventListener('click', togglePlaylist);
    comments.dispose();
    stop?.();
  };
}
