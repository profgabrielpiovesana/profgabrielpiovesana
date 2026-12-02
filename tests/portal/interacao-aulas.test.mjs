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

test('resposta é vinculada à mensagem selecionada e aparece na mesma conversa', async () => {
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
    querySelector: () => ({ content: { cloneNode: () => new Element() } }),
  };
  try {
    const requests = [];
    const api = {
      async listLessonComments() { return [{ id: 'q', autor_nome: 'Ana', texto: 'Dúvida' }]; },
      async postLessonComment(...args) {
        requests.push(args);
        return { id: 'a', resposta_a: 'q', professor: true, autor_nome: 'Professor', texto: args[1] };
      },
    };
    const panel = mountLessonComments({ root, api });
    await panel.open({ id: 'v', titulo: 'Aula 1' });
    await list.children[0].children[2].fire('click');
    assert.equal(nodes['[data-comment-reply]'].textContent, 'Respondendo a Ana');
    input.value = ' Resposta ';
    await form.fire('submit');
    assert.deepEqual(requests, [['v', 'Resposta', 'q']]);
    assert.equal(list.children[0].children[3].children[0].children[0].textContent, 'Professor');
    panel.clear();
    assert.equal(root.hidden, true);
    assert.deepEqual(list.children, []);
  } finally {
    globalThis.document = previous;
  }
});
