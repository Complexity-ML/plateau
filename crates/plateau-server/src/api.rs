use axum::extract::ws::WebSocketUpgrade;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Extension, Json, Router};
use plateau_core::{PortType, WireCheck};
use serde::Deserialize;
use serde_json::json;
use uuid::Uuid;

use crate::accounts::Account;
use crate::{db, engine, snapshot, AppState};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/inbound/{id}/{card}", axum::routing::post(crate::inbound::receive)
            .layer(axum::extract::DefaultBodyLimit::max(64 * 1024)))
        .route("/api/health", get(health))
        .route("/api/catalog", get(catalog))
        .route("/api/wires/check", get(check_wire))
        .route("/api/projects", get(list_projects).post(create_project))
        .route("/api/engine", get(engine_status))
        .route("/api/projects/{id}", get(get_project).patch(patch_project))
        .route("/api/projects/{id}/runs", axum::routing::post(start_run))
        .route("/api/projects/{id}/runs/{run}/decision", axum::routing::post(decide))
        .route("/api/projects/{id}/stop", axum::routing::post(stop_runs))
        .route("/api/projects/{id}/sandbox", get(sandbox))
        .route("/api/projects/{id}/sandbox/reset", axum::routing::post(reset_sandbox))
        .route("/api/projects/{id}/bounds/{card}/reset", axum::routing::post(reset_bounds))
        .route("/api/projects/{id}/proposals/{proposal}/decision", axum::routing::post(decide_proposal))
        .route("/api/projects/{id}/canvas", get(canvas))
        .route("/api/projects/{id}/cost", get(cost))
        .route("/ws/{id}", get(ws))
}

pub struct ApiError(pub StatusCode, pub String);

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

pub type ApiResult<T> = Result<T, ApiError>;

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
    let families: Vec<_> = plateau_core::CardFamily::ALL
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

async fn list_projects(State(s): State<AppState>, Extension(me): Extension<Account>) -> ApiResult<Json<Vec<db::Project>>> {
    Ok(Json(db::projects_for(&s.db, me.id, me.is_admin).await?))
}

#[derive(Deserialize)]
struct NewProject {
    name: String,
}

