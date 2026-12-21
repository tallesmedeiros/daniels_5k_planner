# Validação da versão 4.3.0

Verificação com Node.js 24.22.3 e PostgreSQL 17.12, em bancos exclusivos de teste e dados fictícios.

## Resultado

| Verificação | Resultado |
|---|---|
| Suíte completa com PostgreSQL real | **446 aprovados, nenhuma falha e nenhum ignorado.** |
| Suíte padrão com banco em memória (`npm test`) | **442 aprovados, nenhuma falha e 2 ignorados**, de 444 reportados. Os casos de concorrência transacional também são verificados no PostgreSQL real. |
| Sintaxe JavaScript | 81 módulos de interface, servidor e testes verificados, sem erro. |
| Compatibilidade das migrações | As migrações `001` a `006` permanecem inalteradas. A versão 4.3 acrescenta `007_device_integrations.sql`, preservando os registros existentes. |
| Dependências | Nenhuma dependência acrescentada; versões das dependências existentes preservadas. |
| Conferência visual em navegador real | Não realizada nesta entrega. Renderização e eventos foram verificados por testes com adaptador DOM. |
| Strava real | Não conectado: sem autorização específica de uso ou credenciais de aplicativo. A integração permanece desabilitada; todas as respostas da API nos testes são simuladas. |
| Polar/Garmin reais | Nenhum aplicativo cadastrado ou conta real conectada. Polar foi testado com respostas simuladas; Garmin somente como cliente OAuth, sem transferência de atividades. |

Os testes de interface exercitam renderização, permissões e tratamento de dados, mas não substituem a conferência visual e os cliques em navegadores reais. Não se deve interpretar esses resultados como teste completo de todos os fluxos no navegador.

## Cobertura acrescentada

### Polar, Garmin e seleção das fontes

- Fluxos Polar completos com o aplicativo real e API externa simulada: OAuth, registro, fila inicial, notificações HMAC, filtros indoor/modalidade/dispositivo, importação repetida, exclusão local e desconexão.
- Compartilhamento Polar desmarcado ou autorizado: acesso do treinador corresponde ao consentimento; espelhos não podem ser editados e somente o atleta pode excluí-los.
- Estado OAuth de uso único vinculado à conta/sessão, cancelamento concorrente, conta externa duplicada e revogação criptografada de registro remoto órfão.
- Filtro de dispositivo desconhecido, descoberta mesmo de atividade filtrada, fonte única sem substituição automática e controle de versão concorrente das preferências.
- Filtros também aplicados a novos registros Strava; atualizações de espelhos existentes continuam possíveis.
- Limites globais de requisição, retomada da fila, 401 de geração anterior sem cancelar autorização nova, desconexão durante importação e eliminação da credencial temporária após sete dias.
- Conversão Polar com fuso informado, esporte detalhado, FC ausente, potência medida e séries extensas; cronologia sem posição das pausas não prova execução dos intervalos.
- Cliente Garmin OAuth PKCE: desafios, endpoints oficiais, renovação, identidade, permissões e revogação. Não existe teste de recebimento Garmin, pois o receptor ainda depende do contrato técnico do aplicativo.
- Ferramenta de registro Polar salva a chave de assinatura uma única vez em arquivo novo com permissão 0600, sem imprimi-la ou substituir assinatura de outro endereço.
- Interface verifica consentimento, filtros não salvos, conflito de versões, respostas após logout e indisponibilidade explícita de Garmin.

As chamadas externas continuam simuladas em ambas as suítes. Consulte [INTEGRACOES.md](INTEGRACOES.md) e [GARMIN_API.md](GARMIN_API.md) para os limites de operação.

### Conexão Strava

