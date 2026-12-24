use axum::{
    body::{Body, Bytes},
    extract::ws::{Message, WebSocket, WebSocketUpgrade, rejection::WebSocketUpgradeRejection},
    http::{HeaderMap, Method, StatusCode, header},
    response::{IntoResponse, Response},
};
use futures_util::{SinkExt, StreamExt};
use tokio_tungstenite::{
    connect_async,
    tungstenite::{Message as UpstreamWsMessage, client::IntoClientRequest},
};
use tracing::warn;
use url::Url;

use crate::json_error;

pub(crate) async fn proxy_absolute_bridge_request(
    ws: Result<WebSocketUpgrade, WebSocketUpgradeRejection>,
    http_client: &reqwest::Client,
    upstream_base_url: &str,
    unavailable_message: &'static str,
    upstream_path: &str,
    query: Option<&str>,
    method: Method,
    headers: HeaderMap,
    body: Bytes,
    bridge_label: &'static str,
    stream_response_body: bool,
) -> Response {
    if let Ok(ws) = ws {
        let Some(upstream) = absolute_upstream_url(upstream_base_url, upstream_path, query, true)
        else {
            return json_error(StatusCode::SERVICE_UNAVAILABLE, unavailable_message);
        };
        return ws
            .on_upgrade(move |socket| bridge_websocket(socket, upstream, headers, bridge_label))
            .into_response();
    }

    let Some(upstream) = absolute_upstream_url(upstream_base_url, upstream_path, query, false)
    else {
        return json_error(StatusCode::SERVICE_UNAVAILABLE, unavailable_message);
    };
    if stream_response_body {
        proxy_streaming_http_request(http_client, method, headers, body, upstream, Vec::new()).await
    } else {
        proxy_http_request(http_client, method, headers, body, upstream, Vec::new()).await
    }
}

pub(crate) async fn proxy_http_request(
    http_client: &reqwest::Client,
    method: Method,
    headers: HeaderMap,
    body: Bytes,
    upstream_url: String,
    extra_headers: Vec<(&'static str, String)>,
) -> Response {
    let reqwest_method = match reqwest::Method::from_bytes(method.as_str().as_bytes()) {
        Ok(method) => method,
        Err(_) => return json_error(StatusCode::METHOD_NOT_ALLOWED, "Unsupported HTTP method."),
    };
    let mut request = http_client.request(reqwest_method, upstream_url.clone());
    for (name, value) in headers.iter() {
        if should_forward_request_header(name.as_str()) {
            request = request.header(name, value);
        }
    }

    let upstream = match request.body(body).send().await {
        Ok(response) => response,
        Err(error) => {
            warn!(%error, %upstream_url, "failed to reach upstream HTTP proxy target");
            return json_error(
                StatusCode::BAD_GATEWAY,
                "Upstream proxy target is not reachable yet. Please retry shortly.",
            );
        }
    };
    let status =
        StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let upstream_headers = upstream.headers().clone();
    let upstream_body = match upstream.bytes().await {
        Ok(bytes) => bytes,
        Err(error) => {
            warn!(%error, "failed to read upstream HTTP proxy response body");
            return json_error(
                StatusCode::BAD_GATEWAY,
                "Upstream proxy response could not be read.",
            );
        }
    };

    let mut builder = Response::builder().status(status);
    for (name, value) in upstream_headers.iter() {
        if should_forward_response_header(name.as_str()) {
            builder = builder.header(name, value);
        }
    }
    for (name, value) in extra_headers {
        builder = builder.header(name, value);
    }
    builder
        .body(Body::from(upstream_body))
        .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response())
}

pub(crate) async fn proxy_streaming_http_request(
    http_client: &reqwest::Client,
    method: Method,
    headers: HeaderMap,
    body: Bytes,
    upstream_url: String,
    extra_headers: Vec<(&'static str, String)>,
) -> Response {
    let reqwest_method = match reqwest::Method::from_bytes(method.as_str().as_bytes()) {
        Ok(method) => method,
        Err(_) => return json_error(StatusCode::METHOD_NOT_ALLOWED, "Unsupported HTTP method."),
    };
    let mut request = http_client.request(reqwest_method, upstream_url.clone());
    for (name, value) in headers.iter() {
        if should_forward_request_header(name.as_str()) {
            request = request.header(name, value);
        }
    }

    let upstream = match request.body(body).send().await {
        Ok(response) => response,
        Err(error) => {
            warn!(%error, %upstream_url, "failed to reach upstream streaming proxy target");
            return json_error(
                StatusCode::BAD_GATEWAY,
                "Upstream proxy target is not reachable yet. Please retry shortly.",
            );
        }
    };
    let status =
        StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let upstream_headers = upstream.headers().clone();
    let body_stream = futures_util::stream::unfold(upstream, |mut upstream| async move {
        match upstream.chunk().await {
            Ok(Some(chunk)) => Some((Ok::<Bytes, std::io::Error>(chunk), upstream)),
            Ok(None) => None,
            Err(error) => Some((Err(std::io::Error::other(error)), upstream)),
        }
    });

    let mut builder = Response::builder().status(status);
    for (name, value) in upstream_headers.iter() {
        if should_forward_response_header(name.as_str()) {
            builder = builder.header(name, value);
        }
    }
    for (name, value) in extra_headers {
        builder = builder.header(name, value);
    }
    builder
        .body(Body::from_stream(body_stream))
        .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response())
}

