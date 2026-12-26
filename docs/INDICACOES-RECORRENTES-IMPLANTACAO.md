# Indicações e Descontos Recorrentes — Implantação e Compatibilidade (`0036`)

> **Status:** Documentação técnica da entrega na branch `gemini/indicacoes-recorrentes` (base `611547d`). **Não aplicada em produção.** A implantação está estritamente condicionada à revisão técnica independente (Codex), à execução real de `local-dev/testes-0036/rodar_0036_pg.sh` em PostgreSQL 16 e à autorização explícita de Gabriel.
>
> **Regra de publicação:** Não incluir chaves, tokens, cadastros ou dados pessoais reais em fixtures, validações ou registros. Nunca executar `db push` em lote.

---

## 1. Compatibilidade com a Base Publicada `611547d` (`0028`–`0035`) e com o Motor v6 (`Campanhas-GP`)

Na base `611547d`, o diretório `supabase/migrations/` contém as migrações `0001`–`0022`, `0024`–`0030` e `0032`–`0035` (as numerações `0023` e `0031` não existem no repositório). A entrega `202612260036_indicacoes_descontos_recorrentes.sql` foi desenhada de forma aditiva sobre esse estado, reaproveitando as regras comerciais já consolidadas em `/home/gabriel/Projetos/Campanhas-GP/admin/lib/`.

### 1.1 O que foi aproveitado diretamente de `calendario.mjs` e `financeiro_v6.mjs`

| Origem (`Campanhas-GP/admin/lib/`) | Regra / Artefato Aproveitado | Como se reflete na `0036` |
| :--- | :--- | :--- |
| `calendario.mjs` (linhas 1–465) | `CalendarioFeriados` (escopos `nacional`, `estadual`, `municipal`), `gerarFeriadosNacionaisBR` (incluindo Páscoa/Sexta-feira Santa), `calcularDataNominalCompetencia` (meses curtos: `31/01 → 28/02 → 31/03`), `somarMesesCompetencia`, `extrairCompetencia`, `calcularProximoVencimentoNominal`, `calcularVencimentoEfetivo` | As mesmas 465 linhas já estavam espelhadas literalmente em `scripts/campanhas/calendario27.mjs`. A prorrogação de vencimento nominal em sábado, domingo ou feriado para o próximo dia útil **não desloca** o dia de referência das competências seguintes. |
| `calendario.mjs` (linhas 467–594) | `calcularAtrasoDiasCorridos`, `calcularCicloMensalidade`, `calcularGeracaoCiclos`, `calcularPrazoReservaVaga` | **Não** existiam em `calendario27.mjs`; sua semântica (atraso em dias corridos a partir de `vencimentoEfetivo + 1`, emissão antecipada de 5 dias, suspensão no 3º dia de atraso) foi trazida para o contrato da `0036`. |
| `financeiro_v6.mjs` — `CONFIG_COMERCIAL_V6_PADRAO` | `arredondamento: 'nearest'`, `diasEmissaoAntecipada: 5`, `diasAtrasoSuspensaoAcesso: 3`, `toleranciaIndicacaoDias: 3`, `reativarMensalidadeSubsequente: true`, `pctPorIndicacao: 10`, `tetoIndicacaoPct: 50`, `percentualReservaJulho: 20` | Mantidos como parâmetros explícitos/configuráveis, com os itens pendentes de confirmação final claramente demarcados (Seção 5). |
| `financeiro_v6.mjs` — `calcularMensalidadeV6` | Ordem obrigatória: **(1)** ajuste manual **antes** dos descontos (`baseAjustada`); **(2)** apuração do maior benefício elegível sem acumulação (`indicacao_comum`, `organizador_turma`, `irmaos`); **(3)** desconto em centavos exclusivamente sobre `baseAjustada` | Consistência única entre motor, prévia, histórico auditável e valor final apurado. |
| `financeiro_v6.mjs` — `GerenciadorIndicacoesV6` | Independência por vínculo (`indicacaoId`); tolerância de 3 dias a partir do `vencimentoEfetivo`; perda confirmada bloqueia o próximo ciclo não emitido mesmo após regularização prévia; congelamento de cobranças já emitidas; avisos estritamente anonimizados; reconciliação determinística e idempotente para eventos duplicados ou fora de ordem (incluindo rastreamento de avisos invalidados/retificados) | Base conceitual das tabelas append-only `private.indicacoes_vinculos` e `private.beneficios_historico`, da deduplicação por chave de idempotência e da proibição de alterar silenciosamente Pix já emitido. |
| `financeiro_v6.mjs` — `avaliarReservaJulhoV6` | Recesso integral de julho (sem mensalidade regular), reserva facultativa de 20% sem abatimento em agosto e independência entre múltiplos vínculos do mesmo aluno | Coerente com o recesso já imposto em `proposta27.mjs`, `termo27.mjs` e `private.agenda_link27()` (`0034`). |

