mod android_assets;
mod app_catalog;
mod app_intent_pipe;
mod app_policy;
mod app_proxy;
mod app_worker_pipe_bridge;
mod apps_lifecycle;
mod app_install;
mod console_policy;
#[path = "../../../../asset_gzip.rs"]
mod asset_gzip;
mod framework_services;
mod frontend_assets;
mod launcher;
#[cfg(feature = "native-mcp")]
mod native_mcp;
#[cfg(feature = "native-mcp")]
mod native_mcp_console;
#[cfg(all(feature = "native-mcp", feature = "ferrous-framework-native"))]
mod native_mcp_fws;
#[cfg(feature = "native-mcp")]
mod native_mcp_http_compat;
#[cfg(feature = "native-mcp")]
mod native_mcp_live_console;
#[cfg(feature = "native-mcp")]
mod native_mcp_scaffold;
#[cfg(all(feature = "native-mcp", feature = "ferrous-framework-native"))]
mod native_mcp_sidebar;
mod native_selection;
mod network_exposure;
mod proxy_shell;
mod proxy_transport;
mod registry;
mod runtime;
mod runtime_bridge;
#[cfg(feature = "ferrous-framework-native")]
mod runtime_debug_http;
#[cfg(feature = "ferrous-framework-native")]
mod runtime_debug_pipe;
mod sio_proxy;
mod te2_paths;

use anyhow::{Context, Result};
use axum::{
    Json, Router,
    body::Body,
    extract::State,
    http::{StatusCode, header},
    middleware,
    response::{IntoResponse, Response},
    routing::get,
};
#[cfg(feature = "ferrous-framework-native")]
use ferrous_framework::{FerrousNativeHost, FerrousNativeHostConfig, FerrousNativeManager};
use launcher::LaunchStore;
use network_exposure::{NetworkConnectionInfo, NetworkExposurePolicy};
use registry::{AppRegistry, AppRoot};
use serde::Serialize;
use serde_json::{Map as JsonMap, Value, json};
use socket2::{Domain, Protocol, Socket, Type};
use socketioxide::SocketIo;
use std::{
    collections::HashMap,
    env,
    ffi::OsStr,
    net::{IpAddr, SocketAddr},
    path::PathBuf,
    sync::{Arc, RwLock as StdRwLock},
};
use tokio::{
    sync::{Notify, RwLock as AsyncRwLock, broadcast},
    task::JoinSet,
    time::{Duration, timeout},
};
use tower_http::trace::TraceLayer;
use tracing::{info, warn};
use tracing_subscriber::{EnvFilter, fmt};

const APP_ID: &str = "te2";
const APPS_EVENT_CHANNEL_CAPACITY: usize = 64;
const BUILD_INFO_SCHEMA_VERSION: u8 = 1;

const BUILD_FEATURES: &[&str] = &[
    #[cfg(feature = "ferrous-framework-native")]
    "ferrous-framework-native",
    #[cfg(feature = "native-mcp")]
    "native-mcp",
];

// Shared server state: config is immutable per process, while the reqwest
// client owns reusable connection state for dynamic app proxying.
#[derive(Clone)]
pub(crate) struct AppState {
    config: Arc<ServerConfig>,
    instance_id: Arc<str>,
    http_client: reqwest::Client,
    catalog: Arc<StdRwLock<Arc<app_catalog::AppCatalog>>>,
    catalog_launch_gate: Arc<AsyncRwLock<()>>,
    catalog_reload_gate: Arc<tokio::sync::Mutex<()>>,
    native_selector: Option<Arc<native_selection::NativeSelectionClient>>,
    running_apps: Arc<StdRwLock<HashMap<String, runtime::RunningApp>>>,
    launch_store: Arc<LaunchStore>,
    #[cfg_attr(not(feature = "ferrous-framework-native"), allow(dead_code))]
    service_scheduler: framework_services::scheduler::FrameworkServiceScheduler,
    readiness_store: Arc<AsyncRwLock<HashMap<String, JsonMap<String, Value>>>>,
    apps_events: broadcast::Sender<apps_lifecycle::AppsEvent>,
    fws_bridge: Arc<FwsBridgeConfig>,
    te2_runtime_bridge: Arc<Te2RuntimeBridgeConfig>,
}

