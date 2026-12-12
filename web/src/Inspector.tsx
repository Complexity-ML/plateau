import type { ZoneActivity } from "./zones";
import { useEffect, useState } from "react";
import { api, euro, type Catalog, type SandboxSummary } from "./api";
import type { BoundsLive, CanvasDoc, CardLive, RunEntry } from "./collab";
import { suggestions } from "./bindings";
import { DEFAULT_PAYLOAD } from "./demo";
import { STATUS_LABEL } from "./nodes";
import { FAMILY_COLOR, Icon } from "./icons";
import type { CardInstance } from "./types/generated/CardInstance";
import type { ConfigField } from "./types/generated/ConfigField";
import type { Zone } from "./types/generated/Zone";

const ZONE_COLORS = ["#EAF0FB", "#E7F4EF", "#F1ECFB", "#FBF1E4", "#FBEDEF", "#F1EFE8"];

function Field({ field, value, onChange }: { field: ConfigField; value: unknown; onChange: (v: unknown) => void }) {
  const k = field.kind;
  switch (k.type) {
    case "select":
      return (
        <select value={String(value)} onChange={(e) => onChange(e.target.value)}>
          {k.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
              {o.monthly_eur ? ` · ${euro(o.monthly_eur)}/mois` : ""}
              {o.per_1k_runs_eur ? ` · ${euro(o.per_1k_runs_eur)} / 1 000 exéc.` : ""}
            </option>
          ))}
        </select>
      );
    case "number":
      return <input type="number" value={Number(value)} onChange={(e) => onChange(Number(e.target.value))} />;
    case "bool":
      return <input type="checkbox" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} />;
    case "long_text":
      return <textarea rows={4} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
    case "code":
      return <textarea className="code" rows={8} spellCheck={false} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
    case "secret":
      return <input type="password" value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
    default:
      return <input value={String(value ?? "")} onChange={(e) => onChange(e.target.value)} />;
  }
}

const STATE_LABEL: Record<string, string> = { active: "Actives", tagged: "Taguées", stopped: "Arrêtées", deleted: "Supprimées" };
const EVENT_LABEL: Record<string, string> = {
  success: "Séquence réussie",
  promoted: "Palier supérieur",
  incident: "Incident",
  demoted: "Palier inférieur",
  human_required: "Validation humaine requise",
  human_approved: "Validé par un humain",
};

