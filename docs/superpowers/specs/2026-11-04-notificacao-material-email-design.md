# Notificação por E-mail de Novos Materiais Disponíveis

Gabriel aprovou a funcionalidade em 2026-11-04.

## Objetivo
Avisar por e-mail os alunos selecionados sempre que novos materiais (aulas ou listas) forem publicados pelo professor no portal, estimulando o acesso sem poluir a mensagem com nomes técnicos de arquivos.

## Mensagem do E-mail
- **Remetente:** `prof.gabrielpiovesana@gmail.com` (via SMTP Gmail configurado na Edge Function).
- **Assunto:** `Novo material disponível | Prof. Gabriel Piovesana`
- **Conteúdo:**
  - Saudação personalizada com o primeiro nome do aluno: `Olá, Fulano!` (ou fallback seguro `Olá!` caso o nome não esteja preenchido).
  - Texto fixo e direto:
    > Há um novo arquivo disponível para você nos seus materiais privados.
  - Botão/link de ação: `[Acessar Área do Aluno]` apontando para `https://profgabrielpiovesana.github.io/profgabrielpiovesana/conta.html`.
- **Regra de privacidade e limpeza:** Não expor códigos internos ou nomes de arquivos PDF originais.

## Fluxo e Arquitetura
1. **Frontend (Painel do Professor):**
   - O professor submete o formulário com um ou mais PDFs e a seleção de alunos.
   - Cada PDF é validado, enviado ao Storage e registrado no banco via RPC `save_material`.
   - Após a publicação com sucesso do lote de arquivos, o frontend chama `api.notifyMaterial(studentIds)`.
   - Agrupamento em lote: se múltiplos arquivos forem publicados na mesma submissão, os alunos selecionados recebem **apenas um único e-mail** notificando que há novos materiais disponíveis, evitando spam.
   - **Garantia de não-bloqueio:** Se a chamada de notificação falhar ou oscilar, os materiais **permanecem salvos e publicados**. A mensagem do painel informa que a publicação foi concluída e relata o status da notificação.

2. **Edge Function (`gerenciar-alunos`):**
   - Nova ação: `action: 'notificar-material'`, recebendo `{ student_ids: string[] }`.
   - Autorização estrita: somente professor autenticado (validação `isProfessor` já existente).
   - Validação dos dados: `student_ids` deve ser um array com 1 ou mais UUIDs válidos.
   - Busca no banco os destinatários ativos em `alunos` (`user_id`, `nome`, `email`, `ativo = true`).
   - Utiliza o adaptador de e-mail (`mailer`) injetado no handler:
     - Em produção Deno: conecta ao SMTP Gmail usando variáveis de ambiente (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`).
     - Em testes locais: `mailer` mock injetado em `createHandler({ auth, db, mailer, allowedOrigins })`, garantindo execução offline, determinística e sem dependência de rede.
   - Respostas estáveis:
     - 200 `{ ok: true, enviados: number }` quando o envio for concluído.
     - 200 `{ ok: false, warning: 'smtp_nao_configurado' }` se as credenciais de SMTP não estiverem preenchidas no ambiente, sem falhar com 500.

3. **Segurança e Variáveis de Ambiente:**
   - Variáveis configuradas na Edge Function do Supabase:
     - `SMTP_USER`: `prof.gabrielpiovesana@gmail.com`
     - `SMTP_PASS`: senha de aplicativo do Gmail (armazenada exclusivamente nos segredos da Edge Function, nunca no Git).
     - `SMTP_HOST`: `smtp.gmail.com`
     - `SMTP_PORT`: `465`
   - O cliente frontend nunca tem acesso a credenciais SMTP nem a chaves de envio.
