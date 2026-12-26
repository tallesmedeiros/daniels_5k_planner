# 📈 intervals.icu — histórico de carga e bem-estar

O atleta pode conectar a própria conta do intervals.icu para trazer ao Cadencia o histórico de **carga** (CTL, ATL, TSB e rampa) e de **bem-estar** (VFC, FC de repouso, sono e outros registros diários), além de um resumo de cada atividade. O Cadencia **só lê** esses dados: nada é enviado de volta e nenhum treino é alterado no intervals.icu.

Implementação: `server/intervals-client.mjs`, `server/intervals-mapping.mjs`, `server/intervals.mjs` e `public/intervals-ui.mjs`. Migração: `018_intervals.sql`. Testes: `tests/intervals-*.test.mjs` e `tests/browser/intervals.test.mjs`.

## Para o atleta

1. Entre com a conta de **atleta** e abra **Integrações** no menu lateral (o Painel também tem um atalho, **Abrir integrações**). O cartão **intervals.icu** fica no topo da tela. Se ele disser que a instalação ainda não habilitou a conexão, configure o servidor como em *Configurar na instalação*, abaixo.
2. Escolha quanto histórico importar: 1, 3, 6, 12 ou 24 meses. Dá para importar um período maior depois.
3. Marque a autorização de leitura e armazenamento. Se quiser, marque também **Permito que meu treinador vinculado consulte esse histórico**. Essa opção começa desmarcada e pode ser mudada a qualquer momento no mesmo cartão.
4. Conecte de uma das duas formas que a instalação oferecer:
   - **Conectar com intervals.icu** (OAuth): você autoriza o Cadencia no site do intervals.icu, sem compartilhar senha nem chave.
   - **Chave pessoal de API**: no intervals.icu, abra *Settings › Developer Settings* e copie a *API key*. A chave fica cifrada no Cadencia (AES-256-GCM) e é usada apenas para ler o histórico. **Atenção:** quem tem essa chave pode alterar a conta no intervals.icu. Para invalidá-la, gere uma nova chave lá.
5. Depois de conectado, use **Importar novidades** para trazer os dias recentes. O Cadencia reimporta os últimos 14 dias para captar correções. **Reimportar período** busca de novo uma janela maior.
6. **Ver histórico** abre a tela **Carga e evolução** com os gráficos e o resumo.

**Desconectar** apaga do Cadencia todo o histórico importado. No modo OAuth, também pede ao intervals.icu que revogue a autorização. Uma condição inicial já aplicada (veja abaixo) continua salva no perfil, porque passou a fazer parte do cálculo do Cadencia.

## Para o treinador

Com o consentimento do atleta, o painel **Histórico importado · intervals.icu** aparece na tela **Carga e evolução**, abaixo do gráfico do Cadencia. Sem consentimento, o treinador vê só que o atleta não autorizou o compartilhamento. Nenhum número aparece nesse caso, nem a data da última importação. Encerrar o vínculo com o treinador revoga o compartilhamento automaticamente.

## O que é importado

| Grupo | Campos | Origem na API |
|---|---|---|
| Carga diária | CTL, ATL, rampa de CTL, carga do dia (`ctlLoad`, `atlLoad`) | `GET /api/v1/athlete/{id}/wellness` |
| Bem-estar diário | VFC (rMSSD e SDNN), FC de repouso, sono (duração, nota, qualidade, FC média), prontidão, dor muscular, fadiga, estresse, humor, motivação, SpO₂, peso, VO₂máx | `GET /api/v1/athlete/{id}/wellness` |
| Atividades | data e hora local, tipo, nome, tempo em movimento e total, distância, carga (`icu_training_load`), intensidade (`icu_intensity`), FC média, TRIMP, sRPE, origem | `GET /api/v1/athlete/{id}/activities` |

**Qualidade dos dados.** Cada campo tem uma faixa plausível, por exemplo FC de repouso de 20 a 250 bpm e VFC de 1 a 500 ms. Um valor fora da faixa vira *não informado*. Ele nunca é truncado para o limite, para que uma leitura de sensor com defeito não pareça uma medida real. Dias sem nenhum valor não são gravados.

**Atividades vindas do Strava.** A API do intervals.icu não repassa os detalhes de atividades que ela própria recebeu do Strava. Essas atividades entram só com a data, para que o dia não pareça descanso. A tabela diária marca esses dias com asterisco.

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

| Variável | Finalidade |
|---|---|
| `INTERVALS_ENABLED` | Liga a integração. Começa como `false`. |
| `INTERVALS_TOKEN_KEY` | Chave de 32 bytes em hexadecimal (64 caracteres) para cifrar tokens e chaves no banco. Obrigatória nos dois modos. |
| `INTERVALS_ALLOW_API_KEY` | `true` permite que o atleta conecte com a chave pessoal. Dispensa cadastro do aplicativo e é útil para começar. |
| `INTERVALS_CLIENT_ID` e `INTERVALS_CLIENT_SECRET` | Credenciais do aplicativo OAuth no intervals.icu. Quando preenchidas, o botão **Conectar com intervals.icu** aparece. |

Gere a chave de cifragem localmente e guarde-a como segredo. Trocá-la sem migrar os dados impede ler as credenciais já salvas, e os atletas precisarão conectar de novo.

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

### OAuth

Para usar OAuth, cadastre o Cadencia como aplicativo no intervals.icu. O cadastro é feito com o suporte do intervals.icu, conforme o anúncio de OAuth no fórum oficial. Informe o endereço de retorno exatamente como:

```text
https://SEU_DOMINIO/api/integrations/intervals/callback
```

O Cadencia pede os escopos `ACTIVITY:READ,WELLNESS:READ`, apenas leitura. Ele recusa a conexão se o intervals.icu não conceder os dois.

**Ponto a confirmar no cadastro.** Os endereços de autorização e de troca do código (`https://intervals.icu/oauth/authorize` e `https://intervals.icu/api/oauth/token`) e o formato da resposta seguem o anúncio do OAuth do intervals.icu. Eles não puderam ser conferidos contra a documentação durante o desenvolvimento, porque o site não estava acessível no ambiente de trabalho. Os endpoints de dados, a autenticação por chave e `DELETE /api/v1/disconnect-app` foram conferidos na descrição OpenAPI do intervals.icu. Se o intervals.icu informar endereços diferentes no cadastro, ajuste as constantes no início de `server/intervals-client.mjs`.

## Privacidade e limites

- Os dados pertencem ao atleta e ficam privados por padrão. O compartilhamento com o treinador é opcional e revogável. Desconectar apaga o histórico importado.
- Uma mesma conta do intervals.icu só pode estar ligada a um atleta do Cadencia por vez.
- A importação acontece quando o atleta pede (conexão, **Importar novidades** e **Reimportar período**). Esta versão não tem sincronização automática em segundo plano.
- Se o intervals.icu recusar a credencial (autorização revogada ou chave trocada), a conexão passa a **Autorize novamente**. O histórico já importado continua disponível até o atleta desconectar.
- Os valores refletem o que o intervals.icu calculou e o que os sensores do atleta registraram. Lacunas de registro, troca de modelo de carga ou de limiares no intervals.icu mudam a curva. O Cadencia não corrige nem extrapola esses dados.