pub(crate) async fn bridge_websocket(
    socket: WebSocket,
    upstream_url: String,
    headers: HeaderMap,
    bridge_label: &'static str,
) {
    // Trace the shared proxy boundary independently of application readiness.
    // Keep credentials/query strings out of timing records and bound startup noise.
    static TRACE_SEQUENCE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let trace_id = if crate::launcher::runtime_debug_enabled() {
        TRACE_SEQUENCE.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1
    } else {
        0
    };
    let started = std::time::Instant::now();
    let trace = |phase: &'static str| {
        if (1..=128).contains(&trace_id) {
            tracing::info!(
                trace_id,
                bridge_label,
                phase,
                elapsed_ms = started.elapsed().as_secs_f64() * 1000.0,
                "websocket_startup_timing"
            );
        }
    };
    trace("downstream_upgraded");
    let mut request = match upstream_url.clone().into_client_request() {
        Ok(request) => request,
        Err(error) => {
            trace("upstream_request_failed");
            warn!(%error, %upstream_url, bridge_label, "failed to build upstream websocket request");
            return;
        }
    };
    copy_websocket_headers(&headers, request.headers_mut());

    trace("upstream_connect_begin");
    let upstream = match connect_async(request).await {
        Ok((stream, _response)) => stream,
        Err(error) => {
            trace("upstream_connect_failed");
            warn!(%error, %upstream_url, bridge_label, "failed to connect upstream websocket");
            return;
        }
    };
    trace("upstream_connected");

    relay_frames(socket, upstream).await;
    trace("bridge_closed");
}

#[cfg(unix)]
pub(crate) async fn direct_terminal(
    client: &reqwest::Client,
    port: u16,
    query: &str,
) -> Option<tokio_tungstenite::WebSocketStream<tokio::net::UnixStream>> {
    let mut params = url::form_urlencoded::parse(query.as_bytes());
    let id = params.find(|(key, _)| key == "shell_id")?.1;
    if id.is_empty()
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return None;
    }
    let codecs: Vec<_> = url::form_urlencoded::parse(query.as_bytes())
        .filter(|(key, _)| key == "codec")
        .collect();
    if codecs.len() != 1 || codecs[0].1 != "msgpack-v1" {
        return None;
    }
    // Only the running Terminal worker can resolve a live shell to a broker.
    // The browser never supplies a socket path or an upstream port.
    let response = client
        .get(format!("http://127.0.0.1:{port}/shells/{id}/broker"))
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?;
    #[derive(serde::Deserialize)]
    struct Broker {
        endpoint: String,
        pid: i32,
    }
    let broker: Broker = serde_json::from_slice(&response.bytes().await.ok()?).ok()?;
    let stream = tokio::net::UnixStream::connect(broker.endpoint)
        .await
        .ok()?;
    #[cfg(any(target_os = "linux", target_os = "android"))]
    if stream.peer_cred().ok()?.pid() != Some(broker.pid) {
        return None;
    }
    let (ws, _) = tokio_tungstenite::client_async(format!("ws://localhost/terminal/{id}"), stream)
        .await
        .ok()?;
    Some(ws)
}

pub(crate) async fn relay_frames<S>(
    socket: WebSocket,
    upstream: tokio_tungstenite::WebSocketStream<S>,
) where
    S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin,
{
    // The websocket bridge is deliberately protocol-agnostic: text, binary,
    // ping/pong, and close frames pass through without interpreting Socket.IO.
    let (mut client_tx, mut client_rx) = socket.split();
    let (mut upstream_tx, mut upstream_rx) = upstream.split();

    let client_to_upstream = async {
        while let Some(result) = client_rx.next().await {
            let Ok(message) = result else {
                break;
            };
            let (message, should_close) = axum_to_upstream_ws_message(message);
            if let Some(message) = message {
                if upstream_tx.send(message).await.is_err() {
                    break;
                }
            }
            if should_close {
                break;
            }
        }
    };

    let upstream_to_client = async {
        while let Some(result) = upstream_rx.next().await {
            let Ok(message) = result else {
                break;
            };
            let (message, should_close) = upstream_to_axum_ws_message(message);
            if let Some(message) = message {
                if client_tx.send(message).await.is_err() {
                    break;
                }
            }
            if should_close {
                break;
            }
        }
    };

    tokio::select! {
        _ = client_to_upstream => {}
        _ = upstream_to_client => {}
    }
}

