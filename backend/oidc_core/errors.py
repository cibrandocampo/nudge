class OIDCError(Exception):
    """Base error. Messages never carry a code, a token or a secret."""


class ProviderUnavailable(OIDCError):
    """The provider does not answer, or not as a provider: try another way in."""


class InvalidResponse(OIDCError):
    """The provider answered, but this sign-in cannot be trusted or was refused."""
