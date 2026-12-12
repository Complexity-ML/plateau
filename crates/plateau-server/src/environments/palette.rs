use super::{discovery::Source, sources};
use crate::{api::ApiResult, AppState};
use anyhow::{ensure, Context, Result};
use axum::{
    extract::{Path, State},
    Json,
};
use plateau_core::CardInstance;
use serde_json::{json, Value};
use sqlx::{PgPool, Row};
use uuid::Uuid;

pub async fn list(State(s): State<AppState>, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    Ok(Json(for_project(&s.db, id).await?))
}
fn binding(item: &Value, source: Option<&Source>) -> (&'static str, &'static str) {
    match item["kind"].as_str() {
        Some("event") => ("source_event", "Événement à transmettre"),
        Some("resource") if item["fields"].as_array().is_some_and(|a| !a.is_empty()) => {
            ("source_resource", "Projection des champs reçus")
        }
        Some("action") if source.is_some_and(|s| s.allows(item["id"].as_str().unwrap_or(""))) => {
            ("source_action", "Lecture autorisée")
        }
        _ => ("", "Description seule"),
    }
}
pub fn builtins(id: Option<Uuid>, beta: bool) -> Vec<&'static str> {
    let mut ids = vec![
        "manual",
        "map_fields",
        "condition",
        "wait",
        "human_approval",
    ];
    if beta {
        ids.extend(["bounds", "verify"])
    }
    if id.is_some_and(|p| std::env::var("PLATEAU_LLM_PROJECT").ok() == Some(p.to_string()))
        && ["PLATEAU_LLM_URL", "PLATEAU_LLM_MODEL"]
            .iter()
            .all(|k| std::env::var(k).is_ok_and(|v| !v.is_empty()))
    {
        ids.push("agent")
    }
    ids
}
pub async fn for_project(db: &PgPool, project: Uuid) -> Result<Value> {
    let available = sources()?;
    let beta =
        sqlx::query_scalar("SELECT beta_bounded FROM projects WHERE id=$1 AND archived_at IS NULL")
            .bind(project)
            .fetch_one(db)
            .await?;
    let rows=sqlx::query("SELECT e.id,e.name,e.source_key,e.kind,e.capabilities,e.error FROM environments e JOIN project_environments p ON p.environment_id=e.id WHERE p.project_id=$1 ORDER BY e.name,e.id").bind(project).fetch_all(db).await?;
    let mut entries = vec![];
    for row in rows {
        let id: Uuid = row.get("id");
        let key: Option<String> = row.get("source_key");
        let source = available.iter().find(|s| Some(&s.id) == key.as_ref());
        let error: Option<String> = row.get("error");
        let capabilities: Value = row.get("capabilities");
        let mut cards = vec![];
        for item in capabilities.as_array().into_iter().flatten() {
            let (kind, mode) = if error.is_none() {
                binding(item, source)
            } else {
                ("", "Source indisponible")
            };
            cards.push(json!({"label":item["name"],"type":item["kind"],"kind":kind,"mode":mode,"fields":item["fields"],"config":{"environmentId":id,"capabilityId":item["id"]}}));
        }
        entries.push(json!({"id":id,"name":row.get::<String,_>("name"),"kind":row.get::<String,_>("kind"),"cards":cards,"error":error}));
    }
    Ok(
        json!({"sources":entries,"builtins":builtins(Some(project),beta),"inbound":std::env::var("PLATEAU_INBOUND_TOKEN").is_ok_and(|v|!v.is_empty())}),
    )
}
pub async fn resolve(
    db: &PgPool,
    project: Uuid,
    card: &CardInstance,
) -> Result<(Value, Option<Source>)> {
    let val = |k: &str| {
        card.config
            .get(k)
            .and_then(Value::as_str)
            .context("Association à la source absente")
    };
    let id = Uuid::parse_str(val("environmentId")?)?;
    let cap = val("capabilityId")?;
    let row=sqlx::query("SELECT e.source_key,c.item FROM environments e JOIN project_environments p ON p.environment_id=e.id CROSS JOIN LATERAL jsonb_array_elements(e.capabilities) c(item) WHERE p.project_id=$1 AND e.id=$2 AND e.error IS NULL AND c.item->>'id'=$3").bind(project).bind(id).bind(cap).fetch_optional(db).await?.context("Source détachée, indisponible ou capacité retirée")?;
    let item: Value = row.get("item");
    let key: Option<String> = row.get("source_key");
    let source = sources()?.into_iter().find(|s| Some(&s.id) == key.as_ref());
    ensure!(
        binding(&item, source.as_ref()).0 == card.kind,
        "Opération indisponible pour ce projet"
    );
    Ok((item, source))
}
pub async fn execute(
    db: &PgPool,
    project: Uuid,
    card: &CardInstance,
    input: Value,
) -> Result<Value> {
    let (item, source) = resolve(db, project, card).await?;
    let fields = item["fields"].as_array();
    let extract = |v: &Value| -> Result<serde_json::Map<String, Value>> {
        let obj = v.as_object().context("Objet JSON attendu")?;
        Ok(fields
            .into_iter()
            .flatten()
            .filter_map(|f| f.as_str())
            .filter_map(|k| obj.get(k).map(|v| (k.to_owned(), v.clone())))
            .collect())
    };
    match card.kind.as_str() {
        "source_event" => Ok(input),
        "source_resource" => {
            let rows = input
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or(std::slice::from_ref(&input));
            let mut result = vec![];
            for r in rows {
                let data = extract(r)?;
                ensure!(
                    !data.is_empty(),
                    "Aucun champ de la source dans les données reçues"
                );
                result.push(Value::Object(data));
            }
            Ok(Value::Array(result))
        }
        "source_action" => {
            let src = source.context("Service absent")?;
            let data = tokio::time::timeout(
                std::time::Duration::from_secs(20),
                src.read(
                    item["id"].as_str().context("Opération absente")?,
                    extract(&input)?,
                ),
            )
            .await?
            .map_err(|_| anyhow::anyhow!("Échec de la lecture distante"))?;
            ensure!(
                serde_json::to_vec(&data)?.len() <= 1_048_576,
                "Résultat trop volumineux"
            );
            Ok(data)
        }
        _ => anyhow::bail!("Carte inconnue"),
    }
}
