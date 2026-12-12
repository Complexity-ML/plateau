use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use ts_rs::TS;

use crate::cost::CostModel;
use crate::wires::PortType;

/// Famille de carte (couleur de l'icône, rangement dans la palette).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(export)]
pub enum CardFamily {
    Trigger,
    Data,
    Compute,
    Agent,
    Logic,
    Output,
    /// Automatisation bornée (bêta, activée projet par projet).
    Automation,
}

impl CardFamily {
    pub const ALL: [CardFamily; 7] = [
        CardFamily::Trigger,
        CardFamily::Data,
        CardFamily::Compute,
        CardFamily::Agent,
        CardFamily::Logic,
        CardFamily::Output,
        CardFamily::Automation,
    ];

    pub fn label(self) -> &'static str {
        match self {
            CardFamily::Trigger => "Déclencheurs",
            CardFamily::Data => "Données",
            CardFamily::Compute => "Calcul",
            CardFamily::Agent => "Agents",
            CardFamily::Logic => "Logique",
            CardFamily::Output => "Sorties",
            CardFamily::Automation => "Automatisation (bêta)",
        }
    }
}

/// Une entrée ou une sortie de carte.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PortSpec {
    pub id: String,
    pub label: String,
    pub port_type: PortType,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SelectOption {
    pub value: String,
    pub label: String,
    /// Coût fixe mensuel ajouté quand cette option est choisie.
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub monthly_eur: Option<f64>,
    /// Coût pour 1 000 exécutions ajouté quand cette option est choisie.
    #[ts(optional)]
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub per_1k_runs_eur: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
#[ts(export)]
pub enum ConfigFieldKind {
    Text,
    LongText,
    Number,
    Bool,
    Code { language: String },
    Secret,
    Select { options: Vec<SelectOption> },
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ConfigField {
    pub key: String,
    pub label: String,
    pub kind: ConfigFieldKind,
    #[ts(type = "unknown")]
    pub default: Value,
}

/// Définition d'un type de carte dans le catalogue.
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CardKind {
    pub id: String,
    pub family: CardFamily,
    pub label: String,
    pub description: String,
    pub icon: String,
    pub inputs: Vec<PortSpec>,
    pub outputs: Vec<PortSpec>,
    pub config: Vec<ConfigField>,
    pub cost: CostModel,
    /// La carte écrit vers l'extérieur (paiement, envoi, suppression) : approbation par défaut.
    pub writes_externally: bool,
    /// Carte en bêta : visible seulement si la bêta est activée sur le projet.
    pub beta: bool,
}

fn port(id: &str, label: &str, t: PortType) -> PortSpec {
    PortSpec { id: id.into(), label: label.into(), port_type: t }
}

fn field(key: &str, label: &str, kind: ConfigFieldKind, default: Value) -> ConfigField {
    ConfigField { key: key.into(), label: label.into(), kind, default }
}

fn opt(value: &str, label: &str, monthly: Option<f64>, per_1k: Option<f64>) -> SelectOption {
    SelectOption { value: value.into(), label: label.into(), monthly_eur: monthly, per_1k_runs_eur: per_1k }
}

fn select(options: Vec<SelectOption>) -> ConfigFieldKind {
    ConfigFieldKind::Select { options }
}

#[allow(clippy::too_many_arguments)]
fn card(
    id: &str,
    family: CardFamily,
    label: &str,
    description: &str,
    icon: &str,
    inputs: Vec<PortSpec>,
    outputs: Vec<PortSpec>,
    mut config: Vec<ConfigField>,
    cost: CostModel,
    writes_externally: bool,
) -> CardKind {
    config.insert(0,field("input_path","Données à traiter",ConfigFieldKind::Text,json!("")));
    CardKind {
        id: id.into(),
        family,
        label: label.into(),
        description: description.into(),
        icon: icon.into(),
        inputs,
        outputs,
        config,
        cost,
        writes_externally,
        beta: family == CardFamily::Automation,
    }
}

/// Le catalogue des cartes de la v1 (voir « Périmètre du MVP » dans le doc produit).
///
/// Les prix sont des estimations de départ, à recaler sur les grilles publiques des clouds.
pub fn catalog() -> Vec<CardKind> {
    use CardFamily::*;
    use PortType::*;
    let free = CostModel::default();
    let inbound = || field("receive", "Accepter les événements externes", ConfigFieldKind::Bool, json!(false));
    vec![
        card("manual", Trigger, "Départ manuel", "Démarre avec les données JSON saisies dans le plateau.", "play",
             vec![],vec![port("out","Événement",Event)],vec![],free,false),
        card("source_event",Trigger,"Événement associé","Reçoit un événement transmis au point de réception de la carte. Aucun abonnement externe automatique.","trigger",vec![],vec![port("out","Événement",Event)],vec![inbound()],free,false),
        card("source_resource",Data,"Projection de champs","Extrait des données reçues les champs décrits par la source. Aucune lecture de lignes distantes.","data",vec![port("in","Objet ou liste",Event)],vec![port("out","Lignes",Table)],vec![],free,false),
        card("source_action",Compute,"Lecture du service","Appelle une opération de lecture du service avec les champs reçus.","api",vec![port("in","Paramètres",Event)],vec![port("out","Résultat",Event)],vec![],free,false),
        card("source_write",Compute,"Écriture du service","Appelle une opération qui modifie le service. Le flux attend une validation humaine, sauf dans une séquence bornée.","api",vec![port("in","Paramètres",Event)],vec![port("out","Résultat",Event)],vec![],free,true),
        // ---- Déclencheurs
        card("webhook", Trigger, "Webhook", "Reçoit un appel HTTP et émet un événement.", "trigger",
            vec![], vec![port("out", "Requête", Event)],
            vec![inbound()],
            CostModel { per_1k_runs_eur: 0.02, ..free }, false),
        card("schedule", Trigger, "Horaire", "Déclenche le flux à intervalle régulier.", "trigger",
            vec![], vec![port("out", "Tic", Event)],
            vec![field("cron", "Expression cron", ConfigFieldKind::Text, json!("0 * * * *"))],
            free, false),
        card("form", Trigger, "Formulaire", "Reçoit les champs envoyés par le serveur de votre formulaire existant.", "trigger",
            vec![], vec![port("out", "Réponse", Event)],
            vec![inbound()],
            CostModel { per_1k_runs_eur: 0.02, ..free }, false),
        card("inbound_email", Trigger, "Email entrant", "Reçoit les messages transmis par le webhook de votre service de messagerie.", "trigger",
            vec![], vec![port("out", "Email", Event)], vec![inbound()], free, false),
        card("map_fields", Logic, "Sélection de champs", "Transforme un événement en message, sans IA. Laissez vide pour tout transmettre.", "flow",
            vec![port("in", "Événement", Event)], vec![port("out", "Message", Message)],
            vec![field("mapping", "Un champ par ligne · nom = client.nom", ConfigFieldKind::LongText, json!(""))], free, false),
        // ---- Données
        card("postgres", Data, "Base Postgres", "Base relationnelle managée.", "data",
            vec![port("in", "Écriture", Event)], vec![port("rows", "Lignes", Table)],
            vec![field("size", "Taille", select(vec![
                opt("s", "S · 1 vCPU, 2 Go", Some(15.0), None),
                opt("m", "M · 2 vCPU, 8 Go", Some(60.0), None),
                opt("l", "L · 4 vCPU, 16 Go", Some(140.0), None),
            ]), json!("s"))],
            free, false),
        card("storage", Data, "Stockage de fichiers", "Stockage objet compatible S3.", "data",
            vec![port("in", "Dépôt", Event)], vec![port("files", "Fichiers", File)],
            vec![field("gb", "Volume estimé (Go)", ConfigFieldKind::Number, json!(50))],
            CostModel { per_gb_month_eur: 0.02, ..free }, false),
        card("queue", Data, "File de messages", "File qui découple les étapes et transforme un lot en événements.", "queue",
            vec![port("in", "Entrée", Table)], vec![port("out", "Message", Event)],
            vec![],
            CostModel { base_monthly_eur: 5.0, per_1k_runs_eur: 0.01, ..free }, false),
        // ---- Calcul
        card("code_typescript", Compute, "Code TypeScript", "Fonction TypeScript en bac à sable.", "compute",
            vec![port("in", "Entrée", Message)], vec![port("out", "Sortie", Table)],
            vec![field("code", "Code", ConfigFieldKind::Code { language: "typescript".into() },
                json!("export default async function (input) {\n  return input;\n}\n"))],
            CostModel { per_1k_runs_eur: 0.05, ..free }, false),
        card("code_python", Compute, "Code Python", "Fonction Python en bac à sable.", "compute",
            vec![port("in", "Entrée", File)], vec![port("out", "Sortie", Table)],
            vec![field("code", "Code", ConfigFieldKind::Code { language: "python".into() },
                json!("def main(input):\n    return input\n"))],
            CostModel { per_1k_runs_eur: 0.05, ..free }, false),
        card("container", Compute, "Conteneur", "Service long qui tourne à partir d'une image.", "compute",
            vec![port("in", "Requête", Event)], vec![port("out", "Réponse", Event)],
            vec![
                field("image", "Image", ConfigFieldKind::Text, json!("ghcr.io/acme/service:latest")),
                field("size", "Taille", select(vec![
                    opt("s", "S · 0,5 vCPU", Some(8.0), None),
                    opt("m", "M · 1 vCPU", Some(18.0), None),
                    opt("l", "L · 2 vCPU", Some(36.0), None),
                ]), json!("s")),
            ],
            free, false),
        // ---- Agents
        card("agent", Agent, "Agent", "Interprète les événements selon votre mission et renvoie un objet JSON.", "agent",
            vec![port("in", "Contexte", Event)], vec![port("out", "Réponse", Message)],
            vec![
                field("mode", "Moteur", select(vec![
                    opt("llm", "Modèle du serveur", None, None),
                    opt("demo", "Démo locale · tri du support", None, None),
                ]), json!("demo")),
                field("prompt", "Mission et champs de sortie", ConfigFieldKind::LongText, json!("Résume la demande et propose une réponse. Renvoie les champs resume et reponse.")),
                field("model", "Tarif estimatif du modèle", select(vec![
                    opt("small", "Petit modèle", None, Some(1.0)),
                    opt("medium", "Modèle moyen", None, Some(6.0)),
                    opt("large", "Grand modèle", None, Some(30.0)),
                ]), json!("medium")),
                field("use_registry", "Partager les noms et types des capacités du projet avec le modèle", ConfigFieldKind::Bool, json!(false)),
                field("context", "Contexte supplémentaire", ConfigFieldKind::LongText, json!("")),
                field("max_steps", "Appels au modèle (1 à 8)", ConfigFieldKind::Number, json!(3)),
            ], free, false),
        card("human_approval", Agent, "Validation humaine", "Met le flux en pause jusqu'à la décision d'une personne.", "human",
            vec![port("in", "À valider", Message)], vec![port("approved", "Validé", Message)],
            vec![field("notice","Objet de la validation",ConfigFieldKind::Text,json!("En attente de validation humaine")), field("approvers", "Validateur indicatif (sans contrôle d’identité)", ConfigFieldKind::Text, json!("support@exemple.fr"))],
            free, false),
        // ---- Logique
        card("condition", Logic, "Condition", "Comparez deux champs ou un seuil. Exemple : input.total >= 50.", "flow",
            vec![port("in", "Entrée", Message)],
            vec![port("yes", "Oui", Message), port("no", "Non", Message)],
            vec![field("rule", "Règle", ConfigFieldKind::Text, json!("input.priority == \"haute\""))],
            free, false),
        card("loop", Logic, "Boucle", "Répète les cartes suivantes pour chaque ligne.", "flow",
            vec![port("in", "Lignes", Table)], vec![port("item", "Élément", Event)],
            vec![], free, false),
        card("wait", Logic, "Attente", "Attend une durée avant de continuer.", "flow",
            vec![port("in", "Entrée", Event)], vec![port("out", "Sortie", Event)],
            vec![field("duration", "Durée", ConfigFieldKind::Text, json!("10m"))],
            free, false),
        // ---- Sorties
        card("http_api", Output, "API HTTP", "Expose le résultat comme route d'API.", "api",
            vec![port("in", "Données", Table)], vec![],
            vec![field("route", "Route", ConfigFieldKind::Text, json!("GET /v1/tickets"))],
            CostModel { base_monthly_eur: 3.0, per_1k_runs_eur: 0.03, ..free }, false),
        card("email", Output, "Email", "Envoie un email.", "out",
            vec![port("in", "Contenu", Message)], vec![],
            vec![
                field("to", "Destinataire", ConfigFieldKind::Text, json!("client@exemple.fr")),
                field("subject", "Objet", ConfigFieldKind::Text, json!("Votre demande")),
                field("body","Message (vide = entrée complète)",ConfigFieldKind::LongText,json!("")),
            ],
            CostModel { per_1k_runs_eur: 0.10, ..free }, true),
        card("slack", Output, "Slack", "Publie un message dans un canal Slack.", "out",
            vec![port("in", "Message", Message)], vec![],
            vec![field("body","Message (vide = entrée complète)",ConfigFieldKind::LongText,json!("")), field("channel", "Canal", ConfigFieldKind::Text, json!("#support"))],
            free, true),
        // ---- Automatisation bornée (bêta)
        card("cloud_inventory", Automation, "Inventaire cloud", "Liste les ressources cloud du projet (bac à sable de démonstration pour la bêta).", "search",
            vec![port("in", "Déclencher", Event)], vec![port("out", "Ressources", Table)],
            vec![field("filter", "Ressources", select(vec![
                opt("orphans", "Orphelines (sans propriétaire ni usage récent)", None, None),
                opt("all", "Toutes", None, None),
            ]), json!("orphans"))],
            free, false),
        card("cloud_commands", Automation, "Commandes cloud", "Carte de commandes sans IA : taguer, arrêter ou supprimer les ressources reçues.", "tool",
            vec![port("in", "Cibles", Table)], vec![port("out", "Résultats", Table)],
            vec![field("command", "Commande", select(vec![
                opt("tag", "Taguer « à supprimer »", None, None),
                opt("stop", "Arrêter", None, None),
                opt("delete", "Supprimer", None, None),
            ]), json!("delete"))],
            free, true),
        card("bounds", Automation, "Bornes", "Fait passer les éléments par paliers (1, puis 10, puis tous) qui s'élargissent avec les succès.", "lock",
            vec![port("in", "Éléments", Table)], vec![port("out", "Palier", Table)],
            vec![
                field("review_mode","Contrôle après chaque lot",select(vec![
                    opt("auto","Moteur seul",None,None),
                    opt("advice","Avis du modèle, décision humaine",None,None),
                    opt("review","Validation du lot par le modèle ou un humain",None,None),
                    opt("adaptive","Validation et ajustement du palier",None,None)
                ]),json!("auto")),
                field("tiers", "Paliers", ConfigFieldKind::Text, json!("1, 10, tous")),
                field("promote_after", "Succès d'affilée pour monter", ConfigFieldKind::Number, json!(2)),
                field("observe_secs", "Observation entre deux séquences (s)", ConfigFieldKind::Number, json!(3)),
                field("on_incident", "En cas d'incident", select(vec![
                    opt("demote", "Redescendre d'un palier", None, None),
                    opt("human_approval", "Repasser en validation humaine", None, None),
                ]), json!("demote")),
            ],
            free, false),
        card("verify", Automation, "Vérification", "Point d'arrêt : contrôle chaque séquence et déclenche un incident si un seuil est dépassé.", "search",
            vec![port("in", "Résultats", Table)], vec![port("out", "Rapport", Message)],
            vec![
                field("check", "Contrôle", select(vec![
                    opt("no_in_use", "Aucune ressource encore utilisée n'a été touchée", None, None),
                    opt("error_rate", "Taux d'erreur maximal", None, None),
                ]), json!("no_in_use")),
                field("max_error_pct", "Taux d'erreur maximal (%)", ConfigFieldKind::Number, json!(0)),
            ],
            free, false),
    ]
}

pub fn find(id: &str) -> Option<CardKind> {
    catalog().into_iter().find(|c| c.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn ids_are_unique() {
        let ids: Vec<_> = catalog().into_iter().map(|c| c.id).collect();
        let set: HashSet<_> = ids.iter().collect();
        assert_eq!(ids.len(), set.len());
    }

    #[test]
    fn select_defaults_are_valid_options() {
        for c in catalog() {
            for f in c.config {
                if let ConfigFieldKind::Select { options } = f.kind {
                    let d = f.default.as_str().unwrap();
                    assert!(options.iter().any(|o| o.value == d), "{}.{}", c.id, f.key);
                }
            }
        }
    }
}
