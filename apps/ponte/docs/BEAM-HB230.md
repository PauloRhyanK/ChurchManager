# Beam HB 230 7R (`/beam`)

Moving head emprestado para o teatro, no chão do palco, à esquerda. Modo 16CH, endereço 300
(canais 300 a 315). O código fica em `pc/ponte/beam.py`; nada precisa mudar no `config.yaml`.

## Primeiro uso (salão vazio)

1. Atualize **os dois PCs** (projeção e som).
2. Em `/beam`, botão de ajustes: ligue **Usar o beam**.
3. **Marcar a área liberada**: o feixe abre em 10%. Leve até cada limite e marque Esquerda,
   Direita, Alto e Baixo, olhando para o palco. Sem a área, nada abre o beam.
4. **Conferir no aparelho**: cada item tem Testar. Em cores e gobos, toque no mais parecido com o
   que aparece; é isso que troca os números por cores e desenhos nas telas.
5. Salve posições e efeitos. Os efeitos aparecem nas cenas do teatro e na Mesa de luz.

## Como se comporta

- Trocar de cena, efeito ou posição: fecha, anda no escuro e abre no lugar.
- Cena sem beam, Parado, Apagar a luz e Ambiente seguro **fecham** o beam.
- Movimentos do culto não mexem nele.
- Se o PC do som ainda está na versão antiga, o feixe abre parado, sem movimento.
- Se a rede entre os PCs cai, o beam fica como estava, igual às outras luzes.
- Ao religar a Ponte o beam volta fechado.

## O que nunca sai da Ponte

Estrobo (301 só recebe 0 ou 105), reset (314), macro (313) e lâmpada (315). Os canais 300 a 315
de qualquer cena, da Mesa por canal ou da rede são descartados: só o motor do beam escreve neles.

Depois de devolver o aparelho, desligue **Usar o beam**. Se outro aparelho for ocupar 300 a 315,
ponha `beam: {canais_livres: true}` no `config.yaml` dos dois PCs.

## Conferido e não conferido

No aparelho (16/12/2026): obturador 105, os dois dimmers juntos, pan e tilt. Do manual, ainda sem
teste: cor, gobo, prisma, frost e os canais finos. A direção do feixe no desenho da Mesa é ilustrativa.

Testes sem equipamento: `python _testar_beam.py`. Estado salvo: `_beam.json` (fica em cada PC, não vai
na atualização).
