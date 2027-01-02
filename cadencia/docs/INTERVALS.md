# 📈 intervals.icu — histórico de carga e bem-estar

O atleta pode conectar a própria conta do intervals.icu para trazer ao Cadencia o histórico de **carga** (CTL, ATL, TSB e rampa) e de **bem-estar** (VFC, FC de repouso, sono e outros registros diários), além de um resumo de cada atividade. O Cadencia também lê os **limiares** que o atleta mantém no intervals.icu (FTP, FC de limiar, ritmo de limiar e FC máxima por esporte). O Cadencia **só lê** esses dados: nada é enviado de volta e nenhum treino é alterado no intervals.icu.

**A conexão é sempre por OAuth, com PKCE.** O Cadencia é um aplicativo de vários usuários, registrado no intervals.icu. Cada atleta clica em **Conectar intervals.icu**, entra na própria conta de lá e aprova as permissões. O Cadencia nunca pede a senha nem a chave pessoal de API do atleta.

**Nenhuma tela consulta o intervals.icu ao vivo.** Os dados são importados em segundo plano e guardados no Cadencia: uma importação inicial logo depois de conectar, importações curtas pedidas pelos webhooks do intervals.icu e, como reserva, um polling diário dos últimos 14 dias.

Implementação: `server/intervals-client.mjs`, `server/intervals-mapping.mjs`, `server/intervals.mjs` e `public/intervals-ui.mjs`. Migrações: `018_intervals.sql`, `020_intervals_oauth_only.sql` e `021_intervals_sync.sql`. Testes: `tests/intervals-*.test.mjs` e `tests/browser/intervals.test.mjs`.

## Para o atleta

1. Entre com a conta de **atleta** e abra **Integrações** no menu lateral (o Painel também tem um atalho, **Abrir integrações**). O cartão **intervals.icu** fica no topo da tela. Se ele disser que a instalação ainda não habilitou a conexão, configure o servidor como em *Configurar na instalação*, abaixo.
2. Escolha quanto histórico importar: 1, 3, 6, 12 ou 24 meses. Dá para importar um período maior depois.
3. Marque a autorização de leitura e armazenamento. Se quiser, marque também **Permito que meu treinador vinculado consulte esse histórico**. Essa opção começa desmarcada e pode ser mudada a qualquer momento no mesmo cartão.
4. Antes do botão, o cartão explica o que será acessado, para quê, que a conexão não tem custo e como revogar. Quando a instalação configura `INTERVALS_PRIVACY_URL` e `INTERVALS_CONTACT_EMAIL`, o texto traz o aviso de privacidade e o contato.
5. Clique em **Conectar intervals.icu**. Você vai para o site do intervals.icu, entra na sua conta e escolhe o que autorizar. Ao voltar, a tela **Integrações** mostra **Importação em andamento** e se atualiza sozinha quando ela termina.
6. Se você não autorizar alguma parte (por exemplo, bem-estar), a conexão continua valendo para o resto. O cartão diz o que não será importado e oferece **Revisar permissões no intervals.icu**.
7. Depois de conectado, o Cadencia se mantém atualizado sozinho. **Sincronizar agora** importa na hora os últimos dias (reimporta 14 dias para captar correções); **Reimportar período** busca de novo uma janela maior.
8. **Ver histórico** abre a tela **Carga e evolução** com os gráficos e o resumo.

**Desconectar** pede ao intervals.icu que revogue a autorização, apaga o token e para qualquer importação futura. O atleta escolhe o que fazer com o histórico já importado: **manter** (o cartão passa a mostrar **Histórico mantido**, com o botão **Remover histórico importado**) ou **remover** junto. Revogar o acesso e apagar os dados são decisões separadas.

O atleta também pode revogar o acesso pelo próprio intervals.icu. Na próxima chamada, o intervals.icu responde 401 ou 403: o Cadencia apaga o token na hora, cancela as importações pendentes, não tenta de novo e o cartão pede para **Reconectar intervals.icu**.

**Atividades vindas do Strava.** A API do intervals.icu não repassa atividades que chegaram lá pelo Strava. Para o Cadencia receber os treinos completos, conecte o relógio ou o aplicativo do dispositivo (Garmin, Polar, Coros, Suunto, Wahoo…) **diretamente no intervals.icu**. Uma condição inicial já aplicada (veja abaixo) continua salva no perfil, porque passou a fazer parte do cálculo do Cadencia.

## Para o treinador

