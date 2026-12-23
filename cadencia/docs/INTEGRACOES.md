# ⌚ Relógios e fontes de atividades — Cadencia 4.3

O atleta pode organizar de qual plataforma o Cadencia recebe cada modalidade e, quando a origem informa o aparelho, restringir a importação a determinados dispositivos. A autorização ocorre na conta do provedor; os filtros são aplicados pelo Cadencia às atividades recebidas. Não é necessário importar todos os treinos da conta.

## O que está disponível nesta versão

| Integração | Implementação atual | Condição para uso real |
|---|---|---|
| **Polar Flow / AccessLink v3** | Autorização individual, registro do atleta, notificações assinadas, busca de exercícios disponíveis, importação, filtros e desconexão. Testados com respostas simuladas. | Cadastrar o aplicativo, aceitar os termos aplicáveis, configurar credenciais e notificações e validar a instalação com uma conta autorizada. Começa desabilitada. |
| **Garmin Connect** | Cliente OAuth 2.0 com PKCE preparado e testado com respostas simuladas; opção de origem presente nos filtros. | **O recebimento de atividades ainda não foi implementado.** O botão de conexão permanece bloqueado, mesmo com credenciais, até implementar e validar o contrato técnico de entrega disponibilizado ao aplicativo no portal Garmin. |
| **Strava** | Fluxo existente de autorização, notificações e histórico opcional de 1, 2, 3 ou 6 meses, agora respeitando os filtros comuns. | Mantém o bloqueio de uso anterior: exige configuração e autorização específica do Strava para o armazenamento e as análises propostos pelo Cadencia. Consulte [STRAVA.md](STRAVA.md). |

O histórico de carga e bem-estar do **intervals.icu** tem documentação própria: [INTERVALS.md](INTERVALS.md). Ele não entra no diário de atividades e não usa os filtros por modalidade desta página.

Esta versão não foi homologada com contas reais da Polar ou da Garmin. Preencher credenciais não concede aprovação do provedor nem transforma os testes simulados em validação real. Consulte também o estado detalhado da [integração Garmin](GARMIN_API.md).

## 🏃 Escolher a origem por modalidade

Entre com a conta de **atleta** e abra **Relógios e fontes de atividades**, no painel inicial. As escolhas pertencem ao atleta; o treinador não conecta contas em seu lugar.

Em **De onde importar cada modalidade?**, escolha uma origem para cada linha:

| Modalidade no Cadencia | Exemplos |
|---|---|
| Corrida | Corrida ao ar livre e variantes identificadas pela origem. |
| Corrida indoor / esteira | Atividades classificadas explicitamente como corrida em esteira. |
| Ciclismo | Ciclismo ao ar livre e variantes identificadas pela origem. |
| Ciclismo indoor | Atividades classificadas como ciclismo indoor, spinning e equivalentes reconhecidos. |
| Musculação / força | Treinos reconhecidos de força, circuito e modalidades equivalentes. |
| Natação | Atividades reconhecidas de natação. |
| Outras modalidades | Esportes identificados que não pertencem aos grupos anteriores. |
| Modalidade não identificada | A origem não forneceu classificação suficiente. |

Cada linha aceita **Polar Flow**, **Garmin Connect**, **Strava**, **Qualquer integração conectada** ou **Não importar automaticamente**. Por exemplo, é possível selecionar Polar para corrida e outra integração disponível para ciclismo, sem importar a corrida dessa segunda origem.

Selecione **Salvar escolhas** para aplicar as mudanças. Elas afetam novas importações: atividades já importadas permanecem no histórico e podem receber atualizações da origem. A mudança não solicita, por si só, a recuperação de atividades filtradas anteriormente; na Polar, use **Buscar atividades disponíveis** para reavaliar as que ainda estiverem acessíveis.

O Cadencia não troca a origem automaticamente. Se você selecionar Garmin enquanto a transferência estiver indisponível, ou selecionar uma conta desconectada, outra plataforma não será utilizada como substituta. A distinção indoor/outdoor depende da classificação enviada pela plataforma; não é deduzida apenas pela ausência de GPS.

**Para evitar duplicações entre plataformas, escolha uma única origem por modalidade.** O mesmo treino pode chegar ao Strava e à Polar com identificadores diferentes. O Cadencia evita repetir a mesma atividade da mesma origem, mas não remove automaticamente treinos parecidos entre origens: isso poderia apagar uma segunda sessão legítima. A opção **Qualquer integração conectada** aceita esse risco de cópias.

## 🚴 Selecionar dispositivos

Abra **Filtrar também por dispositivo**. Os aparelhos aparecem depois que uma atividade é recebida e seu dispositivo é identificado, inclusive quando essa atividade é recusada pelo filtro de modalidade.

