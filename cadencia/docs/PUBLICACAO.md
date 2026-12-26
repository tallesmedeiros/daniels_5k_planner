# Publicar o Cadencia Studio na internet

Guia atualizado para a versão 4.3 independente do Cadencia Studio.

O resultado esperado é um endereço HTTPS com cadastro independente de atletas e treinadores, conexão opcional por código, calendário com várias sessões por dia e treinos combinados, registro de atividades e acompanhamento de TSS, ATL, CTL e TSB. A versão 4 acrescenta comparação entre prescrição e execução, retorno do atleta e comentários por sessão. O treinador salva rascunhos e publica versões para seus atletas; as publicações e seus registros de acompanhamento são preservados. Os dados ficam em PostgreSQL e podem ser acessados de outro computador ou celular.

Consulte [FLUXOS_V4.md](FLUXOS_V4.md) para várias sessões, combinados, execução, retorno e comentários; [FLUXOS_V3.md](FLUXOS_V3.md) para atividades, carga e evolução; e [FLUXOS_V2.md](FLUXOS_V2.md) para os fluxos anteriores de cadastro, vínculo e planejamento. As fórmulas e hipóteses estão em [METODOLOGIA_CARGA.md](METODOLOGIA_CARGA.md) e [METODOLOGIA_APTIDAO.md](METODOLOGIA_APTIDAO.md).

A demonstração anterior continua sendo um site separado. Os rascunhos daquela demonstração estão no navegador em que foram criados; eles não migram para o banco automaticamente. Exporte-os em JSON na demonstração para manter uma cópia antes de iniciar a transição.

A versão 4.1 adiciona importação TCX/GPX/JSON, associação automática, índice de aderência por sessão e resumos semanais/mensais. Aplique também `005_session_adherence.sql`, mantendo as migrações anteriores. Consulte [FLUXOS_ADERENCIA.md](FLUXOS_ADERENCIA.md) para testar um upload, conferir uma nota parcial e resolver duas sessões candidatas.

A versão 4.2 acrescenta a migração aditiva `006_strava.sql` e a integração opcional Strava, desabilitada por padrão. Sua ativação para histórico e indicadores depende de autorização específica, além das credenciais e do endereço HTTPS público. Consulte [STRAVA.md](STRAVA.md). O deploy comum não conecta contas nem registra notificações no Strava.

A versão 4.3 acrescenta `007_device_integrations.sql`, conector Polar AccessLink v3 e filtros de origem/modalidade/dispositivo para o atleta. Polar requer aplicativo cadastrado, credenciais e notificações HTTPS; começa desabilitado. Garmin tem cliente OAuth preparado, mas a transferência permanece indisponível até implementar o contrato técnico do aplicativo no portal. Consulte [INTEGRACOES.md](INTEGRACOES.md) e [GARMIN_API.md](GARMIN_API.md). O deploy não ativa contas externas.

## 1. Entender a instalação

| Componente | Onde fica | Responsabilidade |
|---|---|---|
| Código-fonte | Pasta `cadencia/` de `tallesmedeiros/daniels_5k_planner` no GitHub | Manter versões e fornecer o código web ao provedor, preservando o projeto Python. |
| Aplicação Node.js | Serviço web no Render | Entregar a interface, autenticar usuários e aplicar as permissões. |
| PostgreSQL | Banco gerenciado no Render | Guardar contas, vínculos, avaliações, preferências, bibliotecas particulares, planejamentos, publicações, atividades, bases de carga, execuções, retornos e comentários. |
| Domínio | Registrador de sua escolha | Dar um endereço próprio ao sistema, se desejar. |
| SMTP | Provedor de e-mail de sua escolha | Enviar recuperação de senha, confirmação de endereço e convites. |

Não é necessário manter seu computador ligado depois da publicação. Não é necessário contratar um serviço separado para hospedar apenas os arquivos HTML.

A configuração de hospedagem é um ponto de partida para uma operação pequena. O sistema admite contas independentes de treinadores e seus atletas; isso não constitui uma garantia de capacidade. Ajuste os recursos ao uso observado. Não foram estabelecidos limites por teste de carga.

## 2. Preparar contas e arquivos

