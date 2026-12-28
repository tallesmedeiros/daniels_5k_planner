# 📈 intervals.icu — histórico de carga e bem-estar

O atleta pode conectar a própria conta do intervals.icu para trazer ao Cadencia o histórico de **carga** (CTL, ATL, TSB e rampa) e de **bem-estar** (VFC, FC de repouso, sono e outros registros diários), além de um resumo de cada atividade. O Cadencia também lê os **limiares** que o atleta mantém no intervals.icu (FTP, FC de limiar, ritmo de limiar e FC máxima por esporte). O Cadencia **só lê** esses dados: nada é enviado de volta e nenhum treino é alterado no intervals.icu.

**A conexão é sempre por OAuth.** O Cadencia é um aplicativo de vários usuários, registrado no intervals.icu. Cada atleta clica em **Conectar intervals.icu**, entra na própria conta de lá e aprova as permissões. O Cadencia nunca pede a senha nem a chave pessoal de API do atleta.

Implementação: `server/intervals-client.mjs`, `server/intervals-mapping.mjs`, `server/intervals.mjs` e `public/intervals-ui.mjs`. Migrações: `018_intervals.sql` e `020_intervals_oauth_only.sql`. Testes: `tests/intervals-*.test.mjs` e `tests/browser/intervals.test.mjs`.

## Para o atleta

1. Entre com a conta de **atleta** e abra **Integrações** no menu lateral (o Painel também tem um atalho, **Abrir integrações**). O cartão **intervals.icu** fica no topo da tela. Se ele disser que a instalação ainda não habilitou a conexão, configure o servidor como em *Configurar na instalação*, abaixo.
2. Escolha quanto histórico importar: 1, 3, 6, 12 ou 24 meses. Dá para importar um período maior depois.
3. Marque a autorização de leitura e armazenamento. Se quiser, marque também **Permito que meu treinador vinculado consulte esse histórico**. Essa opção começa desmarcada e pode ser mudada a qualquer momento no mesmo cartão.
4. Clique em **Conectar intervals.icu**. Você vai para o site do intervals.icu, entra na sua conta e aprova a leitura de atividades, bem-estar e limiares. Ao aprovar, volta para a tela **Integrações** do Cadencia com o histórico já importado.
5. Depois de conectado, use **Importar novidades** para trazer os dias recentes. O Cadencia reimporta os últimos 14 dias para captar correções. **Reimportar período** busca de novo uma janela maior.
6. **Ver histórico** abre a tela **Carga e evolução** com os gráficos e o resumo.

**Desconectar** apaga do Cadencia todo o histórico importado e pede ao intervals.icu que revogue a autorização. O atleta também pode revogar o acesso pelo próprio intervals.icu; nesse caso, a próxima importação recebe 401 e o cartão pede para **autorizar novamente**.

**Atividades vindas do Strava.** A API do intervals.icu não repassa atividades que chegaram lá pelo Strava. Para o Cadencia receber os treinos completos, conecte o relógio ou o aplicativo do dispositivo (Garmin, Polar, Coros, Suunto, Wahoo…) **diretamente no intervals.icu**. Uma condição inicial já aplicada (veja abaixo) continua salva no perfil, porque passou a fazer parte do cálculo do Cadencia.

## Para o treinador

Com o consentimento do atleta, o painel **Histórico importado · intervals.icu** aparece na tela **Carga e evolução**, abaixo do gráfico do Cadencia, com os limiares do atleta no intervals.icu. Sem consentimento, o treinador vê só que o atleta não autorizou o compartilhamento. Nenhum número aparece nesse caso, nem a data da última importação. Encerrar o vínculo com o treinador revoga o compartilhamento automaticamente.

## O que é importado

| Grupo | Campos | Origem na API |
|---|---|---|
| Carga diária | CTL, ATL, rampa de CTL, carga do dia (`ctlLoad`, `atlLoad`) | `GET /api/v1/athlete/0/wellness` |
| Bem-estar diário | VFC (rMSSD e SDNN), FC de repouso, sono (duração, nota, qualidade, FC média), prontidão, dor muscular, fadiga, estresse, humor, motivação, SpO₂, peso, VO₂máx | `GET /api/v1/athlete/0/wellness` |
| Atividades | data e hora local, tipo, nome, tempo em movimento e total, distância, carga (`icu_training_load`), intensidade (`icu_intensity`), FC média, TRIMP, sRPE, origem | `GET /api/v1/athlete/0/activities` |
| Limiares | por grupo de esportes: FTP, FC de limiar, ritmo de limiar e FC máxima | `GET /api/v1/athlete/0/sport-settings` |

O atleta `0` é o dono do token: o intervals.icu resolve o identificador sozinho. Os limiares aparecem como referência; as zonas do Cadencia continuam usando as avaliações registradas no Cadencia.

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

