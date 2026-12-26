# Indicações e Descontos Recorrentes — Implantação, Arquitetura e Reversão (`0036`)

> **Estado em 26/12/2026** — Migração 0036 aplicada ao Supabase após duas execuções locais com PostgreSQL 16.16 e Chromium. A prévia de remoção de ajuste preserva os dados até a confirmação. Alterações posteriores na aba Pagamentos sincronizam o ajuste mensal. Avisos externos permanecem simulados.
>
> **Regra de publicação e privacidade:** Não incluir chaves, tokens, cadastros ou dados pessoais reais em fixtures, validações, logs ou documentação. Nunca executar `supabase db push` em lote nem alterar migrações publicadas (`0001`–`0035`).

---

## 1. Arquitetura Atualizada da `0036` (Pós-Revisão `IND-02`)

Na base publicada `611547d`, `supabase/migrations/` contém `0001`–`0022`, `0024`–`0030` e `0032`–`0035` (`0023` e `0031` não existem no repositório). A migração `supabase/migrations/202612260036_indicacoes_descontos_recorrentes.sql` é **100% aditiva e idempotente** (re-executável sem erro) e integra o motor de benefícios ao fluxo real de emissão Pix e matrículas sem alterar nenhuma migração anterior.

### 1.1 As 11 tabelas privadas (RLS + revogação total)

Todas as 11 tabelas abaixo são criadas no schema `private` com **`ENABLE ROW LEVEL SECURITY`**, **`FORCE ROW LEVEL SECURITY`** e **`REVOKE ALL FROM public, anon, authenticated, service_role`** (o acesso ocorre exclusivamente via funções `SECURITY DEFINER` com `SET search_path = ''`, cujo papel owner possui `BYPASSRLS`, padrão do papel `postgres` no Supabase):

| Tabela (`private.*`) | Finalidade | Garantias Principais |
| :--- | :--- | :--- |
| `indicacoes_feriados` | Calendário configurável de feriados (`nacional`, `estadual`, `municipal`) | PK `(data, escopo, uf, municipio)`; valida UF/município por escopo; usado em `proximo_dia_util_ind36` com referência geográfica explícita (`uf`/`municipio`, default `MG`/`congonhas`) |
| `planos_base_beneficios36` | Metadados por aluno: `valor_bruto_centavos`, `base_confiavel`, `origem_base`, `recesso_julho`, `reserva_julho_pct`, `retorno_agosto_confirmado`, `modalidade`, `turma_id`, `uf`, `municipio` | Distingue explicitamente contratos legados × contratos com recesso (contratos 2027 com termo aceito exigem `recesso_julho = true`, rejeitando `false` com `RECESSO_OBRIGATORIO_CONTRATO27`), guarda a referência geográfica (`MG`/`congonhas` por padrão) e protege contra desconto sobre renovação líquida (`origem_base ∈ {'matricula27_tabela', 'docente_confirmada', 'legado_ambiguo', 'renovacao_liquida'}`) |
| `matricula_beneficios36` | Vínculo real com `private.matricula_link27(oferta)`: modalidade, `turma_id`, valor de tabela, valor de renovação, valor bruto, ajuste manual, 1º mês, renovação bruta confirmada, `recesso_julho` e `beneficios_declarados` | Sincronizada automaticamente pelo trigger `trg_matricula27_beneficios36` na inserção e na transição para `situacao = 'paga'` |
| `indicacoes_vinculos` | Vínculos de `indicacao_comum`, `organizador_turma` e `irmaos` com status, `competencia_inicial`/`final`, `perda_confirmada_ciclo`, `perda_origem_competencia`, `regularizado_em`/`competencia`, `reativar_subsequente`, `origem_legado_ambigua` e `versao` | Índices únicos parciais impedem duplicação de vínculo ativo, dupla atribuição de indicado (`indicacao_comum` e `organizador_turma` por turma) e par invertido de irmãos (`least`/`greatest` em `indicacoes_vinculos_irmaos_par_ativo_uidx`) |
| `indicacoes_eventos_financeiros` | Ledger idempotente de eventos (`PAGAMENTO_CONFIRMADO`, `ESTORNO_CONFIRMADO`, `REGULARIZADO`, `VERIFICACAO_ATRASO`, `CANCELADO`, `REATIVADO`) com `evento_id`, `payload_hash`, `competencia`, `vencimento_nominal`, `data_efetiva` | Permite replay idempotente, detecção de payload divergente e reconciliação determinística para eventos fora de ordem |
| `beneficios_competencia_params36` | Parâmetros efetivos aprovados pelo docente por `(aluno_id, competencia)`: `base_centavos`, `ajuste_manual_centavos`, `arredondamento` | Separa simulação (`previa_competencia`, somente leitura) de decisão efetiva (`recalcular_competencia`), sendo lida por `private.reservar_pix` e reavaliações de elegibilidade sem descartar o ajuste mensal; suporta semântica explícita de **manter** (em branco sem `limpar_ajuste`), **apagar** (`limpar_ajuste: true`) e **substituir** (`ajuste_manual_centavos` preenchido) |
| `beneficios_competencia` | Snapshot calculado por `(aluno_id, competencia)`: base bruta, ajuste manual, base ajustada, programa, percentual, desconto, total, flags (`requer_conferencia_legado`, `fora_faixa_pix`, `requer_conferencia_docente`, `bloquear_pix`, `recesso_julho`, `divergencia_pix`), `pix_emitido_centavos` e `status_competencia` | Estados fechados: `calculada`, `congelada_pix`, `divergencia_pix`, `aguardando_conferencia_legado`, `aguardando_conferencia_valor`, `aguardando_conferencia_base`, `aguardando_retorno_agosto`, `recesso_preservado` |
| `beneficios_historico` | Trilha de auditoria append-only (`antes_json`, `depois_json`, `acao`, `origem`, `motivo`, `autor_id`, `acao_key`) | Protegida pelo trigger `trg_beneficios_historico_append_only` (`bloquear_mutacao_beneficios_historico`), que rejeita `UPDATE` e `DELETE` |
| `avisos_beneficio` | Avisos internos anonimizados ao aluno (`aviso_id = 'aviso_ben_' || sha256_16`, `anonimizado = true`, `canal_externo_simulado`, `status_simulacao`) | ID determinístico **sem `acao_key`** garante aviso interno único por transição, com texto neutro e zero PII de terceiros |
| `indicacoes_acoes_idem` | Controle de idempotência das ações de escrita de `public.indicacoes_painel` por `(acao_key, acao, payload_hash, resultado_json)` | Replay com mesmo `acao_key` + mesmo payload retorna resultado salvo (`replay: true`); payload divergente falha com `ACAO_KEY_DIVERGENTE` |
| `reservas_julho36` | Controle da reserva opcional de vaga de julho por `(aluno_id, ano)`: `base_bruta_centavos`, `percentual` (padrão `20%`), `valor_centavos`, `modalidade`, `fatura_id` (avulsa em `public.mensalidades`), `preserva_acesso_ate` e `status` | Sincronizada automaticamente por `trg_reserva_julho36_pagamento` em `public.mensalidades` (`emitida` → `paga` / `cancelada` / `estornada`) |

