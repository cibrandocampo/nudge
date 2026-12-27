"""OpenID Connect sign-in (authorization code flow with PKCE), without a framework.

    client = OIDCClient(OIDCConfig(discovery_url=…, client_id=…, client_secret=…, redirect_uri=…))
    url, flow = client.begin()                    # keep `flow` for this browser, go to `url`
    identity = client.complete(flow, code, state)  # when the provider sends it back

It stores nothing and knows nothing about accounts: keeping `flow` (signed, for
the same browser, a few minutes) and what to do with the identity are the
caller's. No module here may import Django or any other framework: other
projects share this package. The calls block; from async code, use a thread.
"""

from .client import Flow, Identity, OIDCClient, OIDCConfig
from .errors import InvalidResponse, OIDCError, ProviderUnavailable

__all__ = ["Flow", "Identity", "InvalidResponse", "OIDCClient", "OIDCConfig", "OIDCError", "ProviderUnavailable"]
