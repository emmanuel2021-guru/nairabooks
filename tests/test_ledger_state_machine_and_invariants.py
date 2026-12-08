"""TDD tests for Slice 2: Journal Voucher Lifecycle State Machine & Domain Invariants.

Enforces:
- VoucherStatus state transitions:
    DRAFT -> POSTED (Valid if balanced & open period)
    DRAFT -> VOID (Valid terminal state for drafts)
    POSTED -> REVERSED (Valid via reversal voucher)
    Illegal transitions: POSTED -> DRAFT, REVERSED -> POSTED, VOID -> POSTED, POSTED -> VOID
- CreateDraftJournalVoucherUseCase, PostDraftJournalVoucherUseCase, VoidDraftJournalVoucherUseCase
- REST API BFF routes:
    /api/v1/ledger/vouchers/draft
    /api/v1/ledger/vouchers/{id}/post
    /api/v1/ledger/vouchers/{id}/void
"""

from __future__ import annotations

import json
from datetime import date
from decimal import Decimal
from typing import cast
from uuid import UUID, uuid4

import pytest

from nairabooks.api.app import LedgerApiApplication
from nairabooks.auth.adapters.in_memory import create_seeded_demo_auth_store
from nairabooks.ledger.adapters.in_memory import create_seeded_demo_store
from nairabooks.ledger.domain import (
    InvalidStateTransitionError,
    JournalLineInput,
    JournalVoucher,
    SegregationOfDutiesError,
    UnbalancedJournalError,
    VoucherStatus,
)


def _as_dict(value: object) -> dict[str, object]:
    assert isinstance(value, dict)
    return cast(dict[str, object], value)


def test_journal_voucher_lifecycle_state_machine() -> None:
    workspace_id = uuid4()
    period_id = uuid4()
    actor_id = uuid4()
    acct1 = uuid4()
    acct2 = uuid4()

    # 1. Create a DRAFT voucher with 2 lines but unbalanced
    draft = JournalVoucher.create_draft(
        workspace_id=workspace_id,
        fiscal_period_id=period_id,
        voucher_number="JV-2026-DRAFT-001",
        posting_date=date(2026, 4, 15),
        reference="April Draft Salaries",
        source_module="GENERAL_LEDGER",
        lines=(
            (
                acct1,
                "1010",
                "Zenith Bank",
                JournalLineInput(
                    account_id=acct1,
                    debit_amount="50000.00",
                    credit_amount="0.00",
                ),
            ),
            (
                acct2,
                "5010",
                "Operating Expenses",
                JournalLineInput(
                    account_id=acct2,
                    debit_amount="0.00",
                    credit_amount="20000.00",
                ),
            ),
        ),
        created_by_user_id=actor_id,
    )
    assert draft.status is VoucherStatus.DRAFT
    assert draft.total_debit_ngn == Decimal("50000.00")
    assert draft.total_credit_ngn == Decimal("20000.00")

    # 2. Cannot post an unbalanced draft voucher -> UnbalancedJournalError
    with pytest.raises(UnbalancedJournalError):
        draft.post_draft(approved_by_user_id=actor_id)

    # 3. Add credit line to balance the draft voucher and post it
    balanced_draft = JournalVoucher.create_draft(
        workspace_id=workspace_id,
        fiscal_period_id=period_id,
        voucher_number="JV-2026-DRAFT-002",
        posting_date=date(2026, 4, 15),
        reference="Balanced Salaries",
        source_module="GENERAL_LEDGER",
        lines=(
            (
                acct1,
                "1010",
                "Zenith Bank",
                JournalLineInput(
                    account_id=acct1,
                    debit_amount="50000.00",
                    credit_amount="0.00",
                ),
            ),
            (
                acct2,
                "5010",
                "Operating Expenses",
                JournalLineInput(
                    account_id=acct2,
                    debit_amount="0.00",
                    credit_amount="50000.00",
                ),
            ),
        ),
        created_by_user_id=actor_id,
    )

    approver_id = uuid4()
    # 3b. Self-approval violates Segregation of Duties
    with pytest.raises(SegregationOfDutiesError):
        balanced_draft.post_draft(approved_by_user_id=actor_id)

    posted = balanced_draft.post_draft(approved_by_user_id=approver_id)
    assert posted.status is VoucherStatus.POSTED
    assert posted.approved_by_user_id == approver_id

    # 4. Cannot void or re-draft a posted voucher -> InvalidStateTransitionError
    with pytest.raises(InvalidStateTransitionError, match="POSTED.*VOID|cannot be voided"):
        posted.void_draft()

    # 5. Reverse the posted voucher
    reversal = posted.build_reversal(
        fiscal_period_id=period_id,
        idempotency_key=uuid4(),
        voucher_number="JV-2026-REV-001",
        reversal_date=date(2026, 4, 16),
        reason="Correction of salary posting",
        actor_user_id=actor_id,
    )
    updated_posted = posted.mark_reversed(reversal.id)
    assert updated_posted.status is VoucherStatus.REVERSED
    assert reversal.status is VoucherStatus.POSTED

    # 6. Cannot post or void a reversed voucher
    with pytest.raises(InvalidStateTransitionError):
        updated_posted.post_draft(approved_by_user_id=actor_id)


