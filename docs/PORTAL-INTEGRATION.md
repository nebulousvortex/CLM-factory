<!-- SPDX-License-Identifier: MIT; Copyright (c) 2026 nebulousvortex -->

# CLM в портале

Студия собирает одну папку `presentation/` с входом `index.html`, локальным reveal.js,
ресурсами и публичным `window.CLM`. Портал сам внедряет свой адаптер до скриптов пакета;
адаптер не включается в ZIP и мост `CLMEvents` не переопределяется презентацией.

Поддерживаются `setContext`, `getPendingEvents`, `acknowledgeEvents`, `pause`, `resume`,
`flushEvents` и `endVisit`. Методы доступны до асинхронной инициализации reveal.js и шрифтов.
Адаптер передаёт `{host:'portal-web'}`, получает синхронную копию очереди, подтверждает ID
после сохранения и при закрытии вызывает `endVisit('portal_close')` и `flushEvents()`.
Форматы событий, активное время, контекст и идемпотентность описаны в [CLMEvents.md](CLMEvents.md).

События слайдов обязательно содержат непустые `sessionId`, `visitId`, `data.entryId`,
положительный целочисленный `sequence` и `slideId`. У progress/leave дополнительно обязателен
целочисленный `data.durationMs >= 0`. JavaScript-адаптер принимает конверт по eventId, но
`ClmEventMapper` / `ClmSlideVisit` отклоняют неполные данные до записи статистики.

События хранятся только в RAM. Запись в БД/файл и дедупликация по `eventId` принадлежат хосту.
Успешная отправка через мост не считается подтверждением; без ACK повторы используют те же
ID и данные. После уничтожения страницы неподтверждённая очередь теряется.
При отключённых событиях CLMEvents API остаётся доступен, но очередь пустая.

Сборщик проверяет готовый ZIP по сигнатурам и лимитам текущего портала: до 500 файлов,
100 МБ на распакованный файл, 500 МБ суммарно, ZIP менее 99 МБ с запасом для multipart.
Проверяются одна точка входа, одна корневая папка и отсутствие повторяющихся/опасных путей.
Эта проверка структуры не подменяет запуск в браузере.

## Локальная интеграционная проверка

`tests/portal-harness` компилирует исходный `ClmPackageStore.cs` и модели из соседнего
checkout `portalfp`, не меняя портал. Он проверяет ZIP и внедряет настоящий адаптер так же,
как сервер. `tests/portal-browser.cjs` использует настоящий `clm-adapter.js` и iframe с
`sandbox="allow-scripts"` без доступа к родительскому DOM/хранилищу. Проверяются ready,
события смены слайда, progress, ACK, пауза отложенного эффекта и resume, flush и однократный visit.end.
Тот же harness компилирует настоящие `ClmEventMapper.cs`, `ClmSlideVisit.cs` и `ClmPlaybackContext.cs`.
Полученные в браузере события проходят mapper и сборку записей посещения: enter, накопленные
checkpoints и окончательный leave. Повторные eventId не создают новые посещения.
Это локальная проверка обработки данных; запись в production-БД и её права здесь не проверяются.

Готовые ZIP содержат свою копию плеера. После обновления студии пересоберите презентации
и замените архивы на портале, чтобы изменения попали в показ.

```powershell
$env:DOTNET_CLI_HOME = Join-Path (Get-Location) 'tests/output/dotnet-cli'
# При другом расположении checkout: -p:PortalRoot=/path/to/portalfp и переменная PORTAL_ROOT.
dotnet build tests/portal-harness/PortalHarness.csproj
node tests/portal-browser.cjs
```

Для теста нужны запущенная студия, `tests/output/sample.pptx`, .NET 10+ и Playwright/Edge.
Проверка контура портала с загрузкой материала выполняется отдельно; локальный тест её не заменяет.
