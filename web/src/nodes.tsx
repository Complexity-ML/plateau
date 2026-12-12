import { memo } from "react";
import { Handle, NodeResizer, Position, type Node, type NodeProps } from "@xyflow/react";
import { euro, type Catalog } from "./api";
import { FAMILY_COLOR, Icon } from "./icons";
import type { CardInstance } from "./types/generated/CardInstance";
import type { CardKind } from "./types/generated/CardKind";
import type { Zone } from "./types/generated/Zone";

export type CardNodeData = { card: CardInstance; kind: CardKind; cost?: number; portColor: Catalog["portTypes"] };
export type ZoneNodeData = {
  zone: Zone;
  summary: boolean;
  cost?: number;
  count: number;
  onResize: (id: string, r: { x: number; y: number; width: number; height: number }) => void;
};
export type CardNode = Node<CardNodeData, "card">;
export type ZoneNode = Node<ZoneNodeData, "zone">;

const colorOf = (ports: Catalog["portTypes"], t: string) => ports.find((p) => p.id === t)?.color ?? "#888";

export const CardNodeView = memo(({ data, selected }: NodeProps<CardNode>) => {
  const { card, kind, cost, portColor } = data;
  const fam = FAMILY_COLOR[kind.family] ?? "#5E6068";
  const rows = Math.max(kind.inputs.length, kind.outputs.length, 1);
  return (
    <div className={`card ${selected ? "selected" : ""}`} style={{ minHeight: 64 + rows * 4 }}>
      <div className="card-head">
        <span className="card-icon" style={{ background: fam }}>
          <Icon name={kind.icon} size={14} color="#fff" />
        </span>
        <div className="card-titles">
          <div className="card-title">{card.label}</div>
          <div className="card-kind">{kind.label}</div>
        </div>
        {kind.writes_externally && (
          <span className="badge warn" title="Écrit vers l'extérieur : soumis à approbation">
            <Icon name="lock" size={11} />
          </span>
        )}
      </div>
      {cost !== undefined && <div className="card-cost">≈ {euro(cost)}/mois</div>}
      {kind.inputs.map((p, i) => (
        <Handle
          key={p.id}
          id={p.id}
          type="target"
          position={Position.Left}
          title={`${p.label} (${p.port_type})`}
          style={{ top: `${((i + 1) / (kind.inputs.length + 1)) * 100}%`, borderColor: colorOf(portColor, p.port_type) }}
          className="port port-in"
        />
      ))}
      {kind.outputs.map((p, i) => (
        <Handle
          key={p.id}
          id={p.id}
          type="source"
          position={Position.Right}
          title={`${p.label} (${p.port_type})`}
          style={{ top: `${((i + 1) / (kind.outputs.length + 1)) * 100}%`, background: colorOf(portColor, p.port_type) }}
          className="port port-out"
        >
          {kind.outputs.length > 1 && <span className="port-label">{p.label}</span>}
        </Handle>
      ))}
    </div>
  );
});

export const ZoneNodeView = memo(({ id, data, selected }: NodeProps<ZoneNode>) => {
  const { zone, summary, cost, count, onResize } = data;
  return (
    <div className={`zone ${summary ? "summary" : ""} ${selected ? "selected" : ""}`} style={{ background: zone.color }}>
      {!summary && (
        <NodeResizer
          isVisible={!!selected}
          minWidth={200}
          minHeight={140}
          color="#16171B"
          onResizeEnd={(_, r) => onResize(id, r)}
        />
      )}
      <div className="zone-head">
        <span className="zone-label">{zone.label}</span>
        {cost !== undefined && <span className="zone-cost">≈ {euro(cost)}/mois</span>}
      </div>
      {summary && (
        <div className="zone-summary">
          <div>{count} carte{count > 1 ? "s" : ""}</div>
          <div className="health">● En bonne santé</div>
        </div>
      )}
      {/* Toujours rendues pour que React Flow les mesure ; visibles seulement au niveau Zones. */}
      <Handle type="target" position={Position.Left} id="in" isConnectable={false} className={`port zone-port ${summary ? "" : "off"}`} />
      <Handle type="source" position={Position.Right} id="out" isConnectable={false} className={`port zone-port ${summary ? "" : "off"}`} />
    </div>
  );
});
