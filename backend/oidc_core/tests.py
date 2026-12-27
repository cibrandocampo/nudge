import ast
import time
from dataclasses import replace
from pathlib import Path
from unittest import TestCase
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import jwt
import requests
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

from . import Flow, Identity, InvalidResponse, OIDCClient, OIDCConfig, ProviderUnavailable

ISSUER = "https://nas.example.com/sso"
CONFIG = OIDCConfig(
    discovery_url=f"{ISSUER}/.well-known/openid-configuration",
    client_id="app",
    client_secret="s3cr3t/+",
    redirect_uri="https://app.example.com/callback/",
)
METADATA = {
    "issuer": ISSUER,
    "authorization_endpoint": f"{ISSUER}/authorize",
    "token_endpoint": f"{ISSUER}/token",
    "jwks_uri": f"{ISSUER}/keys",
    "id_token_signing_alg_values_supported": ["RS256"],
    "token_endpoint_auth_methods_supported": ["client_secret_basic", "client_secret_post"],
}
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def published(key, kid):
    return {**jwt.algorithms.RSAAlgorithm.to_jwk(key.public_key(), as_dict=True), "kid": kid, "use": "sig"}


class FakeProvider:
    """Answers `requests.request` as a provider would and records the calls."""

    def __init__(self):
        self.metadata = dict(METADATA)
        self.keys = [published(KEY, "k1")]
        self.token = None
        self.answers = {}  # url → (status, body) or an exception
        self.calls = []

    def __call__(self, method, url, **kwargs):
        self.calls.append((method, url, kwargs))
        default = {
            CONFIG.discovery_url: (200, self.metadata),
            METADATA["jwks_uri"]: (200, {"keys": self.keys}),
            METADATA["token_endpoint"]: (200, {"id_token": self.token, "access_token": "x"}),
        }
        answer = self.answers.get(url, default.get(url))
        if isinstance(answer, Exception):
            raise answer
        response = requests.Response()
        response.status_code, body = answer
        response._content = body if isinstance(body, bytes) else requests.compat.json.dumps(body).encode()
        return response

    def count(self, url):
        return sum(1 for _, called, _ in self.calls if called == url)


class ClientTest(TestCase):
    def setUp(self):
        self.provider = FakeProvider()
        patcher = patch("oidc_core.client.requests.request", self.provider)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.client = OIDCClient(CONFIG)
        self.flow = Flow(state="st", nonce="no", verifier="ve")

    def claims(self, **changes):
        now = int(time.time())
        claims = {
            "iss": ISSUER,
            "aud": "app",
            "sub": "ana",
            "iat": now,
            "exp": now + 180,
            "nonce": "no",
            "email": " Ana@Example.com ",
            "username": "ana",
            **changes,
        }
        return {name: value for name, value in claims.items() if value is not ...}

    def sign(self, key=KEY, algorithm="RS256", kid="k1", **changes):
        self.provider.token = jwt.encode(
            self.claims(**changes), key, algorithm=algorithm, headers={"kid": kid} if kid else None
        )

    def complete(self, state="st"):
        return self.client.complete(self.flow, "the-code", state)


class BeginTest(ClientTest):
    def test_url_carries_state_nonce_and_pkce(self):
        url, flow = self.client.begin()
        query = {name: values[0] for name, values in parse_qs(urlsplit(url).query).items()}
        self.assertTrue(url.startswith(f"{ISSUER}/authorize?"))
        self.assertEqual(query["response_type"], "code")
        self.assertEqual(query["redirect_uri"], CONFIG.redirect_uri)
        self.assertEqual(query["scope"], "openid email")
        self.assertEqual((query["state"], query["nonce"]), (flow.state, flow.nonce))
        self.assertEqual(query["code_challenge_method"], "S256")
        self.assertNotIn(flow.verifier, url)
        self.assertNotIn("response_mode", query)  # Synology fails with form_post

    def test_a_verifier_whose_hash_has_a_zero_byte_is_not_used(self):
        # Synology SSO Server refuses the code of such a verifier. These two were
        # used with a real one: the first failed, the second did not.
        refused, accepted = "4AAR2LRyi0oLSNrtaQmo_9rsB65RJiZe2C5VEeP321w", "8r8CUIx1p4rTXIVFUnHpRGVAq3hGKGpa-Hn0xjgjl8M"
        with patch("oidc_core.client.secrets.token_urlsafe", side_effect=["st", "no", refused, accepted]):
            _, flow = self.client.begin()
        self.assertEqual(flow, Flow(state="st", nonce="no", verifier=accepted))

    def test_pkce_challenge_matches_the_rfc_7636_example(self):
        with patch(
            "oidc_core.client.secrets.token_urlsafe", return_value="dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
        ):
            url, _ = self.client.begin()
        self.assertIn("code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&", url)

    def test_every_flow_is_different(self):
        first, second = self.client.begin()[1], self.client.begin()[1]
        self.assertEqual(len({*vars(first).values(), *vars(second).values()}), 6)

    def test_an_endpoint_with_a_query_keeps_it(self):
        self.provider.metadata["authorization_endpoint"] = f"{ISSUER}/authorize?tenant=1"
        self.assertIn("/authorize?tenant=1&response_type=code", self.client.begin()[0])


