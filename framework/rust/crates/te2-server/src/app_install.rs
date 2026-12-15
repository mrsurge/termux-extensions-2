//! Explicit installation of a single declarative user app. Never launches a worker.
use crate::{
    ApiResponse, AppState,
    app_catalog::AppCatalog,
    registry::{AppRegistry, AppRoot},
};
use anyhow::{Context, Result, ensure};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode, header},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{self, Cursor, Read},
    path::{Path, PathBuf},
};

const UPLOAD: usize = 32 * 1024 * 1024;
const EXPANDED: u64 = 128 * 1024 * 1024;
static INSTALL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

pub(crate) fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/apps/install",
            get(|State(state): State<AppState>| async move {
                let path =
                    Path::new(state.project_root()).join("app/android_shell/install-app.html");
                fs::read_to_string(path)
                    .map(Html)
                    .map_err(|_| StatusCode::NOT_FOUND)
            }),
        )
        .route("/api/apps/install/preview", post(preview))
        .route("/api/apps/install", post(install))
        .route("/api/apps/{id}/uninstall", post(uninstall))
        .layer(DefaultBodyLimit::max(UPLOAD))
}

fn retire_app(
    roots: &[AppRoot],
    id: &str,
    expected: &crate::registry::AppDefinition,
) -> Result<(PathBuf, PathBuf)> {
    let registry = AppRegistry::load(roots);
    let app = registry.get_app(id).context("App no longer installed")?;
    ensure!(
        app.app_id == id
            && app.source_kind == "user_local"
            && expected.source_kind == "user_local"
            && expected.app_id == id
            && expected.root_dir == app.root_dir
            && expected.raw_manifest == app.raw_manifest,
        "Only unchanged second-root apps can be uninstalled"
    );
    let root = &app.source_root;
    let src = root.join(&app.dir_name);
    ensure!(
        src == app.root_dir
            && src.parent() == Some(root.as_path())
            && src.symlink_metadata()?.is_dir()
            && app.manifest_path == src.join("manifest.json"),
        "Refusing indirect app path"
    );
    let trash = root.join("_uninstalled");
    if !trash.exists() {
        fs::create_dir(&trash)?;
    }
    ensure!(
        trash.symlink_metadata()?.is_dir(),
        "Invalid recovery directory"
    );
    let dest = trash.join(format!(
        "{}-{}",
        id,
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)?
            .as_nanos()
    ));
    publish(&src, &dest)?;
    Ok((src, dest))
}

