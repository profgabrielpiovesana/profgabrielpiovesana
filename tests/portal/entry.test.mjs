import { filterMaterials } from '../../scripts/portal/rules.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { Element } from './dom-fixture.mjs';
import { createAuthController } from '../../scripts/portal/auth.mjs';
import { lessonProgressLabel } from '../../scripts/portal/catalog.mjs';
const documentElement = { classList: { remove() {} } };
const mountCatalogEditor = () => ({ async open() {}, clear() {} });
const mountNotifications = () => ({ show() {} });
const montarGerador = () => ({ fechar() {}, abrirAluno() {} });
const mountStudentProfile = () => undefined;
const mountStudentTour = () => ({ clear() {}, offer() {}, stop() {} });
const source = (await readFile(new URL('../../scripts/portal/entry.mjs', import.meta.url), 'utf8')).replace(/^import .*;\n/gm, '');
function browserHistory(initialState = null) {
  let onPopState;
  const stack = [initialState];
  return {
    history: {
      get state() { return stack.at(-1); },
      replaceState(state) { stack[stack.length - 1] = state; },
      pushState(state) { stack.push(state); },
    },
    addEventListener(name, fn) { if (name === 'popstate') onPopState = fn; },
    back() { stack.pop(); onPopState({ state: stack.at(-1) }); },
  };
}
for (const throws of [false, true]) test(`logout UI clears sensitive data, handles failure and permits retry (${throws})`, async () => {
  const nodes = new Map(); const get = key => { if (!nodes.has(key)) nodes.set(key, new Element()); return nodes.get(key); };
  const logout = get('#logout-retry'); logout.hidden = true; let failure = true, cleared = 0;
  await runInNewContext(`(async () => { ${source} })()`, {
    ...browserHistory(),
    document: { documentElement, querySelector: get, querySelectorAll: () => [logout] }, location: { href: 'https://example.com/entrar.html' }, URL,
    montarGerador, mountStudentProfile, mountStudentTour, mountNotifications, filterMaterials, mountCatalogEditor, lessonProgressLabel, getClient: async () => ({ auth: { getUser: async () => ({}), signOut: async () => { if (failure && throws) throw Error('private detail'); return { error: failure ? Error('private detail') : null }; } } }),
    createPortalApi: () => ({ listTopics: async () => [] }), createAuthController,
    createAlunoController: () => ({ clear() { cleared++; }, filter: () => [], items: [] }),
    mountProfessorPanel: () => ({ clear() { cleared++; } }),
  });
  await logout.fire('click');
  assert.equal(cleared, 2);
  assert.match(get('#portal-status').textContent, /Não foi possível sair/);
  assert.doesNotMatch(get('#portal-status').textContent, /private detail|Você saiu/);
  assert.equal(get('#logout-retry').hidden, false);
  failure = false; await logout.fire('click');
  assert.equal(get('#portal-status').textContent, 'Você saiu da conta.');
  assert.equal(logout.hidden, true);
});