class DiscoveryTest(ClientTest):
    def test_is_read_to_begin_and_remembered_to_complete(self):
        self.client.begin()
        self.sign()
        self.complete()
        self.assertEqual(self.provider.count(CONFIG.discovery_url), 1)
        self.client.begin()
        self.assertEqual(self.provider.count(CONFIG.discovery_url), 2)

    def test_a_failure_is_not_remembered(self):
        self.provider.answers[CONFIG.discovery_url] = requests.ConnectTimeout()
        with self.assertRaises(ProviderUnavailable):
            self.client.begin()
        self.provider.answers.clear()
        self.client.begin()

    def test_unusable_answers(self):
        for name, answer in {
            "timeout": requests.ReadTimeout(),
            "down": (503, {}),
            "not enabled": (400, {"error": "not enabled"}),
            "redirect": (302, {}),
            "html": (200, b"<html>"),
            "list": (200, []),
            "empty": (200, {}),
        }.items():
            with self.subTest(name), self.assertRaises(ProviderUnavailable):
                self.provider.answers[CONFIG.discovery_url] = answer
                self.client.begin()

    def test_unavailable_after_it_had_answered(self):
        self.client.begin()
        self.provider.answers[CONFIG.discovery_url] = requests.ConnectionError()
        with self.assertRaises(ProviderUnavailable):
            self.client.begin()

    def test_another_issuer_is_refused(self):
        self.provider.metadata["issuer"] = "https://evil.example.com"
        with self.assertRaises(ProviderUnavailable):
            self.client.begin()

    def test_the_discovery_url_must_be_https_outside_development(self):
        for url in (CONFIG.discovery_url.replace("https", "http"), "ftp://nas.example.com/x", ""):
            with self.subTest(url=url), self.assertRaises(ValueError):
                OIDCClient(replace(CONFIG, discovery_url=url))
        self.assertEqual(self.provider.calls, [])
        OIDCClient(replace(CONFIG, discovery_url="http://oidc:9000", allow_http=True))

    def test_malformed_documents(self):
        for changes in (
            {"token_endpoint": "https://[x/t"},
            {"token_endpoint_auth_methods_supported": None},
            {"token_endpoint_auth_methods_supported": 7},
            {"id_token_signing_alg_values_supported": None},
            {"id_token_signing_alg_values_supported": "RS256"},
            {"id_token_signing_alg_values_supported": [["RS256"]]},
        ):
            with self.subTest(changes=changes), self.assertRaises(ProviderUnavailable):
                self.provider.metadata = {**METADATA, **changes}
                self.sign()
                OIDCClient(CONFIG).complete(self.flow, "the-code", "st")

    def test_endpoints_must_be_https_outside_development(self):
        for endpoint in ("authorization_endpoint", "token_endpoint", "jwks_uri"):
            for value in ("http://nas.example.com/x", "javascript:alert(1)", None):
                with self.subTest(endpoint=endpoint, value=value):
                    self.provider.metadata = {**METADATA, endpoint: value}
                    with self.assertRaises(ProviderUnavailable):
                        OIDCClient(CONFIG).begin()
                    if value and value.startswith("http:"):
                        OIDCClient(replace(CONFIG, allow_http=True)).begin()


class MalformedHostTest(TestCase):
    """The real `requests`: it lets some errors of a malformed host through, before
    any connection."""

    HOSTS = ("nas..example.com", f"{'a' * 64}.example.com")

    def test_in_the_discovery_url(self):
        for host in self.HOSTS:
            with self.subTest(host=host), self.assertRaises(ProviderUnavailable):
                OIDCClient(replace(CONFIG, discovery_url=f"https://{host}/x")).begin()

    def test_in_the_endpoints(self):
        flow = Flow(state="st", nonce="no", verifier="ve")
        for host in self.HOSTS:
            for endpoint in ("token_endpoint", "jwks_uri"):
                with self.subTest(host=host, endpoint=endpoint), self.assertRaises(ProviderUnavailable):
                    client = OIDCClient(CONFIG)
                    client._metadata = {**METADATA, endpoint: f"https://{host}/x"}
                    client._metadata_expires = float("inf")
                    if endpoint == "token_endpoint":
                        client.complete(flow, "the-code", "st")
                    else:
                        client._key("k1")