**Prioridade determinística de reconciliação (herdada de `financeiro_v6.mjs`):**

1. `INDICADO_COBRANCA_EMITIDA` (`10`)
2. `INDICADO_PAGAMENTO_CONFIRMADO` (`20`)
3. `INDICADO_ESTORNO_CONFIRMADO` (`30`)
4. `INDICADO_VERIFICACAO_ATRASO` (`40`)
5. `INDICADO_REGULARIZADO` (`50`)
6. `INDICADO_CANCELADO` (`60`)

Eventos são ordenados por `(dataEfetiva, prioridadeTipo, eventId, idempotenciaKey)`. Reenvios com a mesma `idempotenciaKey` são ignorados de forma idempotente; eventos fora de ordem recalculam a projeção e marcam avisos anteriores incompatíveis como invalidados/retificados (`status: 'invalidado'`, motivo `reconciliacao_fora_de_ordem`), sem reutilizar identificadores.

### 1.2 O que foi adaptado à arquitetura publicada (`proposta27.mjs`, `planos_pix`, `0028`–`0035`)

| Componente Publicado (`611547d`) | Comportamento Atual no Repositório | Adaptação / Convivência com a `0036` |
| :--- | :--- | :--- |
| `private.planos_pix` e `private.valores_pix` (`0024`, `0025`) | `inicio` sempre no dia 1; `dia` de `1` a `31`; `valor` em centavos (`500..1000000`); `private.vencimento_pix(mes, dia)` ajusta apenas mês curto (**não** prorroga FDS/feriados). `private.valores_pix` armazena valor absoluto pontual por `(aluno_id, mes)` e bloqueia alteração se já houver linha em `public.mensalidades` para a competência. | Planos antigos em `planos_pix` continuam intactos e sem reescrita automática. A `0036` não sobrescreve `private.valores_pix` nem força migração silenciosa de contratos sem calendário acordado. |
| `private.reservar_pix(hoje)` (`0024`) | Emite mês atual e seguinte quando `hoje >= d - 5` (5 dias corridos antes do vencimento), usando `coalesce(valores_pix.valor, planos_pix.valor)`. Grava `acesso_ate = (vencimento_pix(m + 1, dia) + 3) 00:00 America/Sao_Paulo`. | A janela de 5 dias continua definindo o momento em que a cobrança passa a ser considerada emitida/congelada. Descontos recalculados após a emissão geram registro de divergência para conferência docente (Seção 2.5). |
| `public.mensalidades` e `private.acesso_por_pagamento()` (`0022`, `0027`, `0028`, `0029`) | Na `0028`, `private.acesso_aluno_atual()` foi renomeada para `private.acesso_por_pagamento()`, e a nova `private.acesso_aluno_atual()` passou a combinar pagamento com `private.liberacoes` (liberação manual por data ou livre). `cancelada_em` dispara o trigger `private.retirar_pix()`, limpando `fila_pix`, `links_pix` e `fatura_url`. Na `0029`, cobranças avulsas passaram a usar `competencia IS NULL AND acesso_ate IS NULL AND descricao_avulsa IS NOT NULL` (constraint `tipo_cobranca`). | O cálculo de acesso pago (`private.acesso_por_pagamento()`) e as liberações manuais (`private.liberacoes`) permanecem preservados. Cobranças avulsas ficam **explicitamente fora** da elegibilidade, do corte de indicações e dos avisos recorrentes (assim como `private.avisos_elegiveis` já filtra `m.descricao_avulsa IS NULL`). |
| `private.matricula_link27`, `private.direito_link27()` e `private.agenda_link27()` (`0034`, `0035`) | `liberar27.mjs` envia `calendario: agenda(p.inicio)` (mapa `YYYY-MM → vencimentoEfetivo` de `2027-01` a `2028-01`) para `public.propor_matricula27`. `agenda_link27()` aplica o `vencimentoEfetivo` acordado (se estiver entre `vencimento` e `vencimento + 7`), ajusta `acesso_ate` para `seguinte + 3`, suprime julho, bloqueia renovação pós-junho para matrículas iniciadas antes de `2027-07-01` e encerra acesso de junho em `2027-07-01 00:00:00-03`. `direito_link27()` restringe turmas a `somente_enviados`. | O termo aceito (`matricula_link27.termo`) e a agenda já acordada permanecem imutáveis. O motor `0036` respeita o recesso de julho e não altera o acesso pedagógico por modalidade (`individual` vs `turma-*`). |
| `scripts/campanhas/proposta27.mjs` e `editar-proposta27.mjs` | Calcula proposta inicial da matrícula em centavos (`turma-*`: `25000`; `individual`: `22000`, `40000`, `57000`, `72000`, `88000` conforme `dados-oficiais.mjs`). `cotar()` bloqueia início em julho e salta vencimento nominal de julho para agosto. `calendario27.mjs` usa `autoCarregarNacionais: true`, mas **sem** feriados estaduais/municipais pré-carregados. | Continua sendo o cotador da proposta inicial; a `0036` assume o acompanhamento recorrente mensal com vínculos reais, tolerância, corte, retomada e histórico append-only. |
| `scripts/portal/planos.mjs` | `billingDates(month, day)` calcula `due` (apenas mês curto) e `issue = due - 5 dias`; `mountPlans` consome `public.painel_pix` (`salvar`, `ajustar`, `pausar`, `acesso`) e `syncPix` (`sincronizar`, `reemitir`). Bloqueia edição quando `plan.faturas.some(f => f.mes === key)`. | Os novos painéis docente e do aluno operam de forma desacoplada/aditiva sem quebrar `planos.mjs` nem o fluxo de `reemitir` Pix (`public.substituir_pix`). |
| `scripts/campanhas/termo27.mjs` (`2027.1-portal-rc1`) | Cláusula 3: tolerância de suspensão de acesso até o fim do 2º dia corrido após o vencimento efetivo; suspensão possível a partir do 3º dia. Cláusula 5: indicação 10% até 50%; organizador 5%/10%/15% (2, 3 ou 4 em dia na mesma turma, revisão mensal); irmãos 5% (2) ou 10% (3+), sem soma, sobre o valor-base ajustado. Cláusula 6: recesso integral de julho e reserva facultativa de 20%. | Alinhado à contagem de `diasAtrasoSuspensao: 3` e `toleranciaIndicacaoDias: 3`. Atenção: a cláusula 5 ainda não detalha explicitamente a janela pós-corte/retomada no ciclo subsequente — confirmar redação contratual junto com a decisão comercial em aberto (Seção 5). |

