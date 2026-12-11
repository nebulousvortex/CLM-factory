"""Container health probe without exposing credentials in process arguments."""

import base64
import os
from urllib.request import Request, urlopen

request = Request("http://127.0.0.1:8000/api/health")
if os.environ.get("CLM_AUTH_USER"):
    raw = (os.environ["CLM_AUTH_USER"] + ":" + os.environ["CLM_AUTH_PASSWORD"]).encode()
    request.add_header("Authorization", "Basic " + base64.b64encode(raw).decode())
with urlopen(request, timeout=4) as response:
    assert response.status == 200
