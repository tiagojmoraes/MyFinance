# Prova Kotlin — Fluxo

Prova pequena autorizada pelo Tiago em 2026-12-19: a tela **Fluxo** em Kotlin nativo
(Jetpack Compose), para sentir fluidez/movimento no dedo antes de qualquer decisão
de troca de tecnologia.

- Branch separada `prova-kotlin-fluxo`; a `main` e o app atual não são tocados.
- Pacote diferente (`com.tiago.myfinance.provakotlin`): instala **ao lado** do
  MyFinance, sem sobrescrever e sem tocar no banco real.
- Dados de exemplo tirados do print de 18/12/2026 (dez/2026 e jan/2027).
  Nada lê nem grava dados reais; swipe "Pagar/Receber" e "Excluir" são só desenho.
- O que dá para sentir: carrossel de mês, Resumo do mês recolhendo com a rolagem
  e abrindo no toque (arrastar de lado troca Orçamento/Programação/Poupança),
  cards perto das bordas, selos alinhados com o último número, swipe com mola,
  grupo expandindo (Salário Líquido, 13º), selo de parcela com barrinha.

## Compilar

Requer JDK 17 e Android SDK (platform 35, build-tools 35).

```bash
cd prova-kotlin
./gradlew assembleDebug
# APK em app/build/outputs/apk/debug/app-debug.apk
```
