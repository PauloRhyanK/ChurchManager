# Estúdio de som controlando a mesa

Pacote `som-controle-total` · revisão 3 · base `393f135` · aprovado por Paulo Rhyan Kuster em 2026-12-07

## O que será construído

A equipe liga e desliga microfones, abre o som do PC e muda volumes por botões (ações de mesa) no /som, no /operador, nos momentos do culto e de longe pela URL oficial por aparelho pareado, sempre pela guarda de escrita e com prioridade humana.

## Fases e ordem

1. **acoes-de-mesa**
   - `contrato-acoes` (arquiteto, 1 seed(s)) · depende de: nenhuma · plano `pl-74a8`, seeds `CHURCH-9ea4`
   - `execucao-acoes` (backend, 1 seed(s)) · depende de: contrato-acoes · plano `pl-09f8`, seeds `CHURCH-9b9b`
   - `tela-acoes` (frontend, 1 seed(s)) · depende de: contrato-acoes · plano `pl-5873`, seeds `CHURCH-1fda`
   - `operador-acoes` (backend, 1 seed(s)) · depende de: execucao-acoes · plano `pl-e7f1`, seeds `CHURCH-6775`
2. **de-longe**
   - `controle-de-longe` (backend, 1 seed(s)) · depende de: nenhuma · plano `pl-64cb`, seeds `CHURCH-bd00`
   - `seguranca-de-longe` (seguranca, 1 seed(s)) · depende de: controle-de-longe · plano `pl-a91e`, seeds `CHURCH-c03b`

## Especialistas

- arquiteto: contrato-acoes
- backend: execucao-acoes, operador-acoes, controle-de-longe
- frontend: tela-acoes
- seguranca: seguranca-de-longe

## Trabalho paralelo

- fase acoes-de-mesa depois de contrato-acoes: execucao-acoes, tela-acoes rodam ao mesmo tempo

## Contratos

- `apps/ponte/pc/ponte/som/acoes.py` (contrato-acoes): Modelo, validação e persistência versionada da ação de mesa, o contrato HTTP /api/som/acoes* e o repasse autenticado entre PCs (cabeçalho, chave no config e autor de origem), em CONTRATOS.md.

## Riscos

- app.py é monolítico: só a raia operador-acoes mexe nele na fase 1, e a suíte inteira é a verificação
- Controle de longe é a maior superfície: desligado de fábrica, perfil de comando, validade curta e raia de segurança
- Verificação em contêiner instala pip pelo get-pip.py (testado em 07/12); se a rede cair, a Fábrica pausa em vez de aprovar
- Nada é homologado em hardware pela Fábrica: G3 (mesa) e G7 seguem presenciais com o técnico

## Pendências

- Allowlist real (canais e limites) e Main L/R: decididos no D0 com o técnico, como configuração

## Critérios de conclusão

