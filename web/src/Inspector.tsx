import { euro, type Catalog } from "./api";
import type { CanvasDoc } from "./collab";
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

export function CardInspector({ cd, card, catalog, cost }: { cd: CanvasDoc; card: CardInstance; catalog: Catalog; cost?: number }) {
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

      <h3>Exécutions récentes</h3>
      <p className="muted small">Arrivent avec le moteur d'exécution (Temporal), semaines 5 à 8.</p>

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