### 1.3 Diferenças entre cálculo/arredondamento de `proposta27.mjs` e o motor em centavos (`financeiro_v6.mjs` / `0036`)

| Aspecto | `scripts/campanhas/proposta27.mjs` | Motor v6 (`financeiro_v6.mjs`) / `0036` | Implicação Operacional |
| :--- | :--- | :--- | :--- |
| **Entrada de ajuste manual** | `valorAjustado` absoluto (substitui `tabela`). `editar-proposta27.mjs` converte reais com `Math.round(Number(ajuste.replace(',', '.')) * 100)`. | Na `0036` e em `scripts/portal/indicacoes-motor.mjs`, `ajusteManualCentavos` é **absoluto** (substitui a base, compatível com `proposta27.mjs` e `private.valores_pix` da `0024`), enquanto `deltaManualCentavos` (apenas no motor JS) mantém compatibilidade com o delta com sinal de `financeiro_v6.mjs`. | Ao integrar `proposta27`/`valores_pix` com a `0036`, deixar em branco preserva a base contratada (nunca zera), e qualquer ajuste informado é aplicado **antes** do desconto. |
| **Piso da base e do total** | Exige `base > desconto` (total ≥ 1 centavo) e `base <= 99999999`. | Aplica piso zero (`baseAjustadaCentavos = max(0, base + somaAjustes)` e `totalCentavos >= 0`). | As RPCs Pix do portal (`planos_pix`, `valores_pix`, `matricula_link27`, `criar_pix_avulso`) impõem faixa `500..1000000` centavos (R$ 5,00 a R$ 10.000,00). Qualquer resultado abaixo de `500` centavos exige conferência docente antes da emissão Pix. |
| **Regra de arredondamento** | Fixa `Math.round(base * percentual / 100)` (*half up* para valores positivos). | Configurável: `'nearest'` (padrão), `'floor'` ou `'ceil'`, aplicado exclusivamente em centavos sobre `baseAjustada * pct / 100`. | No PostgreSQL (`0036`), usar aritmética exata (`integer`/`bigint`/`numeric`) em vez de `double precision`, evitando *banker's rounding* silencioso ou erro de ponto flutuante. |
| **Cálculo de `organizador` de turma** | `Math.min(15, Math.max(0, new Set(organizadosEmDia).size - 1) * 5)` (em `editar-proposta27.mjs`, o campo *"Indicados em dia na turma"* alimenta o tamanho do conjunto). | Escada explícita: `indicadosTurmaEmDia === 2 → 5%`, `=== 3 → 10%`, `>= 4 → 15%`. | Para `n ∈ {0, 1, 2, 3, 4}`, ambas as expressões retornam `0, 0, 5, 10, 15%`. A diferença é estrutural: a fórmula `n - 1` pressupõe não confundir quantidade de indicados com tamanho total da turma incluindo o organizador. |
| **Validação de `indicadosPagos`** | Apenas deduplica IDs recebidos (`new Set(indicadosPagos).size`), sem janela temporal nem estorno. | Avalia cada vínculo por competência, vencimento efetivo, tolerância de 3 dias, estorno, cancelamento e perda confirmada. | A prévia de matrícula não substitui a apuração recorrente da `0036`. |
| **Desempate em percentual igual** | `Object.entries({nenhum, indicacao, organizador, irmaos}).sort((a,b)=>b[1]-a[1])[0]` (desempate implícito pela ordem: `indicacao` → `organizador` → `irmaos`). | Mesmo desempate implícito pela ordem de inserção em `candidatos` (`indicacao_comum` → `organizador_turma` → `irmaos`). | Critério ainda **não formalmente ratificado** por Gabriel (registrado na Seção 5). |
| **Feriados considerados** | `calendario27.mjs` carrega apenas feriados nacionais automaticamente. | Suporta feriados nacionais, estaduais e municipais configuráveis. | Até o cadastro oficial dos feriados de MG e Congonhas/MG, `vencimentoEfetivo` pode diferir em feriados locais. |

