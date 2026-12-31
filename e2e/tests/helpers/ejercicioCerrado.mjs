/**
 * Recibos de un año anterior para las pruebas (DC-119).
 * =====================================================
 *
 * El servidor no deja crearlos, tampoco a un administrador. La prueba crea el recibo en el año en curso por la API y
 * esta función lo pasa al anterior: es la **única escritura directa en la base** de toda la suite.
 *
 * Usa el fichero de conexión de las E2E (`E2E_DB_CONFIG`), que solo lee: no lo copia ni crea otro. Se niega si la base
 * no termina en `_test`. No importa Playwright, así que la suite del backend la prueba.
 */
import fs from 'node:fs';

import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

import { baseEsDePrueba } from './bases.mjs';

export const SIN_CONEXION = 'falta E2E_DB_CONFIG: un recibo de un año anterior solo se puede preparar en la base de pruebas (DC-119)';

/** Pasa un recibo y sus cargos al año anterior. `config` y `conectar` son parámetros para poder probarlo. */
export async function pasarAlAnioAnterior(reciboId, config = dotenv.parse(fs.readFileSync(process.env.E2E_DB_CONFIG)), conectar = mysql.createConnection) {
    if (!baseEsDePrueba(config.DB_DATABASE)) throw new Error(`No se escribe en «${config.DB_DATABASE ?? ''}»: no es una base de pruebas (*_test).`);

    const conexion = await conectar({ host: config.DB_HOST, port: Number(config.DB_PORT), user: config.DB_USER, password: config.DB_PASSWORD, database: config.DB_DATABASE });
    try {
        const [{ affectedRows }] = await conexion.execute('UPDATE recibos r JOIN fechas_cargo f ON f.recibo_id = r.id SET r.fecha_inicial = r.fecha_inicial - INTERVAL 1 YEAR, f.fecha = f.fecha - INTERVAL 1 YEAR WHERE r.id = ?', [reciboId]);
        if (affectedRows === 0) throw new Error(`El recibo ${reciboId} no está en «${config.DB_DATABASE}»: E2E_DB_CONFIG no es la base de la aplicación.`);
    } finally {
        await conexion.end();
    }
}
