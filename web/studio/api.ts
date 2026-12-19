import type { Settings } from "./model";

export async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || "Ошибка сервера");
  return value;
}
export const post = <T>(url: string, value: unknown, headers = {}) =>
  api<T>(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(value),
  });
export const delay = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));
export const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

// Writes capture immutable snapshots and remain ordered even after changing projects.
export class SaveQueue {
  private queues = new Map<string, Promise<unknown>>();
  private revisions = new Map<string, number>();
  private versions = new Map<string, number>();
  initialize(id: string, revision: number) {
    this.revisions.set(id, revision);
  }
  revision(id: string) {
    return this.revisions.get(id);
  }
  version(id: string) {
    return this.versions.get(id) || 0;
  }
  async wait(id: string) {
    await this.queues.get(id);
  }
  startBuild(id: string, settings: Settings) {
    const snapshot = structuredClone(settings);
    const previous = this.queues.get(id) || Promise.resolve();
    const task = previous.then(async () => {
      const revision = this.revisions.get(id);
      const result = await post<{ jobId: string; revision: number }>(
        `/api/projects/${id}/builds`,
        snapshot,
        revision === undefined ? {} : { "If-Match": String(revision) },
      );
      this.revisions.set(id, result.revision);
      return result;
    });
    // Let later saves wait for the queue request, independently of the build job.
    const barrier = previous.then(() => task.then(() => {}, () => {}));
    void barrier.catch(() => {});
    this.queues.set(id, barrier);
    return task;
  }
  save(
    id: string,
    settings: Settings,
    onState: (state: string, error?: unknown) => void,
  ) {
    const version = this.version(id) + 1,
      snapshot = structuredClone(settings);
    this.versions.set(id, version);
    onState("Сохранение…");
    const task = (this.queues.get(id) || Promise.resolve())
      .catch(() => {})
      .then(async () => {
        try {
          const revision = this.revisions.get(id);
          const result = await post<{ revision: number }>(
            `/api/projects/${id}/settings`,
            snapshot,
            revision === undefined ? {} : { "If-Match": String(revision) },
          );
          this.revisions.set(id, result.revision);
          if (this.version(id) === version) onState("Настройки сохранены");
        } catch (error) {
          if (this.version(id) === version)
            onState("Не сохранено — повторите сохранение", error);
          throw error;
        }
      });
    this.queues.set(id, task);
    return task;
  }
}

export function upload(
  id: string,
  file: File,
  kind: string,
  progress: (value: number, text: string) => void,
) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `/api/projects/${id}/${kind}`);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable)
        progress(
          (event.loaded / event.total) * 100,
          `Загружаем ${kind.toUpperCase()} · ${Math.round((event.loaded / event.total) * 100)}%`,
        );
    };
    xhr.onload = () => {
      try {
        const result = JSON.parse(xhr.responseText);
        xhr.status < 300 ? resolve() : reject(new Error(result.error));
      } catch {
        reject(new Error("Сервер вернул некорректный ответ."));
      }
    };
    xhr.onerror = () =>
      reject(new Error("Не удалось загрузить файл. Проверьте соединение."));
    xhr.send(file);
  });
}