Com o consentimento do atleta, o painel **Histórico importado · intervals.icu** aparece na tela **Carga e evolução**, abaixo do gráfico do Cadencia, com os limiares do atleta no intervals.icu. Sem consentimento, o treinador vê só que o atleta não autorizou o compartilhamento. Nenhum número aparece nesse caso, nem a data da última importação. Encerrar o vínculo com o treinador revoga o compartilhamento automaticamente.

O painel distingue as situações, para que "sem dados" não seja confundido com um problema: o atleta **não conectou**; a autorização **foi revogada** e ele precisa reconectar; o atleta **não autorizou** uma parte (atividades, bem-estar ou limiares); **a última sincronização falhou** (com nova tentativa automática); ou simplesmente **não há atividades no período**. O treinador só vê atletas vinculados a ele, pelas regras de acesso que o Cadencia já usa. O identificador do atleta no intervals.icu e o token nunca aparecem.

## O que é importado

| Grupo | Campos | Origem na API |
|---|---|---|
| Carga diária | CTL, ATL, rampa de CTL, carga do dia (`ctlLoad`, `atlLoad`) | `GET /api/v1/athlete/0/wellness` |
| Bem-estar diário | VFC (rMSSD e SDNN), FC de repouso, sono (duração, nota, qualidade, FC média), prontidão, dor muscular, fadiga, estresse, humor, motivação, SpO₂, peso, VO₂máx, passos | `GET /api/v1/athlete/0/wellness` |
| Atividades | data e hora local, tipo, nome, tempo em movimento e total, distância, ganho de elevação, carga (`icu_training_load`), intensidade (`icu_intensity`), FC média e máxima, calorias, TRIMP, sRPE, origem | `GET /api/v1/athlete/0/activities` |
| Limiares | por grupo de esportes: FTP, FC de limiar, ritmo de limiar e FC máxima | `GET /api/v1/athlete/0/sport-settings` |

O atleta `0` é o dono do token: o intervals.icu resolve o identificador sozinho. Cada parte só é lida com o escopo correspondente (`ACTIVITY:READ`, `WELLNESS:READ`, `SETTINGS:READ`). Os limiares aparecem como referência; as zonas do Cadencia continuam usando as avaliações registradas no Cadencia.

**Não é guardado:** GPS, trajetos, séries por segundo (streams) nem o payload bruto das respostas ou dos webhooks.

**Qualidade dos dados.** Cada campo tem uma faixa plausível, por exemplo FC de repouso de 20 a 250 bpm e VFC de 1 a 500 ms. Um valor fora da faixa vira *não informado*. Ele nunca é truncado para o limite, para que uma leitura de sensor com defeito não pareça uma medida real. Dias sem nenhum valor não são gravados.

**Atividades vindas do Strava.** A API do intervals.icu não repassa os detalhes de atividades que ela própria recebeu do Strava. Quando aparecem, essas atividades entram só com a data, para que o dia não pareça descanso. A tabela diária marca esses dias com asterisco.

**Exclusões.** Ao importar um período, atividades removidas no intervals.icu dentro dessa janela também são removidas do Cadencia.

## Como ler os números

- **CTL, ATL e rampa são calculados pelo intervals.icu**, com o modelo de carga (`icu_training_load`: potência, FC ou ritmo) e as constantes de tempo configurados na conta do atleta. O padrão do intervals.icu é 42 e 7 dias, mas o atleta pode tê-las alterado. Esses valores não são recalculados pelo Cadencia.
- **TSB no painel do intervals.icu = CTL − ATL do mesmo dia**, como os dois valores chegam da API. No gráfico do próprio Cadencia, o TSB de um dia usa CTL e ATL do fim do dia anterior (veja [METODOLOGIA_CARGA.md](METODOLOGIA_CARGA.md)). As duas leituras diferem em um dia de defasagem.
- **O histórico importado não é somado às cargas do Cadencia.** A carga do intervals.icu e o TSS estimado do Cadencia usam métodos diferentes. Somá-los misturaria escalas e contaria duas vezes a mesma sessão quando ela também chega por outra integração.
- **Médias de VFC e FC de repouso** (7 e 60 dias) são médias aritméticas dos dias com valor. Elas ajudam a comparar a semana com a referência recente do próprio atleta. Não são um diagnóstico.

## Continuar a curva no Cadencia: condição inicial

Sem histórico anterior, o Cadencia começa CTL e ATL em zero antes da primeira atividade registrada nele. Com o intervals.icu, o painel sugere uma **condição inicial**: CTL e ATL importados no fim de um dia.

