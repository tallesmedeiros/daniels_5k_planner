# Zonas de treino calculadas

O Cadencia calcula três sistemas de zonas sempre que o atleta tem a referência correspondente registrada. A conta usa a avaliação mais recente de cada métrica, seja um teste, uma estimativa de treino ou um valor informado à mão. Uma nova avaliação atualiza as zonas na hora, sem que o treinador precise criar ou editar nada.

As zonas aparecem em três lugares:

- **Perfil do atleta**, na seção *Zonas de treino calculadas*, para o atleta e para o treinador.
- **Catálogo de zonas** (*Zonas de treino*), no bloco *Calculadas automaticamente*, acima dos perfis próprios.
- **Editor de sessões**, em *Aplicar zona do atleta*. Um bloco prescrito por uma zona calculada guarda o alvo e o valor da referência daquele dia, como já acontece com os perfis próprios.

As zonas calculadas não podem ser editadas. Quem quiser outros limites cria um perfil próprio no catálogo.

O código fica em `public/standard-zones.mjs` (cálculo) e `public/standard-zones-ui.mjs` (tabelas). O servidor devolve os sistemas em `GET /api/athletes/:id/training-zones`, no campo `standard`.

## Corrida: ritmos de Daniels (VDOT)

| Zona | Como é calculada | VDOT 50 |
|---|---|---|
| E · Fácil | 65–74 % do VDOT | 4:54–5:26 min/km |
| M · Maratona | ritmo previsto de maratona | 4:31 min/km |
| T · Limiar | 86–88 % do VDOT | 4:15–4:20 min/km |
| I · Intervalado | 95–100 % do VDOT | 3:50–4:00 min/km |
| R · Repetição | 105–110 % do VDOT | 3:33–3:41 min/km |

O VDOT é tratado como VO2máx equivalente. A velocidade de cada fração vem da equação de custo de oxigênio de Daniels e Gilbert:

VO2(v) = −4,60 + 0,182258·v + 0,000104·v² (v em m/min).

O ritmo M não é uma fração fixa: é a velocidade da maratona prevista, que resolve VO2(v) = VDOT · f(t). A fração sustentável por t minutos é

f(t) = 0,8 + 0,1894393·e^(−0,012778·t) + 0,2989558·e^(−0,1932605·t).

Com esse modelo, o VDOT 50 prevê 19:56 nos 5 km e 3:10:40 na maratona. As tabelas de Daniels trazem 19:57 e 3:10:49.

**Limitação.** As faixas de E, T e I seguem as descrições de Daniels em %VO2máx. A faixa de R é uma aproximação: Daniels define R pelo ritmo de prova de cerca de 1 500 m, não por uma fração do VO2máx. Os ritmos ficam a poucos segundos por quilômetro das tabelas publicadas.

## Ciclismo: níveis de potência de Coggan (FTP)

| Nível | % FTP | FTP 250 W |
|---|---|---|
| Z1 · Recuperação ativa | até 55 % | até 138 W |
| Z2 · Endurance | 56–75 % | 140–188 W |
| Z3 · Tempo | 76–90 % | 190–225 W |
| Z4 · Limiar | 91–105 % | 228–263 W |
| Z5 · VO2máx | 106–120 % | 265–300 W |
| Z6 · Capacidade anaeróbia | 121–150 % | 303–375 W |
| Z7 · Neuromuscular | acima de 150 % | 378 W ou mais |

Os níveis abertos (Z1 e Z7) recebem limites práticos para a prescrição no editor: 40 % e 300 % do FTP, sem passar da faixa de 1 a 3 000 W que o editor aceita. As tabelas mostram esses níveis como abertos.

## Corrida: 5 zonas de frequência cardíaca (FC de limiar)

| Zona | % da FC de limiar | LTHR 170 bpm |
|---|---|---|
| Z1 · Recuperação | até 84 % | até 143 bpm |
| Z2 · Aeróbia | 85–89 % | 145–151 bpm |
| Z3 · Tempo | 90–94 % | 153–160 bpm |
| Z4 · Sublimiar | 95–99 % | 162–168 bpm |
| Z5 · Limiar e acima | 100 % ou mais | 170 bpm ou mais |

As faixas seguem as zonas de corrida de Joe Friel pela FC de limiar (LTHR). Friel divide a Z5 em 5a (100–102 %), 5b (103–106 %) e 5c (acima de 106 %). Aqui ela fica como uma única zona, para manter as cinco pedidas, e a subdivisão aparece na descrição. Para a prescrição, Z1 começa em 65 % e Z5 termina em 115 % da LTHR, sem passar de 40–230 bpm.

**Por que LTHR e não FC máxima.** O Cadencia já registra e estima a FC de limiar, mas não registra a FC máxima. Zonas pela LTHR também dependem menos da idade e de fórmulas como 220 − idade, que erram muito de pessoa para pessoa. Zonas pela FC máxima ou pela FC de reserva (Karvonen) exigiriam uma métrica nova.

## Referências extremas

Com referências fora das faixas realistas (por exemplo, FTP de 1 W), algumas zonas convertem para alvos que o editor não aceita. Nesse caso as zonas continuam aparecendo no perfil, mas não são oferecidas no editor. Os testes cobrem VDOT de 20 a 85, FTP de 60 a 600 W e LTHR de 100 a 220 bpm.

## Fontes

- Daniels, J. *Daniels' Running Formula*, 3ª ed. Human Kinetics, 2014.
- Daniels, J.; Gilbert, J. *Oxygen Power: Performance Tables for Distance Runners*, 1979.
- Allen, H.; Coggan, A. *Training and Racing with a Power Meter*, 3ª ed. VeloPress, 2019.
- Friel, J. *The Triathlete's Training Bible*, 4ª ed. VeloPress, 2016 (zonas pela FC de limiar).
