//! Ce que fait chaque carte quand elle s'exécute. Appelé depuis les activités Temporal.
//!
//! Les cartes qui écriraient vers l'extérieur (email, Slack) remplissent une boîte d'envoi
//! tant qu'aucun identifiant n'est branché. Les commandes cloud de la bêta agissent sur un
//! bac à sable de ressources fictives stocké dans Postgres.

use std::collections::BTreeMap;

use plateau_core::CardInstance;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{PgPool, Row};
use uuid::Uuid;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct CardOutcome {
    pub ok: bool,
    pub message: String,
    /// Sorties par port.
    pub outputs: BTreeMap<String, Value>,
    /// Incident signalé par une carte de vérification.
    pub incident: Option<String>,
}

impl CardOutcome {
    pub(super) fn ok(message: impl Into<String>, port: &str, value: Value) -> Self {
        Self { ok: true, message: message.into(), outputs: BTreeMap::from([(port.to_string(), value)]), incident: None }
    }
    fn done(message: impl Into<String>) -> Self {
        Self { ok: true, message: message.into(), ..Default::default() }
    }
    pub fn error(message: impl Into<String>) -> Self {
        Self { ok: false, message: message.into(), ..Default::default() }
    }
}

fn cfg<'a>(card: &'a CardInstance, key: &str, default: &'a str) -> &'a str {
    card.config.get(key).and_then(Value::as_str).unwrap_or(default)
}

pub async fn run(db: &PgPool, project: Uuid, card: &CardInstance, input: Value) -> anyhow::Result<CardOutcome> {
    Ok(match card.kind.as_str() {
        "source_event"|"source_resource"|"source_action"|"source_write"=>{
            let value=crate::environments::palette::execute(db,project,card,input).await?;
            CardOutcome::ok("Données traitées","out",value)
        }
        "manual" | "webhook" | "schedule" | "form" | "inbound_email" => CardOutcome::ok("Déclenché", "out", input),
        "postgres" => {
            insert_row(db, project, &card.id, &input).await?;
            let rows = latest_rows(db, project, &card.id, 20).await?;
            CardOutcome::ok(format!("Ligne enregistrée ({} au total)", count_rows(db, project, &card.id).await?), "rows", Value::Array(rows))
        }
        "storage" => {
            insert_row(db, project, &card.id, &input).await?;
            CardOutcome::ok("Fichier déposé", "files", json!([input]))
        }
        "queue" | "loop" => {
            let items = as_items(&input);
            let port = if card.kind == "queue" { "out" } else { "item" };
            CardOutcome::ok(format!("{} élément(s) transmis", items.len()), port, Value::Array(items))
        }
        "code_typescript" | "code_python" | "container" => CardOutcome::ok(
            "Bac à sable de code pas encore branché : l'entrée est transmise telle quelle",
            "out",
            input,
        ),
        "map_fields" => match super::dynamic::project(&input,cfg(card,"mapping","")) {
            Ok(v)=>CardOutcome::ok("Champs transmis","out",v),
            Err(e)=>CardOutcome::error(e)
        },
        "agent" if cfg(card,"mode","llm")=="demo" => agent(card,&input),
        "agent" => super::agent::execute(db,project,card,&input).await?,
        "condition" => condition(card, &input),
        "http_api" => {
            insert_row(db, project, &card.id, &input).await?;
            CardOutcome::done(format!("Publication simulée sur {}", cfg(card, "route", "la route")))
        }
        "email" | "slack" => {
            let to = if card.kind == "email" { cfg(card, "to", "?") } else { cfg(card, "channel", "?") };
            let body = cfg(card,"body","");
            let message = if body.is_empty() {input} else {json!(body)};
            insert_row(db, project, &card.id, &json!({ "to": to, "subject":cfg(card,"subject",""),"message": message })).await?;
            CardOutcome::done(format!("Ajouté à la boîte d'envoi pour {to} (aucun envoi réel sans identifiants)"))
        }
        "cloud_inventory" => {
            seed_sandbox(db, project).await?;
            let orphans_only = cfg(card, "filter", "orphans") == "orphans";
            let rows = inventory(db, project, orphans_only).await?;
            CardOutcome::ok(format!("{} ressource(s) trouvée(s)", rows.len()), "out", Value::Array(rows))
        }
        "cloud_commands" => commands(db, project, card, &input).await?,
        "verify" => verify(card, &input),
        "bounds" => CardOutcome::ok("Transmis", "out", input),
        other => CardOutcome::error(format!("Type de carte inconnu : {other}")),
    })
}

fn as_items(v: &Value) -> Vec<Value> {
    match v {
        Value::Array(a) => a.clone(),
        Value::Null => vec![],
        other => vec![other.clone()],
    }
}

// ---------------------------------------------------------------- agent de règles