async function concurrentFixture({ role = 'professor', invoiceApi = {} } = {}) {
  const { documentFixture } = await import('./dom-fixture.mjs');
  const nodes = new Map(); const get = key => { if (!nodes.has(key)) nodes.set(key, new Element()); return nodes.get(key); };
  const logout = get('#logout-retry'); let finishLogout, finishDownload, logoutCalls = 0, loginCalls = 0, opened = 0, cleared = 0;
  let generation = 0;
  const library = {
    items: [{ id: 'm', title: 'Private PDF', type: 'lista', subject: 'matematica', date: '2026-10-26', createdAt: '2026-10-26' }],
    clear() { generation++; cleared++; this.items = []; },
    async refresh() { this.items = [{ id: 'm', title: 'Private PDF', type: 'lista', subject: 'matematica', date: '2026-10-26', createdAt: '2026-10-26' }]; return { status: 'aluno' }; },
    filter() { return this.items; },
    download() { const turn = generation; return new Promise(resolve => { finishDownload = () => resolve({ status: turn === generation ? 'ok' : 'cancelled' }); }); },
  };
  await runInNewContext(`(async () => { ${source} })()`, {
    ...browserHistory(), crypto: { randomUUID: () => "pedido" },
    document: { ...documentFixture, documentElement, querySelector: get, querySelectorAll: () => [logout] }, location: { href: 'https://example.com/entrar.html' }, URL,
    montarGerador, mountStudentProfile, mountStudentTour, mountNotifications, filterMaterials, mountCatalogEditor, lessonProgressLabel, getClient: async () => ({}), createPortalApi: () => ({ listTopics: async () => [], ...invoiceApi }),
    createAuthController: () => ({
      refresh: async () => ({ status: 'expired' }),
      login: async () => { loginCalls++; return { status: role }; },
      logout: () => { logoutCalls++; return new Promise(resolve => { finishLogout = status => resolve({ status }); }); },
    }),
    createAlunoController: () => library,
    mountProfessorPanel: () => ({ clear() { cleared++; }, async open() { opened++; } }),
  });
  return { get, logout, counts: () => ({ logoutCalls, loginCalls, opened, cleared }), finishLogout: status => finishLogout(status), finishDownload: () => finishDownload() };
}
for (const status of ['signed-out', 'error']) test(`pending logout blocks login and concurrent logout, releases after ${status}`, async () => {
  const f = await concurrentFixture();
  const pending = f.logout.fire('click');
  assert.equal(f.counts().cleared, 2);
  await f.get('#login-form').fire('submit');
  const concurrent = f.logout.fire('click');
  assert.equal(f.counts().loginCalls, 0);
  assert.equal(f.counts().logoutCalls, 1);
  f.finishLogout(status); await pending; await concurrent;
  assert.equal(f.get('#teacher-view').hidden, true);
  assert.equal(f.get('#login-form button').disabled, false);
  await f.get('#login-form').fire('submit');
  assert.equal(f.counts().loginCalls, 1);
  assert.equal(f.counts().opened, 1);
  const retry = f.logout.fire('click');
  assert.equal(f.counts().logoutCalls, 2);
  f.finishLogout('signed-out'); await retry;
});
test('logout clears and cancels a pending download even while library is busy', async () => {
  const f = await concurrentFixture({ role: 'aluno' });
  await f.get('#login-form').fire('submit');
  await f.get('#subject-matematica').fire('click');
  await f.get('#category-lista').fire('click');
  const downloadButton = f.get('#material-list').children[0].children[4].children[0];
  const download = downloadButton.fire('click');
  const pendingLogout = f.logout.fire('click');
  assert.equal(f.counts().logoutCalls, 1);
  assert.equal(f.get('#student-view').hidden, true);
  assert.equal(f.get('#material-list').children.length, 0);
  f.finishDownload(); await download;
  await f.get('#login-form').fire('submit');
  assert.equal(f.counts().loginCalls, 1);
  f.finishLogout('signed-out'); await pendingLogout;
  assert.equal(f.get('#portal-status').textContent, 'Você saiu da conta.');
  assert.equal(f.get('#student-view').hidden, true);
});

test('professor gera cobrança extra sem ID de cliente e limpa os dados ao trocar de aluno', async () => {
  let invoice;
  const f = await concurrentFixture({ invoiceApi: {
    listStudents: async () => [{ user_id: 'student', nome: 'Ana', email: 'aluna@example.org' }],
    issueInvoice: async value => {
      invoice = JSON.parse(JSON.stringify(value));
      return { fatura_url: 'https://sandbox.asaas.com/i/0_teste' };
    },
  } });
  await f.get('#login-form').fire('submit');
  await f.get('#teacher-payments-open').fire('click');
  assert.equal(f.get('#invoice-student').children[1].value, 'student');
  for (const [name, value] of Object.entries({
    student: 'student', month: '2026-12', amount: '175', due: '2026-12-11',
    description: 'Aula extra',
  })) f.get('#invoice-' + name).value = value;
  await f.get('#teacher-invoice-form').fire('submit');
  assert.deepEqual(invoice, {
    aluno_id: 'student', pedido: 'pedido', descricao: 'Aula extra', valor_centavos: 17500,
    vencimento: '2026-12-11', ativar_cobranca: false,
  });
  assert.equal(f.get('#invoice-result').hidden, false);
  assert.equal(f.get('#invoice-result').href, 'https://sandbox.asaas.com/i/0_teste');
  f.get('#invoice-enable').checked = true;
  await f.get('#invoice-student').fire('change');
  for (const field of ['description', 'due', 'amount']) assert.equal(f.get('#invoice-' + field).value, '');
  assert.equal(f.get('#invoice-enable').checked, false);
  assert.equal(f.get('#invoice-result').hidden, true);
});


