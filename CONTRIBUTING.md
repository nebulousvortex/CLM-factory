# Contributing

## Bug reports

Open an issue with the steps to reproduce, the expected result and the actual result.
For import problems, include the unsupported PowerPoint feature and a minimal example
that you have permission to share. Do not upload customer presentations or portal data.

## Pull requests

Fork the repository, create a branch and keep each pull request focused on one change.
Describe the behavior it fixes and how you checked it.
Changes follow the license of the files they modify; see [LICENSING.md](LICENSING.md).

Converter fixes must work from the PPTX structure rather than specific slide numbers
or presentation names. Add a regression test with a small synthetic fixture when
changing conversion or navigation behavior.

Follow the [development setup](README.md#development) and run the checks relevant to
your change. CI runs the full checks for pull requests.

Use short, factual commit subjects in English, for example:

- `fix: preserve imported fonts in exports`
- `fix: filter existing transition targets`
- `docs: update setup instructions`
