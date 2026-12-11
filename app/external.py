"""Keep desktop media helpers from opening extra console windows."""
import os
import subprocess


def background_options():
    if os.name == 'nt' and os.environ.get('CLM_DESKTOP') == '1':
        return {'creationflags': subprocess.CREATE_NO_WINDOW}
    return {}
