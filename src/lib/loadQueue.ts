/** v26 — fila global de cargas de dados (ver useDataEffect). Lógica pura, testável. */

let loadQueue: Promise<void> = Promise.resolve();

/**
 * Enfileira uma carga (uma por vez, SEM exceção).
 *
 * Não há timeout liberando a fila: liberar com a carga anterior ainda
 * rodando colocava DUAS cargas juntas na mesma conexão SQLite (um
 * contador de transação compartilhado — ver useDataEffect), uma dando
 * COMMIT na transação da outra e leituras esperando recálculo que
 * nunca terminava: a tela congelava e só reiniciar o app destravava
 * (clicar várias vezes na seta do Fluxo, 2026-12-17 — cada carga
 * pesada passava dos 20 s do timeout antigo e a seguinte entrava por
 * cima). Carga substituída abandona nos pontos de checagem
 * `isCurrent()` e libera a fila rápido; a última pedida é a que pinta.
 */
export function enqueueLoad(run: () => Promise<void>): Promise<void> {
  const task = () =>
    run().then(
      () => undefined,
      () => undefined
    );
  loadQueue = loadQueue.then(task, task);
  return loadQueue;
}