### 1.2 Integração atômica com `private.reservar_pix(hoje date)` e ordem de locks

A emissão automática de mensalidades (`private.reservar_pix(hoje date)`) foi integrada diretamente ao motor `private.calcular_beneficio_competencia36(...)` **na mesma transação**, eliminando a divergência entre o valor calculado em `beneficios_competencia` e o valor emitido em `public.mensalidades`:

1. **Ordem consistente de locks** (aplicada uniformemente em `private.reservar_pix`, `private.calcular_beneficio_competencia36` e `public.indicacoes_painel`):
   ```text
   (1) pg_advisory_xact_lock(36012027)  →  (2) public.alunos  →  (3) private.planos_pix
   ```
   Previne deadlocks e serializa a disputa entre atualização de vínculo/recalculo e emissão automática do Pix.
2. **Emissão atômica por competência (`m` atual e `m + 1`, com antecedência de 5 dias `hoje >= d - 5`):**
   - Preserva integralmente qualquer mensalidade regular já emitida e não cancelada/estornada (replay idempotente; nunca reescreve fatura existente nem toca cobranças avulsas);
   - Executa `private.calcular_beneficio_competencia36(..., p_persistir => true, p_referencia_data => hoje)`;
   - **Bloqueia emissão automática** (`continue` sem inserir em `public.mensalidades`, `fila_pix` ou `links_pix`) sempre que `bloquearPix = true`, `totalCentavos IS NULL`, `totalCentavos NOT BETWEEN 500 AND 1000000` ou `statusCompetencia` estiver em `recesso_preservado`, `aguardando_conferencia_legado`, `aguardando_conferencia_valor` ou `aguardando_conferencia_base`;
   - Quando apta, grava a fatura em `public.mensalidades` com o `totalCentavos` exato, enfileira em `private.fila_pix` (e gera token em `private.links_pix` se `cliente IS NULL`) e marca `beneficios_competencia` como `congelada_pix` (`pix_emitido_centavos = v_valor`, `divergencia_pix = false`).
3. **Ordem de cálculo (em centavos, aritmética `numeric` exata):**
   - **(1) Base bruta contratada** → **(2) Ajuste manual absoluto opcional** (compatível com `proposta27.mjs` e `private.valores_pix`; nunca sobrescreve se omitido) → **(3) Somente o maior desconto elegível** (sem acumulação; desempate `indicacao_comum > organizador_turma > irmaos`), aplicado exclusivamente sobre `base_ajustada_centavos` com arredondamento configurável (`nearest` padrão, `floor` ou `ceil`).

### 1.3 Proteção contra renovação líquida, base não confiável e faixa Pix

- **Renovação contratada (bruta) vs. renovação líquida (`aguardando_conferencia_base`):**
  - No formulário de liberação (`scripts/campanhas/liberar27.mjs`), `calendario._beneficios36` envia explicitamente `valor_tabela_centavos`, `valor_renovacao_centavos` (`null` quando em branco), `valor_bruto_centavos` (`valor ?? p.valores.base`, preservando a renovação negociada sem sobrescrever com a tabela), `desconto_liquido_em_renovacao` e `renovacao_bruta_confirmada`.
  - O motor consulta primeiro `private.planos_base_beneficios36` (confirmada pela matrícula ou pelo docente), depois `private.matricula_beneficios36` / `calendario->'_beneficios36'`, diferenciando renovação recorrente negociada (bruta) de valor já descontado (líquido).
  - Se `origem_base ∈ {'legado_ambiguo', 'renovacao_liquida'}`, `base_confiavel = false`, `valor_bruto_centavos IS NULL`, ou se houver indício de renovação já descontada em turma (`turma-*` com valor `< 25000` e vínculo ativo sem bruto explícito), o cálculo bloqueia a emissão (`bloquear_pix = true`, `requer_conferencia_docente = true`, `status_competencia = 'aguardando_conferencia_base'`) até confirmação docente via `configurar_plano_beneficio`.