class CompleteTest(ClientTest):
    def assertRefused(self, state="st"):
        with self.assertRaises(InvalidResponse) as caught:
            self.complete(state)
        for secret in ("the-code", CONFIG.client_secret, self.provider.token):
            if secret:
                self.assertNotIn(secret, str(caught.exception))

    def test_returns_the_identity(self):
        self.sign()
        self.assertEqual(self.complete(), Identity(ISSUER, "ana", "ana@example.com", "ana"))

    def test_the_code_goes_with_the_verifier_and_the_secret(self):
        self.sign()
        self.complete()
        _, _, kwargs = next(call for call in self.provider.calls if call[1] == METADATA["token_endpoint"])
        self.assertEqual(kwargs["data"]["code"], "the-code")
        self.assertEqual(kwargs["data"]["code_verifier"], "ve")
        self.assertEqual(kwargs["auth"], ("app", "s3cr3t%2F%2B"))
        self.assertNotIn("client_secret", kwargs["data"])
        self.assertIs(kwargs["allow_redirects"], False)
        self.assertEqual(kwargs["timeout"], CONFIG.timeout)

    def test_the_secret_goes_in_the_body_when_that_is_all_there_is(self):
        self.provider.metadata["token_endpoint_auth_methods_supported"] = ["client_secret_post"]
        self.sign()
        self.complete()
        _, _, kwargs = next(call for call in self.provider.calls if call[1] == METADATA["token_endpoint"])
        self.assertIsNone(kwargs["auth"])
        self.assertEqual(kwargs["data"]["client_secret"], CONFIG.client_secret)

    def test_state_is_checked_before_the_code_is_used(self):
        self.sign()
        for state in ("other", "", None, "ñ", "\ud800"):
            with self.subTest(state=state):
                self.assertRefused(state)
        self.assertEqual(self.provider.count(METADATA["token_endpoint"]), 0)

    def test_a_code_that_cannot_be_one_is_not_sent(self):
        for code in ("", "  ", None, "\ud800"):
            with self.subTest(code=code), self.assertRaises(InvalidResponse):
                self.client.complete(self.flow, code, "st")
        self.assertEqual(self.provider.calls, [])

    def test_secrets_stay_out_of_reprs(self):
        self.assertNotIn(CONFIG.client_secret, repr(CONFIG))
        self.assertNotIn("verifier", repr(self.flow))

    def test_claims_that_are_refused(self):
        now = int(time.time())
        for name, changes in {
            "nonce of another flow": {"nonce": "other"},
            "no nonce": {"nonce": ...},
            "unreadable nonce": {"nonce": "\ud800"},
            "another issuer": {"iss": "https://evil.example.com"},
            "no issuer": {"iss": ...},
            "another audience": {"aud": "other"},
            "no audience": {"aud": ...},
            "several audiences, no azp": {"aud": ["app", "other"]},
            "azp of another application": {"azp": "other"},
            "expired": {"iat": now - 400, "exp": now - 120},
            "no expiry": {"exp": ...},
            "issued in the future": {"iat": now + 600, "exp": now + 900},
            "no issue date": {"iat": ...},
            "no subject": {"sub": ...},
            "empty subject": {"sub": ""},
            "blank subject": {"sub": "  "},
            "unreadable subject": {"sub": "\ud800"},
            "subject no database stores": {"sub": "a\0b"},
            "subject over the limit": {"sub": "x" * 256},
        }.items():
            with self.subTest(name):
                self.sign(**changes)
                self.assertRefused()

    def test_claims_that_are_accepted(self):
        now = int(time.time())
        for name, changes in {
            "several audiences with azp": {"aud": ["app", "other"], "azp": "app"},
            "clock a little off": {"iat": now + 30, "exp": now + 210},
            "just expired": {"iat": now - 200, "exp": now - 20},
        }.items():
            with self.subTest(name):
                self.sign(**changes)
                self.assertEqual(self.complete().subject, "ana")

    def test_signature_of_another_key_is_refused(self):
        self.sign(key=OTHER_KEY)
        self.assertRefused()

    def test_unsigned_token_is_refused(self):
        self.sign(key=None, algorithm="none")
        self.assertRefused()

    def test_hmac_with_the_secret_or_the_public_key_is_refused(self):
        # Even if the provider announces it.
        self.provider.metadata["id_token_signing_alg_values_supported"] = ["RS256", "HS256", "none"]
        self.sign(key=CONFIG.client_secret.ljust(32, "x"), algorithm="HS256")
        self.assertRefused()
        # PyJWT refuses to sign with a public key, so the token is put together by hand.
        import hashlib
        import hmac

        encode = jwt.utils.base64url_encode
        head = encode(b'{"alg":"HS256","typ":"JWT","kid":"k1"}')
        body = encode(requests.compat.json.dumps(self.claims()).encode())
        public = KEY.public_key().public_bytes(Encoding.PEM, PublicFormat.SubjectPublicKeyInfo)
        signature = encode(hmac.new(public, head + b"." + body, hashlib.sha256).digest())
        self.provider.token = b".".join((head, body, signature)).decode()
        self.assertRefused()

    def test_algorithm_the_provider_does_not_announce_is_refused(self):
        self.sign(algorithm="RS512")
        self.assertRefused()

    def test_a_new_key_is_fetched_once(self):
        self.sign()
        self.complete()
        self.provider.keys = [published(KEY, "k1"), published(OTHER_KEY, "k2")]
        self.sign(key=OTHER_KEY, kid="k2")
        self.complete()
        self.assertEqual(self.provider.count(METADATA["jwks_uri"]), 2)

    def test_a_withdrawn_key_is_forgotten_within_the_hour(self):
        self.sign()
        self.complete()
        self.provider.keys = [published(OTHER_KEY, "k2")]
        with patch("oidc_core.client.time.monotonic", return_value=time.monotonic() + 3601):
            self.assertRefused()

    def test_an_encryption_key_does_not_sign(self):
        self.provider.keys = [{**published(KEY, "k1"), "use": "enc"}]
        self.sign()
        self.assertRefused()

    def test_an_unknown_key_is_refused_after_asking_again(self):
        self.sign(kid="k9")
        self.assertRefused()
        self.assertEqual(self.provider.count(METADATA["jwks_uri"]), 2)

    def test_a_token_without_kid_needs_a_single_key(self):
        self.sign(kid=None)
        self.assertEqual(self.complete().subject, "ana")
        self.provider.keys = [published(KEY, "k1"), published(OTHER_KEY, "k2")]
        self.client = OIDCClient(CONFIG)
        self.assertRefused()

    def test_token_endpoint_failures(self):
        url = METADATA["token_endpoint"]
        for error, answer in (
            (InvalidResponse, (400, {"error": "invalid_grant"})),
            (InvalidResponse, (302, {})),
            (InvalidResponse, (200, {"access_token": "x"})),
            (InvalidResponse, (200, {"id_token": "garbage"})),
            (InvalidResponse, (200, {"id_token": 7})),
            (ProviderUnavailable, (503, {})),
            (ProviderUnavailable, (200, b"<html>")),
            (ProviderUnavailable, requests.ConnectionError()),
        ):
            with self.subTest(answer=answer), self.assertRaises(error):
                self.provider.answers[url] = answer
                self.complete()

    def test_answers_nested_beyond_reason(self):
        deep = b"[" * 200_000
        for url in (CONFIG.discovery_url, METADATA["token_endpoint"], METADATA["jwks_uri"]):
            with self.subTest(url=url), self.assertRaises(ProviderUnavailable):
                self.sign()
                self.provider.answers = {url: (200, deep)}
                OIDCClient(CONFIG).complete(self.flow, "the-code", "st")
        self.provider.answers = {}
        encode = jwt.utils.base64url_encode
        self.provider.token = b".".join((encode(b'{"alg":"RS256","kid":"k1"}'), encode(deep), b"eA")).decode()
        self.assertRefused()

    def test_unreadable_keys(self):
        self.sign()
        for body in ({}, {"keys": []}, {"keys": 7}, {"keys": [7]}, {"keys": [{"kty": "??"}]}):
            with self.subTest(body=body), self.assertRaises(ProviderUnavailable):
                self.provider.answers[METADATA["jwks_uri"]] = (200, body)
                self.complete()

    def test_email(self):
        for changes, expected in (
            ({"email_verified": True}, "ana@example.com"),
            ({"email_verified": "true"}, "ana@example.com"),
            ({"email_verified": False}, None),
            ({"email_verified": "false"}, None),
            ({"email": ...}, None),
            ({"email": ""}, None),
            ({"email": ["a@example.com"]}, None),
            ({"email": "\ud800@example.com"}, None),
        ):
            with self.subTest(changes=changes):
                self.sign(**changes)
                self.assertEqual(self.complete().email, expected)

    def test_a_missing_username_is_empty(self):
        self.sign(username=...)
        self.assertEqual(self.complete().username, "")


class NoFrameworkTest(TestCase):
    def test_the_package_imports_only_what_it_may(self):
        allowed = {"base64", "hashlib", "hmac", "secrets", "time", "dataclasses", "urllib", "jwt", "requests"}
        for path in Path(__file__).parent.glob("*.py"):
            if path.name == "tests.py":
                continue
            for node in ast.walk(ast.parse(path.read_text())):
                if isinstance(node, ast.Import):
                    names = [alias.name for alias in node.names]
                elif isinstance(node, ast.ImportFrom) and node.level == 0:
                    names = [node.module]
                else:
                    continue
                for name in names:
                    with self.subTest(file=path.name, name=name):
                        self.assertIn(name.split(".")[0], allowed)
