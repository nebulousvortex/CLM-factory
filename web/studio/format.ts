export function quantity(
  value: number,
  one: string,
  few: string,
  many: string,
) {
  const last = Math.abs(value) % 10,
    tail = Math.abs(value) % 100;
  return `${value} ${tail >= 11 && tail <= 14 ? many : last === 1 ? one : last >= 2 && last <= 4 ? few : many}`;
}
export const slideCount = (value: number) =>
  quantity(value, "слайд", "слайда", "слайдов");
export const animationCount = (value: number) =>
  quantity(
    value,
    "операция анимации",
    "операции анимации",
    "операций анимации",
  );
export const issueCount = (value: number) =>
  quantity(value, "замечание", "замечания", "замечаний");
export function fileSize(bytes: number) {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.ceil(bytes / 1024))} КБ`
    : `${new Intl.NumberFormat("ru", { maximumFractionDigits: 1 }).format(bytes / 1024 / 1024)} МБ`;
}
