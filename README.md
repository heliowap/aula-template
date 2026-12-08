# aula-template

Apresentação em HTML com votação ao vivo: a plateia vota pelo celular, lendo o QR code do slide, e as barras do slide se atualizam em tempo real. Foi usada na aula "Acupuntura e Neuromodulação" (CMBA 2026) e serve de base para outras aulas.

- `public/index.html`: os slides, um arquivo só, sem dependências externas. As setas do teclado navegam.
- `public/v.html`: a página de votação aberta pelo QR code.
- `public/polls.json`: as perguntas e opções de cada votação. Uma pergunta com `"type": "rating"` vira uma nota de 1 a 5.
- `server.mjs`: servidor Node sem dependências. Guarda votos e perguntas da plateia em `data/state.json` e transmite os resultados por Server-Sent Events.

## Configurar

1. Crie o `.env` a partir de `.env.example` e troque `PRESENTER_KEY` por uma chave longa.
2. Aponte o domínio e regenere os QR codes:

   ```sh
   uvx --with segno python scripts/set-domain.py aula.seudominio.com.br
   ```

3. Edite os slides em `public/index.html` e as votações em `public/polls.json`. Os ids das votações (`p1`, `p2`…) aparecem no atributo `data-poll` de cada slide.

## Publicar

Em um servidor Ubuntu com o domínio apontando para ele e as portas 80 e 443 livres:

```sh
./setup.sh
```

O script baixa o Node 22 e o Caddy para dentro da pasta, confere os checksums e cria os serviços `aula` e `aula-caddy` no systemd. O Caddy emite o certificado HTTPS sozinho.

Para testar no próprio computador: `PRESENTER_KEY=teste node server.mjs` e abra <http://127.0.0.1:8787/?chave=teste>.

## Apresentar

- Abra `https://aula.seudominio.com.br/?chave=SUA_CHAVE`. Com a chave, o slide abre a votação ao entrar e fecha ao sair.
- Sem a chave, a página mostra só os slides e os resultados.
- Perguntas da plateia: `GET /api/questions?key=SUA_CHAVE`. Resultados: `GET /api/results?key=SUA_CHAVE`.
- Para zerar votos e perguntas: `POST /api/reset` com `{"key": "SUA_CHAVE"}`.
