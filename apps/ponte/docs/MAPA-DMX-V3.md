# Mapa DMX v3: cada luz no seu endereço

Vale desde 16/12/2026. A fonte no código é `pc/ponte/mapa_luz.py`. Agora se muda em `/aparelhos` ([APARELHOS.md](APARELHOS.md)); sem cadastro ativo, vale este mapa.

| Luz | Aparelho | Modo | Endereços |
|---|---|---|---|
| FR1 a FR3 | SOG-H200RGB (frente) | 16 canais reservados | 1, 17, 33 |
| F1 a F6 | SOG-1465 (fixas do teto) | 9CH: R G B W Âmbar em +0 a +4, sem canal de força (conferido em 17/12) | 49, 59, 69, 79, 89, 99 |
| T1 a T6 | ShowTech ST-710 (móveis) | 14CH | 113, 129, 145, 161, 177, 193 |
| Beam | HB 230 7R | 20CH (Extend) | 209 |
| C1 a C4 | PLS Super ProPar (cortina) | 9CH | 241, 251, 261, 271 |

## Atualizar a igreja

1. **Não use cenas com a versão antiga e as luzes já reendereçadas.** A "abertura" antiga manda
   255 no canal 105, que hoje é um canal da F6 ainda sem teste.
2. Atualize o PC da projeção e o PC do som, um logo após o outro, com o salão vazio.
3. Nos aparelhos: as 6 móveis em 14CH com o mesmo ajuste de pan/tilt; o beam em A209, 20CH.
4. Em `/templo`, acenda uma luz de cada vez e confira se é ela mesma.
5. **Frente:** em `/luzes`, com nível 120, teste os canais 1 a 12 um a um e anote a cor. Até lá a Ponte usa
   vermelho, verde, azul e branco em +0 a +3, como no mapa antigo.
6. Refaça a calibração do Seguir e a de `/calibrar`.

## O que a Ponte converte sozinha

Ninguém precisa editar o `config.yaml`. Ao abrir, a Ponte reconhece os endereços antigos e usa o mapa novo:

- **Cenas** salvas e do config. Cada luz recebe o que o bloco antigo dela recebia. Ao salvar a
  primeira cena, o arquivo antigo fica em `looks_salvas.antes-do-mapa-v3.yaml`.
- **Movimentos.** Os pares 1+6, 2+3 e 4+5 continuam girando juntos; cor e força são de cada luz.
- **Proteção do PC do som** (`seguidor.saneamento`). A lista antiga sai, porque zeraria cor e posição
  de luzes novas; as travas abaixo entram no lugar.
- **Desenho do templo**, pacote do teatro e ideias do Estúdio de luz.

As calibrações antigas não são convertidas: foram medidas em pares e em outro modo. Ficam em
arquivos `.antes-do-mapa-v3`.

**Voltar à versão anterior:** os endereços dos aparelhos também precisam voltar, e o
`looks_salvas.antes-do-mapa-v3.yaml` precisa substituir o `looks_salvas.yaml`.

## Travas

Valem em todos os drivers, para cena, mesa por canal e rede:

| Canal | Valor |
|---|---|
| Programas, velocidades, cor pronta, modo e **reset** (F +5 a +8, ainda sem teste; T +10 a +13; C +2/+3) | sempre 0 |
| Estrobo (C +1) e obturador das móveis entre 135 e 239 | 0; só o movimento Estrobo, por clique, escreve ali |
| Beam (209 a 228) | só o motor do beam (`BEAM-HB230.md`) |

## PCs em versões diferentes

- Som novo, projeção antiga: o som converte a cena que chega.
- Projeção nova, som antigo: a luz fica sem movimento e o painel pede para atualizar o PC do som. As
  cores podem sair erradas até lá, porque a proteção antiga ainda age.

Testes sem equipamento: `python _testar_mapa_luz.py`.
