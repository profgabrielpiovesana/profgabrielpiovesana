# MAT-02 • Minha matrícula

Branch codex/minha-matricula sobre 812eab8. A migração 0038 depende da 0036 e reserva a numeração 0037 para Turmas. Não há consulta à tabela de grupos em desenvolvimento.

O menu Conta exibe Minha matrícula abaixo de Meu perfil. A página inicial também oferece os atalhos Minha matrícula, Pagamentos (quando habilitado) e Benefícios. A seção de matrícula mostra o último contrato aceito da própria conta ativa. Ela continua disponível em Pagamentos quando o acesso pedagógico é restrito. Em encerramento com conta ainda ativa o titular conserva a cópia do acordo, sem reabrir biblioteca ou lista. Conta desativada e professor não consultam pela RPC. Não há envio de CPF, e-mail do responsável, chave de convite ou identificador do pagamento.

O texto é o da proposta aceita. A frequência, o turno/formato e o recesso só são destacados se as linhas históricas forem reconhecidas. A turma exibida é a contratada. Não há tentativa de adivinhar a turma atual, descontos correntes ou horários. O PDF local usa páginas renderizadas em imagem. O texto selecionável continua disponível em Ver contrato completo.

## Validação local

- Execute na raiz `NODE_OPTIONS=--jitless node --test --test-isolation=none tests/portal/*.test.mjs`.
- Execute `bash local-dev/testes-0038/rodar.sh` com PostgreSQL 16 isolado. O script usa as migrações e fixtures da suíte 0036 e aplica 0038 apenas no cluster temporário.
- Execute `node local-dev/testes-0038/interface.cjs` com playwright-core no NODE_PATH e CHROME_BIN apontando ao Chromium. MAT_SHOTS é um diretório opcional para capturas fictícias e PDF, fora do site. O teste usa a página real com transporte Supabase simulado.
- Ao integrar com Turmas, atualizar a versão do entry.mjs para invalidar cache se uma branch tiver sido publicada separadamente. Conferir titularidade, logout, área de pagamento e download em homologação. A publicação exige aplicar a RPC antes de expor a interface.