- **Recesso obrigatório em contratos 2027 (`RECESSO_OBRIGATORIO_CONTRATO27`):**
  - Contratos gerados pelo termo 2027 (`termo27.mjs` / `liberar27.mjs`) possuem recesso integral obrigatório em julho (`recesso_julho: true` fixo no envio e bloqueio no servidor com `RECESSO_OBRIGATORIO_CONTRATO27` caso se tente desativar o recesso para contrato 2027 aceito). Para competências de agosto em diante sem confirmação de retorno, o status é `aguardando_retorno_agosto` (sem emissão de Pix).
- **Referência geográfica explícita do calendário (`uf`/`municipio`):**
  - Cálculo de vencimento efetivo, corte `D+3` e emissão `private.reservar_pix` utilizam a referência geográfica explícita (`uf` e `municipio`, padrão `MG` e `congonhas`, configurável por aluno em `configurar_plano_beneficio`), evitando que feriados de outros estados ou municípios alterem vencimentos fora do escopo.
- **Faixa Pix `500`–`1000000` centavos sem arredondamento para o piso (`aguardando_conferencia_valor`):**
  - Se o valor final apurado após o desconto ficar fora de `500..1000000` centavos (ex.: `R$ 5,00` com `10%` = `R$ 4,50` / `450` centavos), o servidor **nunca arredonda nem eleva para o piso de `500` centavos**.
  - A competência é persistida com `total_centavos = 450`, `fora_faixa_pix = true`, `requer_conferencia_docente = true`, `bloquear_pix = true` e `status_competencia = 'aguardando_conferencia_valor'`, gerando aviso interno de conferência docente e **sem emitir Pix** (verificado tanto no servidor quanto na UI).

### 1.4 Elegibilidade real, matrícula (`matricula_link27`) e organizador de turma

- **Primeira mensalidade quitada (`private.primeira_competencia_paga_ind36`):**
  - Apura a menor competência efetivamente paga (`pago_em IS NOT NULL`, não estornada e não cancelada, respeitando o relógio simulado `p_ref_data`), considerando tanto mensalidades regulares em `public.mensalidades` quanto a primeira mensalidade da matrícula confirmada em `private.matricula_link27` (`situacao = 'paga'` + `fila27.estado = 'confirmado'`).
  - Em **`indicacao_comum`**: exige `primeira_competencia_paga_ind36 IS NOT NULL` e aplica o desconto **somente a partir da competência seguinte** (`v_comp >= v_primeira_paga + 1 mês`). Aluno sem pagamento confirmado produz `0%`.
- **Integração real com `matricula_link27` (`trg_matricula27_beneficios36`):**
  - Dispara em `AFTER INSERT OR UPDATE OF situacao ON private.matricula_link27` via `private.sincronizar_matricula27_beneficios36()`.
  - Registra os metadados contratuais em `private.matricula_beneficios36` (modalidade, `turma_id` via `fila27.escolhido` ou `_beneficios36`, valor bruto, ajuste manual, recesso de julho) e, quando `situacao = 'paga'`, popula `private.planos_base_beneficios36` (marcando `renovacao_liquida` quando não há base bruta inequívoca) e ativa vínculos declarados (nunca depende de link manual para o painel).
  - Também disponível para vinculação/reconciliação docente explícita pela ação `vincular_matricula_beneficios`.
- **Organizador de turma (`organizador_turma`):**
  - Exige `turma_id` não vazio, **1ª mensalidade quitada** do indicado, matrícula efetiva na mesma turma tanto do **organizador** quanto de cada **indicado** (`private.aluno_matriculado_turma_ind36`, checando `matricula_link27` + `fila27.escolhido` confirmado ou `planos_base_beneficios36.turma_id` com 1ª mensalidade paga) e **adimplência real de ambos** (organizador e indicados) via `private.avaliar_adimplencia_ind36`.
  - Faixas exclusivas por turma: `2` indicados elegíveis = `5%`, `3` = `10%`, `4+` = `15%` (revisão mensal).

### 1.5 Adimplência, corte em `D+3`, regularização provada, eventos fora de ordem e avisos únicos

```mermaid
flowchart LR
    V0["D0: Vencimento Efetivo<br/>(dia util pos FDS/feriado)"] --> D1["D1 e D2:<br/>Tolerancia (diasAtraso 1..2)"]
    D1 -- "Pagamento/Regularizacao<br/>ate D2" --> OK["Elegivel:<br/>beneficio mantido"]
    D1 -- "Sem pagamento ou estorno<br/>em D3+" --> PC["D3+: Perda confirmada<br/>(diasAtraso >= 3)"]
    PC --> C1["Ciclo perdido (M+1):<br/>beneficio BLOQUEADO<br/>(preservado mesmo com regularizacao)"]
    C1 -- "Quitacao PROVADA e<br/>reativar_subsequente = true" --> C2["Ciclo subsequente (M+2):<br/>beneficio RETOMADO"]
    C1 -- "Sem quitacao provada ou<br/>reativar_subsequente = false" --> MAN["Permanece bloqueado<br/>(0% para o vinculo)"]
```

