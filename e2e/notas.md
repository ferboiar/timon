# E2E: Edge CDP desde el portátil

Notas personales para ejecutar pruebas E2E contra la aplicación que corre en el NAS, usando Edge con Chrome DevTools Protocol (CDP) desde el portátil.

## Cómo arrancar

Puedo arrancar el entorno desde VS Code o directamente en `timon`:

```bash
npm run nas
```

Para ejecutar la suite E2E completa se usa `npm run e2e` desde `e2e/` (el lanzador arranca y detiene los servidores automáticamente). En entornos de agentes que cierran procesos hijos al terminar un comando, las ejecuciones largas van como tarea gestionada en segundo plano.

## Variables de entorno para E2E

```bash
E2E_CDP_URL=http://10.0.1.2:9222
E2E_BASE_URL=http://192.168.0.166:5173
E2E_BASE_URL_BACKUP=http://10.0.1.66:5173
E2E_USER=<borrado>
E2E_PASSWORD=<borrado>
```

- `E2E_CDP_URL`: endpoint CDP visto desde el contenedor (puerto del portproxy, 9222).
- `E2E_BASE_URL`: URL de la aplicación en desarrollo en la LAN del NAS (sin VPN).
- `E2E_BASE_URL_BACKUP`: URL de la aplicación en la red del portátil (VPN); el calentamiento la usa si
  `E2E_BASE_URL` no responde desde Edge (O-33).
- `E2E_USER` / `E2E_PASSWORD`: usuario de pruebas.

## URL de la API del front

`src/config/api.js` usa `VITE_API_URL` si está definida. En desarrollo, si está vacía o falta
(`/workspaces/timon/.env` la deja vacía), deduce la API del host que sirve la página:
`http://<hostname>:3000`. Así funciona con cualquiera de las dos redes sin tocar el portátil:

- Con VPN: `E2E_BASE_URL_BACKUP` (`10.0.1.66`) y la API en `10.0.1.66:3000`.
- Sin VPN: `E2E_BASE_URL` (`192.168.0.166`) y la API en `192.168.0.166:3000`.

No hace falta `portproxy` para el puerto 3000 en el portátil. Si existe uno antiguo, se borra con
`netsh interface portproxy delete v4tov4 listenaddress=127.0.0.1 listenport=3000`. El backend debe
tener en `CORS_ALLOWED_NETWORKS` las redes de ambos orígenes de página (la de `192.168.0.0/24` y la
de `10.0.1.0/24`), porque la API está en otro puerto que la página. En un build de producción sin
`VITE_API_URL` el front falla de forma explícita al cargarse (O-01,
[#127](https://github.com/ferboiar/timon/issues/127)): hay que definirla en el build con el origen
público de la API. Si se define `VITE_API_URL` (en `.env`, `.env.local` o el entorno), manda sobre la
deducción.

## Puertos (importante)

Edge y el portproxy **no deben compartir puerto**. Si el portproxy ocupa `0.0.0.0:9222` antes de que arranque Edge, Edge acaba escuchando solo en IPv6 (`[::1]:9222`) y el portproxy (IPv4) no llega a él.

| Componente | Escucha en |
|---|---|
| Edge CDP | `127.0.0.1:9223` |
| portproxy de Windows | `0.0.0.0:9222` -> `127.0.0.1:9223` |
| Contenedor / NAS | `10.0.1.2:9222` |

Con puertos distintos el orden de arranque (Edge / portproxy) no importa.

## Arrancar Edge con CDP en Windows

Abrir Edge con depuración remota en el puerto 9223, solo en IPv4 loopback:

```powershell
& 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe' `
  --remote-debugging-port=9223 `
  --remote-debugging-address=127.0.0.1 `
  --user-data-dir="$env:TEMP\edge-e2e" `
  --no-first-run `
  --no-default-browser-check
```

Comprobar que escucha en IPv4:

```powershell
netstat -ano | findstr ":9223" | findstr "LISTENING"
```

Salida esperada:

```text
TCP    127.0.0.1:9223         0.0.0.0:0              LISTENING       <pid de msedge>
```

## Regla de firewall en el portátil

Permitir acceso al puerto del portproxy (9222) solo desde la LAN:

```powershell
New-NetFirewallRule `
  -DisplayName 'Edge CDP E2E - LAN 10.0.1.0/24, 192.168.0.0/24 y Tailscale 100.64.0.0/10' `
  -Direction Inbound `
  -Protocol TCP `
  -LocalPort 9222 `
  -RemoteAddress 10.0.1.0/24,192.168.0.0/24,100.64.0.0/10 `
  -Action Allow
```

## Portproxy para acceder desde otras IPs

Edge escucha CDP solo en `127.0.0.1:9223`. Para que el contenedor o el NAS puedan llegar desde otra IP, uso un `portproxy` de Windows que escucha en 9222 y reenvía a 9223:

```powershell
netsh interface portproxy add v4tov4 `
  listenaddress=0.0.0.0 `
  listenport=9222 `
  connectaddress=127.0.0.1 `
  connectport=9223
```

Comprobar la regla:

```powershell
netsh interface portproxy show all
```

Salida esperada:

```text
Escuchar en ipv4:       Conectar a ipv4:

Dirección       Puerto      Dirección       Puerto
--------------- ----------  --------------- ----------
0.0.0.0         9222        127.0.0.1       9223
```

Si hay que borrarla:

```powershell
netsh interface portproxy delete v4tov4 listenaddress=0.0.0.0 listenport=9222
```

## Flujo de conexión

```text
Contenedor / NAS
        |
        v
10.0.1.2:9222
        |
        v
portproxy de Windows en el portátil (0.0.0.0:9222)
        |
        v
127.0.0.1:9223
        |
        v
Edge CDP
```

## Verificación

En PowerShell, usar `curl.exe` (en PowerShell `curl` es un alias de `Invoke-WebRequest`) y la URL sin formato Markdown:

```powershell
curl.exe -s --max-time 5 http://127.0.0.1:9223/json/version
curl.exe -s --max-time 5 http://10.0.1.2:9222/json/version
```

Desde dentro de `timon`, comprobar que se llega al CDP de Edge:

```bash
curl -s --max-time 5 http://10.0.1.2:9222/json/version
```

Si devuelve información de Edge/Chrome, la conexión E2E está disponible.

## Si algo falla

- Sin respuesta en `127.0.0.1:9223`: Edge no está arrancado con CDP; cerrar todos los `msedge` y relanzar con el comando de arriba.
- Responde en 9223 pero no en `10.0.1.2:9222`: revisar `netsh interface portproxy show all` y la regla de firewall.
- `netstat` muestra `[::1]` en lugar de `127.0.0.1`: había un conflicto de puerto; usar puertos distintos como arriba.
- Miles de conexiones `TIME_WAIT` contra el puerto: son conexiones ya cerradas, no un problema.
