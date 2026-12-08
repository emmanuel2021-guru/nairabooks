"""TDD Red Phase Suite for Slice 3: Dynamic Tenant Scoping and Zero-State Isolation.

Verifies:
1. Newly registered organization initializes with clean zero-state KPI summary (₦0.00 bank,
   ₦0.00 receivables, ₦0.00 payables, 0 vouchers, is_zero_state=True).
2. Zero data bleed: Existing demo workspace data (Lagos Trading) never leaks to new tenants.
3. Transaction posting dynamically updates the active workspace's KPI metrics without
   altering other workspaces.
4. Cross-tenant isolation invariant (SEC-REQ-01) rejects tenant spoofing attempts.
"""

from __future__ import annotations

import json
from typing import cast
from uuid import UUID, uuid4

import pytest

from nairabooks.api.app import LedgerApiApplication
from nairabooks.auth.adapters.in_memory import create_seeded_demo_auth_store
from nairabooks.auth.domain import TokenService
from nairabooks.ledger.adapters.in_memory import create_seeded_demo_store


def _as_dict(value: object) -> dict[str, object]:
    assert isinstance(value, dict)
    return cast(dict[str, object], value)


@pytest.fixture
def clean_app() -> LedgerApiApplication:
    demo_ws_id = UUID("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0001")
    demo_user_id = UUID("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbb0001")

    auth_store, _ = create_seeded_demo_auth_store(
        primary_workspace_id=demo_ws_id,
    )
    ledger_store = create_seeded_demo_store(
        workspace_id=demo_ws_id,
        actor_user_id=demo_user_id,
    )
    tokens = TokenService(secret="test-secret-key-32-bytes-long-abc123")

    return LedgerApiApplication(
        store=ledger_store,
        auth_store=auth_store,
        token_service=tokens,
        require_auth=True,
    )


def test_new_workspace_initializes_with_clean_zero_state(clean_app: LedgerApiApplication) -> None:
    """A newly registered organization must have strictly zero balances and zero vouchers."""
    # 1. Register new organization
    reg_status, reg_headers, reg_body = clean_app.handle_request_with_headers(
        method="POST",
        path="/api/v1/auth/register",
        headers={"Content-Type": "application/json"},
        body=json.dumps(
            {
                "email": "bassey@calabar-logistics.com",
                "password": "Password123!@#Enterprise",
                "companyName": "Calabar Logistics Ltd",
                "fullName": "Bassey Okon",
            }
        ).encode("utf-8"),
    )
    assert reg_status == 201
    user_info = _as_dict(reg_body["user"])
    assert user_info["email"] == "bassey@calabar-logistics.com"
    ws_info = _as_dict(reg_body["workspace"])
    new_ws_id = UUID(str(ws_info["id"]))

    access_token = str(reg_body["accessToken"])
    auth_headers = {
        "Authorization": f"Bearer {access_token}",
        "Content-Type": "application/json",
    }

    # 2. Query KPI Summary: Must return 200 with zero balances
    kpi_status, _, kpi_body = clean_app.handle_request_with_headers(
        method="GET",
        path="/api/v1/ledger/kpi-summary",
        headers=auth_headers,
    )
    assert kpi_status == 200, f"Expected 200, got {kpi_status}: {kpi_body}"
    assert kpi_body["workspaceId"] == str(new_ws_id)
    assert kpi_body["bankBalanceNgn"] in ("0.00", "0")
    assert kpi_body["receivablesNgn"] in ("0.00", "0")
    assert kpi_body["payablesNgn"] in ("0.00", "0")
    assert kpi_body["netIncomeNgn"] in ("0.00", "0")
    assert kpi_body["voucherCount"] == 0
    assert int(str(kpi_body["accountCount"])) >= 6
    assert kpi_body["isZeroState"] is True

    # 3. Query Vouchers: Must have zero vouchers (no bleed from demo company)
    vouchers_status, _, vouchers_body = clean_app.handle_request_with_headers(
        method="GET",
        path="/api/v1/ledger/vouchers",
        headers=auth_headers,
    )
    assert vouchers_status == 200
    edges = cast(list[object], vouchers_body.get("edges", []))
    assert len(edges) == 0


