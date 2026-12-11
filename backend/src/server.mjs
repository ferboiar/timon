/**
 * Punto de entrada de la API de Timón: crea la aplicación con `crearApp()` y arranca el servidor HTTP.
 * @module server
 */

import { config } from '#backend/config/env.mjs';
import { crearApp } from '#backend/app.mjs';

const app = crearApp();
const port = config.server.port; //ver en ./config/env.mjs

app.listen(port, () => {
    console.log(`Servidor escuchando en http://localhost:${port}`);
});
