mod share;
mod full_backup;
use rusqlite::{params, Connection};
use serde_json::json;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WindowEvent};
use lettre::SmtpTransport;

const DB_FILE: &str = "fica-store.db";
const KEYRING_SERVICE: &str = "com.fica.tostadores";
const KEYRING_SECRET: &str = "api_secret";
const KEYRING_GMAIL: &str = "gmail_app_password";
const KEYRING_GMAIL_EMAIL: &str = "gmail_email";

/// Store durable local (SQLite con WAL). Sobrevive a cierres forzosos.
struct Store(Mutex<Connection>);

/// Marca si el cierre de ventana debe permitirse (true = salir de verdad).
struct QuitState(AtomicBool);

/// Hay una actualización descargada: al salir se instala antes de cerrar.
struct UpdateReady(AtomicBool);

/// Nota para el próximo arranque: "versión que instaló|segundos". Existe solo
/// mientras se instala en segundo plano con la ventana cerrada.
const START_HIDDEN_KEY: &str = "updater:start-hidden";
const START_HIDDEN_MAX_SECS: i64 = 300;

/// Conexión SMTP de Gmail reutilizable (evita el handshake TLS en cada envío).
struct Mailer(Mutex<Option<(String, SmtpTransport)>>);

fn unix_secs() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn open_db(app: &AppHandle) -> Result<Connection, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let conn = Connection::open(dir.join(DB_FILE)).map_err(|e| e.to_string())?;
    conn.execute_batch(
        "PRAGMA journal_mode=WAL;
         CREATE TABLE IF NOT EXISTS kv (
           key TEXT PRIMARY KEY,
           value TEXT NOT NULL,
           updated_at INTEGER NOT NULL
         );",
    )
    .map_err(|e| e.to_string())?;
    Ok(conn)
}