---

## 2. Fronteira Exata de Elegibilidade, Corte e Retomada

```mermaid
flowchart LR
    V0["D0: Vencimento Efetivo<br/>(dia util pos FDS/feriado)"] --> D1["D1 e D2:<br/>Tolerancia (diasAtraso 1..2)"]
    D1 -- "Pagamento/Regularizacao<br/>ate D2" --> OK["Elegivel:<br/>beneficio mantido"]
    D1 -- "Sem pagamento ou estorno<br/>em D3+" --> PC["D3+: Perda confirmada<br/>(diasAtraso >= 3)"]
    PC --> C1["Ciclo seguinte (M+1):<br/>beneficio BLOQUEADO<br/>(mesmo se regularizar antes)"]
    C1 -- "Regularizado e<br/>reativacao = true" --> C2["Ciclo subsequente (M+2):<br/>beneficio RETOMADO"]
    C1 -- "Regularizado e<br/>reativacao = false" --> MAN["Permanece bloqueado<br/>ate decisao docente"]
```

### 2.1 Vencimento efetivo

- O **vencimento nominal** preserva sempre o dia de referência original do contrato/plano (ex.: início em `14/03` gera nominal `14/04`; início em `31/01` gera `28/02` e retoma `31/03`).
- Se o vencimento nominal cair em **sábado, domingo ou feriado** (nacional, estadual ou municipal configurado), ele é prorrogado para o próximo dia útil: **`vencimentoEfetivo`**.
- Essa prorrogação **não** desloca o dia de referência dos meses subsequentes.
- O atraso começa **no dia seguinte ao `vencimentoEfetivo`**, contado em **dias corridos** (`D1 = vencimentoEfetivo + 1`).