impl AppState {
    pub(crate) fn project_root(&self) -> &str {
        &self.config.project_root
    }

    pub(crate) fn instance_id(&self) -> &str {
        &self.instance_id
    }

    pub(crate) fn app_roots(&self) -> &[AppRoot] {
        &self.config.app_roots
    }

    pub(crate) fn framework_url(&self) -> String {
        self.config.framework_url()
    }

    pub(crate) fn framework_port(&self) -> u16 {
        self.config.port
    }

    pub(crate) fn http_client(&self) -> &reqwest::Client {
        &self.http_client
    }

    pub(crate) fn catalog_snapshot(&self) -> Arc<app_catalog::AppCatalog> {
        self.catalog
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    pub(crate) fn app_registry_snapshot(&self) -> AppRegistry {
        self.catalog_snapshot().registry.clone()
    }

    pub(crate) fn publish_catalog(&self, catalog: app_catalog::AppCatalog) {
        *self.catalog.write().unwrap_or_else(|e| e.into_inner()) = Arc::new(catalog);
    }

    pub(crate) fn running_apps_snapshot(&self) -> Vec<runtime::RunningApp> {
        let mut apps = self
            .running_apps
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .values()
            .cloned()
            .collect::<Vec<_>>();
        apps.sort_by(|left, right| left.app_id.cmp(&right.app_id));
        apps
    }

    pub(crate) fn running_app_for_id(&self, app_id: &str) -> Option<runtime::RunningApp> {
        let registry = self.app_registry_snapshot();
        let canonical_app_id = registry.canonical_app_id(app_id.trim())?;
        self.running_app_exact(canonical_app_id)
    }

    pub(crate) fn running_app_exact(&self, app_id: &str) -> Option<runtime::RunningApp> {
        self.running_apps
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .get(app_id)
            .cloned()
    }

    #[cfg(feature = "ferrous-framework-native")]
    pub(crate) fn replace_running_apps(&self, apps: Vec<runtime::RunningApp>) {
        *self.running_apps.write().unwrap_or_else(|e| e.into_inner()) = apps
            .into_iter()
            .map(|app| (app.app_id.clone(), app))
            .collect();
    }

    #[cfg(feature = "ferrous-framework-native")]
    pub(crate) fn upsert_running_app(&self, mut app: runtime::RunningApp) {
        let registry = self.app_registry_snapshot();
        let Some(canonical_app_id) = registry.canonical_app_id(&app.app_id) else {
            return;
        };
        app.app_id = canonical_app_id.to_owned();
        let mut running = self
            .running_apps
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        upsert_running_app_entry(&mut running, canonical_app_id, app);
    }

    pub(crate) fn remove_running_app(&self, app_id: &str, shell_id: Option<&str>) -> bool {
        let registry = self.app_registry_snapshot();
        let Some(canonical_app_id) = registry.canonical_app_id(app_id.trim()) else {
            return false;
        };
        let mut running = self
            .running_apps
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        remove_running_app_entry(&mut running, canonical_app_id, shell_id)
    }

    pub(crate) fn launch_store(&self) -> &Arc<LaunchStore> {
        &self.launch_store
    }

    #[cfg_attr(not(feature = "ferrous-framework-native"), allow(dead_code))]
    pub(crate) fn service_scheduler(
        &self,
    ) -> &framework_services::scheduler::FrameworkServiceScheduler {
        &self.service_scheduler
    }

    pub(crate) fn readiness_store(
        &self,
    ) -> &Arc<AsyncRwLock<HashMap<String, JsonMap<String, Value>>>> {
        &self.readiness_store
    }

    pub(crate) fn apps_events(&self) -> &broadcast::Sender<apps_lifecycle::AppsEvent> {
        &self.apps_events
    }

    pub(crate) fn fws_child_env(&self) -> &HashMap<String, String> {
        &self.fws_bridge.child_env
    }

    pub(crate) fn fws_upstream_base_url(&self) -> &str {
        &self.fws_bridge.upstream_base_url
    }

    pub(crate) fn te2_runtime_upstream_base_url(&self) -> &str {
        &self.te2_runtime_bridge.upstream_base_url
    }
}

#[cfg(any(feature = "ferrous-framework-native", test))]
fn upsert_running_app_entry(
    running: &mut HashMap<String, runtime::RunningApp>,
    canonical_app_id: &str,
    app: runtime::RunningApp,
) {
    match running.get(canonical_app_id) {
        Some(existing) if existing.updated_at > app.updated_at => {}
        _ => {
            running.insert(canonical_app_id.to_owned(), app);
        }
    }
}

fn remove_running_app_entry(
    running: &mut HashMap<String, runtime::RunningApp>,
    canonical_app_id: &str,
    shell_id: Option<&str>,
) -> bool {
    if shell_id.is_some_and(|shell_id| {
        running
            .get(canonical_app_id)
            .is_some_and(|app| app.shell_id != shell_id)
    }) {
        return false;
    }
    running.remove(canonical_app_id).is_some()
}

#[derive(Clone)]
struct FwsBridgeConfig {
    upstream_base_url: String,
    child_env: HashMap<String, String>,
}

#[derive(Clone)]
struct Te2RuntimeBridgeConfig {
    upstream_base_url: String,
}

#[derive(Debug)]
struct ServerConfig {
    host: String,
    bind_hosts: Vec<IpAddr>,
    internal_host: IpAddr,
    network_policy: NetworkExposurePolicy,
    port: u16,
    project_root: String,
    app_roots: Vec<AppRoot>,
}

struct FwsBridgeRuntime {
    config: FwsBridgeConfig,
    #[cfg(feature = "ferrous-framework-native")]
    host: Option<FerrousNativeHost>,
}

#[derive(Serialize)]
struct HealthResponse {
    status: &'static str,
    app: &'static str,
    version: &'static str,
    #[serde(rename = "instanceId")]
    instance_id: String,
    host: String,
    #[serde(rename = "bindHosts")]
    bind_hosts: Vec<String>,
    #[serde(rename = "frameworkUrl")]
    framework_url: String,
    port: u16,
    project_root: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BuildInfo {
    schema_version: u8,
    name: &'static str,
    version: &'static str,
    target: BuildTarget,
    features: &'static [&'static str],
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BuildTarget {
    architecture: &'static str,
    operating_system: &'static str,
}

#[derive(Serialize)]
pub(crate) struct ApiResponse<T: Serialize> {
    pub(crate) ok: bool,
    pub(crate) data: T,
}

#[tokio::main]
async fn main() -> Result<()> {
    if print_build_info_if_requested()? {
        return Ok(());
    }
    init_tracing();

    // Process bootstrap owns environment-derived configuration and this server's
    // server lifetime. The shared Python framework process is not managed here.
    let config = Arc::new(ServerConfig::from_env()?);
    let public_framework_url = config.framework_url();
    let bind_addrs = config.socket_addrs();
    let listeners = bind_tcp_listeners(&bind_addrs)?;
    #[cfg(feature = "ferrous-framework-native")]
    runtime_debug_http::initialize(config.port, &public_framework_url)?;
    let fws_bridge_runtime = start_fws_bridge(&config, &public_framework_url)?;
    let http_client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .context("failed to build HTTP proxy client")?;
    let bootstrap_catalog = app_catalog::AppCatalog::bootstrap(&config.app_roots);
    let bootstrap_running_apps = apps_lifecycle::discover_running_apps(&bootstrap_catalog.registry);
    let sio_routes = &bootstrap_catalog.routes;
    let sio_mounts = sio_routes.mount_paths();
    let (apps_events, _) = broadcast::channel(APPS_EVENT_CHANNEL_CAPACITY);
    info!(
        route_count = sio_routes.route_count(),
        mount_count = sio_mounts.len(),
        mounts = ?sio_mounts,
        "loaded manifest Socket.IO proxy routes"
    );
    let fws_bridge_config = fws_bridge_runtime.config.clone();
    #[cfg(feature = "ferrous-framework-native")]
    let launch_store = Arc::new(LaunchStore::new(
        fws_bridge_runtime
            .host
            .as_ref()
            .map(FerrousNativeHost::manager),
    ));
    #[cfg(not(feature = "ferrous-framework-native"))]
    let launch_store = Arc::new(LaunchStore::default());
    let te2_runtime_bridge = load_te2_runtime_bridge_config();
    let native_selector = native_selection::NativeSelectionClient::new(
        &te2_runtime_bridge.upstream_base_url,
        &env::var("TE2_RUNTIME_OWNER_KEY").unwrap_or_default(),
    )
    .ok()
    .map(Arc::new);
    let state = AppState {
        config,
        instance_id: Arc::from(new_instance_id()?),
        http_client,
        catalog: Arc::new(StdRwLock::new(Arc::new(bootstrap_catalog))),
        catalog_launch_gate: Arc::new(AsyncRwLock::new(())),
        catalog_reload_gate: Arc::new(tokio::sync::Mutex::new(())),
        native_selector,
        running_apps: Arc::new(StdRwLock::new(
            bootstrap_running_apps
                .into_iter()
                .map(|app| (app.app_id.clone(), app))
                .collect(),
        )),
        launch_store,
        service_scheduler: framework_services::scheduler::FrameworkServiceScheduler::default(),
        readiness_store: Arc::new(AsyncRwLock::new(HashMap::new())),
        apps_events,
        fws_bridge: Arc::new(fws_bridge_config.clone()),
        te2_runtime_bridge: Arc::new(te2_runtime_bridge),
    };
    #[cfg(feature = "ferrous-framework-native")]
    apps_lifecycle::start_fws_lifecycle_app_bridge(
        state.clone(),
        fws_bridge_runtime
            .host
            .as_ref()
            .map(FerrousNativeHost::manager),
    );
    #[cfg(feature = "native-mcp")]
    let mcp_cancellation = tokio_util::sync::CancellationToken::new();
    #[cfg(feature = "native-mcp")]
    let app = build_router_with_mcp(state, mcp_cancellation.clone());
    #[cfg(not(feature = "native-mcp"))]
    let app = build_router(state);
    let shutdown_notify = Arc::new(Notify::new());
    let mut servers = JoinSet::new();

    info!(bind_addresses = ?bind_addrs, internal_framework_url = %public_framework_url, "starting TE2 framework server");
    for listener in listeners {
        let server_shutdown = shutdown_notify.clone();
        let listener_app = app.clone();
        servers.spawn(async move {
            axum::serve(
                listener,
                listener_app.into_make_service_with_connect_info::<NetworkConnectionInfo>(),
            )
            .with_graceful_shutdown(async move {
                server_shutdown.notified().await;
            })
            .await
        });
    }

    wait_for_shutdown_signal().await;
    info!("TE2 framework server shutdown signal received");
    #[cfg(feature = "native-mcp")]
    mcp_cancellation.cancel();
    shutdown_fws_tree(&fws_bridge_runtime).await;
    shutdown_notify.notify_waiters();
    match timeout(Duration::from_secs(10), async {
        while let Some(result) = servers.join_next().await {
            match result {
                Ok(Ok(())) => {}
                Ok(Err(error)) => warn!(%error, "HTTP server failed during shutdown"),
                Err(error) => warn!(%error, "HTTP server task failed during shutdown"),
            }
        }
    })
    .await
    {
        Ok(()) => {}
        Err(_) => {
            servers.abort_all();
            warn!("HTTP server graceful shutdown timed out");
        }
    }
    close_fws_bridge(fws_bridge_runtime).await;
    Ok(())
}

fn print_build_info_if_requested() -> Result<bool> {
    let args = env::args_os().skip(1).collect::<Vec<_>>();
    if args.len() != 1 {
        return Ok(false);
    }
    if args[0] == OsStr::new("--version") {
        let info = build_info();
        println!("{} {}", info.name, info.version);
    } else if args[0] == OsStr::new("--build-info") {
        println!("{}", serde_json::to_string(&build_info())?);
    } else {
        return Ok(false);
    }
    Ok(true)
}

fn build_info() -> BuildInfo {
    BuildInfo {
        schema_version: BUILD_INFO_SCHEMA_VERSION,
        name: "te2-server",
        version: env!("CARGO_PKG_VERSION"),
        target: BuildTarget {
            architecture: env::consts::ARCH,
            operating_system: env::consts::OS,
        },
        features: BUILD_FEATURES,
    }
}

#[cfg(feature = "native-mcp")]
fn build_router_with_mcp(
    state: AppState,
    cancellation: tokio_util::sync::CancellationToken,
) -> Router {
    build_router_base_with_mcp(state, cancellation)
}

#[cfg(not(feature = "native-mcp"))]
fn build_router(state: AppState) -> Router {
    build_router_base_with_mcp(state)
}

fn build_router_base_with_mcp(
    state: AppState,
    #[cfg(feature = "native-mcp")] cancellation: tokio_util::sync::CancellationToken,
) -> Router {
    let (socket_layer, io) = SocketIo::builder().with_state(state.clone()).build_layer();
    register_socket_namespaces(&io);
    let network_policy = state.config.network_policy.clone();

    let router = Router::new()
        // Host/frontend compatibility surface.
        .merge(frontend_assets::router())
        .merge(android_assets::router())
        .route("/api/health", get(health))
        .merge(console_policy::router())
        .merge(framework_services::router())
        .merge(runtime_bridge::router())
        .merge(apps_lifecycle::router())
        .merge(app_proxy::router());

    #[cfg(feature = "ferrous-framework-native")]
    let router = router.merge(runtime_debug_http::router());
    #[cfg(feature = "native-mcp")]
    let router = router.merge(native_mcp::router(state.clone(), cancellation));
    router
        .layer(middleware::from_fn_with_state(
            state.clone(),
            app_proxy::dynamic_sio_proxy,
        ))
        .with_state(state)
        .layer(socket_layer)
        .layer(middleware::from_fn_with_state(
            network_policy,
            network_exposure::enforce_network_exposure,
        ))
        .layer(TraceLayer::new_for_http())
}

fn register_socket_namespaces(io: &SocketIo) {
    // Socket.IO is present now so route shape is stable while raw app aliases
    // and service proxying are implemented in later phases.
    io.ns(
        "/",
        |_socket: socketioxide::extract::SocketRef| async move {},
    );
    io.ns(
        "/apps",
        |_socket: socketioxide::extract::SocketRef| async move {},
    );
}

async fn health(State(state): State<AppState>) -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "ok",
        app: APP_ID,
        version: env!("CARGO_PKG_VERSION"),
        instance_id: state.instance_id().to_owned(),
        host: state.config.host.clone(),
        bind_hosts: state
            .config
            .bind_hosts
            .iter()
            .map(ToString::to_string)
            .collect(),
        framework_url: state.config.framework_url(),
        port: state.config.port,
        project_root: state.config.project_root.clone(),
    })
}

