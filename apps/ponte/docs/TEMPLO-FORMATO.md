# Templo fiel: formato do modelo e da calibração

20/12/2026. O desenho do templo ("3D" da Mesa de luz, `/movimentos`, `/calibrar`) e a calibração das cabeças
móveis usam uma conta só. Este documento descreve o que a Ponte guarda e o que publica para o ChurchManager
(entrega 3: o mesmo desenho no painel).

## Onde fica

| Arquivo (no PC da Ponte) | O que é |
|---|---|
| `<DADOS>/templo/atual.json` | Modelo ativo (formato de `ponte/templo.py`). |
| `<DADOS>/templo/rascunho.json` | Modelo em edição. |
| `<DADOS>/templo/fiel.json` | Calibração do salão e quais medidas foram tiradas com trena. **Fora do modelo.** |

A calibração não é gravada no modelo. Ao ler (`rascunho()` / `ativo()`), a Ponte põe por cima, em cada cabeça
casada pelo vínculo `dmx-<base>`, a posição e a calibração ajustadas, e acrescenta as luzes do templo se o modelo
não as tiver (`ponte/templo_fiel_rotas.py`, `ComCalibracao`). Ao salvar o rascunho, isso é tirado de novo.

## Coordenadas

Metros. `x` da esquerda para a direita olhando da plateia para o palco; `y` do fundo do palco para a plateia;
`z` altura a partir do chão do salão.

## `GET /api/templo/publicado`

```json
{
  "formato": "ponte-templo/1",
  "modelo": {
    "id": "...", "nome": "...", "versao": 3, "unidades": "m",
    "dimensoes": {"largura": 12.8, "profundidade": 22, "altura": 7},
    "elementos": [{"id": "palco", "tipo": "palco", "x": 0.6, "y": 0, "z": 0, "largura": 11.6, "profundidade": 5.5, "altura": 0.6}],
    "tipos_de_equipamento": [{"id": "cabeca-teto", "capacidades": ["pan_tilt", "rgb"], "canais": {"pan": 0, "tilt": 2}}],
    "equipamentos": [
      {"id": "teto-1", "tipo": "cabeca-teto", "nome": "T1", "vinculo": "dmx-113",
       "x": 2.81, "y": 2.93, "z": 6.05, "posicao_estimada": false,
       "calibracao": {"modelo": "geometrico", "pan": {"zero": 127.1, "por_grau": -0.4718},
                      "tilt": {"zero": 100.4, "por_grau": 0.9431}, "ramo_tilt": 1,
                      "referencia": {"pan": 118.2, "tilt": 150.6}, "estado": "validado"},
       "erro_m": 0.21},
      {"id": "templo-1", "tipo": "luz-templo", "nome": "Luz 1", "luz_templo": "T1", "numero": 1,
       "x": 3.46, "y": 9.5, "z": 6.9, "posicao_estimada": true}
    ],
    "grupos": [], "vinculos": [{"id": "dmx-113", "adaptador": "dmx", "universo": 1, "endereco": 113}]
  },
  "calibracao": {
    "cabecas": [{"unidade": "1", "nome": "T1", "vinculos": ["dmx-113"], "estado": "validado",
                 "situacao": "bate", "marcas": 5, "erro_m": 0.21}],
    "medidas": {"salao_largura": true, "palco_largura": true},
    "marcas": [{"id": "P1", "nome": "Centro do palco", "x": 6.4, "y": 2.75, "z": 0.6}]
  }
}
```

### A conta de uma cabeça

Com a posição `(x, y, z)` e um ponto `(px, py, pz)`:

```
phi   = atan2(py - y, px - x)                   em graus, no plano do chão
theta = atan2(hypot(px - x, py - y), z - pz)    em graus, 0 = reto para baixo
se ramo_tilt = -1: phi = phi + 180; theta = -theta
pan   = pan.zero  + pan.por_grau  * (phi + 360·k)   (k: a volta mais perto de referencia.pan)
tilt  = tilt.zero + tilt.por_grau * theta
```

Ao contrário (onde o facho bate, para o desenho): `phi = (pan - pan.zero) / pan.por_grau`,
`theta = (tilt - tilt.zero) / tilt.por_grau`; se `theta < 0`, `phi += 180`; a distância no plano de altura
`pz` é `tan(|theta|) · (z - pz)`. Implementações: `ponte/geometria_luz.py`, `ponte/templo_fiel.py`
(`ponto_no_plano`) e `templo-render.js` (`alvoDePanTilt`, que para na altura do palco quando o facho cai nele).

### Estados

| `estado` | Quando | O que libera |
|---|---|---|
| `estimado` | Cabeça sem X gravado. Desenho usa uma fórmula genérica (facho tracejado). | Nada real. |
| `medido` | 4 X ou mais: posição e giro ajustados. | Desenho firme; movimentos usam a conta. |
| `validado` | "O desenho bate?" guardado sem a cabeça marcada como fora. | Mira real pela Mesa de luz. |

`situacao` é o que a tela mostra: `falta`, `parcial` (menos de 4 X), `bate` (erro ≤ 0,5 m), `perto` (≤ 1,0 m)
ou `longe`. `erro_m` é o maior erro entre os X gravados, em metros, pela própria conta (com 4 X ele sai baixo
demais: por isso a conferência).

### Luzes do templo

Tipo `luz-templo` (liga/desliga, sem canal DMX). `luz_templo` é o id do `/api/luzes-templo` (`T1`…`T8`); a tela
mostra o `numero` (1–8) para não confundir com as cabeças T1–T6. O desenho recebe o estado com
`render.luzesDoTemplo({"T1": true})`.

## `<DADOS>/templo/fiel.json`

```json
{"formato": 1,
 "cabecas": {"1": {"pontos": [{"marca": "P1", "x": 7.0, "y": 2.75, "z": 0.6, "pan": 127, "tilt": 136, "em": 1797760000}],
                   "ajuste": {"x": 2.81, "y": 2.93, "z": 6.05, "completo": true, "calibracao": {}, "erros_m": [0.1], "erro_m": 0.1},
                   "conferida": true, "fora": false}},
 "medidas": {"salao_largura": true}}
```

Chave das cabeças: o id da unidade de `trajetos.unidades` (`"1"`…`"6"`). O pan/tilt de cada X vem da posição real
da sessão de calibração, nunca de um número digitado.

## Desenho sem a Ponte

`templo-render.js` não busca nada nem manda luz: recebe o modelo (`render.modelo(m)`), o estado
(`render.estado({id: {cor, intensidade, pan, tilt}})`) e as luzes do templo. Para o painel do ChurchManager basta
servir o arquivo e passar `modelo` do `/api/templo/publicado`.
