#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '../..');
const MIG_DIR = path.join(ROOT, 'supabase/migrations');
const CHROME_BIN = process.env.CHROME_BIN || path.join(os.homedir(), '.cache/puppeteer/chrome/linux-156.0.8078.47/chrome-linux64/chrome');

const PG_BIN_CANDIDATES = [
  '/home/gabriel/Projetos/GP-Homologacao/pg16/usr/lib/postgresql/16/bin',
  '/tmp/gp36/pg/usr/lib/postgresql/16/bin',
];
const PG_LIB_CANDIDATES = [
  '/home/gabriel/Projetos/GP-Homologacao/pg16/usr/lib/x86_64-linux-gnu',
  '/tmp/gp36/pg/usr/lib/x86_64-linux-gnu',
];

function buildPgEnv() {
  const env = { ...process.env };
  for (const dir of PG_BIN_CANDIDATES) {
    if (fs.existsSync(path.join(dir, 'initdb'))) {
      env.PATH = `${dir}:${env.PATH || ''}`;
      break;
    }
  }
  for (const dir of PG_LIB_CANDIDATES) {
    if (fs.existsSync(dir)) {
      env.LD_LIBRARY_PATH = env.LD_LIBRARY_PATH ? `${dir}:${env.LD_LIBRARY_PATH}` : dir;
      break;
    }
  }
  return env;
}

const PG_ENV = buildPgEnv();

function startPgCluster() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gp46-e2e-'));
  const dataDir = path.join(work, 'data');
  const sockDir = path.join(work, 'sock');
  fs.mkdirSync(sockDir);

  execFileSync('initdb', ['-D', dataDir, '-U', 'postgres', '--auth=trust', '--encoding=UTF8', '--no-locale'], {
    env: PG_ENV,
    stdio: 'ignore',
  });
  execFileSync('pg_ctl', ['-D', dataDir, '-l', path.join(work, 'pg.log'), '-o', `-h '' -k ${sockDir}`, 'start'], {
    env: PG_ENV,
    stdio: 'ignore',
  });

  const psql = (sql, { quiet = true } = {}) => execFileSync(
    'psql',
    ['-X', '-h', sockDir, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', ...(quiet ? ['-tAq'] : [])],
    { env: PG_ENV, input: sql, encoding: 'utf8' },
  ).trim();

  const stop = () => {
    try {
      execFileSync('pg_ctl', ['-D', dataDir, '-m', 'fast', 'stop'], { env: PG_ENV, stdio: 'ignore' });
    } catch { /* ignore */ }
    fs.rmSync(work, { recursive: true, force: true });
  };

  return { work, sockDir, psql, stop };
}

function bootstrapAndMigrate(psql) {
  psql(`
    do $$
    begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
      if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
    end $$;
    create schema if not exists extensions;
    create extension if not exists pgcrypto with schema extensions;
    grant usage on schema extensions to anon, authenticated, service_role;
    create schema if not exists auth;
    create table if not exists auth.users (id uuid primary key default gen_random_uuid(), email text unique, raw_user_meta_data jsonb default '{}'::jsonb);
    create or replace function auth.uid() returns uuid language sql stable as $$
      select nullif(coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')), '')::uuid;
    $$;
    grant usage on schema auth to anon, authenticated, service_role;
    grant execute on function auth.uid() to anon, authenticated, service_role;
    create schema if not exists storage;
    create table if not exists storage.buckets (id text primary key, name text not null, public boolean not null default false, file_size_limit bigint, allowed_mime_types text[]);
    create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text not null references storage.buckets(id), name text not null);
    alter table storage.objects enable row level security;
    create or replace function storage.allow_any_operation(ops text[]) returns boolean language sql immutable as $$ select true $$;
    grant usage on schema storage to anon, authenticated, service_role;
    grant execute on function storage.allow_any_operation(text[]) to anon, authenticated, service_role;
    create schema if not exists vault;
    create table if not exists vault.decrypted_secrets (id uuid primary key, name text, decrypted_secret text not null);
    revoke all on schema vault from public, anon, authenticated;
    create schema if not exists net;
    create table if not exists net._dispatches (id bigserial primary key, url text not null, headers jsonb, body jsonb, timeout_milliseconds integer, created_at timestamptz not null default clock_timestamp());
    create or replace function net.http_post(url text, body jsonb default '{}'::jsonb, params jsonb default '{}'::jsonb, headers jsonb default '{}'::jsonb, timeout_milliseconds integer default 5000) returns bigint
    language plpgsql security definer set search_path = '' as $$
    declare v_id bigint;
    begin
      insert into net._dispatches (url, headers, body, timeout_milliseconds) values (url, headers, body, timeout_milliseconds) returning id into v_id;
      return v_id;
    end $$;
    revoke all on schema net from public, anon, authenticated;
  `);

  const files = fs.readdirSync(MIG_DIR).filter(f => f.endsWith('.sql')).sort();
  for (const file of files) {
    let sql = fs.readFileSync(path.join(MIG_DIR, file), 'utf8');
    if (file.includes('0045_gerador.sql')) {
      sql = sql.replace(/^create extension if not exists pg_net;\s*$/m, '');
    }
    psql(sql);
  }
}