fn new_instance_id() -> Result<String> {
    let mut bytes = [0_u8; 16];
    getrandom::fill(&mut bytes).context("failed to generate framework instance id")?;
    let mut value = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        use std::fmt::Write as _;
        let _ = write!(value, "{byte:02x}");
    }
    Ok(value)
}

pub(crate) fn json_error(status: StatusCode, error: &str) -> Response {
    let body = Body::from(json!({ "ok": false, "error": error }).to_string());
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json")
        .body(body)
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}
impl ServerConfig {
    fn from_env() -> Result<Self> {
        // Environment names mirror the Python bootstrap contract so the server
        // can run side-by-side with the existing framework during development.
        let host = env::var("TE2_SERVER_HOST").unwrap_or_else(|_| "127.0.0.1".to_owned());
        let bind_hosts = bind_hosts_from_env(&host)?;
        let internal_host = internal_host_from_env(&bind_hosts)?;
        let network_policy = NetworkExposurePolicy::from_env()?;
        let port = env::var("TE2_SERVER_PORT")
            .unwrap_or_else(|_| env::var("TE_PORT").unwrap_or_else(|_| "8089".to_owned()))
            .parse::<u16>()
            .context("TE2_SERVER_PORT must be a valid u16 port")?;
        let project_root = env::var("TE2_SERVER_PROJECT_ROOT").unwrap_or_else(|_| {
            env::current_dir()
                .unwrap_or_else(|_| PathBuf::from("."))
                .display()
                .to_string()
        });
        let app_roots = app_roots_from_env(&project_root);
        Ok(Self {
            host,
            bind_hosts,
            internal_host,
            network_policy,
            port,
            project_root,
            app_roots,
        })
    }

