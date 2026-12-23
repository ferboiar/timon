---
paths:
  - "backend/test/**"
  - "e2e/**"
  - "**/*.test.mjs"
  - "dev/utils/**"
---

# Pruebas de Timón

- Pruebas destructivas solo contra bases cuyo nombre termina en `_test`, comprobando el destino;
  nunca `conta_hogar`. El sufijo no sustituye la comprobación.
- Un test o arnés nuevo que cree una base de pruebas con datos inventados no la borra al terminar (DC-82):
  se conserva y se reutiliza, con opción documentada para no hacerlo; la réplica E2E se borra y los tests existentes no se tocan.
- Backend: `npm run test:backend:local` (credenciales cifradas de `backend/test/.env.test`, DC-46).
  Sin ese fichero, entrega el comando de `backend/test/README.md` y espera el resumen. No leas
  `.db_connection` para credenciales y no pidas ni escribas contraseñas en claro.
- Interfaz: suite E2E de `e2e/` (Playwright); lee `e2e/README.md` y mantén el spec y su README.
- Cita código de salida y `# tests`, `# pass`, `# fail`, `# cancelled`. Salida corta (DC-69):
  `npm run iter:pruebas -- --ejecuta` o `| grep -E "^# (tests|pass|fail|cancelled)|^not ok"`.
  `--ejecuta` sin `--incluye-entorno` omite la E2E y la base: esa ejecución **no** es verde.
- Una prueba unitaria no sustituye una prueba de interfaz cuando esta es necesaria.
- No declares nada en verde sin la salida real; distingue entorno, fixture y análisis estático.

## Selección de pruebas (DC-92)
- Se ejecuta solo lo que el cambio toca. La fuente es `npm run iter:pruebas` (sin `--ejecuta`): backend por
  módulo tocado y E2E por el mapa de fuentes (`e2e/scripts/mapa-fuentes.mjs`). No añadas pruebas por cautela
  ni amplíes a dominios o specs sin relación con el cambio.
- Suite backend completa solo si se toca `NUCLEO_BACKEND` (`scripts/lib/iteracion.mjs`) o si el prompt la
  pide; E2E completa solo si se toca `NUCLEO_FRONTEND` o si el prompt la pide. «Cuando proceda» no es un
  criterio propio.
- Lógica, API, autorización, persistencia o esquema: pruebas de backend del módulo y casos que demuestren el
  comportamiento cambiado. Interfaz o flujos observables: E2E de esos flujos y escenarios afectados.
- Un cambio de backend que afecte a una pantalla y no quede demostrado con pruebas de backend se prueba con
  los specs de ese flujo, no con la E2E completa; lo no demostrado se declara en «Pendiente».
- El PR justifica en una frase cada prueba ejecutada y, si omite una cercana, por qué; si no hacen falta
  pruebas de backend o E2E, lo explica brevemente.
- Repeticiones, mutaciones, comparación de trazas o simulaciones extra las fija el prompt; la regla no las exige.
- Lint, sintaxis y build complementan las pruebas funcionales, pero no las sustituyen.
