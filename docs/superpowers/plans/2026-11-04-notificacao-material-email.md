# Notificação por E-mail de Novos Materiais — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Notificar alunos por e-mail com mensagem limpa e personalizada sempre que novos materiais forem publicados no portal do professor.

**Architecture:** Adicionar a ação `notificar-material` na Edge Function `gerenciar-alunos` com envio via SMTP seguro e template com primeiro nome; acionar o envio a partir do frontend no término do lote de publicações de forma não-bloqueante; testes automatizados isolados com mock de mailer.

**Tech Stack:** JavaScript ESM, Deno (Edge Functions), Node.js (test runner), HTML/CSS.

**Spec:** docs/superpowers/specs/2026-11-04-notificacao-material-email-design.md

## Global Constraints
- Sem expor códigos ou nomes técnicos dos arquivos PDF.
- Notificação não-bloqueante: falha no envio de e-mail nunca reverte materiais já salvos.
- Suíte de testes locais 100% offline (sem rede, sem envio real de e-mails, sem segredos).
- Preservar autenticação, RLS e isolamento existente de dados de alunos.

---

### Task 1: Ação `notificar-material` na Edge Function
**Files:**
- Modify: `supabase/functions/gerenciar-alunos/handler.mjs`
- Test: `tests/portal/convites.test.mjs`

**Interfaces:**
- Input: `POST /functions/v1/gerenciar-alunos` com `{ action: 'notificar-material', student_ids: string[] }`
- Output: 200 `{ ok: true, enviados: number }` ou 200 `{ ok: false, warning: string }`
- `mailer.send({ to, subject, html })`: interface injetável no `createHandler`

- [ ] **Step 1: Escrever testes com falha para a ação `notificar-material`**
  - Rejeição para não-professores (403) ou chamadas não autenticadas (401).
  - Validação de entrada: `student_ids` ausente, não-array ou com UUIDs inválidos (400).
  - Envio correto de e-mail para destinatários ativos com primeiro nome no template.
  - Fallback para "Olá!" quando o nome for vazio.
  - Resposta segura e tolerante caso `mailer` não esteja configurado.
- [ ] **Step 2: Executar testes e verificar falha das novas asserções**
- [ ] **Step 3: Implementar a ação `notificar-material` em `handler.mjs`**
  - Validar autorização e payload.
  - Consultar dados dos alunos ativos por `findStudentById`.
  - Montar o template com saudação e link para `conta.html`.
  - Acionar `mailer.send` para cada aluno ativo.
- [ ] **Step 4: Executar `npm test` e confirmar aprovação**

---

### Task 2: Adaptador SMTP no Deno e Documentação
**Files:**
- Modify: `supabase/functions/gerenciar-alunos/index.ts`
- Modify: `docs/area-do-aluno-configuracao.md`

**Interfaces:**
- Leitura de `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` do ambiente Deno.
- `mailer` construído e passado a `createHandler({ auth, db, mailer, allowedOrigins })`.

- [ ] **Step 1: Adicionar leitura de configurações SMTP em `index.ts`**
  - Configurar cliente SMTP Deno (ou envio via transporte seguro) quando as variáveis existirem.
  - Se variáveis não existirem, passar `mailer = null` com aviso seguro em log.
- [ ] **Step 2: Atualizar documentação `docs/area-do-aluno-configuracao.md`**
  - Documentar os nomes das variáveis SMTP para configuração segura no painel do Supabase.
- [ ] **Step 3: Verificar checagem estática com `node --check`**

---

### Task 3: Integração no Frontend (API e Painel do Professor)
**Files:**
- Modify: `scripts/portal/api.mjs`
- Modify: `scripts/portal/professor.mjs`
- Test: `tests/portal/professor.test.mjs`
- Test: `tests/portal/professor-dom.test.mjs`

**Interfaces:**
- `api.notifyMaterial(studentIds)`: invoca `admin('notificar-material', { student_ids: studentIds })`.
- Fluxo de publicação no `professor.mjs`: dispara notificação agregada para a união dos alunos após o lote.

- [ ] **Step 1: Escrever testes com falha para `api.notifyMaterial` e painel do professor**
  - Chamar `notifyMaterial` após a submissão e publicação do lote.
  - Confirmar que falha no `notifyMaterial` não reverte materiais já publicados.
- [ ] **Step 2: Executar testes e verificar falhas esperadas**
- [ ] **Step 3: Implementar `api.notifyMaterial` em `scripts/portal/api.mjs`**
- [ ] **Step 4: Atualizar `materialForm.addEventListener('submit', ...)` em `scripts/portal/professor.mjs`**
  - Coletar destinatários únicos do lote.
  - Chamar `api.notifyMaterial` após os arquivos serem publicados.
  - Exibir mensagem clara de sucesso (ex: "X arquivo(s) publicado(s). Alunos notificados por e-mail.").
- [ ] **Step 5: Executar a suíte completa de testes (`npm test`) e garantir 100% de aprovação**

---

### Task 4: Atualização do Vault e Registro
**Files:**
- Modify: `/mnt/HD 4TB/IA's/Codex e Antigravity/Projetos/profgabrielpiovesana/todo.md`
- Modify: `/mnt/HD 4TB/IA's/Codex e Antigravity/Projetos/profgabrielpiovesana/status.md`
- Create: `/mnt/HD 4TB/IA's/Codex e Antigravity/Projetos/profgabrielpiovesana/sessoes/YYYY-MM-DD-HHMMSS-gemini.md`

- [ ] **Step 1: Atualizar `todo.md` e `status.md` no vault preservando todas as frentes ativas**
- [ ] **Step 2: Criar a nota de sessão com evidências completas e testes executados**
