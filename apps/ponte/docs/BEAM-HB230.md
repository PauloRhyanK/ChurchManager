# Beam HB 230 7R (`/beam`)

Moving head emprestado para o teatro, no chão do palco, à esquerda. Modo 20CH (Extend), endereço 209
(canais 209 a 228). O código fica em `pc/ponte/beam.py`; nada precisa mudar no `config.yaml`.

## Primeiro uso (salão vazio)

1. Atualize **os dois PCs** (projeção e som).
2. Em `/beam`, botão de ajustes: ligue **Usar o beam**.
3. **Marcar as zonas escuras** (19/12/2026): o feixe abre em 10%. Marque o feixe **reto para o
   teto**, as bordas esquerda e direita da plateia e as **cabeças da última fila**. Telão e
   câmera (dois cantos cada) são opcionais. Sem a plateia marcada, nada abre o beam.
4. **Conferir no aparelho**: cada item tem Testar. Em cores e gobos, toque no mais parecido com o
   que aparece; é isso que troca os números por cores e desenhos nas telas.
5. Salve posições e efeitos. Os efeitos aparecem nas cenas do teatro e na Mesa de luz.

## Como se comporta

- Com as zonas, o beam gira **360°**. A tela mostra um mostrador visto de cima: o centro é o feixe
  em pé, a borda é o feixe deitado, a plateia fica embaixo em vermelho. Arraste para apontar.
- Passando por uma zona escura (ou chegando perto), o feixe **fecha**, segue no escuro e abre do
  outro lado. Parado dentro de uma zona, fica fechado.
- O tilt fica sempre do lado das marcas: cada direção tem um valor só.
- **Caminho** (aba Movimento): as posições salvas, uma depois da outra, com tempo de ir e de parar.
  Salvo como efeito, entra no teatro e nos movimentos de `/movimentos`.
- Sem zonas, vale a área liberada de antes (Esquerda, Direita, Alto, Baixo), como sempre.

- Trocar de cena, efeito ou posição: fecha, anda no escuro e abre no lugar.
- Cena sem beam, Parado, Apagar a luz e Ambiente seguro **fecham** o beam.
- Movimentos do culto não mexem nele.
- Se o PC do som ainda está na versão antiga, o feixe abre parado, sem movimento. Com zonas
  escuras, o PC do som antigo deixa o feixe **fechado**.
- Se a rede entre os PCs cai, o beam fica como estava, igual às outras luzes.
- Ao religar a Ponte o beam volta fechado.

## O que nunca sai da Ponte

Estrobo (210 só recebe 0 ou 105), reset (223), macro (222) e lâmpada (224). Os canais 209 a 228
de qualquer cena, da Mesa por canal ou da rede são descartados: só o motor do beam escreve neles.

Depois de devolver o aparelho, desligue **Usar o beam**. Se outro aparelho for ocupar 209 a 228,
ponha `beam: {canais_livres: true}` no `config.yaml` dos dois PCs.

## Conferido e não conferido

No aparelho (16/12/2026, ainda em 16CH no 300): obturador 105, os dois dimmers juntos, pan e tilt. Do manual, ainda sem
teste: o modo 20CH no 209, cor, gobo, prisma, frost e os canais finos. A direção do feixe no desenho da Mesa é ilustrativa.

Testes sem equipamento: `python _testar_beam.py`. Estado salvo: `_beam.json` (fica em cada PC, não vai
na atualização).
