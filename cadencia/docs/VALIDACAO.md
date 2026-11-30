# Validação da versão 3.0.0

Verificação em 30/11/2026, com Node.js 24.22.3 e PostgreSQL 17.12.

| Verificação | Resultado |
|---|---|
| Planejamento, sessões e restauração | 36 testes aprovados. |
| Editor de blocos e períodos semanais | 7 testes aprovados. |
| Aptidão, carga, datas e classificação | 27 testes aprovados; os 166 modelos originais foram incluídos na verificação do catálogo e do cálculo. |
| Perfil e entrada dos limiares | 7 testes aprovados, incluindo leitura e formatação do ritmo de limiar. |
| TSS e evolução diária | 37 testes aprovados, incluindo prioridade ritmo/FC, FTP, blocos, lacunas, condição inicial e os 166 modelos existentes. |
| Integração HTTP das versões 1, 2 e 3 | 54 testes reportados, incluindo três agrupadores. Cobrem autenticação, permissões, vínculo, avaliações, biblioteca, publicação, atividades e séries de carga. |
| Suíte completa com PostgreSQL real | **168 aprovados, nenhuma falha e nenhum ignorado.** |
| Suíte padrão com banco em memória (`npm test`) | **167 aprovados, nenhuma falha e 1 ignorado.** O caso de concorrência do vínculo exige transações reais e foi aprovado no PostgreSQL. |
| Sintaxe JavaScript | 26 módulos verificados, sem erro. |
| Conversão dos modelos para o editor | 166 de 166 modelos convertidos em blocos válidos, preservando duração estimada e pontos de carga. |
| Conferência no navegador da versão 3 | Abertura das cargas pelo treinador, gráfico e legenda, troca de intervalo sem reiniciar índices, seleção de plano e data futura pelo teclado, prévia de musculação por FC e gravação de corrida com ritmo não confiável usando FC. |
| Regressão da versão 2 | Na entrega anterior foram conferidos calendários semanal/mensal, disponibilidade, período semanal, personalização, biblioteca individual, rascunho e avaliação VDOT. Os testes automatizados desses recursos foram repetidos na versão 3. |
| Migrações existentes | `001_initial.sql` e `002_athletes_fitness.sql` permanecem byte a byte iguais às da versão 2; a extensão está em `003_training_load.sql`. |

A conferência visual usou a interface real conectada a um ambiente isolado de dados fictícios e respostas simuladas. Ela valida as interações observadas; não substitui os testes da API real. Cadastro, códigos, autorização e persistência foram testados pela API com PostgreSQL. Não foi feita uma execução completa de todos os fluxos autenticados no navegador com o banco real.

## Cobertura e correções relevantes

Os testes da versão 3 conferem o cálculo no servidor, a escolha de avaliações vigentes na data da atividade, a preservação das referências gravadas e a recusa de versões antigas em alterações e exclusões. Duas edições concorrentes da mesma atividade permitem apenas uma gravação. Valores inválidos ou excessivos de versão são rejeitados antes da consulta ao banco.

O atleta vinculado pode registrar o que realizou, mas continua impedido de prescrever seus planos ou alterar a condição inicial definida pelo treinador. Outros atletas e treinadores não podem consultar ou modificar seus registros. As novas rotas exigem as mesmas proteções de sessão, origem e CSRF.

As séries somam múltiplas atividades no dia, usam o histórico anterior à janela e não convertem planos passados em atividades realizadas. Cargas desconhecidas permanecem desconhecidas. A projeção usa um único plano escolhido e respeita a versão publicada que o atleta pode consultar. A condição inicial representa o fim do dia informado.

Os testes verificam cadastro independente, opção sem treinador, código destinado ao e-mail correto, expiração, uso único e resgate concorrente. Também verificam isolamento entre treinadores, bloqueio de prescrição pelo atleta vinculado, edição pelo atleta independente, preferências, biblioteca particular e proteção das avaliações.

As avaliações têm histórico e ordem de registro determinística: quando duas avaliações têm a mesma data e o mesmo instante registrado, a última inserção vence. Avaliações antigas inseridas posteriormente não substituem uma avaliação de data mais recente. A referência atual de uma métrica não desaparece por causa do limite de exibição do histórico.

Os alertas usam dias de calendário em `America/Sao_Paulo` e prazo inicial de **84 dias**, configurável. Foram conferidos a fronteira do prazo, datas inválidas/futuras, os modelos de velocidade e potência crítica, VDOT, FTP e a recusa de cálculos sem dados suficientes.

A publicação conserva sessões e cargas daquela versão. Novos ajustes de aptidão ou edições de modelos não alteram silenciosamente o material já publicado. O servidor calcula as cargas e verifica as permissões; não confia em valores de carga enviados pelo navegador.

Também foram corrigidos o fechamento de formulários durante gravações, a perda de alterações ao trocar o método de avaliação e respostas atrasadas que poderiam atualizar o indicador de carga com uma referência anterior.

## Reproduzir

```bash
npm ci
npm test
npm run check
```

Para os testes HTTP com PostgreSQL, use uma instalação exclusiva de testes. Cada suíte usa um esquema temporário de nome aleatório e remove somente esse esquema ao terminar. Não forneça a conexão de produção:

```bash
export TEST_DATABASE_URL='postgresql://USUARIO:SENHA@HOST:5432/BANCO_DE_TESTES'
npm run test:postgres
```

Para executar a suíte completa com o PostgreSQL nos testes de integração:

```bash
CADENCIA_TEST_POSTGRES=1 node --test tests/*.test.mjs
```

Mantenha `TEST_DATABASE_URL` definida. Se o banco de testes exigir TLS com certificado confiável, configure também `TEST_DATABASE_SSL=require`. No PowerShell, use `$env:TEST_DATABASE_URL = '...'` e `$env:CADENCIA_TEST_POSTGRES = '1'` antes dos comandos.

O adaptador de testes em memória reproduz o nome da restrição da migração inicial e a interpretação de campos DATE do driver PostgreSQL. Ele não substitui a verificação de transações concorrentes no banco real.

## Limites da verificação

O build Docker e o deploy no Render não foram executados nesta entrega. Não foram contratados serviços, configurados domínio/SMTP nem testada capacidade sob carga. As dependências de produção permanecem iguais às da entrega anterior, cuja consulta de vulnerabilidades no mesmo dia não reportou ocorrências conhecidas.

A instalação final deve passar pelas conferências operacionais do guia `PUBLICACAO.md`, incluindo recuperação de senha, DNS/HTTPS, backup/restauração, persistência entre dispositivos e isolamento entre contas.