fn db_kv_get(conn: &Connection, key: &str) -> Result<Option<String>, String> {
    let mut stmt = conn
        .prepare("SELECT value FROM kv WHERE key = ?1")
        .map_err(|e| e.to_string())?;
    let mut rows = stmt
        .query_map(params![key], |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    match rows.next().transpose().map_err(|e| e.to_string())? {
        Some(value) => Ok(Some(value)),
        None => Ok(None),
    }
}

fn db_kv_set(conn: &Connection, key: &str, value: &str) -> Result<(), String> {
    conn.execute(
        "INSERT INTO kv (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
        params![key, value, unix_secs()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn db_kv_remove(conn: &Connection, key: &str) -> Result<Option<String>, String> {
    let old = db_kv_get(conn, key)?;
    conn.execute("DELETE FROM kv WHERE key = ?1", params![key])
        .map_err(|e| e.to_string())?;
    Ok(old)
}

fn db_kv_list(conn: &Connection, prefix: &str) -> Result<Vec<(String, String)>, String> {
    let mut stmt = conn
        .prepare("SELECT key, value FROM kv WHERE key LIKE ?1 ORDER BY updated_at ASC")
        .map_err(|e| e.to_string())?;
    let pattern = format!("{}%", prefix);
    let rows = stmt
        .query_map(params![pattern], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

fn db_instance_id(conn: &Connection) -> Result<String, String> {
    if let Some(id) = db_kv_get(conn, "instance_id")? {
        return Ok(id);
    }
    let id = uuid::Uuid::new_v4().to_string();
    db_kv_set(conn, "instance_id", &id)?;
    Ok(id)
}

fn mark_clean_exit_db(conn: &Connection) -> Result<(), String> {
    db_kv_set(conn, "shutdown_clean", "1")
}

fn mark_clean_exit_handle(app: &AppHandle) {
    if let Some(store) = app.try_state::<Store>() {
        if let Ok(conn) = store.0.lock() {
            let _ = mark_clean_exit_db(&conn);
        }
    }
}

fn keyring_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_SECRET).map_err(|e| e.to_string())
}

fn keyring_secret() -> Option<String> {
    keyring_entry().ok()?.get_password().ok()
}

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hola, {name}. La app Tauri de Fica Tostadores está lista.")
}

#[tauri::command]
fn kv_get(state: State<'_, Store>, key: String) -> Result<Option<String>, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    db_kv_get(&conn, &key)
}

#[tauri::command]
fn kv_set(state: State<'_, Store>, key: String, value: String) -> Result<(), String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    db_kv_set(&conn, &key, &value)
}

#[tauri::command]
fn kv_remove(state: State<'_, Store>, key: String) -> Result<Option<String>, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    db_kv_remove(&conn, &key)
}

#[tauri::command]
fn kv_list(state: State<'_, Store>, prefix: String) -> Result<Vec<(String, String)>, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    db_kv_list(&conn, &prefix)
}

#[tauri::command]
fn get_instance_id(state: State<'_, Store>) -> Result<String, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    db_instance_id(&conn)
}

#[tauri::command]
fn get_app_secret() -> Result<String, String> {
    Ok(keyring_secret().unwrap_or_default())
}

#[tauri::command]
fn set_app_secret(secret: String) -> Result<(), String> {
    let entry = keyring_entry()?;
    entry.set_password(&secret).map_err(|e| e.to_string())
}

#[tauri::command]
fn clear_app_secret() -> Result<(), String> {
    let entry = keyring_entry()?;
    let _ = entry.delete_credential();
    Ok(())
}

#[tauri::command]
fn mark_clean_exit(state: State<'_, Store>) -> Result<(), String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    mark_clean_exit_db(&conn)
}

/// Información de salud al arrancar: detecta cierres forzosos y prepara
/// el id de instancia estable (fuente de verdad = SQLite, no localStorage).
#[tauri::command]
fn startup_health(state: State<'_, Store>) -> Result<serde_json::Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    let clean = db_kv_get(&conn, "shutdown_clean")?;
    let was_clean = clean.map(|v| v == "1").unwrap_or(true);
    db_kv_set(&conn, "shutdown_clean", "0")?;
    let instance = db_instance_id(&conn)?;
    let secret_available = keyring_secret().is_some();
    Ok(json!({
        "wasCleanExit": was_clean,
        "instanceId": instance,
        "secretInKeyring": secret_available
    }))
}

#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;
    let autolaunch = app.autolaunch();
    if enabled {
        autolaunch.enable().map_err(|e| e.to_string())
    } else {
        autolaunch.disable().map_err(|e| e.to_string())
    }
}

#[tauri::command]
fn get_autostart(app: AppHandle) -> Result<bool, String> {
    use tauri_plugin_autostart::ManagerExt;
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

/// Deja solo el nombre del archivo (sin rutas ni caracteres reservados) y
/// limita su longitud. Evita que un nombre como `..\\..\\algo` escriba fuera de
/// la carpeta destino.
fn safe_file_name(name: &str, fallback: &str) -> String {
    let solo_nombre = std::path::Path::new(name)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let limpio: String = solo_nombre
        .chars()
        .filter(|c| !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
        .collect();
    let recortado = limpio.trim().trim_matches('.').to_string();
    if recortado.is_empty() {
        fallback.to_string()
    } else {
        recortado.chars().take(120).collect()
    }
}

#[tauri::command]
async fn save_catalog_export(
    window: tauri::Window,
    file_name: String,
    base64_data: String,
) -> Result<Option<String>, String> {
    use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
    let name = safe_file_name(&file_name, "");
    let extension = match name.rsplit_once('.') {
        Some((_, ext @ ("png" | "json" | "xls" | "pdf"))) => ext,
        _ => return Err("Formato de catálogo no válido".into()),
    };
    let dialog = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_file_name(&name)
        .add_filter(extension.to_uppercase(), &[extension]);
    let Some(file) = dialog.save_file().await else {
        return Ok(None);
    };
    let bytes = B64.decode(base64_data).map_err(|e| e.to_string())?;
    file.write(&bytes).await.map_err(|e| e.to_string())?;
    Ok(Some(file.path().to_string_lossy().into_owned()))
}

/// Borra exportaciones temporales de más de 7 días (best-effort) para que la
/// carpeta temp no crezca sin límite.
fn prune_old_exports(dir: &std::path::Path) {
    let limite = std::time::SystemTime::now() - std::time::Duration::from_secs(7 * 24 * 3600);
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() {
            continue;
        }
        if let Ok(modificado) = meta.modified() {
            if modificado < limite {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

/// Escribe un archivo exportado en la carpeta temporal y devuelve su ruta, para
/// abrirlo con la aplicación del sistema (Excel / visor de PDF).
#[tauri::command]
fn save_export_temp(
    app: AppHandle,
    file_name: String,
    base64_data: String,
) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
    let bytes = B64
        .decode(base64_data)
        .map_err(|e| format!("El archivo exportado viene dañado: {e}"))?;
    let dir = app
        .path()
        .temp_dir()
        .map_err(|e| format!("No se encontró la carpeta temporal: {e}"))?
        .join("fica-tostadores");
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("No se pudo preparar la carpeta temporal: {e}"))?;
    prune_old_exports(&dir);
    let file_name = safe_file_name(&file_name, "export.pdf");
    let path = dir.join(file_name);
    std::fs::write(&path, bytes)
        .map_err(|e| format!("No se pudo escribir el archivo temporal: {e}"))?;
    Ok(path.to_string_lossy().into_owned())
}

/* ── PC Master: backup local del historial (SQLite) ── */

const PC_MASTER_KEY: &str = "pc_master_enabled";
const HISTORIAL_SNAPSHOTS_DIR: &str = "backups";
const HISTORIAL_SNAPSHOT_LIMIT: usize = 30;

fn ensure_historial_table(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS historial_backup (
           id TEXT PRIMARY KEY,
           data TEXT NOT NULL,
           updated_at INTEGER NOT NULL
         );",
    )
    .map_err(|e| e.to_string())
}

/// Activa o desactiva este PC como "PC Master". Solo el PC Master hace los
/// respaldos automáticos del historial.
#[tauri::command]
fn set_pc_master(state: State<'_, Store>, enabled: bool) -> Result<(), String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    db_kv_set(&conn, PC_MASTER_KEY, if enabled { "1" } else { "0" })
}

/// Devuelve si este PC está activado como PC Master.
#[tauri::command]
fn get_pc_master(state: State<'_, Store>) -> Result<bool, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    Ok(db_kv_get(&conn, PC_MASTER_KEY)?.map(|v| v == "1").unwrap_or(false))
}

/// Devuelve la ruta del archivo de backup local (fica-store.db dentro de app_data_dir).
#[tauri::command]
fn get_backup_dir(app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let db_path = dir.join(DB_FILE);
    Ok(db_path.to_string_lossy().into_owned())
}

/// Nombre del equipo (COMPUTERNAME en Windows, HOSTNAME en otros sistemas).
#[tauri::command]
fn get_hostname() -> Result<String, String> {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .map(|value| value.trim().to_string())
        .map_err(|e| e.to_string())
}

/// Guarda un documento PDF (Cotización u OT) en el directorio de backup de la aplicación
/// dentro de su respectiva subcarpeta ("Cotizaciones" o "OT").
#[tauri::command]
fn save_pdf_document(
    app: AppHandle,
    category: String,
    file_name: String,
    base64_data: String,
) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
    let bytes = B64
        .decode(base64_data)
        .map_err(|e| format!("El PDF {file_name} viene dañado: {e}"))?;
    let base_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("No se encontró la carpeta de la aplicación: {e}"))?;

    let subfolder = match category.as_str() {
        "Cotizaciones" | "cotizaciones" | "cotizacion" => "Cotizaciones",
        "OT" | "ot" | "ots" => "OT",
        _ => "Documentos",
    };

    let target_dir = base_dir.join(subfolder);
    std::fs::create_dir_all(&target_dir)
        .map_err(|e| format!("No se pudo crear la carpeta {subfolder}: {e}"))?;
    let file_name = safe_file_name(&file_name, "documento.pdf");
    let file_path = target_dir.join(file_name);
    std::fs::write(&file_path, bytes)
        .map_err(|e| format!("No se pudo guardar el PDF en {subfolder}: {e}"))?;
    Ok(file_path.to_string_lossy().into_owned())
}

/// Devuelve la ruta de la carpeta de una categoría de documentos ("Cotizaciones", "OT" o la raíz de backup).
#[tauri::command]
fn get_documents_dir(app: AppHandle, category: Option<String>) -> Result<String, String> {
    let base_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let target_dir = match category.as_deref() {
        Some("Cotizaciones") | Some("cotizaciones") => base_dir.join("Cotizaciones"),
        Some("OT") | Some("ot") => base_dir.join("OT"),
        Some(other) => base_dir.join(other),
        None => base_dir,
    };
    std::fs::create_dir_all(&target_dir).map_err(|e| e.to_string())?;
    Ok(target_dir.to_string_lossy().into_owned())
}

/// Abre una carpeta (o archivo) con la aplicación predeterminada del sistema.
/// No pasa por el alcance (ACL) del plugin `opener` del frontend.
#[tauri::command]
fn open_folder(path: String) -> Result<(), String> {
    tauri_plugin_opener::open_path(path, None::<&str>).map_err(|e| e.to_string())
}

/// Muestra un archivo o carpeta seleccionado dentro del explorador del sistema.
#[tauri::command]
fn reveal_in_folder(path: String) -> Result<(), String> {
    tauri_plugin_opener::reveal_item_in_dir(std::path::Path::new(&path))
        .map_err(|e| e.to_string())
}

/// Escribe una copia JSON externa del historial en la carpeta `backups/` y
/// conserva solo las últimas 30 copias.
fn write_historial_snapshot(
    app: &AppHandle,
    conn: &Connection,
) -> Result<(), String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join(HISTORIAL_SNAPSHOTS_DIR);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let mut stmt = conn
        .prepare("SELECT data FROM historial_backup ORDER BY updated_at ASC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?;

    let mut items = Vec::new();
    for row in rows {
        let data = row.map_err(|e| e.to_string())?;
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&data) {
            items.push(value);
        }
    }

    let json = serde_json::to_string_pretty(&items).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    let path = dir.join(format!("historial-{stamp}.json"));
    std::fs::write(&path, json).map_err(|e| e.to_string())?;

    let mut files: Vec<std::path::PathBuf> = std::fs::read_dir(&dir)
        .map_err(|e| e.to_string())?
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.path())
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .map(|name| name.starts_with("historial-") && name.ends_with(".json"))
                .unwrap_or(false)
        })
        .collect();

    files.sort();
    while files.len() > HISTORIAL_SNAPSHOT_LIMIT {
        if let Some(oldest) = files.first().cloned() {
            let _ = std::fs::remove_file(oldest);
            files.remove(0);
        }
    }

    Ok(())
}

