# Mensalidades por Pix

O professor pode ativar um plano por aluno ou emitir um Pix avulso para alunos sem plano. O Asaas fornece o Pix dinâmico. Não há débito automático na conta do pagador. O portal confirma o recebimento pelo webhook e aplica o prazo de acesso. Mensagens e cartão ficam fora desta versão.

## Operação

1. Cadastre o pagador no Asaas e confira se o ID de cliente pertence ao responsável correto. O nome e o e-mail do portal são internos. Confira separadamente as preferências de notificação do Asaas.
2. Em **Pagamentos**, selecione o aluno, primeiro mês, dia de vencimento, valor padrão e pagador. A primeira parcela pode ter valor próprio. Para R$ 330 mensais com R$ 165 de janeiro somados em fevereiro, configure fevereiro como primeiro mês, R$ 330 como padrão e R$ 495 só no primeiro mês.
3. **Ativar cobrança mensal** exige confirmação e vincula o acesso imediatamente. Alunos sem pagamento válido ficam sem acesso às aulas. Uma matrícula manual continua manual até a ativação. O plano não concede crédito inicial. Para o período de transição, escolha quando ativar e combine previamente a data do primeiro pagamento.
4. Em **Ajustar um único mês**, escolha o mês, confira a data de emissão, informe o valor total desejado e salve. Para remover o ajuste antes da emissão, salve com o valor em branco. A reserva do mês congela o valor. Os demais meses continuam com o valor padrão.
5. A rotina roda a cada hora, no minuto 07. A emissão começa cinco dias corridos antes, na data de São Paulo. Ao cadastrar um plano dentro desse período, a próxima execução pode emitir a cobrança, inclusive do mês corrente já vencido. Não há emissão retroativa de meses anteriores. O dia 31 vira o último dia em meses curtos e volta a 31 nos meses que o têm. Alterar a data não recalcula faturas nem prazos já emitidos.
6. **Pausar emissões** preserva faturas e prazos. Alunos inativos não geram novas mensalidades. A reativação verifica o mês atual. Emissão avulsa fica disponível para matrículas sem plano.
7. O aluno acessa **Pagamentos** pelo menu da conta ou diretamente após o login se bloqueado. O portal reconsulta o acesso ao recuperar o foco e no botão de atualização.

O prazo depende do vencimento, não da data do pagamento. Vencendo em 05/02/2027, a cobrança sai em 31/01 e o recebimento mantém acesso até o fim de 07/03. Sem renovação, bloqueio em 08/03 às 00h de São Paulo. Para vencimento dia 1, bloqueio dia 4. Cada nova cobrança Pix envia ao Asaas multa única de 2% e juros de 1% ao mês. A tolerância do portal não altera o vencimento. Quando a API informa o valor original, ele deve corresponder à cobrança. Estorno integral ou parcial invalida aquela renovação. Desativação manual prevalece sobre pagamentos.

## Configuração por ambiente

- Aplicar 022 após 021 e depois 024, uma única vez. A 024 independe da frente de mensagens. O portal usa a função meu_status_mensalidade para consultar a matrícula. Não publicar o frontend antes da migração.
- Configurar PORTAL_ALLOWED_ORIGIN com a origem HTTPS do portal. Em teste usar ASAAS_ENVIRONMENT=sandbox e ASAAS_SANDBOX_API_KEY. Em produção usar ASAAS_ENVIRONMENT=production e ASAAS_API_KEY. Usar segredos exclusivos do servidor em cada projeto, sem autorização de saques.
- Publicar faturar-mensalidade e receber-pix-asaas com o módulo compartilhado. Desligar a verificação JWT legada do gateway nas duas funções. O emissor valida o usuário e o papel de professor ou consome um ticket único de dez minutos vinculado a uma fatura reservada pelo servidor. O receptor usa autenticação do Asaas e precisa aceitar requisições sem JWT do Supabase.
- Gerar um segredo de webhook exclusivo de alta entropia com 32 a 255 caracteres. Salvar como ASAAS_WEBHOOK_TOKEN no Supabase e como token de autenticação do webhook no Asaas. Não reutilizar a chave da API.
- Registrar o endereço HTTPS do projeto correto seguido de /functions/v1/receber-pix-asaas, versão 3, entrega sequencial, eventos PAYMENT_RECEIVED, PAYMENT_REFUNDED e PAYMENT_PARTIALLY_REFUNDED. Verificar que a fila está ativa. O receptor consulta o pagamento no Asaas e confere ID, referência, cliente, modalidade e valor antes da baixa. Agendamento e estado CONFIRMED não liberam acesso.
- Não emitir cobranças reais para validar a instalação. Verificar autenticação, configuração do webhook e disponibilidade da API em modo de leitura. Depois da primeira cobrança autorizada, conferir a entrega do evento e o estado da fatura.

- Em supabase/ops/agendar-pix.sql substituir PROJECT_REF pela referência correta. Verificar o job portal-pix-horario em cron.job e os retornos em net._http_response. Não expor os tickets. Rodar supabase/tests/planos_pix.sql somente em teste, com rollback.

## Conciliação

A chave única por aluno e competência evita duplicação. Em planos, a fila tenta recuperar o link pela referência após falha de rede. Em cobranças avulsas, repita com os mesmos dados. Se a situação continuar pendente, confira a cobrança no Asaas pela referência externa igual ao UUID da mensalidade. Não libere manualmente pelo comprovante de agendamento. Quando a fila falhar, corrija a configuração antes de reenviar o evento pelo Asaas. Se a cobrança não tiver sido criada, a reserva precisa de revisão administrativa antes de uma nova tentativa.
