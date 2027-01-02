import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountProfessorPanel } from '../../scripts/portal/professor.mjs';
import { Element, documentFixture } from './dom-fixture.mjs';
globalThis.document = documentFixture;
function fixture() {
  const nodes = new Map(); const $ = key => { if (!nodes.has(key)) nodes.set(key, new Element()); return nodes.get(key); };
  const root = new Element(); root.querySelector = $;
  $("#coverage52").querySelector = tag => $("coverage52-" + tag);
  root.querySelectorAll = selector => selector.includes('recipient') ? $('#teacher-recipient-list').querySelectorAll(selector) : [];
  $('#teacher-material-audience').value = 'individual';
  const submit = new Element(); submit.type = 'submit'; $('#teacher-material-form').append(submit);
  $('#teacher-material-form').fields = ['title','description','file','date','type','subject'].map(key => $(`#teacher-material-${key}`));
  let students = [{ user_id: 'a', nome: 'Ana', email: 'a@b.c', ativo: true, invitationStatus: 'pending' }], failure = false, finish;
  const material = { id: 'm', title: 'Saved', subject: 'fisica', type: 'aula', date: '2026-10-24', description: '', published: true, studentIds: ['a'] };
  const api = { listStudents: async () => { if (failure) throw Error('refresh failed'); return students; }, listTeacherMaterials: async () => [material],
    inviteStudent: async () => {}, completeEnrollment: async () => {}, resendInvite: async () => {}, setMaterialPublished: async () => {},
    setStudentActive: async () => { students = students.map(s => ({ ...s, ativo: false })); }, publishMaterial: async () => {}, updateMaterial: async () => {},
    notifyMaterial: async () => ({ ok: true, enviados: 1 }) };
  const messages = [];
  const panel = mountProfessorPanel({ root, api, message: text => messages.push(text) });
  return { $, panel, api, messages, failRefresh: () => { failure = true; }, defer: () => { api.resendInvite = () => new Promise(resolve => { finish = resolve; }); return () => finish(); } };
}
const settle = () => new Promise(resolve => setImmediate(resolve));
const firstMaterial = $ => $('#teacher-materials').querySelectorAll('*').find(node => node.tag === 'li');
test('agrupa material individual por aluno e disciplina', async () => {
  const { $, panel } = fixture();
  await panel.open();
  const [audience] = $('#teacher-materials').children;
  const [audienceTitle, student] = audience.children;
  const [studentTitle, subject] = student.children;
  assert.deepEqual([audienceTitle.textContent, studentTitle.textContent, subject.children[0].textContent], ['Por aluno', 'Ana', 'Física']);
  assert.equal(firstMaterial($).children[0].textContent, 'Saved');
  assert.equal(audience.open, false);
  $('#teacher-material-search').value = 'save';
  await $('#teacher-material-search').fire('input');
  assert.equal($('#teacher-materials').children[0].open, true);
  $('#teacher-filter-subject').value = 'matematica';
  await $('#teacher-filter-subject').fire('input');
  assert.equal(firstMaterial($), undefined);
  assert.equal($('#teacher-materials-empty').hidden, false);
});
for (const action of ['invite', 'complete', 'resend', 'publication']) test(`${action} preserves unsaved material and file and selected recipients`, async () => {
  const { $, panel } = fixture(); await panel.open();
  $('#teacher-material-title').value = 'Draft'; const file = { name: 'draft.pdf' }; $('#teacher-material-file').files = [file];
  $('#teacher-recipient-list').querySelectorAll('input[name="recipient"]')[0].checked = true;
  if (action === 'invite') await $('#student-form').fire('submit');
  if (action === 'complete') await $('[data-student-action="complete"]').fire('click');
  if (action === 'resend') await $('#teacher-students').children[0].children[3].fire('click');
  if (action === 'publication') await firstMaterial($).children[3].fire('click');
  await settle(); assert.equal($('#teacher-material-title').value, 'Draft');
  assert.equal($('#teacher-material-file').files[0], file);
  assert.equal($('#teacher-recipient-list').querySelectorAll('input[name="recipient"]')[0].checked, true);
});
test('deactivation preserves editing draft, removes inactive selection and announces reconciliation', async () => {
  const { $, panel, messages } = fixture(); await panel.open();
  await firstMaterial($).children[2].fire('click'); $('#teacher-material-title').value = 'Edited draft';
  await $('#teacher-students').children[0].children[2].fire('click'); await settle();
  assert.equal($('#editing-material-id').value, 'm'); assert.equal($('#teacher-material-title').value, 'Edited draft');
  assert.equal($('#teacher-material-file').disabled, true);
  assert.equal($('#teacher-recipient-list').children.length, 0);
  assert.match(messages.at(-1), /destinatário.*desativado/i);
});
test('refresh error preserves draft and late independent action cannot restore cleared panel', async () => {
  const f = fixture(); await f.panel.open(); f.$('#teacher-material-title').value = 'Draft';
  f.failRefresh(); await f.$('#teacher-students').children[0].children[3].fire('click'); await settle();
  assert.equal(f.$('#teacher-material-title').value, 'Draft');
  const finish = f.defer(); const pending = f.$('#teacher-students').children[0].children[3].fire('click');
  f.panel.clear(); finish(); await pending; await settle();
  assert.equal(f.$('#teacher-material-title').value, ''); assert.equal(f.$('#teacher-students').children.length, 0);
});

