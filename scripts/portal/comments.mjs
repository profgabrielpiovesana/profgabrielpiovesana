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

  const card = (item, parent) => {
    const li = document.createElement('li');
    li.setAttribute('data-comment-id', item.id);
    li.tabIndex = -1;
    const author = document.createElement('strong');
    author.textContent = item.autor_nome;
    if (item.professor) author.className = 'comment-teacher';
    const body = document.createElement('p');
    body.textContent = item.texto;
    li.append(author);
    if (parent) {
      const target = document.createElement('small');
      target.textContent = ` · em resposta a ${parent.autor_nome}`;
      li.append(target);
    }
    li.append(body);
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Responder';
    button.addEventListener('click', () => { setReply(item); input.focus(); });
    li.append(button);
    return li;
  };
  const render = () => {
    list.replaceChildren();
    const replies = new Map();
    const byId = new Map(comments.map(item => [item.id, item]));
    for (const item of comments) {
      if (!item.resposta_a) continue;
      if (!replies.has(item.resposta_a)) replies.set(item.resposta_a, []);
      replies.get(item.resposta_a).push(item);
    }
    for (const item of comments) {
      if (item.resposta_a) continue;
      const li = card(item);
      li.className = 'portal-item';
      const pending = [...(replies.get(item.id) || [])].reverse();
      const descendants = [];
      while (pending.length) {
        const child = pending.pop();
        descendants.push(card(child, byId.get(child.resposta_a)));
        pending.push(...[...(replies.get(child.id) || [])].reverse());
      }
      if (descendants.length) {
        const thread = document.createElement('ul');
        thread.className = 'comment-replies';
        thread.append(...descendants.slice(0, 2));
        li.append(thread);
        if (descendants.length > 2) {
          const more = document.createElement('details');
          const summary = document.createElement('summary');
          const rest = document.createElement('ul');
          const count = descendants.length - 2;
          summary.textContent = count === 1 ? 'Mais 1 resposta' : `Mais ${count} respostas`;
          rest.className = 'comment-replies';
          rest.append(...descendants.slice(2));
          more.append(summary, rest);
          li.append(more);
        }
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
    async open(nextLesson, focus = false, commentId) {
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
        if (commentId) {
          const message = list.querySelector(`[data-comment-id="${CSS.escape(commentId)}"]`);
          const collapsed = message?.closest('details');
          if (collapsed) collapsed.open = true;
          (message || title).focus();
        }
      } catch {
        if (turn === revision) status.textContent = 'Não foi possível carregar os comentários.';
      }
    },
  };
}
