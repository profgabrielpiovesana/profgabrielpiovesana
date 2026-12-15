import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClientGetter, loadPortalConfig } from '../../scripts/portal/client.mjs';
import { createPortalApi } from '../../scripts/portal/api.mjs';

test('JSON loader reads fixed public config path and missing config fails usefully', async () => {
  let path;
  const empty = await loadPortalConfig(async url => { path = url.href; return { ok: true, json: async () => ({ supabaseUrl: '', supabasePublishableKey: '' }) }; });
  assert.match(path, /\/dados\/portal-config\.json$/);
  const getClient = createClientGetter({ loadConfig: async () => empty, createClientFn: () => { throw Error('must not create'); } });
  await assert.rejects(getClient(), /ainda não foi configurada/);
});

test('client uses memory-only auth options and shares one instance', async () => {
  let options, calls = 0;
  const getClient = createClientGetter({ loadConfig: async () => ({ supabaseUrl: 'https://example.supabase.co', supabasePublishableKey: 'public' }),
    createClientFn: (_url, _key, value) => { calls++; options = value; return { auth: {} }; } });
  const first = await getClient();
  assert.equal(await getClient(), first);
  assert.equal(calls, 1);
  assert.equal(options.auth.persistSession, false);
  assert.equal(options.auth.flowType, 'implicit');
});

test('access is read from server enrollment, not user metadata', async () => {
  let active = false;
  let monthly;
  const client = { auth: { getUser: async () => ({ data: { user: { id: 'u', user_metadata: { professor: true } } }, error: null }) },
    async rpc(name) { assert.equal(name, 'meu_status_mensalidade'); return { data: monthly }; },
    from(table) { return { select() { return this; }, eq() { return this; },
      async maybeSingle() { return { data: table === 'alunos' ? { nome: 'A', ativo: active } : null, error: null }; } }; } };
  const api = createPortalApi(client);
  assert.equal((await api.getAccess()).status, 'inativo');
  active = true;
  assert.equal((await api.getAccess()).status, 'aluno');
  monthly = { habilitada: true, acesso_valido: false, tem_faturas: true };
  assert.equal((await api.getAccess()).status, 'mensalidade');
  monthly.acesso_valido = true;
  assert.equal((await api.getAccess()).status, 'aluno');
  active = false;
  assert.equal((await api.getAccess()).manualSuspension, true);
  assert.equal((await api.getAccess()).status, 'mensalidade');
});


test('biblioteca do aluno lê disciplina e conserva arquivo legado sem disciplina', async () => {
  const client = { from(table) { return { select(fields) {
    assert.equal(table, 'materiais_privados');
    assert.match(fields, /publico,tema/);
    return Promise.resolve({ data: [
      { id: 'm', titulo: 'Matemática', tipo: 'lista', disciplina: 'matematica', publico: 'geral', tema: 'Funções', data_referencia: '2026-10-26', created_at: '' },
      { id: 'l', titulo: 'Legado', tipo: 'aula', disciplina: null, publico: 'legado', tema: null, data_referencia: '2026-10-25', created_at: '' },
    ], error: null });
  } }; } };
  const api = createPortalApi(client);
  api.getAccess = async () => ({ status: 'aluno' });
  assert.deepEqual((await api.listMaterials()).map(({id,subject,audience,topic}) => ({id,subject,audience,topic})), [{ id:'m', subject:'matematica', audience:'geral', topic:'Funções' }, { id:'l', subject:null, audience:'legado', topic:null }]);
});

test('portal sessions use tab storage while invitation and recovery links stay on the original client', async () => {
  const fixtureStorage = {};
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: fixtureStorage });
  let options;
  try {
    const getClient = createClientGetter({
      tabSession: true,
      loadConfig: async () => ({ supabaseUrl: 'https://example.supabase.co', supabasePublishableKey: 'public' }),
      createClientFn: (_url, _key, value) => { options = value.auth; return { auth: {} }; },
    });
    await getClient();
    assert.equal(options.persistSession, true);
    assert.equal(options.storage, fixtureStorage);
    assert.equal(options.detectSessionInUrl, false);
  } finally {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
    else delete globalThis.sessionStorage;
  }
});

test('cadastro de aula explica quando o mesmo vídeo já está no tema', async () => {
  const fields = { tema_id: 'tema', youtube_id: '4tWgAkhoHdw', titulo: 'Exemplo 2' };
  const api = createPortalApi({
    from(table) {
      assert.equal(table, 'aulas_portal');
      return {
        insert(value) { assert.deepEqual(value, fields); return this; },
        select() { return this; },
        async single() { return { error: { code: '23505' } }; },
      };
    },
  });
  await assert.rejects(api.createLesson(fields), /vídeo já está cadastrado neste tema/);
});

test('troca só o vídeo da aula selecionada e explica duplicidade no tema', async () => {
  let error;
  const query = {
    update(fields) { assert.deepEqual(fields, { youtube_id: 'abcdefghijk' }); return this; },
    eq(key, id) { assert.deepEqual([key, id], ['id', 'aula1']); return this; },
    select() { return this; },
    single() { return { data: { id: 'aula1' }, error }; },
  };
  const api = createPortalApi({ from(table) { assert.equal(table, 'aulas_portal'); return query; } });
  const save = () => api.updateLesson('aula1', { youtube_id: 'abcdefghijk' });
  assert.deepEqual(await save(), { id: 'aula1' });
  error = { code: '23505' };
  await assert.rejects(save(), /já está cadastrado neste tema/);
});