test('independent action preserves edited recipient choices instead of restoring saved recipients', async () => {
  const { $, panel } = fixture(); await panel.open();
  await firstMaterial($).children[2].fire('click');
  $('#teacher-material-title').value = 'Draft edit';
  $('#teacher-recipient-list').querySelectorAll('input[name="recipient"]')[0].checked = false;
  await $('#teacher-students').children[0].children[3].fire('click'); await settle();
  assert.equal($('#editing-material-id').value, 'm');
  assert.equal($('#teacher-material-title').value, 'Draft edit');
  assert.equal($('#teacher-recipient-list').querySelectorAll('input[name="recipient"]')[0].checked, false);
});
for (const action of ['save', 'cancel']) test(`${action} resets material form and recipients explicitly`, async () => {
  const { $, panel } = fixture(); await panel.open();
  $('#teacher-material-title').value = 'Draft';
  $('#teacher-material-file').files = [pdf('draft.pdf')];
  await $('#teacher-material-file').fire('change');
  $('#teacher-recipient-list').querySelectorAll('input[name="recipient"]')[0].checked = true;
  await $(action === 'save' ? '#teacher-material-form' : '#cancel-material-edit').fire(action === 'save' ? 'submit' : 'click'); await settle();
  assert.equal($('#teacher-material-title').value, '');
  assert.equal($('#teacher-recipient-list').querySelectorAll('input[name="recipient"]')[0].checked, false);
});


test('edição carrega e envia disciplina escolhida pelo professor', async () => {
  const { $, panel, api } = fixture();
  let saved;
  api.updateMaterial = async (_id, payload) => { saved = payload; };
  await panel.open();
  await firstMaterial($).children[2].fire('click');
  assert.equal($('#teacher-material-date').value, '24/10/2026');
  $('#teacher-material-date').value = '14122026';
  await $('#teacher-material-date').fire('input');
  assert.equal($('#teacher-material-date').value, '14/12/2026');
  assert.equal($('#teacher-material-subject').value, 'fisica');
  $('#teacher-material-subject').value = 'matematica';
  await $('#teacher-material-form').fire('submit'); await settle();
  assert.equal(saved.metadata.subject, 'matematica');
  assert.equal(saved.metadata.date, '2026-12-14');
});

const pdf = name => Object.assign(new Blob(['%PDF-1.7'], { type: 'application/pdf' }), { name });
test('remove somente o PDF escolhido e publica os restantes preservando campos', async () => {
  const { $, panel, api } = fixture(); await panel.open();
  const sent = []; api.publishMaterial = async payload => sent.push(payload);
  $('#teacher-material-title').value = 'Rascunho'; $('#teacher-material-subject').value = 'fisica';
  $('#teacher-recipient-list').children[0].children[0].checked = true;
  const a = pdf('a.pdf'), b = pdf('b.pdf');
  $('#teacher-material-file').files = [a,b]; await $('#teacher-material-file').fire('change');
  assert.equal($('#teacher-selected-files').children.length, 2);
  await $('#teacher-selected-files').children[0].children[1].fire('click');
  assert.equal($('#teacher-selected-files').children.length, 1);
  assert.equal($('#teacher-material-title').value, 'Rascunho');
  await $('#teacher-material-form').fire('submit'); await settle();
  assert.deepEqual(sent.map(p => p.file), [b]); assert.deepEqual(sent[0].studentIds, ['a']);
});

test('cancelar exclusão preserva aluno; confirmar chama exclusão completa', async () => {
  const { $, panel, api } = fixture(); await panel.open(); const deleted = [];
  api.deleteStudent = async id => deleted.push(id);
  globalThis.confirm = () => false;
  const menu = $('#teacher-students').querySelectorAll('*').find(n => n.tag === 'details');
  assert.ok(!menu.open);
  const button = menu.children.find(n => n.textContent === 'Excluir aluno');
  assert.ok(button); await button.fire('click'); await settle(); assert.deepEqual(deleted, []);
  globalThis.confirm = () => true;
  await button.fire('click'); await settle(); assert.deepEqual(deleted, ['a']);
});