- Se já há atividades no Cadencia, a sugestão é o **dia anterior à primeira atividade registrada aqui**. Assim, o Cadencia continua a curva exatamente onde o histórico externo termina, sem contar duas vezes nenhuma atividade.
- Sem atividades no Cadencia, a sugestão é o dia mais recente com CTL e ATL importados, sempre anterior a hoje.

**Usar como condição inicial** grava `{date, ctl, atl, source: "intervals.icu"}` no perfil do atleta, o mesmo campo da condição inicial manual. O gráfico do Cadencia é recalculado na hora. Pode aplicar quem já pode definir a condição inicial: o treinador vinculado, ou o próprio atleta quando treina sem treinador. O treinador também precisa do consentimento do atleta. Os limites de CTL e ATL (0 a 500) são os mesmos da condição manual.

## Configurar na instalação

### 1. Registrar o Cadencia no intervals.icu

Faça isso primeiro: o aplicativo fica **Pending** até o intervals.icu aprovar, e o fluxo OAuth só funciona depois da aprovação.

1. Entre no intervals.icu com a conta que será **dona do aplicativo** e abra `https://intervals.icu/oauth/apply`.
2. **Descrição do aplicativo** (sugestão, em inglês):

   > Cadencia is a coaching platform for endurance athletes. Athletes connect their Intervals.icu account so their coach can view completed activities, wellness data and athlete settings inside Cadencia. We request only the scopes needed for this and store access tokens encrypted on our server.

3. **Redirect URI de produção**, exata, em HTTPS e sem curingas, no mesmo domínio de `APP_ORIGIN`:

   ```text
   https://SEU_DOMINIO/api/integrations/intervals/callback
   ```

   **Desenvolvimento:** o intervals.icu aceita qualquer `http://localhost` ou `http://127.0.0.1` de aplicativos não públicos sem registro, desde que a troca do código envie a mesma `redirect_uri` usada na autorização. O Cadencia sempre envia a `redirect_uri` na troca, então basta usar `APP_ORIGIN=http://localhost:3000` (ou definir `INTERVALS_REDIRECT_URI`) fora de produção.
4. Na página **Manage App**, configure o **webhook**:
   - URL: `https://SEU_DOMINIO/integrations/intervals/webhook` (fora de `/api`, porque o intervals.icu não envia o cabeçalho `Origin` que as rotas `/api` exigem);
   - **Webhook secret:** um valor aleatório longo, o mesmo de `INTERVALS_WEBHOOK_SECRET`.
   - Se houver a opção **Require PKCE**, pode ligá-la: o Cadencia sempre usa PKCE (S256).
5. Anote o **client_id** e o **client_secret**. O `client_secret` e o webhook secret são segredos do servidor: guarde-os só em variáveis de ambiente ou no cofre de segredos, nunca no repositório, em mensagens ou no navegador.

### 2. Variáveis de ambiente

| Variável | Obrigatória | Finalidade |
|---|---|---|
| `INTERVALS_ENABLED` | sim | Liga a integração. Começa como `false`. |
| `INTERVALS_CLIENT_ID` | sim | `client_id` do aplicativo registrado. |
| `INTERVALS_CLIENT_SECRET` | sim | `client_secret` do aplicativo. **Segredo.** |
| `INTERVALS_TOKEN_KEY` | sim | Chave de 32 bytes em hexadecimal (64 caracteres) para cifrar tokens e verificadores PKCE no banco (AES-256-GCM, o mesmo mecanismo das outras integrações). **Segredo.** |
| `INTERVALS_REDIRECT_URI` | não | Redirect URI exata. Padrão: `APP_ORIGIN` + `/api/integrations/intervals/callback`. Em produção precisa ser HTTPS. |
| `INTERVALS_WEBHOOK_SECRET` | recomendada | Segredo do webhook. Sem ela, o endpoint do webhook responde 404 e a atualização depende do polling diário. **Segredo.** |
| `INTERVALS_SYNC_ENABLED` | não | `false` desliga a fila em segundo plano (importação inicial, webhooks e polling). Padrão: ligada. |
| `INTERVALS_PRIVACY_URL` | não | Endereço do aviso de privacidade, mostrado antes da autorização. Padrão: a política que o próprio Cadencia serve em `APP_ORIGIN/privacidade` ([PRIVACIDADE.md](PRIVACIDADE.md)). |
| `INTERVALS_CONTACT_EMAIL` | não | Contato para pedidos sobre os dados, mostrado antes da autorização. |