- **Vencimento efetivo e tolerância (`private.proximo_dia_util_ind36`, `private.avaliar_adimplencia_ind36`):**
  - Prorroga vencimento nominal que caia em sábado, domingo ou feriado ativo em `private.indicacoes_feriados` para o próximo dia útil, sem deslocar o dia de referência dos meses seguintes (meses curtos: `31/01 → 28/02 → 31/03`).
  - `D0` = vencimento efetivo; `D+1`/`D+2` = tolerância (`em_tolerancia`); `D+3` (`diasAtraso >= 3`) sem quitação válida (ou após estorno/cancelamento) confirma a perda daquele vínculo específico.
- **Independência proporcional (`3 → 2`):**
  - Cada vínculo (`indicacao_id`) é avaliado independentemente: a perda ou cancelamento de 1 indicado reduz o benefício proporcionalmente (ex.: de `30%` para `20%`), sem derrubar os demais vínculos adimplentes.
- **Regularização provada após perda confirmada (`vinculo_elegivel_ciclo_ind36`, `reconciliar_vinculos_aluno_ind36`):**
  - Confirmada a perda no ciclo `perda_confirmada_ciclo` (ex.: abril), o ciclo perdido permanece bloqueado (`false`) mesmo se houver pagamento tardio.
  - No ciclo subsequente (ex.: maio), o vínculo **só** recupera elegibilidade se `reativar_subsequente = true` **e** existir **prova real de quitação/regularização** a partir de `perda_origem_competencia`:
    1. `regularizado_em` registrado com `regularizado_competencia <= v_comp`, **ou**
    2. mensalidade regular efetivamente paga (`pago_em IS NOT NULL`, sem estorno/cancelamento, `<= p_ref_data`), **ou**
    3. evento `REGULARIZADO` em `private.indicacoes_eventos_financeiros` sem `ESTORNO_CONFIRMADO`/`CANCELADO` posterior.
  - Sem quitação provada, maio e ciclos seguintes permanecem em `0%` para aquele vínculo. Cancelamento definitivo (`CANCELADO`) é terminal.
- **Eventos idempotentes fora de ordem e relógio simulado:**
  - `registrar_evento_financeiro` e `sincronizar_competencia` gravam/reconciliam eventos em `private.indicacoes_eventos_financeiros` com deduplicação por `evento_id` + `payload_hash` e reavaliação determinística mesmo quando eventos chegam fora de ordem.
  - Todas as funções de elegibilidade, adimplência e reconciliação aceitam `p_referencia_data` (relógio simulado), permitindo testar deterministicamente `D0`, `D+2`, `D+3`, `M+1` e `M+2` sem depender de `now()`.
- **Aviso interno único sem PII de terceiros (`gerar_aviso_anonimizado_ind36`, `meu_extrato_beneficios`):**
  - O `aviso_id` (`aviso_ben_<sha256_16>`) é derivado exclusivamente de `(aluno_id, competencia, tipo, percentual_anterior, percentual_novo, motivo_categoria)`, **sem incluir `acao_key`**, evitando duplicação em reprocessamentos.
  - A mensagem ao aluno é estritamente genérica e anonimizada (ex.: *"A composição prevista da sua mensalidade de MM/YYYY foi atualizada. Consulte o extrato no portal."*), e `public.meu_extrato_beneficios()` **nunca** expõe nomes, e-mails, UUIDs, quantidades/status individuais de terceiros nem detalhes que permitam inferir inadimplência de um indicado na comparação entre meses.
  - Canais externos (`whatsapp_simulado`, `email_simulado`) permanecem exclusivamente simulados.

### 1.6 Benefício simétrico de irmãos em grafo não-direcionado

- A elegibilidade de `irmaos` em `calcular_beneficio_competencia36` é calculada por **CTE recursiva em componente conexa não-direcionada** (`comp_irmaos`):
  - Um único vínculo `A ↔ B` concede **`5%` para `A` e `5%` para `B`** (2 integrantes elegíveis);
  - Uma componente com **3 ou mais irmãos elegíveis** (`A ↔ B ↔ C`, com ou sem aresta `A ↔ C`) concede **`10%` para cada integrante elegível**;
  - Cada integrante é identificado pelo próprio `user_id` (UUID com login/e-mail distintos em `public.alunos`, respeitando `alunos_email_key` da `0001`), permitindo compartilhar o mesmo responsável financeiro em `public.responsaveis_financeiros` sem colisão;
  - O índice único parcial `indicacoes_vinculos_irmaos_par_ativo_uidx` sobre `(least(indicador_aluno_id, indicado_aluno_id), greatest(indicador_aluno_id, indicado_aluno_id))` impede cadastro duplicado ou invertido (`A → B` e `B → A`);
  - Entrada, encerramento ou remoção de um integrante recalcula automaticamente o tamanho da componente conexa para todos os demais sem duplicação.

### 1.7 Contratos legados vs. recesso de julho, reserva de 20% e retomada em agosto

