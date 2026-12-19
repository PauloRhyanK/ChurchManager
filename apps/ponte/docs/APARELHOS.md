# Cadastro de aparelhos (`/aparelhos`)

Aqui se cadastra cada luz pelo **modelo**, pelo **modo** e pelo **endereço**. Ao ativar, a Ponte gera
sozinha os grupos de luz, as travas e os rótulos que já usava (`ponte/mapa_luz.py`). A fonte no código é
`pc/ponte/aparelhos.py`; as rotas ficam em `pc/ponte/aparelhos_rotas.py`.

## Subir esta versão não muda nada

O mapa v3 de produção ([MAPA-DMX-V3.md](MAPA-DMX-V3.md)) continua igual, byte a byte, **até alguém clicar em
Ativar** em `/aparelhos`. Sem o arquivo `aparelhos/atual.json`, a Ponte se comporta como antes. O teste de
ouro `_testar_aparelhos.py` [2] prova que a semente é igual ao v3, e uma partida sem cadastro foi comparada
byte a byte com o commit anterior.

## Como usar

1. Escolha a luz.
2. Escolha o modelo, o modo e o endereço.
3. Leia os **problemas** (vermelho: bloqueiam o Ativar) e os **avisos** (âmbar).
4. Clique em **Revisar**, depois em **Ativar**, e confirme.

**Depois de mover uma luz, refaça a calibração dela** (Seguir e `/calibrar`). A tela de revisão avisa.

## Travas

Valem para cena, mesa por canal e rede, como no v3.

| Canal | Valor |
|---|---|
| `reset`, `lampada`, `macro`, `programa`, `vel_programa`, `modo`, `sem_uso` | sempre 0, nunca destravam |
| Estrobo | 0 |
| Faixas proibidas do obturador | 0 |
| `a_medir` | sem trava e sem rótulo |

Modelo criado pelo usuário **não destrava** nada disso. Na tela, o seletor de função fica desabilitado nos
canais travados.

## Identificar

Acende a luz para você saber qual é.

- Branco a 30% por 20 s, com o botão **Apagar agora**.
- Pan e tilt ficam onde estão; o resto da luz vai a 0.
- É recusado durante a calibração e para o Beam.
- Em simulação, só desenha.
- Ao terminar, devolve os valores anteriores **só se a luz ainda mostra exatamente os valores do Identificar**
  (tudo ou nada). Se a cena mudou no meio, nada é devolvido.
- A confirmação diz: "Não use com culto acontecendo".

## PC do som

- O PC do som busca o cadastro no principal quando o hash muda.
- PC do som antigo (que não conhece o cadastro) recebe movimento `parado`, e o painel avisa para atualizá-lo.
- Se a busca falhar, a luz nunca para.

## Voltar atrás

- **Voltar a uma versão** traz a versão escolhida como rascunho; depois é só **Ativar**.
- Ativar a **semente** volta exatamente ao v3.
- Último recurso: apague `aparelhos/atual.json` e reinicie. A Ponte volta ao v3 fixo.
- Não existe botão "desligar". Cadastro corrompido ou de versão desconhecida é ignorado, com aviso, e a
  Ponte segue no v3.

## Beam

O Beam não entra no cadastro. Os canais 209–228 continuam reservados a ele (`/beam`,
[BEAM-HB230.md](BEAM-HB230.md)). Mover uma luz para cima desses canais é conflito e bloqueia o Ativar.

## Câmeras

- Só o **modelo** é cadastrado, pela "4K Conference Camera" (PTZ). A aba Câmeras é só de leitura.
- A câmera PTZ é controlada por `ponte/camera_ptz.py` e pela tela `/camera`, configuradas por `camera_ptz`
  no `config.yaml`. O cadastro ainda não alimenta isso. Esse controle não está neste branch: vive à parte,
  fora do git, no PC da igreja.

## Onde ficam os arquivos

A pasta `aparelhos/` fica na pasta de dados da Ponte (rascunho, `atual.json` e versões). Está no
`.gitignore` e guarda as **40** últimas versões. O `config.yaml` nunca é reescrito por esta tela.

Testes sem equipamento: `python _testar_aparelhos.py` e `python _testar_aparelhos_rotas.py`.
