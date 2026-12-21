/**
 * Primitivas puras de validación y normalización de texto (F-69, DC-91).
 *
 * - Las longitudes se miden en puntos de código Unicode (`Array.from(texto).length`),
 *   equivalente a `CHAR_LENGTH()` en MariaDB `utf8mb4` (F-66, F-68).
 * - Los textos mal formados (sustitutos UTF-16 sueltos) se rechazan con `esTextoBienFormado`,
 *   ya que `mysql2`/MariaDB los reemplazan por `U+FFFD` y pueden colisionar en índices únicos.
 * - `normalizarTextoIdentificativo` aplica DC-31 (`trim().toLowerCase()`) sin alterar valores
 *   que no son cadena (`null`, `undefined`, etc.).
 */

/** Comprueba que `texto` es una cadena sin sustitutos UTF-16 sueltos. */
export function esTextoBienFormado(texto) {
    return typeof texto === 'string' && texto.isWellFormed();
}

/** Longitud en puntos de código Unicode (`CHAR_LENGTH` en MariaDB `utf8mb4`). */
export function longitudCaracteres(texto) {
    return Array.from(texto).length;
}

/** Normalización DC-31: recorte y minúsculas; valores no string pasan tal cual. */
export function normalizarTextoIdentificativo(valor) {
    return typeof valor === 'string' ? valor.trim().toLowerCase() : valor;
}