const IDS = {
  prof: '46300000-0000-0000-0000-000000000001',
  pago: '46300000-0000-0000-0000-000000000011',
  cortesia: '46300000-0000-0000-0000-000000000012',
  semAcesso: '46300000-0000-0000-0000-000000000013',
  secret: '46300000-0000-0000-0000-000000000099',
};
const WORKER_SECRET = 'segredo-e2e-gerador-0046';

function seedE2EData(psql) {
  psql(`
    update private.catalogo_gerador46 set ativo=false where ativo;
    insert into private.catalogo_gerador46(edicao,hash_pacote,ativo,questoes)
      select 'GP47-TESTE',repeat('a',64),true,jsonb_agg(jsonb_build_object(
        'id','Q'||lpad(i::text,6,'0'),'ativa',true,'disciplina',case when i<=5 then 'fisica' else 'matematica' end,
        'tema',case when i<=5 then 'MRU' else 'Frações' end,'tipo','discursiva',
        'tempo_min',4,'preparacao',jsonb_build_object('enem',2),'dificuldade',case when i<=5 then 4 else 1 end))
      from generate_series(1,20) i;
    insert into auth.users (id, email) values
      ('${IDS.prof}', 'prof.e2e@local.invalid'),
      ('${IDS.pago}', 'pago.e2e@local.invalid'),
      ('${IDS.cortesia}', 'cortesia.e2e@local.invalid'),
      ('${IDS.semAcesso}', 'sem.e2e@local.invalid');
    insert into public.professores (user_id) values ('${IDS.prof}');
    insert into public.alunos (user_id, nome, email, ativo, cobranca_automatica) values
      ('${IDS.pago}', 'Ana Pago', 'pago.e2e@local.invalid', true, true),
      ('${IDS.cortesia}', 'Bruno Cortesia', 'cortesia.e2e@local.invalid', true, true),
      ('${IDS.semAcesso}', 'Carla Sem Acesso', 'sem.e2e@local.invalid', true, false);
    insert into vault.decrypted_secrets (id, name, decrypted_secret)
    values ('${IDS.secret}', 'gp46_e2e_secret', '${WORKER_SECRET}');
    insert into private.destino45 (url, segredo)
    values ('https://gp44-e2e.a.run.app/pdf', '${IDS.secret}');

    do $$
    declare v_hoje date := (statement_timestamp() at time zone 'America/Sao_Paulo')::date;
    begin
      insert into private.planos_pix (aluno_id, inicio, dia, valor, cliente, ativo) values
        ('${IDS.pago}', date_trunc('month', v_hoje)::date, 10, 25000, 'cus_e2e_pago', true),
        ('${IDS.cortesia}', date_trunc('month', v_hoje)::date, 10, 25000, 'cus_e2e_cort', true);
      insert into public.mensalidades (aluno_id, competencia, valor_centavos, vencimento, acesso_ate, asaas_cliente_id, pago_em) values
        ('${IDS.pago}', date_trunc('month', v_hoje)::date, 25000, v_hoje, statement_timestamp() + interval '20 days', 'cus_e2e_pago', statement_timestamp()),
        ('${IDS.cortesia}', date_trunc('month', v_hoje)::date, 25000, v_hoje, statement_timestamp() + interval '20 days', 'cus_e2e_cort', statement_timestamp());
    end $$;

    begin;
    set local role authenticated;
    set local request.jwt.claim.sub = '${IDS.prof}';
    select public.acessos_individuais43('${IDS.pago}', 'gerador', true, null, 'pago');
    select public.acessos_individuais43('${IDS.cortesia}', 'gerador', true, null, 'cortesia');
    commit;
  `);
}

