// Exemples de démarrage : « Tri des tickets de support » et « Nettoyage des ressources orphelines » (bêta).
import type { CanvasDoc } from "./collab";
import type { CardInstance } from "./types/generated/CardInstance";
import type { Wire } from "./types/generated/Wire";
import type { Zone } from "./types/generated/Zone";

/** Données d'exemple envoyées par un déclencheur quand on clique sur « Exécuter ». */
export const DEFAULT_PAYLOAD: Record<string, unknown> = {
  form: {},
  inbound_email: {},
  webhook: {},
  schedule: {},
};

export function payloadOf(card: CardInstance): unknown {
  const raw = card.config.payload;
  if (typeof raw === "string" && raw.trim()) return JSON.parse(raw);
  return DEFAULT_PAYLOAD[card.kind] ?? {};
}

export function seedDemo(cd: CanvasDoc) {
  const zones: Zone[] = [
    { id: "z_ingestion", label: "Ingestion", x: 0, y: 0, width: 560, height: 330, color: "#EAF0FB" },
    { id: "z_agents", label: "Agents support client", x: 640, y: -40, width: 1100, height: 400, color: "#F1ECFB" },
    { id: "z_api", label: "API publique", x: 260, y: 400, width: 560, height: 200, color: "#FBF1E4" },
  ];
  const card = (id: string, kind: string, label: string, x: number, y: number, zoneId?: string, config: Record<string, unknown> = {}): CardInstance => ({
    id,
    kind,
    label,
    x,
    y,
    zoneId,
    config,
  });
  const cards: CardInstance[] = [
    card("c_form", "form", "Formulaire support", 30, 60, "z_ingestion", { payload: JSON.stringify({ email: "client@exemple.fr", message: "Bonjour, je souhaite un remboursement pour la commande 1234." }, null, 2) }),
    card("c_db", "postgres", "Tickets", 310, 200, "z_ingestion", { size: "s" }),
    card("c_agent", "agent", "Agent de tri", 680, 60, "z_agents", { mode: "demo" }),
    card("c_cond", "condition", "Remboursement ?", 950, 60, "z_agents", { rule: 'input.intent == "remboursement"' }),
    card("c_slack", "slack", "Canal #support", 1220, 20, "z_agents"),
    card("c_human", "human_approval", "Validation remboursement", 1220, 200, "z_agents"),
    card("c_email", "email", "Réponse au client", 1500, 200, "z_agents", {to:"{{event.email}}"}),
    card("c_api", "http_api", "GET /v1/tickets", 580, 470, "z_api"),
  ];
  const wire = (source: string, sourcePort: string, target: string, targetPort: string): Wire => ({
    id: `w_${source}_${sourcePort}_${target}`,
    source,
    sourcePort,
    target,
    targetPort,
  });
  const wires: Wire[] = [
    wire("c_form", "out", "c_db", "in"),
    wire("c_form", "out", "c_agent", "in"),
    wire("c_agent", "out", "c_cond", "in"),
    wire("c_cond", "yes", "c_human", "in"),
    wire("c_human", "approved", "c_email", "in"),
    wire("c_cond", "no", "c_slack", "in"),
    wire("c_db", "rows", "c_api", "in"),
  ];
  cd.transact(() => {
    for (const z of zones) cd.zones.set(z.id, z);
    for (const c of cards) cd.cards.set(c.id, c);
    for (const w of wires) cd.wires.set(w.id, w);
  });
}

/** Automatisation bornée (bêta) : nettoyer les ressources cloud orphelines par paliers 1 → 10 → tous. */
export function seedCleanup(cd: CanvasDoc) {
  const zone: Zone = { id: "z_cleanup", label: "Nettoyage cloud (bêta)", x: 0, y: 0, width: 1640, height: 320, color: "#FBEDEF" };
  const c = (id: string, kind: string, label: string, x: number, config: Record<string, unknown> = {}): CardInstance => ({
    id,
    kind,
    label,
    x,
    y: 110,
    zoneId: zone.id,
    config,
  });
  const cards: CardInstance[] = [
    c("c_sched", "schedule", "Chaque nuit", 30, { cron: "0 3 * * *" }),
    c("c_inv", "cloud_inventory", "Ressources orphelines", 290, { filter: "orphans" }),
    c("c_bounds", "bounds", "Bornes 1 → 10 → tous", 560, { tiers: "1, 10, tous", promote_after: 2, observe_secs: 2, on_incident: "demote" }),
    c("c_cmd", "cloud_commands", "Supprimer", 860, { command: "delete" }),
    c("c_verify", "verify", "Rien d'utilisé touché", 1110, { check: "no_in_use", max_error_pct: 0 }),
    c("c_slack", "slack", "Canal #ops", 1380, { channel: "#ops" }),
  ];
  const pairs: [string, string, string, string][] = [
    ["c_sched", "out", "c_inv", "in"],
    ["c_inv", "out", "c_bounds", "in"],
    ["c_bounds", "out", "c_cmd", "in"],
    ["c_cmd", "out", "c_verify", "in"],
    ["c_verify", "out", "c_slack", "in"],
  ];
  cd.transact(() => {
    cd.zones.set(zone.id, zone);
    for (const card of cards) cd.cards.set(card.id, card);
    for (const [source, sourcePort, target, targetPort] of pairs) {
      const id = `w_${source}_${sourcePort}_${target}`;
      cd.wires.set(id, { id, source, sourcePort, target, targetPort });
    }
  });
}

/** Le seuil, les chemins et les messages sont modifiables depuis l’inspecteur. */
export function seedOrders(cd: CanvasDoc) {
  const example = { commande: "A-42", client: { nom: "Camille", email: "camille@example.org" }, panier: { total: 85 } };
  const cards: CardInstance[] = [
    {id:"order",kind:"form",label:"Commande reçue",x:0,y:140,config:{payload:JSON.stringify(example,null,2)}},
    {id:"fields",kind:"map_fields",label:"Client et montant",x:300,y:140,config:{mapping:"nom = client.nom\ntotal = panier.total"}},
    {id:"limit",kind:"condition",label:"Au moins 50 € ?",x:600,y:140,config:{rule:"input.total >= 50"}},
    {id:"review",kind:"human_approval",label:"Vérifier la commande",x:900,y:10,config:{notice:"{{event.commande}} · {{input.nom}} · {{input.total}} €"}},
    {id:"confirm",kind:"email",label:"Préparer la confirmation",x:1210,y:140,config:{
      to:"{{event.client.email}}", subject:"Commande {{event.commande}}", body:"Bonjour {{input.nom}}, nous avons reçu votre commande de {{input.total}} €."
    }},
  ];
  const zones: Zone[] = [
    {id:"intake",label:"Boutique",x:-35,y:-95,width:280,height:405,color:"#EAF0FB"},
    {id:"routing",label:"Traitement",x:270,y:-95,width:885,height:405,color:"#F1ECFB",listenTo:"order",entryCard:"fields"},
    {id:"outbox",label:"Confirmation",x:1180,y:-95,width:280,height:405,color:"#E7F4EF"},
  ];
  for (const card of cards) card.zoneId=card.id==="order" ? "intake" : card.id==="confirm" ? "outbox" : "routing";
  cd.transact(()=>{
    for(const z of zones) cd.zones.set(z.id,z);
    for(const c of cards) cd.cards.set(c.id,c);
    for(const [source,sourcePort,target] of [["fields","out","limit"],["limit","yes","review"],["limit","no","confirm"],["review","approved","confirm"]]){
      const id = source+"_"+target;
      cd.wires.set(id,{id,source,sourcePort,target,targetPort:"in"});
    }
  });
}