fn axum_to_upstream_ws_message(message: Message) -> (Option<UpstreamWsMessage>, bool) {
    match message {
        Message::Text(text) => (
            Some(UpstreamWsMessage::Text(text.to_string().into())),
            false,
        ),
        Message::Binary(bytes) => (Some(UpstreamWsMessage::Binary(bytes)), false),
        Message::Ping(bytes) => (Some(UpstreamWsMessage::Ping(bytes)), false),
        Message::Pong(bytes) => (Some(UpstreamWsMessage::Pong(bytes)), false),
        Message::Close(_) => (Some(UpstreamWsMessage::Close(None)), true),
    }
}

fn upstream_to_axum_ws_message(message: UpstreamWsMessage) -> (Option<Message>, bool) {
    match message {
        UpstreamWsMessage::Text(text) => (Some(Message::Text(text.to_string().into())), false),
        UpstreamWsMessage::Binary(bytes) => (Some(Message::Binary(bytes)), false),
        UpstreamWsMessage::Ping(bytes) => (Some(Message::Ping(bytes)), false),
        UpstreamWsMessage::Pong(bytes) => (Some(Message::Pong(bytes)), false),
        UpstreamWsMessage::Close(_) => (Some(Message::Close(None)), true),
        UpstreamWsMessage::Frame(_) => (None, false),
    }
}

fn copy_websocket_headers(
    source: &HeaderMap,
    target: &mut tokio_tungstenite::tungstenite::http::HeaderMap,
) {
    for name in [
        header::ORIGIN,
        header::COOKIE,
        header::USER_AGENT,
        header::SEC_WEBSOCKET_PROTOCOL,
    ] {
        if let Some(value) = source.get(&name) {
            target.insert(name, value.clone());
        }
    }
}

pub(crate) fn upstream_url(
    scheme: &str,
    host: &str,
    port: u16,
    path: &str,
    query: Option<&str>,
) -> String {
    let mut url = format!("{scheme}://{host}:{port}{path}");
    if let Some(query) = query.filter(|value| !value.is_empty()) {
        url.push('?');
        url.push_str(query);
    }
    url
}

pub(crate) fn absolute_upstream_url(
    base_url: &str,
    path: &str,
    query: Option<&str>,
    websocket: bool,
) -> Option<String> {
    let mut url = Url::parse(base_url).ok()?;
    if websocket {
        let target_scheme = match url.scheme() {
            "https" => "wss",
            _ => "ws",
        };
        let _ = url.set_scheme(target_scheme);
    }
    url.set_path(path);
    url.set_query(query.filter(|value| !value.is_empty()));
    Some(url.to_string())
}

pub(crate) fn should_forward_request_header(name: &str) -> bool {
    // Header filtering is shared by dynamic proxy routes so websocket and
    // Socket.IO aliases reuse the same transport boundary.
    !is_hop_by_hop_header(name) && !name.eq_ignore_ascii_case("host")
}

pub(crate) fn should_forward_response_header(name: &str) -> bool {
    // reqwest is built without response-decompression features, so encoded
    // upstream bodies remain byte-for-byte encoded. Preserve Content-Encoding
    // or browsers will try to parse compressed bytes as the declared media
    // type. Content-Length is still omitted because Axum owns downstream body
    // framing for both buffered and streamed responses.
    !is_hop_by_hop_header(name) && !name.eq_ignore_ascii_case("content-length")
}

fn is_hop_by_hop_header(name: &str) -> bool {
    name.eq_ignore_ascii_case("connection")
        || name.eq_ignore_ascii_case("keep-alive")
        || name.eq_ignore_ascii_case("proxy-authenticate")
        || name.eq_ignore_ascii_case("proxy-authorization")
        || name.eq_ignore_ascii_case("te")
        || name.eq_ignore_ascii_case("trailer")
        || name.eq_ignore_ascii_case("transfer-encoding")
        || name.eq_ignore_ascii_case("upgrade")
}