/// Agent local à base de règles : aucun fournisseur de modèle n'est encore branché.
fn agent(card: &CardInstance, input: &Value) -> CardOutcome {
    let text = ["message", "text", "body", "subject", "title"]
        .iter()
        .filter_map(|k| input.get(k).and_then(Value::as_str))
        .collect::<Vec<_>>()
        .join(" ");
    let text = if text.is_empty() { input.to_string() } else { text };
    let t = text.to_lowercase();
    let intent = if ["rembours", "refund", "argent", "rendre"].iter().any(|k| t.contains(k)) {
        "remboursement"
    } else if ["colis", "livraison", "reçu", "recu", "suivi"].iter().any(|k| t.contains(k)) {
        "livraison"
    } else if ["facture", "paiement", "prélèvement"].iter().any(|k| t.contains(k)) {
        "facturation"
    } else {
        "autre"
    };
    let priority = if ["urgent", "immédiat", "inacceptable", "!!"].iter().any(|k| t.contains(k)) { "haute" } else { "normale" };
    let budget = card.config.get("budget_eur_day").and_then(Value::as_f64).unwrap_or(20.0);
    CardOutcome::ok(
        format!("Intention : {intent}, priorité {priority} (agent de règles local, budget {budget} €/jour)"),
        "out",
        json!({ "intent": intent, "priority": priority, "text": text, "source": input }),
    )
}

// ---------------------------------------------------------------- condition

/// Comparaison sans interpréter le contenu des champs comme du code.
pub fn eval_rule(rule: &str, input: &Value) -> Result<bool, String> {
    let pos = rule.find(['=', '!', '<', '>']).ok_or("Comparateur absent")?;
    let (left, rest) = rule.split_at(pos);
    let op = ["==", "!=", ">=", "<=", ">", "<"].into_iter()
        .find(|op| rest.starts_with(op)).ok_or("Comparateur inconnu")?;
    let read = |key: &str| {
        if key == "input" { return Ok(input); }
        super::dynamic::at(input, key.strip_prefix("input.").unwrap_or(key))
            .ok_or_else(|| format!("Champ absent : {key}"))
    };
    let cur = read(left.trim())?;
    let right = rest[op.len()..].trim();
    if right.is_empty() { return Err("Valeur de comparaison absente".into()); }
    let expected = if right.starts_with("input.") { read(right)?.clone() } else {
        serde_json::from_str(right).unwrap_or_else(|_| json!(right))
    };
    if op == "==" { return Ok(cur == &expected); }
    if op == "!=" { return Ok(cur != &expected); }
    let number = |v:&Value| v.as_f64().or_else(||v.as_str()?.parse::<f64>().ok())
        .filter(|n| n.is_finite()).ok_or("Deux nombres sont attendus");
    let (a,b) = (number(cur)?,number(&expected)?);
    Ok(match op { ">" => a>b, "<" => a<b, ">=" => a>=b, _ => a<=b })
}

fn condition(card: &CardInstance, input: &Value) -> CardOutcome {
    let rule = cfg(card, "rule", "");
    match eval_rule(rule, input) {
        Ok(true) => CardOutcome::ok("Oui", "yes", input.clone()),
        Ok(false) => CardOutcome::ok("Non", "no", input.clone()),
        Err(e) => CardOutcome::error(e),
    }
}

// ---------------------------------------------------------------- données des cartes

async fn insert_row(db: &PgPool, project: Uuid, card: &str, data: &Value) -> sqlx::Result<()> {
    sqlx::query("INSERT INTO card_rows (project_id, card_id, data) VALUES ($1, $2, $3)")
        .bind(project)
        .bind(card)
        .bind(sqlx::types::Json(data))
        .execute(db)
        .await?;
    Ok(())
}

async fn latest_rows(db: &PgPool, project: Uuid, card: &str, limit: i64) -> sqlx::Result<Vec<Value>> {
    let rows = sqlx::query("SELECT data FROM card_rows WHERE project_id = $1 AND card_id = $2 ORDER BY id DESC LIMIT $3")
        .bind(project)
        .bind(card)
        .bind(limit)
        .fetch_all(db)
        .await?;
    rows.into_iter().map(|r| r.try_get::<sqlx::types::Json<Value>, _>("data").map(|j| j.0)).collect()
}

async fn count_rows(db: &PgPool, project: Uuid, card: &str) -> sqlx::Result<i64> {
    sqlx::query_scalar("SELECT count(*) FROM card_rows WHERE project_id = $1 AND card_id = $2")
        .bind(project)
        .bind(card)
        .fetch_one(db)
        .await
}

// ---------------------------------------------------------------- bac à sable cloud

