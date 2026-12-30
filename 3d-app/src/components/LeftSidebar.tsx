import {
  Download,
  FolderOpen,
  Home,
  Layers,
  Palette,
  Settings,
  Sliders,
  Sun,
} from 'lucide-react';
import type { StudioNavSection } from '../types/studio';

interface LeftSidebarProps {
  activeSection: StudioNavSection;
  onSelectSection: (section: StudioNavSection) => void;
}

const NAV_ITEMS: {
  id: StudioNavSection;
  label: string;
  icon: typeof Home;
  description: string;
}[] = [
  {
    id: 'home',
    label: 'Home',
    icon: Home,
    description: 'Sample gallery & quick start',
  },
  {
    id: 'svg-to-3d',
    label: 'PNG / JPG to 3D',
    icon: Layers,
    description: 'Extrusion, bevels & relief',
  },
  {
    id: 'material',
    label: 'Material Studio',
    icon: Palette,
    description: 'PBR materials & face colors',
  },
  {
    id: 'lighting',
    label: 'Lighting Studio',
    icon: Sun,
    description: 'Lights, presets & shadows',
  },
  {
    id: 'scene',
    label: 'Scene Settings',
    icon: Sliders,
    description: 'Background, floor & camera',
  },
  {
    id: 'export',
    label: 'Export Center',
    icon: Download,
    description: 'Render PNG, GLB & STL',
  },
  {
    id: 'projects',
    label: 'Recent Projects',
    icon: FolderOpen,
    description: 'Saved projects & JSON',
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: Settings,
    description: 'Performance & preferences',
  },
];

export function LeftSidebar({
  activeSection,
  onSelectSection,
}: LeftSidebarProps) {
  return (
    <aside
      aria-label="Studio navigation"
      className="w-14 lg:w-48 shrink-0 bg-white dark:bg-[#101319] border-r border-slate-200 dark:border-white/[0.08] flex flex-col py-2.5 px-1.5 lg:px-2.5 gap-1 overflow-y-auto transition-colors"
    >
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const isActive = activeSection === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectSection(item.id)}
            title={`${item.label} — ${item.description}`}
            aria-label={item.label}
            aria-current={isActive ? 'page' : undefined}
            className={`group flex items-center gap-2.5 w-full px-2.5 py-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              isActive
                ? 'bg-cyan-50 text-cyan-800 border border-cyan-600/30 dark:bg-[#1b2230] dark:text-cyan-300 dark:border-cyan-500/30'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-white/[0.04] border border-transparent'
            }`}
          >
            <Icon
              className={`w-4 h-4 shrink-0 ${
                isActive
                  ? 'text-cyan-700 dark:text-cyan-400'
                  : 'text-slate-500 group-hover:text-slate-800 dark:text-slate-400 dark:group-hover:text-slate-200'
              }`}
            />
            <span className="hidden lg:inline truncate">{item.label}</span>
          </button>
        );
      })}
    </aside>
  );
}
