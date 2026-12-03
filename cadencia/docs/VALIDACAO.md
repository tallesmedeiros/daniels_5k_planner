# Validação da versão 4.0.1

Verificação com Node.js 24.22.3 e PostgreSQL 17.12, em bancos exclusivos de teste e dados fictícios.

## Resultado

| Verificação | Resultado |
|---|---|
| Suíte completa com PostgreSQL real | **248 aprovados, nenhuma falha e nenhum ignorado.** |
| Suíte padrão com banco em memória (`npm test`) | **245 aprovados, nenhuma falha e 2 ignorados**, de 247 reportados. Os dois casos são verificados no PostgreSQL real. |
| Sintaxe JavaScript | 39 módulos de interface, servidor e testes verificados, sem erro. |
| Compatibilidade das migrações | As migrações `001`, `002` e `003` permanecem inalteradas. As novas tabelas são criadas por `004_execution_feedback.sql`. |
| Dependências | Nenhuma dependência acrescentada; versões das dependências existentes preservadas. |
| Conferência visual em navegador real | Não concluída nesta entrega: o navegador remoto não conseguiu acessar o servidor local de teste. |

Os testes de interface exercitam renderização, permissões e tratamento de dados, mas não substituem a conferência visual e os cliques em navegadores reais. Não se deve interpretar esses resultados como teste completo de todos os fluxos no navegador.

## Cobertura acrescentada

### Calendário e combinados

- Disponibilidade independente de corrida, bicicleta e força no mesmo dia, inclusive somente força e perfis antigos que ainda não informaram essa modalidade.
- Fluxo integrado de salvar preferências, publicar somente corrida ou somente bicicleta e acrescentar a outra modalidade e força, preservando sessões e publicações anteriores.
- Eventos dos controles de inclusão semanal/mensal executados com um adaptador DOM de teste: escolha de modalidade, preservação do dia/semana, passagem pela biblioteca e exibição das sessões acumuladas. Essa verificação não é um teste visual em navegador.

- Várias sessões no mesmo dia, horário opcional e preservação dos planos antigos.
- Combinados com duas a dez etapas, ordem consistente, transições válidas e confinamento à mesma semana e dia.
- Movimento do conjunto, remoção de etapas, renumeração e dissolução de um conjunto com somente uma etapa restante.
- Limite total de 28 sessões semanais e mínimo de três sessões de corrida/bicicleta para publicar. Musculação e outras modalidades não substituem esse mínimo.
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

O comando inclui as APIs das versões 1 a 4. Para executar a suíte completa usando PostgreSQL nos testes de integração:

```bash
CADENCIA_TEST_POSTGRES=1 node --test tests/*.test.mjs
```

Mantenha `TEST_DATABASE_URL` definida. Se o banco de testes exigir TLS com certificado confiável, configure `TEST_DATABASE_SSL=require`. No PowerShell, defina as variáveis com `$env:TEST_DATABASE_URL = '...'` e `$env:CADENCIA_TEST_POSTGRES = '1'`.

## Limites da verificação

O banco em memória não substitui PostgreSQL para concorrência transacional e possui limitações na representação de propriedades JSONB especiais. Esses cenários são verificados no banco real e identificados explicitamente nos testes.

Não foram executados build Docker, deploy, testes de carga, DNS/HTTPS, entrega SMTP ou backup/restauração de uma instalação em produção. Não há sincronização com relógios nem notificações automáticas de comentários nesta entrega.

Antes da publicação em produção, execute os cenários de interface e as conferências operacionais do [guia de publicação](PUBLICACAO.md), incluindo sessões múltiplas, combinado, comparação, retorno e comentários em contas distintas. O [guia da versão 4](FLUXOS_V4.md) descreve o uso e os limites de migração.
