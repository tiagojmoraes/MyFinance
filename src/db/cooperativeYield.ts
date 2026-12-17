/**
 * Respiro cooperativo da thread JS (2026-12-17, vídeo do Tiago:
 * buffer melhorou, mas em abr/2027 a seta não respondia por ~14 s).
 *
 * Causa provada por simulação: o driver do aparelho é SÍNCRONO
 * (executeSync, JSI) e os serviços são async/await — a carga inteira
 * do Fluxo vira UMA cadeia de microtasks que nunca cede a thread.
 * Toque, timer e render são macrotasks: ficam na fila até a cadeia
 * acabar. Cargas de meses seguidos emendadas = seta morta por
 * segundos, mesmo com buffer/coalescing certos. Na simulação com
 * 2–5 ms por consulta, o atraso do "toque" foi a carga inteira
 * (2,0–5,1 s sem um único respiro).
 *
 * A correção é ceder a thread a cada N consultas: o custo é um
 * setTimeout(0) a cada N idas ao banco (desprezível) e o ganho é
 * um teto para o tempo sem responder ao toque — N × custo da
 * consulta, em vez da carga inteira. Quem serializa as cargas
 * continua sendo a fila global (loadQueue); o respiro só deixa o
 * toque/render entrarem no meio, não roda outra carga junto.
 */

const QUERIES_PER_YIELD = 12;

let sinceYield = 0;

/** Chamar antes de cada consulta síncrona; cede a thread a cada N. */
export async function cooperativeYield(): Promise<void> {
  sinceYield += 1;
  if (sinceYield < QUERIES_PER_YIELD) return;
  sinceYield = 0;
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}