def test_posting_voucher_updates_kpi_summary_dynamically(clean_app: LedgerApiApplication) -> None:
    """Posting a balanced voucher updates active workspace KPI and keeps other workspaces zero."""
    # 1. Register Workspace A (Calabar)
    _, _, a_body = clean_app.handle_request_with_headers(
        method="POST",
        path="/api/v1/auth/register",
        headers={"Content-Type": "application/json"},
        body=json.dumps(
            {
                "email": "founder@calabar.ng",
                "password": "Password123!@#Enterprise",
                "companyName": "Calabar Haulage Ltd",
                "fullName": "Bassey Okon",
            }
        ).encode("utf-8"),
    )
    a_headers = {"Authorization": f"Bearer {a_body['accessToken']}"}
    a_ws_id = UUID(str(_as_dict(a_body["workspace"])["id"]))
    assert a_ws_id is not None

    # 2. Get accounts for Workspace A
    accts_status, _, accts_body = clean_app.handle_request_with_headers(
        method="GET",
        path="/api/v1/ledger/accounts",
        headers=a_headers,
    )
    assert accts_status == 200
    accounts = cast(list[dict[str, object]], accts_body["items"])
    cash_acct = next(a for a in accounts if a["code"] == "1010")
    rev_acct = next(a for a in accounts if a["code"] == "4010")

    # 3. Post a balanced voucher: Debit Cash ₦1,500,000, Credit Revenue ₦1,500,000
    post_status, _, post_body = clean_app.handle_request_with_headers(
        method="POST",
        path="/api/v1/ledger/vouchers",
        headers={**a_headers, "Content-Type": "application/json"},
        body=json.dumps(
            {
                "idempotencyKey": str(uuid4()),
                "postingDate": "2026-10-15",
                "reference": "DEP-001",
                "sourceModule": "MANUAL",
                "lines": [
                    {
                        "accountId": str(cash_acct["id"]),
                        "currency": "NGN",
                        "exchangeRateToNgn": "1.000000",
                        "debitAmount": "1500000.00",
                        "creditAmount": "0.00",
                    },
                    {
                        "accountId": str(rev_acct["id"]),
                        "currency": "NGN",
                        "exchangeRateToNgn": "1.000000",
                        "debitAmount": "0.00",
                        "creditAmount": "1500000.00",
                    },
                ],
            }
        ).encode("utf-8"),
    )
    assert post_status == 201

    # 4. Check KPI summary for Workspace A: Should reflect ₦1,500,000 and 1 voucher
    kpi_status, _, kpi_body = clean_app.handle_request_with_headers(
        method="GET",
        path="/api/v1/ledger/kpi-summary",
        headers=a_headers,
    )
    assert kpi_status == 200
    assert kpi_body["bankBalanceNgn"] in ("1500000.00", "1,500,000.00")
    assert kpi_body["netIncomeNgn"] in ("1500000.00", "1,500,000.00")
    assert kpi_body["voucherCount"] == 1
    assert kpi_body["isZeroState"] is False

    # 5. Register Workspace B (Enugu) and verify it is completely unaffected
    _, _, b_body = clean_app.handle_request_with_headers(
        method="POST",
        path="/api/v1/auth/register",
        headers={"Content-Type": "application/json"},
        body=json.dumps(
            {
                "email": "director@enugu-pharma.ng",
                "password": "Password123!@#Enterprise",
                "companyName": "Enugu Pharma Ltd",
                "fullName": "Chinedu Eze",
            }
        ).encode("utf-8"),
    )
    b_headers = {"Authorization": f"Bearer {b_body['accessToken']}"}

    b_kpi_status, _, b_kpi_body = clean_app.handle_request_with_headers(
        method="GET",
        path="/api/v1/ledger/kpi-summary",
        headers=b_headers,
    )
    assert b_kpi_status == 200
    assert b_kpi_body["bankBalanceNgn"] in ("0.00", "0")
    assert b_kpi_body["voucherCount"] == 0
    assert b_kpi_body["isZeroState"] is True


def test_cross_tenant_header_override_rejected(clean_app: LedgerApiApplication) -> None:
    """Attempting to access another workspace by tampering with X-Workspace-Id must be rejected."""
    # 1. Register Workspace A
    _, _, a_body = clean_app.handle_request_with_headers(
        method="POST",
        path="/api/v1/auth/register",
        headers={"Content-Type": "application/json"},
        body=json.dumps(
            {
                "email": "user.a@corp.ng",
                "password": "Password123!@#Enterprise",
                "companyName": "Corp Alpha Ltd",
                "fullName": "Alpha User",
            }
        ).encode("utf-8"),
    )
    a_token = str(a_body["accessToken"])

    # 2. Tampering: pass Workspace B's UUID in X-Workspace-Id
    foreign_ws = uuid4()
    tamper_status, _, tamper_body = clean_app.handle_request_with_headers(
        method="GET",
        path="/api/v1/ledger/kpi-summary",
        headers={
            "Authorization": f"Bearer {a_token}",
            "X-Workspace-Id": str(foreign_ws),
        },
    )
    assert tamper_status == 403
    assert tamper_body.get("__typename") == "CrossTenantAccessError" or tamper_body.get("code") in (
        "CROSS_TENANT_ACCESS",
        "CrossTenantAccessError",
    )

