import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { montarGerador } from '../../scripts/portal/gerador.mjs';

function createMemoryStorage() {
  const map = new Map();
  return {
    get length() { return map.size; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    removeItem(k) { map.delete(k); },
    clear() { map.clear(); },
    keys() { return [...map.keys()]; },
  };
}

function createFakeDom() {
  const clicks = [];
  class Node {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.textContent = '';
      this.disabled = false;
      this.hidden = false;
      this.className = '';
      this.open = false;
      this.value = '';
      this.checked = false;
      this.onclick = null;
      this.onsubmit = null;
      this.onclose = null;
      this.href = '';
      this.download = '';
    }
    append(...items) { this.children.push(...items); }
    replaceChildren(...items) { this.children = [...items]; }
    showModal() { this.open = true; }
    close() {
      if (!this.open) return;
      this.open = false;
      this.onclose?.();
    }
    reset() {
      if (this.elements) {
        this.elements.quantidade.value = '3';
        this.elements.repetir.checked = false;
      }
    }
    click() {
      if (this.tag === 'a') clicks.push({ href: this.href, download: this.download });
      else this.onclick?.();
    }
    querySelector(sel) {
      if (sel === 'button') return this.children.find(c => c.tag === 'button');
      if (sel === 'span:last-child') return this.children.filter(c => c.tag === 'span').at(-1);
      return null;
    }
  }

  const badge = new Node('span');
  badge.textContent = 'Em breve';
  const card = new Node('button');
  card.disabled = true;
  card.append(badge);

  const modal = new Node('dialog');
  const submit = new Node('button');
  submit.textContent = 'Gerar PDF';
  const form = new Node('form');
  form.elements = {
    quantidade: { value: '3' },
    repetir: { checked: false },
  };
  form.append(submit);

  const aviso = new Node('p');
  const tentar = new Node('button');
  tentar.hidden = true;
  const estoque = new Node('p');
  const cota = new Node('p');
  const historico = new Node('div');

  const byId = new Map([
    ['future-generator', card],
    ['listas45', modal],
    ['pedido45', form],
    ['aviso45', aviso],
    ['tentar45', tentar],
    ['estoque45', estoque],
    ['cota45', cota],
    ['historico45', historico],
  ]);

  const doc = {
    getElementById: id => byId.get(id) ?? null,
    createElement: tag => new Node(tag),
  };

  return { doc, card, badge, modal, form, submit, aviso, tentar, estoque, cota, historico, clicks };
}

function flush(ms = 15) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function withGlobals(dom, fn) {
  const prevDoc = globalThis.document;
  const prevURL = globalThis.URL;
  const blobs = [];
  const revoked = [];
  globalThis.document = dom.doc;
  globalThis.URL = {
    createObjectURL(blob) {
      const url = 'blob:test-' + blobs.length;
      blobs.push({ url, blob });
      return url;
    },
    revokeObjectURL(url) { revoked.push(url); },
  };
  return Promise.resolve()
    .then(() => fn({ blobs, revoked }))
    .finally(() => {
      globalThis.document = prevDoc;
      globalThis.URL = prevURL;
    });
}

