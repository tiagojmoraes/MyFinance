# Próxima APK — pendências nativas

Mudança nativa não vai por EAS Update: só entra quando sair APK nova.
Os itens abaixo foram **feitos na árvore em 2027-01-01** (Tiago autorizou
a APK); falta a APK sair e a conferência no aparelho, instalando por cima
da APK atual, nunca desinstalando.

## Entrou

- **react-native-keyboard-controller 1.25.1** (compatível com RN 0.88.1 /
  reanimated 4.7.1; sem plugin de configuração, entra pelo autolinking).
  Provider na raiz (`app/_layout.tsx`) e folha de Novo lançamento
  (`app/lancamento.tsx`) subindo junto com o teclado, sem pulo: o Salvar
  e a área do formulário acompanham o teclado quadro a quadro, visual
  com o teclado fechado igual ao de antes. O Android só sai do
  `softwareKeyboardLayoutMode: "pan"` para "resize" com a tela de
  lançamento em foco; as outras telas não mudam.
  **Import protegido** (`src/components/teclado-folha.tsx`): o EAS Update
  deste mesmo commit cai na APK antiga, que não tem o módulo nativo.
  O código confere se o nativo existe antes do `require` (ainda em
  try/catch); sem ele, provider e folha viram o comportamento atual.
  Por isso o `runtimeVersion` **não sobe neste ciclo** — subir impediria
  o update de chegar em quem ainda está na APK antiga.

## Saiu (morto catalogado, removido em 2027-01-01)

- **Módulo `modules/google-drive-auth`** — pasta removida; não entra mais
  no autolinking. Nenhuma referência em `app/`, `src/` ou `package.json`.
- **`expo-print`**, **`expo-web-browser`** e **`expo-sqlite`** —
  dependências removidas do `package.json`/lock e plugins removidos do
  `app.json`. O driver real segue sendo o op-sqlite e o caminho do banco
  (`files/SQLite/myfinance.db`) **não mudou**.
- **Permissão `RECORD_AUDIO`** — fora do `app.json` e do
  `AndroidManifest.xml`. Atenção: o plugin do expo-camera recolocava a
  permissão no prebuild (padrão dele); ficou `recordAudioAndroid: false`
  no `app.json` para ela não voltar. Conferido na config resolvida
  (`expo config`): só CAMERA e as de armazenamento/biometria.
- **`splash-icon` solto** — não existia arquivo nem referência no repo
  (`assets/splash.png` é o usado); nada a remover.

## Conferidos e mantidos (2027-01-01)

- **`expo-linking`** — sem import direto, mas é dependência do
  expo-router (scheme `myfinance`); tirar a direta não tira o nativo.
- **`expo-asset`** — sem import direto, mas tem plugin no `app.json` e é
  dependência do pacote `expo`; na dúvida, mantém.
- **`expo-dev-client`** — sem uso direto e sem perfil de development
  client, mas o expo-updates depende dele (dev-launcher/dev-menu seguem
  no autolinking como transitivos); tirar a direta não tira o nativo.

## Ao fechar a APK

- Conferir no aparelho: abrir/fechar o teclado na folha de Novo
  lançamento (Salvar colado no teclado, sem pulo, campo focado visível),
  voltar para outra tela e confirmar que o teclado lá segue como antes.
- Conferir o update na APK antiga **antes** de trocar pela nova: o app
  abre e a folha se comporta como hoje (fallback do import protegido).
- Conferir que o banco abre igual (caminho herdado intacto) e que a
  câmera da NFC-e pede só a permissão de câmera.
- Rodar os fluxos de `.maestro/` no aparelho/emulador com a APK nova.
