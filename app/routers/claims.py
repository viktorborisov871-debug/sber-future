
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import InsuranceClaim, InsurancePolicy
from app.schemas import (
    ClaimCreate,
    ClaimDecisionUpdate,
    ClaimResponse,
)


router = APIRouter(
    prefix="/api/claims",
    tags=["Insurance Claims"],
)


@router.post(
    "/",
    response_model=ClaimResponse,
    status_code=201,
)
def create_claim(
    data: ClaimCreate,
    db: Session = Depends(get_db),
):
    policy = db.query(InsurancePolicy).filter(
        InsurancePolicy.id == data.policy_id
    ).first()

    if policy is None:
        raise HTTPException(
            status_code=404,
            detail="Policy not found",
        )

    if policy.status != "active":
        raise HTTPException(
            status_code=400,
            detail="Policy is not active",
        )

    claim = InsuranceClaim(
        policy_id=data.policy_id,
        event_description=data.event_description,
        requested_amount=data.requested_amount,
        decision="pending",
    )

    db.add(claim)
    db.commit()
    db.refresh(claim)

    return claim


@router.get(
    "/{claim_id}",
    response_model=ClaimResponse,
)
def get_claim(
    claim_id: int,
    db: Session = Depends(get_db),
):
    claim = db.query(InsuranceClaim).filter(
        InsuranceClaim.id == claim_id
    ).first()

    if claim is None:
        raise HTTPException(
            status_code=404,
            detail="Claim not found",
        )

    return claim


@router.patch(
    "/{claim_id}/decision",
    response_model=ClaimResponse,
)
def update_claim_decision(
    claim_id: int,
    data: ClaimDecisionUpdate,
    db: Session = Depends(get_db),
):
    claim = db.query(InsuranceClaim).filter(
        InsuranceClaim.id == claim_id
    ).first()

    if claim is None:
        raise HTTPException(
            status_code=404,
            detail="Claim not found",
        )

    if claim.decision != "pending":
        raise HTTPException(
            status_code=409,
            detail="Claim has already been processed",
        )

    if data.decision == "approved":
        if data.payout_amount is None:
            raise HTTPException(
                status_code=422,
                detail="Payout amount is required for approval",
            )

        if data.payout_amount > claim.requested_amount:
            raise HTTPException(
                status_code=422,
                detail="Payout cannot exceed requested amount",
            )

        policy = db.query(InsurancePolicy).filter(
            InsurancePolicy.id == claim.policy_id
        ).first()

        if data.payout_amount > policy.coverage_amount:
            raise HTTPException(
                status_code=422,
                detail="Payout cannot exceed policy coverage",
            )

    if (
        data.decision == "rejected"
        and data.payout_amount not in (None, 0)
    ):
        raise HTTPException(
            status_code=422,
            detail="Rejected claim cannot have a payout",
        )

    claim.decision = data.decision
    claim.decision_reason = data.decision_reason
    claim.payout_amount = (
        data.payout_amount
        if data.decision == "approved"
        else 0
    )

    db.commit()
    db.refresh(claim)

    return claim
