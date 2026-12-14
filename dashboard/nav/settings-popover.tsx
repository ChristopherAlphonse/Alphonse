import { useEffect } from "react";
import { popovers, showPopover, usePopover } from "@/lib/popovers.ts";
import { setTheme, THEMES, useTheme } from "@/store/theme.ts";

export function SettingsPopover({
  button,
  popover,
}: {
  button: HTMLElement;
  popover: HTMLElement;
}) {
  const open = usePopover("settings");
  const theme = useTheme();

  useEffect(() => {
    button.onclick = popovers.toggleSettings;
    return () => {
      button.onclick = null;
    };
  }, [button]);

  useEffect(() => {
    showPopover(popover, button, open);
    button.classList.toggle("on", open);
    button.setAttribute("aria-expanded", String(open));
  }, [open, button, popover]);

  return (
    <fieldset className="settings-group">
      <legend>Theme</legend>
      {THEMES.map(({ value, label }) => (
        <label key={value} className={value === theme ? "on" : ""}>
          <input
            type="radio"
            name="theme"
            value={value}
            checked={value === theme}
            onChange={() => setTheme(value)}
          />
          {label}
        </label>
      ))}
    </fieldset>
  );
}
