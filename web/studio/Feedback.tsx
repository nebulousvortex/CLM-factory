import { createContext, useContext } from "react";

export const FeedbackContext = createContext({ text: "", dismiss: () => {} });

export function Feedback({ insideDialog = false }: { insideDialog?: boolean }) {
  const { text, dismiss } = useContext(FeedbackContext);
  if (!text) return null;
  return (
    <div
      className={`toast ${insideDialog ? "dialog-feedback" : "workspace-feedback"}`}
      role="alert"
    >
      {text}
      <button aria-label="Закрыть сообщение" onClick={dismiss}>
        ×
      </button>
    </div>
  );
}