| Cenário Contratual | Identificação na `0036` | Comportamento em Julho | Acesso em Julho (`direito_link27()`) | Retomada em Agosto (`agenda_link27()`) |
| :--- | :--- | :--- | :--- | :--- |
| **Contrato legado (sem recesso)** | Sem `matricula_link27` e `planos_base_beneficios36.recesso_julho = false` (default) | **Mensalidade regular normal em julho** (recesso não é imposto universalmente a legados); descontos recorrentes aplicam-se normalmente | Segue fluxo legado (`private.acesso_aluno_atual()` / `private.liberacoes`) | Emissão normal contínua |
| **Contrato com recesso de julho** | Possui `matricula_link27` ou `planos_base_beneficios36.recesso_julho = true` | `status_competencia = 'recesso_preservado'`, `bloquear_pix = true`, `total_centavos = NULL`; `private.reservar_pix` e `private.agenda_link27()` **bloqueiam mensalidade regular de julho** | Sem reserva paga: acesso de junho encerra em `2027-07-01 00:00:00-03`. Com reserva opcional de `20%` paga (`reservas_julho36.status = 'paga'` + fatura avulsa quitada): `direito_link27()` estende `acesso_ate` via `greatest(limite, pago_ate, reserva_ate)` até `01/08 00:00-03`, **preservando `somente_enviados = (modalidade <> 'individual')`** (sem escalar privilégio de turma) | Contratos iniciados no 1º semestre (`inicio < 2027-07-01`) só emitem agosto em diante quando `planos_base_beneficios36.retorno_agosto_confirmado = true`; valor integral de agosto sem abatimento da reserva de julho |

- **Emissão da reserva opcional de julho (`emitir_reserva_julho`):**
  - Exige contrato com recesso (`ALUNO_SEM_RECESSO_JULHO` para legados), base bruta confirmada (`BASE_BRUTA_NAO_CONFIRMADA`) e valor calculado (`20%` padrão) dentro de `500..1000000` centavos (`FORA_FAIXA_PIX`).
  - Cria **cobrança avulsa separada** em `public.mensalidades` (`competencia IS NULL`, `acesso_ate IS NULL`, `descricao_avulsa = 'Reserva opcional de vaga — Recesso 07/YYYY'`), gera token em `private.links_pix` e registra em `private.reservas_julho36` (`unique (aluno_id, ano)`).
  - Por ser cobrança avulsa, permanece completamente fora da elegibilidade e do corte de indicações. O trigger `trg_reserva_julho36_pagamento` sincroniza automaticamente `pago_em` / `cancelada_em` / `estornado_em` para `reservas_julho36.status`.

### 1.8 Superfície de RPCs expostas (`0036`)

- **`public.indicacoes_painel(p_acao text, p_dados jsonb default '{}'::jsonb)`** — `GRANT EXECUTE` apenas a `authenticated` (bloqueada no corpo por `private.is_professor()`; `REVOKE ALL` de `public`, `anon`, `service_role`):
  - **Leitura:** `listar`, `listar_avisos`, `listar_divergencias_pix`, `listar_feriados`, `listar_historico`, `listar_eventos_financeiros`, `previa_competencia`.
  - **Escrita (exigem `acao_key` idempotente e `motivo`, sob lock `pg_advisory_xact_lock(36012027)`):** `criar_vinculo`, `corrigir_vinculo`, `encerrar_vinculo`, `recalcular_competencia`, `registrar_feriado`, `simular_aviso`, `configurar_plano_beneficio`, `vincular_matricula_beneficios`, `registrar_evento_financeiro`, `sincronizar_competencia`, `emitir_reserva_julho`.
- **`public.meu_extrato_beneficios()`** — `GRANT EXECUTE` apenas a `authenticated` (`REVOKE ALL` de `public`, `anon`, `service_role`): retorna exclusivamente competências, histórico resumido e avisos anonimizados ativos do próprio `auth.uid()`.

### 1.9 Convivência com a base `611547d` (`0028`–`0035`) e motor JS (`indicacoes-motor.mjs`)

- **`private.planos_pix`, `private.valores_pix`, `public.mensalidades`, `private.liberacoes`, `private.fila27`, `private.log27`:** preservados intactos; planos antigos sem `matricula_link27` não têm valores nem datas reescritos automaticamente.
- **Cobranças avulsas (`0029`, `competencia IS NULL AND acesso_ate IS NULL AND descricao_avulsa IS NOT NULL`):** completamente ignoradas pelo cálculo de elegibilidade, verificação de atraso e avisos recorrentes.
- **Pix já emitido (`congelada_pix` / `divergencia_pix`):** nunca é alterado silenciosamente; divergências posteriores são sinalizadas para conferência docente e efeitos automáticos incidem somente nas próximas competências ainda não emitidas.
- **Paridade JS × SQL:** `scripts/portal/indicacoes-motor.mjs` espelha as mesmas regras de cálculo em centavos, ajuste manual absoluto (`ajusteManualCentavos`, mantendo `deltaManualCentavos` para retrocompatibilidade com `financeiro_v6.mjs`), faixa Pix sem arredondamento ao piso, grafo simétrico de irmãos, regularização provada e recesso explícito.

---

## 2. Sequência Segura de Implantação

> **Proibição explícita:** **NUNCA** executar `supabase db push` (ou qualquer `db push` em lote). Aplicar **exclusivamente** `supabase/migrations/202612260036_indicacoes_descontos_recorrentes.sql` após aprovação formal.

### 2.1 Portões obrigatórios antes de produção

1. Revisão técnica independente concluída sem bloqueadores (SQL `0036`, JS/UI e suítes de teste).
2. Execução local bem-sucedida da matriz completa da Seção 4 (PG 16.16 real em 2 passagens com migrações `0022`, `0024`–`0030`, `0032`–`0036`; testes JS; E2E Chromium nos dois perfis e temas).
3. Ratificação (ou aceitação dos defaults configuráveis) das decisões comerciais em aberto (Seção 4.2).
4. Autorização explícita de Gabriel para a janela de aplicação.

### 2.2 Ordem exata de aplicação