/// Crée le bac à sable du projet s'il n'existe pas : 48 ressources, dont 30 sans propriétaire.
/// Deux d'entre elles ont l'air orphelines mais servent encore : la vérification doit les attraper.
pub async fn seed_sandbox(db: &PgPool, project: Uuid) -> sqlx::Result<()> {
    let n: i64 = sqlx::query_scalar("SELECT count(*) FROM sandbox_resources WHERE project_id = $1").bind(project).fetch_one(db).await?;
    if n > 0 {
        return Ok(());
    }
    let kinds = [("disk", "disque"), ("ip", "ip"), ("snapshot", "snapshot"), ("vm", "vm")];
    let regions = ["fr-par", "nl-ams", "fr-par", "pl-waw"];
    let owners = ["equipe-api", "equipe-data", "equipe-web"];
    let mut tx = db.begin().await?;
    for i in 0..48i32 {
        let (kind, prefix) = kinds[(i as usize * 7) % 4];
        let orphan = i < 30;
        // Pièges : sans propriétaire, mais encore utilisées.
        let trap = i == 14 || i == 27;
        let name = if trap {
            format!("{prefix}-legacy-prod-{:02}", i)
        } else if orphan {
            format!("{prefix}-old-test-{:02}", i)
        } else {
            format!("{prefix}-{}-{:02}", owners[i as usize % 3], i)
        };
        let monthly = match kind {
            "disk" => 4.0 + (i % 5) as f64 * 3.5,
            "ip" => 2.9,
            "snapshot" => 1.2 + (i % 4) as f64,
            _ => 14.0 + (i % 3) as f64 * 9.0,
        };
        sqlx::query(
            "INSERT INTO sandbox_resources (project_id, id, seq, kind, name, region, owner, in_use, state, monthly_eur)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', $9)",
        )
        .bind(project)
        .bind(format!("res-{i:03}"))
        .bind(i)
        .bind(kind)
        .bind(name)
        .bind(regions[i as usize % 4])
        .bind(if orphan { None } else { Some(owners[i as usize % 3]) })
        .bind(trap || !orphan)
        .bind(monthly)
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await
}

pub async fn reset_sandbox(db: &PgPool, project: Uuid) -> sqlx::Result<()> {
    sqlx::query("DELETE FROM sandbox_resources WHERE project_id = $1").bind(project).execute(db).await?;
    seed_sandbox(db, project).await
}

fn resource_json(r: &sqlx::postgres::PgRow) -> Value {
    json!({
        "id": r.get::<String, _>("id"),
        "name": r.get::<String, _>("name"),
        "kind": r.get::<String, _>("kind"),
        "region": r.get::<String, _>("region"),
        "state": r.get::<String, _>("state"),
        "monthlyEur": r.get::<f64, _>("monthly_eur"),
    })
}

async fn inventory(db: &PgPool, project: Uuid, orphans_only: bool) -> sqlx::Result<Vec<Value>> {
    let sql = if orphans_only {
        "SELECT * FROM sandbox_resources WHERE project_id = $1 AND owner IS NULL AND state <> 'deleted' ORDER BY seq"
    } else {
        "SELECT * FROM sandbox_resources WHERE project_id = $1 AND state <> 'deleted' ORDER BY seq"
    };
    let rows = sqlx::query(sql).bind(project).fetch_all(db).await?;
    Ok(rows.iter().map(resource_json).collect())
}

/// Résumé du bac à sable, pour l'inspecteur.
pub async fn sandbox_summary(db: &PgPool, project: Uuid) -> sqlx::Result<Value> {
    let rows = sqlx::query(
        "SELECT state, count(*) AS n, coalesce(sum(monthly_eur), 0) AS eur, count(*) FILTER (WHERE in_use) AS used
         FROM sandbox_resources WHERE project_id = $1 GROUP BY state",
    )
    .bind(project)
    .fetch_all(db)
    .await?;
    let mut by_state = serde_json::Map::new();
    let mut broken = 0i64;
    for r in &rows {
        let state: String = r.get("state");
        let used: i64 = r.get("used");
        if state != "active" && state != "tagged" {
            broken += used;
        }
        by_state.insert(state, json!({ "count": r.get::<i64, _>("n"), "monthlyEur": r.get::<f64, _>("eur") }));
    }
    Ok(json!({ "byState": by_state, "inUseHit": broken }))
}

async fn commands(db: &PgPool, project: Uuid, card: &CardInstance, input: &Value) -> anyhow::Result<CardOutcome> {
    let command = cfg(card, "command", "delete");
    let (state, verb) = match command {
        "tag" => ("tagged", "taguée"),
        "stop" => ("stopped", "arrêtée"),
        "delete" => ("deleted", "supprimée"),
        other => return Ok(CardOutcome::error(format!("Commande inconnue : {other}"))),
    };
    let mut results = Vec::new();
    let mut errors = 0;
    for item in as_items(input) {
        let Some(id) = item.get("id").and_then(Value::as_str) else {
            errors += 1;
            results.push(json!({ "ok": false, "error": "élément sans identifiant" }));
            continue;
        };
        let row = sqlx::query(
            "UPDATE sandbox_resources SET state = $3,
                    tags = CASE WHEN $3 = 'tagged' THEN tags || '{\"plateau\": \"a-supprimer\"}'::jsonb ELSE tags END
             WHERE project_id = $1 AND id = $2 AND state <> 'deleted'
             RETURNING name, in_use, monthly_eur",
        )
        .bind(project)
        .bind(id)
        .bind(state)
        .fetch_optional(db)
        .await?;
        match row {
            Some(r) => results.push(json!({
                "id": id, "name": r.get::<String, _>("name"), "action": command, "ok": true,
                "wasInUse": r.get::<bool, _>("in_use"), "monthlyEur": r.get::<f64, _>("monthly_eur"),
            })),
            None => {
                errors += 1;
                results.push(json!({ "id": id, "action": command, "ok": false, "error": "ressource introuvable ou déjà supprimée" }));
            }
        }
    }
    let ok = results.len() - errors;
    Ok(CardOutcome::ok(format!("{ok} ressource(s) {verb}(s), {errors} erreur(s)"), "out", Value::Array(results)))
}

// ---------------------------------------------------------------- vérification

fn verify(card: &CardInstance, input: &Value) -> CardOutcome {
    let items = as_items(input);
    let total = items.len().max(1);
    let errors = items.iter().filter(|i| i.get("ok") == Some(&Value::Bool(false))).count();
    let in_use: Vec<String> = items
        .iter()
        .filter(|i| i.get("wasInUse") == Some(&Value::Bool(true)) && i.get("action").and_then(Value::as_str) != Some("tag"))
        .filter_map(|i| i.get("name").and_then(Value::as_str).map(str::to_owned))
        .collect();
    let incident = match cfg(card, "check", "no_in_use") {
        "error_rate" => {
            let max = card.config.get("max_error_pct").and_then(Value::as_f64).unwrap_or(0.0);
            let pct = errors as f64 * 100.0 / total as f64;
            (pct > max).then(|| format!("Taux d'erreur {pct:.0} % au-dessus du seuil de {max:.0} %"))
        }
        _ => (!in_use.is_empty()).then(|| format!("Ressource encore utilisée touchée : {}", in_use.join(", "))),
    };
    let saved: f64 = items
        .iter()
        .filter(|i| i.get("ok") == Some(&Value::Bool(true)))
        .filter_map(|i| i.get("monthlyEur").and_then(Value::as_f64))
        .sum();
    let report = json!({
        "processed": items.len(), "errors": errors, "incident": incident, "monthlyEurSaved": (saved * 100.0).round() / 100.0,
    });
    CardOutcome {
        ok: true,
        message: incident.clone().unwrap_or_else(|| format!("Séquence saine : {} élément(s), {} erreur(s)", items.len(), errors)),
        outputs: BTreeMap::from([("out".into(), report)]),
        incident,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rules() {
        let v = json!({ "intent": "remboursement", "n": 3, "deep": { "ok": true } });
        assert!(eval_rule("input.intent == \"remboursement\"", &v).unwrap());
        assert!(!eval_rule("input.intent != \"remboursement\"", &v).unwrap());
        assert!(eval_rule("input.n == 3", &v).unwrap());
        assert!(eval_rule("input.deep.ok == true", &v).unwrap());
        assert!(eval_rule("input.n >= 3", &v).unwrap());
        assert!(eval_rule("input.n < input.limit", &json!({"n":"2","limit":5})).unwrap());
        assert!(eval_rule("input.missing != 4", &v).is_err());
        assert!(eval_rule("nimporte quoi", &v).is_err());
    }

    #[test]
    fn verify_catches_in_use() {
        let card = CardInstance { id: "v".into(), kind: "verify".into(), label: "v".into(), x: 0.0, y: 0.0, zone_id: None, config: Default::default() };
        let ok = verify(&card, &json!([{ "ok": true, "action": "delete", "wasInUse": false, "name": "a", "monthlyEur": 2.0 }]));
        assert!(ok.incident.is_none());
        let bad = verify(&card, &json!([{ "ok": true, "action": "delete", "wasInUse": true, "name": "disk-legacy-prod-14" }]));
        assert!(bad.incident.unwrap().contains("disk-legacy-prod-14"));
    }

    #[test]
    fn agent_classifies() {
        let card = CardInstance { id: "a".into(), kind: "agent".into(), label: "a".into(), x: 0.0, y: 0.0, zone_id: None, config: Default::default() };
        let out = agent(&card, &json!({ "message": "Je veux être remboursé, c'est urgent" }));
        assert_eq!(out.outputs["out"]["intent"], "remboursement");
        assert_eq!(out.outputs["out"]["priority"], "haute");
    }
}
