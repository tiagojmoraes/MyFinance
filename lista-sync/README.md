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

## Backup cifrado automático (2027-01-01, Grupo 6)

Mesmo Worker, mesmo KV `LISTAS`, rota nova `/api/backup/<id>` — sem
namespace novo, sem credencial nova, sem custo. O app cifra o banco
no aparelho com a senha do usuário (XChaCha20-Poly1305 + scrypt, ver
`src/services/EncryptedBackupService.ts`) e sobe só o pacote fechado;
a senha nunca chega ao servidor. Endereço da gaveta e token de
autenticação derivam da senha, então restaurar em aparelho novo pede
só a senha. Sem validade de 3 dias: a cópia fica até ser substituída
(a anterior fica como geração anterior) ou apagada pelo app.
Tamanho: banco de ~3 MB vira ~4 MB em base64, bem abaixo dos
25 MiB por valor do KV (plano gratuito: 1 GB, 1.000 escritas/dia —
o backup diário usa 2–3).

**Deploy pendente (login do Tiago):** o código novo ainda não está no
ar. É o mesmo passo 3 acima — colar `src/index.js` inteiro no Worker
`lista` e **Deploy**; o binding `LISTAS` que já existe serve para as
duas coisas, nada mais muda. Enquanto não deployar, a lista segue
como está e o backup automático não sobe.

## Transição do link curto (2026-12-27)

O Worker antigo `myfinance-lista` fica ligado até os links já
mandados expirarem (3 dias); depois pode apagar. O novo `lista`
aceita o link curto `/#<segredo>` e também o formato antigo
`/l/<id>#<chave>`. Domínio próprio não foi autorizado: tudo grátis,
sem cartão.