Você utilizará o repositório escolhido [tallesmedeiros/daniels_5k_planner](https://github.com/tallesmedeiros/daniels_5k_planner) e uma conta no [Render](https://render.com/). O domínio próprio é opcional: primeiro é possível usar o endereço fornecido pelo Render.

Para trabalhar com o repositório escolhido, abra a pasta `cadencia/`, onde ficam `package.json`, `Dockerfile`, `compose.yaml` e os arquivos da aplicação. Os arquivos Python existentes permanecem fora dessa pasta. Se usar o ZIP independente, extraia-o e abra `cadencia-studio-publicacao/`; os comandos locais são os mesmos. Não envie o ZIP fechado como único arquivo do repositório.

Para seguir os comandos locais, instale [Docker com Compose](https://docs.docker.com/compose/install/), [Git](https://git-scm.com/downloads) e [Node.js 24](https://nodejs.org/en/download). O Docker executa a aplicação e o banco; Node.js é usado nos testes locais.

## 3. Testar no seu computador

Crie o arquivo local de configuração:

```bash
cp .env.example .env
```

No Windows, você também pode copiar o arquivo pelo explorador e renomeá-lo para `.env`.

Abra `.env` em um editor e preencha:

| Variável | O que informar |
|---|---|
| `POSTGRES_PASSWORD` | Senha aleatória hexadecimal para o banco local. |
| `ADMIN_EMAIL` | Seu e-mail, que será o login do treinador. |
| `ADMIN_NAME` | Nome a exibir na conta do treinador. |
| `ADMIN_PASSWORD` | Senha exclusiva, com pelo menos 12 caracteres. |

Uma senha hexadecimal para o banco pode ser gerada no seu terminal:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Copie o resultado para `POSTGRES_PASSWORD`. Não publique o arquivo `.env`: ele já está excluído pelo `.gitignore`.

Inicie os contêineres:

```bash
docker compose up --build -d
docker compose logs --tail=100 app
```

Quando a aplicação estiver ouvindo na porta 3000, abra <http://localhost:3000>. Use esse endereço exatamente: nesta configuração, `http://127.0.0.1:3000` representa uma origem diferente e não é o endereço configurado para autenticação.

Entre com `ADMIN_EMAIL` e `ADMIN_PASSWORD`. A conta inicial é criada somente quando o banco ainda não contém usuários. Alterar essas variáveis posteriormente não muda a senha de uma conta existente.

Execute os testes na pasta do projeto:

```bash
npm ci
npm test
```

Faça um teste funcional com cadastro independente de atleta, código de vínculo e plano de duas semanas. Inclua duas sessões no mesmo dia, agrupe-as em um combinado e publique o plano. Registre também os limiares LTP, LTHR e FTP aplicáveis, uma atividade realizada e confira a tela **Carga e evolução**. Em **Execução e comentários**, selecione uma sessão cuja data já chegou, associe a atividade, registre o estado e preencha o retorno como atleta. Confira a comparação e responda com um comentário como treinador. Use uma janela anônima para separar os acessos. Não é preciso configurar SMTP para o treinador copiar e entregar o código manualmente ou usar os comentários.

Para interromper sem apagar o banco:

```bash
docker compose down
```

O volume do PostgreSQL permanece. A opção `-v` de `docker compose down` apaga esse volume e seus dados; não a use como rotina.

## 4. Usar o repositório escolhido no GitHub

O destino é [tallesmedeiros/daniels_5k_planner](https://github.com/tallesmedeiros/daniels_5k_planner). A aplicação web deve ficar em `cadencia/`; os arquivos do gerador Python permanecem em seus locais atuais. Não inicialize outro repositório dentro de `cadencia/`.

Para obter uma cópia do repositório:

```bash
git clone https://github.com/tallesmedeiros/daniels_5k_planner.git
cd daniels_5k_planner
```

Selecione a branch que contém a entrega do Cadencia. Antes de configurar o Render, confira estes caminhos nessa branch:

| Caminho no repositório | Uso |
|---|---|
| `cadencia/package.json` | Dependências e comandos da aplicação web. |
| `cadencia/Dockerfile` | Construção da imagem do serviço web. |
| `cadencia/docs/PUBLICACAO.md` | Este guia. |
| `cadencia/render.yaml` | Configuração preservada para o pacote independente. |
| `render.yaml` | Blueprint para este repositório, com `rootDir: cadencia` no serviço web. |

Se a entrega já estiver no GitHub, não é necessário enviar os arquivos novamente. Para testar a cópia clonada, entre em `cadencia/` e siga a seção 3.

### Se estiver adicionando os arquivos a partir do ZIP

Crie uma branch na raiz de `daniels_5k_planner`:

```bash
git switch -c publicar-cadencia
```

Copie o **conteúdo** de `cadencia-studio-publicacao/` para a pasta `cadencia/`. Não copie `.env`, `node_modules` ou backups. Prepare também o `render.yaml` da raiz: ele deve conter os recursos completos do `cadencia/render.yaml`, acrescentando `rootDir: cadencia` dentro do serviço web. Preserve os arquivos Python existentes. Se já houver outro Blueprint na raiz, revise como combiná-lo antes de substituir o arquivo.

Depois dos testes, na raiz do repositório:

```bash
git add cadencia render.yaml
git diff --cached --stat
git status --short
```

Confira que somente os arquivos previstos foram incluídos, sem senhas ou dados de usuários. Em seguida:

```bash
git commit -m "Adiciona Cadencia Studio para hospedagem"
git push -u origin publicar-cadencia
```

Revise a alteração no GitHub e incorpore-a à branch que utilizará em produção. Autentique-se pelo método oferecido pelo Git/GitHub; não escreva tokens no endereço do repositório.

### Usar somente o pacote independente

Se optar futuramente por um repositório exclusivo para o site, coloque o conteúdo do ZIP na raiz desse repositório. Nesse caso, o `render.yaml` original do pacote funciona sem `rootDir: cadencia`, pois `package.json` e `Dockerfile` já estão na raiz. Essa alternativa não exige mudanças nos arquivos Python do repositório escolhido.

## 5. Criar a hospedagem no Render

No repositório escolhido, use o **`render.yaml` da raiz**, preparado com `rootDir: cadencia` para o serviço web. Ele descreve o serviço e seu banco. O processo pelo painel usa a opção **Blueprint**, que lê esse arquivo. [Documentação oficial de Blueprints](https://render.com/docs/infrastructure-as-code).

1. Entre no painel do Render.
2. Clique em **New → Blueprint**.
3. Conecte sua conta GitHub e autorize o acesso ao repositório `tallesmedeiros/daniels_5k_planner`.
4. Selecione esse repositório e a branch que já contém a entrega revisada do Cadencia.
5. Informe **Blueprint Path: `render.yaml`**, usando o arquivo da raiz do repositório.
6. Confira os recursos `cadencia-studio-web` e `cadencia-studio-db`; o serviço web deve usar **Root Directory: `cadencia`**.
7. Preencha os valores solicitados para `ADMIN_EMAIL`, `ADMIN_NAME` e `ADMIN_PASSWORD`.
8. Confira os preços exibidos e confirme **Deploy Blueprint** somente quando concordar com a contratação.

As configurações de caminho para este repositório são:

| Configuração | Valor |
|---|---|
| Blueprint Path | `render.yaml` |
| Root Directory do serviço web | `cadencia` |
| `rootDir` no Blueprint externo | `cadencia` |
| `dockerfilePath` | `./Dockerfile` |
| `dockerContext` | `.` |
| `preDeployCommand` | `npm run migrate` |

Os três últimos valores são relativos à pasta do serviço. Não use `cadencia/Dockerfile` junto com `rootDir: cadencia`, pois isso apontaria para uma pasta duplicada. O [guia de subdiretórios do Render](https://render.com/docs/monorepo-support) explica essa resolução.

**Blueprint Path não define Root Directory.** Se escolher o caminho alternativo `cadencia/render.yaml`, esse YAML precisa também declarar `rootDir: cadencia` no serviço web. O arquivo interno fornecido permanece sem esse campo para funcionar no ZIP independente; por isso, a configuração recomendada neste repositório utiliza o Blueprint externo da raiz. Para um serviço gerenciado por Blueprint, mantenha o `rootDir` no YAML, além de conferir o valor no painel.

No pacote independente colocado na raiz de outro repositório, use `Blueprint Path: render.yaml` e deixe Root Directory vazio. Não acrescente `rootDir: cadencia` nesse cenário.

O arquivo utiliza os identificadores de planos pagos `0.5c-512mb` para o serviço web e `0.1c-256mb` para o banco. Eles são uma configuração inicial, não uma garantia de capacidade. Os dois recursos usam a mesma região, `virginia`; se quiser outra região disponível, altere **ambos** no YAML antes da criação. Consulte [preços](https://render.com/pricing) e [referência do Blueprint](https://render.com/docs/blueprint-spec).

Durante a implantação, o Render monta a imagem Docker, executa `npm run migrate` e inicia o servidor. A aplicação também verifica as migrações na inicialização, sem reaplicar as já registradas. O banco usa armazenamento persistente independente dos arquivos temporários da aplicação.

A atualização automática de código está desligada no serviço (`autoDeployTrigger: off`) para permitir a revisão dos testes antes de cada publicação. O Blueprint tem uma configuração própria de **Auto Sync**: desligue-a também se quiser revisar manualmente alterações futuras no `render.yaml`.

## 6. Conferir as variáveis e o endereço

Abra o serviço web e consulte **Environment**. A instalação deve conter:

| Variável | Configuração em produção |
|---|---|
| `NODE_ENV` | `production`, já definida no YAML. |
| `PORT` | `10000`, já definida no YAML. |
| `DATABASE_URL` | Ligação ao PostgreSQL criada pelo Blueprint. Não a copie para código ou interface. |
| `DATABASE_SSL` | `disable` para a conexão privada usada por esta configuração. Para PostgreSQL externo com TLS, use `require`. |
| `ADMIN_EMAIL` | Login da conta inicial e responsável pela revisão profissional. |
| `ADMIN_NAME` | Seu nome no sistema. |
| `ADMIN_PASSWORD` | Senha inicial; remover após confirmar a criação e o acesso à conta. |
| `APP_ORIGIN` | Opcional no primeiro deploy do Render; a aplicação usa `RENDER_EXTERNAL_URL`. Ao usar domínio próprio, informe a origem HTTPS exata. |
| `CREF_VERIFICATION_API_URL` | Opcional. Endpoint HTTPS autorizado para consulta automatizada do CREF. |
| `CREF_VERIFICATION_API_TOKEN` | Opcional. Segredo do endpoint de consulta, fornecido ao servidor. |

O Render disponibiliza `RENDER_EXTERNAL_URL` com o endereço real do serviço. Não adivinhe esse endereço a partir do nome, pois o provedor pode acrescentar caracteres. [Variáveis padrão do Render](https://render.com/docs/environment-variables).

Quando o serviço ficar **Live**, abra a URL exibida no painel. Depois abra `/api/health` nesse mesmo endereço. A resposta esperada é:

```json
{"status":"ok"}
```

Esse teste comprova que o processo respondeu e conseguiu consultar o banco. Não substitui o teste das contas e dos planos.

Entre como treinador. Depois do primeiro acesso bem-sucedido, remova **ADMIN_PASSWORD** das variáveis do serviço e aplique a mudança com redeploy. A senha já está armazenada como hash no banco. Não reutilize a senha local para uma hospedagem real.

O modo de produção exige HTTPS. O cookie de sessão não será usado em HTTP; não tente resolver isso desativando a proteção do cookie.

## 7. Cadastrar contas, vincular um atleta e publicar o primeiro plano

1. O atleta abre o site, escolhe criar uma conta de atleta e informa nome, e-mail e senha.
2. Ele pode começar sem treinador ou indicar que deseja conectar-se a um treinador. O vínculo não é obrigatório para criar a conta e pode ser feito posteriormente.
3. O treinador entra na própria conta e informa o nome e o e-mail do atleta para gerar o código de vínculo.
4. O treinador copia o código e o entrega diretamente ao atleta correspondente. A geração não envia e-mail ou mensagem automaticamente.
5. O atleta entra na conta com o mesmo e-mail, confirma o endereço pelo link recebido e insere o código. O código vale por sete dias e pode ser usado apenas uma vez.
6. Após a conexão, o atleta preenche o perfil e os dias disponíveis para corrida, bicicleta e força. Pode marcar várias modalidades no mesmo dia; o treinador pode prescrever uma delas ou várias em sessões independentes.
7. O treinador atualiza sua lista, abre o perfil do atleta e registra as avaliações de aptidão. Para os novos cálculos de carga, informe LTP para ritmo de corrida, LTHR para frequência cardíaca e FTP para ciclismo, conforme as modalidades utilizadas.
8. O treinador cria um planejamento e alterna o calendário entre semana e mês. As disponibilidades aparecem indicadas por cor e texto.
9. Em cada semana, escolhe o período de preparação. Na biblioteca, escolhe o tipo de treino e consulta as sessões e seus rótulos de nível.
10. Adiciona ou personaliza as sessões, incluindo várias no mesmo dia quando necessário. Para um combinado, define etapas, ordem e transição anterior a cada etapa. Se desejar reutilizar uma sessão, salva uma cópia na biblioteca particular daquele atleta.
11. Salva o rascunho, revisa as semanas e publica o planejamento quando estiver completo.
12. O atleta entra em outro navegador e confere a versão publicada.
13. Em **Carga e evolução**, o atleta ou seu treinador registra uma atividade realizada, confere o método de carga e consulta os gráficos e a tabela.
14. Seleciona um plano para visualizar a projeção de carga das sessões futuras, separada das atividades realizadas.
15. Em **Execução e comentários**, escolhe a publicação e a sessão e associa atividades já registradas. Também pode criar uma atividade no painel e, em seguida, associá-la à sessão.
16. O atleta informa o estado da execução e, opcionalmente, PSE, desconforto, dificuldade, cumprimento do objetivo e observações. O treinador pode ajustar estado e vínculos, mas não alterar o retorno do atleta.
17. Atleta e treinador consultam a comparação e acrescentam comentários. Recarregam o painel para consultar novas respostas; esse recurso não envia notificações automaticamente.

### Verificação profissional

Um novo treinador cria a conta e preenche **Cadastro profissional** com número de CREF, UF, currículo, modalidades e cidade de atendimento. Envia a cópia do diploma e pode incluir até seis comprovações adicionais de certificação. Os arquivos aceitos são PDF, PNG e JPEG de até 4 MB. O treinador acompanha a situação pela ficha enquanto a revisão estiver pendente. Contas existentes mantêm seus vínculos. A participação no diretório exige verificação e a escolha de aparecer na pesquisa.

A conta inicial configurada em `ADMIN_EMAIL` usa **Revisão profissional** para consultar o registro oficial, conferir o diploma e identificar quais certificações verificou. Se precisar de ajuste, registra uma observação para o treinador. O currículo, o CREF, a data da verificação e os nomes das certificações conferidas são exibidos no diretório. O treinador e a conta de revisão acessam os arquivos por rotas autenticadas da aplicação. [Consulta oficial de profissionais](https://cref19.org.br/cidadao/)

O formulário funciona com conferência pelo portal oficial sem credenciais adicionais. Para automatizar a consulta, configure um endpoint de fonte oficial autorizado para a instalação. O serviço recebe por `POST` o JSON `{name, region, registration}` e retorna `{name, region, registration, status}`. Use `regular` para confirmar registro compatível, `irregular` para uma situação não regular ou `not_found` quando o registro estiver ausente. O Cadência compara o nome, a UF e o número cadastrados. Se a consulta estiver indisponível ou os dados divergirem, a equipe pode conferir no portal e registrar o resultado. A revisão do diploma continua obrigatória. O endpoint e o token são lidos apenas da configuração do servidor.

O atleta pode buscar um treinador verificado e consultar o currículo. Com o e-mail confirmado, pode pedir o vínculo ou usar o código entregue pelo treinador. Na busca, o vínculo é concluído quando o treinador aceita.

Enquanto estiver sem treinador, o atleta pode organizar seus próprios planos. Depois do vínculo, a prescrição passa ao treinador responsável; o atleta mantém o acesso ao seu perfil e às preferências de disponibilidade. Um código não transfere silenciosamente uma conta que já tem treinador.

Há duas ações diferentes: **salvar** conserva o trabalho em rascunho; **publicar** disponibiliza uma versão ao atleta. Depois da publicação, as edições só chegam ao atleta após publicar novamente. As estimativas de carga da versão publicada também são preservadas quando uma avaliação de aptidão é atualizada.

O sistema permite rascunhos incompletos, mas exige pelo menos duas semanas e três sessões de corrida/bicicleta em cada semana liberada para publicar. Musculação e outras modalidades podem ser prescritas manualmente, mas não substituem esse mínimo. Retirar a publicação encerra a publicação ativa e preserva o rascunho privado; o atleta mantém acesso ao histórico publicado para consultar execução e comentários.

**Liberação semanal.** Na revisão, o treinador escolhe até qual semana liberar ao atleta, sempre a partir da semana 1 (semanas 1 a N). Só as semanas liberadas precisam ter as três sessões de corrida/bicicleta. As demais continuam no rascunho do treinador e chegam vazias ao atleta, que as vê marcadas como "não liberadas". Para liberar a semana seguinte, o treinador a completa e publica de novo com um N maior. A liberação pertence à publicação: o rascunho sempre guarda todas as semanas, e cada publicação registra no próprio documento quantas semanas liberou (`releasedWeeks`). Sem esse campo, a publicação libera o plano inteiro, como nas versões anteriores. Execução, aderência, cargas e a tela Hoje leem só a publicação e, por isso, consideram apenas as semanas liberadas.

A versão 4 admite várias sessões por dia, com horário opcional e limite total de 28 sessões por semana. Combinados reúnem de 2 a 10 etapas na mesma semana e dia, cada uma com prescrição, carga e acompanhamento próprios; a transição não gera TSS automaticamente. O editor aceita múltiplos blocos contínuos e intervalados. Musculação e outras atividades usam duração e PSE ou frequência cardíaca. A disponibilidade é uma preferência visível para apoiar a decisão do treinador; alterar o perfil não desloca automaticamente sessões já planejadas.

O aviso de reavaliação usa inicialmente 84 dias por métrica. O treinador pode mudar esse prazo no perfil. Esse valor é uma configuração do software, não uma regra fisiológica universal.

### Conferir as atividades e a evolução da carga

A tela **Carga e evolução** funciona mesmo sem um planejamento. Tanto o atleta quanto seu treinador responsável podem registrar atividades realizadas de corrida, ciclismo, musculação e outras modalidades. O calendário também passa a aceitar a prescrição manual dessas modalidades adicionais, preservando o mínimo semanal de corrida e ciclismo.

Na corrida, ritmo e LTP fornecem uma estimativa de TSS; se o ritmo não for utilizável, frequência cardíaca e LTHR permitem uma alternativa. No ciclismo, o cálculo utiliza FTP, preferindo potência normalizada; potência média é indicada como estimativa. Musculação e outras atividades utilizam frequência cardíaca/LTHR. Os métodos por ritmo e frequência cardíaca não reproduzem exatamente os algoritmos proprietários rTSS/hrTSS.

Confira a data de cada avaliação: uma atividade utiliza os limiares disponíveis na data em que foi realizada e conserva esse resultado ao ser salva. Uma avaliação posterior não recalcula o histórico silenciosamente. Publicações antigas conservam a identificação do método de carga anterior, sem conversão automática para TSS.

ATL e CTL utilizam as recorrências diárias de 7 e 42 dias. TSB é CTL menos ATL do dia anterior. A base inicial padrão é zero antes do primeiro registro, com a limitação de representar somente o histórico disponível. O treinador ou atleta sem treinador pode informar uma base justificada; sua data representa o fim daquele dia.

Uma atividade com carga indisponível não recebe zero e deixa os índices seguintes indeterminados. Dias sem atividade cadastrada recebem zero como hipótese de ausência de registro. A projeção considera somente datas futuras de um plano escolhido; planejamento passado não é execução. Consulte [FLUXOS_V3.md](FLUXOS_V3.md) para exemplos e limites de interpretação.

### Conferir execução, retorno e comentários

O acompanhamento exige uma versão publicada, inclusive para atletas sem treinador. A publicação selecionada determina a prescrição e a carga de referência; editar o rascunho ou republicar não altera os registros das versões anteriores. Uma nova publicação não herda automaticamente suas execuções. Planos próprios anteriores ao vínculo continuam privados ao atleta e somente para consulta.

Na data do treino ou depois dela, o atleta ou treinador pode informar **Concluído**, **Parcialmente realizado**, **Substituído** ou **Não realizado**. **Ainda não informado** representa uma lacuna de registro, sem afirmar que houve falta. Comentários são permitidos também antes do treino. Somente o atleta pode preencher ou modificar seu retorno subjetivo.

Associe uma ou mais atividades do mesmo atleta para comparar duração, distância, intensidade e carga. Uma atividade não pode ser atribuída a outra sessão lógica; versões da mesma sessão podem conservar o vínculo. Para uma modalidade diferente da prescrita, utilize **Substituído**. Marcar uma sessão como concluída sem atividade registra o estado, mas mantém as medidas realizadas indisponíveis.

Salvar a atividade no diário e associá-la à sessão são ações distintas. A carga diária conta cada atividade uma única vez, independentemente do número de publicações em que sua sessão aparece. Corrigir uma atividade atualiza a comparação; excluí-la deixa seu vínculo identificado como indisponível. A prescrição publicada permanece preservada. Consulte [FLUXOS_V4.md](FLUXOS_V4.md) para os critérios de comparação, os campos de retorno e as permissões.

## 8. Configurar os e-mails de conta

O cadastro independente e os vínculos já ativos funcionam sem SMTP. A confirmação de e-mail, a recuperação de senha e os convites enviados por e-mail exigem um provedor SMTP que autorize o remetente escolhido. Use os valores fornecidos pelo provedor.

No **Environment** do serviço web, acrescente:

| Variável | Valor |
|---|---|
| `SMTP_HOST` | Servidor SMTP informado pelo provedor. |
| `SMTP_PORT` | Geralmente `587` para STARTTLS ou `465` para TLS direto; use o valor do provedor. |
| `SMTP_SECURE` | `false` para STARTTLS em 587; `true` para TLS direto em 465. |
| `SMTP_USER` | Usuário SMTP. |
| `SMTP_PASSWORD` | Credencial SMTP. |
| `SMTP_FROM` | Remetente autorizado, por exemplo `Cadencia <acesso@seudominio.com.br>`. |

Aplique as variáveis com redeploy. Se o provedor solicitar registros SPF/DKIM no DNS, copie os registros fornecidos por ele. Teste a recuperação para uma conta de teste e confira a caixa de entrada e o spam.

O titular solicita a recuperação em **Esqueci minha senha**. O treinador também pode usar **Enviar recuperação por e-mail** para um atleta vinculado. O link é enviado exclusivamente ao endereço cadastrado na conta. O painel do treinador informa o resultado do envio.

Sem SMTP, a tela orienta a procurar o suporte da instalação. A migração `014_password_reset_delivery.sql` invalida links emitidos antes desta atualização. Solicite um novo e-mail se houver um link anterior em circulação.

Para consultar convites por código ou criar um vínculo, o atleta seleciona **Enviar link de confirmação**, abre o e-mail recebido e confirma o endereço na conta que solicitou o link. O link vale por uma hora e é de uso único. Sem SMTP, o suporte da instalação precisa habilitar o envio antes de concluir a confirmação. A migração `015_email_verification.sql` preserva os vínculos anteriores e invalida convites antigos cujos links foram entregues ao treinador. O fluxo de convite por e-mail envia um novo link diretamente ao destinatário.

### Recuperação excepcional pelo suporte da instalação

Um operador autorizado deve confirmar a identidade do titular antes de iniciar a recuperação. No **Shell** do serviço web, execute com o e-mail cadastrado:

```bash
node server/admin.mjs reset-link seu-email@exemplo.com
```

O comando gera um link de uso único válido por uma hora. Entregue-o exclusivamente ao titular por um canal privado. Ao redefinir a senha, o sistema encerra as sessões anteriores e invalida os demais links pendentes.

## 9. Usar um domínio próprio

Você pode concluir os testes com o endereço `onrender.com` antes de comprar ou configurar domínio.

1. Registre o domínio de sua preferência, se ainda não possuir um.
2. No serviço web do Render, entre em **Settings → Custom Domains → Add Custom Domain**.
3. Informe um endereço, por exemplo `treinos.seudominio.com.br`.
4. No painel DNS do registrador, crie exatamente os registros indicados pelo Render. Um subdomínio normalmente utiliza CNAME; domínio raiz pode exigir outro tipo de registro. Não copie IPs de tutoriais antigos.
5. Retorne ao Render e peça a verificação do domínio.
6. Aguarde a validação do DNS e do certificado HTTPS.
7. Em **Environment**, defina `APP_ORIGIN=https://treinos.seudominio.com.br`, sem barra final ou caminho.
8. Aplique a mudança com redeploy e refaça o login pelo novo endereço.

O Render emite e renova os certificados HTTPS para os domínios configurados. Use um endereço canônico para o login e para os links de recuperação. Um código de vínculo é digitado na conta; informe ao atleta o endereço atual do sistema. Links de recuperação e convites antigos emitidos antes da troca continuam apontando para a origem anterior; gere novos links quando necessário. [Guia oficial de domínio e HTTPS](https://render.com/docs/custom-domains).

## 10. Validar antes de convidar todos os atletas

Faça a verificação com dados de teste e duas contas de atleta diferentes.

| Verificação | Resultado esperado |
|---|---|
| Login e saída | Credenciais válidas entram; saída encerra a sessão. |
| Persistência | Plano salvo permanece depois de atualizar a página e entrar em outro dispositivo. |
| Rascunho do treinador | Atleta vinculado não vê um plano de seu treinador que ainda não foi publicado. |
| Publicação | Atleta vê a versão publicada do plano que lhe foi atribuído. |
| Alteração posterior | Salvar rascunho alterado não muda o plano visível ao atleta até publicar novamente. |
| Histórico de publicações | Republicar conserva a prescrição e o acompanhamento anteriores; a nova versão não herda a execução automaticamente. |
| Retirada de publicação | Atleta consulta o histórico de execução e comentários; o rascunho continua privado. |
| Isolamento | Atleta A não consulta planos de B, mesmo tentando usar diretamente um identificador de B na API. |
| Edição pelo atleta vinculado | Tentativas de alterar planos de prescrição do treinador são recusadas no servidor. |
| Atleta sem treinador | Consegue organizar seus próprios planos, sem acessar contas alheias. |
| Código de vínculo | Só a conta com o e-mail destinatário aceita o código; uso repetido ou expirado é recusado. |
| Disponibilidade | Alterações do atleta aparecem para seu treinador, separadas por corrida, bicicleta e força. Marque as três no mesmo dia e confirme que é possível adicionar sessões de modalidades diferentes sem substituir as anteriores. |
| Avaliações | Nova avaliação preserva o histórico e atualiza a referência atual conforme a data da avaliação. |
| Biblioteca particular | Sessões salvas para um atleta não aparecem na conta de outro. |
| Carga publicada | Atualizar a aptidão não muda a estimativa congelada na última publicação; o método anterior continua identificado nas publicações antigas. |
| Atividade realizada | Atleta e treinador responsável podem registrar a execução; outras contas não acessam esses dados. |
| Limiares por data | Atividade utiliza avaliação da mesma data ou anterior, e mantém carga e limiares após novas avaliações. |
| Métodos de carga | Corrida prioriza ritmo/LTP; ciclismo usa FTP e prefere NP; musculação/outras usam FC/LTHR, com estimativas identificadas. |
| Dados insuficientes | Atividade sem carga calculável não vira zero nem descanso; a indeterminação aparece na série. |
| Histórico e projeção | Plano futuro aparece separado; plano passado não conta como realizado e vários planos não são somados. |
| Evolução | Alterar a janela do gráfico não reinicia ATL/CTL; tabela e gráfico apresentam os mesmos valores. |
| Regras do planejamento | Publicação com semana incompleta é recusada; mesociclos precisam fechar a duração. |
| Várias sessões | Duas ou mais sessões no mesmo dia permanecem independentes, com horário opcional; o limite semanal de 28 é respeitado. |
| Treino combinado | Etapas mantêm ordem e transições; mover ou remover etapas preserva um conjunto válido, sem carga agregada adicional. |
| Modalidades complementares | Musculação/outras aceitam duração e PSE/FC, sem substituir as três sessões semanais de corrida/bicicleta. |
| Execução | Ainda não informado, concluído, parcial, substituído e não realizado permanecem estados distintos; futuro não aceita registro de execução. |
| Associação de atividades | Atividades próprias podem ser associadas; atribuir a mesma atividade a outra sessão é recusado. A carga diária não duplica. |
| Comparação | Dados ausentes e métodos/modalidades não comparáveis aparecem identificados; status sozinho não gera medidas. |
| Correção de atividade | Editar ou excluir atividade atualiza a comparação, preservando a prescrição publicada e indicando vínculos indisponíveis. |
| Retorno do atleta | Atleta grava os campos opcionais; treinador consulta e comenta sem sobrescrever o relato. |
| Comentários | Autor, papel e data/hora aparecem por publicação e sessão; texto não executa HTML e comentários futuros são permitidos. |
| Concorrência | Salvar uma versão antiga em outra aba não sobrescreve silenciosamente uma versão mais recente. |
| Recuperação de conta | Link funciona uma vez e permite definir uma nova senha. |
| Telefone | Calendário, detalhes e navegação são legíveis e utilizáveis. |
| Serviço disponível | `/api/health` responde e os logs não apresentam erros repetidos. |

A validação feita no ambiente de desenvolvimento deve ser complementada por essa conferência na instalação real. Domínio, e-mail e credenciais dependem da sua configuração no provedor.

## 11. Fazer e recuperar backups

O plano pago de PostgreSQL configurado permite recuperação para um ponto anterior e exportações de backup pelo painel. Abra o banco no Render e confira a área **Recovery**, a janela disponível e a retenção do plano contratado. Faça uma exportação antes de alterações relevantes de banco e mantenha uma cópia protegida fora da hospedagem. [Backup e recuperação no Render](https://render.com/docs/postgresql-backups).

Para recuperar pelo painel:

1. Use **Recovery → Restore database** e escolha o instante desejado.
2. O provedor cria outro banco com os dados recuperados.
3. Valide esse banco numa instalação de teste.
4. Pare temporariamente novas gravações na aplicação principal.
5. Atualize a ligação `DATABASE_URL` para o banco recuperado e faça redeploy.
6. Confirme login, quantidade de atletas, planos e datas das últimas alterações.
7. Atualize também o Blueprint para representar o novo banco e sua ligação, antes da próxima sincronização. Caso contrário, uma sincronização posterior pode repor a configuração antiga.

Não confunda voltar a versão do código com restaurar o banco: são operações distintas.

### Exercitar backup e restauração local

Com o Compose em funcionamento, gere um arquivo de backup:

```bash
mkdir -p backups
docker compose exec -T db pg_dump -U cadencia -d cadencia -Fc > backups/cadencia.dump
```

Restaure em **outro banco**, sem sobrescrever o original:

```bash
docker compose exec -T db createdb -U cadencia cadencia_restore_test
docker compose exec -T db pg_restore -U cadencia -d cadencia_restore_test --no-owner --no-privileges --exit-on-error < backups/cadencia.dump
docker compose exec -T db psql -U cadencia -d cadencia_restore_test -c '\dt'
```

A listagem de tabelas é uma primeira conferência. Para verificar funcionalmente, use uma instalação de teste apontando para esse banco recuperado e compare as contas e os planos. O banco `cadencia_restore_test` precisa estar vazio; para repetir o exercício, use outro nome novo.

A exportação JSON de um plano não substitui backup do PostgreSQL: ela não inclui todas as contas, avaliações, preferências, bibliotecas particulares, atividades realizadas, bases de carga, publicações históricas, execuções, retornos, comentários, sessões de acesso e vínculos. [Documentação de pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html) e [pg_restore](https://www.postgresql.org/docs/17/app-pgrestore.html).

## 12. Atualizar e voltar uma versão

Antes de atualizar, salve uma cópia do banco se houver mudanças de dados ou migrações. Faça as alterações em uma branch, execute os testes em `cadencia/` e revise os arquivos. Mantenha o Blueprint externo da raiz coerente quando alterar a configuração de hospedagem.

### Atualizar uma instalação da versão 3 para a versão 4

1. Faça e confira um backup completo do PostgreSQL e conserve o código anterior e as variáveis da instalação.
2. Valide a versão nova em uma instalação de teste, com banco próprio, usando os cenários da seção 10. Consulte [VALIDACAO.md](VALIDACAO.md) para os resultados e limites da verificação realizada no desenvolvimento.
3. Publique o código da versão 4 no mesmo serviço, preservando as migrações `001`, `002` e `003`, e acrescente **`004_execution_feedback.sql`**. A migração cria tabelas de publicações, execuções, vínculos de atividades e comentários, sem apagar os planos existentes.
4. Execute as migrações pelo procedimento habitual, com as variáveis carregadas. A inicialização da aplicação também aplica migrações pendentes.
5. Confira login, atletas, avaliações, atividades e planos existentes. Planos antigos com uma sessão por dia continuam válidos.
6. Confira o histórico recuperado da última publicação disponível dos planos v3. Na primeira inicialização da v4, os modelos dessas publicações são congelados a partir do catálogo instalado. Publicações anteriores já substituídas ou retiradas que não estejam mais no banco não podem ser reconstruídas.
7. Com contas e dados de teste, publique um plano com várias sessões no mesmo dia e um combinado. Associe atividades, registre retorno como atleta e comentário como treinador. Confira as permissões, os conflitos de versão e a ausência de dupla contagem de carga.
8. Edite o rascunho, republique e retire a publicação ativa. Confirme que a prescrição e o acompanhamento de cada versão permanecem acessíveis no histórico, enquanto o rascunho continua privado.

Os planos continuam com `schema: 1`, acrescidos de campos opcionais de horário e combinado. Essa compatibilidade de leitura não garante que a v3 aceite planos novos com várias sessões no mesmo dia ou modalidades adicionais. Reverter somente o código não remove as tabelas novas nem converte esses documentos; valide a compatibilidade ou restaure o backup em outra instalação antes de voltar uma versão.

Para partir diretamente da versão 1 ou 2, mantenha todas as migrações anteriores: a aplicação aplica as pendentes em ordem, incluindo `004_execution_feedback.sql`. Confira também os efeitos da transição histórica descrita abaixo.

### Referência histórica: versões 1 ou 2 para a versão 3

1. Faça e confira um backup do PostgreSQL.
2. Preserve `DATABASE_URL`, `APP_ORIGIN` e as demais configurações da instalação existente.
3. Substitua o código pelo pacote novo, mantendo as migrações anteriores no repositório.
4. Execute os testes e publique o commit no mesmo serviço.
5. A etapa `npm run migrate` aplica as migrações ainda não registradas. Uma instalação da versão 2 recebe `003_training_load.sql`; uma da versão 1 recebe também `002_athletes_fitness.sql`.
6. Verifique o login das contas existentes, seus planos, perfis e avaliações. Publicações anteriores devem manter seus dados e seu método de carga.
7. Registre os novos limiares LTP/LTHR aplicáveis, cadastre atividades de teste e confira a tela **Carga e evolução**, inclusive permissões, base inicial e separação entre histórico e projeção.

A atualização mantém usuários, planos e avaliações existentes. Não apague o banco, não reinicie seu volume e não edite `001_initial.sql` ou `002_athletes_fitness.sql`.

O cadastro público, introduzido na versão 2, permite criar contas de atleta e treinador. Instalações vindas da versão 1 devem conferir também o cadastro, o código de vínculo e o isolamento entre grupos.

As avaliações antigas de VDOT/CS/CP não são convertidas automaticamente em LTP/FTP para produzir TSS. Não existe histórico de atividades realizadas até que esses registros sejam incluídos; os planejamentos anteriores não são transformados em execuções.

### Publicar atualizações seguintes

```bash
npm ci
npm test
git add .
git commit -m "Descreve a alteração do sistema"
git push
```

Execute o exemplo dentro da pasta da aplicação e confira os arquivos antes do commit. Se alterar o Blueprint externo, inclua também o `render.yaml` da raiz do repositório na revisão. Incorpore a alteração revisada à branch configurada no Render. No Render, abra **Manual Deploy → Deploy latest commit**. Confira os logs, o health check e os fluxos de treinador/atleta. O pipeline aplica as migrações antes de iniciar a versão nova. [Processo de implantação do Render](https://render.com/docs/deploys).

Se a mudança for apenas de código e o banco continuar compatível, use o histórico de deploys para voltar a uma versão anterior. Se houver migração incompatível, não faça rollback de código às cegas: prepare correção compatível ou restaure o banco em outra instância e valide a combinação de código e dados. Nunca edite uma migração já aplicada para alterar seu significado; acrescente uma nova migração.

Para uma operação maior, mantenha uma segunda instalação de homologação com banco e credenciais próprios e valide nela antes de alterar a produção.

## 13. Diagnosticar problemas comuns

| Sintoma | Conferência |
|---|---|
| Dockerfile ou package.json não encontrado | No repositório `daniels_5k_planner`, confira Root Directory `cadencia` e o Blueprint externo `render.yaml`; no pacote independente, a raiz do serviço deve ficar vazia. |
| Deploy falha na instalação de dependências | `package-lock.json` precisa estar no GitHub e corresponder ao `package.json`; abra os logs de build. |
| Erro de conexão com PostgreSQL | Confira `DATABASE_URL`, região dos recursos, estado do banco e `DATABASE_SSL`. |
| Falha no primeiro início | Verifique `ADMIN_EMAIL`, `ADMIN_NAME` e senha inicial de pelo menos 12 caracteres. |
| Login falha depois de mudar o domínio | Verifique `APP_ORIGIN`, HTTPS e o endereço realmente aberto no navegador. |
| Senha da conta antiga não mudou com a variável inicial | Isso é esperado: use troca de senha, recuperação ou procedimento administrativo. |
| Recuperação por e-mail não chega | Confira SMTP, autorização do remetente, spam e logs, sem publicar credenciais. |
| Atleta entra, mas não encontra o plano | Confira o vínculo por código, a conta destinatária e a publicação do plano. |
| Acompanhamento sem versão disponível | Publique o plano antes de registrar execução, inclusive para atleta independente. Publicações antigas já apagadas antes da v4 não podem ser reconstruídas. |
| Não consigo registrar execução futura | Registro de execução e retorno ficam disponíveis na data da sessão; comentários são permitidos antes. |
| Atividade recusada na associação | Confira proprietário, data e vínculo com outra sessão; para modalidade diferente, escolha Substituído. |
| Concluído sem dados comparativos | Associe uma atividade com dados medidos. O status não cria duração, distância ou carga. |
| Retorno indisponível para edição pelo treinador | É esperado: somente o atleta modifica seu relato; o treinador pode responder por comentário. |
| Execução anterior não aparece após republicar | Selecione a publicação anterior no painel; a nova versão não herda registros automaticamente. |
| Comentário novo não aparece imediatamente | Recarregue o painel; não há atualização em tempo real nem notificação automática desse recurso. |
| Código não funciona | Confira o e-mail da conta, o prazo de sete dias e se o código já foi utilizado. Gere outro quando necessário. |
| Carga indisponível | Confira LTP/LTHR/FTP conforme o método, a data da avaliação e os dados de duração/intensidade. Para uma atividade, a avaliação precisa ser da mesma data ou anterior. |
| ATL/CTL deixam de aparecer após uma data | Procure atividade com carga indisponível; corrija os dados ou informe nova base justificada. Dados ausentes não são convertidos em zero. |
| Avaliação nova não muda atividade antiga | É esperado: carga e limiares são preservados. Uma correção exige edição e gravação explícita da atividade. |
| Plano não aparece como treino realizado | É esperado: registre a atividade executada. Só datas futuras do plano escolhido alimentam a projeção. |
| Alerta de reavaliação | Confira a data de avaliação e o prazo configurado para a métrica. |
| Alteração não aparece para o atleta | Salvar e publicar são etapas diferentes; publique a nova versão. |
| Mensagem de versão desatualizada | Preserve sua edição, recarregue a versão mais recente e reaplique os ajustes. |
| Banco local perdeu dados | Confira se foi usado `down -v`, removido o volume ou iniciada outra pasta Compose. |

Logs do Render e do servidor podem conter detalhes técnicos úteis. Antes de compartilhar logs em uma mensagem ou chamado, remova endereços de conexão, cookies, tokens de convite e informações pessoais.

## 14. O que esta entrega não integra

Este pacote implementa planejamento manual com várias sessões por dia e combinados, avaliações de aptidão, atividades realizadas, TSS, gráficos de ATL/CTL/TSB e publicação entre treinador e atleta, além do planejamento próprio de quem está sem treinador. A versão 4 acrescenta comparação entre prescrito e realizado, retorno do atleta, comentários por sessão e histórico das publicações. O motor Python `daniels_5k_planner`, integração com Intervals.icu/relógios, cobrança de assinaturas e envio automático de treinos não fazem parte dessa instalação. Os comentários não incluem notificações por e-mail/push ou atualização em tempo real.

Os rótulos de nível são editoriais. O método de potência normalizada usa a fórmula pública de TSS a partir dos valores informados; potência média, planejamento, ritmo e frequência cardíaca produzem estimativas identificadas. Não há reprodução exata dos algoritmos proprietários rTSS/hrTSS. ATL, CTL e TSB são índices de carga, sem diagnóstico de excesso de treinamento ou garantia de prontidão. A geração automática de planos completos continua fora do escopo. Consulte a metodologia para os detalhes e as hipóteses de cada cálculo.

Os arquivos de hospedagem foram preparados para a arquitetura descrita. A existência do pacote não significa que uma hospedagem tenha sido contratada, que um domínio tenha sido registrado ou que uma publicação na sua conta Render tenha sido concluída.