async fn uninstall(
    State(state): State<AppState>,
    axum::extract::Path(id): axum::extract::Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if !valid_id(&id)
        || body.get("confirm").and_then(Value::as_str) != Some(id.as_str())
        || headers
            .get("sec-fetch-site")
            .is_some_and(|v| v != "same-origin")
    {
        return crate::json_error(StatusCode::BAD_REQUEST, "Confirm the selected app");
    }
    // Complete refresh or rollback even if the requesting launcher disconnects.
    let result = tokio::spawn(async move {
        let _install = INSTALL.lock().await;
        let reload = state.catalog_reload_gate.clone().lock_owned().await;
        let launch = state.catalog_launch_gate.clone().write_owned().await;
        ensure!(
            state.running_app_exact(&id).is_none(),
            "Close the app before uninstalling"
        );
        let expected = state
            .app_registry_snapshot()
            .get_app(&id)
            .cloned()
            .context("Unknown app")?;
        let roots = state.app_roots().to_vec();
        let (src, dest) =
            tokio::task::spawn_blocking(move || retire_app(&roots, &id, &expected)).await??;
        if let Err(error) =
            crate::apps_lifecycle::reload_locked(&state, reload, Some(&launch)).await
        {
            publish(&dest, &src)
                .with_context(|| format!("Refresh failed; recover app from {}", dest.display()))?;
            anyhow::bail!("App restored: {error}");
        }
        Ok::<_, anyhow::Error>(json!({"recovery_path":dest}))
    })
    .await;
    match result {
        Ok(Ok(data)) => Json(ApiResponse { ok: true, data }).into_response(),
        Ok(Err(error)) => crate::json_error(StatusCode::CONFLICT, &format!("{error:#}")),
        Err(_) => crate::json_error(StatusCode::INTERNAL_SERVER_ERROR, "Uninstall failed"),
    }
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 80
        && id.as_bytes()[0].is_ascii_alphanumeric()
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

fn archive_path(name: &str) -> Result<PathBuf> {
    let path = name.strip_suffix('/').unwrap_or(name);
    ensure!(
        path.len() <= 512
            && !path.contains(['\\', ':'])
            && !path.chars().any(char::is_control)
            && path.split('/').all(|part| !matches!(part, "" | "." | "..")),
        "Unsafe ZIP entry path"
    );
    Ok(PathBuf::from(path))
}

fn stage(bytes: &[u8], stage: &Path) -> Result<(PathBuf, Value)> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).context("Expected a ZIP archive")?;
    ensure!(
        !zip.is_empty() && zip.len() <= 4096,
        "Invalid ZIP entry count"
    );
    let mut entries = Vec::new();
    let mut manifests = Vec::new();
    let mut total = 0u64;
    let mut seen = std::collections::HashSet::new();
    for i in 0..zip.len() {
        let entry = zip.by_index(i)?;
        let path = archive_path(entry.name())?;
        ensure!(seen.insert(path.clone()), "Duplicate ZIP entry");
        let kind = entry.unix_mode().unwrap_or(0) & 0o170000;
        ensure!(
            kind == 0 || kind == if entry.is_dir() { 0o040000 } else { 0o100000 },
            "ZIP contains a link or special file"
        );
        total = total
            .checked_add(entry.size())
            .context("ZIP size overflow")?;
        ensure!(total <= EXPANDED, "Expanded ZIP exceeds 128 MiB");
        if path.file_name().is_some_and(|n| n == "manifest.json")
            && path.components().count() <= 2
            && !entry.is_dir()
        {
            manifests.push(path.clone());
        }
        entries.push(path);
    }
    ensure!(
        manifests.len() == 1,
        "ZIP must contain one app manifest.json at its root or in one enclosing folder"
    );
    let prefix = manifests[0].parent().context("Missing manifest parent")?;
    let app = stage.join("package");
    fs::create_dir(&app)?;
    let mut remaining = EXPANDED;
    for (i, path) in entries.iter().enumerate() {
        let rel = path
            .strip_prefix(prefix)
            .context("ZIP contains files outside the app folder")?;
        let mut entry = zip.by_index(i)?;
        let out = app.join(rel);
        if entry.is_dir() {
            fs::create_dir_all(out)?;
        } else {
            fs::create_dir_all(out.parent().context("Entry has no parent")?)?;
            let length = entry.size();
            let written = io::copy(
                &mut (&mut entry).take(remaining + 1),
                &mut fs::File::create_new(&out)?,
            )?;
            ensure!(
                written <= remaining && written == length,
                "Invalid expanded ZIP size"
            );
            remaining -= written;
            // Preserve only ordinary executable bits; never restore special modes.
            #[cfg(unix)]
            if entry.unix_mode().is_some_and(|mode| mode & 0o111 != 0) {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&out, fs::Permissions::from_mode(0o700))?;
            }
        }
    }
    ensure!(
        !app.join("native_build.json").exists(),
        "Native build declarations are not supported in launcher packages"
    );
    let catalog = AppCatalog::load(
        &[AppRoot {
            path: stage.to_owned(),
            source_kind: "user_local".into(),
        }],
        0,
    )?;
    let def = catalog
        .registry
        .apps()
        .first()
        .context("ZIP has no valid app")?;
    ensure!(
        def.raw_manifest
            .get("id")
            .and_then(Value::as_str)
            .is_some_and(valid_id),
        "Manifest requires a valid explicit app ID"
    );
    ensure!(def.enabled, "App is disabled in its manifest");
    Ok((
        app,
        json!({"id": def.app_id, "name": def.name, "version": def.raw_manifest.get("version")}),
    ))
}

fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn read_host_zip(body: &[u8]) -> Result<Bytes> {
    use crate::framework_services::common::{expand_user_path, home_dir};
    ensure!(body.len() <= 4096, "Package path too long");
    let name = std::str::from_utf8(body)?;
    let path = expand_user_path(name, &home_dir());
    ensure!(
        path.extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("zip")),
        "Choose a ZIP file"
    );
    ensure!(fs::metadata(&path)?.is_file(), "Choose a regular file");
    let file = fs::File::open(path)?;
    let metadata = file.metadata()?;
    ensure!(metadata.is_file(), "Choose a regular file");
    ensure!(metadata.len() <= UPLOAD as u64, "ZIP exceeds 32 MiB");
    let mut bytes = Vec::new();
    file.take(UPLOAD as u64 + 1).read_to_end(&mut bytes)?;
    ensure!(bytes.len() <= UPLOAD, "ZIP exceeds 32 MiB");
    Ok(bytes.into())
}