/// Guarda el historial (solicitudes cerradas) en SQLite local. Es idempotente:
/// se reemplaza cada registro por su id. También crea una copia JSON externa
/// rotativa. Devuelve el timestamp del backup.
#[tauri::command]
fn historial_backup_save(
    app: AppHandle,
    state: State<'_, Store>,
    items: Vec<serde_json::Value>,
) -> Result<i64, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    ensure_historial_table(&conn)?;
    let now = unix_secs();
    for item in items {
        let id = item
            .get("id")
            .and_then(|value| value.as_str())
            .unwrap_or_default()
            .to_string();
        if id.is_empty() {
            continue;
        }
        let data = serde_json::to_string(&item).map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO historial_backup (id, data, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
            params![id, data, now],
        )
        .map_err(|e| e.to_string())?;
    }
    db_kv_set(&conn, "pc_master_last_backup_at", &now.to_string())?;
    write_historial_snapshot(&app, &conn)?;
    Ok(now)
}

/// Devuelve todos los registros del backup local del historial (SQLite).
/// Se usa para exportar el respaldo a un archivo.
#[tauri::command]
fn historial_backup_get(state: State<'_, Store>) -> Result<Vec<serde_json::Value>, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    ensure_historial_table(&conn)?;
    let mut stmt = conn
        .prepare("SELECT data FROM historial_backup ORDER BY updated_at ASC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for row in rows {
        let data = row.map_err(|e| e.to_string())?;
        if let Ok(value) = serde_json::from_str::<serde_json::Value>(&data) {
            out.push(value);
        }
    }
    Ok(out)
}

