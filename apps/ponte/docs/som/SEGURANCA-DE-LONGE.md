# Segurança do controle de longe do som

O que pode dar errado quando o som da igreja é comandado pela URL oficial, e o
que segura. Testes: `pc/_testar_som_seguranca_remota.py` e
`pc/_testar_som_remoto.py`. Contrato: [CONTRATOS.md](CONTRATOS.md) seções 9.4 e 10.

## Desenho

- A igreja liga para a VPS; nenhuma porta aberta, nenhum OSC na internet,
  nenhum áudio sai da igreja.
- A VPS só guarda o pedido. Quem decide é o PC do som, que confere tudo de novo.
- Duas chaves para comandar: senha da equipe **e** aparelho pareado com código
  gerado no PC. Mais a flag `controle_longe`, desligada de fábrica, que só
  muda no próprio PC do som.
- O que se pede de longe é só "rodar a ação de mesa X". A ação já foi salva e
  validada no PC, e cada passo passa pela guarda da X32 (allowlist, leitura
  antes e depois, prioridade humana). Cena, roteamento, ganho, nomes e links
  são proibidos no código.

## Ameaças e proteções

| Ameaça | Proteção | Teste |
|---|---|---|
| Alguém sem senha da equipe | porteiro da web (401) | sim |
| Outro site faz o navegador logado pedir (CSRF) | cabeçalho `X-Ponte-Operador: 1` + cookie SameSite=Strict | sim |
| Adivinhar o código de pareamento | 8 letras, uso único, 10 min; 5 erros travam o endereço por 1 min | sim |
| Aparelho não pareado (cookie inventado) | web e PC conferem o SHA-256 do segredo | sim |
| Pedido gravado e repetido (replay) | `id_pedido` só roda uma vez; validade de ±45 s; fila da web descarta >60 s | sim |
| Pedido velho chegando depois que a internet volta | validade de ±45 s no PC | sim |
| Perfil que só acompanha tenta comandar | perfil vem do PC; acompanhar nunca, supervisor só com intervenção liberada | sim |
| Controle esquecido ligado | flag desligada de fábrica, só no PC; cada pedido no RT01 com aparelho | sim |
| Mexer em cena, roteamento ou ganho de longe | a web só aceita id de ação; ação com isso não é salva; guarda nega | sim |
| Forjar autor no repasse entre PCs | autor só vale com a chave certa; chave errada ⇒ 403, sem cair para outra autenticação | sim |
| Ligar a flag pelo repasse | governança (`SO_LOCAL`) só no próprio PC, mesmo com chave | sim |
| VPS comprometida | ela vê só resumos e nomes; pode pedir ações já salvas a aparelhos que já tem o cookie, dentro da janela de validade e com a flag ligada. Não muda a allowlist, não cria ações, não ouve áudio | parcial (desenho) |
| Celular pareado perdido | "esquecer" no PC revoga na hora; o aparelho também pode se esquecer | sim |
| Operador na mesa e pedido de longe ao mesmo tempo | prioridade humana: mexeu na mesa, a Ponte para naquele parâmetro | sim (`_testar_som_acoes.py`) |

## O que resta

- A chave do repasse (`som.chave_repasse`) fica em texto no `config.yaml` dos
  dois PCs. Quem tem acesso ao PC da igreja tem a chave.
- O cookie do aparelho vale 180 dias. Revogar é no PC (esquecer).
- Uma VPS comprometida consegue repetir pedidos dentro de 45 s com o cookie
  de um aparelho que passou por ela. Por isso a flag fica desligada fora de
  quando alguém precisa de verdade.
- Nada disso foi homologado na mesa real: o gate G3 continua presencial, com
  o técnico.
