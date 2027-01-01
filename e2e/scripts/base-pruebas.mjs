// Utilidades compartidas de las bases de pruebas E2E (O-25): fuera de `prepara-base-pruebas.mjs`
// porque ese script ejecuta su cuerpo al importarse (recrea la base y clona) y `replica.mjs`
// necesita las mismas funciones sin ese efecto.
import fs from 'node:fs';

/** Lee un fichero `CLAVE=valor` sin dependencias. */
export function leerEnv(ruta) {
    const valores = {};

    for (const linea of fs.readFileSync(ruta, 'utf8').split(/\r?\n/)) {
        const limpia = linea.trim();

        if (!limpia || limpia.startsWith('#')) continue;

        const corte = limpia.indexOf('=');

        if (corte > 0) valores[limpia.slice(0, corte)] = limpia.slice(corte + 1);
    }

    return valores;
}

/** Borra el fichero de conexión de pruebas y la copia que la aplicación deja a su lado al guardar (S-44). */
export function borrarConexion(ruta) {
    for (const fichero of [ruta, ruta + '.backup']) fs.rmSync(fichero, { force: true });
}

/** Divide las migraciones por `DELIMITER`, como hace la suite del backend. */
export async function ejecutarMigracion(db, sql) {
    if (!/^\s*DELIMITER\s/im.test(sql)) {
        await db.query(sql);
        return;
    }

    let delimitador = ';';
    let acumulado = [];

    for (const linea of sql.split('\n')) {
        const texto = linea.replace(/\r$/, '');
        const cambio = texto.match(/^\s*DELIMITER\s+(\S+)\s*$/i);

        if (cambio) {
            delimitador = cambio[1];
            continue;
        }

        if (texto.trim() === '' || texto.trim().startsWith('--')) continue;

        acumulado.push(texto);

        if (texto.trimEnd().endsWith(delimitador)) {
            const sentencia = acumulado.join('\n').trimEnd();
            acumulado = [];
            await db.query(sentencia.slice(0, sentencia.length - delimitador.length));
        }
    }
}
