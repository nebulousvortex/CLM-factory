"""One font choice for browser rendering, chart metrics and offline exports.

A locally supplied Gotham font takes precedence; clean installations use OFL Liberation Sans.
"""
from pathlib import Path

FONT_DIR = Path(__file__).resolve().parents[1] / 'assets' / 'fonts'

def default_font():
    licensed = FONT_DIR / 'GothamPro.ttf'
    return licensed if licensed.is_file() else FONT_DIR / 'LiberationSans-Regular.ttf'