1. **Backup verificável** do banco e registro do SHA exato da base antes da alteração.
2. **Aplicação isolada da `0036`** (somente `202612260036_indicacoes_descontos_recorrentes.sql`, em transação única, com `lock_timeout = '4s'`).
3. **Conferência de segurança e permissões:**
   - Confirmar `rowsecurity = true` e `forcerowsecurity = true` nas **11 tabelas** `private.*` da `0036` e ausência de grants para `public`, `anon`, `authenticated` e `service_role`;
   - Confirmar `GRANT EXECUTE` restrito a `authenticated` apenas em `public.indicacoes_painel(text, jsonb)` e `public.meu_extrato_beneficios()` e `REVOKE ALL ... FROM public, anon, authenticated` nas funções `private.*`;
   - Confirmar ausência de dados de teste/fixtures em produção.
4. **Publicação do frontend docente e do aluno** (mantendo `planos.mjs`, `pagar.html`, `matricula.html` e `painel.mjs` intactos).
5. **Validação controlada com conta sintética** (sem disparo real de WhatsApp/SMTP/Asaas) e liberação gradual (conferência docente primeiro, operação regular depois).

---

## 3. Procedimento Completo de Reversão (`ROLLBACK`) da `0036`

A reversão pode ser executada em **dois níveis**, conforme a gravidade do incidente: **(A) desligamento imediato não destrutivo** (recomendado como primeira resposta) ou **(B) rollback estrutural completo da `0036`** restaurando as funções da `0026` e `0034` ao estado exato de `611547d`.

### 3.1 Nível A — Desligamento funcional imediato (não destrutivo)

1. Reverter/ocultar apenas os painéis e rotas novas do frontend docente e do aluno para a revisão `611547d`.
2. Opcionalmente revogar temporariamente o acesso às RPCs novas enquanto se investiga:
   ```sql
   revoke execute on function public.indicacoes_painel(text, jsonb) from authenticated;
   revoke execute on function public.meu_extrato_beneficios() from authenticated;
   ```
3. Se for necessário interromper imediatamente a integração da emissão automática enquanto se preserva o histórico, executar apenas o **Passo 1** do Nível B (restaurar `private.reservar_pix(date)`, `private.direito_link27()` e `private.agenda_link27()`) e manter as tabelas `private.*` intactas para auditoria.

### 3.2 Nível B — Rollback estrutural completo da `0036` (ordem segura de dependências)

> **Garantia de integridade:** Este procedimento **não altera** nenhuma migração `0001`–`0035`, **não remove** linhas de `public.mensalidades` (incluindo faturas regulares ou avulsas de reserva já emitidas/pagas), e preserva integralmente `public.alunos`, `private.planos_pix`, `private.valores_pix`, `private.liberacoes`, `private.matricula_link27`, `private.fila27` e `private.log27`.
>
> **Atenção:** Faça backup lógico das tabelas `private.indicacoes_*`, `private.beneficios_*`, `private.avisos_beneficio`, `private.planos_base_beneficios36`, `private.matricula_beneficios36` e `private.reservas_julho36` **antes** de executar o Passo 4 (`DROP TABLE`), caso deseje reter a trilha de auditoria.

