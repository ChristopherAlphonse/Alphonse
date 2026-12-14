import { Icon } from "@/components/icon.tsx";

const ICONS = {
  menu: ["M4 6h16", "M4 12h10", "M4 18h7", "M17 15l3 3-3 3"],
  chevron: ["M9 6l6 6-6 6"],
} as const;

type IconName = keyof typeof ICONS;

export function RunsIcon({ name, className = "" }: { name: IconName; className?: string }) {
  return <Icon paths={ICONS[name]} className={`ss-icon ${className}`.trim()} />;
}
