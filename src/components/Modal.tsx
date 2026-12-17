import { useEffect, type ReactNode } from "react";

interface ModalProps {
  /** Called on Escape, and on a click that starts and ends on the backdrop itself (not a drag from inside the dialog that ends outside it). */
  onDismiss: () => void;
  labelledBy: string;
  /** "wide" for a dialog that works on references (adding, settings, checks): nearly the whole window, up to a comfortable reading width; the default suits a short question. */
  size?: "wide" | "narrow";
  children: ReactNode;
}

/** The backdrop + role="dialog" shell shared by every dialog in this app, so each one gets the same dismiss behaviour rather than reimplementing it. */
export function Modal({
  onDismiss,
  labelledBy,
  size = "narrow",
  children,
}: ModalProps) {
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onDismiss();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onDismiss]);

  return (
    <div
      className="backdrop z-dialog-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onDismiss();
      }}
    >
      <div
        className={`dialog panel floating${size === "wide" ? " dialog-wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
      >
        {children}
      </div>
    </div>
  );
}