async fn create_project(
    State(s): State<AppState>,
    Extension(me): Extension<Account>,
    Json(body): Json<NewProject>,
) -> ApiResult<(StatusCode, Json<db::Project>)> {
    let name = body.name.trim();
    if name.is_empty() || name.len() > 120 {
        return Err(ApiError(StatusCode::BAD_REQUEST, "nom de projet invalide".into()));
    }
    Ok((StatusCode::CREATED, Json(db::create_project(&s.db, name, me.id).await?)))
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

// ---------------------------------------------------------------- exécution

async fn engine_status(State(s): State<AppState>) -> Json<serde_json::Value> {
    Json(json!({ "ready": s.engine.ready().await }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PatchProject {
    beta_bounded: Option<bool>,
    /// « private » ou « demo » : réservé au propriétaire et aux admins.
    visibility: Option<String>,
}

async fn patch_project(
    State(s): State<AppState>,
    Extension(me): Extension<Account>,
    Path(id): Path<Uuid>,
    Json(body): Json<PatchProject>,
) -> ApiResult<Json<db::Project>> {
    let project = require_project(&s, id).await?;
    if let Some(v) = body.visibility.as_deref() {
        if !(me.is_admin || project.owner_id == Some(me.id)) {
            return Err(ApiError(StatusCode::FORBIDDEN, "Seul le propriétaire du projet peut changer sa visibilité.".into()));
        }
        if !matches!(v, "private" | "demo") {
            return Err(ApiError(StatusCode::BAD_REQUEST, "visibilité inconnue".into()));
        }
        db::set_visibility(&s.db, id, v).await?;
    }
    if let Some(on) = body.beta_bounded {
        db::set_beta(&s.db, id, on).await?;
    }
    Ok(Json(require_project(&s, id).await?))
}

#[derive(Deserialize)]
struct StartRun {
    trigger: String,
    #[serde(default)]
    payload: serde_json::Value,
}

async fn start_run(State(s): State<AppState>, Path(id): Path<Uuid>, Json(body): Json<StartRun>) -> ApiResult<Json<serde_json::Value>> {
    let (run_id, workflow_id) = launch_run(&s, id, &body.trigger, body.payload).await?;
    Ok(Json(json!({ "runId": run_id, "workflowId": workflow_id })))
}

/// Vérifie qu'un flux peut partir de ce déclencheur (plan valide, bêta activée si besoin).
pub async fn check_run(s: &AppState, id: Uuid, trigger: &str, payload: &serde_json::Value) -> ApiResult<(db::Project, plateau_core::Canvas, plateau_core::plan::Plan)> {
    let project = require_project(s, id).await?;
    let room = s.rooms.get(id).await?;
    let canvas = room.with_doc(snapshot::canvas);
    let plan = engine::build(&canvas, trigger, payload).map_err(|e| ApiError(StatusCode::BAD_REQUEST, e))?;
    for agent in plan.steps.iter().filter(|c| c.kind == "agent") {
        if let Some(table) = agent.config.get("lookup_card").and_then(|v|v.as_str()).filter(|v| !v.is_empty()) {
            if !canvas.cards.iter().any(|c| c.id == table && c.kind == "postgres") {
                return Err(ApiError(StatusCode::BAD_REQUEST,"Table de consultation absente du projet".into()));
            }
        }
    }
    if engine::uses_beta(&plan) && !project.beta_bounded {
        return Err(ApiError(
            StatusCode::FORBIDDEN,
            "Ce flux utilise l'automatisation bornée : activez la bêta sur le projet d'abord.".into(),
        ));
    }
    Ok((project, canvas, plan))
}

/// Démarre une exécution réelle (workflow Temporal). Renvoie (run_id, workflow_id).
pub async fn launch_run(s: &AppState, id: Uuid, trigger: &str, payload: serde_json::Value) -> ApiResult<(String, String)> {
    launch(s,id,trigger,payload,false).await
}

pub(crate) async fn launch(s: &AppState, id: Uuid, trigger: &str, payload: serde_json::Value, external: bool) -> ApiResult<(String,String)> {
    if !s.engine.ready().await {
        return Err(ApiError(StatusCode::SERVICE_UNAVAILABLE, "Le moteur d'exécution (Temporal) n'est pas connecté.".into()));
    }
    let (_, canvas, plan) = check_run(s, id, trigger, &payload).await?;
    if external && !plan.card(trigger).is_some_and(|c| {
        matches!(c.kind.as_str(), "form" | "webhook" | "inbound_email") && c.config.get("receive").and_then(|v| v.as_bool()) == Some(true)
    }) {
        return Err(ApiError(StatusCode::FORBIDDEN, "Réception inactive pour cette carte".into()));
    }
    let zone = canvas.cards.iter().find(|c| c.id == trigger).and_then(|c| c.zone_id.clone());
    let zones: Vec<_> = plan.steps.iter().filter_map(|c| c.zone_id.clone()).collect::<std::collections::BTreeSet<_>>().into_iter().collect();
    let run_id = engine::new_run_id();
    let run_uuid: Uuid = run_id.parse()?;
    let workflow_id = format!("plateau-{run_id}");
    db::insert_run(&s.db, run_uuid, id, &workflow_id, trigger, zone.as_deref(), &zones).await?;
    engine::live::write(&s.rooms, id, vec![("runs", run_id.clone(), engine::run_entry(trigger, zone.as_deref(), &zones, &workflow_id, &payload))]).await?;
    let roles = engine::roles(&plan);
    let input = engine::workflow::RunInput { project: id, run_id: run_id.clone(), plan, payload, roles };
    if let Err(e) = s.engine.start(input).await {
        tracing::error!(error = %e, "démarrage du workflow");
        return Err(ApiError(StatusCode::SERVICE_UNAVAILABLE, format!("Impossible de démarrer l'exécution : {e}")));
    }
    Ok((run_id, workflow_id))
}

#[derive(Deserialize)]
struct ProposalDecision {
    approved: bool,
}

/// Un humain valide (ou refuse) une exécution proposée par un assistant via MCP.
async fn decide_proposal(
    State(s): State<AppState>,
    Path((id, proposal)): Path<(Uuid, Uuid)>,
    Json(body): Json<ProposalDecision>,
) -> ApiResult<Json<serde_json::Value>> {
    let row: Option<(String, serde_json::Value, String)> =
        sqlx::query_as("SELECT trigger, payload, status FROM proposals WHERE id = $1 AND project_id = $2")
            .bind(proposal)
            .bind(id)
            .fetch_optional(&s.db)
            .await?;
    let (trigger, payload, status) = row.ok_or(ApiError(StatusCode::NOT_FOUND, "proposition introuvable".into()))?;
    if status != "pending" {
        return Err(ApiError(StatusCode::CONFLICT, "cette proposition a déjà été traitée".into()));
    }
    let (status, run_id) = if body.approved {
        let (run_id, _) = launch_run(&s, id, &trigger, payload).await?;
        ("approved", Some(run_id))
    } else {
        ("refused", None)
    };
    let run_uuid: Option<Uuid> = run_id.as_deref().and_then(|r| r.parse().ok());
    sqlx::query("UPDATE proposals SET status = $2, run_id = $3, decided_at = now() WHERE id = $1")
        .bind(proposal)
        .bind(status)
        .bind(run_uuid)
        .execute(&s.db)
        .await?;
    crate::mcp::publish_proposal(&s, id, proposal).await?;
    Ok(Json(json!({ "status": status, "runId": run_id })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DecisionBody {
    card_id: String,
    approved: bool,
}

async fn decide(
    State(s): State<AppState>,
    Path((id, run)): Path<(Uuid, Uuid)>,
    Json(body): Json<DecisionBody>,
) -> ApiResult<StatusCode> {
    let wf = db::run_workflow(&s.db, id, run).await?.ok_or(ApiError(StatusCode::NOT_FOUND, "exécution introuvable".into()))?;
    s.engine.decide(&wf, &body.card_id, body.approved).await.map_err(|e| ApiError(StatusCode::SERVICE_UNAVAILABLE, e.to_string()))?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct StopBody {
    zone_id: Option<String>,
}

/// Bouton d'arrêt : coupe toutes les séquences en cours du projet ou d'une zone.
async fn stop_runs(State(s): State<AppState>, Path(id): Path<Uuid>, body: Option<Json<StopBody>>) -> ApiResult<Json<serde_json::Value>> {
    require_project(&s, id).await?;
    let zone = body.and_then(|b| b.0.zone_id);
    let runs = db::running_runs(&s.db, id, zone.as_deref()).await?;
    let mut stopped = 0;
    for (_, wf) in &runs {
        match s.engine.stop(wf, "avec le bouton d'arrêt").await {
            Ok(()) => stopped += 1,
            Err(e) => tracing::warn!(error = %e, workflow = %wf, "arrêt"),
        }
    }
    Ok(Json(json!({ "stopped": stopped })))
}

async fn sandbox(State(s): State<AppState>, Path(id): Path<Uuid>) -> ApiResult<Json<serde_json::Value>> {
    require_project(&s, id).await?;
    engine::cards::seed_sandbox(&s.db, id).await?;
    Ok(Json(engine::cards::sandbox_summary(&s.db, id).await?))
}

async fn reset_sandbox(State(s): State<AppState>, Path(id): Path<Uuid>) -> ApiResult<Json<serde_json::Value>> {
    require_project(&s, id).await?;
    engine::cards::reset_sandbox(&s.db, id).await?;
    Ok(Json(engine::cards::sandbox_summary(&s.db, id).await?))
}

async fn reset_bounds(State(s): State<AppState>, Path((id, card)): Path<(Uuid, String)>) -> ApiResult<StatusCode> {
    require_project(&s, id).await?;
    sqlx::query("DELETE FROM bounds_state WHERE project_id = $1 AND card_id = $2").bind(id).bind(&card).execute(&s.db).await?;
    engine::live::write(&s.rooms, id, vec![("live", format!("bounds:{card}"), serde_json::Value::Null)]).await?;
    Ok(StatusCode::NO_CONTENT)
}
