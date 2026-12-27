# Lista sincronizada — Worker `myfinance-lista`

Link secreto da lista de compras: o app sobe a página criptografada
(AES-256-GCM, chave só no fragmento do link), quem abre marca/ajusta
e o andamento salva em silêncio aqui. Validade de 3 dias: passou disso, quem clicar vê "Lista expirada" e pede uma lista nova. Plano
gratuito, sem cartão, Worker separado do dos bancos.

## Deploy (uma vez, login do Tiago na Cloudflare)

Sem login nesta máquina, o deploy é pelo painel, um passo por vez:

1. Cloudflare → **Workers & Pages** → **Create** → **Create Worker**
2. Nome: `myfinance-lista` → **Deploy** (cria o endereço
   `myfinance-lista.tiagoj-moraes.workers.dev`, o mesmo que o app usa)
3. **Edit code**: apaga o conteúdo e cola `src/index.js` inteiro → **Deploy**
4. No Worker → **Settings** → **Bindings** → **Add** → **KV namespace**:
   nome da variável `LISTAS`, criar um namespace novo (ex.: `myfinance-lista`)
   → **Deploy**

Pronto: o Exportar do app passa a gerar o link. Sem isso, o app cai
para o arquivo HTML de reserva e avisa na tela.