- Ações de mesa criadas no /som executam, simulam e desfazem pela guarda, e aparecem no /operador e nos momentos
- Controle de longe funciona pela URL oficial só para aparelho pareado com perfil de comando, desligado de fábrica e com segurança testada
- Suíte offline inteira verde no contêiner da Fábrica
- `contrato-acoes`: ponte/som/acoes.py define a ação de mesa (id, nome, ícone, passos, confirmar, desfazer) com validação em pt-BR e persistência versionada em _som/acoes.json
- `contrato-acoes`: Passos aceitos: ligar, desligar, fader até dB com fade (dB ≤ 0) e preset digital; qualquer passo em cena, roteamento, ganho, nomes ou links é recusado na validação
- `contrato-acoes`: CONTRATOS.md documenta as rotas GET/POST /api/som/acoes, /api/som/acoes/<id>/executar, /desfazer e /simular com corpo e respostas (incluindo o estado pedido, enviado e confirmado por leitura de cada passo)
- `contrato-acoes`: CONTRATOS.md fixa o repasse autenticado entre PCs da igreja: nome do cabeçalho da chave, a chave de config.yaml de onde ela vem nos dois PCs, como o autor original segue para o RT01 do PC do som e a resposta de recusa sem chave ou com chave errada
- `contrato-acoes`: _testar_som_contrato_acoes.py prova validação, recusas e versões; _testar_som_dsp.py não reprova por tempo em máquina lenta (benchmark só reprova com PONTE_BENCHMARK_ESTRITO=1)
- `contrato-acoes`: rodar_testes_offline.py inteiro passa no contêiner da verificação
- `execucao-acoes`: Executar uma ação liga o canal e leva o fader ao nível pela GuardaDeEscrita, com leitura de volta, na X32 simulada dos testes
- `execucao-acoes`: Desfazer volta só os parâmetros que a Ponte mudou e ninguém tocou depois; mexida humana durante a ação revoga o controle e a restauração pula aquele parâmetro
- `execucao-acoes`: Simular executa numa mesa de areia e não envia nada à mesa do estúdio
- `execucao-acoes`: Cada execução, simulação e desfazer gera eventos RT01 com autor e correlation_id
- `execucao-acoes`: rotas.criar recebe a chave do repasse: o PC que repassa envia o cabeçalho fixado em CONTRATOS.md e o dono aceita o pedido com a chave certa sem depender de operador.permitir; sem a chave ou com chave errada é recusado (provado em _testar_som_acoes.py com um app Flask de teste, sem mexer no app.py)
- `execucao-acoes`: Ação física negada fora do modo/flag permitido, com motivo legível
- `tela-acoes`: /som ganha a tela Ações: lista, criar, editar, duplicar e apagar ações, com prévia do que vai mudar antes de salvar
- `tela-acoes`: Botões grandes das ações no Operacional (ícone + nome curto, detalhe na dica); ação física pede confirmação e mostra pedido, enviado e confirmado por leitura
- `tela-acoes`: Botão Desfazer depois de executar e botão Simular no editor
- `tela-acoes`: Funciona no protótipo (/som?prototipo=1) com dados sintéticos e chama as rotas e corpos exatamente como em CONTRATOS.md; sem texto longo na tela (padrão ícone + dica)
- `tela-acoes`: node --check som.js e som-prototipo.js sem erro e a suíte offline passa
- `operador-acoes`: /operador mostra as ações de mesa favoritas como ícones e dispara pelo PC do som (repasse autenticado da execução)
- `operador-acoes`: Ações dos momentos aceitam o passo som (executar uma ação de mesa) e Configurações › Ações dos momentos permite escolher a ação
- `operador-acoes`: app.py passa a chave do repasse (config.yaml, documentada em config.exemplo.yaml) para rotas.criar nos dois PCs; o repasse ao PC do som não exige mais operador.permitir
- `operador-acoes`: Sem estúdio ligado ou sem PC do som, o botão aparece desabilitado com o motivo na dica, e o resto do painel não muda
- `operador-acoes`: _testar_som_operador.py prova o passo som numa cue e o repasse; a suíte offline inteira passa
- `controle-de-longe`: A versão web mostra o estado resumido do som e as ações de mesa e envia o pedido pela fila que a igreja busca; nenhuma porta aberta na igreja e nenhum OSC fora da LAN
- `controle-de-longe`: Na versão web, controlar o som exige aparelho pareado: o PC gera um código de uso único com perfil (como o link do pregador); o aparelho pareado leva perfil e nome; só o perfil operador (ou supervisor com intervenção liberada) dispara ações
- `controle-de-longe`: O controle de longe vem desligado e só liga no PC do som; pedido de aparelho não pareado, sem perfil de comando, vencido ou com o controle desligado é recusado e registrado
- `controle-de-longe`: Cada ação feita de longe aparece no RT01 do PC do som com o nome e o perfil do aparelho pareado
- `controle-de-longe`: _testar_som_remoto.py prova pareamento, pedido feito, recusas, validade curta e autor no RT01; a suíte offline passa
- `seguranca-de-longe`: _testar_som_seguranca_remota.py cobre: CSRF, repetição de pedido, pedido vencido, perfil acompanhar, controle desligado, aparelho não pareado na web, tentativa de caminho proibido (cena/roteamento); todos recusados
- `seguranca-de-longe`: SEGURANCA-DE-LONGE.md lista ameaças, proteções e o que resta, em pt-BR curto
- `seguranca-de-longe`: A suíte offline passa
