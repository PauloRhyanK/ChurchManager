# Backlog do redesenho da Ponte

Rastreado contra `ponte-do-culto-especificacao.md` v1.0 (as seções §).
Situação em 29/11/2026, branch `feat/ponte-etapa2-qa` (não publicada).

**Legenda**
- **Feito (sim)**: implementado e testado só em simulação.
- **Parcial**: parte entregue; o resto está na coluna "Falta".
- **Pendente**: ainda não começou.
- **Bloqueado**: depende de algo externo (fotos, medidas, contrato, hardware).
- **Validar**: precisa de teste com equipamento real.

Nenhum item conta como validado com equipamento real.

**Publicado em produção:** só a etapa 1, o painel `/operador` (PRs #97 e #98,
versão `1ad61e4d68ce`). Tudo o mais está nesta branch.

| § | Requisito | Situação | Onde | Falta / validar |
|---|---|---|---|---|
| 1 | Momento separado dos comandos | Feito (sim), em produção | `/operador`, `_marcar_momento` | Validar no culto |
| 3.1 | Preparação rápida e guiada, progresso compartilhado, avançar com pendências | Feito (sim) | Aba Preparação (guia de chegada) | Revisar os passos reais do `chegada.yaml` na igreja |
| 3.1 | Guia impresso | Pendente | — | Gerar a partir do `chegada.yaml` e do encerramento |
| 3.2 | Música do dia reflete o contexto sem disparar ações | Feito (sim) | ação `musica` | — |
| 3.2 | Improviso e retorno ao anterior | Feito (sim) | `Projecao.voltar` | Validar no Holyrics real |
| 3.3 | Encerrar culto (live + gravação), luz mantida, playlist | Feito (sim) | `encerrar_culto` | Validar: Spotify abre no navegador, mas sem conta Premium e API não dá play sozinho |
| 3.3 | Desligamento assistido, estado de conclusão honesto | Feito (sim) | `ponte/encerramento.py` | Desligar PCs pela Ponte: pendente, de propósito |
| 4 | Estados preparação, culto, pós e finalizado | Feito (sim) | `EstadoDoCulto` | — (reabrir pede confirmação e não religa transmissão nem gravação) |
| 4 | Ensaio isolado | Feito (sim) | `iniciar-treino.bat`, `ponte/isolamento.py` | — |
| 4 | Contrato comum de comandos (id, validade, idempotência) | Parcial | Lista fechada, confirmações, id por toque (repetido não executa) | Prazo de validade nos comandos pela web (etapa 5) |
| 4 | Faixa de programação, ação coordenada opcional | Feito (sim), em produção | Linha do tempo, "Ações do momento" | — |
| 4 | Modelo único de programação e importação do ChurchManager | Pendente | — | Depende de §8 |
| 5.1 | Painel contextual, status, alertas | Feito (sim) | `/operador` | Ajustar no monitor real |
| 5.1 | Celulares: links de pregador e músico no painel novo | Feito (sim) | Aba Celulares e live | QR code: falta um gerador local (sem internet) |
| 5.3 | Acervo: buscar, ver letra e slides | Feito (sim) | `/conteudo` | Validar permissões do token |
| 5.3 | Busca de versículo e projeção | Feito (sim) | `ShowVerse` pela referência (padrão); pelo número com `formato: auto` | Validar os dois formatos no Holyrics da igreja |
| 5.3 | Lista do culto: montar, reorganizar, projetar | Feito (sim) | `ponte/lista_do_culto.py` | — |
| 5.3 | Mapa por texto ou PDF: partes, repetições, slides, revisão | Feito (sim) | `ponte/musicas.py` | Testar com mapas reais da banda |
| 5.3 | Duplicidade e comparação com o acervo | Feito (sim) | `parecidas`, `comparar` | — |
| 5.3 | Criar música | Parcial | `popup-createsong` (sem Plan), `CreateItem` (com Plan) | Validar o `popup-createsong` |
| 5.3 | Atualizar música e versão alternativa | Parcial | `EditItem` só com Plan; sem Plan, texto para colar | Holyrics Plan é decisão da igreja |
| 5.3 | Escrita direta no armazenamento do Holyrics | Bloqueado, por decisão | — | Termos de uso proíbem engenharia reversa e o formato não é documentado; ver `HOLYRICS-INTEGRACAO.md` |
| 5.3 | Imagens e PPTX/PDF convertidos em imagens | Feito (sim) | `ponte/midia.py` | Validar os conversores no PC real |
| 5.3 | Vídeos | Pendente | — | `PlayVideo` existe na API |
| 5.3 | Controle do pregador no painel novo | Feito (sim) | Link na aba Celulares; slides na aba Palavra | Validar com o celular real |
| 5.4 | OBS direto ou com prévia, aviso de áudio por cena | Feito (sim), em produção | — | Validar |
| 5.4 | Canal e chave corretos antes de transmitir | Feito (sim), em produção | — | Validar com o YouTube real |
| 5.4 | Título, miniatura, visibilidade e monetização no painel novo | Feito (sim) | Aba Celulares e live (pública pede confirmação) | Monetização continua manual no YouTube Studio |
| 5.5 | Cenas prontas, apagar com confirmação, sem estrobo | Feito (sim), em produção | — | Validar com a Lumikit |
| 5.5 | Ajustes por grupo (cor, intensidade, posição), salvar só explicitamente | Feito (sim) | `ponte/luz_ajustes.py` | Validar com a Lumikit |
| 5.5 | Movimento padrão | Feito (sim) | Botões de movimento no painel | — |
| 5.5 | Estúdio 2.5D: grupos, fachos, alvos | Parcial | `/templo` (prévia virtual) | Percursos e velocidade; aplicação real dos alvos exige calibração |
| 5.5 | Modo real explícito no editor | Pendente | — | Depende da calibração |
| 5.5 | Reinício sem apagar a luz | Feito (sim) | `ponte/luz_memoria.py` (último quadro, sem movimento, até 12 h) | Validar com o PC do som; ele roda versão antiga |
| 5.6 | Configurações pela Ponte, versões, restauração, sem reescrever o YAML | Feito (sim) | `/configuracoes` | Ampliar a lista de campos (cenas do OBS, momentos) |
| 5.6 | Histórico por culto com autoria | Feito (sim) | `/historico` | — |
| 5.6 | Atualização travada durante culto e gravação | Feito (sim), em produção | — | — |
| 6 | Computadores autorizados e pareamento offline | Feito (sim) | `ponte/acesso.py` | — |
| 6 | Perfis: supervisor, intervenção com prazo, acompanhamento | Feito (sim) | — | Confirmar com o responsável quem libera |
| 6 | Controle remoto pela web com autorização | Pendente | A web atual continua como era | Etapa 5: comandos com prazo e resultado |
| 6 | Rotas antigas sem autenticação: `/api/painel/acao` (painel `/`), `/aqui`, `/chegada` | Pendente | Risco antigo (contexto §9.3), confirmado na revisão de 29/11: um aparelho da rede sem parear apaga a luz pelo `/api/painel/acao` | Pôr o pareamento nessas rotas sem quebrar o painel antigo e os celulares dos voluntários |
| 7 | Modelo do templo: versionado, configurável, importar e exportar | Feito (sim) | `ponte/templo.py` | — |
| 7 | Modelo fiel às fotos e medidas | Bloqueado | Modelo provisório | Fotos, dimensões, posições, calibração |
| 7 | Calibração alvo → pan/tilt | Bloqueado | — | Medições na igreja |
| 8 | Culto local offline e importação por ID do ChurchManager | Pendente | — | Sem mudança de API no P0 |
| 10 | Volta atrás | Feito (sim) | Painéis antigos intactos, branches separadas | — |
| 11 | Simulador isolado (luz, web, cofre, estado) | Feito (sim) | `ponte/isolamento.py`, `_treino/` | — |
| 11 | Testes offline com executor | Feito (sim) | `rodar_testes_offline.py` (23 testes) | CI |
| 12 | Gravar sempre e continuidade da live | Pendente | Futuro | — |
| SL3000 | USB-DMX | Parcial | `ponte/dmx_usb.py` isolado | Protocolo não identificado; ver `LUZ-USB-DMX.md` |
| — | Teatro, PTZ, Blackmagic, mesa de som, VS | Fora do escopo | — | — |

## Próximos passos sugeridos

1. Validar esta branch na igreja, fora de culto: checklists de
   `PAINEL-DO-OPERADOR.md` e `HOLYRICS-INTEGRACAO.md`.
2. QR code para os links dos celulares (gerador local, sem internet).
3. Fotos e medidas do templo, modelo fiel e calibração.
4. Etapa 5: controle remoto pela web com prazo e resultado, e proteger
   `/aqui` e `/chegada`.

## Proteções de atualização (29/11/2026)

O atualizador dos PCs apagava arquivos que a versão nova não trazia. As
pastas de dados novas (`historico/`, `templo/`, `ajustes_versoes/`,
`_treino/`) estão fora da lista do projeto e nunca são apagadas nem contadas.
O estado que muda a toda hora e os aparelhos pareados não vão para o cofre.
