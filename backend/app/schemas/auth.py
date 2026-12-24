"""Pydantic v2 schemas for authentication, users, groups, terms, and audit logs."""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _validate_email(v: str) -> str:
    val = v.strip().lower()
    if not _EMAIL_RE.match(val):
        raise ValueError("Invalid email address")
    return val


class SignInRequest(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=1, max_length=256)

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        return _validate_email(v)


class SignUpRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=6, max_length=256)

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        return _validate_email(v)


class UserProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    email: str
    name: str
    role: str
    is_active: bool
    auth_source: str
    profile_image_url: str | None = None
    settings: dict[str, Any] = Field(default_factory=dict)
    info: dict[str, Any] = Field(default_factory=dict)
    has_api_key: bool = False
    mfa_enabled: bool = False
    terms_accepted_version: str | None = None
    terms_accepted_at: int | None = None
    last_active_at: int
    created_at: int
    permissions: dict[str, Any] = Field(default_factory=dict)


class AuthResponse(BaseModel):
    token: str | None = None
    token_type: str = "Bearer"
    mfa_required: bool = False
    mfa_token: str | None = None
    user: UserProfileResponse | None = None


class UpdateProfileRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    profile_image_url: str | None = None
    settings: dict[str, Any] | None = None
    info: dict[str, Any] | None = None


class UpdatePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1)
    new_password: str = Field(min_length=6, max_length=256)


class MfaSetupResponse(BaseModel):
    secret: str
    otpauth_uri: str
    qr_data_url: str


class MfaCodeRequest(BaseModel):
    code: str = Field(min_length=6, max_length=10)


class MfaChallengeVerifyRequest(BaseModel):
    mfa_token: str
    code: str = Field(min_length=6, max_length=10)


class SessionItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    auth_method: str
    ip_address: str | None = None
    user_agent: str | None = None
    is_revoked: bool
    is_current: bool = False
    expires_at: int
    created_at: int
    last_used_at: int


class AdminUserCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=6, max_length=256)
    role: Literal["admin", "user", "pending"] = "user"

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str) -> str:
        return _validate_email(v)


class AdminUserUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    email: str | None = Field(default=None, min_length=3, max_length=255)
    password: str | None = Field(default=None, min_length=6, max_length=256)
    role: Literal["admin", "user", "pending"] | None = None
    is_active: bool | None = None

    @field_validator("email")
    @classmethod
    def check_email(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return _validate_email(v)


class GroupCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    description: str = ""
    parent_group_id: str | None = None
    permissions: dict[str, Any] = Field(default_factory=dict)


class GroupUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=128)
    description: str | None = None
    parent_group_id: str | None = None
    permissions: dict[str, Any] | None = None


class GroupMembersUpdateRequest(BaseModel):
    user_ids: list[str]


class GroupResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    description: str
    parent_group_id: str | None = None
    permissions: dict[str, Any] = Field(default_factory=dict)
    member_ids: list[str] = Field(default_factory=list)
    created_at: int
    updated_at: int


class AiTermsPayload(BaseModel):
    enabled: bool = False
    version: str = "1.0"
    title_zh: str = "iBot 企业人工智能使用须知"
    title_en: str = "iBot Enterprise AI Usage Terms"
    content_zh: str = ""
    content_en: str = ""
    updated_at: int | None = None
    bump_version: bool = False


class AiTermsEnabledRequest(BaseModel):
    enabled: bool


class LoginLogItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    user_id: str | None = None
    email: str | None = None
    auth_method: str
    status: str
    reason: str | None = None
    ip_address: str | None = None
    user_agent: str | None = None
    created_at: int


class OperationLogItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    user_id: str | None = None
    user_email: str | None = None
    category: str
    module: str
    action: str
    summary: str
    target_type: str | None = None
    target_id: str | None = None
    status: str
    status_code: int
    ip_address: str | None = None
    detail: dict[str, Any] = Field(default_factory=dict)
    created_at: int