Para cada plataforma, é possível marcar **Importar somente dos dispositivos selecionados** e escolher um ou mais identificadores. Essa lista é específica de cada plataforma e vale para todas as modalidades importadas dela. Ela não configura uma lista diferente de relógios para cada esporte.

- Sem restrição de dispositivo, continua valendo o filtro de modalidade.
- Com uma lista de dispositivos selecionados, uma atividade sem identificador de aparelho é recusada; o sistema não presume que ela veio de um dos dispositivos escolhidos.
- Se a modalidade não puder ser identificada, vale a escolha da linha **Modalidade não identificada**. Para recusá-la, selecione **Não importar automaticamente** nessa linha.
- Um identificador pode representar um **modelo**, e não um aparelho individual. No Strava, o nome informado do dispositivo é tratado como modelo; dois relógios iguais podem ser indistinguíveis. Na Polar, utiliza-se o identificador do dispositivo quando disponível, com o modelo como alternativa.
- Identificadores são comparados dentro de cada plataforma. O mesmo nome em duas plataformas não comprova que se trata do mesmo relógio.

Se precisar descobrir um dispositivo antes de aceitar seus treinos, mantenha as modalidades correspondentes em **Não importar automaticamente**, receba uma atividade, atualize as conexões e confira os dispositivos descobertos. Depois, ajuste os filtros e solicite a busca das atividades ainda disponíveis. A opção Garmin poderá seguir esse fluxo somente quando seu receptor de atividades for implementado.

## 🔐 Autorizar Polar e compartilhar com o treinador

Com a instalação Polar habilitada:

1. Configure as origens desejadas e salve as escolhas.
2. No cartão **Polar Flow**, marque a autorização para transferir e armazenar os treinos no Cadencia.
3. Se desejar, marque **Permito que meu treinador vinculado consulte esses dados e indicadores**. Essa opção é **desmarcada por padrão** e não é necessária para conectar a conta.
4. Selecione **Conectar Polar Flow** e autorize o aplicativo no site da Polar.
5. Retorne ao Cadencia e acompanhe a fila e os contadores de atividades importadas ou filtradas. Novos exercícios disponibilizados pela Polar serão processados em segundo plano.

A senha da Polar é informada somente à Polar. A integração lê os exercícios autorizados; não envia a prescrição do treinador ao relógio nem altera os treinos no Polar Flow.

Sem consentimento de compartilhamento, os dados importados e seus indicadores ficam privados para o atleta e não alimentam a visualização do treinador. Com o consentimento, o treinador vinculado pode consultar os dados e as análises disponíveis. As atividades sincronizadas são espelhos de leitura: as medidas devem ser corrigidas na plataforma de origem. A conexão Strava mantém suas regras próprias de privacidade descritas em [STRAVA.md](STRAVA.md).

Para mudar o consentimento Polar nesta versão, desconecte e conecte novamente. **A desconexão remove os dados importados dessa conexão e suas análises**, portanto confira o aviso antes de confirmar: a reconexão não garante recuperar o histórico eliminado.

## 📅 Histórico e sincronização Polar

O adaptador implementado utiliza **Polar AccessLink v3**. Ele recebe exercícios disponibilizados pela Polar nos últimos **30 dias**, enviados ao Flow **depois do registro do atleta no aplicativo Cadencia**. Não importa automaticamente 1, 2, 3 ou 6 meses anteriores à conexão.

Essa é uma limitação do contrato v3 utilizado aqui, não uma afirmação de que toda API da Polar possui a mesma janela. A Polar também documenta uma API v4 com outro contrato; ela não está implementada nesta versão. As opções de histórico do Strava não são reaproveitadas para Polar.

Após conectar, o Cadencia solicita uma busca inicial. Depois, processa as notificações e busca periodicamente exercícios ainda desconhecidos. Use **Buscar atividades disponíveis** para atualizar os exercícios já importados e aplicar os filtros atuais aos que foram recusados anteriormente. A busca usa a janela oferecida pela Polar.

O processamento ocorre em fila persistida no PostgreSQL. Quando a Polar retorna as mesmas medidas, o Cadencia preserva a atividade, a carga, a avaliação usada e as análises associadas. Limites de API e falhas temporárias adiam o processamento. O painel mostra a fila, as falhas e a última sincronização.

As notificações v3 utilizadas informam novos exercícios. Não se deve presumir que toda edição ou exclusão posterior no Polar Flow será notificada ou refletida imediatamente. A busca das atividades ainda disponíveis pode atualizar seus dados; não existe nesta versão uma garantia de espelhamento de todas as alterações remotas.

## 📊 Medidas e comparação com a prescrição