- Fluxo HTTP completo: cadastro, autorização, retorno OAuth, histórico, recebimento de nova atividade por webhook, isolamento do treinador, exclusão local e revogação.
- Estado OAuth vinculado ao atleta e à sessão, uso único, expiração, permissões, cancelamento durante troca do código e conta Strava já vinculada a outro usuário.
- Tokens criptografados, renovação com refresh token rotativo e respostas sem credenciais.
- Histórico de 1/2/3/6 meses, meses de calendário, paginação com limites fixos e distinção entre atividades encontradas e transferidas.
- Repetições de eventos, controle de geração da conexão, respostas 401/404 atrasadas e revogação antiga recebida depois de reconectar.
- Limites de API compartilhados, espera entre tentativas, retomada da fila e prioridade de exclusão/revogação mesmo com importação desabilitada.
- Revogação com erro permanece pendente; a credencial temporária é eliminada após sete dias, sem confirmação falsa de sucesso.
- Conversão de sensores ausentes, tempo decorrido, pausas, IDs extensos e reamostragem identificada.
- Treinador não recebe medidas, vínculos privados nem indicadores derivados; atividade espelhada não aceita edição local ou falsificação da origem.
- Purga remove análises e associações criadas concorrentemente, preservando planos, registros manuais e retorno escrito pelo atleta.
- Painel com consentimento, opções de histórico, progresso, reconexão e desconexão; atualização antiga descartada após logout.

A suíte com PostgreSQL usa o banco real para as transações; as chamadas externas ao Strava continuam simuladas. Ela não comprova autorização da plataforma, funcionamento com uma conta real ou entrega de notificações pela internet.

### Importação e análise automática

- Arquivos TCX/GPX reais e JSON: limites, XML inválido/DTD, entidades, horários, distância acumulada, FC ausente, voltas e lacunas curtas/longas.
- Integração TCX → análise: intervalos com pausa parada, corrida constante com os mesmos totais e prescrição por FC sem sensor disponível.
- Concordância completa, intensidade deslocada, pausa omitida/excessiva, ordem e quantidade dos estímulos, dados contraditórios, intensidade desconhecida e impossibilidade de obter 100 por arredondamento.
- Salvamento e análise na mesma transação, associação inequívoca ou explícita, preservação da escolha ao editar, exclusão seguida de reimportação e isolamento entre contas.
- Resumo por semana/mês, sessões futuras excluídas, ausência distinta de zero, contagem única após republicação e referência à prescrição original analisada.
- Dois uploads simultâneos no PostgreSQL real: análise persistida inclui ambas as atividades e o resumo conta a sessão uma vez.
- Eventos de interface com adaptador DOM: importar, selecionar modalidade GPX, salvar, resolver candidaturas, manter proprietário após atualização, preservar FC/precisão ao editar, alternar semana/mês e abrir a publicação histórica.
- Análises parciais identificadas mesmo com todos os canais agregados disponíveis; cores acompanhadas de valor e rótulo.


### Calendário e combinados

- Disponibilidade independente de corrida, bicicleta e força no mesmo dia, inclusive somente força e perfis antigos que ainda não informaram essa modalidade.
- Fluxo integrado de salvar preferências, publicar somente corrida ou somente bicicleta e acrescentar a outra modalidade e força, preservando sessões e publicações anteriores.
- Eventos dos controles de inclusão semanal/mensal executados com um adaptador DOM de teste: escolha de modalidade, preservação do dia/semana, passagem pela biblioteca e exibição das sessões acumuladas. Essa verificação não é um teste visual em navegador.

- Várias sessões no mesmo dia, horário opcional e preservação dos planos antigos.
- Combinados com duas a dez etapas, ordem consistente, transições válidas e confinamento à mesma semana e dia.
- Movimento do conjunto, remoção de etapas, renumeração e dissolução de um conjunto com somente uma etapa restante.
- Limite total de 28 sessões semanais e mínimo de três sessões de corrida/bicicleta em cada semana liberada para publicar. Musculação e outras modalidades não substituem esse mínimo.
- Validação de blocos, modalidades adicionais e consistência entre servidor e interface.

### Comparação e histórico