test('falha no segundo PDF remove só o primeiro já publicado e preserva restante', async () => {
  const { $, panel, api, messages } = fixture(); await panel.open();
  $('#teacher-recipient-list').children[0].children[0].checked = true;
  const sent = []; api.publishMaterial = async ({file}) => { sent.push(file.name); if (file.name === 'b.pdf') throw Error('Falhou'); };
  $('#teacher-material-title').value = 'Lote';
  $('#teacher-material-file').files = [pdf('a.pdf'),pdf('b.pdf'),pdf('c.pdf')]; await $('#teacher-material-file').fire('change');
  await $('#teacher-material-form').fire('submit'); await settle();
  assert.deepEqual(sent, ['a.pdf','b.pdf']);
  assert.equal($('#teacher-selected-files').children.length, 2);
  assert.equal($('#teacher-material-title').value, 'Lote'); assert.match(messages.at(-1), /1.*publicado.*Falhou/);
});


test('seleção adicional preserva anteriores e remover o último torna PDF obrigatório', async () => {
  const { $, panel } = fixture(); await panel.open();
  const a = pdf('a.pdf'), b = pdf('b.pdf');
  $('#teacher-material-file').files = [a]; await $('#teacher-material-file').fire('change');
  $('#teacher-material-file').files = [a,b]; await $('#teacher-material-file').fire('change');
  assert.equal($('#teacher-selected-files').children.length, 2);
  assert.equal($('#teacher-file-count').textContent, '2 PDFs selecionados');
  await $('#teacher-selected-files').children[1].children[1].fire('click');
  assert.equal($('#teacher-material-file').required, false);
  assert.equal($('#teacher-file-count').textContent, '1 PDF selecionado');
  await $('#teacher-selected-files').children[0].children[1].fire('click');
  assert.equal($('#teacher-material-file').required, true);
  assert.equal($('#teacher-file-count').textContent, 'Nenhum PDF selecionado');
  assert.equal($('#teacher-selected-files').children.length, 0);
});

test('PDF inválido impede todo lote e preserva seleção para correção', async () => {
  const { $, panel, api, messages } = fixture(); await panel.open(); let sent = 0;
  api.publishMaterial = async () => sent++;
  $('#teacher-recipient-list').children[0].children[0].checked = true;
  $('#teacher-material-file').files = [pdf('a.pdf'), Object.assign(new Blob(['invalid'], {type:'application/pdf'}), {name:'bad.pdf'})];
  await $('#teacher-material-file').fire('change'); await $('#teacher-material-form').fire('submit'); await settle();
  assert.equal(sent, 0); assert.equal($('#teacher-selected-files').children.length, 2);
  assert.match(messages.at(-1), /bad.pdf/);
});

test('logout durante envio impede próximos PDFs e limpa seleção', async () => {
  const { $, panel, api } = fixture(); await panel.open(); let finish; const sent = [];
  $('#teacher-recipient-list').children[0].children[0].checked = true;
  api.publishMaterial = ({file}) => { sent.push(file.name); return new Promise(resolve => {finish = resolve;}); };
  $('#teacher-material-file').files = [pdf('a.pdf'), pdf('b.pdf')]; await $('#teacher-material-file').fire('change');
  await $('#teacher-material-form').fire('submit'); await settle();
  assert.equal($('#teacher-material-file').disabled, true);
  panel.clear(); finish(); await settle();
  assert.deepEqual(sent, ['a.pdf']); assert.equal($('#teacher-selected-files').children.length, 0);
});

test('exclusão com falha mantém aluno e rascunho', async () => {
  const { $, panel, api, messages } = fixture(); await panel.open(); globalThis.confirm = () => true;
  api.deleteStudent = async () => {throw Error('Não foi possível excluir');};
  $('#teacher-material-title').value = 'Rascunho';
  await $('#teacher-students').querySelectorAll('*').find(n => n.textContent === 'Excluir aluno').fire('click'); await settle();
  assert.equal($('#teacher-students').children.length, 1); assert.equal($('#teacher-material-title').value, 'Rascunho');
  assert.match(messages.at(-1), /Não foi possível excluir/);
});