test('preserva p_chave no sessionStorage após falha de rede + reload completo da página', async () => {
  const storage = createMemoryStorage();
  const chavesRecebidas = [];
  let falharGerar = true;
  let itens = [];

  const client = {
    async rpc(name, args) {
      if (name === 'minhas_listas45') {
        return {
          data: {
            limite: 5,
            modalidade: 'pago',
            usadas: itens.length,
            edicao: 'GP45-1',
            disponiveis_ineditas: 14 - itens.length * 3,
            total_estoque: 14,
            itens,
          },
        };
      }
      if (name === 'gerar_lista45') {
        chavesRecebidas.push(args.p_chave);
        if (falharGerar) throw new Error('network down');
        const existente = itens.find(i => i.chave === args.p_chave);
        if (!existente) {
          itens = [{
            id: '11111111-1111-4111-8111-111111111111',
            chave: args.p_chave,
            data: new Date().toISOString(),
            estado: 'concluido',
            quantidade: args.p_quantidade,
            baixavel: true,
            pdf_expirado: false,
          }];
        }
        return { data: { id: '11111111-1111-4111-8111-111111111111', estado: 'pendente' } };
      }
      throw new Error('unexpected rpc ' + name);
    },
  };

  // Sessão 1 antes do reload
  const dom1 = createFakeDom();
  await withGlobals(dom1, async () => {
    const g1 = montarGerador(client, { storage, pollMs: 20 });
    g1.abrirAluno('aluno-1');
    await flush();
    dom1.card.onclick();
    await flush();
    assert.equal(dom1.modal.open, true);

    await dom1.form.onsubmit({ preventDefault() {} });
    assert.equal(chavesRecebidas.length, 1);
    assert.match(dom1.aviso.textContent, /Não consegui confirmar o pedido/);
    assert.equal(storage.keys().length, 1, 'p_chave deve ficar salva em sessionStorage');
  });

  // Simula reload completo: nova instância DOM + montarGerador com o mesmo sessionStorage
  falharGerar = false;
  const dom2 = createFakeDom();
  await withGlobals(dom2, async () => {
    const g2 = montarGerador(client, { storage, pollMs: 20 });
    g2.abrirAluno('aluno-1');
    await flush();
    dom2.card.onclick();
    await flush();

    await dom2.form.onsubmit({ preventDefault() {} });
    assert.equal(chavesRecebidas.length, 2);
    assert.equal(chavesRecebidas[1], chavesRecebidas[0], 'p_chave deve ser idêntica após reload');
    assert.equal(itens.length, 1, 'sem duplicação de pedido');
    assert.equal(storage.keys().length, 0, 'chave pendente deve ser limpa após confirmação');
  });
});

test('recupera de falha inicial com um único clique e de falha transitória durante polling via backoff e botão', async () => {
  const storage = createMemoryStorage();
  const dom = createFakeDom();
  let fase = 'erro_inicial';
  let chamadas = 0;

  const client = {
    async rpc(name) {
      assert.equal(name, 'minhas_listas45');
      chamadas++;
      if (fase === 'erro_inicial') throw new Error('offline');
      if (fase === 'pendente') {
        return {
          data: {
            limite: 3,
            modalidade: 'cortesia',
            usadas: 1,
            edicao: 'GP45-1',
            disponiveis_ineditas: 11,
            total_estoque: 14,
            itens: [{ id: '22222222-2222-4222-8222-222222222222', data: new Date().toISOString(), estado: 'pendente', quantidade: 3 }],
          },
        };
      }
      if (fase === 'erro_polling') throw new Error('transient');
      return {
        data: {
          limite: 3,
          modalidade: 'cortesia',
          usadas: 1,
          edicao: 'GP45-1',
          disponiveis_ineditas: 11,
          total_estoque: 14,
          itens: [{ id: '22222222-2222-4222-8222-222222222222', data: new Date().toISOString(), estado: 'concluido', quantidade: 3, baixavel: true, pdf_expirado: false }],
        },
      };
    },
  };

  await withGlobals(dom, async () => {
    const g = montarGerador(client, { storage, pollMs: 25, retryDelays: [25, 25] });
    g.abrirAluno('aluno-2');
    await flush();
    assert.equal(dom.card.disabled, false);
    assert.equal(dom.badge.textContent, 'Consultar acesso');
    assert.equal(dom.modal.open, false);

    // Recuperação com UM ÚNICO clique no cartão já abre o modal
    fase = 'pendente';
    dom.card.onclick();
    await flush();
    assert.equal(dom.modal.open, true, 'clique único após erro inicial deve abrir o modal');
    assert.equal(dom.badge.textContent, 'Gerando PDF…');

    // Simula erro transitório durante polling -> exibe botão tentar45 e faz backoff
    fase = 'erro_polling';
    await flush(45);
    assert.equal(dom.tentar.hidden, false, 'botão Tentar novamente deve aparecer no modal');
    assert.match(dom.aviso.textContent, /Falha/);

    // Recupera automaticamente ou via clique no botão Tentar novamente
    const antes = chamadas;
    fase = 'concluido';
    dom.tentar.onclick();
    await flush();
    assert.ok(chamadas > antes);
    assert.equal(dom.tentar.hidden, true);
    assert.equal(dom.aviso.textContent, '');
    assert.equal(dom.badge.textContent, 'Abrir gerador ↗');
    assert.equal(dom.historico.children[0].children[0].textContent, 'Baixar PDF');
    g.fechar();
  });
});