### 2.2 Tolerância de 3 dias corridos

- Em `D0` (`vencimentoEfetivo`): `diasAtraso = 0` (`vence_hoje`).
- Em `D1` e `D2` (`vencimentoEfetivo + 1` e `+ 2`): `diasAtraso ∈ {1, 2}` (`em_tolerancia`). Pagamento ou regularização até o fim de `D2` preserva integralmente o benefício.
- Em `D3` (`vencimentoEfetivo + 3`, `diasAtraso >= 3`): atinge-se o corte. Caso a cobrança do indicado não esteja paga (ou tenha sido estornada sem substituição regular), confirma-se a perda daquele vínculo específico.
- A mesma ancoragem temporal alinha-se ao corte de acesso do portal descrito na cláusula 3 de `termo27.mjs` (`(vencimento + 3)::timestamp at time zone 'America/Sao_Paulo'`).

### 2.3 Perda proporcional (independência entre vínculos)

- Cada indicação (`indicacaoId`) possui estado, janela e histórico **independentes**.
- A perda, inadimplência ou cancelamento de 1 indicado **nunca** derruba os demais vínculos válidos do mesmo indicador.
  - Exemplo: indicador com **3 indicados elegíveis** (`30%`). Se apenas 1 indicado atingir `D3+` sem pagamento (ou for estornado/cancelado), o desconto cai proporcionalmente para **2 indicados elegíveis (`20%`)**, respeitado o teto de `50%` e o comparativo com outros programas (prevalece o maior percentual elegível, sem acumulação).

### 2.4 Regularização pós-corte (perda no ciclo seguinte e retomada no subsequente)

- Confirmada a perda no corte (`D3+`), o sistema bloqueia aquele benefício na **próxima competência não emitida do indicador** (`competenciaPerda`, tipicamente `M+1`).
- **Mesmo que o indicado regularize o pagamento após `D3` e antes do vencimento/emissão de `M+1`, a perda daquele benefício em `M+1` é preservada.**
- Havendo quitação de todas as pendências vencidas do indicado:
  - Se a flag `reativarMensalidadeSubsequente` estiver **`true`** (padrão configurável): o benefício volta a ser elegível na **competência subsequente** (`M+2`, calculada por `somarMesesCompetencia(competenciaPerda, 1)`), com registro de histórico e aviso anonimizado.
  - Se a flag estiver **`false`**: o vínculo permanece em `perda_confirmada` (`reativacaoBloqueadaPorConfig = true`) até intervenção/decisão manual.
