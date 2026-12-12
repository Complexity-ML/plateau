//! Les connecteurs ne décrivent que ce que la source publie. Pas d'appel des outils.
use anyhow::{ensure, Context, Result};
use rmcp::{
    model::ClientConfig,
    transport::{
        streamable_http_client::StreamableHttpClientTransportConfig, StreamableHttpClientTransport,
    },
    ServiceExt,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeSet;

#[derive(Deserialize)]
pub struct Source {
    pub id: String,
    pub name: String,
    pub kind: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub token: String,
    #[serde(default)]
    pub allowed_reads: Vec<String>,
}

fn keys(v: &Value) -> Vec<&str> {
    v.as_object()
        .into_iter()
        .flat_map(|m| m.keys())
        .map(String::as_str)
        .collect()
}

fn openapi(doc: &Value) -> Result<Vec<Value>> {
    ensure!(
        doc["openapi"].as_str().is_some_and(|s| s.starts_with("3."))
            && (doc["paths"].is_object()
                || doc["webhooks"].is_object()
                || doc["components"].is_object()),
        "Document OpenAPI 3 JSON attendu"
    );
    let mut items = vec![];
    for name in keys(&doc["components"]["schemas"]) {
        ensure!(items.len() < 2000, "Trop de schémas");
        let schema = &doc["components"]["schemas"][name];
        items.push(json!({"id":format!("schema:{name}"),"kind":"resource","name":name,"fields":keys(&schema["properties"])}));
    }
    for section in ["paths", "webhooks"] {
        for path in keys(&doc[section]) {
            let entry = &doc[section][path];
            for method in [
                "get", "post", "put", "delete", "patch", "head", "options", "trace",
            ] {
                let Some(op) = entry.get(method).filter(|v| v.is_object()) else {
                    continue;
                };
                ensure!(
                    items.len() < 2000 && path.len() <= 900,
                    "Trop de capacités ou chemin trop long"
                );
                let id = format!("{} {path}", method.to_uppercase());
                let name = op["operationId"]
                    .as_str()
                    .or(op["summary"].as_str())
                    .unwrap_or(&id);
                let mut fields = BTreeSet::new();
                for params in [&entry["parameters"], &op["parameters"]] {
                    if let Some(params) = params.as_array() {
                        fields.extend(params.iter().filter_map(|v| v["name"].as_str()));
                    }
                }
                let body = &op["requestBody"]["content"]["application/json"]["schema"];
                fields.extend(keys(&body["properties"]));
                let mut links = BTreeSet::new();
                for schema in std::iter::once(body).chain(
                    keys(&op["responses"])
                        .into_iter()
                        .map(|k| &op["responses"][k]["content"]["application/json"]["schema"]),
                ) {
                    for def in [schema, &schema["items"]] {
                        if let Some(s) = def["$ref"]
                            .as_str()
                            .and_then(|v| v.strip_prefix("#/components/schemas/"))
                        {
                            links.insert(format!("schema:{s}"));
                        }
                    }
                }
                items.push(json!({"id":format!("{section}:{id}"),"kind":if section=="webhooks" {"event"} else {"action"},"name":name,"description":id,"fields":fields,"related":links}));
            }
        }
    }
    Ok(items)
}

fn manifest(doc: &Value) -> Result<Vec<Value>> {
    let array = doc["capabilities"]
        .as_array()
        .context("Le manifeste doit contenir une liste capabilities")?;
    let mut items = vec![];
    ensure!(array.len() <= 2000, "Trop de capacités");
    for item in array {
        let mut cleaned = json!({});
        for key in [
            "id",
            "kind",
            "name",
            "description",
            "state",
            "fields",
            "related",
        ] {
            if let Some(v) = item.get(key) {
                if matches!(key, "fields" | "related") {
                    ensure!(
                        v.as_array().is_some_and(|a| a.iter().all(Value::is_string)),
                        "fields et related doivent être des listes de textes"
                    );
                } else {
                    ensure!(v.is_string(), "Propriété du manifeste non textuelle");
                }
                cleaned[key] = v.clone();
            }
        }
        items.push(cleaned);
    }
    Ok(items)
}

fn checked(mut items: Vec<Value>) -> Result<Value> {
    ensure!(
        items.len() <= 2000,
        "Maximum de 2 000 capacités par environnement"
    );
    let mut ids = BTreeSet::new();
    for item in &items {
        for key in ["id", "kind", "name"] {
            ensure!(
                item[key]
                    .as_str()
                    .is_some_and(|s| !s.trim().is_empty() && s.len() <= 1024),
                "Chaque capacité doit avoir un id, un kind et un name"
            );
        }
        ensure!(
            ids.insert(item["id"].as_str().unwrap()),
            "Identifiants de capacité dupliqués"
        );
    }
    items.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    ensure!(
        serde_json::to_vec(&items)?.len() <= 1_048_576,
        "Registre trop volumineux"
    );
    Ok(Value::Array(items))
}

pub fn parse(kind: &str, doc: &Value) -> Result<Value> {
    checked(match kind {
        "openapi" => openapi(doc)?,
        "manifest" => manifest(doc)?,
        _ => anyhow::bail!("Format inconnu"),
    })
}

async fn mcp(source: &Source, client: reqwest::Client) -> Result<Value> {
    let mut config = StreamableHttpClientTransportConfig::with_uri(source.url.clone());
    if !source.token.is_empty() {
        config = config.auth_header(source.token.clone());
    }
    let transport = StreamableHttpClientTransport::with_client(client, config);
    let peer = ClientConfig::default().serve(transport).await?;
    let info = peer.peer_info().context("Initialisation MCP incomplète")?;
    let mut items = vec![];
    if info.capabilities.tools.is_some() {
        for tool in peer.list_all_tools_with_max_pages(20).await?.items {
            let t = serde_json::to_value(tool)?;
            items.push(json!({"id":format!("tool:{}",t["name"].as_str().unwrap_or_default()),"name":t["name"],"kind":"action","description":t["description"],"fields":keys(&t["inputSchema"]["properties"])}));
        }
    }
    if info.capabilities.resources.is_some() {
        for r in peer.list_all_resources_with_max_pages(20).await?.items {
            let r = serde_json::to_value(r)?;
            let uri = r["uri"].as_str().unwrap_or_default();
            items.push(json!({"id":format!("resource:{}",crate::auth::sha256_hex(uri)),"kind":"resource","name":r["name"],"description":r["description"]}));
        }
    }
    if info.capabilities.prompts.is_some() {
        for p in peer.list_all_prompts_with_max_pages(20).await?.items {
            let p = serde_json::to_value(p)?;
            items.push(json!({"id":format!("prompt:{}",p["name"].as_str().unwrap_or_default()),"kind":"prompt","name":p["name"],"description":p["description"]}));
        }
    }
    peer.cancel().await?;
    checked(items)
}

pub async fn fetch(source: &Source) -> Result<Value> {
    let url = reqwest::Url::parse(&source.url)?;
    ensure!(
        url.scheme() == "https"
            || (url.scheme() == "http"
                && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))),
        "HTTPS requis"
    );
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .build()?;
    if source.kind == "mcp" {
        return mcp(source, client).await;
    }
    let mut get = client.get(url);
    if !source.token.is_empty() {
        get = get.bearer_auth(&source.token);
    }
    let mut res = get.send().await?.error_for_status()?;
    ensure!(res.status().is_success(), "Réponse HTTP inattendue");
    let mut data = Vec::new();
    while let Some(chunk) = res.chunk().await? {
        ensure!(
            data.len() + chunk.len() <= 2_097_152,
            "Source trop volumineuse"
        );
        data.extend_from_slice(&chunk);
    }
    parse(&source.kind, &serde_json::from_slice(&data)?)
}

