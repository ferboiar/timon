/**
 * Punto de entrada de la API de Timón: crea la aplicación con `crearApp()` y arranca el servidor HTTP.
 * @module server
 */

import { config } from '#backend/config/env.mjs';
import { crearApp } from '#backend/app.mjs';
import { limpiarTemporalesAntiguos, vigilarParada } from '#backend/db/db_maintenance.mjs';

const app = crearApp();
const port = config.server.port; //ver en ./config/env.mjs

// S-40: temporales de copias y restauraciones que dejó una caída, y los propios al detenerse
limpiarTemporalesAntiguos();
vigilarParada();

app.listen(port, () => {
    console.log(`Servidor escuchando en http://localhost:${port}`);
});
