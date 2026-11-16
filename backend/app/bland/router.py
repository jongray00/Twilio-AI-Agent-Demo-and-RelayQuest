from fastapi import APIRouter, Depends

from app.bland import (  # noqa: F401  (models registers the table)
    admin,
    interactive,
    models,
    tools,
    web,
    webhook,
)
from app.bland.ops import ops_router
from app.routers.admin import require_admin

router = APIRouter(prefix="/bland", tags=["bland"])
router.include_router(tools.router)
router.include_router(webhook.router)
router.include_router(ops_router)
router.include_router(interactive.router)
router.include_router(web.router)

admin_router = APIRouter(
    prefix="/admin/bland", tags=["bland-admin"], dependencies=[Depends(require_admin)]
)
admin_router.include_router(admin.router)


@router.get("/health")
def health():
    return {"ok": True, "module": "bland"}


@admin_router.get("/health")
def admin_health():
    return {"ok": True, "module": "bland", "admin": True}