```sql
begin;
set local lock_timeout = '4s';

-- =========================================================================
-- PASSO 1: Restaurar as 3 funções modificadas da base publicada (0026/0034)
-- =========================================================================

-- 1.1 private.reservar_pix(date) — versão exata de 202612120026_adesao.sql
create or replace function private.reservar_pix(hoje date) returns void
language plpgsql security definer set search_path='' as $$
declare
  p private.planos_pix;
  m date;
  d date;
  f uuid;
begin
  for p in select t.* from private.planos_pix t join public.alunos a on a.user_id=t.aluno_id
    where t.ativo and a.ativo and a.cobranca_automatica order by t.aluno_id for update of a,t
  loop
    foreach m in array array[date_trunc('month',hoje)::date,(date_trunc('month',hoje)+interval '1 month')::date]
    loop
      d:=private.vencimento_pix(m,p.dia);
      if m<p.inicio or hoje<d-5 then continue; end if;
      insert into public.mensalidades(aluno_id,competencia,valor_centavos,vencimento,acesso_ate,asaas_cliente_id)
        values(p.aluno_id,m,coalesce((select x.valor from private.valores_pix x where x.aluno_id=p.aluno_id and x.mes=m),p.valor),
          d,(private.vencimento_pix((m+interval '1 month')::date,p.dia)+3)::timestamp at time zone 'America/Sao_Paulo',p.cliente)
        on conflict(aluno_id,competencia) do nothing returning id into f;
      if f is not null then
        insert into private.fila_pix(fatura) values(f);
        if p.cliente is null then
          insert into private.links_pix(fatura) values(f);
          update public.mensalidades set fatura_url='https://profgabrielpiovesana.github.io/profgabrielpiovesana/pagar.html#'||l.token
          from private.links_pix l where l.fatura=f and id=f;
        end if;
      end if;
    end loop;
  end loop;
end $$;
revoke all on function private.reservar_pix(date) from public, anon, authenticated;

-- 1.2 private.direito_link27() — versão exata de 202612250034_matricula_link.sql
create or replace function private.direito_link27() returns jsonb
language sql stable security definer set search_path='' as $$
 with ultima as (
 select m.*,a.ativo,a.cobranca_automatica,f.estado,f.oferta_id from private.matricula_link27 m
 join public.alunos a on a.user_id=m.aluno join private.fila27 f on f.id=m.pedido
 where m.aluno=auth.uid() and m.aceito is not null
 order by m.aceito desc limit 1
 ), direito as (
 select u.*,
 case when extract(month from u.inicio)=6 then timestamptz '2027-07-01 00:00:00-03' else (u.proxima+3)::timestamp at time zone 'America/Sao_Paulo' end as limite,
 exists(select 1 from private.liberacoes l where l.aluno_id=u.aluno and
 (l.ate is null or l.ate>=(now() at time zone 'America/Sao_Paulo')::date)) as manual,
 (select max(b.acesso_ate) from public.mensalidades b where b.aluno_id=u.aluno
   and b.competencia>date_trunc('month',u.inicio)::date and b.pago_em is not null
   and b.estornado_em is null and b.cancelada_em is null) as pago_ate
 from ultima u)
 select jsonb_build_object('habilitada',true,'tem_faturas',true,'somente_enviados',modalidade<>'individual',
 'acesso_ate',case when manual then null else greatest(limite,pago_ate) end,
 'acesso_valido',coalesce(ativo and (manual or (situacao='paga' and estado='confirmado' and oferta_id=oferta
 and greatest(limite,pago_ate)>statement_timestamp())),false)) from direito
$$;
revoke all on function private.direito_link27() from public, anon, authenticated;

-- 1.3 private.agenda_link27() — versão exata de 202612250034_matricula_link.sql
create or replace function private.agenda_link27() returns trigger
language plpgsql security definer set search_path='' as $$
declare m private.matricula_link27; data_util date; seguinte date;
begin
 select x.* into m from private.matricula_link27 x
 join public.mensalidades b on b.id=x.fatura
 join private.planos_pix p on p.aluno_id=x.aluno and p.cliente=b.asaas_cliente_id
 and p.inicio=date_trunc('month',x.proxima)::date
 where x.aluno=new.aluno_id and x.renovacao is not null and x.aceito is not null
 order by x.aceito desc limit 1;
 if not found then return new; end if;
 if m.situacao<>'paga' or not exists(select from private.fila27 where oferta_id=m.oferta and estado='confirmado')
  or (m.inicio<date '2027-07-01' and new.competencia>=date '2027-07-01')
  or extract(month from new.competencia)=7 or new.competencia>date '2027-12-01' then return null; end if;
 data_util:=(m.calendario->>to_char(new.competencia,'YYYY-MM'))::date;
 seguinte:=(m.calendario->>to_char(new.competencia+interval '1 month','YYYY-MM'))::date;
 if data_util between new.vencimento and new.vencimento+7 then new.vencimento:=data_util; end if;
 if seguinte between new.competencia+28 and new.competencia+69 then
  new.acesso_ate:=(seguinte+3)::timestamp at time zone 'America/Sao_Paulo';
 end if;
 if extract(month from new.competencia)=6 then new.acesso_ate:=timestamptz '2027-07-01 00:00:00-03'; end if;
 return new;
end $$;
revoke all on function private.agenda_link27() from public, anon, authenticated;

-- =========================================================================
-- PASSO 2: Remover triggers exclusivos da 0036
-- =========================================================================
drop trigger if exists trg_matricula27_beneficios36 on private.matricula_link27;
drop trigger if exists trg_reserva_julho36_pagamento on public.mensalidades;
drop trigger if exists trg_beneficios_historico_append_only on private.beneficios_historico;

-- =========================================================================
-- PASSO 3: Remover RPCs públicas e funções privadas exclusivas da 0036
-- =========================================================================
drop function if exists public.indicacoes_painel(text, jsonb);
drop function if exists public.meu_extrato_beneficios();

drop function if exists private.sincronizar_matricula27_beneficios36();
drop function if exists private.atualizar_reserva_julho36();
drop function if exists private.bloquear_mutacao_beneficios_historico();

drop function if exists private.reconciliar_vinculos_aluno_ind36(uuid, date, date, text, text, text, text);
drop function if exists private.calcular_beneficio_competencia36(uuid, date, integer, integer, text, boolean, text, text, text, date, text, text, boolean);
drop function if exists private.vinculo_elegivel_ciclo_ind36(private.indicacoes_vinculos, date, date, text, text);
drop function if exists private.avaliar_adimplencia_ind36(uuid, date, date, text, text);
drop function if exists private.aluno_matriculado_turma_ind36(uuid, text, date);
drop function if exists private.primeira_competencia_paga_ind36(uuid, date);
drop function if exists private.gerar_aviso_anonimizado_ind36(uuid, date, text, integer, integer, text, text);
drop function if exists private.proximo_dia_util_ind36(date, text, text);
drop function if exists private.arredondar_centavos_ind36(numeric, text);
drop function if exists private.hash_ind36(text);

-- =========================================================================
-- PASSO 4: (Opcional — omita se quiser preservar auditoria!)
-- Remover as 11 tabelas privadas da 0036 em ordem segura de FKs
-- =========================================================================
drop table if exists private.reservas_julho36;
drop table if exists private.indicacoes_acoes_idem;
drop table if exists private.avisos_beneficio;
drop table if exists private.beneficios_historico;
drop trigger if exists trg_ajuste_pix36 on private.valores_pix;
drop function if exists private.sincronizar_ajuste_pix36();
drop table if exists private.beneficios_competencia_params36;
drop table if exists private.beneficios_competencia;
drop table if exists private.indicacoes_eventos_financeiros;
drop table if exists private.indicacoes_vinculos;
drop table if exists private.planos_base_beneficios36;
drop table if exists private.matricula_beneficios36;
drop table if exists private.indicacoes_feriados;

notify pgrst, 'reload schema';
commit;
```

