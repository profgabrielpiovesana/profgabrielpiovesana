import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PDF_BYTES,
  validateStudent,
  validateMaterial,
  validatePdf,
  filterMaterials,
} from '../../scripts/portal/rules.mjs';

const validMaterial = {
  title: 'Aula de óptica', subject: 'fisica', type: 'aula', date: '2026-10-23',
  description: '  Introdução  ', studentIds: ['aluno-1', 'aluno-2'],
};

function pdf(size, { name = 'aula.pdf', type = 'application/pdf', header = '%PDF-' } = {}) {
  const bytes = new Uint8Array(size);
  bytes.set(new TextEncoder().encode(header).subarray(0, Math.min(size, 5)));
  return Object.assign(new Blob([bytes], { type }), { name });
}

test('normaliza nome e e-mail do aluno', () => {
  assert.deepEqual(validateStudent({ name: '  Ana  Maria  ', email: '  ANA@EXEMPLO.COM  ' }), {
    ok: true, data: { name: 'Ana Maria', email: 'ana@exemplo.com' },
  });
});

test('identifica e-mail inválido e nome vazio por campo', () => {
  const result = validateStudent({ name: '   ', email: 'ana@@exemplo.com' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.name);
  assert.ok(result.errors.email);
});

test('normaliza material e seus destinatários', () => {
  assert.deepEqual(validateMaterial({ ...validMaterial, title: '  Lista  1  ', studentIds: [' aluno-1 ', 'aluno-2'] }), {
    ok: true,
    data: { ...validMaterial, audience: 'legado', topic: '', title: 'Lista 1', description: 'Introdução', studentIds: ['aluno-1', 'aluno-2'] },
  });
});

test('rejeita título vazio, tipo desconhecido e data impossível', () => {
  const result = validateMaterial({ ...validMaterial, title: ' ', type: 'vídeo', date: '2026-02-30' });
  assert.equal(result.ok, false);
  assert.ok(result.errors.title);
  assert.ok(result.errors.type);
  assert.ok(result.errors.date);
});

test('rejeita destinatário vazio, repetido e lista vazia', () => {
  for (const studentIds of [['aluno-1', ' '], ['aluno-1', ' aluno-1 '], []]) {
    const result = validateMaterial({ ...validMaterial, studentIds });
    assert.equal(result.ok, false);
    assert.ok(result.errors.studentIds);
  }
});

test('aceita PDF exatamente no limite e sem derivar caminho de armazenamento', async () => {
  assert.equal(MAX_PDF_BYTES, 20_000_000);
  const file = pdf(MAX_PDF_BYTES, { name: '../nome original.pdf' });
  const result = await validatePdf(file);
  assert.deepEqual(result, { ok: true, data: { file } });
  assert.equal('objectPath' in result.data, false);
});

test('rejeita PDF um byte acima do limite', async () => {
  const result = await validatePdf(pdf(MAX_PDF_BYTES + 1));
  assert.equal(result.ok, false);
  assert.ok(result.errors.file);
});

test('rejeita arquivo vazio, extensão falsa, MIME incompatível e assinatura falsa', async () => {
  const files = [
    pdf(0),
    pdf(5, { name: 'aula.pdf.exe' }),
    pdf(5, { type: 'text/plain' }),
    pdf(5, { header: 'HELLO' }),
  ];
  for (const file of files) {
    const result = await validatePdf(file);
    assert.equal(result.ok, false);
    assert.ok(result.errors.file);
  }
});

test('busca sem acentos e ordena por data e criação decrescentes', () => {
  const items = [
    { id: 'old', title: 'Revisão', type: 'aula', date: '2026-10-21', createdAt: '2026-10-21T12:00:00Z' },
    { id: 'newer', title: 'Óptica', type: 'aula', date: '2026-10-23', createdAt: '2026-10-23T15:00:00Z' },
    { id: 'new', title: 'Optica', type: 'lista', date: '2026-10-23', createdAt: '2026-10-23T12:00:00Z' },
  ];
  assert.deepEqual(filterMaterials(items, { query: 'optica' }).map(item => item.id), ['newer', 'new']);
  assert.deepEqual(filterMaterials(items, { query: 'optica', type: 'lista' }).map(item => item.id), ['new']);
  assert.deepEqual(filterMaterials(items, {}).map(item => item.id), ['newer', 'new', 'old']);
  assert.deepEqual(items.map(item => item.id), ['old', 'newer', 'new']);
});

test('normalized student name boundaries match server 160/161', () => {
  for (const [length, ok] of [[160,true],[161,false]]) assert.equal(validateStudent({ name: ` ${'n'.repeat(length)} `, email: 'a@b.c' }).ok, ok);
});
test('normalized student email boundaries match server 254/255', () => {
  for (const [length, ok] of [[254,true],[255,false]]) assert.equal(validateStudent({ name: 'Ana', email: ` ${'a'.repeat(length-4)}@b.c ` }).ok, ok);
});


test('disciplina é obrigatória e aceita somente matemática ou física', () => {
  for (const subject of [undefined, '', 'quimica', null]) {
    const result = validateMaterial({ ...validMaterial, subject });
    assert.equal(result.ok, false);
    assert.ok(result.errors.subject);
  }
  for (const subject of ['matematica', 'fisica']) {
    assert.equal(validateMaterial({ ...validMaterial, subject }).data.subject, subject);
  }
});

test('filtra disciplina, categoria e busca sem misturar títulos iguais; preserva legados', () => {
  const common = { title: 'Revisão', type: 'lista', date: '2026-10-26', createdAt: '2026-10-26' };
  const items = [{ ...common, id: 'm', subject: 'matematica' }, { ...common, id: 'f', subject: 'fisica' },
    { ...common, id: 'aula', subject: 'fisica', type: 'aula' }, { ...common, id: 'legacy', subject: null }];
  assert.deepEqual(filterMaterials(items, { subject: 'fisica', type: 'lista', query: 'revisao' }).map(x => x.id), ['f']);
  assert.deepEqual(filterMaterials(items, { subject: 'matematica' }).map(x => x.id), ['m']);
  assert.deepEqual(filterMaterials(items, { subject: 'outros' }).map(x => x.id), ['legacy']);
  assert.equal(filterMaterials(items, { subject: 'matematica', query: 'ausente' }).length, 0);
});

test('arquivo geral exige tema e dispensa destinatários individuais', () => {
  const input = { ...validMaterial, audience: 'geral', topic: ' Atrito ', studentIds: [] };
  assert.equal(validateMaterial(input).data.topic, 'Atrito');
  assert.ok(validateMaterial({ ...input, topic: '' }).errors.topic);
  assert.ok(validateMaterial({ ...input, studentIds: ['a'] }).errors.studentIds);
  assert.ok(validateMaterial({ ...input, audience: 'individual' }).errors.studentIds);
});
