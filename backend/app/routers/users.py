"""Administrator user management routes."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import record_operation_log
from app.core.database import get_db
from app.core.security import get_admin_user, get_verified_user
from app.models.auth import User
from app.models.base import epoch_now
from app.routers.auth import build_user_profile
from app.schemas.auth import AdminUserUpdateRequest, UserProfileResponse

router = APIRouter()


@router.get("/directory")
async def list_user_directory(
    q: str = Query(default="", max_length=120),
    _user: User = Depends(get_verified_user),
    db: AsyncSession = Depends(get_db),
):
    """Lightweight read-only user directory for resource sharing & access-control pickers."""
    stmt = select(User).where(User.is_active.is_(True), User.role != "pending")
    if q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(User.name.ilike(like), User.email.ilike(like)))
    rows = (await db.execute(stmt.order_by(User.name.asc()).limit(100))).scalars().all()
    return [
        {
            "id": u.id,
            "name": u.name,
            "email": u.email,
            "role": u.role,
            "profile_image_url": u.profile_image_url,
        }
        for u in rows
    ]


@router.get("/", response_model=list[UserProfileResponse])
async def list_users(
    q: str = Query(default="", max_length=120),
    role: str | None = Query(default=None),
    skip: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=200),
    _admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    stmt = select(User)
    if q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(User.name.ilike(like), User.email.ilike(like)))
    if role:
        stmt = stmt.where(User.role == role)
    stmt = stmt.order_by(User.created_at.desc()).offset(skip).limit(limit)
    rows = (await db.execute(stmt)).scalars().all()
    return [await build_user_profile(db, u) for u in rows]


@router.patch("/{user_id}", response_model=UserProfileResponse)
async def update_user(
    user_id: str,
    body: AdminUserUpdateRequest,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    target = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    if target.id == admin.id and body.role and body.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Administrators cannot demote their own account.",
        )

    changes: dict = {}
    if body.name is not None:
        target.name = body.name.strip()
        changes["name"] = target.name
    if body.role is not None:
        target.role = body.role
        changes["role"] = target.role
    if body.is_active is not None:
        if target.id == admin.id and not body.is_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Administrators cannot disable their own account.",
            )
        target.is_active = body.is_active
        changes["is_active"] = target.is_active

    target.updated_at = epoch_now()
    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="admin",
        module="users",
        action="users.update",
        summary=f"Updated user {target.email}",
        target_type="user",
        target_id=target.id,
        detail=changes,
    )
    await db.commit()
    return await build_user_profile(db, target)


@router.delete("/{user_id}")
async def delete_user(
    user_id: str,
    request: Request,
    admin: User = Depends(get_admin_user),
    db: AsyncSession = Depends(get_db),
):
    if user_id == admin.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Administrators cannot delete their own account.",
        )
    target = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    admin_count = (
        await db.execute(select(func.count(User.id)).where(User.role == "admin"))
    ).scalar_one() or 0
    if target.role == "admin" and admin_count <= 1:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot delete the last remaining administrator.",
        )

    email = target.email
    await db.delete(target)
    await record_operation_log(
        db,
        request=request,
        user_id=admin.id,
        user_email=admin.email,
        category="admin",
        module="users",
        action="users.delete",
        summary=f"Deleted user {email}",
        target_type="user",
        target_id=user_id,
    )
    await db.commit()
    return {"status": "ok"}
