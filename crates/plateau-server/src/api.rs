use axum::extract::ws::WebSocketUpgrade;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use plateau_core::{PortType, WireCheck};
use serde::Deserialize;
use serde_json::json;
use uuid::Uuid;

use crate::{db, snapshot, AppState};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/catalog", get(catalog))
        .route("/api/wires/check", get(check_wire))
        .route("/api/projects", get(list_projects).post(create_project))
        .route("/api/projects/{id}", get(get_project))
        .route("/api/projects/{id}/canvas", get(canvas))
        .route("/api/projects/{id}/cost", get(cost))
        .route("/ws/{id}", get(ws))
}

struct ApiError(StatusCode, String);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}

impl<E: std::fmt::Display> From<E> for ApiError {
    fn from(e: E) -> Self {
        tracing::error!(error = %e, "erreur interne");
        ApiError(StatusCode::INTERNAL_SERVER_ERROR, "erreur interne".into())
    }
}

type ApiResult<T> = Result<T, ApiError>;

async fn health(State(s): State<AppState>) -> ApiResult<Json<serde_json::Value>> {
    sqlx::query("SELECT 1").execute(&s.db).await?;
    Ok(Json(json!({ "status": "ok", "version": env!("CARGO_PKG_VERSION") })))
}

/// Le catalogue complet, avec les couleurs des types de fils.
async fn catalog() -> Json<serde_json::Value> {
    let port_types: Vec<_> = PortType::ALL
        .iter()
        .map(|t| json!({ "id": t, "label": t.label(), "color": t.color() }))
        .collect();
    let families: Vec<_> = [
        plateau_core::CardFamily::Trigger,
        plateau_core::CardFamily::Data,
        plateau_core::CardFamily::Compute,
        plateau_core::CardFamily::Agent,
        plateau_core::CardFamily::Logic,
        plateau_core::CardFamily::Output,
    ]
    .iter()
    .map(|f| json!({ "id": f, "label": f.label() }))
    .collect();
    Json(json!({ "cards": plateau_core::catalog(), "portTypes": port_types, "families": families }))
}

#[derive(Deserialize)]
struct WireQuery {
    from: PortType,
    to: PortType,
}

async fn check_wire(Query(q): Query<WireQuery>) -> Json<WireCheck> {
    Json(plateau_core::check_wire(q.from, q.to))
}

async fn list_projects(State(s): State<AppState>) -> ApiResult<Json<Vec<db::Project>>> {
    Ok(Json(db::list_projects(&s.db).await?))
}

#[derive(Deserialize)]
struct NewProject {
    name: String,
}

async fn create_project(State(s): State<AppState>, Json(body): Json<NewProject>) -> ApiResult<(StatusCode, Json<db::Project>)> {
    let name = body.name.trim();
    if name.is_empty() || name.len() > 120 {
        return Err(ApiError(StatusCode::BAD_REQUEST, "nom de projet invalide".into()));
    }
    Ok((StatusCode::CREATED, Json(db::create_project(&s.db, name).await?)))
}

async fn require_project(s: &AppState, id: Uuid) -> ApiResult<db::Project> {
    db::get_project(&s.db, id).await?.ok_or(ApiError(StatusCode::NOT_FOUND, "projet introuvable".into()))
}

async fn get_project(State(s): State<AppState>, Path(id): Path<Uuid>) -> ApiResult<Json<db::Project>> {
    Ok(Json(require_project(&s, id).await?))
}

async fn canvas(State(s): State<AppState>, Path(id): Path<Uuid>) -> ApiResult<Json<plateau_core::Canvas>> {
    require_project(&s, id).await?;
    let room = s.rooms.get(id).await?;
    Ok(Json(room.with_doc(snapshot::canvas)))
}

#[derive(Deserialize)]
struct CostQuery {
    runs: Option<f64>,
}

async fn cost(State(s): State<AppState>, Path(id): Path<Uuid>, Query(q): Query<CostQuery>) -> ApiResult<Json<plateau_core::CostEstimate>> {
    require_project(&s, id).await?;
    let room = s.rooms.get(id).await?;
    let canvas = room.with_doc(snapshot::canvas);
    Ok(Json(plateau_core::estimate(&canvas, q.runs.unwrap_or(10_000.0))))
}

async fn ws(State(s): State<AppState>, Path(id): Path<Uuid>, upgrade: WebSocketUpgrade) -> ApiResult<Response> {
    require_project(&s, id).await?;
    let room = s.rooms.get(id).await?;
    let rooms = s.rooms.clone();
    Ok(upgrade.on_upgrade(move |socket| async move { rooms.serve(room, socket).await }))
}