async function navigationFixture(items, topics = [], restored = null, localStorage, sessionStorage, billing = {}) {
  const { documentFixture } = await import('./dom-fixture.mjs');
  const { createAlunoController } = await import('../../scripts/portal/aluno.mjs');
  const nodes = new Map();
  const get = key => { if (!nodes.has(key)) nodes.set(key, new Element()); return nodes.get(key); };
  const logout = get('#logout-retry');
  const browser = browserHistory(restored);
  const getAccess = async () => billing.access || ({ status: 'aluno', name: 'Ana <teste>', studentId: 'ana' });
  const api = { getAccess, listMaterials: async () => items, listTopics: async () => topics, setLessonSeen: async () => {},
    listInvoices: async () => billing.invoices || [] };
  await runInNewContext(`(async () => { ${source} })()`, {
    ...browser,
    localStorage,
    sessionStorage,
    document: { ...documentFixture, documentElement, querySelector: get, querySelectorAll: () => [logout] },
    location: { href: 'https://example.com/entrar.html' }, URL,
    montarGerador, mountStudentProfile, mountStudentTour, mountNotifications, filterMaterials, mountCatalogEditor, lessonProgressLabel, getClient: async () => ({}), createPortalApi: () => api,
    createAuthController: () => ({ refresh: async () => restored || billing.access ? getAccess() : ({ status: 'expired' }), login: getAccess, logout: async () => ({ status: 'signed-out' }) }),
    createAlunoController, mountProfessorPanel: () => ({ clear() {} }),
  });
  if (!restored) await get('#login-form').fire('submit');
  return { get, logout, browser };
}
test('mantém pagamentos visíveis para acesso vencido e volta à biblioteca após confirmação', async () => {
  const access = { status: 'mensalidade', billing: true, name: 'Ana', studentId: 'ana' };
  const invoice = {
    competencia: '2026-12-01', vencimento: '2026-12-11', valor_centavos: 17500,
    fatura_url: 'https://sandbox.asaas.com/i/0_teste',
  };
  const confirmation = { access, invoices: [invoice, { ...invoice, fatura_url: 'https://www.asaas.com.example/i/falso' }] };
  const { get, logout } = await navigationFixture([], [], null, undefined, undefined, confirmation);
  assert.equal(get('#login-view').hidden, true);
  assert.equal(get('#student-view').hidden, true);
  assert.equal(get('#payments-view').hidden, false);
  assert.equal(get('#payments-back').hidden, true);
  const [open, invalid] = get('#payments-list').children;
  assert.match(open.children[1].textContent, /175,00.*11\/12\/2026.*Em aberto/);
  assert.equal(open.children[2].children[0].href, invoice.fatura_url);
  assert.equal(invalid.children[2].textContent.startsWith('Fatura indisponível'), true);
  confirmation.access = { ...access, status: 'aluno' };
  confirmation.invoices = [{ ...invoice, pago_em: '2026-12-11T18:00:00Z' }];
  await get('#payments-refresh').fire('click');
  assert.equal(get('#student-view').hidden, false);
  await get('#student-payments-open').fire('click');
  assert.equal(get('#payments-view').hidden, false);
  assert.match(get('#payments-list').children[0].children[1].textContent, /Paga/);
  assert.equal(get('#payments-list').children[0].children.length, 2);
  await logout.fire('click');
  assert.equal(get('#payments-view').hidden, true);
  assert.equal(get('#payments-list').children.length, 0);
});
test('sorteia um novo par a cada login e mantém as frases ao recarregar', async () => {
  const store = new Map();
  const sessionStorage = {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key),
  };
  const original = await navigationFixture([], [], null, undefined, sessionStorage);
  const phrases = ({ get }) => [get('#student-greeting-phrase').textContent, get('#student-footer-phrase').textContent];
  const first = phrases(original);
  assert.match(first[0], /^[^?]+ Vamos estudar\?$/);
  assert.ok(first[1]);

  const reloaded = await navigationFixture([], [], original.browser.history.state, undefined, sessionStorage);
  assert.deepEqual(phrases(reloaded), first);

  await reloaded.logout.fire('click');
  await reloaded.get('#login-form').fire('submit');
  const next = phrases(reloaded);
  assert.notEqual(next[0], first[0]);
  assert.notEqual(next[1], first[1]);
});

