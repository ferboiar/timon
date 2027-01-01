import { ref } from 'vue';

/**
 * Impide un segundo envío mientras dura el primero (U-49): un doble clic o Enter mantenido creaban el registro dos veces.
 *
 * Devuelve `[enviando, enviar]`. `enviando` va también en `:disabled`: con `:disabled="false"`, `:loading` no bloquea el
 * botón de PrimeVue (F-104).
 */
export function useEnvioUnico(accion) {
    const enviando = ref(false);

    async function enviar() {
        if (enviando.value) return;
        enviando.value = true;
        try {
            await accion();
        } finally {
            enviando.value = false;
        }
    }

    return [enviando, enviar];
}
