"""TDD tests for Slice 1: User/Workspace Registration, Multi-Tenant Foundations & API contracts.

Enforces:
- RegisterWorkspaceUseCase (founder registration, org creation, default COA and tax setup)
- Duplicate email / invalid password guardrails
- REST API endpoint for POST /api/v1/auth/register and /api/auth/register
- Multi-tenant isolation boundary between newly registered workspaces
"""

from __future__ import annotations

import json
from typing import cast

import pytest

from nairabooks.api.app import LedgerApiApplication
from nairabooks.audit.adapters.in_memory import InMemoryAuditStore
from nairabooks.auth.adapters.in_memory import InMemoryAuthStore
from nairabooks.auth.application import (
    RegisterWorkspaceCommand,
    RegisterWorkspaceUseCase,
)
from nairabooks.auth.domain import ActorRole, TokenService
from nairabooks.ledger.adapters.in_memory import InMemoryLedgerStore
from nairabooks.ledger.domain import ValidationError


def _as_dict(value: object) -> dict[str, object]:
    assert isinstance(value, dict)
    return cast(dict[str, object], value)


def test_register_workspace_use_case_success() -> None:
    auth_store = InMemoryAuthStore()
    ledger_store = InMemoryLedgerStore()
    tokens = TokenService(secret="test-secret-key-32-bytes-long-abc123")
    register_uc = RegisterWorkspaceUseCase(
        auth_store=auth_store,
        ledger_store=ledger_store,
        token_service=tokens,
    )

    result = register_uc.execute(
        RegisterWorkspaceCommand(
            email="founder@lagosbooks.ng",
            password="SecurePass#2026",
            company_name="Lagos Tech Ventures Ltd",
            full_name="Babatunde Adeleke",
        )
    )

    assert result.context.email == "founder@lagosbooks.ng"
    assert result.context.full_name == "Babatunde Adeleke"
    assert result.context.role is ActorRole.OWNER_MANAGING_DIRECTOR
    assert result.workspace.name == "Lagos Tech Ventures Ltd"
    assert "lagos-tech-ventures-ltd" in result.workspace.slug
    assert result.access_token is not None
    assert result.refresh_token is not None

    # Check store persistence
    user = auth_store.find_user_by_email("founder@lagosbooks.ng")
    assert user is not None
    assert user.is_active is True
    assert auth_store.find_workspace(result.workspace.id) is not None
    member = auth_store.find_member(result.workspace.id, user.id)
    assert member is not None
    assert member.role is ActorRole.OWNER_MANAGING_DIRECTOR

    # Ensure default chart of accounts is seeded for the new workspace
    accounts = ledger_store.list_accounts(result.workspace.id)
    assert len(accounts) >= 5


def test_register_workspace_validation_and_duplicate_rejection() -> None:
    auth_store = InMemoryAuthStore()
    ledger_store = InMemoryLedgerStore()
    tokens = TokenService(secret="test-secret-key-32-bytes-long-abc123")
    register_uc = RegisterWorkspaceUseCase(
        auth_store=auth_store,
        ledger_store=ledger_store,
        token_service=tokens,
    )

    # Empty company name rejected
    with pytest.raises(ValidationError, match="Company name"):
        register_uc.execute(
            RegisterWorkspaceCommand(
                email="test@lagosbooks.ng",
                password="SecurePass#2026",
                company_name="   ",
            )
        )

    # Invalid email rejected
    with pytest.raises(ValidationError, match="email"):
        register_uc.execute(
            RegisterWorkspaceCommand(
                email="not-an-email",
                password="SecurePass#2026",
                company_name="Test Enterprise",
            )
        )

    # Weak password rejected (must pass password strength validation)
    with pytest.raises(ValidationError, match="12"):
        register_uc.execute(
            RegisterWorkspaceCommand(
                email="founder@lagosbooks.ng",
                password="weak",
                company_name="Test Enterprise",
            )
        )

    # Successful first registration
    register_uc.execute(
        RegisterWorkspaceCommand(
            email="founder@lagosbooks.ng",
            password="SecurePass#2026",
            company_name="Test Enterprise",
        )
    )

    # Duplicate registration with same email rejected
    with pytest.raises(ValidationError, match="already registered"):
        register_uc.execute(
            RegisterWorkspaceCommand(
                email="founder@lagosbooks.ng",
                password="SecurePass#2026",
                company_name="Another Company",
            )
        )