- Cancelamento definitivo do indicado (`INDICADO_CANCELADO`) é terminal: não gera reativação automática.

### 2.5 Pix já emitido (emissão antecipada de 5 dias)

- A rotina de faturamento recorrente (`private.reservar_pix` / `billingDates`) emite a cobrança com **5 dias corridos de antecedência**.
- Uma vez emitida, a cobrança do indicador é tratada como **snapshot congelado** (`imutavel`): eventos tardios de atraso, perda, estorno, cancelamento ou regularização **nunca alteram silenciosamente o valor do Pix já emitido**.
- Em vez de mutação automática, o sistema:
  1. Preserva o valor da fatura já aberta/enviada ao pagador;
  2. Registra a **divergência** (valor emitido × valor recalculado, motivo e competência) para conferência docente;
  3. Desloca o efeito automático da perda/retomada para a próxima competência **ainda não emitida** (quando aplicável).

### 2.6 Preservação de casos especiais e legados ambíguos

- **Cobranças avulsas (`competencia IS NULL`, `descricao_avulsa IS NOT NULL`):** completamente isoladas do motor de descontos recorrentes, das contagens de indicação, das verificações de atraso de vínculo e dos avisos automáticos.
- **Recesso integral de julho:** não há mensalidade regular em julho. A reserva facultativa de vaga (20% sobre a base, sem abatimento em agosto) e o encerramento de acesso em `2027-07-01 00:00:00-03` para contratos sem reserva seguem preservados. Ciclos que cruzam julho pulam a competência `07` na contagem da próxima mensalidade regular.
- **Planos antigos (`private.planos_pix` sem `matricula_link27`):** não têm seu `valor`, `dia`, `inicio` nem `private.valores_pix` reescritos automaticamente pela `0036`.
- **Contratos aceitos (`private.matricula_link27`):** o texto aceito (`termo`), o recibo SHA-256 e o mapa `calendario` gravados no momento da assinatura são imutáveis.
- **Legados ambíguos:** vínculos sem data inequívoca de vencimento, sem correspondência única entre `indicador`/`indicado`, com histórico de ajuste manual sobreposto ou com múltiplos descontos sem origem registrada **não** são convertidos ou cortados automaticamente; entram em estado de **conferência docente obrigatória** antes de produzir efeito financeiro.

### 2.7 Avisos anonimizados e privacidade

- Nenhum aviso destinado ao indicador pode revelar nome, e-mail, telefone, matrícula ou status financeiro individual do indicado.
- Os textos seguem o padrão anonimizado de `financeiro_v6.mjs` (ex.: *"Seu desconto previsto para a mensalidade YYYY-MM foi atualizado..."* ou *"voltou a ser considerado..."*), com ID determinístico (`aviso_ben_<sha256_16>`) armazenado em `private.avisos_beneficio`.

---

## 3. Sequência Segura de Implantação

> **Proibição explícita:** **NUNCA** executar `supabase db push` (ou qualquer `db push` em lote). Aplicar **exclusivamente** a migração revisada `202612260036_indicacoes_descontos_recorrentes.sql` após aprovação formal.

### 3.1 Pré-requisitos obrigatórios (portões de entrada)