    fn socket_addrs(&self) -> Vec<SocketAddr> {
        self.bind_hosts
            .iter()
            .copied()
            .map(|host| SocketAddr::new(host, self.port))
            .collect()
    }

    fn framework_url(&self) -> String {
        format_http_url(self.internal_host, self.port)
    }
}

fn bind_hosts_from_env(fallback_host: &str) -> Result<Vec<IpAddr>> {
    let raw_hosts = match env::var("TE2_SERVER_BIND_HOSTS") {
        Ok(raw) => serde_json::from_str::<Vec<String>>(&raw)
            .context("TE2_SERVER_BIND_HOSTS must be a JSON string array")?,
        Err(env::VarError::NotPresent) => vec![fallback_host.to_owned()],
        Err(error) => return Err(error).context("failed to read TE2_SERVER_BIND_HOSTS"),
    };
    if raw_hosts.is_empty() {
        anyhow::bail!("TE2_SERVER_BIND_HOSTS must contain at least one address");
    }
    let mut hosts = Vec::with_capacity(raw_hosts.len());
    for raw in raw_hosts {
        let host = raw
            .parse::<IpAddr>()
            .with_context(|| format!("invalid bind address in TE2_SERVER_BIND_HOSTS: {raw}"))?;
        if !hosts.contains(&host) {
            hosts.push(host);
        }
    }
    Ok(hosts)
}

