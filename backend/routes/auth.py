"""Public sign-in/sign-up endpoints and single-use approval links."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from services.auth_service import (
    authenticate_user,
    decide_signup,
    get_current_user,
    public_user,
    register_pending_user,
)

router = APIRouter(prefix="/auth", tags=["auth"])


class LoginRequest(BaseModel):
    username: str | None = Field(
        default=None,
        description="Username (for example `volk`) or email address.",
        examples=["volk"],
    )
    email: str | None = Field(
        default=None,
        description="Alternative to `username` for email-based sign-in.",
        examples=["belhaadam17@gmail.com"],
    )
    password: str = Field(..., min_length=1, description="Account password.")


class SignupRequest(BaseModel):
    full_name: str = Field(
        ..., min_length=2, max_length=80, description="Name shown to the administrator."
    )
    username: str = Field(
        ..., min_length=3, max_length=32, description="Preferred workspace username."
    )
    email: str = Field(..., min_length=5, max_length=254, description="Email address.")
    password: str = Field(..., min_length=8, max_length=128, description="Account password.")


@router.post("/signup", status_code=201, summary="Request workspace access")
async def signup(payload: SignupRequest) -> dict[str, Any]:
    """Create a pending account and email an approval link to the administrator."""
    return await register_pending_user(
        full_name=payload.full_name,
        username=payload.username,
        email=payload.email,
        password=payload.password,
    )


@router.post("/login", summary="Sign in with username or email")
async def login(payload: LoginRequest) -> dict[str, Any]:
    """Issue a signed bearer token for an active account."""
    identifier = payload.username or payload.email or ""
    return await authenticate_user(identifier, payload.password)


@router.get("/me", summary="Return the signed-in account")
async def current_user(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """Return the account associated with the current bearer token."""
    return public_user(user)


@router.post("/logout", summary="Clear the local session")
async def logout() -> dict[str, str]:
    """Sessions are stateless; clients discard the token locally."""
    return {"status": "signed_out"}


@router.get("/approve", summary="Approve a pending sign-up")
async def approve_signup(
    token: str = Query(..., description="Single-use token from the approval email."),
) -> dict[str, Any]:
    """Activate the pending account associated with a valid approval link."""
    user = await decide_signup(token, approve=True)
    return {
        "status": "approved",
        "message": "Account approved. The user can now sign in.",
        "user": user,
    }


@router.get("/reject", summary="Reject a pending sign-up")
async def reject_signup(
    token: str = Query(..., description="Single-use token from the approval email."),
) -> dict[str, Any]:
    """Reject the pending account associated with a valid approval link."""
    user = await decide_signup(token, approve=False)
    return {
        "status": "rejected",
        "message": "Account rejected.",
        "user": user,
    }
