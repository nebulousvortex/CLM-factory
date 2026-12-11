<!-- SPDX-License-Identifier: MIT; Copyright (c) 2026 nebulousvortex -->

# CLMEvents, схема 1

До загрузки index.html хост предоставляет `window.CLMEvents.postMessage(jsonString)`.
На iOS также поддерживается `window.webkit.messageHandlers.CLMEvents.postMessage(jsonString)`;
если доступны оба, вызывается только первый.

Конверт: `schemaVersion: 1`, `eventId: string`, `sequence: number` (возрастает внутри сессии),
`type: string`, `slideId: string | null`, `timestamp: string` (ISO 8601),
`presentationId: string`, `sessionId: string`, `visitId: string`, `elapsedMs: number`,
`context: object`, `data: object`.
`sessionId` и `visitId` создаются при запуске страницы и не меняются при переходах и повторах.
Новая загрузка страницы создаёт новые идентификаторы; восстановления визита нет.
`visitId` обязателен для обработчика статистики портала, даже если JavaScript-мост принимает событие без него.
`elapsedMs` — целые миллисекунды монотонного времени с запуска, включая паузы; это не активное время.
Контекст — снимок значений, переданных хостом через `CLM.setContext(object)` к моменту события.
Новые значения дополняют/заменяют поля; уже созданные события и их повторы не изменяются.

События:

| type | data |
| --- | --- |
| visit.start | reason: load; slideId пока null |
| clm.ready | slideCount: number; slideId пока null |
| slide.enter | fromSlideId: string или null, entryId: string, number: number (с 1), title: string |
| slide.progress | entryId: string, durationMs: number, totalActiveMs: number, active: boolean, reason: heartbeat или pause |
| slide.leave | entryId: string (соответствует slide.enter), durationMs: number, totalActiveMs: number, reason: navigation или причина endVisit, nextSlideId: string или null |
| ui.click | elementId: prev, next, stage-prev, stage-next, contents, toc-sNNN или ID авторской зоны; для зоны дополнительно targetSlideId |
| visit.pause | reason: string |
| visit.resume | reason: string |
| visit.end | reason: string, durationMs: number и totalActiveMs: number (одинаковое активное время всех посещений), route: string[] (фактические ID слайдов с повторами) |

При переходе: ui.click (только для кнопок), slide.leave, slide.enter.
Авторская зона публикует один ui.click на исходном слайде, затем обычные leave/enter.
Нелинейный сценарий меняет целевой слайд, сохраняя тот же контракт событий и ACK.
Клавиатура и свайп не выдают ui.click. Время включает переход до slidechanged.
Пока слайд активен и показ не приостановлен, progress создаётся каждые 5 секунд.
При pause создаётся заключительный checkpoint. Во время паузы активное время не растёт.
`durationMs` — накопленный итог текущего entryId, а не приращение к предыдущему progress.
Портал обновляет одну запись посещения, не суммирует checkpoints и не создаёт для них новые посещения.
После endVisit новые progress не создаются. Восстановления после перезагрузки нет.

`CLM.getPendingEvents()` возвращает копию очереди. `CLM.flushEvents()` повторяет отправку.
`CLM.acknowledgeEvents([eventId])` удаляет подтверждённые события.
Автоматический повтор — каждые 5 секунд с теми же ID и данными; хост дедуплицирует
по eventId, сохраняет в свою БД или JSONL транзакционно и подтверждает только после сохранения.
Наблюдатели в браузере могут слушать `clm:event`; это не является сохранением.

`CLM.pause(reason)` / `CLM.resume(reason)` управляют множеством причин паузы.
Без аргумента используется причина `native`, в том числе в адаптере портала.
Пауза останавливает активное время, анимации, отложенные эффекты и видео текущей сцены;
последнее снятие причины возобновляет их без повторного запуска сцены.
Вкладка добавляет и снимает причину `hidden` сама. Не используйте эту причину в хосте.
`CLM.endVisit(reason = 'host_close')` один раз закрывает текущее посещение через `slide.leave`,
публикует `visit.end`, останавливает время/сцену и отправляет очередь. Портал передаёт `portal_close`.
Повторные вызовы не создают новых итогов; очередь остаётся доступной до ACK.
После завершения новые переходы и события не создаются; flush/ACK продолжают работать.
События и очередь существуют только в RAM страницы и теряются при закрытии WebView.
В браузере без хоста очередь можно прочитать через CLM; запись рядом с HTML не выполняется.
При отключённой аналитике очередь остаётся пустой.

Запуск: распаковать ZIP, открыть presentation/index.html из локального каталога.
Необходимы JavaScript, доступ к локальным script/CSS/SVG и включённый мост до старта.
Проверка на Android WebView и iOS WKWebView обязательна перед внедрением в конкретное МП.
Интеграция портала и локальная проверка: [PORTAL-INTEGRATION.md](PORTAL-INTEGRATION.md).
