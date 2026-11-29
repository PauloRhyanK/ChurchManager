# SL3000 (USB-DMX): subetapa isolada

A Lumikit por Art-Net continua sendo a luz do culto. A SL3000 só entra depois
de validada, **fora de culto**, com volta garantida.

## O que existe

[`ponte/dmx_usb.py`](../pc/ponte/dmx_usb.py) é um adaptador com a mesma
interface dos outros drivers de luz. Ele só liga com duas linhas explícitas
no `config.yaml`:

```yaml
luzes:
  driver: usb_dmx
  teste_usb_dmx: true      # trava: sem isto a Ponte recusa o driver
  protocolo: arquivo       # arquivo (ensaio) | enttec_pro (candidato)
  arquivo: C:\Ponte\quadro-teste.json
  # porta: COM3            # para enttec_pro (precisa do pyserial)
```

- `arquivo`: grava o quadro num arquivo, sem falar com hardware. Serve para
  ensaiar a troca de driver.
- `enttec_pro`: protocolo da Enttec DMX USB Pro (label 6), comum em clones
  FTDI. **Não se sabe se a SL3000 usa este protocolo.**

## O protocolo da SL3000 não foi identificado

Não há documentação pública. A família Nicolaudie/Sunlite usa um protocolo
USB próprio, e o OLA tem uma implementação dele (SIUDI). Essa família exige o
quadro inteiro reenviado o tempo todo, senão entra em espera. O adaptador já
reenvia sozinho.

## Passos na igreja (fora de culto)

1. Instalar a SL3000 **num PC que não seja o do culto** e anotar, no
   Gerenciador de Dispositivos, o nome, o VID/PID e o driver.
2. Se aparecer como porta COM com chip FTDI, testar `protocolo: enttec_pro`
   com um refletor seguro (sem estrobo, frente do palco fora de movimento).
3. Se for Nicolaudie/Sunlite (VID 0x6244), não usar `enttec_pro`: o próximo
   passo é implementar o protocolo a partir do OLA (SIUDI) ou usar o
   software do fabricante recebendo Art-Net, se ele aceitar.
4. Validar:
   - perda e volta do cabo USB;
   - reinício da Ponte, que não pode apagar o palco;
   - tempo de resposta.
5. **Voltar:** `luzes.driver` de volta para `agente`/`artnet`, remover
   `teste_usb_dmx` e reabrir a Ponte. A Lumikit não é tocada em nenhum passo.