/// Estadísticas del respaldo local: cantidad de registros y última copia.
#[tauri::command]
fn historial_backup_stats(state: State<'_, Store>) -> Result<serde_json::Value, String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    ensure_historial_table(&conn)?;
    let total: i64 = conn
        .query_row("SELECT COUNT(*) FROM historial_backup", [], |row| row.get(0))
        .map_err(|e| e.to_string())?;
    let last: Option<i64> = db_kv_get(&conn, "pc_master_last_backup_at")?
        .and_then(|value| value.parse::<i64>().ok());
    let total = db_kv_get(&conn, "full_backup_total")?.and_then(|value| value.parse::<i64>().ok()).unwrap_or(total);
    let page_count: i64 = conn
        .query_row("PRAGMA page_count", [], |row| row.get(0))
        .unwrap_or(0);
    let page_size: i64 = conn
        .query_row("PRAGMA page_size", [], |row| row.get(0))
        .unwrap_or(0);
    let size_bytes = page_count.saturating_mul(page_size);
    Ok(json!({ "total": total, "lastBackupAt": last, "sizeBytes": size_bytes }))
}

/// Elimina el respaldo local del historial y sus copias externas rotativas.
#[tauri::command]
fn historial_backup_clear(app: AppHandle, state: State<'_, Store>) -> Result<(), String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    ensure_historial_table(&conn)?;
    conn.execute("DELETE FROM historial_backup", [])
        .map_err(|e| e.to_string())?;
    drop(conn);

    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join(HISTORIAL_SNAPSHOTS_DIR);

    if dir.exists() {
        for entry in std::fs::read_dir(&dir).map_err(|e| e.to_string())? {
            let path = entry.map_err(|e| e.to_string())?.path();
            let is_snapshot = path
                .file_name()
                .and_then(|name| name.to_str())
                .map(|name| name.starts_with("historial-") && name.ends_with(".json"))
                .unwrap_or(false);

            if is_snapshot {
                let _ = std::fs::remove_file(path);
            }
        }
    }

    Ok(())
}