fn internal_host_from_env(bind_hosts: &[IpAddr]) -> Result<IpAddr> {
    if let Ok(raw) = env::var("TE2_SERVER_INTERNAL_HOST") {
        return raw
            .parse::<IpAddr>()
            .context("TE2_SERVER_INTERNAL_HOST must be an exact IP address");
    }
    if bind_hosts.iter().any(
        |host| matches!(host, IpAddr::V4(value) if value.is_unspecified() || value.is_loopback()),
    ) {
        return Ok(IpAddr::V4(std::net::Ipv4Addr::LOCALHOST));
    }
    if bind_hosts.iter().any(
        |host| matches!(host, IpAddr::V6(value) if value.is_unspecified() || value.is_loopback()),
    ) {
        return Ok(IpAddr::V6(std::net::Ipv6Addr::LOCALHOST));
    }
    Ok(bind_hosts[0])
}

fn format_http_url(host: IpAddr, port: u16) -> String {
    match host {
        IpAddr::V4(host) => format!("http://{host}:{port}"),
        IpAddr::V6(host) => format!("http://[{host}]:{port}"),
    }
}

fn bind_tcp_listeners(addrs: &[SocketAddr]) -> Result<Vec<tokio::net::TcpListener>> {
    addrs.iter().copied().map(bind_tcp_listener).collect()
}