1. Revisão técnica independente (Codex) concluída sem bloqueadores na migração `202612260036_indicacoes_descontos_recorrentes.sql`, no código JS/UI e nos testes.
2. **Execução real de `local-dev/testes-0036/rodar_0036_pg.sh` em PostgreSQL 16** (ambiente isolado, com dados sintéticos), cobrindo:
   - Aplicação limpa sobre a sequência `0001`–`0035` (`611547d`);
   - RLS (`ENABLE` + `FORCE ROW LEVEL SECURITY`) e `REVOKE`/`GRANT` para `anon`, `authenticated`, professor e `service_role`;
   - Fronteiras `D0`/`D1`/`D2`/`D3`, prorrogação em FDS/feriado, mês curto (`31/01 → 28/02 → 31/03`) e recesso de julho;
   - Independência (`3 → 2`), regularização pós-corte (`M+1` bloqueado, `M+2` retomado conforme flag) e congelamento de Pix já emitido;
   - Idempotência e reconciliação fora de ordem;
   - Não regressão em `0028`–`0035` (`acesso_por_pagamento`, `painel_pix`, `criar_pix_avulso`, `substituir_pix`, `fila27`, `matricula_link27`).
3. Confirmação das decisões comerciais em aberto (Seção 5) — ou registro formal de que entram em produção com os defaults configuráveis.
4. Autorização explícita de Gabriel para a janela de implantação em produção.

### 3.2 Ordem exata de implantação

1. **Snapshot / backup verificável** do banco e registro do SHA exato da base antes da alteração.
2. **Aplicação isolada da migração** `supabase/migrations/202612260036_indicacoes_descontos_recorrentes.sql` (somente este arquivo, em transação, com `lock_timeout` curto).
3. **Conferência de RLS, grants e seeds:**
   - Verificar que todas as tabelas em `private` (`private.indicacoes_feriados`, `private.indicacoes_vinculos`, `private.beneficios_competencia`, `private.beneficios_historico`, `private.avisos_beneficio` e `private.indicacoes_acoes_idem`) estão com RLS habilitada/forçada e sem acesso direto para `public`, `anon`, `authenticated` ou `service_role`;
   - Verificar `GRANT EXECUTE` apenas nas RPCs pretendidas (`public.indicacoes_painel(text, jsonb)` e `public.meu_extrato_beneficios()`, ambas com `search_path=''` e acesso restrito a `authenticated`, sendo `indicacoes_painel` protegida por `private.is_professor()`);
   - Confirmar que nenhum dado pessoal ou seed de teste foi carregado em produção.
4. **Publicação do frontend docente e do aluno** (painéis de acompanhamento de indicações, prévia, divergências e avisos anonimizados), garantindo que os fluxos legados (`planos.mjs`, `pagar.html`, `matricula.html`, `painel.mjs`) permaneçam acessíveis.
5. **Validação com conta de teste sintética** (sem disparo externo real de WhatsApp/e-mail e sem emissão de cobrança real):
   - Confirmar visão do professor (vínculos, histórico append-only, divergências, conferência de legados);
   - Confirmar visão do aluno (apenas contagem/percentual e avisos anonimizados, sem vazamento de identidade do indicado);
   - Confirmar que aluno sem vínculo de indicação continua vendo exatamente o comportamento da `611547d`.
6. **Liberação gradual** — primeiro para acompanhamento em modo somente leitura/conferência docente (comparando prévia da `0036` com faturas planejadas em `planos_pix`), e somente depois para uso operacional regular por Gabriel.

---

## 4. Plano de Reversão Segura

A arquitetura da `0036` foi desenhada para que o desligamento funcional seja imediato e **não destrutivo**, sem exigir `DROP TABLE` nem restauração de backup para interromper o uso.

### 4.1 Reversão imediata (frontend e rotas)

1. **Desativar os novos painéis/rotas** no frontend docente e no portal do aluno (ou reverter apenas os arquivos de UI/rotas para a revisão `611547d`).
2. **Não executar `DROP`** em `private.indicacoes_vinculos` nem em `private.beneficios_historico`: ambas são **append-only** e permanecem preservadas integralmente para auditoria, conciliação e eventual reativação posterior.
3. Caso necessário, revogar `EXECUTE` das novas RPCs expostas a `authenticated` enquanto a investigação ocorre, mantendo intactas todas as RPCs da `611547d`.
4. Conferir divergências eventualmente abertas em faturas com emissão antecipada já iniciada (tratar manualmente pelo painel `planos.mjs` existente, usando `ajustar` antes da emissão ou `substituir_pix` quando cancelada).