fn keyring_gmail_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_GMAIL).map_err(|e| e.to_string())
}

fn keyring_gmail_password() -> Option<String> {
    keyring_gmail_entry().ok()?.get_password().ok()
}

fn keyring_gmail_email_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_GMAIL_EMAIL).map_err(|e| e.to_string())
}

fn keyring_gmail_email() -> Option<String> {
    keyring_gmail_email_entry().ok()?.get_password().ok()
}

/// Correo remitente de Gmail configurado (Ajustes).
#[tauri::command]
fn get_gmail_email() -> Result<String, String> {
    Ok(keyring_gmail_email().unwrap_or_default())
}

#[tauri::command]
fn set_gmail_email(email: String) -> Result<(), String> {
    let entry = keyring_gmail_email_entry()?;
    entry.set_password(&email).map_err(|e| e.to_string())
}

#[tauri::command]
fn clear_gmail_email() -> Result<(), String> {
    let entry = keyring_gmail_email_entry()?;
    let _ = entry.delete_credential();
    Ok(())
}

/// Contraseña de aplicación de Gmail (para enviar correos).
#[tauri::command]
fn get_gmail_password() -> Result<String, String> {
    Ok(keyring_gmail_password().unwrap_or_default())
}

#[tauri::command]
fn set_gmail_password(secret: String) -> Result<(), String> {
    let entry = keyring_gmail_entry()?;
    entry.set_password(&secret).map_err(|e| e.to_string())
}

#[tauri::command]
fn clear_gmail_password() -> Result<(), String> {
    let entry = keyring_gmail_entry()?;
    let _ = entry.delete_credential();
    Ok(())
}

/// Envía un correo (SMTP Gmail) con adjunto opcional. `from` es el remitente
/// configurado en Ajustes; `password` puede venir del frontend; si viene vacío
/// se usa el llavero. La conexión SMTP se reutiliza entre envíos.
/// ¿El archivo vive dentro de la carpeta permitida (temp o datos de la app)?
///
/// Ambos lados se canonicalizan: si el archivo no existe o no se puede
/// resolver, se rechaza. Comparar rutas sin canonicalizar permitiría colar
/// `..` y leer fuera de la carpeta.
fn path_esta_dentro(base: &std::path::Path, candidato: &std::path::Path) -> bool {
    let Ok(base) = base.canonicalize() else {
        return false;
    };
    let Ok(candidato) = candidato.canonicalize() else {
        return false;
    };
    candidato.starts_with(&base)
}

