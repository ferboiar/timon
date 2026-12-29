/**
 * Limitador de intentos en memoria (S-04b, DC-63).
 *
 * Cuenta solo los fallos de una clave (IP + usuario) dentro de una ventana. Un
 * inicio de sesión correcto reinicia la cuenta. El reloj se inyecta para poder
 * probar la ventana sin esperas y la limpieza periódica no mantiene el proceso vivo.
 *
 * @module utils/limitadorIntentos
 */

/**
 * Crea un limitador con ventana deslizante por clave.
 *
 * @param {{ maxIntentos?: number, ventanaMs?: number, ahora?: () => number, programarLimpieza?: boolean }} opciones
 * @returns {{ comprobar: Function, registrarFallo: Function, anularFallo: Function, registrarExito: Function, limpiar: Function, maxIntentos: number, ventanaMs: number }}
 */
export function crearLimitador({ maxIntentos = 5, ventanaMs = 15 * 60 * 1000, ahora = Date.now, programarLimpieza = true } = {}) {
    if (!Number.isInteger(maxIntentos) || maxIntentos < 1) throw new TypeError('maxIntentos debe ser un entero positivo');
    if (!Number.isInteger(ventanaMs) || ventanaMs < 1) throw new TypeError('ventanaMs debe ser un entero positivo');
    if (typeof ahora !== 'function') throw new TypeError('ahora debe ser una función');

    /** @type {Map<string, { fallos: number, primero: number }>} */
    const registros = new Map();

    function limpiar() {
        const instante = ahora();
        for (const [clave, registro] of registros) {
            if (instante - registro.primero >= ventanaMs) registros.delete(clave);
        }
    }

    function estado(clave) {
        limpiar();
        const registro = registros.get(clave);
        if (!registro) return { bloqueado: false, intentos: 0, segundosRestantes: 0 };

        const transcurrido = ahora() - registro.primero;
        if (transcurrido >= ventanaMs) {
            registros.delete(clave);
            return { bloqueado: false, intentos: 0, segundosRestantes: 0 };
        }

        const bloqueado = registro.fallos >= maxIntentos;
        return {
            bloqueado,
            intentos: registro.fallos,
            segundosRestantes: bloqueado ? Math.max(1, Math.ceil((ventanaMs - transcurrido) / 1000)) : 0
        };
    }

    function registrarFallo(clave) {
        limpiar();
        const registro = registros.get(clave);
        if (registro) registro.fallos += 1;
        else registros.set(clave, { fallos: 1, primero: ahora() });

        return estado(clave);
    }

    /** Descuenta un intento anotado que no llegó a comprobarse, por ejemplo por un fallo técnico. */
    function anularFallo(clave) {
        const registro = registros.get(clave);
        if (!registro) return;
        registro.fallos -= 1;
        if (registro.fallos === 0) registros.delete(clave);
    }

    function registrarExito(clave) {
        registros.delete(clave);
    }

    const temporizador = programarLimpieza ? setInterval(limpiar, ventanaMs) : null;
    if (temporizador && typeof temporizador.unref === 'function') temporizador.unref();

    return { comprobar: estado, registrarFallo, anularFallo, registrarExito, limpiar, maxIntentos, ventanaMs };
}

/** Clave de un intento: la IP y la identidad del usuario según la base (`identidadDeUsuario`, S-39). */
export function claveDeIntento(ip, identidad) {
    const origen = typeof ip === 'string' && ip.trim() ? ip.trim() : 'desconocida';

    return origen + '|' + identidad;
}
