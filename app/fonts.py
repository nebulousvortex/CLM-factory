"""One font choice for browser rendering, chart metrics and offline exports.

A locally supplied Gotham font takes precedence; clean installations use OFL Liberation Sans.
"""
from pathlib import Path
from contextlib import contextmanager
from contextvars import ContextVar

FONT_DIR = Path(__file__).resolve().parents[1] / 'assets' / 'fonts'
_project_font = ContextVar('project_font', default=None)

def default_font():
    if _project_font.get() is not None:
        return _project_font.get()
    licensed = FONT_DIR / 'GothamPro.ttf'
    return licensed if licensed.is_file() else FONT_DIR / 'LiberationSans-Regular.ttf'


@contextmanager
def project_font(source):
    from .chart_text import font
    token = _project_font.set(source)
    font.cache_clear()
    try:
        yield
    finally:
        _project_font.reset(token)
        font.cache_clear()