test('logout durante validação do PDF impede início do upload', async () => {
  const { $, panel, api } = fixture(); await panel.open(); let finish; let sent = 0;
  const file = pdf('a.pdf'); file.slice = () => ({arrayBuffer: () => new Promise(resolve => {finish = resolve;})});
  api.publishMaterial = async () => {sent++;};
  $('#teacher-recipient-list').children[0].children[0].checked = true;
  $('#teacher-material-file').files = [file]; await $('#teacher-material-file').fire('change');
  await $('#teacher-material-form').fire('submit');
  panel.clear(); finish(new TextEncoder().encode('%PDF-').buffer); await settle();
  assert.equal(sent, 0);
});

test('publicação notifica alunos por email e avisa no painel', async () => {
  const { $, panel, api, messages } = fixture(); await panel.open();
  let notifiedWith = null;
  api.notifyMaterial = async studentIds => { notifiedWith = studentIds; return { ok: true, enviados: 1 }; };
  $('#teacher-material-title').value = 'Nova Lista'; $('#teacher-material-subject').value = 'fisica';
  $('#teacher-recipient-list').children[0].children[0].checked = true;
  $('#teacher-material-file').files = [pdf('lista.pdf')]; await $('#teacher-material-file').fire('change');
  await $('#teacher-material-form').fire('submit'); await settle();
  assert.deepEqual(notifiedWith, ['a']);
  assert.match(messages.at(-1), /1 arquivo\(s\) publicado\(s\)\. Alunos notificados por e-mail\./);
});

test('falha na notificação de email não reverte a publicação do material', async () => {
  const { $, panel, api, messages } = fixture(); await panel.open();
  let published = 0;
  api.publishMaterial = async () => { published++; };
  api.notifyMaterial = async () => { throw new Error('SMTP offline'); };
  $('#teacher-material-title').value = 'Nova Lista'; $('#teacher-material-subject').value = 'fisica';
  $('#teacher-recipient-list').children[0].children[0].checked = true;
  $('#teacher-material-file').files = [pdf('lista.pdf')]; await $('#teacher-material-file').fire('change');
  await $('#teacher-material-form').fire('submit'); await settle();
  assert.equal(published, 1);
  assert.match(messages.at(-1), /1 arquivo\(s\) publicado\(s\)\./);
});

test('publicação geral ignora seleção anterior e avisa os alunos ativos', async () => {
  const { $, panel, api } = fixture();
  await panel.open();
  $('#teacher-recipient-list').children[0].children[0].checked = true;
  $('#teacher-material-audience').value = 'geral';
  $('#teacher-material-topic').value = 'Atrito';
  await $('#teacher-material-form').fire('input');
  assert.equal($('#teacher-recipients').hidden, true);
  assert.match($('#teacher-material-destination').textContent, /Todos os alunos ativos.*Atrito/);
  let saved, notified;
  api.publishMaterial = async payload => { saved = payload; };
  api.notifyMaterial = async ids => { notified = ids; };
  $('#teacher-material-file').files = [pdf('atrito.pdf')];
  await $('#teacher-material-file').fire('change');
  await $('#teacher-material-form').fire('submit'); await settle();
  assert.equal(saved.metadata.audience, 'geral');
  assert.equal(saved.metadata.topic, 'Atrito');
  assert.deepEqual(saved.studentIds, []);
  assert.deepEqual(notified, ['a']);
});

test('data inválida é rejeitada e o calendário preenche dia, mês e ano', async () => {
  const { $ } = fixture();
  const field = $('#teacher-material-date');
  field.value = '31042026';
  await field.fire('input');
  assert.match(field.validationMessage, /DD.MM.AAAA/);
  $('#material-calendar').value = '2028-02-29';
  await $('#material-calendar').fire('change');
  assert.equal(field.value, '29/02/2028');
  assert.equal(field.validationMessage, '');
});

test('busca sem acento, filtra vídeos e descarta consulta após saída', async () => {
  const { mountCoverage } = await import('../../scripts/portal/professor.mjs');
  const panel = new Element();
  const parts = Object.fromEntries(['input','select','p','ul','button'].map(tag=>[tag,new Element()]));
  panel.querySelector = tag=>parts[tag];
  let finish;
  const clear = mountCoverage(panel,{coverage:()=>new Promise(resolve=>{finish=resolve;})});
  const rows = [{id:'Q1',tema:'Frações',disciplina:'matematica',video:true},
    {id:'Q2',tema:'Frações',disciplina:'matematica',video:false}];
  const loaded=parts.button.onclick();
  finish(rows);
  await loaded;
  parts.input.value='fracoes';
  parts.select.value='false';
  parts.input.oninput();
  assert.equal(parts.ul.children.length,1);
  assert.match(parts.ul.children[0].textContent,/Q2/);
  const late=parts.button.onclick();
  clear();
  finish(rows);
  await late;
  assert.equal(parts.ul.children.length,0);
});
