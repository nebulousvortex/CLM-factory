<h1 align="center">CLM Factory</h1>

<p align="center">Convert PowerPoint presentations to HTML and edit slide navigation.</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="docs/DEPLOYMENT.md">Deployment</a> ·
  <a href="docs/CLMEvents.md">CLM events</a>
</p>

![Slide navigation editor](docs/screenshots/editor.png)

## Quick start

On Windows 10/11 x64, download [CLM-factory-0.6.0-windows-x64.zip](https://github.com/nebulousvortex/CLM-factory/releases/download/v0.6.0/CLM-factory-0.6.0-windows-x64.zip).

1. Extract the whole ZIP to a folder.
2. Open **CLM Factory.exe**. The studio opens in your browser.
3. Close the launcher window to stop the studio.

Python, FFmpeg, PDF support, the local MCP server and the built web interface are included. Projects are
stored in `%LOCALAPPDATA%\CLMFactory\storage`, outside the application folder.
To update, close the studio and extract the new build to a separate folder.
The executable is unsigned; Windows may display a publisher warning.

## Run from source

Install Python 3.12–3.14, Node.js 22.12+, uv and FFmpeg.
On Linux, install Inkscape to convert EMF/WMF images.

```sh
git clone https://github.com/nebulousvortex/clm-factory.git
cd clm-factory
uv sync --frozen
npm ci
npm run build
uv run python server.py
```

Open [localhost:8000](http://127.0.0.1:8000). Stop the server with Ctrl+C.
PowerPoint and LibreOffice are not required.

PDF comparison is optional. To enable it, install the additional dependency with
`uv sync --frozen --extra pdf`. See [dependency licenses](THIRD_PARTY_NOTICES.md).

## Editing a presentation

Upload a PPTX and wait for the import to finish. Slides appear as thumbnails on the map.
Drag a connection from one slide to another to add a transition.

Each slide can have several outgoing transitions. One is the default for normal
navigation. Open a slide to place clickable areas for the other transitions.
The back action follows viewing history by default. Per slide, you can choose
a fixed destination or disable Back.

You can move slides individually or together, arrange the map automatically and
work in full screen. Changes are saved automatically; Ctrl+Z undoes an action.
The editor has light and dark themes and follows your system setting by default.

**Сценарий** checks for unreachable slides, missing clickable areas and possible
dead ends. Click an item to locate its slide on the map.
**Демонстрация** opens the player without building a ZIP.

Use **Скачать проект** to save an editable `.clmproj` file, then **Открыть проект**
in the library to restore it as a new project. The file contains the PPTX, optional
PDF, settings, imported font and any source media attachments. Slides are rendered
again when opened. The [local MCP workflow](docs/MCP-PILOT.md#медиа-на-слайдах)
can place PNG, GIF and MP4 layers on existing slides or create standalone media slides.

Select **Собрать CLM** to build the ZIP. Extract it and open
`presentation/index.html` to play the presentation offline.
The exported player includes the [CLM events API](docs/CLMEvents.md).
For the portal integration, see [PORTAL-INTEGRATION.md](docs/PORTAL-INTEGRATION.md).

## Running on a server

Copy `.env.example` to `.env` and set `CLM_AUTH_USER` and `CLM_AUTH_PASSWORD`.

```sh
docker compose up --build -d
```

The Compose configuration binds to localhost. Use an HTTPS reverse proxy for
access from other computers. Storage, backups and configuration are covered in
[the deployment guide](docs/DEPLOYMENT.md).

## Development

The editor uses React, TypeScript and React Flow. The Python API uses FastAPI and
SQLite; a separate worker handles imports and exports. Project files and the
database are stored in `storage/` by default.

Run `npm run dev` alongside the Python server to work on the frontend.

```sh
uv run python -m unittest discover -s tests
uv run ruff check backend server.py
npm run build
```

See [architecture](docs/ARCHITECTURE.md), [graph routing](docs/GRAPH-ROUTING.md)
and [CI checks](.github/workflows/checks.yml) for the source layout and further tests.

## Limitations

Some PowerPoint objects and animation effects are not supported. Check the import
report and the rendered slides before using an exported presentation.
Font substitution can change text wrapping.

The studio has one shared workspace, without individual accounts or roles.
Deleting a project hides it from the library but keeps its files on the server.

## Contributing

For bug reports and code changes, see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

The studio is licensed under [AGPL-3.0-only](LICENSE).
The exported player is licensed under [MIT](app/player/LICENSE).
See [LICENSING.md](LICENSING.md) for the scope and
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for dependencies.