Com alguma obrigatória ausente ou inválida, a integração fica indisponível e o restante do Cadencia funciona normalmente. O cartão do atleta mostra **Configuração pendente** com o nome do que falta (nunca o valor), e o servidor registra um aviso na inicialização.

Gere as chaves localmente. Trocar `INTERVALS_TOKEN_KEY` sem migrar os dados impede ler os tokens salvos, e os atletas precisarão reconectar.

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"   # INTERVALS_TOKEN_KEY
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"   # INTERVALS_WEBHOOK_SECRET
```

### 3. Como o fluxo funciona

1. **Início** (`POST /api/integrations/intervals/connect`, atleta autenticado). O servidor cria um `state` aleatório de uso único (guardado como hash, ligado à conta **e à sessão** do atleta, válido por 10 minutos) e um par PKCE: o `code_verifier` fica só no servidor, cifrado; a URL leva o `code_challenge` (S256, base64url sem preenchimento).
2. **Autorização.** O navegador vai para `https://intervals.icu/oauth/authorize` com `client_id`, `redirect_uri`, `scope=ACTIVITY:READ,WELLNESS:READ,SETTINGS:READ`, `state`, `code_challenge` e `code_challenge_method=S256`. Os escopos são só de leitura. `CALENDAR`, `CHATS`, `LIBRARY` e qualquer escrita não são pedidos.
3. **Retorno** (`GET /api/integrations/intervals/callback`). `error=access_denied` volta para **Integrações** sem salvar nada. Um `state` inexistente, expirado, já usado ou de outro atleta é recusado. Com um `state` válido, o servidor troca o código **na hora** (ele vale 2 minutos): `POST https://intervals.icu/api/oauth/token` com `client_id`, `client_secret`, `code`, `code_verifier` e `redirect_uri`, como formulário.
4. **Conexão.** Numa única transação, o servidor guarda o token cifrado, o `athlete.id` e o `athlete.name` da resposta e os **escopos realmente concedidos**, cancela importações pendentes da autorização anterior e enfileira a importação inicial. Há no máximo uma conexão (e um token) por atleta; reconectar substitui o token. A URL de retorno só diz `result=connected` (ou `denied`, `in_use`, `error`): nada de código, token ou detalhe interno.
5. **Sem refresh token.** O token vale até o atleta revogar. Um 401 ou 403 apaga o token, cancela a fila e pede reconexão, sem novas tentativas.

### 4. Importação em segundo plano

A fila (`intervals_jobs`) roda no próprio processo do servidor, a cada 5 segundos. Cada trabalho é **arrendado** (lease de 5 minutos): se o processo cair no meio, outro pega o trabalho depois, o que é seguro porque toda importação é um *upsert* idempotente por `(atleta, atividade)` e `(atleta, dia)`.

| Trabalho | Quando | Janela |
|---|---|---|
| `initial` | logo depois de conectar | o período escolhido (1 a 24 meses) |
| `webhook` | a cada evento útil do intervals.icu; eventos seguidos do mesmo atleta se juntam num só trabalho | atividade: o dia da atividade ± 1; bem-estar: últimos 7 dias; limiares: só os limiares |
| `poll` | uma vez por dia por conexão ativa, como reserva para webhooks perdidos | últimos 14 dias |

**Erros.** Falhas temporárias (5xx, rede) são repetidas com espera crescente (30 s, 1 min, 2 min… até 1 h) e desistem após 5 tentativas. Um 429 do intervals.icu respeita o `Retry-After`. 401/403 nunca são repetidos. Cada trabalho pertence a uma "geração" da conexão: reconectar ou desconectar cancela os trabalhos antigos. O estado guarda só um código de erro (`last_error_code`), sem dados sensíveis.

**Exclusões.** Só uma leitura de atividades bem-sucedida remove, dentro da janela lida, as atividades apagadas no intervals.icu. Uma resposta com erro nunca apaga histórico.

### 5. Webhooks

`POST /integrations/intervals/webhook`, público:

- O `secret` do corpo é comparado com `INTERVALS_WEBHOOK_SECRET` em tempo constante. Errado ou ausente: 401, sem detalhes e sem registrar nada.
- A resposta é imediata (200): o servidor só registra cada evento e enfileira a importação. A importação em si roda depois, na fila.
- Cada evento é identificado por um hash de atleta, tipo, data/hora e atividade (`intervals_webhook_events`, guardado por 30 dias). Entregas repetidas são aceitas e ignoradas. O payload não é guardado nem escrito em log.
- Eventos de atleta desconhecido ou de conexão desconectada/revogada são ignorados. Eventos para partes que o atleta não autorizou também.
- Tratados: `ACTIVITY_UPLOADED`, `ACTIVITY_ANALYZED`, `ACTIVITY_UPDATED`, `ACTIVITY_DELETED`, `WELLNESS_UPDATED` e `SPORT_SETTINGS_UPDATED`. `CALENDAR_UPDATED` é ignorado nesta versão. O intervals.icu não envia webhook de atividades vindas do Strava.

