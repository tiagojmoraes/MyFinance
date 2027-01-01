# Maestro — gestos críticos do MyFinance

Fluxos de UI (Maestro) dos gestos que já quebraram no dedo: swipe que
efetiva no Fluxo, Resumo que recolhe, baralho de cartões e troca de mês
mantendo o módulo Programação. Ferramenta de desenvolvimento: nada aqui
entra no app nem pede dependência nova.

O app não usa `testID`; os seletores são texto visível e
`accessibilityLabel` reais das telas (cada fluxo cita o arquivo de onde
o seletor saiu). Se um texto/label mudar, o fluxo quebra — é o alarme
funcionando, não defeito do fluxo. Para inspecionar o que a tela expõe:
`maestro hierarchy`.

## Pré-requisitos

- Maestro instalado (precisa de Java 17+ na máquina):
  - macOS/Linux: `curl -Ls "https://get.maestro.mobile.dev" | bash`
  - ou `brew install maestro` (macOS)
  - conferir: `maestro --version`
- Emulador Android rodando **ou** celular conectado por USB (depuração
  USB ligada), com a APK do MyFinance instalada
  (`com.zai.myfinancepantry`). Maestro não instala o app: instale a APK
  antes, do jeito de sempre.
- Bloqueio por digital desligado no app (Ajustes > Preferências >
  Segurança > "Pedir digital para entrar") ou emulador sem digital
  cadastrada — o Maestro não passa pela digital.

## Como rodar

Da raiz do repositório:

```sh
# Só os fluxos que não alteram dado:
maestro test --exclude-tags=altera-dados .maestro/

# Um fluxo só:
maestro test .maestro/fluxo-resumo-recolhe.yaml

# Swipe que efetiva (ALTERA DADO de verdade — ver cabeçalho do fluxo):
maestro test -e LANCAMENTO="descrição do lançamento" .maestro/fluxo-swipe-efetiva.yaml
```

Cada fluxo lista as pré-condições no cabeçalho (ex.: 2+ cartões para o
baralho, 2+ módulos do Resumo, lançamento não efetivado para o swipe).
Screenshots de cada fluxo caem na pasta de onde o comando rodou.

## Limite conhecido

Estes fluxos **ainda não rodaram** em emulador/aparelho: a máquina onde
foram escritos não tem emulador Android, `adb`, Java nem Maestro. O que
foi provado na escrita: YAML válido e cada seletor conferido no código
da tela. A primeira rodada de verdade é no aparelho/emulador de quem
for usar — se um passo falhar por tempo (o Resumo recolhe sozinho em
~2,5s parado), rode de novo antes de concluir regressão.