### 3.3 Pós-verificação do rollback

Após o rollback, confirmar que permanecem operacionais sem regressão:
- Triggers originais em `public.mensalidades` (`agenda_link27`, `matricula27_pagamento`, `retirar_pix`);
- `private.acesso_por_pagamento()`, `private.acesso_aluno_atual()`, `private.aluno_ativo()`, `public.meu_status_mensalidade()`, `private.can_read_material(uuid)`;
- `public.painel_pix`, `public.substituir_pix`, `public.criar_pix_avulso`, `public.matricula27`, `public.propor_matricula27`, `public.painel27_reconciliar`;
- Integridade total das linhas de `public.mensalidades`, `private.planos_pix`, `private.valores_pix`, `private.matricula_link27`, `private.fila27` e `private.log27`.

---

## 4. Checklist de Validação Local e Limitações Conhecidas

### 4.1 Matriz obrigatória de validação local

| Camada | Comando / Alvo | O que deve ser comprovado |
| :--- | :--- | :--- |
| **PostgreSQL 16.16 real (isolado, 2 passagens)** | Banco descartável carregando as migrações reais **`0022`, `0024`–`0030` e `0032`–`0036`** (sem `0023`/`0031`), com execução dupla da `0036` e suíte PG (`local-dev/testes-0036/rodar_0036_pg.sh` / harness com migrações reais) | - Idempotência da `0036` (2 aplicações limpas);<br>- `ENABLE + FORCE RLS` e `REVOKE ALL` nas 10 tabelas privadas sob os papéis reais (`anon`, `authenticated`, aluno comum, professor, `service_role`);<br>- Integração atômica `calcular_beneficio_competencia36` ↔ `private.reservar_pix(hoje)` (valor persistido == valor emitido em `public.mensalidades`);<br>- Disputa concorrente em 2 sessões (criação simultânea de vínculo + emissão × atualização) sem deadlock nem duplicação;<br>- Proteção contra renovação líquida (`aguardando_conferencia_base`) e faixa Pix `500..1000000` sem arredondamento (`aguardando_conferencia_valor`, sem Pix);<br>- 1ª mensalidade quitada + vigência na próxima competência, integração `trg_matricula27_beneficios36` e organizador de turma com adimplência de ambos;<br>- Perda em `D+3` preservando ciclo perdido, exigência de quitação provada para retomada em `M+2`, perda proporcional `3 → 2`, eventos repetidos/fora de ordem, relógio simulado e aviso interno único sem PII;<br>- Irmãos simétrico (`5%` cada para 2; `10%` cada para 3+; logins distintos + responsável compartilhado sem violar `alunos_email_key`; entrada/remoção/encerramento sem duplicação);<br>- Recesso de julho explícito (legados cobram julho; contratos com recesso bloqueiam julho, emitem reserva avulsa de `20%`, preservam acesso em `direito_link27()` sem escalar turma e retomam agosto com `retorno_agosto_confirmado = true`). |
| **Motor JS (Node.js)** | `NODE_OPTIONS=--jitless node --test tests/portal/indicacoes-recorrentes.test.mjs` | Paridade do motor em centavos (`scripts/portal/indicacoes-motor.mjs`) com todas as 6 regressões do parecer `IND-02`, calendário de feriados/meses curtos, reconciliação fora de ordem, privacidade e ausência de arredondamento ao piso Pix. |
| **E2E Chromium** | `local-dev/testes-0036/e2e_indicacoes_browser.test.mjs` | Fluxos completos nos **dois perfis** (docente e aluno) e **dois temas** (claro e escuro), confirmando conferência docente para faixa Pix/base não confiável, integração de matrícula/proposta, reserva de julho e extrato do aluno estritamente anonimizado. |

### 4.2 Decisões comerciais em aberto e limitações conhecidas

| Item | Estado Atual | Observação / Próxima Ação |
| :--- | :--- | :--- |
| **Serviços externos (Asaas, WhatsApp, SMTP)** | **Sem integração externa real** nesta entrega | Nenhum disparo real de cobrança externa, WhatsApp ou e-mail ocorre nos testes ou na `0036`. Avisos externos (`whatsapp_simulado`, `email_simulado`) são estritamente simulados no banco; entrega separada definirá templates, opt-in e Edge Function dedicada. |
| **Publicação / ambiente remoto** | **Nenhuma alteração em produção** | Sem `git push`, sem merge em `main`, sem `supabase db push` e sem alterações nas migrações `0001`–`0035`. |
| **Calendário oficial de feriados estaduais/municipais** | Suportado por `private.indicacoes_feriados` (`nacional`/`estadual`/`municipal`), mas sem carga oficial de MG / Congonhas-MG | Carregar lista oficial de feriados estaduais (MG) e municipais (Congonhas/MG) para 2027+ antes da ativação definitiva. |
| **Reativação automática em `M+2` após regularização provada** | Flag `reativar_subsequente` configurável (default `true`) | Confirmação final de Gabriel sobre manter `true` ou exigir reativação manual (`false`) e alinhar cláusula 5 de `termo27.mjs`. |
| **Desempate entre programas com percentual idêntico** | Ordem explícita `indicacao_comum > organizador_turma > irmaos` | Ratificação final de Gabriel sobre o rótulo principal exibido em empate (ex.: 1 indicação = 10% vs. 3 irmãos = 10%). |
| **Modo definitivo de arredondamento em centavos** | Configurável (`nearest`, `floor`, `ceil`; default `nearest`) | Confirmação contratual definitiva por Gabriel. |