async fn package_bytes(headers: &HeaderMap, body: Bytes) -> Result<Bytes, Response> {
    if headers
        .get("sec-fetch-site")
        .is_some_and(|v| v != "same-origin")
    {
        return Err(crate::json_error(
            StatusCode::FORBIDDEN,
            "Use the installer on this host",
        ));
    }
    match headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
    {
        Some("application/zip") => Ok(body),
        Some("application/vnd.te2.zip-path") => {
            tokio::task::spawn_blocking(move || read_host_zip(&body))
                .await
                .map_err(|_| {
                    crate::json_error(StatusCode::INTERNAL_SERVER_ERROR, "Package read failed")
                })?
                .map_err(|e| crate::json_error(StatusCode::BAD_REQUEST, &e.to_string()))
        }
        _ => Err(crate::json_error(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "Expected a ZIP or host ZIP path",
        )),
    }
}

async fn preview(headers: HeaderMap, bytes: Bytes) -> Response {
    let bytes = match package_bytes(&headers, bytes).await {
        Ok(bytes) => bytes,
        Err(response) => return response,
    };
    let result = tokio::task::spawn_blocking(move || -> Result<Value> {
        let tmp = tempfile::tempdir()?;
        let (_, mut metadata) = stage(&bytes, tmp.path())?;
        metadata["sha256"] = json!(digest(&bytes));
        Ok(metadata)
    })
    .await;
    match result {
        Ok(Ok(data)) => Json(ApiResponse { ok: true, data }).into_response(),
        Ok(Err(err)) => crate::json_error(StatusCode::BAD_REQUEST, &format!("{err:#}")),
        Err(_) => crate::json_error(StatusCode::INTERNAL_SERVER_ERROR, "Package preview failed"),
    }
}

async fn install(State(state): State<AppState>, headers: HeaderMap, bytes: Bytes) -> Response {
    let bytes = match package_bytes(&headers, bytes).await {
        Ok(bytes) => bytes,
        Err(response) => return response,
    };
    if headers
        .get("x-te2-package-sha256")
        .and_then(|v| v.to_str().ok())
        != Some(digest(&bytes).as_str())
    {
        return crate::json_error(
            StatusCode::BAD_REQUEST,
            "Package differs from the confirmed preview",
        );
    }
    let _install = INSTALL.lock().await;
    let roots = state.app_roots().to_vec();
    let result = tokio::task::spawn_blocking(move || -> Result<(PathBuf, Value)> {
        let root = roots
            .iter()
            .find(|r| r.source_kind == "user_local")
            .context("No user app root configured")?;
        fs::create_dir_all(&root.path)?;
        let tmp = tempfile::Builder::new()
            .prefix("_install-")
            .tempdir_in(&root.path)?;
        let (app, metadata) = stage(&bytes, tmp.path())?;
        let id = metadata["id"].as_str().context("Missing app ID")?;
        let registry = AppRegistry::load(&roots);
        let staged = AppRegistry::load(&[AppRoot {
            path: tmp.path().to_owned(),
            source_kind: "user_local".into(),
        }]);
        let incoming = staged
            .get_app(id)
            .context("App declaration is not registered")?;
        ensure!(
            std::iter::once(id)
                .chain(incoming.id_aliases.iter().map(String::as_str))
                .all(|id| registry.get_app(id).is_none()),
            "App ID or alias is already installed"
        );
        let dest = root.path.join(id);
        publish(&app, &dest)?;
        Ok((dest, metadata))
    })
    .await;
    let (dest, mut data) = match result {
        Ok(Ok(value)) => value,
        Ok(Err(err)) => return crate::json_error(StatusCode::CONFLICT, &format!("{err:#}")),
        Err(_) => {
            return crate::json_error(StatusCode::INTERNAL_SERVER_ERROR, "Package install failed");
        }
    };
    if let Err(error) = crate::apps_lifecycle::reload_apps_data(&state).await {
        // The package is already installed. Report that fact rather than
        // deleting a path a concurrent catalog refresh could have published.
        data["refresh_error"] = json!(error);
        data["installed_path"] = json!(dest);
    }
    Json(ApiResponse { ok: true, data }).into_response()
}

#[cfg(any(target_os = "linux", target_os = "android"))]
fn publish(src: &Path, dest: &Path) -> Result<()> {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    let src = CString::new(src.as_os_str().as_bytes())?;
    let dest = CString::new(dest.as_os_str().as_bytes())?;
    // SAFETY: both arguments are valid NUL-terminated paths for the syscall.
    let status = unsafe {
        libc::syscall(
            libc::SYS_renameat2,
            libc::AT_FDCWD,
            src.as_ptr(),
            libc::AT_FDCWD,
            dest.as_ptr(),
            libc::RENAME_NOREPLACE,
        )
    };
    ensure!(
        status == 0,
        "Could not publish app without overwrite: {}",
        io::Error::last_os_error()
    );
    Ok(())
}

