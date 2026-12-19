# Prova Kotlin — Fluxo real (etapa 1)

Prova autorizada pelo Tiago: a tela **Fluxo** em Kotlin nativo (Jetpack Compose),
agora com os meses reais de uma cópia do backup, para comparar com o app atual
no dedo antes de qualquer decisão de migração.

- Branch separada `prova-kotlin-fluxo`; a `main`, o app atual e o banco real
  não são tocados.
- Pacote diferente (`com.tiago.myfinance.provakotlin`): instala **ao lado** do
  MyFinance, sem sobrescrever.
- **Nenhum dado real embutido no APK.** Ao abrir, a prova pede para escolher
  uma cópia do backup exportada pelo MyFinance. O arquivo é copiado para o
  armazenamento interno da prova e aberto **somente leitura**.
- Fixas, parcelas, ciclos anuais, poupança, transitória e livro mensal são
  projetados **em memória**, sem gravar na cópia importada. Swipe e botões
  avisam que é prova somente leitura e voltam com mola.
- Previsto/Efetivado, orçamento, consolidado, fatura e Resumo seguem as
  mesmas contas do app atual. A prova numérica fora da tela, contra o backup
  de 2026-12-18 com “hoje” em 2026-12-19, bateu dezembro, janeiro e os meses
  futuros de referência.
- Carrossel sincronizado com o mês exibido: setas, toque e arrastar mudam o
  mesmo estado; segurar o centro por 1,2s vira ano, tocar num ano vai para
  janeiro e dois toques voltam ao mês de hoje. Rodapé respeita a barra do
  Android.

## Compilar

Requer JDK 17 e Android SDK (platform 35, build-tools 35).

```bash
cd prova-kotlin
./gradlew assembleDebug
# APK em app/build/outputs/apk/debug/app-debug.apk
```
