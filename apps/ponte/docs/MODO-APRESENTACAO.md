# Modo Apresentação (teatro)

Roda peças com roteiro de cues: um botão **GO** no celular/tablet dispara, a cada
deixa, o pacote da cena (luz, áudio, microfones do teatro e projeção) usando os
mesmos caminhos que a Ponte já usa no culto. Nada novo fala com o equipamento:
a luz sai pelo emissor único (`_contexto["luzes"]`), a X32 só pela guarda de
escrita do estúdio, o telão pelo Holyrics.

## Telas

| Tela | Onde abrir | Para quê |
|---|---|---|
| `/apresentacao` | celular ou tablet do operador (aparelho pareado em `/parear`) | GO, roteiro, áudio, ajustes rápidos |
| `/apresentacao/tocador` | PC ligado à mesa de som | toca os áudios da peça (toque em **Ligar o tocador**) |
| `/apresentacao/tecnica` | PC da projeção (só local) | importar pacote, mapear, versões, aprovar, exportar, log |

Abrir no celular: parear o aparelho em `http://<PC>:8700/parear`, depois abrir
`http://<PC>:8700/apresentacao`. O aparelho que toca em **Assumir** vira o
operador; outro só toma o controle confirmando, ou quando o primeiro some por
90 s.

## Editar as cenas (na própria tela do GO)

Lápis no topo (ou **Acertar esta cena**, no cartão *No ar*) liga o modo Editar.
Só o operador edita, e só em simulação ou ensaio; ao vivo o botão some e o
servidor recusa.

- O GO fica desligado enquanto edita. Cada mudança vai na hora para o rascunho
  e vale do **próximo GO**; nada é disparado sozinho.
- Cartão da cena: nome, *Quando*, e quatro blocos (Luz, Som, Microfones,
  Telão). Botões: nova cena depois desta, duplicar, subir/descer, apagar. No
  roteiro, arrastar **≡** muda a ordem.
- **Luz**: o palco mostra cada mudança (prévia; em simulação, o quadro
  virtual) e só grava em **Guardar nesta cena**. Ao guardar, a cena ganha uma
  luz só dela (`<cena>-luz`); as outras cenas não mudam. Cancelar devolve a
  luz da cena no ar. Áreas sem aparelho mapeado aparecem em cinza e não
  acendem.
- **Som**: continuar, tocar um áudio (só os presentes; *Ouvir aqui* toca no
  aparelho, não na igreja), parar devagar ou na hora, e volume da cena
  (−12 a +6 dB).
- Apagar uma cena com partes (08 → 08.1…) exige apagar as partes antes; a cena
  no ar não pode ser apagada.
- **Salvar versão** grava uma versão nova com nota automática (se algo mudou).
  **Voltar ao GO** sai do modo Editar; o rascunho continua valendo.

## Telão (vídeo ou imagem do Holyrics)

Cada nome de projeção do roteiro (ex.: `slide_especial`) é ligado, na área
técnica (**Telão → o que mostra**), a um vídeo ou imagem da pasta de mídia do
Holyrics daquele PC. Envie o arquivo pela aba Mídia do operador ou copie direto
em `files/media/video`. O vídeo toca **com o som dele** pelo PC da projeção.
Sem escolha, a cena avisa "trocar à mão"; arquivo que falta não é trocado por
outro (o GO mostra erro na projeção). Em simulação, só anota.

## Modos

- **Simulação** — sem equipamento. A luz vai para um quadro virtual, mutes e
  projeção viram anotação, movimento nunca anda. Única opção em Ponte de
  treino/simulação.
- **Ensaio técnico** — só no PC da projeção, com a calibração fechada e três
  confirmações (equipe técnica presente, salão em ensaio, um emissor de luz só).
- **Ao vivo** — bloqueado até `apresentacao.ao_vivo_autorizado: true` no
  `config.yaml` daquele PC **e** uma versão aprovada na tela técnica.

## Regras que o código garante

- Selecionar uma cue no roteiro **nunca** a executa; o GO executa a selecionada
  (salto, botão âmbar) ou a próxima.
- GO é idempotente (`go_id`): repetir por falha de rede não executa duas vezes;
  GOs simultâneos executam um só; GO com alvo velho é recusado.
- Fim de áudio **nunca** avança o roteiro. Subcue com `hold_end` não reinicia o
  áudio.
- Mídia ausente: o GO pede decisão ("seguir sem áudio"). Nenhum outro arquivo
  toca no lugar.
- Luz: obturador (estrobo), pan e tilt nunca são escritos; canais da frente e
  zonas só saem com mapeamento confirmado; cor da cortina e teto ficam
  pendentes. Patch do pacote diferente do da Ponte deixa o grupo pendente.
- Movimentos M01–M09 só andam com modo do motor aprovado pela equipe, calibração
  validada e fora da simulação. Modos perigosos (estrobo) são recusados. O par
  é sempre controlado junto (o motor da Ponte não separa).
- Microfones: só os do teatro, só os mapeados e confirmados na tela técnica.
  Master, ganho e canais que não são do teatro não são tocados.
- **Ambiente seguro** acende a cena segura escolhida; não corta PA, microfones
  nem luz de emergência. Não existe blackout total como botão.
- Log `log.jsonl` só cresce (nunca é apagado); exporta em CSV/JSONL.

## Dados

Ficam em `pc/_apresentacoes/<id>/` (fora do git e das atualizações):
`versoes/vN.json`, `rascunho.json`, `arquivos/` (áudios, PDF), `sessao.json`,
`log.jsonl`. A sessão aberta volta sozinha se a Ponte reiniciar. Para levar
o projeto a outro PC: **Exportar** na tela técnica e **Importar** o ZIP lá.

## Cuidados no dia

- **Não recarregue o tocador durante a peça**: recarregar para o áudio que
  estiver tocando (o navegador descarta o elemento). Ele não repete o último
  comando ao voltar; dê GO ou use os botões de áudio.
- Deixe o tocador com o volume do sistema fixo; o nível de ensaio é ajustado na
  tela técnica (dB) e o trim no painel.

## Testes

`python _testar_apresentacao.py` (roda no `rodar_testes_offline.py`). Com
`PONTE_PACOTE_REAL=/caminho/do.zip` confere também o pacote real.
