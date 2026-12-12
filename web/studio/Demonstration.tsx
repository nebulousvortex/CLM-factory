import { useEffect, useRef, useState } from "react";
import { message } from "./api";

export function Demonstration({
  title,
  prepare,
  onClose,
  onOptions,
}: {
  title: string;
  prepare: (force: boolean) => Promise<string>;
  onClose: () => void;
  onOptions: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    shell = useRef<HTMLDivElement>(null),
    frame = useRef<HTMLIFrameElement>(null),
    pending = useRef(0),
    closing = useRef(false),
    detach = useRef(() => {}),
    prepareRef = useRef(prepare),
    closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [documentHtml, setDocumentHtml] = useState<string | null>(null),
    [error, setError] = useState(""),
    [run, setRun] = useState(0),
    [fullscreen, setFullscreen] = useState(false);

  async function finish(action = () => closeRef.current()) {
    if (closing.current) return;
    closing.current = true;
    if (document.fullscreenElement === shell.current)
      await document.exitFullscreen().catch(() => {});
    action();
  }

  async function load(force: boolean) {
    const request = ++pending.current;
    detach.current();
    setError("");
    setDocumentHtml(null);
    try {
      const html = await prepareRef.current(force);
      if (pending.current === request) setDocumentHtml(html);
    } catch (error) {
      if (pending.current === request) setError(message(error));
    }
  }
  useEffect(() => {
    const element = dialog.current!,
      content = shell.current!,
      opener = document.activeElement;
    element.showModal();
    const sync = () => setFullscreen(document.fullscreenElement === content);
    document.addEventListener("fullscreenchange", sync);
    void load(false);
    return () => {
      ++pending.current;
      detach.current();
      document.removeEventListener("fullscreenchange", sync);
      if (document.fullscreenElement === content)
        void document.exitFullscreen().catch(() => {});
      element.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  function loaded() {
    detach.current();
    const playerDocument = frame.current?.contentDocument;
    if (!playerDocument?.querySelector("#counter")) {
      setError(
        "Не удалось открыть плеер. Попробуйте подготовить показ заново.",
      );
      setDocumentHtml(null);
      return;
    }
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        const inner =
          playerDocument.querySelector<HTMLDialogElement>("dialog[open]");
        if (inner) inner.close();
        else void finish();
      }
    };
    playerDocument.addEventListener("keydown", key, true);
    detach.current = () =>
      playerDocument.removeEventListener("keydown", key, true);
    frame.current?.contentWindow?.focus();
  }

  return (
    <dialog
      id="demonstration"
      className="demonstration"
      ref={dialog}
      aria-labelledby="demonstration-title"
      onCancel={(event) => {
        event.preventDefault();
        void finish();
      }}
    >
      <div className="demonstration-shell" ref={shell}>
        <header className="demonstration-toolbar">
          <strong id="demonstration-title">{title}</strong>
          <button
            type="button"
            className="button secondary small"
            disabled={!documentHtml}
            onClick={() => {
              detach.current();
              setRun((value) => value + 1);
            }}
          >
            Начать заново
          </button>
          <button
            type="button"
            className="button secondary small"
            onClick={async () => {
              try {
                if (document.fullscreenElement === shell.current)
                  await document.exitFullscreen();
                else await shell.current?.requestFullscreen();
              } catch {
                /* The window-sized presentation remains usable. */
              }
            }}
          >
            {fullscreen ? "В окне" : "На весь экран"}
          </button>
          <button
            type="button"
            className="button secondary small"
            onClick={() => void finish()}
          >
            Закрыть показ
          </button>
        </header>
        {error ? (
          <div className="demonstration-state">
            <p role="alert">{error}</p>
            <div>
              <button
                type="button"
                className="button primary small"
                onClick={() => void load(true)}
              >
                Повторить
              </button>
              <button
                type="button"
                className="button secondary small"
                onClick={() => void finish(onOptions)}
              >
                Параметры
              </button>
            </div>
          </div>
        ) : documentHtml ? (
          <iframe
            key={run}
            id="demonstration-player"
            ref={frame}
            srcDoc={documentHtml}
            title="Демонстрация презентации"
            allow="fullscreen; autoplay"
            onLoad={loaded}
          />
        ) : (
          <div className="demonstration-state" role="status">
            Подготавливаем показ…
          </div>
        )}
      </div>
    </dialog>
  );
}