O Cadencia importa duração, distância, frequência cardíaca e canais de amostras que a resposta efetivamente contém. Dados de sensores ausentes não são inventados: FC igual a zero é tratada como ausência de medição, e lacunas permanecem sinalizadas. Séries muito extensas podem ser reduzidas com aviso. Potência média só é calculada a partir de um canal medido com cobertura completa; ela não é apresentada como potência normalizada.

As amostras do contrato Polar v3 utilizado são organizadas por taxa de gravação e não fornecem, nesse fluxo, posições explícitas suficientes para reconstruir todas as pausas. Por isso, a atividade é marcada com cronologia não confiável para comparação por trecho. As amostras são preservadas para consulta, mas a análise de execução utiliza as medidas agregadas disponíveis e apresenta a limitação de confiança.

**Intervalos e pausas prescritos não são confirmados como cumpridos apenas com esses dados.** A nota calculada, quando houver dados suficientes e vínculo com uma prescrição, é uma comparação parcial. O dispositivo, o esporte ou a existência de amostras não garantem precisão completa da análise. A presença de uma categoria de importação também não implica um modelo de carga específico para todos os esportes, como natação ou musculação.

## 🛠️ Configurar Polar no servidor

Cadastre o aplicativo no [Polar AccessLink](https://admin.polaraccesslink.com/), confira o [acordo Polar API](https://www.polar.com/en/legal/polar-api-agreement) e mantenha uma política de privacidade compatível com os dados armazenados e o compartilhamento opcional com o treinador. As credenciais são do aplicativo; cada atleta concede sua própria autorização.

Configure o retorno OAuth exatamente como:

```text
https://SEU_DOMINIO/api/integrations/polar/callback
```

Use estas variáveis no ambiente do serviço. No Docker Compose, preencha o arquivo local `.env` da pasta `cadencia/`.

| Variável | Finalidade |
|---|---|
| `APP_ORIGIN` | Origem pública HTTPS, sem caminho, consulta ou fragmento, por exemplo `https://treinos.exemplo.com`. Deve corresponder ao site utilizado pelo atleta e ao retorno cadastrado. |
| `POLAR_ENABLED` | Começa como `false`. Use `true` durante a configuração das notificações e para operar a integração. A conexão também exige todos os demais campos. |
| `POLAR_CLIENT_ID` | Identificador do aplicativo AccessLink. |
| `POLAR_CLIENT_SECRET` | Segredo do aplicativo, utilizado somente no servidor. |
| `POLAR_TOKEN_KEY` | Chave de 32 bytes em hexadecimal, com 64 caracteres, para proteger os tokens no banco. |
| `POLAR_WEBHOOK_TOKEN` | Valor aleatório de 43 a 128 caracteres seguros para o caminho de notificações. Não é a chave de assinatura. |
| `POLAR_WEBHOOK_SECRET` | Chave de assinatura devolvida uma única vez pela Polar ao registrar o webhook. Deixe vazia apenas no registro inicial e preencha antes de conectar atletas. |

Gere a chave de criptografia localmente:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Gere outro valor, independente, para o token do caminho:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

Esses valores são segredos. Guarde a chave de criptografia também no procedimento protegido de recuperação da instalação: trocá-la sem migrar os tokens impede a leitura das autorizações armazenadas. Não envie `.env`, credenciais, tokens ou arquivos de assinatura ao GitHub.

### Registrar o webhook

O servidor precisa estar acessível pela origem HTTPS configurada antes do registro. Preencha as credenciais, a chave e o token do caminho; defina `POLAR_ENABLED=true` e inicie o serviço. Durante esse primeiro passo, `POLAR_WEBHOOK_SECRET` ainda estará vazio e a conexão dos atletas continuará bloqueada. O receptor aceita a verificação inicial de disponibilidade nesse estágio, mas não importa exercícios sem assinatura válida.

A ferramenta de registro exige um **arquivo de destino explícito**, grava o JSON com a propriedade `POLAR_WEBHOOK_SECRET` em arquivo protegido e não imprime o segredo. Ela recusa sobrescrever um arquivo existente. Crie o destino fora do repositório.

Em instalação Node, com as variáveis já exportadas, execute na pasta `cadencia/`:

```bash
mkdir -p "$HOME/.config/cadencia"
chmod 700 "$HOME/.config/cadencia"
npm run polar:webhook -- create --secret-file "$HOME/.config/cadencia/polar-webhook.json"
```

Se as variáveis estiverem apenas no `.env`, use o carregamento explícito do Node:

```bash
node --env-file=.env server/polar-webhook-cli.mjs create --secret-file "$HOME/.config/cadencia/polar-webhook.json"
```

No Docker Compose, execute o registro e copie o arquivo protegido antes de recriar o contêiner:

```bash
mkdir -p "$HOME/.config/cadencia"
chmod 700 "$HOME/.config/cadencia"
docker compose exec app npm run polar:webhook -- create --secret-file /tmp/cadencia-polar-webhook.json
docker compose cp app:/tmp/cadencia-polar-webhook.json "$HOME/.config/cadencia/polar-webhook.json"
chmod 600 "$HOME/.config/cadencia/polar-webhook.json"
```

Abra esse arquivo localmente em um editor e transfira o **valor da propriedade** `POLAR_WEBHOOK_SECRET` para a configuração do servidor. O arquivo é JSON, não um script: não use `source` para carregá-lo. Preserve a cópia em local protegido, fora do repositório, sem colar o conteúdo em terminal compartilhado ou suporte.

Recrie o serviço para carregar a nova configuração:

```bash
docker compose up --build -d
docker compose exec app npm run polar:webhook -- status
```

Em instalação sem Docker, reinicie o processo com o ambiente atualizado. O registro não acontece automaticamente na inicialização comum. A ferramenta `status` consulta a assinatura existente; não gera novamente o segredo. Se já houver uma assinatura para o mesmo endereço, `create` a reutiliza sem obter uma nova chave. Se a chave foi perdida ou a assinatura está inativa, revise a assinatura pelo procedimento oficial da Polar antes de liberar contas.

O AccessLink permite uma assinatura por aplicativo. Se houver outra URL registrada, a ferramenta informa o conflito e não a remove. O endereço usado é `/integrations/polar/webhook/` seguido pelo token secreto do caminho; esse endereço completo também não deve ser publicado.

### 🍎 Mac e Docker Desktop

O aplicativo pode funcionar localmente em `http://localhost:3000`, mas a Polar precisa alcançar seu receptor de notificações pela internet. Para testar a integração automática no Mac, use um servidor público HTTPS ou um túnel HTTPS de desenvolvimento direcionado à porta local 3000.

Defina `APP_ORIGIN` com essa origem pública, cadastre o retorno correspondente na Polar e acesse o Cadencia por esse mesmo endereço durante a autorização. A porta do PostgreSQL não precisa ser exposta. O Compose fornecido publica a aplicação apenas em `127.0.0.1:3000`; o túnel ou proxy encaminha as solicitações HTTP à aplicação.

Se o endereço do túnel mudar, atualize a origem, o cadastro OAuth e a assinatura de notificações correspondente. Recrie o serviço para aplicar alterações do `.env`. Para uso contínuo, utilize uma origem estável e mantenha o servidor em execução para receber e processar as notificações.

## Desconexão e manutenção

**Desconectar e excluir** interrompe a integração e remove do Cadencia suas atividades importadas, os vínculos com sessões e os indicadores derivados. Planos prescritos, registros manuais e comentários escritos pelos usuários são preservados. A atividade original não é excluída do Polar Flow.

A revogação remota pode ser concluída em segundo plano. Enquanto estiver pendente, a conexão local permanece interrompida e não é possível reconectar. A credencial necessária para essa revogação fica criptografada por no máximo sete dias; depois disso é eliminada, e o painel orienta conferir o acesso no provedor. Uma autorização Polar revogada detectada pela API também interrompe a conexão e remove os dados correspondentes.

A migração aditiva `007_device_integrations.sql` acrescenta conexões, autorizações temporárias, fila de processamento, controle de importações, dispositivos descobertos e preferências do atleta. Preserve as migrações anteriores e faça backup antes de atualizar. O comando de inicialização do Compose executa as migrações antes de iniciar a aplicação.

O processo web executa o trabalhador da fila; os trabalhos permanecem no PostgreSQL após reinícios. As cotas informadas pela Polar são respeitadas e a espera é persistida. Consulte os erros e processamentos recentes no painel antes de tentar reconectar uma conta: uma cota temporariamente esgotada não exige nova autorização.

## Referências oficiais

- [Polar AccessLink v3: autorização, exercícios, dispositivos, notificações e limites](https://www.polar.com/accesslink-api/).
- [Cadastro e gestão do aplicativo Polar AccessLink](https://admin.polaraccesslink.com/).
- [Acordo Polar API](https://www.polar.com/en/legal/polar-api-agreement).
- [Polar API v4 — contrato diferente, não implementado neste adaptador](https://www.polar.com/polar-api-v4/).
- [Garmin Connect Developer Program](https://developer.garmin.com/gc-developer-program/overview/), com detalhes de implementação em [GARMIN_API.md](GARMIN_API.md).
- [Documentação Strava](https://developers.strava.com/) e condições desta instalação em [STRAVA.md](STRAVA.md).
