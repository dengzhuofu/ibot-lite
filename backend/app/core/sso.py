"""Topform central SSO (v2.0) client helpers for iBot.

===============================================================================
1. PURPOSE AND AUTHORITY
===============================================================================
This module is the *application side* of the Topform central SSO contract
(v2.0).

The authentication server ``https://sso.topformbras.com`` is already built and
verified on its own host. nginx is only a TLS / reverse proxy here: it injects
NO identity headers.

===============================================================================
2. REQUEST FLOW (v2.0)
===============================================================================
    Browser -> our /api/v1/auths/sso/login
            -> 302 SSO /login?return_url=<our callback>
            -> Microsoft Entra ID login + MFA
            -> 302 back to <our callback>?token={internal HS256 JWT, 8h}
            -> this module POSTs that token to SSO /verify-token
            -> {"valid": true, "claims": {"sub": <email>, "name", "oid"}}
            -> local Email-based RBAC lookup / provisioning
            -> iBot issues its OWN session cookie

Authentication ("who are you") belongs to the SSO server. Authorization
("what may you do") belongs to this application. They are intentionally
decoupled.

===============================================================================
3. INVARIANTS -- DO NOT BREAK THESE WHEN EDITING
===============================================================================
* ZERO Microsoft dependencies here: no MSAL / Azure SDK, no client secret,
  no tenant id, and no copy of the SSO server's JWT_SECRET.
* The browser NEVER parses the JWT. Verification is server-to-server only.
* Every identity is normalized with ``.strip().lower()`` before any lookup.
* Only ``topform.group`` email addresses are accepted by default. The v1.0
  sample ``email_domains = ["topform.com", "topform.internal"]`` is WRONG and
  must never be copied back in.
* ``return_url`` is derived from server-side config, never from a browser
  query parameter. Otherwise a signed JWT could be delivered to an attacker.
* This module imports ONLY the standard library. That is deliberate: it lets
  ``backend/tests/test_sso.py`` run without loading the whole backend
  dependency tree. Network I/O is injected via the ``transport`` callable for
  the same reason.

===============================================================================
4. CONFIGURATION REFERENCE (environment variables)
===============================================================================
    SSO_BASE_URL          SSO origin. Must be https (http allowed only for
                          localhost in tests). Default https://sso.topformbras.com
    SSO_APP_ORIGIN        This app's public origin, used to build return_url
                          and to reject open redirects.
    SSO_CALLBACK_PATH     Backend callback path. Default
                          /api/v1/auths/sso/callback
    SSO_ALLOWED_DOMAINS   Comma-separated verified email domains.
                          Default topform.group
    SSO_DENIED_EMAILS     Comma-separated kill switch. Checked before any DB
                          lookup; blocks the very next request regardless of
                          the 8h JWT lifetime.
    SSO_ROLE_MAP          Email-to-role assignments, e.g.
                          "simonchan@topform.group=admin,alex@topform.group=user"
                          Valid roles are admin / user / pending. See section 5.
    SSO_SYNC_ROLES        "true" to re-apply SSO_ROLE_MAP to EXISTING users on
                          every login. Default false (preserve admin-UI edits).
    SSO_DEFAULT_ROLE      Role for newly provisioned users not in the map.
                          Default user (least-privilege-but-usable).
    SSO_STRICT_WHITELIST  Default true = Strategy A: unknown email -> 403.
                          Set false for Strategy B (JIT provisioning).
    SSO_TIMEOUT           Seconds for /verify-token. Default 5.
    SSO_ENABLED           Master switch; also exposed to the frontend as
                          ``features.enable_sso`` for the login button.

===============================================================================
5. ROLE ASSIGNMENT BY EMAIL
===============================================================================
iBot already implements roles natively -- we do NOT add a parallel RBAC
system. ``user.role`` is one of ``admin`` / ``user`` / ``pending``, stored on
the user record keyed by email, editable in Admin -> Users via
``Users.update_user_role_by_id``.

Precedence when an SSO user logs in:

1. ``SSO_DENIED_EMAILS`` wins: reject with 403 immediately.
2. EXISTING user: keep the role already in the iBot database.
   Roles assigned through the admin UI are honored.
   Exception: with ``SSO_SYNC_ROLES=true``, an explicit ``SSO_ROLE_MAP`` entry
   overrides the DB role on each login (useful to enforce a fixed admin list).
3. NEW user (only when ``SSO_STRICT_WHITELIST=false``):
   ``SSO_ROLE_MAP[email]`` -> else ``SSO_DEFAULT_ROLE`` -> else ``user``.

===============================================================================
6. ERROR MODEL (mapped to HTTP by routers/sso.py)
===============================================================================
    SsoConfigurationError -> 500   bad deployment config
    SsoVerificationError  -> 502   SSO unreachable / unusable response
    SsoIdentityError      -> 401   invalid/expired token, bad claims/domain
    SsoAuthorizationError -> 403   not provisioned, disabled, no permission

===============================================================================
7. TESTS
===============================================================================
    venv/Scripts/python.exe -m unittest discover -s backend/tests -p test_sso.py -v
    SSO_LIVE_TEST=1 <same>     # adds a real /verify-token smoke check
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Any, Callable, Mapping, Protocol, runtime_checkable

# --------------------------------------------------------------------------- #
# Configuration
# --------------------------------------------------------------------------- #

DEFAULT_SSO_BASE_URL = 'https://sso.topformbras.com'
DEFAULT_APP_ORIGIN = 'https://ibot.topformbras.com'
DEFAULT_CALLBACK_PATH = '/api/v1/auths/sso/callback'

#: The three roles iBot natively stores on ``user.role``.
VALID_APP_ROLES = frozenset({'admin', 'user', 'pending'})

#: Claim names accepted as the identity email. The v2.0 spec uses ``sub``;
#: Microsoft-flavoured alternatives are accepted defensively. Order matters.
_EMAIL_CLAIM_KEYS = ('sub', 'email', 'preferred_username')


class SsoError(Exception):
    """Base class for every expected SSO failure (see module docstring §6)."""


class SsoConfigurationError(SsoError):
    """Deployment config is unsafe or malformed (bad URL, bad role map...)."""


class SsoVerificationError(SsoError):
    """The SSO server was unreachable, timed out, or returned unusable data."""


class SsoIdentityError(SsoError):
    """Token invalid/expired, or its claims are missing / not permitted."""


class SsoAuthorizationError(SsoError):
    """Identity is verified but has no rights in this application (HTTP 403)."""


@dataclass(frozen=True)
class SsoConfig:
    """Immutable snapshot of all SSO settings.

    Built by :func:`load_config`, never by hand. ``role_map`` is wrapped in a
    ``MappingProxyType`` so a caller cannot accidentally mutate shared config.
    Every field is documented in module docstring section 4.
    """

    base_url: str = DEFAULT_SSO_BASE_URL
    app_origin: str = DEFAULT_APP_ORIGIN
    login_path: str = '/login'
    logout_path: str = '/logout'
    verify_path: str = '/verify-token'
    callback_path: str = DEFAULT_CALLBACK_PATH
    allowed_domains: tuple[str, ...] = ('topform.group',)
    denied_emails: tuple[str, ...] = ()
    role_map: Mapping[str, str] = field(default_factory=lambda: MappingProxyType({}))
    sync_roles: bool = False
    timeout: float = 5.0
    strict_whitelist: bool = True
    default_role: str = 'user'
    enabled: bool = True


def _csv(value: str) -> tuple[str, ...]:
    """Parse a comma-separated env value into lowercased, trimmed tokens."""
    return tuple(part.strip().lower() for part in value.split(',') if part.strip())


def _truthy(value: str) -> bool:
    """Accept the usual boolean spellings so ops configs are forgiving."""
    return value.strip().lower() in {'1', 'true', 'yes', 'on'}


def parse_role_map(raw: str) -> Mapping[str, str]:
    """Parse ``SSO_ROLE_MAP`` into an immutable email -> role mapping.

    Format: ``"alice@topform.group=admin,bob@topform.group=user"``.
    Emails are normalized (``strip().lower()``) so config entries match the
    normalized identity produced by :func:`extract_identity`. Unknown roles
    are rejected loudly rather than silently granting ``pending``.

    Raises:
        SsoConfigurationError: on a malformed pair or an invalid role.
    """
    parsed: dict[str, str] = {}
    for entry in raw.split(','):
        entry = entry.strip()
        if not entry:
            continue
        if '=' not in entry:
            raise SsoConfigurationError(
                f'SSO_ROLE_MAP entry "{entry}" must be "email=role"'
            )
        email, role = (part.strip().lower() for part in entry.split('=', 1))
        if not email:
            raise SsoConfigurationError(f'SSO_ROLE_MAP entry "{entry}" has an empty email')
        if role not in VALID_APP_ROLES:
            raise SsoConfigurationError(
                f'SSO_ROLE_MAP entry "{entry}" has invalid role "{role}"; '
                f'expected one of {sorted(VALID_APP_ROLES)}'
            )
        parsed[email] = role
    return MappingProxyType(parsed)


def load_config(env: Mapping[str, str] | None = None) -> SsoConfig:
    """Build a :class:`SsoConfig` from ``env`` (defaults to ``os.environ``).

    Taking the environment as a parameter (instead of reading globals at
    import time) keeps the settings unit-testable without monkeypatching
    ``os.environ``. All validation happens here so a bad deployment fails at
    startup rather than mid-login.

    Raises:
        SsoConfigurationError: insecure base URL, empty domain allowlist,
        or a malformed SSO_ROLE_MAP.
    """
    e = os.environ if env is None else env

    base_url = e.get('SSO_BASE_URL', DEFAULT_SSO_BASE_URL).rstrip('/')
    app_origin = e.get('SSO_APP_ORIGIN', DEFAULT_APP_ORIGIN).rstrip('/')
    _assert_safe_base_url(base_url)

    domains = _csv(e.get('SSO_ALLOWED_DOMAINS', 'topform.group'))
    if not domains:
        raise SsoConfigurationError('SSO_ALLOWED_DOMAINS must not be empty')

    default_role = e.get('SSO_DEFAULT_ROLE', 'user').strip().lower()
    if default_role not in VALID_APP_ROLES:
        default_role = 'user'

    # A bad timeout should degrade to a safe default, not crash the service.
    try:
        timeout = float(e.get('SSO_TIMEOUT', '5'))
    except (TypeError, ValueError):
        timeout = 5.0
    if timeout <= 0:
        timeout = 5.0

    return SsoConfig(
        base_url=base_url,
        app_origin=app_origin,
        callback_path=e.get('SSO_CALLBACK_PATH', DEFAULT_CALLBACK_PATH) or DEFAULT_CALLBACK_PATH,
        allowed_domains=domains,
        denied_emails=_csv(e.get('SSO_DENIED_EMAILS', '')),
        role_map=parse_role_map(e.get('SSO_ROLE_MAP', '')),
        sync_roles=_truthy(e.get('SSO_SYNC_ROLES', 'false')),
        timeout=timeout,
        strict_whitelist=_truthy(e.get('SSO_STRICT_WHITELIST', 'true')),
        default_role=default_role,
        enabled=_truthy(e.get('SSO_ENABLED', 'true')),
    )


def _assert_safe_base_url(base_url: str) -> None:
    """Enforce the spec's HTTPS rule.

    Non-localhost redirect URIs must be HTTPS; plain HTTP is permitted only
    for a genuine local test server so the suite can run offline.
    """
    parsed = urllib.parse.urlparse(base_url)
    host = (parsed.hostname or '').lower()
    if parsed.scheme == 'https':
        return
    if parsed.scheme == 'http' and host in {'localhost', '127.0.0.1', '::1'}:
        return
    raise SsoConfigurationError('SSO_BASE_URL must be https (or http on localhost for tests)')


# --------------------------------------------------------------------------- #
# URL construction
# --------------------------------------------------------------------------- #


def validate_return_url(return_url: str, config: SsoConfig) -> str:
    """Reject open redirects and scheme downgrades before initiating SSO.

    The SSO server delivers the signed JWT back to ``return_url``. If an
    attacker could influence it, the token would land on their host. We
    therefore require an exact match with ``SSO_APP_ORIGIN`` (scheme, host AND
    port). Plain HTTP is permitted only when ``SSO_APP_ORIGIN`` itself is
    explicitly configured with ``http://`` (e.g. localhost dev or internal LAN
    HTTP deployments); an HTTPS ``SSO_APP_ORIGIN`` never allows HTTP.

    Returns:
        The unchanged URL, so the function can be used inline.

    Raises:
        SsoConfigurationError: relative URL, wrong scheme, or wrong origin/port.
    """
    if not isinstance(return_url, str) or not return_url:
        raise SsoConfigurationError('return_url is required')

    parsed = urllib.parse.urlparse(return_url)
    expected = urllib.parse.urlparse(config.app_origin)
    host = (parsed.hostname or '').lower()
    expected_host = (expected.hostname or '').lower()

    if parsed.scheme not in {'https', 'http'} or not host:
        raise SsoConfigurationError('return_url must be an absolute http(s) URL')
    if parsed.scheme != expected.scheme:
        raise SsoConfigurationError('return_url scheme does not match SSO_APP_ORIGIN')
    if host != expected_host or parsed.port != expected.port:
        raise SsoConfigurationError('return_url origin does not match SSO_APP_ORIGIN')
    return return_url


def build_login_url(config: SsoConfig, return_url: str | None = None) -> str:
    """Build step-1 URL: ``SSO_BASE_URL/login?return_url=<our callback>``.

    When ``return_url`` is omitted it is derived purely from server config.
    Callers should leave it omitted -- accepting one from the browser is how
    open-redirect/token-theft bugs start. An explicitly supplied value is
    still validated, which keeps the helper safe for tests and future callers.
    """
    target = return_url or (config.app_origin.rstrip('/') + config.callback_path)
    validate_return_url(target, config)
    query = urllib.parse.urlencode({'return_url': target})
    return f"{config.base_url.rstrip('/')}{config.login_path}?{query}"


def build_logout_url(config: SsoConfig, return_url: str | None = None) -> str:
    """Build the Single-Logout hop.

    The router clears OUR cookie *before* issuing this redirect, so the SSO
    server only has to clear its own session and send the user home.
    """
    target = return_url or config.app_origin.rstrip('/')
    validate_return_url(target, config)
    query = urllib.parse.urlencode({'return_url': target})
    return f"{config.base_url.rstrip('/')}{config.logout_path}?{query}"


# --------------------------------------------------------------------------- #
# Token verification
# --------------------------------------------------------------------------- #

#: An injected HTTP transport: ``transport(url, payload, timeout) -> dict``.
#: Keeping this a plain callable (rather than hard-coding urllib/httpx) is what
#: makes the security-critical logic testable with zero network access.
Transport = Callable[[str, dict, float], Mapping[str, Any]]


def default_transport(url: str, payload: dict, timeout: float) -> Mapping[str, Any]:
    """Synchronous stdlib POST of a JSON body, returning parsed JSON.

    Chosen over httpx/requests so this module stays dependency-free (see
    invariant 3). The FastAPI router wraps it in ``asyncio.to_thread`` so the
    event loop is not blocked; a future deployment can inject an async HTTP
    client through :func:`verify_token` instead. Honours the standard
    ``HTTP_PROXY`` / ``HTTPS_PROXY`` environment variables automatically.
    """
    body = json.dumps(payload).encode('utf-8')
    request = urllib.request.Request(
        url,
        data=body,
        headers={'Content-Type': 'application/json', 'Accept': 'application/json'},
        method='POST',
    )
    with urllib.request.urlopen(request, timeout=timeout) as response:
        raw = response.read().decode('utf-8')
    return json.loads(raw)  # JSONDecodeError is a ValueError subclass


def verify_token(
    token: str,
    config: SsoConfig,
    transport: Transport | None = None,
) -> Mapping[str, Any]:
    """POST the SSO JWT to the central server's ``/verify-token`` endpoint.

    This is the ONLY place a token is trusted, and it is strictly
    server-to-server. Claim interpretation is deliberately left to
    :func:`extract_identity` so both halves can be tested independently.

    Args:
        token: The raw ``?token=`` value from the SSO callback.
        config: Active :class:`SsoConfig` (supplies base URL and timeout).
        transport: Optional injected HTTP callable; defaults to
            :func:`default_transport`. Tests pass a fake.

    Returns:
        The raw response mapping (e.g. ``{"valid": true, "claims": {...}}``).

    Raises:
        SsoVerificationError: empty token, timeout, network error, invalid
            JSON, or a non-object response. Mapped to HTTP 502 by the router.
    """
    if not isinstance(token, str) or not token.strip():
        raise SsoVerificationError('Missing SSO token')

    transport = transport or default_transport
    url = f"{config.base_url.rstrip('/')}{config.verify_path}"
    try:
        result = transport(url, {'token': token.strip()}, config.timeout)
    except (urllib.error.URLError, OSError, TimeoutError, ValueError) as exc:
        # ValueError also covers json.JSONDecodeError from default_transport.
        raise SsoVerificationError(f'SSO server unreachable or returned invalid JSON: {exc}') from exc
    except Exception as exc:  # an injected transport may raise anything
        raise SsoVerificationError(f'SSO verification failed: {exc}') from exc

    if not isinstance(result, Mapping):
        raise SsoVerificationError('SSO server returned a non-object response')
    return result


@dataclass(frozen=True)
class SsoIdentity:
    """A verified, normalized identity -- safe to use as an RBAC key.

    ``email`` is always ``strip().lower()``-ed and domain-allowlisted, so
    callers can compare it directly against config maps and DB rows without
    re-normalizing (a common source of case-sensitivity bugs).
    """

    email: str
    name: str
    oid: str
    claims: Mapping[str, Any]


def normalize_email(raw: str) -> str:
    """Normalize email with ``.strip().lower()`` before any local RBAC lookup.

    Microsoft UPNs may arrive with capitals (``Simon.Chan@topform.group``).
    Note the dot is preserved: ``Simon.Chan@`` -> ``simon.chan@``, NOT
    ``simonchan@``.
    """
    return raw.strip().lower()


def is_email_allowed(email: str, config: SsoConfig) -> bool:
    """Return True only for a well-formed address in an allowed domain.

    Guards against the v1.0 config trap: ``topform.com`` and
    ``topform.internal`` are NOT valid identity domains; real accounts are
    ``@topform.group``.
    """
    if email.count('@') != 1:
        return False
    local, domain = email.rsplit('@', 1)
    if not local or not domain:
        return False
    return domain.lower() in config.allowed_domains


def extract_identity(result: Mapping[str, Any], config: SsoConfig) -> SsoIdentity:
    """Validate a ``/verify-token`` response and extract the identity.

    Accepts the documented shape ``{"valid": true, "claims": {...}}`` and,
    defensively, a flat shape. It is NOT tolerant about the ``valid`` flag:
    only the boolean ``True`` passes, never a truthy string such as ``"true"``.

    Raises:
        SsoIdentityError: invalid/expired token, missing email claim, or an
            email outside ``SSO_ALLOWED_DOMAINS``.
    """
    if not isinstance(result, Mapping) or result.get('valid') is not True:
        reason = (
            result.get('error', 'invalid or expired SSO token')
            if isinstance(result, Mapping)
            else 'invalid'
        )
        raise SsoIdentityError(str(reason))

    claims = result.get('claims')
    if not isinstance(claims, Mapping):
        # Fall back to a flat response, but ONLY pull known claim keys -- never
        # promote arbitrary top-level fields into an identity.
        claims = {k: v for k, v in result.items() if k in {*_EMAIL_CLAIM_KEYS, 'name', 'oid'}}

    raw_email = next(
        (
            claims.get(key)
            or result.get(key)
            for key in _EMAIL_CLAIM_KEYS
            if claims.get(key) or result.get(key)
        ),
        '',
    )
    if not isinstance(raw_email, str) or not raw_email.strip():
        raise SsoIdentityError('SSO token is missing an email claim')

    email = normalize_email(raw_email)
    if not is_email_allowed(email, config):
        raise SsoIdentityError(f'Email domain not allowed: {email}')

    raw_name = claims.get('name') or result.get('name') or email.split('@')[0]
    name = str(raw_name).strip() or email.split('@')[0]
    oid = str(claims.get('oid') or result.get('oid') or '').strip()

    return SsoIdentity(email=email, name=name, oid=oid, claims=MappingProxyType(dict(claims)))


# --------------------------------------------------------------------------- #
# Local RBAC bridging (authentication stays at the SSO server)
# --------------------------------------------------------------------------- #


@runtime_checkable
class UserStore(Protocol):
    """Minimal async contract for the application's user table.

    Deliberately tiny so tests can use an in-memory fake and the router can
    adapt iBot's ``Users`` model without dragging SQLAlchemy into this module.
    ``set_role`` is only called when ``SSO_SYNC_ROLES=true``.
    """

    async def get_by_email(self, email: str) -> Any | None:
        """Return the local user for a normalized email, or None."""
        ...

    async def create(self, email: str, name: str, oid: str, role: str) -> Any:
        """Provision a new local user with the given native iBot role."""
        ...

    async def set_role(self, email: str, role: str) -> Any:
        """Persist a role change for an existing user (admin/user/pending)."""
        ...


def resolve_role(
    email: str,
    config: SsoConfig,
    roles: Mapping[str, str] | None = None,
) -> str:
    """Resolve the role for a *newly provisioned* user, by email.

    Precedence: explicit ``roles`` argument > ``config.role_map`` (i.e.
    ``SSO_ROLE_MAP``) > ``config.default_role``. Invalid values fall back to
    the default rather than raising, because this runs on the login hot path.

    Existing users normally keep their DB role instead of calling this; see
    :func:`authorize` and module docstring section 5.
    """
    mapped = (roles or {}).get(email, config.role_map.get(email, config.default_role))
    role = str(mapped).strip().lower()
    return role if role in VALID_APP_ROLES else config.default_role


async def authorize(
    identity: SsoIdentity,
    config: SsoConfig,
    store: UserStore,
    roles: Mapping[str, str] | None = None,
) -> Any:
    """Bridge a verified identity into the local user table and RBAC.

    Decision order (module docstring section 5):

    1. ``SSO_DENIED_EMAILS`` -> immediate 403, before any DB work. This is the
       local kill switch; it does not wait for the 8h SSO JWT to expire.
    2. Existing user -> keep the local DB role, unless ``SSO_SYNC_ROLES`` is
       on and the email appears in ``SSO_ROLE_MAP`` with a different role.
    3. Unknown user + ``SSO_STRICT_WHITELIST=true`` (Strategy A, default) ->
       403.
    4. Unknown user + JIT (Strategy B) -> create with :func:`resolve_role`.

    Args:
        identity: Verified, normalized identity from :func:`extract_identity`.
        config: Active SSO configuration.
        store: Adapter over iBot's user table.
        roles: Optional per-request role overrides; normally omitted and the
            role map from config is used.

    Returns:
        The local user object (existing, newly created, or role-synced).

    Raises:
        SsoAuthorizationError: account disabled locally or not provisioned.
    """
    if identity.email in config.denied_emails:
        raise SsoAuthorizationError('This account has been disabled in this application')

    merged_roles = {**config.role_map, **(roles or {})}
    user = await store.get_by_email(identity.email)

    if user is None:
        if config.strict_whitelist:
            raise SsoAuthorizationError(
                f'Account [{identity.email}] is not provisioned in this application'
            )
        role = resolve_role(identity.email, config, merged_roles)
        return await store.create(identity.email, identity.name, identity.oid, role)

    # Existing user: local DB role is authoritative by default.
    # SSO_SYNC_ROLES is opt-in so Admin -> Users edits are preserved.
    if config.sync_roles and identity.email in merged_roles:
        desired = resolve_role(identity.email, config, merged_roles)
        if getattr(user, 'role', None) != desired:
            user = await store.set_role(identity.email, desired) or user
    return user