fn bind_tcp_listener(addr: SocketAddr) -> Result<tokio::net::TcpListener> {
    let socket = Socket::new(Domain::for_address(addr), Type::STREAM, Some(Protocol::TCP))
        .with_context(|| format!("failed to create listener socket for {addr}"))?;
    socket
        .set_reuse_address(true)
        .with_context(|| format!("failed to configure listener socket for {addr}"))?;
    if addr.is_ipv6() {
        socket
            .set_only_v6(true)
            .with_context(|| format!("failed to isolate IPv6 listener {addr}"))?;
    }
    socket
        .bind(&addr.into())
        .with_context(|| format!("failed to bind {addr}"))?;
    socket
        .listen(1024)
        .with_context(|| format!("failed to listen on {addr}"))?;
    socket
        .set_nonblocking(true)
        .with_context(|| format!("failed to make listener nonblocking for {addr}"))?;
    let listener: std::net::TcpListener = socket.into();
    tokio::net::TcpListener::from_std(listener)
        .with_context(|| format!("failed to register listener with Tokio for {addr}"))
}

fn app_roots_from_env(project_root: &str) -> Vec<AppRoot> {
    // App-root order is part of registry semantics: builtin apps first, then
    // user-local wrappers, then any explicit extra roots.
    let raw_paths = env::var_os("TE2_SERVER_APP_ROOTS")
        .map(|raw| env::split_paths(&raw).collect::<Vec<_>>())
        .unwrap_or_else(|| {
            vec![
                PathBuf::from(project_root).join("app").join("apps"),
                te2_paths::data_home().join("apps"),
            ]
        });
    raw_paths
        .into_iter()
        .enumerate()
        .map(|(index, path)| AppRoot {
            source_kind: match index {
                0 => "builtin".to_owned(),
                1 => "user_local".to_owned(),
                other => format!("extra_{other}"),
            },
            path,
        })
        .collect()
}

