# Lista sincronizada — Worker `lista`

Link secreto da lista de compras: o app sobe a página criptografada
(AES-256-GCM, chave só no fragmento do link), quem abre marca/ajusta
e o andamento salva em silêncio aqui. Validade de 3 dias: passou disso, quem clicar vê "Lista expirada" e pede uma lista nova. Plano
gratuito, sem cartão, Worker separado do dos bancos.

## Deploy (uma vez, login do Tiago na Cloudflare)

Sem login nesta máquina, o deploy é pelo painel, um passo por vez:

1. Cloudflare → **Workers & Pages** → **Create** → **Create Worker**
2. Nome: `lista` → **Deploy** (cria o endereço curto
   `lista.tiagoj-moraes.workers.dev`, o mesmo que o app usa)
3. **Edit code**: apaga o conteúdo e cola `src/index.js` inteiro → **Deploy**
4. No Worker → **Settings** → **Bindings** → **Add** → **KV namespace**:
   nome da variável `LISTAS`, criar um namespace novo (ex.: `lista`)
   → **Deploy**

Pronto: o Exportar do app passa a gerar o link. Sem isso, o app cai
para o arquivo HTML de reserva e avisa na tela.

## Transição do link curto (2026-12-27)

O Worker antigo `myfinance-lista` fica ligado até os links já
mandados expirarem (3 dias); depois pode apagar. O novo `lista`
aceita o link curto `/#<segredo>` e também o formato antigo
`/l/<id>#<chave>`. Domínio próprio não foi autorizado: tudo grátis,
sem cartão.