const navigationItems = [
  { id: 'm', subject: 'matematica', type: 'lista', title: 'Revisão', date: '2026-10-26', createdAt: '2026-10-26' },
  { id: 'f', subject: 'fisica', type: 'aula', title: 'Revisão', date: '2026-10-26', createdAt: '2026-10-26' },
  { id: 'old', subject: null, type: 'lista', title: 'Antigo', date: '2026-10-25', createdAt: '2026-10-25' },
];

test('abre a unidade e o tema da última reprodução da conta naquela disciplina', async () => {
  const store = new Map([['portal:last-lesson:ana:fisica', 'v']]);
  const { get } = await navigationFixture([], [
    { disciplina: 'fisica', unidade: 'Mecânica', nome: 'Movimento', aulas_portal: [{ id: 'v' }] },
  ], null, { getItem: key => store.get(key) });
  await get('#subject-fisica').fire('click');
  const [unit] = get('#topic-choices').children;
  assert.equal(unit.open, true);
  assert.equal(unit.children[1].open, true);
  assert.equal(get('#library-lessons').hidden, true);
});

test('mantém módulo e tema separados quando têm o mesmo nome', async () => {
  const { get } = await navigationFixture([], [
    { disciplina: 'fisica', unidade: 'Vetores', nome: 'Vetores', aulas_portal: [] },
  ]);
  await get('#subject-fisica').fire('click');
  const [unit] = get('#topic-choices').children;
  assert.equal(unit.className, 'topic-unit');
  assert.equal(unit.children[0].children[0].textContent, 'Vetores');
  assert.equal(unit.children[1].className, 'topic-row');
  assert.equal(unit.children[1].children[0].children[0].textContent, 'Vetores');
});
test('aluno navega disciplina → categoria → arquivos e limpa filtros ao voltar', async () => {
  const { get, logout } = await navigationFixture(navigationItems);
  assert.equal(get('#subject-choices').hidden, false);
  assert.equal(get('#category-choices').hidden, true);
  assert.equal(get('#library-files').hidden, true);
  assert.equal(get('#student-name').textContent, 'Ana <teste>');
  assert.equal(get('#student-title').focused, true);
  await get('#subject-matematica').fire('click');
  assert.equal(get('#category-choices').hidden, false);
  await get('#category-lista').fire('click');
  assert.equal(get('#library-files').hidden, false);
  assert.equal(get('#material-list').children.length, 1);
  get('#material-search').value = 'ausente'; await get('#material-search').fire('input');
  assert.equal(get('#filter-empty').hidden, false);
  await get('#back-categories').fire('click');
  assert.equal(get('#material-search').value, '');
  assert.equal(get('#category-choices').hidden, false);
  await get('#back-subjects').fire('click');
  await get('#subject-fisica').fire('click');
  await get('#category-lista').fire('click');
  assert.equal(get('#material-list').children.length, 0);
  assert.equal(get('#material-empty').hidden, false);
  await get('#back-categories').fire('click');
  await get('#category-aula').fire('click');
  assert.equal(get('#material-list').children.length, 1);
  await logout.fire('click');
  assert.equal(get('#student-name').textContent, '');
  assert.equal(get('#material-list').children.length, 0);
  await get('#login-form').fire('submit');
  assert.equal(get('#subject-choices').hidden, false);
  assert.equal(get('#library-files').hidden, true);
});
test('arquivos legados continuam acessíveis e disciplinas vazias não somem', async () => {
  const { get } = await navigationFixture(navigationItems);
  assert.equal(get('#subject-outros').hidden, false);
  await get('#subject-outros').fire('click'); await get('#category-lista').fire('click');
  assert.equal(get('#material-list').children[0].children[1].textContent, 'Antigo');
  const empty = await navigationFixture([]);
  assert.equal(empty.get('#subject-outros').hidden, true);
  await empty.get('#subject-fisica').fire('click'); await empty.get('#category-aula').fire('click');
  assert.equal(empty.get('#material-empty').hidden, false);
  assert.equal(empty.get('#filter-empty').hidden, true);
});

