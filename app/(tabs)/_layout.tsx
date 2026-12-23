/**
 * Abas principais (Início · Fluxo · Cadastro · Ajustes) MONTADAS.
 *
 * Antes eram rotas de Stack trocadas com replace: sair do Fluxo destruía
 * a tela inteira e voltar remontava + recarregava tudo, mesmo sem dado
 * mudar — era a trava da bolinha rumo ao Fluxo e o custo de renderizar
 * a mesma tela toda hora (Tiago, 2026-12-22). Agora é navegador de abas
 * de verdade: as 4 nascem montadas (lazy desligado, pré-carregam atrás
 * da capivara da abertura), fora de foco ficam congeladas e voltar é só
 * mostrar o que já existe. Atualizar continua garantido: gravação dá
 * bump (dataVersion) e o useDataEffect recarrega ao ganhar foco; virada
 * de dia também recarrega (ver useDataEffect). Sem mudança, zero carga.
 *
 * O rodapé visual continua o nosso (Footer, fora daqui, no layout raiz);
 * a barra do navegador fica escondida. Telas internas (lançamento,
 * fatura, NFC-e...) seguem no Stack raiz, por cima das abas.
 */

import { Tabs } from 'expo-router';

export default function TabsLayout() {
  return (
    <Tabs
      // Voltar do Android não passeia pelas abas (como era com replace):
      // na aba, voltar sai do app; tela interna volta para a aba.
      backBehavior="none"
      screenOptions={{
        headerShown: false,
        // As 4 montadas desde a abertura: trocar de aba nunca monta tela.
        lazy: false,
        // Fora de foco congela (não redesenha por baixo); ao voltar,
        // descongela já pintada.
        freezeOnBlur: true,
        sceneStyle: { backgroundColor: '#f3f5f8' },
      }}
      tabBar={() => null}
    >
      <Tabs.Screen name="index" />
      <Tabs.Screen name="fluxo" />
      <Tabs.Screen name="cadastro" />
      <Tabs.Screen name="ajustes" />
    </Tabs>
  );
}
