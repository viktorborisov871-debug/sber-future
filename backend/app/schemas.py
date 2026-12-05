
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class APIModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# =========================
# PRODUCTS
# =========================

class ProductCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    description: str | None = None
    category: str = Field(min_length=1, max_length=100)
    price: float = Field(gt=0)


class ProductResponse(APIModel):
    id: int
    name: str
    description: str | None
    category: str
    price: float
    is_active: bool
    created_at: datetime


# =========================
# PURCHASES
# =========================

class PurchaseCreate(BaseModel):
    product_id: int = Field(gt=0)
    quantity: int = Field(default=1, ge=1)


class PurchaseResponse(APIModel):
    id: int
    product_id: int
    quantity: int
    total_price: float
    status: str
    created_at: datetime


# =========================
# INSURANCE POLICIES
# =========================

class PolicyCreate(BaseModel):
    purchase_id: int = Field(gt=0)
    coverage_amount: float = Field(gt=0)
    premium: float = Field(gt=0)
    terms: str = Field(min_length=1)


class PolicyResponse(APIModel):
    id: int
    purchase_id: int
    coverage_amount: float
    premium: float
    terms: str
    status: str
    created_at: datetime


# =========================
# INSURANCE CLAIMS
# =========================

class ClaimCreate(BaseModel):
    policy_id: int = Field(gt=0)
    event_description: str = Field(min_length=1)
    requested_amount: float = Field(gt=0)


class ClaimDecisionUpdate(BaseModel):
    decision: Literal["approved", "rejected"]
    decision_reason: str = Field(min_length=1)
    payout_amount: float | None = Field(default=None, ge=0)


class ClaimResponse(APIModel):
    id: int
    policy_id: int
    event_description: str
    requested_amount: float
    decision: str
    decision_reason: str | None
    payout_amount: float | None
    created_at: datetime