function makeTestPdf(ids) {
  const body = `%PDF-1.4\n% Lista E2E Gerador 0046\n1 0 obj<< /Type /Catalog >>endobj\n% Questoes: ${ids.join(', ')}\n${'0'.repeat(120)}\n%%EOF\n`;
  return Buffer.from(body, 'utf8');
}

function processPendingDispatches(psql, lastDispatchIdRef) {
  const raw = psql(`
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'ticket', body->>'ticket') order by id), '[]'::jsonb)::text
    from net._dispatches
    where id > ${lastDispatchIdRef.value};
  `);
  const rows = JSON.parse(raw || '[]');
  for (const row of rows) {
    lastDispatchIdRef.value = Math.max(lastDispatchIdRef.value, row.id);
    const claimHash = crypto.createHmac('sha256', WORKER_SECRET).update('claim:' + row.ticket).digest('hex');
    const claimedRaw = psql(`
      begin;
      set local role anon;
      select coalesce(public.retirar_pdf44('${claimHash}')::text, 'null');
      commit;
    `);
    const claimed = JSON.parse(claimedRaw || 'null');
    if (!claimed) continue;
    assert.equal(claimed.edicao, claimed.ids.length===100?'GP47-CEM':'GP47-TESTE');
    const pdfBuf = makeTestPdf(claimed.ids);
    const pdfB64 = pdfBuf.toString('base64');
    const delivered = psql(`
      begin;
      set local role anon;
      select public.entregar_pdf44('${claimed.token}'::uuid, '${pdfB64}');
      commit;
    `);
    assert.equal(delivered, 't', 'worker deve entregar PDF valido via entregar_pdf44');
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function startHttpBridge(psql) {
  const state = {
    currentUser: IDS.pago,
    failNextGerar: false,
    autoWorker: true,
    gerarChaves: [],
    lastDispatchId: { value: 0 },
  };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');

    if (req.method === 'POST' && url.pathname.startsWith('/rpc/')) {
      const fn = url.pathname.slice('/rpc/'.length);
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        try {
          const args = body ? JSON.parse(body) : {};
          const blocos = JSON.stringify(args.p_blocos ?? []).replaceAll("'", "''");
          if (fn === 'previa_lista47') {
            const out=psql(`begin; set local role authenticated; set local request.jwt.claim.sub = '${state.currentUser}';
              select public.previa_lista47('${blocos}'::jsonb,${Boolean(args.p_repetir)}); commit;`);
            const data=JSON.parse(out);
            assert(!('ids' in data));
            res.writeHead(200, {'Content-Type':'application/json'});
            res.end(JSON.stringify({data,error:null}));
            return;
          }
          if (fn === 'gerar_lista47') {
            state.gerarChaves.push(args.p_chave);
            if (state.failNextGerar) {
              state.failNextGerar = false;
              res.writeHead(503, { 'Content-Type': 'application/json' });
              res.end(JSON.stringify({ error: { message: 'simulated network failure' } }));
              return;
            }
            const sql = `
              begin;
              set local role authenticated;
              set local request.jwt.claim.sub = '${state.currentUser}';
              select coalesce(public.gerar_lista47('${args.p_chave}'::uuid, '${blocos}'::jsonb, ${Boolean(args.p_repetir)}, ${Boolean(args.p_progressiva)})::text, 'null');
              commit;
            `;
            const out = psql(sql);
            if (state.autoWorker) processPendingDispatches(psql, state.lastDispatchId);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ data: JSON.parse(out || 'null'), error: null }));
            return;
          }
          if (fn === 'minhas_listas45' || fn === 'gabarito_lista49') {
            const pos = Number.isInteger(args.p_pos) ? args.p_pos : 'null';
            const param = args.p_id ? `'${args.p_id}'::uuid` : 'null::uuid';
            const sql = `
              begin;
              set local role authenticated;
              set local request.jwt.claim.sub = '${state.currentUser}';
              select coalesce(public.${fn}(${param}${fn==='gabarito_lista49'?','+pos:''})::text, 'null');
              commit;
            `;
            const out = psql(sql);
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ data: JSON.parse(out || 'null'), error: null }));
            return;
          }
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ data: null, error: { message: 'unknown rpc' } }));
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ data: null, error: { message: String(err.message || err) } }));
        }
      });
      return;
    }

    if (url.pathname === '/entrar.html' || url.pathname === '/') {
      const html = fs.readFileSync(path.join(ROOT, 'entrar.html'), 'utf8')
        .replace(
          /<script type="module" src="scripts\/portal\/entry\.mjs\?v=[0-9.]+"><\/script>/,
          `<script type="module">
            import { montarGerador } from '/scripts/portal/gerador.mjs?v=51';
            document.documentElement.classList.remove('portal-restoring');
            document.getElementById('login-view').hidden = true;
            document.getElementById('student-view').hidden = false;
            const client = {
              async rpc(name, args = {}) {
                const resp = await fetch('/rpc/' + name, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(args),
                });
                if (!resp.ok) return { data: null, error: new Error('HTTP ' + resp.status) };
                return resp.json();
              },
            };
            window.__gerador = montarGerador(client, { pollMs: 120, retryDelays: [150, 150] });
            const params = new URLSearchParams(location.search);
            const sid = params.get('sid') || 'pago';
            window.__gerador.abrirAluno(sid);
          </script>`,
        );
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    const rel = path.normalize(url.pathname).replace(/^\/+/, '');
    const abs = path.join(ROOT, rel);
    if (!abs.startsWith(ROOT) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(abs);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(abs).pipe(res);
  });

  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        state,
        close: () => new Promise(r => server.close(r)),
      });
    });
  });
}

