# Buscador público de células

Sem JWT. Prefixo global `/api`. Limite de requisições do tipo público (sem `links`/`platform`).
Quem consome (o site, em outro repositório) declara o que usa; o painel só fornece.

## Rotas

| Método | Rota | O que faz |
|---|---|---|
| GET | `/api/public/tenants/:slug/cells` | Lista as células públicas |
| GET | `/api/public/tenants/:slug/cells/:id` | Uma célula pública (404 se não for pública/ativa) |

Filtros da lista (query, todos opcionais): `q` (nome, bairro ou cidade), `weekday` (0 domingo … 6 sábado),
`city`, `district`, `online` (`true`/`false`).

## Resposta (`{ items: Cell[] }` na lista, `Cell` no detalhe)

```json
{
  "id": "uuid", "name": "Célula Vida", "kind": "MIXED", "kindLabel": "Mista",
  "description": "texto ou null",
  "weekday": 3, "weekdayLabel": "Quarta", "startsAt": "19:30", "endsAt": "21:00",
  "frequency": "WEEKLY", "frequencyLabel": "Toda semana",
  "isOnline": false, "district": "Centro", "city": "São Paulo", "state": "SP",
  "latitude": -23.55, "longitude": -46.63,
  "contact": { "name": "Carla Dias", "phone": "...", "phoneIsWhatsapp": true }
}
```

## Privacidade

- Só células `ACTIVE` com `isPublic = true`. Nada mais sai.
- Endereço completo, complemento, link online e participantes **nunca** são expostos.
- `latitude`/`longitude` são arredondadas a 2 casas (~1 km); em células online vêm `null`, assim como bairro/cidade/estado.
- `contact` é `null` por padrão. Só aparece quando a célula marca "mostrar contato do líder" (`publicLeaderContact`) e existe um líder; traz o telefone cadastrado do líder (não há telefone pessoal padrão).
- Tenant resolvido pelo `slug`; slug inexistente → 404.
- Cache do site: não há revalidação automática (o site fica em outro repositório); vale o cache dele.