test('arquivos individuais aparecem apenas em Enviados para mim', async () => {
  const [base] = navigationItems;
  const { get } = await navigationFixture([
    { ...base, id: 'g', audience: 'geral', topic: 'Funções', title: 'Lista geral' },
    { ...base, id: 'p', audience: 'individual', topic: 'Funções', title: 'Lista individual' },
  ]);
  await get('#subject-matematica').fire('click');
  assert.equal(get('#topic-choices').children.length, 1);
  await get('#topic-choices').children[0].children[1].children[1].children[2].fire('click');
  assert.deepEqual(get('#material-list').children.map(item => item.children[1].textContent), ['Lista geral']);
  await get('#back-subjects').fire('click');
  await get('#subject-individual').fire('click');
  assert.deepEqual(get('#material-list').children.map(item => item.children[1].textContent), ['Lista individual']);
});

test('temas cadastrados aparecem na unidade mesmo sem arquivos e vídeos em gravação ficam indisponíveis', async () => {
  const { get } = await navigationFixture([], [
    { disciplina: 'fisica', unidade: 'Mecânica', nome: 'Atrito', aulas_portal: [] },
    { disciplina: 'fisica', unidade: 'Mecânica', nome: 'Força', aulas_portal: [{ concluido: true }, { concluido: false }] },
  ]);
  await get('#subject-fisica').fire('click');
  const [unit] = get('#topic-choices').children;
  assert.equal(unit.children[0].children[0].textContent, 'Mecânica');
  const [emptyVideo, material, list] = unit.children[1].children[1].children;
  assert.equal(emptyVideo.disabled, true);
  assert.equal(emptyVideo.children[1].textContent, '');
  assert.equal(material.children[0].textContent, 'Materiais de aula');
  assert.equal(list.children[0].textContent, 'Listas');
  const video = unit.children[2].children[1].children[0];
  assert.equal(video.disabled, false);
  assert.equal(video.children[1].textContent, '1 de 2 vídeos concluídos');
});

test('recarregar restaura o aluno e a categoria, e Voltar mantém a sessão', async () => {
  const original = await navigationFixture(navigationItems);
  await original.get('#subject-matematica').fire('click');
  await original.get('#category-lista').fire('click');
  const reloaded = await navigationFixture(navigationItems, [], original.browser.history.state);
  assert.equal(reloaded.get('#login-view').hidden, true);
  assert.equal(reloaded.get('#library-files').hidden, false);
  assert.equal(reloaded.get('#material-list').children.length, 1);
  original.browser.back();
  assert.equal(original.get('#login-view').hidden, true);
  assert.equal(original.get('#category-choices').hidden, false);
  original.browser.back();
  assert.equal(original.get('#subject-choices').hidden, false);
});

test('aluno vê unidades e temas na sequência recebida do catálogo', async () => {
  const mkTopic = (unidade, nome) => ({ disciplina: 'fisica', unidade, nome, aulas_portal: [] });
  const { get } = await navigationFixture([], [
    mkTopic('Óptica', 'Refração'), mkTopic('Mecânica', 'Newton'), mkTopic('Mecânica', 'Cinemática'),
  ]);
  await get('#subject-fisica').fire('click');
  const [optics, mechanics] = get('#topic-choices').children;
  assert.equal(optics.children[0].children[0].textContent, 'Óptica');
  assert.deepEqual(mechanics.children.slice(1).map(topic => topic.children[0].children[0].textContent), ['Newton', 'Cinemática']);
});

