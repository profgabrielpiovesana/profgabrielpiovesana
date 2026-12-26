import { commentTable, renderCommentText } from './comment-format.mjs?v=38';
import { mathTools } from './comment-math.mjs?v=38';
import { prepareCommentImage } from './comment-image.mjs';

const authorName = item => item.professor ? 'Gabriel Piovesana' : item.autor_nome;

export function mountLessonComments({ root, api, moderate = false, onModerate = () => {} }) {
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
  const imageInput = root.querySelector('[data-comment-image]');
  const imageName = root.querySelector('[data-comment-image-name]');
  const imageNotice = root.querySelector('[data-comment-image-notice]');
  const label = root.querySelector('[data-comment-label]');
  if (label) {
    input.id = root.closest('#teacher-view') ? 'teacher-comment-message' : 'student-comment-message';
    label.htmlFor = input.id;
  }
  const showImageName = () => {
    const file = imageInput?.files[0];
    if (imageName) imageName.textContent = file?.name || '';
    if (imageNotice) imageNotice.hidden = !file;
  };
  imageInput?.addEventListener('change', showImageName);
  const grid = root.querySelector('[data-table-grid]');
  const preview = root.querySelector('[data-comment-preview]');
  const renderPreview = () => {
    if (!preview || !preview.closest('details').open) return;
    preview.replaceChildren();
    renderCommentText(preview, input.value);
  };
  preview?.closest('details').addEventListener('toggle', renderPreview);
  const tools = root.querySelector('.comment-tools');
  if (tools && preview) mathTools(tools, input, preview.closest('details'));
  input.addEventListener('input', () => {
    if (preview && input.value.includes('$')) preview.closest('details').open = true;
    renderPreview();
  });
  let uploaded;
  const insert = (value, start = input.selectionStart, end = input.selectionEnd) => {
    if (input.value.length - (end - start) + value.length > input.maxLength) {
      status.textContent = 'O comentário pode ter até 2.000 caracteres.';
      return;
    }
    input.setRangeText(value, start, end, 'end');
    renderPreview();
    input.focus();
  };
  if (grid) {
    for (const button of root.querySelectorAll('[data-format]')) {
      button.addEventListener('click', () => {
        const mark = button.getAttribute('data-format');
        const selection = input.value.slice(input.selectionStart, input.selectionEnd);
        if (mark === 'lista') insert('\n' + (selection || 'Item').split('\n').map(line => '- ' + line).join('\n') + '\n');
        else insert(mark + (selection || 'texto') + mark);
      });
    }
    const size = root.querySelector('[data-table-size]');
    const cells = [];
    const highlight = (rows, columns) => {
      size.textContent = `${rows} × ${columns}`;
      for (const cell of cells) cell.button.classList.toggle('selected', cell.row <= rows && cell.column <= columns);
    };
    for (let row = 1; row <= 8; row++) {
      for (let column = 1; column <= 8; column++) {
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('aria-label', `Tabela com ${row} linhas e ${column} colunas`);
        button.addEventListener('pointerenter', () => highlight(row, column));
        button.addEventListener('focus', () => highlight(row, column));
        button.addEventListener('click', () => {
          grid.closest('details').open = false;
          insert('\n' + commentTable(row, column) + '\n');
        });
        cells.push({ row, column, button });
        grid.append(button);
      }
    }
  }

  const setReply = comment => {
    reply = comment;
    replyLabel.textContent = comment ? `Respondendo a ${authorName(comment)}` : '';
    cancel.hidden = !comment;
    submit.textContent = comment ? 'Enviar resposta' : 'Comentar';
  };
  const cancelReply = () => { setReply(); input.focus(); };
  cancel.addEventListener('click', cancelReply);

  const card = (item, parent) => {
    const li = document.createElement('li');
    li.setAttribute('data-comment-id', item.id);
    li.className = 'comment-row';
    li.tabIndex = -1;
    const avatar = document.createElement('span');
    avatar.className = 'comment-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    const names = authorName(item).trim().split(/\s+/);
    avatar.textContent = ((names[0][0] || '?') + (names.length > 1 ? names.at(-1)[0] : '')).toLocaleUpperCase('pt-BR');
    if (item.foto) {
      const photo = document.createElement('img');
      photo.alt = '';
      photo.src = item.foto;
      photo.addEventListener('load', () => avatar.replaceChildren(photo));
    }
    li.append(avatar);
    const content = document.createElement('div');
    content.className = 'comment-content';
    li.append(content);
    const author = document.createElement('strong');
    author.className = 'comment-author';
    author.textContent = authorName(item);
    const body = document.createElement('div');
    body.className = 'comment-text';
    const message = document.createElement('div');
    body.append(message);
    const showText = () => {
      message.replaceChildren();
      renderCommentText(message, item.texto);
    };
    showText();
    if (item.imagem) {
      const image = document.createElement('img');
      image.alt = 'Imagem anexada ao comentário';
      image.hidden = true;
      body.append(image);
      void api.getCommentImage(item.imagem).then(url => {
        image.src = url;
        image.hidden = false;
      }).catch(() => {
        const failure = document.createElement('p');
        failure.textContent = 'Imagem indisponível. Reabra os comentários para tentar novamente.';
        body.append(failure);
      });
    }
    content.append(body);
    const footer = document.createElement('div');
    footer.className = 'comment-footer';
    content.append(footer);
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Responder';
    button.addEventListener('click', () => { setReply(item); input.focus(); });
    footer.append(button);
    if (moderate) {
      const hide = document.createElement('button');
      hide.type = 'button';
      hide.textContent = 'Ocultar';
      hide.addEventListener('click', async () => {
        const turn = revision;
        hide.disabled = true;
        try {
          await api.setCommentHidden(item.id, true);
          if (turn !== revision) return;
          item.oculto = true;
          if (reply) setReply();
          render();
          status.textContent = 'Comentário e respostas ocultados.';
          onModerate();
        } catch {
          if (turn === revision) status.textContent = 'Não foi possível ocultar o comentário.';
        } finally {
          hide.disabled = false;
        }
      });
      footer.append(hide);
    }
    const byline = document.createElement('span');
    byline.className = 'comment-byline';
    byline.append(author);
    if (item.professor) {
      const role = document.createElement('span');
      role.className = 'comment-teacher';
      role.textContent = 'Professor';
      byline.append(role);
    }
    if (parent) {
      const target = document.createElement('small');
      target.textContent = `Em resposta a ${authorName(parent)}`;
      byline.append(target);
    }
    footer.append(byline);
    const edited = document.createElement('small');
    edited.textContent = 'Editado';
    edited.hidden = !item.editado_em;
    footer.append(edited);
    if (item.proprio && !item.oculto) {
      const menu = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = 'Mais opções';
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.textContent = 'Editar';
      menu.append(summary, edit);
      footer.append(menu);

      const editor = document.createElement('form');
      editor.className = 'comment-edit-form';
      editor.hidden = true;
      const draft = document.createElement('textarea');
      draft.required = true;
      draft.maxLength = 2000;
      draft.rows = 4;
      draft.setAttribute('aria-label', 'Editar texto do comentário');
      const save = document.createElement('button');
      save.type = 'submit';
      save.textContent = 'Salvar';
      const discard = document.createElement('button');
      discard.type = 'button';
      discard.textContent = 'Cancelar';
      editor.append(draft, save, discard);
      content.append(editor);

      const closeEditor = () => {
        editor.hidden = true;
        message.hidden = false;
        if (summary.isConnected) summary.focus();
      };
      edit.addEventListener('click', () => {
        if (!editor.hidden) { draft.focus(); return; }
        menu.open = false;
        draft.value = item.texto;
        if (editor.ownerDocument && !editor.querySelector('.gp-math-picker')) {
          const tools = document.createElement('div');
          const live = document.createElement('details');
          live.className = 'comment-preview';
          live.innerHTML = '<summary>Prévia da mensagem</summary><div data-comment-preview></div>';
          live.open = true;
          draft.before(tools);
          draft.after(live);
          mathTools(tools,draft,live);
          draft.oninput = () => {
            const view = live.querySelector('div');
            view.replaceChildren();
            renderCommentText(view,draft.value);
          };
        }
        draft.oninput?.();
        editor.hidden = false;
        message.hidden = true;
        draft.focus();
      });
      discard.addEventListener('click', closeEditor);
      editor.addEventListener('submit', async event => {
        event.preventDefault();
        const text = draft.value.trim();
        if (save.disabled || !text || text.length > draft.maxLength) return;
        if (text === item.texto) { closeEditor(); return; }
        const turn = revision;
        draft.disabled = save.disabled = discard.disabled = true;
        try {
          const saved = await api.editLessonComment(item.id, text);
          if (turn !== revision) return;
          Object.assign(item, saved);
          if (li.isConnected) {
            showText();
            edited.hidden = !item.editado_em;
            closeEditor();
          } else {
            render();
          }
          status.textContent = 'Comentário atualizado.';
        } catch {
          if (turn === revision) status.textContent = 'Não foi possível salvar a edição. Tente novamente.';
        } finally {
          draft.disabled = save.disabled = discard.disabled = false;
        }
      });
    }
    return li;
  };
  const render = () => {
    const opened = new Set([...list.querySelectorAll('details[open][data-replies]')].map(el => el.getAttribute('data-replies')));
    list.replaceChildren();
    const replies = new Map();
    const byId = new Map(comments.map(item => [item.id, item]));
    for (const item of comments) {
      if (!item.resposta_a) continue;
      if (!replies.has(item.resposta_a)) replies.set(item.resposta_a, []);
      replies.get(item.resposta_a).push(item);
    }
    for (const item of comments) {
      if (item.resposta_a || item.oculto) continue;
      const li = card(item);
      const pending = [...(replies.get(item.id) || [])].reverse();
      const descendants = [];
      while (pending.length) {
        const child = pending.pop();
        if (child.oculto) continue;
        descendants.push(card(child, byId.get(child.resposta_a)));
        pending.push(...[...(replies.get(child.id) || [])].reverse());
      }
      if (descendants.length) {
        const more = document.createElement('details');
        more.className = 'comment-thread';
        more.setAttribute('data-replies', item.id);
        more.open = opened.has(item.id);
        const summary = document.createElement('summary');
        summary.textContent = descendants.length === 1 ? '1 resposta' : `${descendants.length} respostas`;
        const thread = document.createElement('ul');
        thread.className = 'comment-replies';
        thread.append(...descendants);
        more.append(summary, thread);
        li.children[1].append(more);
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
    if (imageInput) imageInput.value = '';
    showImageName();
    uploaded = undefined;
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
    const file = imageInput?.files[0];
    submit.disabled = true;
    try {
      const lessonId = lesson.id;
      const parentId = reply?.id || null;
      let image = uploaded?.file === file ? uploaded?.path : undefined;
      if (file && !image) {
        status.textContent = 'Preparando imagem…';
        let prepared;
        try { prepared = await prepareCommentImage(file); }
        catch (error) {
          if (turn === revision) status.textContent = error.message;
          return;
        }
        if (turn !== revision) return;
        image = await api.uploadCommentImage(lessonId, prepared);
      }
      if (turn !== revision) return;
      if (file) uploaded = { file, path: image };
      const args = [lessonId, text, parentId];
      if (image) args.push(image);
      const saved = await api.postLessonComment(...args);
      if (turn !== revision) return;
      comments.push(saved);
      input.value = '';
      if (imageInput) imageInput.value = '';
      showImageName();
      uploaded = undefined;
      renderPreview();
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
