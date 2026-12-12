// Exemple « Tri des tickets de support », le cas de démonstration du doc produit.
import type { CanvasDoc } from "./collab";
import type { CardInstance } from "./types/generated/CardInstance";
import type { Wire } from "./types/generated/Wire";
import type { Zone } from "./types/generated/Zone";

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
    card("c_form", "form", "Formulaire support", 30, 60, "z_ingestion", { title: "Contacter le support" }),
    card("c_db", "postgres", "Tickets", 310, 200, "z_ingestion", { size: "s" }),
    card("c_agent", "agent", "Agent de tri", 680, 60, "z_agents", { model: "medium", budget_eur_day: 20 }),
    card("c_cond", "condition", "Remboursement ?", 950, 60, "z_agents", { rule: 'input.intent == "remboursement"' }),
    card("c_slack", "slack", "Canal #support", 1220, 20, "z_agents"),
    card("c_human", "human_approval", "Validation remboursement", 1220, 200, "z_agents"),
    card("c_email", "email", "Réponse au client", 1500, 200, "z_agents"),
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
