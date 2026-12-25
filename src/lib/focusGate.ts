/** Porta de prazo do foco da Visão Geral (otimização rodada 6, 2026-12-25).
 *
 * Voltar para a Visão Geral refazia, a cada foco e fora da fila de cargas:
 * leitura de categorias + conferência da revisão + ingestão das
 * notificações capturadas uma a uma + contagem da bolinha. Agora o foco
 * respeita o mesmo prazo de 5 min da sincronização: dentro do prazo, sem
 * escrita e no mesmo dia, voltar é zero trabalho (a bolinha de mensagens
 * pode atrasar até o prazo — decisão do plano autorizado).
 *
 * Número velho nunca depois de escrita: qualquer gravação (dataVersion
 * muda) ou virada de dia fura o prazo na hora, mesmo dentro dos 5 min.
 *
 * Lógica pura para a prova contar focos que trabalham × focos quietos. */

export const FOCUS_TTL_MS = 5 * 60 * 1000;

export interface FocusGate {
  /**
   * Tenta adquirir o trabalho de foco. `true` = pode trabalhar (e já fica
   * carimbado, para focos simultâneos coalescerem); `false` = dentro do
   * prazo, sem escrita e mesmo dia: fica quieto.
   */
  tryAcquire: (now: number, dataVersion: number, day: string) => boolean;
  /** Trabalho falhou: solta o carimbo para o próximo foco tentar de novo
   *  (só se o carimbo ainda for o desta tentativa). */
  release: (now: number, dataVersion: number, day: string) => void;
}

export function createFocusGate(ttlMs: number = FOCUS_TTL_MS): FocusGate {
  let stamp: { at: number; dataVersion: number; day: string } | null = null;
  return {
    tryAcquire(now, dataVersion, day) {
      if (
        stamp != null &&
        stamp.dataVersion === dataVersion &&
        stamp.day === day &&
        now >= stamp.at &&
        now - stamp.at < ttlMs
      ) {
        return false;
      }
      stamp = { at: now, dataVersion, day };
      return true;
    },
    release(now, dataVersion, day) {
      if (stamp != null && stamp.at === now && stamp.dataVersion === dataVersion && stamp.day === day) {
        stamp = null;
      }
    },
  };
}
