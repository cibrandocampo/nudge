import base64
import hashlib
import hmac
import secrets
import time
from dataclasses import dataclass, field
from urllib.parse import quote, urlencode, urlsplit

import jwt
import requests

from .errors import InvalidResponse, ProviderUnavailable

WELL_KNOWN = "/.well-known/openid-configuration"
DISCOVERY_TTL = 3600  # seconds
CLOCK_LEEWAY = 60  # seconds
# Asymmetric only: with HS256 whoever knows the client secret (or, by confusion,
# the public key) could sign a token.
SIGNING_ALGORITHMS = {"RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "ES256", "ES384", "ES512"}
ENDPOINTS = ("authorization_endpoint", "token_endpoint", "jwks_uri")


@dataclass(frozen=True)
class OIDCConfig:
    discovery_url: str
    client_id: str
    client_secret: str = field(repr=False)
    redirect_uri: str
    scopes: tuple[str, ...] = ("openid", "email")
    timeout: float = 5
    allow_http: bool = False  # development only


@dataclass(frozen=True)
class Flow:
    """What this sign-in must match on its way back."""

    state: str
    nonce: str
    verifier: str = field(repr=False)


@dataclass(frozen=True)
class Identity:
    issuer: str
    subject: str
    # As the provider states it: not proof that the mailbox is the person's.
    email: str | None
    username: str


class OIDCClient:
    """One provider. Reuse the instance: to complete a sign-in it remembers the discovery document and
    the signing keys."""

    def __init__(self, config: OIDCConfig):
        # Whoever answers for the discovery document chooses where the secret goes.
        if not config.allow_http and not config.discovery_url.startswith("https://"):
            raise ValueError("discovery_url must be https")
        self.config = config
        self._metadata = None
        self._metadata_expires = 0.0
        self._keys = None

    def begin(self) -> tuple[str, Flow]:
        """The URL to send the browser to, and the flow to keep for its return."""
        flow = Flow(*(secrets.token_urlsafe(32) for _ in range(2)), _verifier())
        challenge = base64.urlsafe_b64encode(_sha256(flow.verifier)).rstrip(b"=")
        params = {
            "response_type": "code",
            "client_id": self.config.client_id,
            "redirect_uri": self.config.redirect_uri,
            "scope": " ".join(self.config.scopes),
            "state": flow.state,
            "nonce": flow.nonce,
            "code_challenge": challenge.decode(),
            "code_challenge_method": "S256",
        }
        # Asked again each time: a provider that is down must be told before the
        # browser is sent to it.
        endpoint = self._discover(fresh=True)["authorization_endpoint"]
        return f"{endpoint}{'&' if '?' in endpoint else '?'}{urlencode(params)}", flow

    def complete(self, flow: Flow, code: str, state: str) -> Identity:
        """Exchange the code of the callback and return who signed in."""
        if not _same(state, flow.state):
            raise InvalidResponse("state mismatch")
        if not _text(code):
            raise InvalidResponse("the provider sent no usable code")
        claims = self._verify(self._exchange(code, flow.verifier))
        if not _same(claims.get("nonce"), flow.nonce):
            raise InvalidResponse("nonce mismatch")
        return Identity(
            issuer=claims["iss"], subject=claims["sub"], email=_email(claims), username=_text(claims.get("username"))
        )

    # ── Provider metadata ────────────────────────────────────────────────────

    def _discover(self, fresh: bool = False) -> dict:
        if fresh or self._metadata is None or time.monotonic() >= self._metadata_expires:
            metadata = self._get_json(self.config.discovery_url)
            self._check_metadata(metadata)
            self._metadata = metadata
            self._keys = None  # so that a key the provider withdraws is forgotten too
            self._metadata_expires = time.monotonic() + DISCOVERY_TTL
        return self._metadata

    def _check_metadata(self, metadata: dict) -> None:
        if f"{_text(metadata.get('issuer')).rstrip('/')}{WELL_KNOWN}" != self.config.discovery_url:
            raise ProviderUnavailable("the discovery document belongs to another issuer")
        schemes = {"https", "http"} if self.config.allow_http else {"https"}
        for name in ENDPOINTS:
            try:
                url = urlsplit(_text(metadata.get(name)))
            except ValueError:
                url = urlsplit("")
            if url.scheme not in schemes or not url.netloc:
                raise ProviderUnavailable(f"the discovery document has no valid {name}")

    def _key(self, kid: str | None):
        """The signing key of a token. An unknown one may be new: ask once more."""
        known = self._keys  # a copy: another thread may forget them meanwhile
        for refresh in (False, True):
            if known is None or refresh:
                document = self._get_json(self._discover()["jwks_uri"])
                try:
                    keys = jwt.PyJWKSet.from_dict(document).keys
                except (jwt.PyJWTError, TypeError, ValueError, AttributeError) as exc:
                    raise ProviderUnavailable("the provider's keys cannot be read") from exc
                known = self._keys = [key for key in keys if key.public_key_use in (None, "sig")]
            # Without a `kid`, only a single published key is unambiguous.
            matching = [key for key in known if key.key_id == kid or (kid is None and len(known) == 1)]
            if len(matching) == 1:
                return matching[0].key
        raise InvalidResponse("the id_token is signed with an unknown key")

    # ── Token ────────────────────────────────────────────────────────────────

    def _exchange(self, code: str, verifier: str) -> str:
        metadata = self._discover()
        data = {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": self.config.redirect_uri,
            "code_verifier": verifier,
        }
        auth = None
        if "client_secret_basic" in _names(metadata, "token_endpoint_auth_methods_supported", "client_secret_basic"):
            auth = (quote(self.config.client_id, safe=""), quote(self.config.client_secret, safe=""))
        else:
            data |= {"client_id": self.config.client_id, "client_secret": self.config.client_secret}
        response = self._request("POST", metadata["token_endpoint"], data=data, auth=auth)
        if response.status_code != 200:
            raise InvalidResponse(f"the provider refused the code ({response.status_code})")
        id_token = _json_object(response).get("id_token")
        if not isinstance(id_token, str):
            raise InvalidResponse("the provider sent no id_token")
        return id_token

    def _verify(self, id_token: str) -> dict:
        metadata = self._discover()
        allowed = SIGNING_ALGORITHMS & _names(metadata, "id_token_signing_alg_values_supported", "RS256")
        try:
            header = jwt.get_unverified_header(id_token)
            if header.get("alg") not in allowed:
                raise InvalidResponse("the id_token uses a signature that is not accepted")
            claims = jwt.decode(
                id_token,
                self._key(header.get("kid")),
                algorithms=sorted(allowed),
                audience=self.config.client_id,
                issuer=metadata["issuer"],
                leeway=CLOCK_LEEWAY,
                options={"require": ["iss", "aud", "exp", "iat", "sub"]},
            )
        except (jwt.PyJWTError, TypeError, ValueError) as exc:
            raise InvalidResponse(f"the id_token is not valid ({type(exc).__name__})") from exc
        # 255 is the limit of the standard. Compared exactly, never trimmed.
        if not _text(claims["sub"]) or len(claims["sub"]) > 255:
            raise InvalidResponse("the id_token has no usable subject")
        audiences = claims["aud"] if isinstance(claims["aud"], list) else [claims["aud"]]
        # Issued for several applications: it must say it was this one's.
        if claims.get("azp", None if len(audiences) > 1 else self.config.client_id) != self.config.client_id:
            raise InvalidResponse("the id_token was issued to another application")
        return claims

    # ── HTTP ─────────────────────────────────────────────────────────────────

    def _request(self, method: str, url: str, **kwargs) -> requests.Response:
        try:
            # No redirects: one could carry the secret and the code elsewhere.
            response = requests.request(method, url, timeout=self.config.timeout, allow_redirects=False, **kwargs)
        except (requests.RequestException, ValueError) as exc:  # ValueError: a host that cannot be one
            raise ProviderUnavailable(f"no answer from the provider ({type(exc).__name__})") from exc
        if response.status_code >= 500:
            raise ProviderUnavailable(f"the provider failed ({response.status_code})")
        return response

    def _get_json(self, url: str) -> dict:
        response = self._request("GET", url)
        if response.status_code != 200:
            raise ProviderUnavailable(f"unexpected answer from the provider ({response.status_code})")
        return _json_object(response)


def _sha256(text: str) -> bytes:
    return hashlib.sha256(text.encode()).digest()


def _verifier() -> str:
    """A PKCE verifier whose hash has no zero byte. Synology SSO Server (DSM 7)
    refuses the code of the others: one sign-in in eight failed."""
    while 0 in _sha256(verifier := secrets.token_urlsafe(32)):
        pass
    return verifier


def _json_object(response: requests.Response) -> dict:
    try:
        body = response.json()
    except (ValueError, RecursionError) as exc:
        raise ProviderUnavailable("the provider did not answer with JSON") from exc
    if not isinstance(body, dict):
        raise ProviderUnavailable("the provider answered with unexpected JSON")
    return body


def _names(metadata: dict, name: str, default: str) -> set[str]:
    """A list of names in the discovery document, or its default when absent."""
    values = metadata.get(name, [default])
    if not isinstance(values, list) or not all(isinstance(value, str) for value in values):
        raise ProviderUnavailable(f"the discovery document has no valid {name}")
    return set(values)


def _same(received, expected: str) -> bool:
    return bool(_text(received)) and hmac.compare_digest(received.encode(), expected.encode())


def _text(value) -> str:
    """Trimmed. Empty for anything that is not text one can send or store: another
    type, a lone surrogate (JSON allows them) or a NUL."""
    if not isinstance(value, str) or "\0" in value:
        return ""
    try:
        value.encode()
    except UnicodeEncodeError:
        return ""
    return value.strip()


def _email(claims: dict) -> str | None:
    """Lowercase. None if the provider says it is not verified; when it says
    nothing (Synology), the caller must prove it before relying on it."""
    if claims.get("email_verified", True) not in (True, "true"):
        return None
    return _text(claims.get("email")).lower() or None
