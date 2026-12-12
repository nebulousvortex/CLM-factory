import { Dialog } from "./Dialog";
import type { Slide } from "../graph/types";
import type { ScenarioIssue } from "./scenario";

export function ScenarioChecks({
  issues,
  slides,
  onLocate,
  onClose,
}: {
  issues: ScenarioIssue[];
  slides: Slide[];
  onLocate: (id: string) => void;
  onClose: () => void;
}) {
  return (
    <Dialog id="scenario-checks" title="Проверка сценария" onClose={onClose}>
      <div className="editor-panel-body scenario-checks">
        {!issues.length ? (
          <p role="status">Замечаний к сценарию нет.</p>
        ) : (
          <>
            <p>
              Нажмите на замечание, чтобы найти слайд на карте. Окончания веток
              могут быть намеренными.
            </p>
            <ul>
              {issues.map((issue, i) => {
                const slide = slides.find((s) => s.id === issue.slideId);
                return (
                  <li key={issue.code + issue.slideId + i}>
                    <button
                      className="scenario-issue"
                      onClick={() => onLocate(issue.slideId)}
                    >
                      <strong>
                        Слайд {slide?.number}: {slide?.title}
                      </strong>
                      <span>{issue.detail}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </Dialog>
  );
}