test('fechar modal durante geração não deixa badge travado e troca de perfil limpa estado e sessionStorage', async () => {
  const storage = createMemoryStorage();
  const dom = createFakeDom();
  let resolveA;
  let chamadasA = 0;

  const client = {
    async rpc(name) {
      if (name === 'minhas_listas45') {
        chamadasA++;
        if (chamadasA === 1) {
          return {
            data: {
              limite: 5,
              modalidade: 'pago',
              usadas: 1,
              edicao: 'GP45-1',
              disponiveis_ineditas: 11,
              total_estoque: 14,
              itens: [{ id: '33333333-3333-4333-8333-333333333333', data: new Date().toISOString(), estado: 'executando', quantidade: 3 }],
            },
          };
        }
        return new Promise(resolve => { resolveA = resolve; });
      }
      throw new Error('network');
    },
  };

  await withGlobals(dom, async () => {
    const g = montarGerador(client, { storage, pollMs: 5000 });
    g.abrirAluno('aluno-A');
    await flush();
    dom.card.onclick();
    await flush();

    // Fecha modal enquanto está gerando -> badge não fica travado em "Gerando PDF…"
    dom.modal.close();
    assert.equal(dom.badge.textContent, 'Abrir gerador ↗');

    // Simula chave pendente no storage para aluno-A
    storage.setItem('portal-gp:gerador-chave:aluno-A', JSON.stringify({
      p_chave: '00000000-0000-4000-8000-000000000001',
      p_quantidade: 3,
      p_repetir: false,
      criadoEm: Date.now(),
    }));

    // Logout / troca de perfil
    g.fechar();
    assert.equal(storage.getItem('portal-gp:gerador-chave:aluno-A'), null, 'sessionStorage deve ser limpo no fechar()');
    assert.equal(dom.card.disabled, true);
    assert.equal(dom.historico.children.length, 0);

    // Resposta atrasada do aluno-A NÃO pode vazar para a tela após fechar()
    resolveA?.({
      data: {
        limite: 5,
        modalidade: 'pago',
        usadas: 1,
        edicao: 'GP45-1',
        itens: [{ id: '33333333-3333-4333-8333-333333333333', data: new Date().toISOString(), estado: 'concluido', quantidade: 3 }],
      },
    });
    await flush();
    assert.equal(dom.card.disabled, true, 'resposta atrasada de sessão encerrada deve ser descartada');
    assert.equal(dom.historico.children.length, 0);
  });
});

