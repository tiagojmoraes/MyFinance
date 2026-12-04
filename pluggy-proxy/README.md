# pluggy-proxy — mini-servidor gratuito (Cloudflare Workers)

Guarda a chave da Pluggy fora do app: o `CLIENT_SECRET` nunca sai deste
Worker. O app só recebe a `apiKey` (válida 2h) e o `connect token` (30 min).

## 1. Antes, no navegador (conta do Tiago)

1. Crie a conta em https://meu.pluggy.ai e conecte os bancos (Inter, Itaú,
   Nubank — até 5 conexões grátis). Cada banco pede aprovação no app do
   próprio banco (Open Finance).
2. Crie a conta em https://dashboard.pluggy.ai com o **mesmo e-mail**.
3. Em **Customização → Conectores**, ative o conector **MeuPluggy**.
4. Em **Aplicações**, crie um aplicativo e anote o `CLIENT_ID`. O
   `CLIENT_SECRET` aparece só uma vez — guarde-o num lugar seguro.
5. Em **Aplicações → seu aplicativo → Demo → Conectar Conta**, escolha
   **MeuPluggy** (não o banco, não o Sandbox) e entre com a conta do
   Meu Pluggy. Cada banco vira um **item**: clique nele em **Itens
   Conectados** e copie o `itemId` de cada um (são 3: Inter, Itaú, Nubank).

O Meu Pluggy atualiza cada banco 1× por dia; a autorização dura 1 ano.

## 2. Deploy do Worker (grátis)

Pré-requisito: conta na Cloudflare (grátis) e Node instalado.

```bash
cd pluggy-proxy
npx wrangler login
npx wrangler secret put PLUGGY_CLIENT_ID
npx wrangler secret put PLUGGY_CLIENT_SECRET
npx wrangler secret put PROXY_KEY        # uma senha que você inventa
npx wrangler deploy
```

Anote a URL que o deploy mostrar (ex.:
`https://myfinance-pluggy-proxy.<seu-subdominio>.workers.dev`).

Teste no navegador: `https://<sua-url>/health` deve responder `{"ok":true}`.
Sem o cabeçalho `X-Pluggy-Proxy-Key`, `POST /auth` responde 401 — é o
esperado.

## 3. No app

Em **Ajustes → Bancos (Open Finance)**, preencha a URL do Worker, a senha
(`PROXY_KEY`) e os `itemId`s separados por vírgula, salve e toque em
**Testar conexão**. Se as contas aparecerem, ligue cada conta da Pluggy à
conta/cartão do MyFinance.

## Limites do caminho gratuito

- Até 5 conexões no Meu Pluggy, sem SLA; sem Pix, categorização ou
  identidade da Pluggy (a categorização é a do próprio MyFinance).
- Os itens do MeuPluggy não aceitam atualização manual pela API — a
  sincronização acontece 1× por dia no lado do Meu Pluggy.
- Os 15 dias de trial do Dashboard não afetam a leitura dos seus dados
  pelo conector MeuPluggy, que segue gratuita (guia oficial de uso pessoal
  da Pluggy).
