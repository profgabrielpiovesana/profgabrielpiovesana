# Mensalidades por Pix

A cobrança é emitida pelo professor para um aluno e um mês. O Asaas fornece a página com o Pix dinâmico. A confirmação do recebimento e o controle de acesso são automáticos. Não há geração recorrente de cobranças, lembretes ou pagamento por cartão nesta versão.

## Operação

1. Cadastre o pagador no Asaas e confira se o ID de cliente pertence ao responsável correto. O nome e o e-mail informados no portal ficam no cadastro financeiro interno. Não alteram o destinatário das notificações do Asaas.
2. Em **Pagamentos**, selecione o aluno, competência, vencimento dentro do mês, valor, ID do cliente e responsável. Informe o valor efetivo, inclusive no mês de dezembro. Por exemplo, uma mensalidade de R$ 350 cobrada pela metade fica em R$ 175.
3. Marque a vinculação apenas quando desejar iniciar o controle automático. A opção permanece ativa nas próximas competências, mesmo quando uma emissão futura for feita com a caixa desmarcada. A primeira vinculação sem pagamento válido suspende imediatamente as aulas. Quem já tinha acesso manual permanece no modo manual até a vinculação.
4. O aluno acessa **Pagamentos** pelo menu da conta ou diretamente após o login quando suspenso por mensalidade. A opção **Pagar com Pix** abre a fatura no Asaas. O portal reconsulta o acesso ao recuperar o foco e no botão de atualização.

O prazo é calculado pelo vencimento. Para 11/12/2026, o mês seguinte vence em 11/01/2027, com tolerância até o fim de 14/01 em São Paulo. Para dia inexistente no mês seguinte usa-se o último dia desse mês. O pagamento tardio não desloca o ciclo. A desativação manual prevalece sobre o pagamento. O estorno integral ou parcial invalida a respectiva renovação. Outra mensalidade paga e válida preserva o acesso.

## Configuração por ambiente

- Aplicar a migração 022 após a 021 uma única vez. O portal usa a função meu_status_mensalidade para consultar a matrícula. Não publicar o frontend antes da migração.
- Configurar PORTAL_ALLOWED_ORIGIN com a origem HTTPS do portal. Em teste usar ASAAS_ENVIRONMENT=sandbox e ASAAS_SANDBOX_API_KEY. Em produção usar ASAAS_ENVIRONMENT=production e ASAAS_API_KEY. Usar segredos exclusivos do servidor em cada projeto, sem autorização de saques.
- Publicar faturar-mensalidade e receber-pix-asaas com o módulo compartilhado. O emissor autentica o usuário no Supabase e verifica o papel de professor. O receptor usa autenticação do Asaas e precisa aceitar requisições sem JWT do Supabase.
- Gerar um segredo de webhook exclusivo de alta entropia com 32 a 255 caracteres. Salvar como ASAAS_WEBHOOK_TOKEN no Supabase e como token de autenticação do webhook no Asaas. Não reutilizar a chave da API.
- Registrar o endereço HTTPS do projeto correto seguido de /functions/v1/receber-pix-asaas, versão 3, entrega sequencial, eventos PAYMENT_RECEIVED, PAYMENT_REFUNDED e PAYMENT_PARTIALLY_REFUNDED. Verificar que a fila está ativa. O receptor consulta o pagamento no Asaas e confere ID, referência, cliente, modalidade e valor antes da baixa. Agendamento e estado CONFIRMED não liberam acesso.
- Não emitir cobranças reais para validar a instalação. Verificar autenticação, configuração do webhook e disponibilidade da API em modo de leitura. Depois da primeira cobrança autorizada, conferir a entrega do evento e o estado da fatura.

## Conciliação

A chave única por aluno e competência evita duplicação. Repita a emissão com os mesmos dados para recuperar um link se houver falha de rede. Se a situação continuar pendente, confira a cobrança no Asaas pela referência externa igual ao UUID da mensalidade. Não libere manualmente pelo comprovante de agendamento. Quando a fila falhar, corrija a configuração antes de reenviar o evento pelo Asaas. Se a cobrança não tiver sido criada, a reserva precisa de revisão administrativa antes de uma nova tentativa.
