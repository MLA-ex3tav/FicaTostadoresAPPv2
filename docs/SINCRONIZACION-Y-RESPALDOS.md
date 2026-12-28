# Sincronización y respaldos en APPv2

El contrato con el servidor está en
`FicaTostadoresWEB/docs/sincronizacion-apps.md`. Aquí se explica lo que hace la
app de escritorio.

## Trabajar sin conexión

1. El cambio se ve al instante y se guarda en la cola local (SQLite).
2. Al volver la red, y cada minuto mientras haya red, la cola se envía.
3. Los cambios de una misma solicitud van en orden: si falla la creación, sus
   ediciones y su borrado esperan. Las demás solicitudes siguen.

| Respuesta del servidor | Qué hace la app |
|---|---|
| Sin respuesta, 429 o 5xx | Reintenta. Tras 10 intentos aparta el cambio y avisa. |
| Otro 4xx | Aparta el cambio de inmediato y avisa. |
| 404 al borrar | Lo da por borrado. |

Los cambios apartados se ven en **Conexiones**. No se reenvían solos.

Una cotización creada sin conexión aparece con un id `COT-…`. Cuando llega del
servidor con su folio, la app la reconoce por `clienteAppId` y quita la copia
local.

## Id de origen

Usa siempre `crearIdOrigen()` (`src/lib/origen-solicitud.ts`). El id se mantiene
mientras el formulario está abierto, para que reintentar no duplique, y cambia
después de guardar. No lo reemplaces por algo basado en la hora: se repite.

## Nueva orden de trabajo

El editor de OT envía `estado: "aprobada_ot"` y `enOT: true`. Sin esos campos la
web guarda una cotización pendiente, y el servidor simulado del modo DEV hace lo
mismo.

## Respaldos (PC Master)

- En **Ajustes → Respaldos**, el equipo marcado como PC Master crea un respaldo
  local cada 15 minutos mientras la app está abierta.
- Se guardan en la carpeta de datos de la app, dentro de `backups/`, una carpeta
  por respaldo: `local-<fecha>-<id>`.
- Cada uno incluye la base local, los PDF de cotizaciones y OT, los datos que la
  app tenía cargados (`datos.json`) y un `LEEME.txt`.
- **Se conservan los 30 más recientes.** Los más antiguos se eliminan solo
  después de completar uno nuevo. Con la app abierta todo el día, 30 respaldos
  cubren unas 7 horas y media.
- La limpieza solo toca carpetas `local-…` creadas por la app. No borra los
  respaldos con nube (`cloud-…`), los incompletos ni otras carpetas.
- Para guardar una copia por más tiempo, crea un respaldo con nube o copia la
  carpeta a otro lugar.

El límite está en `MAX_LOCAL_BACKUPS`, en `src-tauri/src/full_backup.rs`.

## Pruebas

```bash
npx vitest run                               # cola, sincronización y formatos
cd src-tauri && cargo test full_backup       # respaldos y su limpieza
```

## Rescate de la web

`.github/workflows/vigilar-web.yml` revisa la web desde GitHub. Si falla 4 veces
seguidas (unos 2 minutos), vuelve a publicar en Vercel **la misma versión que
está en línea**. No sube cambios nuevos, no usa la rama de GitHub y no se ve en
las apps.

- La clave está en el secreto `VERCEL_TOKEN` del repositorio.
- Relanza como máximo 3 veces en 24 horas; después falla y GitHub avisa por
  correo.
- No actúa si hay una publicación en curso o de hace menos de 25 minutos.
- No arregla errores del propio código ni caídas de Firebase.