test('exibe PDF expirado, fila falhou, verifica SHA-256 no download e trata novos códigos de erro', async () => {
  const storage = createMemoryStorage();
  const dom = createFakeDom();
  const pdfBytes = Buffer.from('%PDF-1.4 teste sha256\n%%EOF\n');
  const pdfB64 = pdfBytes.toString('base64');
  const shaOk = crypto.createHash('sha256').update(pdfBytes).digest('hex');
  let shaRetorno = shaOk;
  let erroGerar = 'LIMITE_GLOBAL';

  const client = {
    async rpc(name, args) {
      if (name === 'minhas_listas45' && !args) {
        return {
          data: {
            limite: 5,
            modalidade: 'pago',
            usadas: 2,
            edicao: 'GP45-1',
            disponiveis_ineditas: 8,
            total_estoque: 14,
            itens: [
              { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', data: new Date().toISOString(), estado: 'concluido', quantidade: 3, baixavel: true, pdf_expirado: false },
              { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', data: new Date().toISOString(), estado: 'concluido', quantidade: 2, baixavel: false, pdf_expirado: true },
              { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', data: new Date().toISOString(), estado: 'falhou', quantidade: 1, baixavel: false, pdf_expirado: false },
            ],
          },
        };
      }
      if (name === 'minhas_listas45' && args?.p_id) {
        return { data: { pdf: pdfB64, sha: shaRetorno } };
      }
      if (name === 'gerar_lista45') {
        return { data: { erro: erroGerar } };
      }
      throw new Error('unexpected ' + name);
    },
  };

  await withGlobals(dom, async ({ blobs }) => {
    const g = montarGerador(client, { storage, pollMs: 5000, revokeMs: 10 });
    g.abrirAluno('aluno-3');
    await flush();
    dom.card.onclick();
    await flush();

    assert.equal(dom.estoque.textContent, 'Física e Matemática · 8 inéditas de 14 questões');
    assert.equal(dom.historico.children.length, 3);
    // Item 0: baixável
    const btnDownload = dom.historico.children[0].children[0];
    assert.equal(btnDownload.textContent, 'Baixar PDF');
    // Item 1: PDF expirado sem botão
    assert.equal(dom.historico.children[1].children[0], ' · PDF expirado · histórico mantido');
    // Item 2: falhou sem consumir cota
    assert.equal(dom.historico.children[2].children[0], ' · Falhou, sem consumir cota');

    // Download com SHA válido
    await btnDownload.onclick();
    assert.equal(dom.clicks.length, 1);
    assert.equal(dom.clicks[0].download, 'Lista-GP-aaaaaaaa.pdf');
    assert.equal(blobs.length, 1);

    // Download com SHA adulterado é bloqueado
    shaRetorno = '0'.repeat(64);
    await btnDownload.onclick();
    assert.equal(dom.clicks.length, 1, 'SHA inválido não pode disparar download');
    assert.match(dom.aviso.textContent, /PDF indisponível/);

    // Novos códigos de erro
    for (const [code, regex] of [
      ['LIMITE_GLOBAL', /limite temporário/i],
      ['FILA_CHEIA', /Muitas listas/i],
      ['MANUTENCAO', /manutenção/i],
      ['CHAVE_DIVERGENTE', /outra configuração/i],
    ]) {
      erroGerar = code;
      await dom.form.onsubmit({ preventDefault() {} });
      assert.match(dom.aviso.textContent, regex, `mensagem esperada para ${code}`);
    }
    g.fechar();
  });
});

test('não limpa p_chave por item anterior recém-criado, mas limpa quando um novo item aparece após resposta perdida', async () => {
  const storage = createMemoryStorage();
  const dom = createFakeDom();
  const agora = new Date().toISOString();
  let itens = [
    { id: 'item-anterior', data: agora, estado: 'concluido', quantidade: 3, baixavel: true, pdf_expirado: false },
  ];
  let modoGerar = 'falha_antes_pg';
  const chaves = [];

  const client = {
    async rpc(name, args) {
      if (name === 'minhas_listas45') {
        return {
          data: {
            limite: 5, modalidade: 'pago', usadas: itens.length, edicao: 'GP45-1',
            disponiveis_ineditas: 11, total_estoque: 14, itens,
          },
        };
      }
      if (name === 'gerar_lista45') {
        chaves.push(args.p_chave);
        if (modoGerar === 'falha_antes_pg') throw new Error('503 before PG');
        if (modoGerar === 'resposta_perdida_apos_pg') {
          itens = [
            { id: 'item-novo', data: new Date().toISOString(), estado: 'concluido', quantidade: 3, baixavel: true, pdf_expirado: false },
            ...itens,
          ];
          throw new Error('response dropped after commit');
        }
        return { data: { id: 'item-3', estado: 'pendente' } };
      }
      throw new Error('unexpected ' + name);
    },
  };

  await withGlobals(dom, async () => {
    const g = montarGerador(client, { storage, pollMs: 5000 });
    g.abrirAluno('aluno-topo');
    await flush();
    dom.card.onclick();
    await flush();

    // 1) Falha antes de chegar ao PG: item-anterior (mesmo com timestamp idêntico) NÃO limpa a chave pendente
    await dom.form.onsubmit({ preventDefault() {} });
    assert.equal(storage.keys().length, 1, 'item-anterior não pode limpar a chave do pedido #2');

    // 2) Reenvio reutiliza mesma chave, chega ao PG (item-novo aparece), resposta cai -> atualizar() detecta item-novo e limpa a chave!
    modoGerar = 'resposta_perdida_apos_pg';
    await dom.form.onsubmit({ preventDefault() {} });
    assert.equal(chaves.length, 2);
    assert.equal(chaves[1], chaves[0], 'reenvio deve usar exatamente a mesma p_chave');
    assert.equal(storage.keys().length, 0, 'quando novo item aparece no histórico, chave pendente deve ser limpa');
    g.fechar();
  });
});