fn load_te2_runtime_bridge_config() -> Te2RuntimeBridgeConfig {
    let upstream_base_url = env::var("TE2_RUNTIME_BRIDGE_URL").unwrap_or_default();
    Te2RuntimeBridgeConfig { upstream_base_url }
}

fn start_fws_bridge(config: &ServerConfig, public_framework_url: &str) -> Result<FwsBridgeRuntime> {
    #[cfg(not(feature = "ferrous-framework-native"))]
    {
        let _ = (config, public_framework_url);
        return Ok(FwsBridgeRuntime {
            config: FwsBridgeConfig {
                upstream_base_url: String::new(),
                child_env: HashMap::new(),
            },
        });
    }

    #[cfg(feature = "ferrous-framework-native")]
    {
        let _ = config;
        let mut host_env = env::vars().collect::<HashMap<_, _>>();
        host_env.insert(
            "TE_FRAMEWORK_URL".to_owned(),
            public_framework_url.to_owned(),
        );
        host_env.insert(
            "FRAMEWORK_SHELLS_FWS_SOCKETIO_URL".to_owned(),
            public_framework_url.to_owned(),
        );
        let manager = FerrousNativeManager::try_with_env_map(&host_env)
            .context("failed to initialize Ferrous native manager")?;
        let host = FerrousNativeHost::spawn_with_manager(
            FerrousNativeHostConfig {
                host: "127.0.0.1".to_owned(),
                port: 0,
                // The native host is bound to loopback and published through this server.
                // Public callers hit the framework facade, not the internal host directly.
                require_auth: false,
            },
            manager,
        )
        .context("failed to start Ferrous native FWS bridge host")?;
        let upstream_base_url = host.url();
        let mut child_env = host.child_env_overlay();
        // Framework startup owns this opt-in; app manifests cannot elevate it.
        let runtime_debug = env::var("TE2_RUNTIME_DEBUG")
            .map(|value| {
                matches!(
                    value.trim().to_ascii_lowercase().as_str(),
                    "1" | "true" | "yes" | "on"
                )
            })
            .unwrap_or(false);
        child_env.insert(
            "TE2_RUNTIME_DEBUG".to_owned(),
            if runtime_debug { "1" } else { "0" }.to_owned(),
        );
        child_env.insert(
            "FRAMEWORK_SHELLS_FWS_SOCKETIO_URL".to_owned(),
            public_framework_url.to_owned(),
        );
        child_env.insert(
            "TE_FRAMEWORK_URL".to_owned(),
            public_framework_url.to_owned(),
        );
        info!(
            public_framework_url,
            upstream_base_url, "started Ferrous native FWS bridge host"
        );
        Ok(FwsBridgeRuntime {
            config: FwsBridgeConfig {
                upstream_base_url,
                child_env,
            },
            host: Some(host),
        })
    }
}

async fn close_fws_bridge(runtime: FwsBridgeRuntime) {
    let _ = &runtime;
    #[cfg(feature = "ferrous-framework-native")]
    if let Some(host) = runtime.host {
        match tokio::task::spawn_blocking(move || host.close_blocking()).await {
            Ok(Ok(())) => {}
            Ok(Err(error)) => warn!(%error, "failed to close Ferrous FWS bridge host"),
            Err(error) => warn!(%error, "Ferrous FWS bridge host shutdown task failed"),
        }
    }
}

