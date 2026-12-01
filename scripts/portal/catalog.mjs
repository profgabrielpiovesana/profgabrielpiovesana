import { getYouTubeId, playLesson } from './videos.mjs';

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
  let revision = 0;
  let busy = false;
  const button = form => form.querySelector('button[type="submit"]');

  const showUnits = () => {
    const choices = (units[subject.value] || []).map(name => new Option(name, name));
    $('#catalog-units').replaceChildren(...choices);
  };
  subject.addEventListener('change', () => { unit.value = ''; showUnits(); });

  const render = topics => {
    const selected = topic.value;
    topic.replaceChildren(new Option('Selecione um tema cadastrado', ''));
    const lessons = $('#catalog-lessons');
    lessons.replaceChildren();
    for (const row of topics) {
      const path = [subjects[row.disciplina], row.unidade, row.nome].join(' → ');
      topic.append(new Option(path, row.id));
      for (const lesson of row.aulas_portal) {
        const li = document.createElement('li');
        li.className = 'portal-item';
        const title = document.createElement('strong');
        title.textContent = lesson.titulo;
        const info = document.createElement('p');
        info.textContent = `${path} · ${lesson.publicado ? 'Liberada' : 'Rascunho'}`;
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.textContent = lesson.publicado ? 'Retirar do portal' : 'Liberar aula';
        toggle.addEventListener('click', () => run(async () => {
          await api.setLessonPublished(lesson.id, !lesson.publicado);
          return lesson.publicado ? 'Aula retirada.' : 'Aula liberada.';
        }));
        li.append(title, info, toggle);
        lessons.append(li);
      }
    }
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
    clear() {
      revision++;
      busy = false;
      $('#teacher-catalog').removeAttribute('aria-busy');
      topicForm.reset();
      lessonForm.reset();
      status.textContent = '';
      render([]);
      showUnits();
    },
  };
}

export function lessonProgressLabel(lessons) {
  const completed = lessons.filter(lesson => lesson.concluido).length;
  return `${completed} de ${lessons.length} vídeos concluídos`;
}

export function renderLessonPanel({ root, lessons, api }) {
  const bar = root.querySelector('progress');
  const summary = root.querySelector('#lesson-progress-label');
  const playlist = root.querySelector('#lesson-choices');
  const player = root.querySelector('#lesson-player');
  const status = root.querySelector('#lesson-status');
  const buttons = new Map();
  let stop;
  let current;
  const refresh = () => {
    bar.max = Math.max(1, lessons.length);
    bar.value = lessons.filter(lesson => lesson.concluido).length;
    summary.textContent = lessonProgressLabel(lessons);
    for (const lesson of lessons) {
      const button = buttons.get(lesson.id);
      button.textContent = lesson.titulo + (lesson.concluido ? ' · Concluído' : '');
      button.setAttribute('aria-pressed', String(current === lesson.id));
    }
  };
  playlist.replaceChildren();
  status.textContent = '';
  for (const lesson of lessons) {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn outline';
    button.addEventListener('click', () => {
      if (current === lesson.id) return;
      stop?.();
      current = lesson.id;
      status.textContent = '';
      refresh();
      stop = playLesson({
        container: player,
        lesson,
        save: (id, duration, ranges) => api.saveLessonProgress(id, duration, ranges),
        onProgress: done => {
          lesson.concluido = done;
          if (current === lesson.id) status.textContent = '';
          refresh();
        },
        onError: text => { status.textContent = text; },
      });
    });
    buttons.set(lesson.id, button);
    li.append(button);
    playlist.append(li);
  }
  refresh();
  return () => { current = null; stop?.(); };
}