1. Entre no intervals.icu com a conta que será **dona do aplicativo** e abra o formulário em `https://intervals.icu/oauth/apply`.
2. Em **redirect URI**, informe exatamente o endereço de retorno do Cadencia (o mesmo domínio de `APP_ORIGIN`):

   ```text
   https://SEU_DOMINIO/api/integrations/intervals/callback
   ```

   Para testar no computador, registre também `http://localhost:3000/api/integrations/intervals/callback`, se o formulário aceitar.
3. **Webhooks:** deixe em branco. O Cadencia importa quando o atleta pede e não usa webhooks nesta versão.
4. Anote o **client_id** e o **client_secret**. O `client_secret` é um segredo do servidor: guarde-o só em variável de ambiente ou cofre de segredos, nunca no repositório nem em mensagens.

### 2. Variáveis de ambiente

| Variável | Finalidade |
|---|---|
| `INTERVALS_ENABLED` | Liga a integração. Começa como `false`. |
| `INTERVALS_CLIENT_ID` | `client_id` do aplicativo registrado. |
| `INTERVALS_CLIENT_SECRET` | `client_secret` do aplicativo. Segredo. |
| `INTERVALS_TOKEN_KEY` | Chave de 32 bytes em hexadecimal (64 caracteres) para cifrar os tokens no banco (AES-256-GCM). Segredo. |

O botão **Conectar intervals.icu** só aparece com as quatro preenchidas. Gere a chave de cifragem localmente. Trocá-la sem migrar os dados impede ler os tokens já salvos, e os atletas precisarão autorizar de novo.

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

### 3. Como o fluxo funciona

1. O atleta clica em **Conectar intervals.icu**. O servidor cria um `state` aleatório de uso único, guardado como hash e ligado à conta **e à sessão** do atleta, válido por 10 minutos.
2. O navegador vai para `https://intervals.icu/oauth/authorize` com `client_id`, `redirect_uri`, `scope=ACTIVITY:READ,WELLNESS:READ,SETTINGS:READ`, `response_type=code` e `state`. Os escopos são só de leitura, cada área aparece uma vez, e o Cadencia não pede `CALENDAR` porque não escreve no calendário do atleta.
3. O intervals.icu volta para o callback com `code` e `state`. O servidor confere o `state` contra a sessão (proteção contra CSRF e contra ligar a conta errada) e troca o código **na hora** (ele vale 2 minutos): `POST https://intervals.icu/api/oauth/token` com `client_id`, `client_secret` e `code`.
4. O token é guardado cifrado, ligado ao atleta, com o identificador do atleta no intervals.icu e os **escopos realmente concedidos**. Sem `ACTIVITY:READ` e `WELLNESS:READ` a conexão é recusada. Sem `SETTINGS:READ`, o Cadencia não pede os limiares.
5. Não há refresh token: o token vale até o atleta revogar. Um **401** marca a conexão como **Autorize novamente**, apaga o token e mantém o histórico.

### 4. Limite de requisições

Aplicativos OAuth do intervals.icu têm, por padrão, cerca de **100 requisições por usuário por dia**. Por isso o Cadencia guarda os dados importados e nunca consulta o intervals.icu ao vivo para mostrar gráficos. Cada importação usa 3 requisições (bem-estar, atividades e limiares), e o Cadencia reserva no máximo **60 por atleta por dia** (`DAILY_CALLS` em `server/intervals.mjs`). Acima disso, a importação é recusada até o dia seguinte.

### Conexões antigas por chave pessoal

Versões anteriores aceitavam a chave pessoal de API. A migração `020_intervals_oauth_only.sql` apaga essas chaves e marca as conexões como **Autorize novamente**. O histórico importado continua disponível; o atleta só precisa clicar em **Autorizar novamente no intervals.icu**. Se quiser invalidar a chave antiga, gere uma nova no intervals.icu (*Settings › Developer Settings*).

## Privacidade e limites

- Os dados pertencem ao atleta e ficam privados por padrão. O compartilhamento com o treinador é opcional e revogável. Desconectar apaga o histórico importado.
- Uma mesma conta do intervals.icu só pode estar ligada a um atleta do Cadencia por vez.
- A importação acontece quando o atleta pede (conexão, **Importar novidades** e **Reimportar período**). Esta versão não tem sincronização automática em segundo plano.
- Se o intervals.icu recusar o token (autorização revogada), a conexão passa a **Autorize novamente**. O histórico já importado continua disponível até o atleta desconectar.
- Os valores refletem o que o intervals.icu calculou e o que os sensores do atleta registraram. Lacunas de registro, troca de modelo de carga ou de limiares no intervals.icu mudam a curva. O Cadencia não corrige nem extrapola esses dados.
