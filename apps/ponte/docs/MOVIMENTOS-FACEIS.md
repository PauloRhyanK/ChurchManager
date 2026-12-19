# Movimentos fáceis (`/movimentos`) e calibração simples (`/calibrar`)

19/12/2026. Montar um movimento das cabeças do teto sem canal DMX: toca-se no desenho do palco,
ponto a ponto, e diz-se o tempo entre eles. O código fica em `pc/ponte/trajetos.py` (pontos do
palco → pan/tilt), `pc/ponte/linha_tempo.py` (a conta do tempo) e no efeito `trajeto` de
`pc/ponte/movimento.py`.

## Usar

1. Atualize **os dois PCs** (projeção e som). O PC do som antigo deixa a luz parada.
2. `/calibrar`: marque "Salão vazio e fora do culto". Para cada par (1+6, 2+3, 4+5), leve o feixe
   com as setas até os 3 X no chão do palco (centro, canto esquerdo, canto direito) e toque em
   ✓. "Parar e devolver a luz" devolve a cena de antes. O assistente antigo, por cabeça, fica em
   `/calibrar/avancado`.
3. `/movimentos` › **+**: escolha os pares, toque no palco para pôr os pontos, ajuste o tempo de
   chegar e o tempo parado de cada um, e o fim (Uma vez, Repetir, Vai e volta). Marque Culto e/ou
   Teatro. **Testar** põe no palco sem salvar; **Salvar** guarda.
4. O movimento aparece no painel do culto (se marcado Culto) e nas opções de movimento do teatro
   (se marcado Teatro). Pedir o mesmo movimento de novo recomeça do primeiro ponto.

## Regras

- As cabeças saem de onde a cena as deixou e vão ao ponto 1 no tempo dele.
- Pan e tilt nunca saem da faixa 64–192, a mesma das peças do painel. A calibração simples usa a
  mesma faixa como cerca: ela só mira onde os movimentos podem ir.
- Cabeça apagada (obturador fechado) não se mexe.
- Par sem as 3 marcas: posição **aproximada** (≈ na lista, ponto âmbar no par). Funciona, mas não
  acerta o X.
- A frente (FR1–FR3) não tem pan/tilt e fica de fora.
- O beam não usa o desenho do palco (não tem calibração de palco). No movimento, "Beam" escolhe um
  efeito salvo em `/beam`, que pode ser um **Caminho** entre posições salvas.
- Uma cena de movimento não soma com outro movimento.

## Arquivos (pasta de estado, não vão para o git)

- `_trajetos.json`: os movimentos salvos (até 60, até 12 pontos cada).
- `_marcas_palco.json`: as 3 marcas de cada par, pan/tilt **lidos da sessão** de calibração, nunca
  digitados.

## Testes

`_testar_movimentos_faceis.py` (linha do tempo, marcas, cenas, motor, PC do som, beam com zonas,
calibração por par). Nada disso foi conferido com as luzes de verdade.
