// Icônes reprises des maquettes Penpot (traits 24×24).
const PATHS: Record<string, string> = {
  data: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  compute: "M7 7h10v10H7zM9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4",
  agent: "M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z",
  flow: "M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a9 9 0 0 1-9 9",
  out: "M4 12h12M12 6l6 6-6 6M20 4v16",
  trigger: "M13 2L4 14h7l-1 8 9-12h-7z",
  human: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 3.6-6 8-6s8 2 8 6",
  tool: "M14.5 6.5l3-3a4.5 4.5 0 0 1-6 6L5 16a2 2 0 1 0 3 3l6.5-6.5a4.5 4.5 0 0 1 6-6l-3 3z",
  queue: "M4 6h16M4 12h16M4 18h10",
  api: "M8 8l-4 4 4 4M16 8l4 4-4 4M14 5l-4 14",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5",
  check: "M4 12l5 5L20 6",
  play: "M7 4l13 8-13 8z",
  stop: "M6 6h12v12H6z",
  lock: "M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3",
};

export function Icon({ name, size = 16, color = "currentColor" }: { name: string; size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name] ?? PATHS.compute} />
    </svg>
  );
}

export const FAMILY_COLOR: Record<string, string> = {
  trigger: "#9A6406",
  data: "#2457C5",
  compute: "#0E7C86",
  agent: "#6A3FC4",
  logic: "#5E6068",
  output: "#0B7A5C",
  automation: "#B4372E",
};