### 4.2 Garantias de impacto zero na base `611547d`

Com a reversão dos novos painéis/rotas, permanecem **100% preservados e operacionais**:

- Migrações e objetos de **`0028`–`0035`** (`private.acesso_por_pagamento()`, `private.liberacoes`, `public.painel_pix`, `public.substituir_pix`, `public.criar_pix_avulso`, `private.matricula_link27`, `private.agenda_link27()`, `private.direito_link27()`, `private.formatos27`, `public.painel27_reconciliar`);
- **`public.alunos`** (status ativo e flag `cobranca_automatica`);
- **`private.planos_pix`** e **`private.valores_pix`** (valores padrão, datas e ajustes manuais);
- **`public.mensalidades`** (mensalidades emitidas, pagas, estornadas, canceladas e avulsas);
- **`private.fila27`** e **`private.log27`** (fila de interessados, reservas e confirmações de 2027).

---

## 5. Decisões Comerciais em Aberto e Limitações Conhecidas

| Item | Estado Atual nesta Entrega | Ação Necessária antes da Liberação Definitiva |
| :--- | :--- | :--- |
| **Reativação automática no ciclo subsequente (`M+2`) após regularização** | Implementada como **flag configurável** (default `true`, alinhado a `financeiro_v6.mjs`). | Confirmação final de Gabriel sobre manter `true` (retomada automática em `M+2`) ou mudar para `false` (retomada apenas manual). Se mantida, alinhar também a redação de `termo27.mjs` (cláusula 5). |
| **Critério de desempate entre programas com percentual idêntico** | Ordem implícita herdada de `proposta27.mjs` e `financeiro_v6.mjs`: `indicacao` → `organizador` → `irmaos`. | Ratificação explícita de Gabriel sobre qual programa deve figurar como motivo principal no histórico/aviso quando houver empate (ex.: 1 indicação = 10% vs 3 irmãos = 10%). |
| **Arredondamento definitivo em centavos** | Configurável (`'nearest'` / `'floor'` / `'ceil'`); default `'nearest'` (coincide com `Math.round` de `proposta27.mjs`). | Confirmação final de Gabriel para fixar o modo contratual definitivo. |
| **Calendário definitivo de feriados estaduais e municipais** | `calendario27.mjs` carrega automaticamente apenas **feriados nacionais BR**. Estaduais/municipais são suportados pelo modelo, mas não estão povoados com a lista oficial. | Definir e carregar formalmente os feriados estaduais (MG) e municipais de Congonhas/MG (e eventuais pontos facultativos adotados pelo professor) para 2027+. |
| **Integração de avisos externos (WhatsApp / e-mail)** | **Apenas simulada** nesta entrega (registros anonimizados internos e fila lógica; nenhum disparo real externo). | Definir canal, templates anonimizados, consentimento/opt-in e Edge Function específica em entrega separada antes de ativar envios reais. |
| **Execução real em PostgreSQL 16** | **Pendente:** não há binários de PostgreSQL 16 disponíveis nesta máquina. | Executar `local-dev/testes-0036/rodar_0036_pg.sh` no ambiente do Codex (com PG 16 real) e anexar evidência completa antes de qualquer aplicação em ambiente remoto. |
| **Piso Pix e semântica de ajuste/organizador** | `proposta27.mjs` usa `valorAjustado` absoluto (total ≥ 1 centavo) e fórmula `(n - 1) * 5`; `planos_pix`/`mensalidades` exigem `500..1000000` centavos; `financeiro_v6.mjs` usa delta e escada `2→5 / 3→10 / 4+→15`. | Padronizar tratamento de descontos que levem a mensalidade abaixo de R$ 5,00 (conferência docente obrigatória) e manter explicitação clara no formulário docente de que o campo conta **indicados** (excluindo o próprio organizador). |
