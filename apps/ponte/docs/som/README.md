# Estúdio de som (`/som`)

Painel de som próprio da Ponte, no PC do som. Faz uma **mixagem digital da
transmissão** a partir dos 32 canais da X32 (USB), manda o estéreo ao OBS
(SRT), **observa** a mesa física sem mexer nela, automatiza o simples
(vídeo do Holyrics → Aux), dá ritmo à luz pelo motor que já existe, sugere
ajustes e guarda a **linha do tempo** de tudo que observou.

Não substitui a mesa, não muda o som do salão sem permissão e não entra no
ChurchManager, no painel do operador ou no painel de transmissão.

| Documento | Para quem |
|---|---|
| [INSTALAR.md](INSTALAR.md) | quem instala no PC do som |
| [HOMOLOGACAO.md](HOMOLOGACAO.md) | técnico do som e quem libera cada função (gates G0–G7, runbook, rollback) |
| [ARQUITETURA.md](ARQUITETURA.md) | quem mexe no código (inventário, diagrama, matriz requisito → teste) |
| [CONTRATOS.md](CONTRATOS.md) | contrato entre módulos e da API `/api/som` |
| [STATUS-EXECUCAO.md](STATUS-EXECUCAO.md) | o que está feito, testado e pendente |

## Para quem opera

A tela é enxuta: ícones à esquerda (passe o mouse para ver o nome), pontos de
estado no topo (passe o mouse para o detalhe) e um ⓘ onde há explicação.

- **Selo amarelo SIMULAÇÃO / azul ENSAIO / vermelho AO VIVO** — o modo atual.
- **TX** (azul) é a transmissão: o mix digital. **SALÃO** (âmbar, cadeado) é a
  mesa física. Tudo que mexe no salão tem borda tracejada âmbar e pede confirmação.
- **Operacional**: grupos, master, presets e o botão **Assumir** (pausa
  automações e assistente na hora).
- **Estúdio**: bancos de 8 canais; medidor da esquerda = entrada, da direita =
  saída para a transmissão. Mutar/solo aqui não mexe na X32.
- **X32 do salão**: o que a mesa está fazendo. Mudança feita na mesa aparece
  como "origem indeterminada" — a Ponte não adivinha quem mexeu.
- **Linha do tempo**: tudo com hora, música, parte e slide. Faixa vermelha
  listrada = período sem dados (lacuna).

Se algo der errado: **Assumir**, ou desligar a função em **Segurança e flags**.
Desligar `som.ativo` no `config.yaml` tira o estúdio sem afetar o resto da Ponte.

## Protótipo

`/som?prototipo=1` abre a mesma tela com dados sintéticos e o painel das
jornadas J01–J09 (um passo por clique). Nada ali fala com equipamento.