impl Source {
    pub fn allows(&self, id: &str) -> bool {
        self.allowed_reads.iter().any(|a| a == id)
            && ((self.kind == "mcp" && id.starts_with("tool:"))
                || (self.kind == "openapi"
                    && id.strip_prefix("paths:GET /").is_some_and(|p| {
                        p.chars()
                            .all(|c| c.is_ascii_alphanumeric() || "/_-.".contains(c))
                            && !p.contains("..")
                            && !p.starts_with('/')
                    })))
    }
    pub async fn read(&self, id: &str, args: serde_json::Map<String, Value>) -> Result<Value> {
        ensure!(self.allows(id), "Opération non autorisée");
        let mut url = reqwest::Url::parse(&self.url)?;
        ensure!(
            url.scheme() == "https"
                || (url.scheme() == "http"
                    && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))),
            "HTTPS requis"
        );
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        if self.kind == "mcp" {
            let mut config = StreamableHttpClientTransportConfig::with_uri(self.url.clone());
            if !self.token.is_empty() {
                config = config.auth_header(self.token.clone());
            }
            let peer = ClientConfig::default()
                .serve(StreamableHttpClientTransport::with_client(client, config))
                .await?;
            let result = peer
                .call_tool(
                    rmcp::model::CallToolRequestParams::new(id[5..].to_string())
                        .with_arguments(args),
                )
                .await?;
            peer.cancel().await?;
            ensure!(!result.is_error.unwrap_or(false), "Échec de l’outil MCP");
            return Ok(result
                .structured_content
                .unwrap_or_else(|| json!(result.content)));
        }
        url.set_path(&id["paths:GET ".len()..]);
        url.set_query(None);
        for (k, v) in args {
            ensure!(
                v.is_string() || v.is_number() || v.is_boolean(),
                "Paramètre GET non scalaire"
            );
            url.query_pairs_mut().append_pair(
                &k,
                &v.as_str()
                    .map(str::to_string)
                    .unwrap_or_else(|| v.to_string()),
            );
        }
        let mut req = client.get(url);
        if !self.token.is_empty() {
            req = req.bearer_auth(&self.token)
        }
        let mut res = req.send().await?;
        ensure!(res.status().is_success(), "Lecture impossible");
        let mut bytes = Vec::new();
        while let Some(chunk) = res.chunk().await? {
            ensure!(
                bytes.len() + chunk.len() <= 1_048_576,
                "Réponse trop longue"
            );
            bytes.extend(chunk);
        }
        Ok(serde_json::from_slice(&bytes)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn manifest_keeps_unknown_kinds_without_extra_fields() {
        let obj = json!({"id":"data","kind":"legacy","name":"Facturation","state":"ok","fields":["code"],"password":"secret"});
        let items = parse("manifest", &json!({"capabilities":[obj]})).unwrap();
        assert_eq!(items[0]["kind"], "legacy");
        assert!(items[0].get("password").is_none());
        assert!(parse("manifest", &json!({"capabilities":[obj,obj]})).is_err());
        assert!(parse(
            "manifest",
            &json!({"capabilities":[{"id":"a","kind":"x","name":"y","fields":[123]}]})
        )
        .is_err());
    }
    #[test]
    fn openapi_projects_operations_events_and_schemas() {
        let data = json!({"openapi":"3.1.0","components":{"schemas":{"Job":{"properties":{"ref":{"type":"string"}}}}},"paths":{"/jobs/{id}":{"parameters":[{"name":"id"}],"get":{"operationId":"getJob","responses":{"200":{"content":{"application/json":{"schema":{"$ref":"#/components/schemas/Job"}}}}}}}},"webhooks":{"updated":{"post":{"operationId":"updated"}}}});
        let list = parse("openapi", &data).unwrap();
        assert_eq!(list[0]["fields"], json!(["id"]));
        assert_eq!(list[0]["related"], json!(["schema:Job"]));
        assert_eq!(list[1]["fields"], json!(["ref"]));
        assert_eq!(list[2]["kind"], "event");
        assert!(parse("openapi", &json!({"paths":{}})).is_err());
    }
}