def test_void_draft_voucher_terminal_state() -> None:
    workspace_id = uuid4()
    period_id = uuid4()
    actor_id = uuid4()
    acct1 = uuid4()

    draft = JournalVoucher.create_draft(
        workspace_id=workspace_id,
        fiscal_period_id=period_id,
        voucher_number="JV-2026-VOID-001",
        posting_date=date(2026, 4, 15),
        reference="Draft to Void",
        source_module="GENERAL_LEDGER",
        lines=(
            (
                acct1,
                "1010",
                "Bank",
                JournalLineInput(account_id=acct1, debit_amount="100.00"),
            ),
        ),
        created_by_user_id=actor_id,
    )

    voided = draft.void_draft()
    assert voided.status is VoucherStatus.VOID

    # Voided voucher is terminal -> cannot post or reverse
    with pytest.raises(InvalidStateTransitionError):
        voided.post_draft(approved_by_user_id=actor_id)


def test_draft_use_cases_and_api_endpoints() -> None:
    workspace_id = UUID("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaa0001")
    actor_id = UUID("11111111-1111-4111-8111-111111110001")
    ledger_store = create_seeded_demo_store(workspace_id=workspace_id, actor_user_id=actor_id)
    auth_store, seeded_auth = create_seeded_demo_auth_store(
        primary_workspace_id=workspace_id,
        owner_user_id=actor_id,
    )
    app = LedgerApiApplication(
        store=ledger_store,
        auth_store=auth_store,
        require_auth=True,
    )

    # Login as owner
    _, login_body = app.handle_request(
        method="POST",
        path="/api/v1/auth/login",
        headers={"Content-Type": "application/json"},
        body=json.dumps(
            {
                "email": "owner@lagostrading.ng",
                "password": "NairaBooks#2026",
            }
        ).encode("utf-8"),
    )
    token = str(login_body["accessToken"])
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }

    # 1. POST /api/v1/ledger/vouchers/draft
    draft_payload = json.dumps(
        {
            "postingDate": "2026-04-15",
            "reference": "Draft Operational Expense",
            "sourceModule": "GENERAL_LEDGER",
            "lines": [
                {
                    "accountId": "11111111-1111-4111-8111-111111110101",
                    "debitAmount": "25000.00",
                    "creditAmount": "0.00",
                },
                {
                    "accountId": "11111111-1111-4111-8111-111111110501",
                    "debitAmount": "0.00",
                    "creditAmount": "25000.00",
                },
            ],
        }
    ).encode("utf-8")

    status, draft_res = app.handle_request(
        method="POST",
        path="/api/v1/ledger/vouchers/draft",
        headers=headers,
        body=draft_payload,
    )
    assert status == 201
    assert draft_res["status"] == "DRAFT"
    voucher_id = str(draft_res["id"])

    # 2. POST /api/v1/ledger/vouchers/{id}/post
    post_status, post_res = app.handle_request(
        method="POST",
        path=f"/api/v1/ledger/vouchers/{voucher_id}/post",
        headers=headers,
        body=b"{}",
    )
    assert post_status == 200
    assert post_res["status"] == "POSTED"

    # 3. Attempting to void the now-posted voucher returns 422 Unprocessable Entity
    void_status, void_err = app.handle_request(
        method="POST",
        path=f"/api/v1/ledger/vouchers/{voucher_id}/void",
        headers=headers,
        body=b"{}",
    )
    assert void_status == 422
    assert void_err["code"] == "INVALID_STATE_TRANSITION"