/** Bac à sable des cartes cloud : l'inventaire simulé sur lequel agissent les commandes. */
function Sandbox({ projectId, live, onError }: { projectId: string; live?: CardLive; onError: (e: unknown) => void }) {
  const [sum, setSum] = useState<SandboxSummary | null>(null);
  useEffect(() => {
    api.sandbox(projectId).then(setSum).catch(onError);
  }, [projectId, live?.at, onError]);
  return (
    <>
      <h3>Bac à sable cloud</h3>
      <p className="muted small">Ressources simulées : les commandes ne touchent aucun vrai compte cloud pendant la bêta.</p>
      {sum && (
        <table className="sandbox">
          <tbody>
            {Object.entries(sum.byState).map(([k, v]) => (
              <tr key={k}>
                <td>{STATE_LABEL[k] ?? k}</td>
                <td>{v.count}</td>
                <td>{euro(v.monthlyEur)}/mois</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {sum && sum.inUseHit > 0 && <div className="banner error">{sum.inUseHit} ressource(s) encore utilisée(s) ont été touchées.</div>}
      <button onClick={() => api.resetSandbox(projectId).then(setSum).catch(onError)}>Réinitialiser le bac à sable</button>
    </>
  );
}

export function CardInspector({
  cd,
  card,
  catalog,
  cost,
  projectId,
  live,
  bounds,
  run,
  onRun,
  onError,
}: {
  cd: CanvasDoc;
  card: CardInstance;
  catalog: Catalog;
  cost?: number;
  projectId: string;
  live?: CardLive;
  bounds?: BoundsLive;
  run?: RunEntry;
  onRun: (triggerId: string) => void;
  onError: (e: unknown) => void;
}) {
  const kind = catalog.cards.find((c) => c.id === card.kind);
  if (!kind) return <aside className="inspector">Type de carte inconnu : {card.kind}</aside>;
  const paths = suggestions(cd, card);
  const patch = (key: string, value: unknown) => cd.patchCard(card.id, { config: { ...card.config, [key]: value } });
  const demo = card.kind === "agent" && card.config.mode !== "llm";
  const color = (t: string) => catalog.portTypes.find((p) => p.id === t);
  return (
    <aside className="inspector">
      <div className="insp-head">
        <span className="card-icon big" style={{ background: FAMILY_COLOR[kind.family] }}>
          <Icon name={kind.icon} size={18} color="#fff" />
        </span>
        <div>
          <input className="insp-title" value={card.label} onChange={(e) => cd.patchCard(card.id, { label: e.target.value })} />
          <div className="muted">{kind.label}</div>
        </div>
      </div>
      <p className="muted small">{kind.description}</p>
      {kind.writes_externally && (
        <div className="banner warn">Action simulée. Ajoutez une carte Validation humaine pour demander un accord.</div>
      )}

      <h3>Coût estimé</h3>
      <div className="insp-cost">{cost === undefined ? "…" : `≈ ${euro(cost)}/mois`}</div>

      <h3>Entrées et sorties</h3>
      <ul className="ports">
        {kind.inputs.map((p) => (
          <li key={"i" + p.id}>
            <span className="dot hollow" style={{ borderColor: color(p.port_type)?.color }} /> Entrée {p.label}
            <span className="muted"> · {color(p.port_type)?.label}</span>
          </li>
        ))}
        {kind.outputs.map((p) => (
          <li key={"o" + p.id}>
            <span className="dot" style={{ background: color(p.port_type)?.color }} /> Sortie {p.label}
            <span className="muted"> · {color(p.port_type)?.label}</span>
          </li>
        ))}
      </ul>

      {kind.config.length > 0 && <h3>Réglages</h3>}
      {kind.config.map((f) => {
        if (demo && !["mode","input_path"].includes(f.key)) return null;
        const value = card.config[f.key] ?? f.default;
        const path = f.key === "input_path";
        const dynamic = ["to","channel","subject","body","duration","route","filter","size","gb","notice","context"].includes(f.key);
        const typed = f.kind.type === "select" || f.kind.type === "number";
        const bound = typeof value === "string" && value.startsWith("{{");
        return <div key={f.key} className="field">
          <span>{f.label}</span>
          {path ? <input placeholder="Entrée complète" value={String(value)} onChange={e => patch(f.key,e.target.value)} />
            : dynamic && typed && bound ? <input value={String(value)} onChange={e=>patch(f.key,e.target.value || f.default)} />
            : <Field field={f} value={value} onChange={v => patch(f.key,v)} />}
          {(path || dynamic) && <select className="binding" aria-label={"Source de " + f.label} value="" onChange={e => {
            const key = e.target.value;
            if (key === "-") return patch(f.key, f.default);
            const prefix = typed || value === f.default ? "" : String(value);
            patch(f.key, path ? key : prefix + "{{" + key + "}}");
          }}>
            <option disabled value="">{path ? "Choisir les données…" : "Insérer une donnée…"}</option>
            <option value="-">Rétablir la valeur par défaut</option>
            {paths.map(([key,label]) => <option key={key} value={key}>{label}</option>)}
          </select>}
          {f.key === "mapping" && <select className="binding" value="" aria-label="Ajouter un champ reçu" onChange={e=>{
            const key = e.target.value;
            patch(f.key, [value, key.split(".").at(-1) + " = " + key].filter(Boolean).join("\n"));
          }}>
            <option value="" disabled>Ajouter un champ reçu…</option>
            {paths.filter(([key])=>key.startsWith("input.")).map(([key])=><option key={key} value={key.slice(6)}>{key.slice(6)}</option>)}
          </select>}
          {path && <small className="muted">input désigne l’entrée de la carte, event la demande initiale. Exécutez le flux pour découvrir les champs.</small>}
        </div>;
      })}
      {kind.id === "agent" && !demo && <>
        <label className="field">Outil de recherche en lecture seule
          <select value={String(card.config.lookup_card ?? "")} onChange={e=>patch("lookup_card",e.target.value)}>
            <option value="">Aucun accès</option>
            {[...cd.cards.values()].filter(c=>c.kind==="postgres").map(c=><option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
        <p className="small muted">Le modèle configuré sur le serveur reçoit les données de l’entrée et les lignes consultées. Utilisez des données de test sur une instance partagée.</p>
      </>}
      {["form","webhook","inbound_email"].includes(kind.id) && <>
        <h3>Réception serveur à serveur</h3>
        <pre className="sample">{location.origin + "/api/inbound/" + projectId + "/" + encodeURIComponent(card.id)}</pre>
        <p className="small muted">POST JSON ou formulaire encodé. Le serveur source doit fournir le jeton Bearer de l’instance. Ne le placez jamais dans une page publique.</p>
        {location.protocol !== "https:" && <p className="small banner warn">Utilisez HTTPS avant toute transmission hors de la machine locale.</p>}
      </>}
      {["code_python","code_typescript","container","http_api","storage","schedule","loop","queue"].includes(kind.id) &&
        <p className="small banner warn">Simulation · {kind.id === "schedule" ? "déclenchement manuel uniquement" : ["loop","queue"].includes(kind.id) ? "lot transmis en une fois" : "aucun service externe exécuté"}</p>}

      {kind.family === "trigger" && (
        <>
          <h3>Données d'essai (JSON)</h3>
          <textarea
            className="code"
            rows={5}
            spellCheck={false}
            value={typeof card.config.payload === "string" ? card.config.payload : JSON.stringify(DEFAULT_PAYLOAD[card.kind] ?? {}, null, 2)}
            onChange={(e) => cd.patchCard(card.id, { config: { ...card.config, payload: e.target.value } })}
          />
          <button className="primary" onClick={() => onRun(card.id)}>
            ▶ Exécuter depuis ce déclencheur
          </button>
        </>
      )}

      {kind.id === "bounds" && (
        <>
          <h3>Paliers et confiance</h3>
          {bounds ? (
            <>
              <p className="small">
                Palier actuel : <strong>{bounds.tiers[bounds.state.tier] ?? "?"}</strong> · confiance {bounds.state.confidence} · incidents{" "}
                {bounds.state.incidents}
              </p>
              <ol className="history">
                {[...bounds.state.history].reverse().map((h, i) => (
                  <li key={i} className={h.kind}>
                    <strong>{EVENT_LABEL[h.kind] ?? h.kind}</strong> <span className="muted">({bounds.tiers[h.tier] ?? h.tier})</span> {h.note}
                  </li>
                ))}
              </ol>
            </>
          ) : (
            <p className="muted small">Pas encore d'historique : la première séquence commence au premier palier.</p>
          )}
          <button onClick={() => api.resetBounds(projectId, card.id).catch(onError)}>Remettre au premier palier</button>
        </>
      )}

      {["cloud_inventory", "cloud_commands", "verify"].includes(kind.id) && <Sandbox projectId={projectId} live={live} onError={onError} />}

      <h3>Dernière exécution</h3>
      {live ? (
        <div className={`last-run ${live.status}`}>
          <div>
            <strong>{STATUS_LABEL[live.status] ?? live.status}</strong> · {new Date(live.at).toLocaleTimeString("fr-FR")}
          </div>
          <div className="small">{live.message}</div>
          {live.sample !== undefined && live.sample !== null && <pre className="sample">{JSON.stringify(live.sample, null, 2)}</pre>}
          {(live.status === "error" || live.status === "incident") && run && (
            <button onClick={() => onRun(run.trigger)}>Rejouer l'exécution</button>
          )}
        </div>
      ) : (
        <p className="muted small">Pas encore exécutée. Sélectionnez un déclencheur puis « Exécuter ».</p>
      )}

      <button className="danger" onClick={() => cd.removeCard(card.id)}>
        Supprimer la carte
      </button>
    </aside>
  );
}

export function ZoneInspector({ cd, zone, cost, activity, catalog, onRun, onStop }: {
  cd: CanvasDoc;
  zone: Zone;
  cost?: number;
  activity: ZoneActivity;
  catalog: Catalog;
  onRun: (id:string)=>void;
  onStop: (zoneId:string)=>void;
}) {
  const {members, state, last, running} = activity;
  const count = members.length;
  const patch = (change:Partial<Zone>)=>cd.patchZone(zone.id,change);
  const kind = (c:CardInstance)=>catalog.cards.find(k=>k.id===c.kind);
  const triggers = [...cd.cards.values()].filter(c=>kind(c)?.family==="trigger");
  const starts = triggers.filter(c=>c.zoneId===zone.id);
  const wired = new Set([...cd.wires.values()].map(w=>w.target));
  const entries = members.filter(c=>!wired.has(c.id) && kind(c)?.inputs.some(p=>p.port_type==="event"));
  const over = !!zone.monthlyAlert && (cost ?? 0)>=zone.monthlyAlert;
  return (
    <aside className="inspector zone-settings">
      <h3>Zone · {zone.paused ? "En pause" : state}</h3>
      <input className="insp-title" aria-label="Nom de la zone" value={zone.label} onChange={(e) => patch({ label: e.target.value })} />
      <p className="muted small">
        {count} carte{count > 1 ? "s" : ""} · {cost === undefined ? "…" : `≈ ${euro(cost)}/mois`}
      </p>
      <button onClick={()=>patch({paused:!zone.paused})}>{zone.paused ? "Réactiver la zone" : "Mettre en pause"}</button>
      <p className="small muted">La pause exclut cette zone des prochains flux. Les exécutions déjà lancées continuent.</p>
      {running>0 && <button className="stop" onClick={()=>onStop(zone.id)}>Arrêter les flux entiers concernés ({running})</button>}
      {last && <p className="sample">{new Date(last.at).toLocaleTimeString("fr-FR")} · {last.message}</p>}
      {starts.length>0 && <h3>Déclencher un flux</h3>}
      {starts.map(c=><button key={c.id} className="primary" disabled={zone.paused} onClick={()=>onRun(c.id)}>▶ {c.label}</button>)}
      <h3>Écoute du plateau</h3>
      <label className="field">Source de l’événement
        <select value={zone.listenTo??""} onChange={e=>patch({listenTo:e.target.value,entryCard:""})}>
          <option value="">Fils manuels uniquement</option>
          {triggers.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}
        </select>
      </label>
      {zone.listenTo && <>
        <label className="field">Carte de réception
          <select value={zone.entryCard??""} onChange={e=>patch({entryCard:e.target.value})}>
            <option value="">Choisir une entrée libre…</option>
            {entries.map(c=><option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        </label>
        {!entries.length && <p className="small muted">Placez dans cette zone une carte avec une entrée Événement libre, par exemple un agent ou une sélection de champs.</p>}
        <label className="field">Filtre sur la demande initiale
          <input value={zone.eventRule??""} placeholder="input.total >= 50" onChange={e=>patch({eventRule:e.target.value})}/>
        </label>
        <p className="small muted">Sans filtre, chaque événement de la source active cette entrée. Le lien en pointillé représente l’abonnement.</p>
      </>}
      <h3>Agents de la zone</h3>
      <label className="field">Mission commune
        <textarea rows={3} value={zone.mission??""} placeholder="Ex. Répondre en français et citer la commande." onChange={e=>patch({mission:e.target.value})}/>
      </label>
      <p className="small muted">Cette mission complète les consignes des agents en mode modèle.</p>
      <h3>Suivi des coûts</h3>
      <label className="field">Alerte mensuelle estimée (€)
        <input type="number" step="any" min="0" placeholder="Sans alerte" value={zone.monthlyAlert??""}
          onChange={e=>patch({monthlyAlert:e.target.value ? Math.max(0,Number(e.target.value)) : undefined})}/>
      </label>
      {over && <p className="banner warn">Seuil estimatif atteint. L’alerte ne bloque pas les flux.</p>}
      <h3>Couleur</h3>
      <div className="swatches">
        {ZONE_COLORS.map((c) => (
          <button
            key={c}
            className={`swatch ${zone.color === c ? "on" : ""}`}
            style={{ background: c }}
            onClick={() => cd.patchZone(zone.id, { color: c })}
            aria-label={c}
          />
        ))}
      </div>
      <button className="danger" onClick={() => cd.removeZone(zone.id)}>
        Supprimer la zone (garde les cartes)
      </button>
    </aside>
  );
}
