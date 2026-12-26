# TUR-01 • revisão local

Base 812eab8. Aplicar somente em ambiente descartável com as migrações anteriores. A 0037 ainda não está no portal público. O script de teste usa o ambiente da 0036, as colunas de materiais necessárias, a função save_material da 0009, a política de leitura da 0034 e o contrato de turma da suíte 0036.

## Reprodução na raiz do projeto

- Execute `NODE_OPTIONS=--jitless node --test --test-isolation=none tests/portal/*.test.mjs`.
- Execute `bash local-dev/testes-0037/rodar.sh` com PostgreSQL 16 local.
- Execute `node local-dev/testes-0037/interface.cjs` com playwright-core acessível no NODE_PATH e CHROME_BIN apontando para o Chromium. TUR_SHOTS opcional aponta para uma pasta existente fora do site.

## Roteiro

No painel do professor, abra Turmas e crie dois grupos da mesma modalidade. Escolha turno e formato ou deixe a definir. Os horários ficam em aberto. Selecione alunos ativos, confira a ocupação e use Enviar PDF. Também é possível escolher Turma inteira em Materiais. Confira os nomes antes de confirmar. Cada arquivo publicado gera uma edição e um registro dos destinatários. Confira o histórico na turma e o PDF na seção pessoal de cada aluno. Teste ingresso posterior, transferência, fechamento e tentativa de envio com composição antiga.

## Escopo e pontos para o Gemini

- Grupos pedagógicos manuais de 3 a 5 lugares. Uma turma aberta por aluno por modalidade. Para a mesma modalidade use transferência. A lotação inclui inativos até remoção. Inativos não recebem novos PDFs. O aluno precisa de permissão vigente pelo fluxo de acesso existente. Inclusão no grupo não concede permissões nem confirma pagamento. A fila comercial e as vagas anunciadas continuam independentes.
- Confira a concorrência em sessões distintas e o efeito de transferir durante um envio. Cada PDF é transacional. Uma falha depois do primeiro arquivo pode resultar em lote parcial. O armazenamento continua a usar upload antes da RPC e compensação do portal.
- Revise a integração com a edição individual existente. A trilha registra o envio original mesmo se o professor depois alterar destinatários ou retirar a publicação. Aluno excluído do cadastro perde sua linha de destinatário. Transferência não revoga entregas antigas. As permissões permanecem sujeitas à política de leitura vigente.
- Cobertura pedagógica pendente por PDF e aluno. A entrega não comprova disponibilidade ou leitura e não é uma ocorrência definitiva por questão. O gerador futuro precisa consultar essas pendências antes de afirmar ineditismo.
- Chromium exercita os módulos de professor e publicação com navegação e transporte simulados. PostgreSQL exercita a RPC e can_read_material, sem Storage, SMTP ou sessão Supabase externa. Antes da publicação, validar os dois logins em homologação, os avisos e o download real.
