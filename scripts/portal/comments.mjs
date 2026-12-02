export function mountLessonComments({ root, api }) {
  root.replaceChildren(document.querySelector('#lesson-comments-template').content.cloneNode(true));
  const list = root.querySelector('[data-comment-list]');
  const form = root.querySelector('form');
  const input = form.querySelector('textarea');
  const submit = form.querySelector('[type="submit"]');
  const status = root.querySelector('[role="status"]');
  const replyLabel = root.querySelector('[data-comment-reply]');
  const cancel = root.querySelector('[data-comment-cancel]');
  let comments = [];
  let lesson;
  let reply;
  let revision = 0;

  const setReply = comment => {
    reply = comment;
    replyLabel.textContent = comment ? `Respondendo a ${comment.autor_nome}` : '';
    cancel.hidden = !comment;
    submit.textContent = comment ? 'Enviar resposta' : 'Comentar';
  };
  const cancelReply = () => { setReply(); input.focus(); };
  cancel.addEventListener('click', cancelReply);

  const card = item => {
    const li = document.createElement('li');
    const author = document.createElement('strong');
    author.textContent = item.autor_nome;
    if (item.professor) author.className = 'comment-teacher';
    const body = document.createElement('p');
    body.textContent = item.texto;
    li.append(author, body);
    return li;
  };
  const render = () => {
    list.replaceChildren();
    const replies = new Map();
    for (const item of comments) {
      if (!item.resposta_a) continue;
      if (!replies.has(item.resposta_a)) replies.set(item.resposta_a, []);
      replies.get(item.resposta_a).push(item);
    }
    for (const item of comments) {
      if (item.resposta_a) continue;
      const li = card(item);
      li.className = 'portal-item';
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Responder';
      button.addEventListener('click', () => { setReply(item); input.focus(); });
      li.append(button);
      const children = replies.get(item.id);
      if (children?.length) {
        const thread = document.createElement('ul');
        thread.className = 'comment-replies';
        thread.append(...children.map(card));
        li.append(thread);
      }
      list.append(li);
    }
  };
  const clear = () => {
    revision++;
    lesson = undefined;
    comments = [];
    setReply();
    input.value = '';
    submit.disabled = false;
    form.hidden = true;
    status.textContent = '';
    list.replaceChildren();
    root.hidden = true;
  };
  const submitComment = async event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!lesson || !text || submit.disabled) return;
    const turn = revision;
    submit.disabled = true;
    try {
      const saved = await api.postLessonComment(lesson.id, text, reply?.id || null);
      if (turn !== revision) return;
      comments.push(saved);
      input.value = '';
      setReply();
      render();
      status.textContent = 'Mensagem publicada.';
    } catch {
      if (turn === revision) status.textContent = 'Não foi possível publicar. Tente novamente.';
    } finally {
      if (turn === revision) submit.disabled = false;
    }
  };
  form.addEventListener('submit', submitComment);
  return {
    clear,
    dispose() {
      clear();
      form.removeEventListener('submit', submitComment);
      cancel.removeEventListener('click', cancelReply);
    },
    async open(nextLesson, focus = false) {
      clear();
      lesson = nextLesson;
      const turn = revision;
      root.hidden = false;
      const title = root.querySelector('[data-comment-title]');
      title.textContent = `Comentários · ${lesson.titulo}`;
      if (focus) title.focus();
      status.textContent = 'Carregando comentários…';
      try {
        const items = await api.listLessonComments(lesson.id);
        if (turn !== revision) return;
        comments = items;
        render();
        form.hidden = false;
        status.textContent = items.length ? '' : 'Ainda não há comentários nesta aula.';
      } catch {
        if (turn === revision) status.textContent = 'Não foi possível carregar os comentários.';
      }
    },
  };
}
