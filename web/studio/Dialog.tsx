import { Feedback } from "./Feedback";
import { useEffect, useRef, type ReactNode } from "react";

export function Dialog({
  id,
  title,
  onClose,
  onCancel,
  children,
  className = "editor-panel-dialog",
}: {
  id: string;
  title: string;
  onClose: () => void;
  onCancel?: () => boolean;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      id={id}
      ref={ref}
      aria-labelledby={
        id === "graph-slide-dialog" ? "graph-dialog-title" : `${id}-title`
      }
      className={className}
      onCancel={(event) => {
        event.preventDefault();
        if (!onCancel?.()) onClose();
      }}
    >
      <div className="graph-dialog-heading">
        <strong
          id={
            id === "graph-slide-dialog" ? "graph-dialog-title" : `${id}-title`
          }
        >
          {title}
        </strong>
        <button
          id={id === "graph-slide-dialog" ? "graph-dialog-close" : undefined}
          type="button"
          className="button secondary small"
          onClick={onClose}
        >
          Закрыть
        </button>
      </div>
      {children}
      <Feedback insideDialog />
    </dialog>
  );
}