#[tauri::command(async)]
fn send_email(
    app: AppHandle,
    state: State<'_, Mailer>,
    from: String,
    to: String,
    subject: String,
    body: String,
    html: Option<String>,
    attachment_path: Option<String>,
    password: Option<String>,
) -> Result<(), String> {
    use lettre::message::{header::ContentType, Attachment, Mailbox, MultiPart, SinglePart};
    use lettre::transport::smtp::authentication::Credentials;
    use lettre::{Message, Transport};

    let from: Mailbox = from
        .trim()
        .parse()
        .map_err(|_| "Correo remitente no configurado o inválido. Configúralo en Ajustes.".to_string())?;
    let to: Mailbox = to.parse().map_err(|e| format!("Destinatario inválido: {e}"))?;

    let password = password
        .filter(|p| !p.is_empty())
        .or_else(keyring_gmail_password)
        .ok_or_else(|| {
            "Contraseña de aplicación de Gmail no configurada. Configúrala en Ajustes.".to_string()
        })?;
    // Gmail ignora los espacios en las contraseñas de aplicación, pero se limpian
    // por si quedaron al pegarlas (formato "xxxx xxxx xxxx xxxx").
    let password = password.replace(' ', "");

    // Texto simple más la versión con formato; el cliente de correo elige. El
    // logo va dentro del mensaje (`cid:logo-fica`, ver src/lib/correo-html.ts).
    let texto = SinglePart::plain(body);
    let contenido = match html.filter(|h| !h.trim().is_empty()) {
        Some(html) => {
            let logo = Attachment::new_inline("logo-fica".to_string()).body(
                include_bytes!("../icons/logo-correo.png").to_vec(),
                ContentType::parse("image/png").map_err(|e| e.to_string())?,
            );
            MultiPart::alternative().singlepart(texto).multipart(
                MultiPart::related()
                    .singlepart(SinglePart::html(html))
                    .singlepart(logo),
            )
        }
        None => MultiPart::mixed().singlepart(texto),
    };

    let message = match attachment_path {
        Some(path) => {
            // Solo se adjuntan archivos que la propia app dejó en temp o en su
            // carpeta de datos; nunca una ruta arbitraria del equipo.
            let ruta = std::path::PathBuf::from(path.trim());
            let permitido = [
                app.path().temp_dir().ok(),
                app.path().app_data_dir().ok(),
            ]
            .iter()
            .flatten()
            .any(|base| path_esta_dentro(base, &ruta));
            if !permitido {
                return Err(
                    "El adjunto debe estar en la carpeta temporal o de documentos de la app."
                        .to_string(),
                );
            }
            let bytes = std::fs::read(&ruta)
                .map_err(|e| format!("No se pudo leer el adjunto: {e}"))?;
            let file_name = ruta
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| "adjunto.pdf".into());
            let attachment = Attachment::new(file_name)
                .body(bytes, ContentType::parse("application/pdf").map_err(|e| e.to_string())?);

            Message::builder()
                .from(from.clone())
                .to(to)
                .subject(subject)
                .multipart(
                    MultiPart::mixed()
                        .multipart(contenido)
                        .singlepart(attachment),
                )
                .map_err(|e| e.to_string())?
        }
        None => Message::builder()
            .from(from.clone())
            .to(to)
            .subject(subject)
            .multipart(contenido)
            .map_err(|e| e.to_string())?,
    };

    let mut mailer = state.0.lock().map_err(|e| e.to_string())?;
    // La caché debe distinguir remitente y contraseña: antes solo comparaba la
    // contraseña, así que al cambiar el correo remitente se seguía usando la
    // cuenta anterior en la conexión SMTP.
    let cache_key = format!("{from}|{password}");

    let needs_build = match mailer.as_ref() {
        Some((stored, _)) => stored != &cache_key,
        None => true,
    };
    if needs_build {
        let transport = SmtpTransport::relay("smtp.gmail.com")
            .map_err(|e| format!("No se pudo preparar la conexión con Gmail: {e}"))?
            .credentials(Credentials::new(from.to_string(), password.clone()))
            // Evita que un servidor que no responde deje el envío colgado.
            .timeout(Some(std::time::Duration::from_secs(25)))
            .build();
        *mailer = Some((cache_key, transport));
    }

    let transport = &mailer
        .as_ref()
        .ok_or_else(|| "No se pudo preparar la conexión con Gmail.".to_string())?
        .1;
    transport
        .send(&message)
        .map_err(|e| format!("Gmail rechazó el envío: {e}"))?;
    Ok(())
}

/// ¿Este arranque lo hizo el instalador tras una actualización silenciosa? Solo
/// si la versión cambió y fue hace un momento; si no, la ventana se muestra.
fn debe_iniciar_oculta(nota: Option<&str>, version: &str, ahora: i64) -> bool {
    let Some((anterior, cuando)) = nota.and_then(|n| n.split_once('|')) else {
        return false;
    };
    let Ok(cuando) = cuando.parse::<i64>() else {
        return false;
    };
    anterior != version && (0..=START_HIDDEN_MAX_SECS).contains(&(ahora - cuando))
}

#[tauri::command]
fn set_update_ready(state: State<'_, UpdateReady>) {
    state.0.store(true, Ordering::SeqCst);
}

/// Deja todo listo para que el instalador cierre la app: el cierre es normal y,
/// si la ventana estaba cerrada, la versión nueva arranca en la bandeja.
#[tauri::command]
fn prepare_silent_install(
    app: AppHandle,
    state: State<'_, Store>,
    hidden: bool,
) -> Result<(), String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    if hidden {
        let nota = format!("{}|{}", app.package_info().version, unix_secs());
        db_kv_set(&conn, START_HIDDEN_KEY, &nota)?;
    }
    mark_clean_exit_db(&conn)
}

