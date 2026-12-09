import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lessonProgressLabel } from '../../scripts/portal/catalog.mjs';
import { mountLessonComments } from '../../scripts/portal/comments.mjs';
import { Element, documentFixture } from './dom-fixture.mjs';

test('progresso conta marcação manual e reprodução uma única vez', () => {
  const lessons = [{ concluido: true, visto: true }, { visto: true }, { concluido: false }];
  assert.equal(lessonProgressLabel(lessons), '2 de 3 vídeos concluídos');
  lessons[0].visto = false;
  assert.equal(lessonProgressLabel(lessons), '2 de 3 vídeos concluídos');
  lessons[1].visto = false;
  assert.equal(lessonProgressLabel(lessons), '1 de 3 vídeos concluídos');
});

test('respostas encadeadas permanecem na conversa ao editar o próprio comentário', async () => {
  const root = new Element();
  const form = new Element();
  const input = new Element();
  const submit = new Element();
  const cancel = new Element();
  const list = new Element();
  const nodes = {
    form, '[data-comment-list]': list, '[data-comment-reply]': new Element(),
    '[role="status"]': new Element(), '[data-comment-cancel]': cancel, '[data-comment-title]': new Element(),
  };
  root.querySelector = selector => nodes[selector];
  form.querySelector = selector => selector === 'textarea' ? input : submit;
  const previous = globalThis.document;
  globalThis.document = {
    ...documentFixture,
    createElement: tag => Object.assign(documentFixture.createElement(tag), { isConnected: true }),
    querySelector: () => ({ content: { cloneNode: () => new Element() } }),
  };
  try {
    const requests = [];
    const api = {
      async listLessonComments() { return [{ id: 'q', proprio: true, autor_nome: 'Ana', texto: 'Dúvida' }]; },
      async editLessonComment(id, text) {
        requests.push(['edit', id, text]);
        return { texto: text, editado_em: '2026-12-08T12:00:00Z' };
      },
      async postLessonComment(...args) {
        requests.push(args);
        return { id: `a${requests.length}`, resposta_a: args[2], professor: true, autor_nome: 'Professor', texto: args[1] };
      },
    };
    const panel = mountLessonComments({ root, api });
    await panel.open({ id: 'v', titulo: 'Aula 1' });
    const content = () => list.children[0].children[1];
    const thread = () => content().children.find(node => node.tag === 'details');
    const replies = () => thread().children[1].children;
    assert.equal(list.children[0].children[0].textContent, 'A');
    assert.equal(content().children[1].children[1].children[0].className, 'comment-author');
    await content().children[1].children[0].fire('click');
    assert.equal(nodes['[data-comment-reply]'].textContent, 'Respondendo a Ana');
    input.value = ' Resposta ';
    await form.fire('submit');
    assert.deepEqual(requests, [['v', 'Resposta', 'q']]);
    assert.equal(thread().open, false);
    assert.deepEqual(replies()[0].children[1].children[1].children[1].children.slice(0, 2).map(node => node.textContent), ['Gabriel Piovesana', 'Professor']);
    for (const text of ['Complemento', 'Mais uma dúvida']) {
      thread().open = true;
      await replies().at(-1).children[1].children[1].children[0].fire('click');
      input.value = text;
      await form.fire('submit');
    }
    assert.deepEqual(requests.slice(1), [
      ['v', 'Complemento', 'a1'],
      ['v', 'Mais uma dúvida', 'a2'],
    ]);
    assert.equal(replies().length, 3);
    assert.equal(thread().children[0].textContent, '3 respostas');
    thread().open = true;
    const buttons = () => content().children[1].querySelectorAll('button');
    assert.equal(replies()[0].children[1].children[1].querySelectorAll('button').some(button => button.textContent === 'Editar'), false);
    await buttons().find(button => button.textContent === 'Editar').fire('click');
    const editor = content().children.find(node => node.tag === 'form');
    const [editInput, save, discard] = editor.children;
    editInput.value = 'Rascunho';
    await discard.fire('click');
    assert.equal(editor.hidden, true);
    assert.equal(requests.length, 3);
    await buttons().find(button => button.textContent === 'Editar').fire('click');
    assert.equal(editInput.value, 'Dúvida');
    editInput.value = ' Dúvida corrigida ';
    await editor.fire('submit');
    assert.deepEqual(requests.at(-1), ['edit', 'q', 'Dúvida corrigida']);
    assert.equal(save.disabled, false);
    assert.equal(editor.hidden, true);
    assert.equal(replies().length, 3);
    assert.equal(thread().open, true);
    assert.equal(content().children[0].children[0].children[0].children[0], 'Dúvida corrigida');
    assert.ok(content().children[1].children.some(node => node.textContent === 'Editado' && !node.hidden));
    panel.clear();
    assert.equal(root.hidden, true);
    assert.deepEqual(list.children, []);
  } finally {
    globalThis.document = previous;
  }
});
