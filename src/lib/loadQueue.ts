/** v26 — fila global de cargas de dados (ver useDataEffect). Lógica pura, testável.
 *
 * 2026-12-17 (carrossel do Fluxo travava clicando): a fila é serial
 * (uma carga por vez na mesma conexão SQLite), mas carga PENDENTE com
 * chave é SUBSTITUÍDA pela mais nova da mesma chave — nunca roda.
 * Antes era FIFO puro: clicar várias vezes na seta enfileirava uma
 * carga completa por mês intermediário atrás da carga em andamento, e
 * a lista só destravava quando a fila inteira drenava. Agora o clique
 * só agenda; quem ainda não começou e já ficou obsoleto nem começa.
 * A carga EM ANDAMENTO abandona nos pontos `isCurrent()` da tela.
 */

interface QueuedLoad {
  key?: string;
  run: () => Promise<void>;
  resolve: () => void;
}

let running = false;
const pending: QueuedLoad[] = [];

function pump(): void {
  if (running) return;
  const next = pending.shift();
  if (!next) return;
  running = true;
  const done = () => {
    running = false;
    next.resolve();
    pump();
  };
  // Erro de uma carga nunca trava a fila nem vaza para quem enfileirou.
  next.run().then(done, done);
}

/**
 * Enfileira uma carga (uma por vez, SEM exceção).
 *
 * Não há timeout liberando a fila: liberar com a carga anterior ainda
 * rodando colocava DUAS cargas juntas na mesma conexão SQLite (um
 * contador de transação compartilhado — ver useDataEffect), uma dando
 * COMMIT na transação da outra e leituras esperando recálculo que
 * nunca terminava: a tela congelava e só reiniciar o app destravava.
 *
 * Com `key`, uma carga pendente da mesma chave é descartada (a promessa
 * dela resolve na hora) e só a última pedida roda — navegação rápida
 * (seta do carrossel) vira UMA carga, a do destino final.
 */
export function enqueueLoad(run: () => Promise<void>, key?: string): Promise<void> {
  return new Promise<void>((resolve) => {
    if (key) {
      for (let i = pending.length - 1; i >= 0; i--) {
        if (pending[i].key === key) {
          const [obsoleta] = pending.splice(i, 1);
          obsoleta.resolve();
        }
      }
    }
    pending.push({ key, run, resolve });
    pump();
  });
}
