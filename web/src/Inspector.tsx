import { useEffect, useState } from "react";
import { api, euro, type Catalog, type SandboxSummary } from "./api";
import type { BoundsLive, CanvasDoc, CardLive, RunEntry } from "./collab";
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
        <div className="banner warn">Cette carte écrit vers l'extérieur : chaque envoi est soumis à approbation par défaut.</div>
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
      {kind.config.map((f) => (
        <label key={f.key} className="field">
          <span>{f.label}</span>
          <Field
            field={f}
            value={card.config[f.key] ?? f.default}
            onChange={(v) => cd.patchCard(card.id, { config: { ...card.config, [f.key]: v } })}
          />
        </label>
      ))}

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

export function ZoneInspector({ cd, zone, cost, count }: { cd: CanvasDoc; zone: Zone; cost?: number; count: number }) {
  return (
    <aside className="inspector">
      <h3>Zone</h3>
      <input className="insp-title" value={zone.label} onChange={(e) => cd.patchZone(zone.id, { label: e.target.value })} />
      <p className="muted small">
        {count} carte{count > 1 ? "s" : ""} · {cost === undefined ? "…" : `≈ ${euro(cost)}/mois`}
      </p>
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
