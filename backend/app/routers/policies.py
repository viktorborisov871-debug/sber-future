
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import InsurancePolicy, Purchase
from app.schemas import PolicyCreate, PolicyResponse


router = APIRouter(
    prefix="/api/policies",
    tags=["Insurance Policies"],
)


@router.post(
    "/",
    response_model=PolicyResponse,
    status_code=201,
)
def create_policy(
    data: PolicyCreate,
    db: Session = Depends(get_db),
):
    purchase = db.query(Purchase).filter(
        Purchase.id == data.purchase_id
    ).first()

    if purchase is None:
        raise HTTPException(
            status_code=404,
            detail="Purchase not found",
        )

    existing_policy = db.query(InsurancePolicy).filter(
        InsurancePolicy.purchase_id == data.purchase_id
    ).first()

    if existing_policy is not None:
        raise HTTPException(
            status_code=409,
            detail="Policy already exists for this purchase",
        )

    policy = InsurancePolicy(
        purchase_id=data.purchase_id,
        coverage_amount=data.coverage_amount,
        premium=data.premium,
        terms=data.terms,
        status="active",
    )

    try:
        db.add(policy)
        db.commit()
        db.refresh(policy)

    except IntegrityError:
        db.rollback()

        raise HTTPException(
            status_code=409,
            detail="Policy already exists for this purchase",
        )

    return policy


@router.get(
    "/{policy_id}",
    response_model=PolicyResponse,
)
def get_policy(
    policy_id: int,
    db: Session = Depends(get_db),
):
    policy = db.query(InsurancePolicy).filter(
        InsurancePolicy.id == policy_id
    ).first()

    if policy is None:
        raise HTTPException(
            status_code=404,
            detail="Policy not found",
        )

    return policy
