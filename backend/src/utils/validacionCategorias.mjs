/**
 * Validación de categorías (F-41, F-55, F-69, DC-91).
 *
 * Los límites son los de las columnas (`0001_baseline.sql`): el nombre admite 30 caracteres
 * (`categorias.nombre`, VARCHAR(30)) y la descripción 255 (`categorias.descripcion`, VARCHAR(255)).
 * Las longitudes se miden en puntos de código Unicode sobre el valor exacto que se persiste:
 * normalizado (DC-31: recorte y minúsculas) en `nombre`, y sin transformar en `descripcion`.
 */
import { ErrorDeNegocio } from './errorDeNegocio.mjs';
import { esTextoBienFormado, longitudCaracteres, normalizarTextoIdentificativo } from './validacionTexto.mjs';

export const LONGITUD_MAXIMA_NOMBRE_CATEGORIA = 30;
export const LONGITUD_MAXIMA_DESCRIPCION_CATEGORIA = 255;

/** Normaliza el nombre de categoría como se persiste en BD (DC-31): recorte y minúsculas. */
export function normalizarNombreCategoria(nombre) {
    return normalizarTextoIdentificativo(nombre);
}

/** Valida nombre y descripción; lanza ErrorDeNegocio 400 con un mensaje claro. */
export function validarCategoria({ nombre, descripcion } = {}) {
    if (nombre === undefined || nombre === null || (typeof nombre === 'string' && nombre.trim() === '')) {
        throw new ErrorDeNegocio('El nombre de la categoría es obligatorio.', 400);
    }
    if (typeof nombre !== 'string') {
        throw new ErrorDeNegocio('El nombre de la categoría debe ser texto.', 400);
    }
    if (!esTextoBienFormado(nombre)) {
        throw new ErrorDeNegocio('El nombre de la categoría contiene caracteres no válidos.', 400);
    }
    const normalizado = normalizarNombreCategoria(nombre);
    if (longitudCaracteres(normalizado) > LONGITUD_MAXIMA_NOMBRE_CATEGORIA) {
        throw new ErrorDeNegocio('El nombre de la categoría no puede superar los ' + LONGITUD_MAXIMA_NOMBRE_CATEGORIA + ' caracteres.', 400);
    }

    if (descripcion === undefined || descripcion === null) return;
    if (typeof descripcion !== 'string') {
        throw new ErrorDeNegocio('La descripción de la categoría debe ser texto.', 400);
    }
    if (!esTextoBienFormado(descripcion)) {
        throw new ErrorDeNegocio('La descripción de la categoría contiene caracteres no válidos.', 400);
    }
    if (longitudCaracteres(descripcion) > LONGITUD_MAXIMA_DESCRIPCION_CATEGORIA) {
        throw new ErrorDeNegocio('La descripción de la categoría no puede superar los ' + LONGITUD_MAXIMA_DESCRIPCION_CATEGORIA + ' caracteres.', 400);
    }
}
