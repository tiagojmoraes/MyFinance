/**
 * Sinal mínimo "a tela pintou" para sincronizar animação do rodapé com
 * a montagem da tela pesada (Fluxo): a bolinha do indicador só viaja
 * DEPOIS que o Fluxo carregou e pintou — viajar durante a montagem
 * fazia o movimento travar no meio. Sem estado, sem redesenho: um
 * carimbo de tempo e quem estiver esperando é avisado uma vez.
 */

let fluxoPaintedAt = 0;
const waiters = new Set<() => void>();

/** O Fluxo chama depois que a página pintou (commit + quadro na tela). */
export function signalFluxoPainted(): void {
  fluxoPaintedAt = Date.now();
  if (waiters.size === 0) return;
  const pending = [...waiters];
  waiters.clear();
  for (const cb of pending) cb();
}

/**
 * Espera o próximo "Fluxo pintou" a partir de `since` (o toque). Se ele
 * já pintou depois do toque, resolve na hora. Devolve o cancelamento.
 */
export function onFluxoPainted(since: number, cb: () => void): () => void {
  if (fluxoPaintedAt >= since) {
    cb();
    return () => {};
  }
  waiters.add(cb);
  return () => {
    waiters.delete(cb);
  };
}