def test_register_workspace_api_endpoint() -> None:
    auth_store = InMemoryAuthStore()
    ledger_store = InMemoryLedgerStore()
    audit_store = InMemoryAuditStore()
    tokens = TokenService(secret="test-secret-key-32-bytes-long-abc123")
    app = LedgerApiApplication(
        store=ledger_store,
        auth_store=auth_store,
        audit_store=audit_store,
        token_service=tokens,
        require_auth=True,
    )

    reg_payload = json.dumps(
        {
            "email": "owner@kanobooks.ng",
            "password": "KanoSecure#2026",
            "companyName": "Kano Agro Trading",
            "fullName": "Amina Kano",
        }
    ).encode("utf-8")

    # Both /api/v1/auth/register and /api/auth/register must succeed with 201
    status, headers, body = app.handle_request_with_headers(
        method="POST",
        path="/api/v1/auth/register",
        headers={"Content-Type": "application/json"},
        body=reg_payload,
    )
    assert status == 201
    user_data = _as_dict(body["user"])
    ws_data = _as_dict(body["workspace"])
    assert user_data["email"] == "owner@kanobooks.ng"
    assert body["role"] == "OWNER_MANAGING_DIRECTOR"
    assert ws_data["name"] == "Kano Agro Trading"
    assert "accessToken" in body
    assert any(h[0].lower() == "set-cookie" for h in headers)

    # Test unprefixed route /api/auth/register
    reg_payload_2 = json.dumps(
        {
            "email": "owner2@kanobooks.ng",
            "password": "KanoSecure#2026",
            "companyName": "Abuja Logix",
            "fullName": "Ibrahim Abuja",
        }
    ).encode("utf-8")
    status_2, _, body_2 = app.handle_request_with_headers(
        method="POST",
        path="/api/auth/register",
        headers={"Content-Type": "application/json"},
        body=reg_payload_2,
    )
    assert status_2 == 201
    user_data_2 = _as_dict(body_2["user"])
    ws_data_2 = _as_dict(body_2["workspace"])
    assert user_data_2["email"] == "owner2@kanobooks.ng"
    assert ws_data_2["name"] == "Abuja Logix"


def test_tenant_isolation_boundary_enforcement() -> None:
    auth_store = InMemoryAuthStore()
    ledger_store = InMemoryLedgerStore()
    tokens = TokenService(secret="test-secret-key-32-bytes-long-abc123")
    app = LedgerApiApplication(
        store=ledger_store,
        auth_store=auth_store,
        token_service=tokens,
        require_auth=True,
    )

    # Register Tenant A
    _, _, body_a = app.handle_request_with_headers(
        method="POST",
        path="/api/v1/auth/register",
        headers={"Content-Type": "application/json"},
        body=json.dumps(
            {
                "email": "tenantA@books.ng",
                "password": "PassTenantA#2026",
                "companyName": "Company A",
            }
        ).encode("utf-8"),
    )
    token_a = str(body_a["accessToken"])

    # Register Tenant B
    _, _, body_b = app.handle_request_with_headers(
        method="POST",
        path="/api/v1/auth/register",
        headers={"Content-Type": "application/json"},
        body=json.dumps(
            {
                "email": "tenantB@books.ng",
                "password": "PassTenantB#2026",
                "companyName": "Company B",
            }
        ).encode("utf-8"),
    )
    ws_b = _as_dict(body_b["workspace"])
    workspace_b_id = str(ws_b["id"])

    # Tenant A attempts to read Tenant B's accounts by spoofing X-Workspace-Id
    status, res = app.handle_request(
        method="GET",
        path="/api/v1/ledger/accounts",
        headers={
            "Authorization": f"Bearer {token_a}",
            "X-Workspace-Id": workspace_b_id,
        },
        body=b"",
    )
    assert status == 403
    assert res["__typename"] == "CrossTenantAccessError"