async fn shutdown_fws_tree(runtime: &FwsBridgeRuntime) {
    let _ = runtime;

    // Framework shutdown delegates process ownership to FWS. App-specific quit
    // still uses the app-group endpoint; full framework teardown enters the
    // native Ferrous tree hook before Axum closes the public facade.
    #[cfg(feature = "ferrous-framework-native")]
    if let Some(host) = runtime.host.as_ref() {
        let manager = host.manager();
        match tokio::task::spawn_blocking(move || manager.shutdown_tree_blocking(Vec::new())).await
        {
            Ok(Ok(result)) => info!(
                ok = result.ok,
                kind = %result.kind,
                target = %result.target,
                elapsed_ms = result.elapsed_ms,
                root_pids = ?result.root_pids,
                total = result.stats.total,
                terminated = result.stats.terminated,
                clean_exits = result.stats.clean_exits,
                force_killed = result.stats.force_killed,
                errors = ?result.stats.errors,
                "Ferrous native FWS shutdown tree completed"
            ),
            Ok(Err(error)) => warn!(%error, "failed to run Ferrous native FWS shutdown tree"),
            Err(error) => warn!(%error, "Ferrous native FWS shutdown tree task failed"),
        }
    } else {
        warn!("Ferrous native FWS bridge host is unavailable; skipping FWS shutdown tree");
    }
}

fn init_tracing() {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    fmt().with_env_filter(filter).init();
}

async fn wait_for_shutdown_signal() {
    // The server handles its own process shutdown only; it must not restart or
    // manage the shared Python framework server.
    let ctrl_c = async {
        if let Err(error) = tokio::signal::ctrl_c().await {
            warn!(%error, "failed to install Ctrl-C handler");
        }
    };

    #[cfg(unix)]
    {
        let terminate = async {
            match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
                Ok(mut signal) => {
                    signal.recv().await;
                }
                Err(error) => warn!(%error, "failed to install SIGTERM handler"),
            }
        };
        tokio::select! {
            _ = ctrl_c => {}
            _ = terminate => {}
        }
    }

    #[cfg(not(unix))]
    {
        ctrl_c.await;
    }
}

#[cfg(test)]
mod tests {
    use super::{
        build_info, remove_running_app_entry, runtime::RunningApp, upsert_running_app_entry,
    };
    use serde_json::Map;
    use std::collections::HashMap;

    fn running(shell_id: &str, updated_at: f64) -> RunningApp {
        RunningApp {
            app_id: "sample_editor".to_owned(),
            port: 8100,
            shell_id: shell_id.to_owned(),
            label: None,
            source: "test",
            created_at: 1.0,
            updated_at,
            locked: false,
            uptime: 0.0,
            cpu: 0.0,
            ram: 0,
            readiness: Map::new(),
        }
    }

    #[test]
    fn running_app_index_keeps_newest_shell_and_ignores_stale_exit() {
        let mut apps = HashMap::new();
        upsert_running_app_entry(&mut apps, "sample_editor", running("old", 10.0));
        upsert_running_app_entry(&mut apps, "sample_editor", running("new", 20.0));
        upsert_running_app_entry(&mut apps, "sample_editor", running("stale", 15.0));

        assert_eq!(apps.get("sample_editor").unwrap().shell_id, "new");
        assert!(!remove_running_app_entry(
            &mut apps,
            "sample_editor",
            Some("old")
        ));
        assert_eq!(apps.get("sample_editor").unwrap().shell_id, "new");
        assert!(remove_running_app_entry(
            &mut apps,
            "sample_editor",
            Some("new")
        ));
        assert!(!apps.contains_key("sample_editor"));
    }

    #[test]
    fn build_info_reports_release_identity_and_compiled_features() {
        let value = serde_json::to_value(build_info()).unwrap();
        assert_eq!(value["schemaVersion"], 1);
        assert_eq!(value["name"], "te2-server");
        assert_eq!(value["version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(value["target"]["architecture"], std::env::consts::ARCH);
        assert_eq!(value["target"]["operatingSystem"], std::env::consts::OS);
        #[cfg(feature = "ferrous-framework-native")]
        assert!(
            value["features"]
                .as_array()
                .unwrap()
                .iter()
                .any(|feature| feature == "ferrous-framework-native")
        );
        #[cfg(not(feature = "ferrous-framework-native"))]
        assert_eq!(value["features"], serde_json::json!([]));
    }
}