#[cfg(not(any(target_os = "linux", target_os = "android")))]
fn publish(_src: &Path, _dest: &Path) -> Result<()> {
    anyhow::bail!("Atomic no-overwrite app installation is not supported on this server platform")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::{ZipWriter, write::SimpleFileOptions};

    #[tokio::test]
    async fn host_zip_is_reread_before_install() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join("app name.ZIP");
        let body = Bytes::from(path.to_str().unwrap().to_owned());
        let mut headers = HeaderMap::new();
        headers.insert(
            header::CONTENT_TYPE,
            "application/vnd.te2.zip-path".parse().unwrap(),
        );
        fs::write(&path, b"one").unwrap();
        let initial = package_bytes(&headers, body.clone()).await.unwrap();
        assert_eq!(&initial[..], b"one");
        fs::write(&path, b"two").unwrap();
        assert_ne!(
            digest(&initial),
            digest(&package_bytes(&headers, body.clone()).await.unwrap())
        );
        headers.insert("sec-fetch-site", "cross-site".parse().unwrap());
        assert_eq!(
            package_bytes(&headers, body).await.unwrap_err().status(),
            StatusCode::FORBIDDEN
        );
        assert!(read_host_zip(b"not.zip.txt").is_err());
    }

    fn package(entries: &[(&str, &str)]) -> Vec<u8> {
        let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
        for (name, content) in entries {
            writer
                .start_file(*name, SimpleFileOptions::default())
                .unwrap();
            writer.write_all(content.as_bytes()).unwrap();
        }
        writer.finish().unwrap().into_inner()
    }

    const MANIFEST: &str = r#"{"id":"example-app","name":"Example","version":"1"}"#;

    #[test]
    fn retirement_preserves_files_and_rejects_builtin_and_redirected_trash() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("dev-folder");
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("manifest.json"), MANIFEST).unwrap();
        let mut roots = [AppRoot {
            path: root.path().to_owned(),
            source_kind: "builtin".into(),
        }];
        let id = "example-app";
        let registry = AppRegistry::load(&roots);
        assert!(retire_app(&roots, id, registry.get_app(id).unwrap()).is_err());
        roots[0].source_kind = "user_local".into();
        let registry = AppRegistry::load(&roots);
        let expected = registry.get_app(id).unwrap();
        #[cfg(unix)]
        {
            let trash = root.path().join("_uninstalled");
            std::os::unix::fs::symlink(&dir, &trash).unwrap();
            assert!(retire_app(&roots, id, expected).is_err());
            fs::remove_file(trash).unwrap();
        }
        let (_, dest) = retire_app(&roots, id, expected).unwrap();
        assert_eq!(
            fs::read_to_string(dest.join("manifest.json")).unwrap(),
            MANIFEST
        );
        assert!(AppRegistry::load(&roots).get_app(id).is_none());
    }

    #[test]
    fn previews_root_and_wrapped_app_without_running_files() {
        for prefix in ["", "wrapper/"] {
            let tmp = tempfile::tempdir().unwrap();
            let manifest = format!("{prefix}manifest.json");
            let script = format!("{prefix}setup.sh");
            let bytes = package(&[(&manifest, MANIFEST), (&script, "touch launched")]);
            let (app, info) = stage(&bytes, tmp.path()).unwrap();
            assert_eq!(info["id"], "example-app");
            assert!(app.join("setup.sh").is_file());
            assert!(!app.join("launched").exists());
        }
    }

    #[test]
    fn rejects_traversal_and_extra_package_roots() {
        for entries in [
            vec![("manifest.json", MANIFEST), ("../escape", "bad")],
            vec![("wrapped/manifest.json", MANIFEST), ("extra.txt", "bad")],
            vec![
                ("one/manifest.json", MANIFEST),
                ("two/manifest.json", MANIFEST),
            ],
            vec![("manifest.json", MANIFEST), ("native_build.json", "{}")],
        ] {
            let tmp = tempfile::tempdir().unwrap();
            assert!(stage(&package(&entries), tmp.path()).is_err());
        }
    }

    #[cfg(any(target_os = "linux", target_os = "android"))]
    #[test]
    fn publish_refuses_even_an_empty_existing_destination() {
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("src");
        let dest = tmp.path().join("dest");
        fs::create_dir(&src).unwrap();
        fs::create_dir(&dest).unwrap();
        assert!(publish(&src, &dest).is_err());
        assert!(src.exists());
        fs::remove_dir(&dest).unwrap();
        publish(&src, &dest).unwrap();
        assert!(dest.is_dir());
    }
}