### 6. Limite de requisições

Aplicativos OAuth do intervals.icu têm, por padrão, cerca de **100 requisições por usuário por dia**. O Cadencia gasta uma requisição por parte importada (bem-estar, atividades, limiares) e reserva no máximo **60 por atleta por dia** (`DAILY_CALLS` em `server/intervals.mjs`). Acima disso, a sincronização manual é recusada e os trabalhos da fila esperam até o dia seguinte. As leituras usam lotes por período, nunca uma chamada por atividade.

### 7. Ponto de extensão: escrita no calendário (futuro)

A v1 é somente leitura. Para enviar treinos planejados no futuro: acrescentar `CALENDAR:WRITE` em `INTERVALS_SCOPES` (`server/intervals-client.mjs`), uma parte `calendar` em `PART_SCOPES` e um método de escrita no cliente. Atletas já conectados precisarão reconectar para conceder o novo escopo; `grantedParts` já trata conexões sem ele.

### Conexões antigas por chave pessoal

Versões anteriores aceitavam a chave pessoal de API. A migração `020_intervals_oauth_only.sql` apaga essas chaves e marca as conexões para reconexão. O histórico importado continua disponível. Se quiser invalidar a chave antiga, gere uma nova no intervals.icu (*Settings › Developer Settings*).

### Passos manuais fora do código

1. Registrar o aplicativo em `https://intervals.icu/oauth/apply`, com a conta dona do app.
2. Aguardar a aprovação (o OAuth só funciona depois que o app deixa de estar **Pending**).
3. Configurar a redirect URI exata de produção e, se quiser, a de desenvolvimento.
4. Configurar a URL e o secret do webhook em **Manage App**.
5. Colocar `INTERVALS_CLIENT_ID`, `INTERVALS_CLIENT_SECRET`, `INTERVALS_TOKEN_KEY` e `INTERVALS_WEBHOOK_SECRET` só nas variáveis de ambiente ou no cofre do servidor.
6. Informar a política de privacidade no formulário. Ela está em [PRIVACIDADE.md](PRIVACIDADE.md) e o Cadencia a serve em `APP_ORIGIN/privacidade`; antes de haver domínio de produção, use o endereço público do arquivo no GitHub. Configure `INTERVALS_CONTACT_EMAIL` com o contato da política.
7. Depois da aprovação, testar com uma conta real: conectar, ver a importação, revogar no intervals.icu, reconectar e desconectar pelo Cadencia.

## Privacidade e limites

- Os dados pertencem ao atleta e ficam privados por padrão. O compartilhamento com o treinador é opcional e revogável.
- **Retenção (decisão desta versão).** Desconectar revoga o acesso, mas **não apaga** automaticamente o histórico já importado: os termos da API do intervals.icu não exigem isso e a condição inicial pode depender dele. O atleta pode removê-lo a qualquer momento (**Remover histórico importado**, ou **Desconectar e remover o histórico**). Excluir a conta do Cadencia apaga tudo (as tabelas usam `ON DELETE CASCADE`). Registros técnicos de webhooks e trabalhos concluídos são apagados após 30 dias.
- **Pendências do responsável pela instalação (TODO):** revisar juridicamente a política em [PRIVACIDADE.md](PRIVACIDADE.md); definir um prazo de retenção para o histórico de atletas desconectados, se a política exigir; revisar o tratamento com base na LGPD (bases legais, dado de saúde como sensível, transferência internacional para o intervals.icu).
- Uma mesma conta do intervals.icu só pode estar ligada a um atleta do Cadencia por vez.
- Se o intervals.icu recusar o token (autorização revogada), o Cadencia para de chamar a API em nome do atleta imediatamente e pede reconexão. Não há outra credencial nem caminho alternativo.
- Os valores refletem o que o intervals.icu calculou e o que os sensores do atleta registraram. Lacunas de registro, troca de modelo de carga ou de limiares no intervals.icu mudam a curva. O Cadencia não corrige nem extrapola esses dados.
