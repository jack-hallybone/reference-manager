import { X } from "lucide-react";

export type MessageTone = "success" | "warning" | "danger";

export interface Message {
  id: number;
  text: string;
  tone: MessageTone;
}

interface MessageListProps {
  messages: Message[];
  onDismiss: (id: number) => void;
}

/** Transient status messages: a warning/danger one stays inline until dismissed; a success one floats over the page and clears itself (see ReferenceManager's pushMessage). */
export function MessageList({ messages, onDismiss }: MessageListProps) {
  if (messages.length === 0) return null;
  const floating = messages.filter((m) => m.tone === "success");
  const inline = messages.filter((m) => m.tone !== "success");
  return (
    <>
      {inline.length > 0 && (
        <div
          className="stack xs"
          role="status"
          aria-live="polite"
          style={{ padding: "var(--theme-space-md) var(--theme-space-md) 0" }}
        >
          {inline.map((message) => (
            <MessageRow
              key={message.id}
              message={message}
              onDismiss={onDismiss}
            />
          ))}
        </div>
      )}
      {floating.length > 0 && (
        <div className="toast stack xs" role="status" aria-live="polite">
          {floating.map((message) => (
            <MessageRow
              key={message.id}
              message={message}
              onDismiss={onDismiss}
            />
          ))}
        </div>
      )}
    </>
  );
}

function MessageRow({
  message,
  onDismiss,
}: {
  message: Message;
  onDismiss: (id: number) => void;
}) {
  return (
    <div className={`panel banner ${message.tone}`}>
      <p className="banner-title">{message.text}</p>
      <div className="banner-actions">
        <button
          type="button"
          className="icon-button ghost xs"
          aria-label="Dismiss"
          onClick={() => onDismiss(message.id)}
        >
          <X size={12} />
        </button>
      </div>
    </div>
  );
}
