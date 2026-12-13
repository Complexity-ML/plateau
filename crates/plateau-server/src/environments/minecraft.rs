//! Minecraft : un bot rejoint un serveur Minecraft Java et obéit aux cartes (observer, aller à,
//! miner, fabriquer, écrire, s'arrêter). Aller à, Miner et Fabriquer s'arrêtent en erreur dès
//! qu'un ennemi approche à moins de 8 blocs : c'est un point d'arrêt pour le flux. Le bot tourne dans le connecteur de Plateau
//! (connectors/minecraft), joint par PLATEAU_MINECRAFT_CONNECTOR avec PLATEAU_MINECRAFT_TOKEN.
//! Adresse enregistrée : minecraft://nom_du_bot@hôte:port
use anyhow::{bail, ensure, Context, Result};
use serde_json::{json, Map, Value};
use std::time::Duration;

/// Le connecteur est installé sur ce serveur.
pub fn available() -> bool {
    connector().is_some()
}

fn connector() -> Option<(String, String)> {
    let url = std::env::var("PLATEAU_MINECRAFT_CONNECTOR").ok().filter(|v| !v.trim().is_empty())?;
    let token = std::env::var("PLATEAU_MINECRAFT_TOKEN").ok().filter(|v| v.len() >= 16)?;
    Some((url.trim_end_matches('/').to_string(), token))
}

pub fn address(host: &str, port: Option<u16>, name: &str) -> Result<String> {
    let host = host.trim();
    ensure!(!host.is_empty() && host.len() <= 253 && host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-'), "Adresse du serveur invalide");
    let name = name.trim();
    ensure!((3..=16).contains(&name.len()) && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'), "Nom du bot : 3 à 16 lettres, chiffres ou _");
    Ok(format!("minecraft://{name}@{host}:{}", port.unwrap_or(25565)))
}

fn server(url: &str) -> Result<Value> {
    let u = reqwest::Url::parse(url).context("Adresse invalide")?;
    ensure!(u.scheme() == "minecraft", "Adresse invalide");
    Ok(json!({"hote": u.host_str().context("Serveur manquant")?, "port": u.port().unwrap_or(25565), "nom": u.username()}))
}

fn op(id: &str, name: &str, access: &str, description: &str, fields: &[&str]) -> Value {
    json!({"id": id, "kind": "action", "name": name, "access": access, "description": description, "fields": fields})
}

pub fn operations() -> Value {
    json!([
        op("mc:observe", "Observer (Minecraft)", "read", "Position, vie, faim, inventaire, joueurs, blocs utiles et dangers proches.", &[]),
        op("mc:stop", "Arrêter le bot", "read", "Arrêt immédiat de tout mouvement, sans validation.", &[]),
        op("mc:goto", "Aller à", "write", "Se rendre aux coordonnées x, y, z. S’arrête si un ennemi approche.", &["x", "y", "z"]),
        op("mc:mine", "Miner", "write", "Miner les blocs les plus proches d’un type (ex. oak_log), 16 au plus. S’arrête si un ennemi approche.", &["bloc", "nombre"]),
        op("mc:craft", "Fabriquer", "write", "Fabriquer un objet (ex. oak_planks, wooden_pickaxe), avec un établi proche si besoin.", &["objet", "nombre"]),
        op("mc:chat", "Écrire dans le chat", "write", "Écrire un message dans le chat du serveur.", &["message"]),
    ])
}

/// Vérifie que le bot peut rejoindre le serveur, puis renvoie les opérations.
pub async fn discover(url: &str) -> Result<Vec<Value>> {
    call(url, "mc:observe", Map::new()).await?;
    Ok(operations().as_array().cloned().unwrap_or_default())
}

pub async fn call(url: &str, id: &str, args: Map<String, Value>) -> Result<Value> {
    let (base, token) = connector().context("Le connecteur Minecraft n’est pas installé sur ce serveur")?;
    let operation = id.strip_prefix("mc:").context("Opération inconnue")?;
    let res = reqwest::Client::builder()
        .timeout(Duration::from_secs(150))
        .build()?
        .post(format!("{base}/call"))
        .bearer_auth(token)
        .json(&json!({"serveur": server(url)?, "operation": operation, "champs": args}))
        .send()
        .await
        .context("Connecteur Minecraft injoignable")?;
    let ok = res.status().is_success();
    let body: Value = res.json().await.unwrap_or(Value::Null);
    if !ok {
        bail!("{}", body["erreur"].as_str().unwrap_or("échec du connecteur Minecraft"));
    }
    Ok(body)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn address_is_checked() {
        let a = address("minecraft", None, "PlateauBot").unwrap();
        assert_eq!(a, "minecraft://PlateauBot@minecraft:25565");
        assert_eq!(server(&a).unwrap(), json!({"hote":"minecraft","port":25565,"nom":"PlateauBot"}));
        assert!(address("a b", None, "Bot").is_err());
        assert!(address("mc.exemple.fr", Some(25570), "x").is_err());
    }
}
