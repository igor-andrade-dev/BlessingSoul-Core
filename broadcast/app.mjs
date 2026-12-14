import { setTimeout as sleep } from 'node:timers/promises';
import { encode } from './encoder.mjs';

export function broadcast(options, radio, files, monitor, run = encode) {
  let state = 'idle';
  let controller;
  let task;
  let lastProgress = null;
  const events = [];
  function record(message, next = state) {
    state = next;
    events.unshift({ at: new Date().toISOString(), message });
    if (events.length > 30) events.pop();
  }
  const status = () => ({ state, events: [...events], lastProgress, configured: Boolean(options.video.target),
    width: options.video.width, height: options.video.height, fps: options.video.fps });
  return {
    status,
    start() {
      if (!options.video.target || !radio.current() || monitor.remaining() <= 0) return 503;
      if (controller) return 409;
      controller = new AbortController();
      const { signal } = controller;
      lastProgress = null;
      record('Preparando imagem e áudio.', 'starting');
      task = (async () => {
        const estimate = Math.ceil((options.video.bitrate + 64) * 125 * 1.12);
        const timer = setInterval(() => {
          if (['starting', 'streaming'].includes(state) && !monitor.use('video', estimate)) {
            record('Orçamento mensal de tráfego atingido.', 'stopping');
            controller.abort();
          }
        }, 1000);
        try {
          for (const pause of [0, 3000, 10000, 25000]) {
            if (pause) {
              record('Reconexão agendada.', 'retrying');
              await sleep(pause, undefined, { signal });
              record('Reconectando o codificador.', 'starting');
            }
            try {
              await run(options, radio, files, signal, () => {
                lastProgress = new Date().toISOString();
                if (state === 'starting') record('Enviando quadros ao destino.', 'streaming');
              });
              break;
            } catch (error) {
              if (signal.aborted) break;
              // Encoder errors are deliberately reduced to fixed messages.
              record(error.permanent ? 'O destino recusou a publicação.' : 'Sinal ou conexão indisponível.');
              if (error.permanent || pause === 25000) { record('Envio interrompido.', 'failed'); break; }
            }
          }
        } catch {
          if (!signal.aborted) record('Envio interrompido.', 'failed');
        } finally {
          clearInterval(timer);
          if (state !== 'failed') record('Transmissão parada.', 'idle');
          controller = undefined;
        }
      })();
      return 202;
    },
    stop() {
      if (controller && !controller.signal.aborted) {
        record('Parada solicitada.', 'stopping');
        controller.abort();
      }
      return 202;
    },
    async close() {
      controller?.abort();
      await task;
    },
  };
}