#[tauri::command]
fn cancel_silent_install(state: State<'_, Store>) -> Result<(), String> {
    let conn = state.0.lock().map_err(|e| e.to_string())?;
    db_kv_remove(&conn, START_HIDDEN_KEY)?;
    db_kv_set(&conn, "shutdown_clean", "0")
}

fn quit_app(app: &AppHandle) {
    app.state::<QuitState>().0.store(true, Ordering::SeqCst);
    mark_clean_exit_handle(app);
    if !app.state::<UpdateReady>().0.load(Ordering::SeqCst) {
        app.exit(0);
        return;
    }
    // La interfaz lanza el instalador, que termina este proceso. Si algo
    // falla, se sale igual.
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
    let _ = app.emit("quit-and-install", ());
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(10));
        app.exit(0);
    });
}

fn toggle_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if window.is_visible().unwrap_or(false) {
            let _ = window.hide();
            let _ = app.emit("window-hidden", ());
        } else {
            let _ = window.show();
            let _ = window.set_focus();
        }
    }
}

/// Registra el AppUserModelID (AUMID) de la app en el registro de Windows y
/// asocia el proceso actual al mismo identificador. Sin esto, el plugin de
/// notificaciones muestra el toast bajo la identidad de PowerShell cuando la
/// app se ejecuta sin instalar (dev o exe suelto). Es idempotente y no
/// requiere permisos de administrador (solo HKCU).
#[cfg(windows)]
mod aumid {
    use windows::core::PCWSTR;
    use windows::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_SET_VALUE,
        REG_OPTION_NON_VOLATILE, REG_SZ,
    };
    use windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;

    fn wide(value: &str) -> Vec<u16> {
        value.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn register(identifier: &str, display_name: &str) {
        // 1) Registra HKCU\Software\Classes\AppUserModelId\<identifier>
        //    con DisplayName, para que el Centro de notificaciones muestre
        //    el nombre e icono reales de la app (y no PowerShell).
        let key_path = wide(&format!(r"Software\Classes\AppUserModelId\{identifier}"));
        let mut key = HKEY::default();
        let rc = unsafe {
            RegCreateKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR::from_raw(key_path.as_ptr()),
                None,
                None,
                REG_OPTION_NON_VOLATILE,
                KEY_SET_VALUE,
                None,
                &mut key,
                None,
            )
        };
        if rc.is_ok() {
            let display = wide(display_name);
            let bytes = display.as_ptr() as *const u8;
            let byte_len = (display.len() * std::mem::size_of::<u16>()) as u32;
            unsafe {
                let _ = RegSetValueExW(
                    key,
                    PCWSTR::from_raw(wide("DisplayName").as_ptr()),
                    None,
                    REG_SZ,
                    Some(std::slice::from_raw_parts(bytes, byte_len as usize)),
                );
            }

            // Icono del toast: apunta al ejecutable de la app.
            if let Ok(exe) = std::env::current_exe() {
                let icon = wide(&exe.to_string_lossy().to_string());
                let bytes = icon.as_ptr() as *const u8;
                let byte_len = (icon.len() * std::mem::size_of::<u16>()) as u32;
                unsafe {
                    let _ = RegSetValueExW(
                        key,
                        PCWSTR::from_raw(wide("Icon").as_ptr()),
                        None,
                        REG_SZ,
                        Some(std::slice::from_raw_parts(bytes, byte_len as usize)),
                    );
                }
            }

            unsafe {
                let _ = RegCloseKey(key);
            }
        }

        // 2) Asocia este proceso al AUMID para que los toasts salgan con la app.
        let process_id = wide(identifier);
        unsafe {
            let _ = SetCurrentProcessExplicitAppUserModelID(PCWSTR::from_raw(process_id.as_ptr()));
        }
    }
}

fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let toggle = MenuItem::with_id(app, "toggle", "Mostrar / Ocultar ventana", true, None::<&str>)?;
    let sync = MenuItem::with_id(app, "sync", "Sincronizar ahora", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&toggle, &sync, &quit])?;

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .show_menu_on_left_click(false);

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder
        .on_menu_event(|app, event| match event.id().as_ref() {
            "quit" => quit_app(app),
            "sync" => {
                let _ = app.emit("sync-now", ());
            }
            "toggle" => toggle_window(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_window(tray.app_handle());
            }
        })
        .build(app)?;

    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            let conn = open_db(app.handle())
                .map_err(|e| tauri::Error::Io(std::io::Error::new(std::io::ErrorKind::Other, e)))?;
            let nota = db_kv_remove(&conn, START_HIDDEN_KEY).unwrap_or(None);
            let version = app.package_info().version.to_string();
            let oculta = debe_iniciar_oculta(nota.as_deref(), &version, unix_secs());
            app.manage(Store(Mutex::new(conn)));
            app.manage(QuitState(AtomicBool::new(false)));
            app.manage(UpdateReady(AtomicBool::new(false)));
            app.manage(Mailer(Mutex::new(None)));
            #[cfg(windows)]
            {
                aumid::register(&app.config().identifier, &app.package_info().name);
            }
            setup_tray(app.handle())?;
            if !oculta {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            match event {
                WindowEvent::CloseRequested { api, .. } => {
                    let quit = window.state::<QuitState>().0.load(Ordering::SeqCst);
                    if !quit {
                        api.prevent_close();
                        let _ = window.hide();
                        let _ = window.emit("window-hidden", ());
                    }
                }
                WindowEvent::Resized(_) => {}
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            greet,
            kv_get,
            kv_set,
            kv_remove,
            kv_list,
            get_instance_id,
            get_app_secret,
            set_app_secret,
            clear_app_secret,
            mark_clean_exit,
            startup_health,
            set_update_ready,
            prepare_silent_install,
            cancel_silent_install,
            set_autostart,
            get_autostart,
            save_export_temp,
            save_catalog_export,
            get_gmail_password,
            set_gmail_password,
            clear_gmail_password,
            get_gmail_email,
            set_gmail_email,
            clear_gmail_email,
            send_email,
            set_pc_master,
            get_pc_master,
            get_backup_dir,
            full_backup::get_full_backup_dir,
            full_backup::full_backup_save,
            share::share_pdf,
            get_hostname,
            save_pdf_document,
            get_documents_dir,
            open_folder,
            reveal_in_folder,
            historial_backup_save,
            historial_backup_get,
            historial_backup_stats,
            historial_backup_clear
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            if let RunEvent::ExitRequested { .. } = event {
                mark_clean_exit_handle(app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::{debe_iniciar_oculta, path_esta_dentro, safe_file_name};

    #[test]
    fn solo_inicia_oculta_justo_despues_de_actualizar() {
        assert!(debe_iniciar_oculta(Some("1.0.8|1000"), "1.0.9", 1020));
        // El instalador no llegó a cambiar la versión: la abrió una persona.
        assert!(!debe_iniciar_oculta(Some("1.0.8|1000"), "1.0.8", 1020));
        assert!(!debe_iniciar_oculta(Some("1.0.8|1000"), "1.0.9", 5000));
        assert!(!debe_iniciar_oculta(Some("roto"), "1.0.9", 1020));
        assert!(!debe_iniciar_oculta(None, "1.0.9", 1020));
    }

    #[test]
    fn safe_file_name_quita_rutas_y_caracteres_reservados() {
        assert_eq!(safe_file_name("../../evil.pdf", "x.pdf"), "evil.pdf");
        assert_eq!(safe_file_name(r"C:\Users\a\b.pdf", "x.pdf"), "b.pdf");
        assert_eq!(safe_file_name("a:b*c?.pdf", "x.pdf"), "bc.pdf");
    }

    #[test]
    fn safe_file_name_usa_fallback_si_queda_vacio() {
        assert_eq!(safe_file_name("", "export.pdf"), "export.pdf");
        assert_eq!(safe_file_name("...", "export.pdf"), "export.pdf");
    }

    #[test]
    fn safe_file_name_limita_la_longitud() {
        let largo = "a".repeat(300);
        assert_eq!(safe_file_name(&largo, "x.pdf").chars().count(), 120);
    }

    #[test]
    fn path_esta_dentro_solo_acepta_archivos_de_la_carpeta() {
        let base = std::env::temp_dir().join(format!("fica-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&base).unwrap();
        let dentro = base.join("ok.pdf");
        std::fs::write(&dentro, b"x").unwrap();
        let fuera = base
            .parent()
            .unwrap()
            .join(format!("fuera-{}.pdf", uuid::Uuid::new_v4()));
        std::fs::write(&fuera, b"x").unwrap();

        assert!(path_esta_dentro(&base, &dentro));
        assert!(!path_esta_dentro(&base, &fuera));
        assert!(!path_esta_dentro(&base, &base.join("../no-existe.pdf")));
        assert!(!path_esta_dentro(&base, &base.join("no-existe.pdf")));

        let _ = std::fs::remove_file(&dentro);
        let _ = std::fs::remove_file(&fuera);
        let _ = std::fs::remove_dir_all(&base);
    }
}
