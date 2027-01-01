# Caducidad de sesión

Fuentes: useAuth.js, AppLayout.vue, router/index.js, config/api.js y Login.vue. Revisión estática: 2026-10-23.

## Mecanismos activos

- useAuth configura verificación cada 5 minutos. verifySessionValidity llama con fetch a /api/auth/verify: solo un 401 cierra la sesión; un 5xx, un 403 no esperado, un error de red o un timeout la mantienen y muestran un aviso (F-56). Cada instancia del composable tiene su propio intervalo (S-07).
- AppLayout llama a verifySessionValidity al montarse.
- El guardia comprueba al navegar por páginas protegidas y al entrar al login con token.
- Login también dispone de comprobación de una sesión existente.

## Interceptor activo en los nueve servicios

apiClient tiene un interceptor para 401 con los mensajes Token inválido o expirado o Se requiere token de autenticación; desde S-16 el token inválido responde 401 y el 403 queda para la autorización (sin rol suficiente). Los 5xx no cierran la sesión. Desde el 2026-11-10 los nueve servicios usan esa instancia y el interceptor se ejecuta de verdad (S-07); lo cubre la prueba E2E de sesión caducada. Si la petición esperaba un fichero, el interceptor lee antes el motivo dentro del `Blob` (U-46).

## Limpieza y límites

Logout elimina token/user de los dos almacenes, cancela su intervalo, vacía el usuario de esa instancia, reinicia ajustes de sesión y redirige al login; conserva rememberedUser. Además avisa al servidor con `POST /api/auth/logout` usando el token capturado, aunque la llamada falle: el cierre local no depende de la red (S-04a). El guard y el interceptor redirigen a `/auth/login?motivo=caducada` y el login muestra «Tu sesión ha caducado. Vuelve a iniciar sesión.» (U-16).

Recordarme cambia el almacenamiento, no prolonga el JWT. Su expiración sale de la configuración al emitirlo, por defecto 24h. No hay renovación automática. Desde S-04a (DC-62) sí hay revocación: el JWT lleva `ver`, el logout y el cambio de contraseña incrementan `users.token_version`, el rol se lee de la base en cada petición y los tokens sin `ver` se rechazan (un único re-login al desplegar).

## Referencias

- [Flujo](./AuthenticationFlow.md)
- [useAuth](../composables/useAuth.md)
- [Guardia](../router/routeGuards.md)
- [Middleware](../middleware/auth.md)