- Prescrição e carga congeladas por publicação, separadas do rascunho e de avaliações posteriores.
- Preservação das publicações anteriores após republicar ou retirar a publicação ativa.
- Recuperação da última publicação disponível na migração v3 e inicialização repetida sem duplicação.
- Duração, distância, intensidade e carga comparadas com identificação de estimativas e métodos incompatíveis.
- Dados ausentes distintos de zero; atividades excluídas deixam os totais incompletos.
- Várias atividades por execução, unicidade da associação e ausência de dupla contagem na evolução diária de carga.
- Distinção entre concluído, parcial, substituído, não realizado e ainda não informado. Sessões futuras não entram no denominador da aderência.
- Identificadores especiais de sessão preservados como propriedades próprias nos snapshots, sem alterar o protótipo dos dicionários.

### Retorno, comentários e acesso

- Retorno alterado somente pelo atleta; alterações do treinador preservam o relato existente.
- PSE e desconforto aceitam zero e deixam campos não preenchidos como ausentes.
- Correção de retorno após excluir uma atividade já vinculada, conservando a referência histórica. Novas associações a atividades excluídas são rejeitadas.
- Comentários com autoria determinada pelo servidor, ordem estável e conteúdo textual escapado na interface.
- Bloqueio de gravação antecipada de execução/retorno e permissão para comentar uma sessão futura.
- Isolamento entre atletas e treinadores; planos próprios anteriores ao vínculo permanecem privados e somente para consulta.
- Autenticação, origem, CSRF, controle de versão e conflitos concorrentes de associação de atividades.
- Renderização sem controles de retorno para treinador, histórico sem escrita e erros sem execução de HTML.

A suíte também repete as verificações anteriores de cadastro, vínculo, avaliações, biblioteca, planejamento, carga, datas, restauração e atividades. O catálogo original continua coberto pelos testes existentes.

## Reproduzir

Na pasta `cadencia/`:

```bash
npm ci
npm test
npm run check
```

Para os testes HTTP com PostgreSQL, use um banco exclusivo de teste. Cada suíte cria um esquema temporário aleatório e remove somente esse esquema ao terminar:

```bash
export TEST_DATABASE_URL='postgresql://USUARIO:SENHA@HOST:5432/BANCO_DE_TESTES'
npm run test:postgres
```

O comando inclui as APIs das versões 1 a 5 e os testes de autenticação, sincronização, privacidade e integração Strava, além dos fluxos Polar e preferências de importação. Para executar a suíte completa usando PostgreSQL nos testes de integração:

```bash
CADENCIA_TEST_POSTGRES=1 node --test tests/*.test.mjs
```

Mantenha `TEST_DATABASE_URL` definida. Se o banco de testes exigir TLS com certificado confiável, configure `TEST_DATABASE_SSL=require`. No PowerShell, defina as variáveis com `$env:TEST_DATABASE_URL = '...'` e `$env:CADENCIA_TEST_POSTGRES = '1'`.

## Limites da verificação

O banco em memória não substitui PostgreSQL para concorrência transacional e possui limitações na representação de propriedades JSONB especiais. Esses cenários são verificados no banco real e identificados explicitamente nos testes.

Não foram executados build Docker, deploy, testes de carga, DNS/HTTPS, entrega SMTP ou backup/restauração de uma instalação em produção. A conexão real com Strava exige autorização específica e configuração conforme [STRAVA.md](STRAVA.md). A integração Polar opera pela conta Flow após configuração; a transferência Garmin ainda não está disponível. Não há notificações automáticas de comentários nesta entrega. Arquivos TCX/GPX/JSON podem ser importados; arquivos FIT não são suportados.

Antes da publicação em produção, execute os cenários de interface e as conferências operacionais do [guia de publicação](PUBLICACAO.md), incluindo sessões múltiplas, combinado, comparação, retorno e comentários em contas distintas. O [guia da versão 4](FLUXOS_V4.md) descreve o uso e os limites de migração; [FLUXOS_ADERENCIA.md](FLUXOS_ADERENCIA.md) apresenta a importação e análise da versão 4.1.