#[cfg(test)]
mod tests {
    use axum::{
        body::{Bytes, to_bytes},
        http::{HeaderMap, HeaderValue, Method, header},
    };
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    use super::{proxy_streaming_http_request, should_forward_response_header};

    // Test-only loopback listener for comparing both paths against the same
    // isolated Terminal ASGI worker and disposable Node PTY.
    #[cfg(unix)]
    #[tokio::test]
    #[ignore = "requires an isolated Terminal worker"]
    async fn terminal_transport_probe() {
        use axum::{Router, extract::ws::WebSocketUpgrade, routing::get};
        let port: u16 = std::env::var("TERMINAL_TEST_PORT")
            .unwrap()
            .parse()
            .unwrap();
        let app = Router::new().route(
            "/{mode}",
            get(
                move |ws: WebSocketUpgrade,
                      axum::extract::Path(mode): axum::extract::Path<String>| async move {
                    if mode == "direct" {
                        let stream = super::direct_terminal(
                            &reqwest::Client::new(),
                            port,
                            "codec=msgpack-v1&shell_id=test",
                        )
                        .await
                        .unwrap();
                        ws.on_upgrade(move |socket| super::relay_frames(socket, stream))
                    } else {
                        ws.on_upgrade(move |socket| {
                            super::bridge_websocket(
                                socket,
                                format!("ws://127.0.0.1:{port}/ws/terminal?codec=msgpack-v1"),
                                HeaderMap::new(),
                                "test",
                            )
                        })
                    }
                },
            ),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        println!("RELAY {}", listener.local_addr().unwrap());
        axum::serve(listener, app).await.unwrap();
    }

    // Reproduce cold WBA startup without stopping a live framework service.
    #[tokio::test]
    async fn websocket_closed_upstream_does_not_strand_client() {
        use axum::{Router, extract::ws::WebSocketUpgrade, routing::get};
        use futures_util::StreamExt;
        use std::time::Duration;

        let closed = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let upstream = format!("ws://{}/socket.io/", closed.local_addr().unwrap());
        drop(closed);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let app = Router::new().route(
            "/",
            get(move |ws: WebSocketUpgrade| async move {
                ws.on_upgrade(move |socket| {
                    super::bridge_websocket(socket, upstream, HeaderMap::new(), "test")
                })
            }),
        );
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let (mut client, _) = tokio_tungstenite::connect_async(format!("ws://{address}/"))
            .await
            .unwrap();
        let result = tokio::time::timeout(Duration::from_secs(2), client.next()).await;
        server.abort();
        assert!(
            result.is_ok(),
            "failed upstream must close downstream promptly"
        );
        assert!(matches!(
            result.unwrap(),
            None | Some(Err(_)) | Some(Ok(tokio_tungstenite::tungstenite::Message::Close(_)))
        ));
    }

    #[test]
    fn response_header_filter_preserves_content_encoding() {
        assert!(should_forward_response_header("content-encoding"));
        assert!(should_forward_response_header("Content-Encoding"));
        assert!(!should_forward_response_header("content-length"));
        assert!(!should_forward_response_header("transfer-encoding"));
    }

    #[tokio::test]
    async fn streaming_proxy_preserves_encoded_body_contract() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind test upstream");
        let address = listener.local_addr().expect("test upstream address");
        let encoded_body = Bytes::from_static(b"not-decoded-brotli-bytes");
        let expected_body = encoded_body.clone();

        let upstream = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.expect("accept proxy request");
            let mut request = vec![0_u8; 4096];
            let read = socket.read(&mut request).await.expect("read proxy request");
            let request = String::from_utf8_lossy(&request[..read]).to_ascii_lowercase();
            assert!(request.contains("accept-encoding: br"));

            let headers = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/javascript\r\nContent-Encoding: br\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                encoded_body.len()
            );
            socket
                .write_all(headers.as_bytes())
                .await
                .expect("write upstream headers");
            socket
                .write_all(&encoded_body)
                .await
                .expect("write encoded upstream body");
        });

        let mut request_headers = HeaderMap::new();
        request_headers.insert(header::ACCEPT_ENCODING, HeaderValue::from_static("br"));
        let response = proxy_streaming_http_request(
            &reqwest::Client::new(),
            Method::GET,
            request_headers,
            Bytes::new(),
            format!("http://{address}/extension.js"),
            Vec::new(),
        )
        .await;

        assert_eq!(response.status(), 200);
        assert_eq!(
            response.headers().get(header::CONTENT_ENCODING),
            Some(&HeaderValue::from_static("br"))
        );
        let body = to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("read proxied body");
        assert_eq!(body, expected_body);
        upstream.await.expect("test upstream task");
    }
}
