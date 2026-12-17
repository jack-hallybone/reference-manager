import { Settings } from "lucide-react";

/** The sidebar's library controls: a plain dropdown to switch library, and the cog before it that opens Settings (adding, renaming and removing libraries, installing, and the app's links and tips). */
export function LibrarySwitcher({
  libraries,
  activeId,
  onSwitch,
  onOpenSettings,
}: {
  libraries: { id: string; name: string }[];
  activeId: string;
  onSwitch: (id: string) => void;
  onOpenSettings: () => void;
}) {
  return (
    <div className="rm-library row xs nowrap">
      <button
        type="button"
        className="icon-button compact"
        aria-label="Settings"
        aria-haspopup="dialog"
        title="Settings"
        onClick={onOpenSettings}
      >
        <Settings size={16} aria-hidden="true" />
      </button>
      <select
        className="rm-library-select"
        aria-label="Library"
        value={activeId}
        onChange={(e) => onSwitch(e.target.value)}
      >
        {libraries.map((library) => (
          <option key={library.id} value={library.id}>
            {library.name}
          </option>
        ))}
      </select>
    </div>
  );
}