test('atalhos mostram as aulas e encontram material pelo título', async () => {
  const { get } = await navigationFixture([
    { id: 'pdf', title: 'Tabela de movimento', type: 'aula', subject: 'fisica', date: '2026-12-04', createdAt: '2026-12-04' },
  ], [
    { disciplina: 'fisica', unidade: 'Mecânica', nome: 'Movimento', aulas_portal: [{ id: 'v', titulo: 'Velocidade média' }] },
  ]);
  await get('#subject-fisica').fire('click');
  const dialog = get('#lesson-directory');
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  const topics = get('#lesson-directory-topics');
  topics.contains = row => topics.querySelectorAll('*').includes(row);
  await get('#shortcut-lessons').fire('click');
  assert.equal(dialog.open, true);
  const [summary, rows] = topics.children[0].children;
  const count = summary.children[1];
  const [, title, status] = rows.children[0].children;
  assert.equal(title.textContent, 'Velocidade média');
  assert.equal(count.textContent, '0/1 concluídas');
  await status.fire('click');
  assert.equal(status.textContent, '✓');
  assert.equal(count.textContent, '1/1 concluídas');
  await status.fire('click');
  assert.equal(status.textContent, '○');
  assert.equal(count.textContent, '0/1 concluídas');
  dialog.close();
  await get('#shortcut-search').fire('click');
  get('#shortcut-input').value = 'Tabela';
  await get('#shortcut-input').fire('input');
  assert.equal(get('#shortcut-results').children.length, 1);
  assert.match(get('#shortcut-results').children[0].children[0].textContent, /Tabela de movimento/);
});

test('startup keeps the login covered until a stored session is restored or expires', async () => {
  const html = await readFile(new URL('../../entrar.html', import.meta.url), 'utf8');
  const head = html.split('</head>')[0];
  const script = head.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script, 'session detection must run inline in the head');

  for (const result of ['aluno', 'expired', 'logout-pending', 'password-updated', 'no-session']) {
    const storage = new Map();
    if (result !== 'no-session') storage.set('sb-test-auth-token', 'stored session');
    if (result === 'logout-pending') storage.set('portal-prof-gabriel:logout', '1');
    const sessionStorage = {
      get length() { return storage.size; },
      key: index => [...storage.keys()][index],
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    };
    const classes = new Set();
    const nodes = new Map();
    const get = key => { if (!nodes.has(key)) nodes.set(key, new Element()); return nodes.get(key); };
    const document = {
      documentElement: { classList: { add: name => classes.add(name), remove: name => classes.delete(name) } },
      querySelector: get, querySelectorAll: () => [],
    };
    const location = new URL('https://example.com/entrar.html' + (result === 'password-updated' ? '?senha=atualizada' : ''));
    runInNewContext(script, { document, location, sessionStorage, URLSearchParams });
    const restoring = () => classes.has('portal-restoring');
    const stored = result === 'aluno' || result === 'expired';
    assert.equal(restoring(), stored, result);

    let refreshCalls = 0;
    const startup = runInNewContext(`(async () => { ${source} })()`, {
      ...browserHistory(), crypto: { randomUUID: () => "pedido" }, document, location, sessionStorage, URL,
      montarGerador, mountStudentProfile, mountStudentTour, mountNotifications, filterMaterials, mountCatalogEditor, lessonProgressLabel,
      getClient: async () => ({}), createPortalApi: () => ({ listTopics: async () => [] }),
      createAuthController: () => ({
        async refresh() {
          refreshCalls++;
          assert.equal(restoring(), stored, 'login must stay covered during auth.refresh');
          return { status: result === 'aluno' ? result : 'expired' };
        },
      }),
      createAlunoController: () => ({ items: [], clear() {}, async refresh() { return { status: 'aluno' }; } }),
      mountProfessorPanel: () => ({ async open() {} }),
    });
    await startup;
    assert.equal(refreshCalls, ['logout-pending', 'password-updated'].includes(result) ? 0 : 1, result);
    assert.equal(restoring(), false, result);
    assert.equal(get('#login-view').hidden, result === 'aluno', result);
    assert.equal(get('#student-view').hidden, result !== 'aluno', result);
    assert.equal(get('#login-form button').disabled, false, result);
  }
});