async function checkNoOverflow(page, label) {
  const info = await page.evaluate(() => {
    const docOverflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const modal = document.getElementById('listas45');
    const modalOverflow = modal?.open ? (modal.scrollWidth - modal.clientWidth) : 0;
    return { docOverflow, modalOverflow };
  });
  assert.ok(info.docOverflow <= 1, `${label}: overflow horizontal da página (${info.docOverflow}px)`);
  assert.ok(info.modalOverflow <= 1, `${label}: overflow horizontal do modal (${info.modalOverflow}px)`);
}

(async () => {
  const pg = startPgCluster();
  let bridge;
  let browser;
  try {
    bootstrapAndMigrate(pg.psql);
    seedE2EData(pg.psql);
    bridge = await startHttpBridge(pg.psql);
    browser = await chromium.launch({ executablePath: CHROME_BIN });

    const pageErrors = [];
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', err => pageErrors.push(err.message));

    // =========================================================================
    // 1) Aluno Pago (cota 5): gerar lista, download real + primeira_autorizacao_download_em no PG
    // =========================================================================
    bridge.state.currentUser = IDS.pago;
    await page.goto(`${bridge.baseUrl}/entrar.html?sid=${IDS.pago}`);
    await page.waitForFunction(() => !document.getElementById('future-generator').disabled);
    await checkNoOverflow(page, '1440x900-closed');

    await page.click('#future-generator');
    await page.waitForFunction(() => document.getElementById('listas45').open);
    await page.waitForFunction(() => document.getElementById('cota45').textContent.includes('Pago · 0 de 5'));
    await page.waitForSelector('#temas47 input');
    await page.fill('#busca47','fisica');
    await page.click('#temas47 button');
    await page.fill('#busca47','fracoes');
    await page.check('#temas47 input');
    await page.fill('#busca47','');
    await page.waitForFunction(()=>document.querySelectorAll('#chips47 button').length===2);
    await page.click('#avancar47');
    await page.selectOption('[name=objetivo]','enem');
    await page.check('[name=progressiva]');
    await page.check('[value=grande]');
    await page.waitForFunction(()=>document.querySelector('#resumo47').textContent.includes('80 min'));
    assert(!(await page.textContent('#resumo47')).includes('Encontramos'));
    assert.match(await page.textContent('#distribuicao47'),/15 questões/);
    await page.selectOption('[name=dificuldade]','4');
    await page.waitForFunction(()=>document.querySelector('#resumo47').textContent.includes('Encontramos 5 das 20 questões previstas'));
    await page.check('[value=pequena]');
    await page.selectOption('[name=dificuldade]','2');
    await page.waitForFunction(()=>document.querySelector('#resumo47').textContent.includes('Ajuste'));
    assert(await page.isDisabled('#pedido45 button[type=submit]'));
    await page.selectOption('[name=dificuldade]','');
    await page.click('#avancar47');
    await page.waitForFunction(()=>document.querySelector('#resumo47').textContent.includes('24 min'));
    await checkNoOverflow(page, '1440x900-modal-open');
    if (process.env.GP_PREVIA47) {
      await page.setViewportSize({width:1440,height:1900});
      await page.locator('#listas45').screenshot({path:process.env.GP_PREVIA47});
      for (const i of [1,2,3]) {
        await page.click('#etapas47 button:nth-child('+i+')');
        await page.locator('#listas45').screenshot({path:process.env.GP_PREVIA47.replace('.png','-'+i+'.png')});
      }
      await page.setViewportSize({width:1440,height:900});
    }

    await page.click('#etapas47 button:last-child');
    await page.click('#pedido45 button[type=submit]');
    await page.waitForSelector('#historico45 button:has-text("Baixar PDF")');
    await page.waitForFunction(() => document.getElementById('cota45').textContent.includes('Pago · 1 de 5'));

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#historico45 button:has-text("Baixar PDF")'),
    ]);
    assert.match(download.suggestedFilename(), /^Lista-GP-[0-9a-f]{8}\.pdf$/);
    const dlPath = await download.path();
    const dlBytes = fs.readFileSync(dlPath);
    assert.equal(dlBytes.subarray(0, 5).toString('utf8'), '%PDF-');

    const row=JSON.parse(pg.psql(`select filtros from private.fila_listas44 where aluno='${IDS.pago}'`));
    assert.equal(row.ids.length,6);
    assert(row.ids.slice(0,3).every(id=>Number(id.slice(1))>5) && row.ids.slice(3).every(id=>Number(id.slice(1))<=5));
    assert.equal(row.blocos[0].conteudos.length,2);
    const replay=JSON.parse(pg.psql(`begin; set local role authenticated; set local request.jwt.claim.sub = '${IDS.pago}';
      select public.gerar_lista47('${bridge.state.gerarChaves[0]}','[{"quantidade":4}]',false,true); commit;`));
    assert.equal(replay.erro,'CHAVE_DIVERGENTE');
    const stamped = pg.psql(`select count(*) from private.fila_listas44 where aluno='${IDS.pago}' and primeira_autorizacao_download_em is not null;`);
    assert.equal(stamped, '1', 'primeira_autorizacao_download_em deve estar gravado no PG apos download');
    console.log('E2E-1 OK: Aluno Pago gerou, baixou PDF válido e gravou primeira_autorizacao_download_em no PG');

    // =========================================================================
    // 2) Falha de rede no gerar_lista45 + RELOAD COMPLETO + reenvio com mesma p_chave (sessionStorage)
    // =========================================================================
    bridge.state.gerarChaves.length = 0;
    bridge.state.failNextGerar = true;
    await page.click('#etapas47 button:last-child');
    await page.click('#pedido45 button[type=submit]');
    await page.waitForFunction(() => document.getElementById('aviso45').textContent.includes('Não consegui confirmar o pedido'));
    assert.equal(bridge.state.gerarChaves.length, 1);
    const chaveAntesReload = bridge.state.gerarChaves[0];

    const savedInStorage = await page.evaluate(sid => sessionStorage.getItem('portal-gp:gerador-chave:' + sid), IDS.pago);
    assert.ok(savedInStorage && savedInStorage.includes(chaveAntesReload), 'chave pendente deve estar no sessionStorage antes do reload');

    // Reload completo da página
    await page.reload();
    await page.waitForFunction(() => !document.getElementById('future-generator').disabled);
    await page.click('#future-generator');
    await page.waitForFunction(() => document.getElementById('listas45').open);
    await page.click('#etapas47 button:last-child');
    await page.click('#pedido45 button[type=submit]');
    await page.waitForFunction(() => document.getElementById('cota45').textContent.includes('Pago · 2 de 5'));

    assert.equal(bridge.state.gerarChaves.length, 2);
    assert.equal(bridge.state.gerarChaves[1], chaveAntesReload, 'reenvio após reload deve reutilizar a MESMA p_chave');
    const totalPago = pg.psql(`select count(*) from private.fila_listas44 where aluno='${IDS.pago}' and estado='concluido';`);
    assert.equal(totalPago, '2', 'deve haver exatamente 2 listas concluídas (0 duplicação)');
    console.log('E2E-2 OK: Falha de rede + reload completo reutilizou p_chave do sessionStorage sem duplicação');

    // =========================================================================
    const qrId = pg.psql(`select id from private.fila_listas44 where aluno='${IDS.pago}' and estado='concluido' limit 1`);
    const qrLink = `${bridge.baseUrl}/entrar.html?sid=${IDS.pago}&lista=${qrId}`;
    pg.psql(`insert into private.gabaritos49
      select 'GP47-TESTE',repeat('a',64),'Q'||lpad(i::text,6,'0'),4,'B',
      decode('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA','base64')
      from generate_series(1,20) i`);
    assert.equal(pg.psql(`select has_table_privilege('authenticated','private.gabaritos49','select')
      or has_function_privilege('anon','public.gabarito_lista49(uuid,integer)','execute')`),'f');
    await page.goto(qrLink);
    const linha = page.locator('#itens49 section').first();
    await linha.waitFor({timeout:5000});
    assert.equal(await page.locator('#listas45').isVisible(),false);
    assert.equal(await linha.locator('img').count(),0);
    await linha.getByText('Ver resposta correta').click();
    await linha.locator('p').waitFor({timeout:5000});
    assert.match(await linha.locator('p').textContent(),/correta: B/);
    await linha.locator('img').waitFor({timeout:5000});
    await page.setViewportSize({width:360,height:800});
    assert(await page.locator('#correcao49').evaluate(d=>d.scrollWidth<=d.clientWidth));
    bridge.state.currentUser = IDS.cortesia;
    await linha.getByText('Ocultar resposta').click();
    await linha.getByText('Ver resposta correta').click();
    await page.waitForFunction(()=>document.getElementById('placar49').textContent.includes('indisponível'));
    assert.equal(await page.locator('#itens49 section').count(),0);
    bridge.state.currentUser = IDS.pago;
    await page.click('#correcao49 button');
    await page.click('#future-generator');
    await page.click('#listas45 form[method=dialog] button');
    await page.route('https://www.youtube-nocookie.com/**',route=>route.fulfill({body:'<html></html>',contentType:'text/html'}));
    await page.evaluate(async()=>{
      const {montarCorrecao}=await import('/scripts/portal/correcao49.mjs');
      const consulta={eq(){return this},maybeSingle(){return {data:{youtube_id:'Simulado_01'}}}};
      await montarCorrecao({
        rpc:async()=>({data:[{aula:'teste'},{}]}),
        from:()=>({select:()=>consulta})
      }).abrir('simulado');
    });
    assert.match(await linha.locator('iframe').getAttribute('src'),/embed\/Simulado_01$/);
    await page.selectOption('#itens49 select','1');
    assert.equal(await linha.locator('iframe').count(),0);
    assert.match(await linha.textContent(),/Ainda não há vídeo/);
    await page.click('#correcao49 button');
    await page.click('#future-generator');
    await page.click('#listas45 form[method=dialog] button');
    await page.click('#history-lists');
    assert.equal(await page.locator('#pedido45').isVisible(),false);
    assert.equal(await page.locator('#titulo45').textContent(),'Histórico de listas');
    assert.equal(await page.locator('#historico45>div').count(),2);
    await page.locator('#historico45').getByText('Gabarito').first().click();
    await page.locator('#itens49 select').waitFor({timeout:5000});
    await page.click('#correcao49 button');
    await page.click('#listas45 form[method=dialog] button');
    await page.click('#future-generator');
    assert(await page.locator('#pedido45').isVisible());
    console.log('QR49 OK titular, troca de sessão e vídeo simulado');
    // 3) Downgrade e revogação em trânsito no PG refletidos na interface
    // =========================================================================
    pg.psql(`
      begin;
      set local role authenticated;
      set local request.jwt.claim.sub = '${IDS.prof}';
      select public.acessos_individuais43('${IDS.pago}', 'gerador', true, null, 'cortesia');
      commit;
    `);
    await page.evaluate(() => window.__gerador.sincronizar());
    await page.waitForFunction(() => document.getElementById('cota45').textContent.includes('Cortesia · 2 de 3'));

    pg.psql(`
      begin;
      set local role authenticated;
      set local request.jwt.claim.sub = '${IDS.prof}';
      select public.acessos_individuais43('${IDS.pago}', 'gerador', false);
      commit;
    `);
    await page.evaluate(() => window.__gerador.sincronizar());
    await page.waitForFunction(() => !document.getElementById('listas45').open && document.getElementById('future-generator').disabled);
    assert(await page.locator('#history-lists').isHidden());
    console.log('E2E-3 OK: Downgrade Pago->Cortesia e revogação em trânsito refletidos imediatamente na UI');

    // =========================================================================
    // 4) Troca de perfil (Aluno Cortesia -> logout -> Aluno sem acesso)
    // =========================================================================
    bridge.state.currentUser = IDS.cortesia;
    await page.goto(`${bridge.baseUrl}/entrar.html?sid=${IDS.cortesia}`);
    await page.waitForFunction(() => !document.getElementById('future-generator').disabled);
    await page.click('#future-generator');
    await page.waitForFunction(() => document.getElementById('cota45').textContent.includes('Cortesia · 0 de 3'));
    await page.click('#etapas47 button:last-child');
    await page.click('#pedido45 button[type=submit]');
    await page.waitForFunction(() => document.getElementById('cota45').textContent.includes('Cortesia · 1 de 3'));

    // Injeta chave pendente e simula logout + login de outro aluno sem acesso
    await page.evaluate(sid => {
      sessionStorage.setItem('portal-gp:gerador-chave:' + sid, JSON.stringify({ p_chave: '00000000-0000-4000-8000-000000000099', p_quantidade: 3, p_repetir: false, criadoEm: Date.now() }));
      window.__gerador.fechar();
    }, IDS.cortesia);
    const leakedKey = await page.evaluate(sid => sessionStorage.getItem('portal-gp:gerador-chave:' + sid), IDS.cortesia);
    assert.equal(leakedKey, null, 'fechar() deve remover chave do sessionStorage');

    bridge.state.currentUser = IDS.semAcesso;
    await page.evaluate(sid => window.__gerador.abrirAluno(sid), IDS.semAcesso);
    await page.waitForFunction(() => document.getElementById('future-generator').disabled && document.getElementById('historico45').children.length === 0);
    assert.equal(await page.evaluate(() => document.getElementById('listas45').open), false);
    console.log('E2E-4 OK: Troca de perfil isolou histórico, modal e sessionStorage');

    // =========================================================================
    // 5) Fila parada (>120s) + PDF expirado (limpar_pdfs_expirados46) + Viewport 360x800
    // =========================================================================
    pg.psql(`
      insert into private.fila_listas44 (aluno, chave, filtros, estado, criado_em, ticket)
      values (
        '${IDS.cortesia}', gen_random_uuid(),
        jsonb_build_object('ids', array['Q000020'], 'repetir', true, 'edicao', 'GP47-TESTE'),
        'pendente', statement_timestamp() - interval '135 seconds', 'ticket-parado-e2e'
      );
      update private.fila_listas44
         set concluido_em = statement_timestamp() - interval '35 days'
       where aluno = '${IDS.cortesia}' and estado = 'concluido';
      select private.limpar_pdfs_expirados46(30);
    `);

    await page.setViewportSize({ width: 360, height: 800 });
    bridge.state.currentUser = IDS.cortesia;
    await page.goto(`${bridge.baseUrl}/entrar.html?sid=${IDS.cortesia}`);
    await page.waitForFunction(() => !document.getElementById('future-generator').disabled);
    await checkNoOverflow(page, '360x800-closed');

    await page.click('#future-generator');
    await page.waitForFunction(() => document.getElementById('listas45').open);
    await page.waitForFunction(() => {
      const txt = document.getElementById('historico45').textContent || '';
      return txt.includes('Falhou, sem consumir cota') && txt.includes('PDF expirado · histórico mantido');
    });
    const btnsAfterExpire = await page.locator('#historico45 button').count();
    assert.equal(btnsAfterExpire, 0, 'PDF expirado não deve exibir botão de download quebrado');
    await page.click('#etapas47 button:last-child');
    await page.waitForSelector('#pedido45 button[type=submit]:enabled');
    const submitDisabled = await page.locator('#pedido45 button[type=submit]').isDisabled();
    assert.equal(submitDisabled, false, 'fila parada expirada não pode travar o botão Gerar PDF');
    await checkNoOverflow(page, '360x800-modal-open');
    console.log('E2E-5 OK: Fila parada expirou sem travar, PDF expirado renderizou sem botão e 360x800 passou com 0 overflow');

    pg.psql(`
      update private.catalogo_gerador46 set ativo=false where ativo;
      insert into private.catalogo_gerador46(edicao,hash_pacote,ativo,questoes)
        select 'GP47-CEM',repeat('b',64),true,jsonb_agg(jsonb_build_object(
          'id','Q'||lpad((100+i)::text,6,'0'),'ativa',true,'disciplina','fisica',
          'tema','Tema '||(i%25),'tipo','discursiva','tempo_min',3,'dificuldade',2))
        from generate_series(1,100) i;`);
    await page.reload();
    await page.click('#future-generator');
    await page.click('#avancar47');
    await page.check('[value=grande]');
    await page.waitForFunction(()=>document.querySelector('#resumo47').textContent.includes('100 questões'));
    await page.click('#avancar47');
    await page.click('#pedido45 button[type=submit]');
    await page.waitForSelector('#historico45 button:has-text("Baixar PDF")');
    const cem=JSON.parse(pg.psql(`select filtros from private.fila_listas44 where filtros->>'edicao'='GP47-CEM' and estado='concluido'`));
    assert.equal(new Set(cem.ids).size,100);
    console.log('E2E-6 OK: 25 temas, 100 questões distintas, fila e entrega');
    assert.deepEqual(pageErrors, [], `Erros de página inesperados: ${pageErrors.join('; ')}`);
    // Exercita o componente isolado sem conceder papel docente à sessão de aluno.
    await page.evaluate(async () => {
      const {mountCoverage} = await import('/scripts/portal/professor.mjs?v=52');
      const panel = document.querySelector('#coverage52').cloneNode(true);
      document.body.replaceChildren(panel);
      mountCoverage(panel, {coverage: async () => [
        {id:'Q000016',disciplina:'matematica',tema:'Propriedades matemáticas',video:true},
        {id:'Q000093',disciplina:'matematica',tema:'Frações',video:false},
      ]});
    });
    await page.click('#coverage52 summary');
    await page.fill('#coverage52 input','fracoes');
    await page.selectOption('#coverage52 select','false');
    await page.waitForSelector('#coverage52 li');
    assert.equal(await page.locator('#coverage52 li').count(),1);
    assert.match(await page.innerText('#coverage52 li'),/Q000093/);
    for (const width of [360,1440]) {
      await page.setViewportSize({width,height:800});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    }
    console.log('COBERTURA52 UI OK');
    console.log('==> OK: E2E Chromium + PG 16.16 real concluído sem erros (1440x900 e 360x800).');
  } finally {
    if (browser) await browser.close();
    if (bridge) await bridge.close();
    pg.stop();
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
