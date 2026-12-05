
from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def current_time():
    return datetime.now(timezone.utc)


class Product(Base):
    __tablename__ = "products"

    id: Mapped[int] = mapped_column(
        Integer,
        primary_key=True,
        index=True,
    )

    name: Mapped[str] = mapped_column(
        String(255),
        nullable=False,
    )

    description: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
    )

    category: Mapped[str] = mapped_column(
        String(100),
        nullable=False,
    )

    price: Mapped[float] = mapped_column(
        Float,
        nullable=False,
    )

    is_active: Mapped[bool] = mapped_column(
        Boolean,
        default=True,
        nullable=False,
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=current_time,
        nullable=False,
    )

    purchases: Mapped[list["Purchase"]] = relationship(
        back_populates="product",
    )


class Purchase(Base):
    __tablename__ = "purchases"

    id: Mapped[int] = mapped_column(
        Integer,
        primary_key=True,
        index=True,
    )

    product_id: Mapped[int] = mapped_column(
        ForeignKey("products.id"),
        nullable=False,
    )

    quantity: Mapped[int] = mapped_column(
        Integer,
        default=1,
        nullable=False,
    )

    total_price: Mapped[float] = mapped_column(
        Float,
        nullable=False,
    )

    status: Mapped[str] = mapped_column(
        String(50),
        default="completed",
        nullable=False,
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=current_time,
        nullable=False,
    )

    product: Mapped["Product"] = relationship(
        back_populates="purchases",
    )

    policy: Mapped["InsurancePolicy | None"] = relationship(
        back_populates="purchase",
        uselist=False,
    )


class InsurancePolicy(Base):
    __tablename__ = "insurance_policies"

    id: Mapped[int] = mapped_column(
        Integer,
        primary_key=True,
        index=True,
    )

    purchase_id: Mapped[int] = mapped_column(
        ForeignKey("purchases.id"),
        unique=True,
        nullable=False,
    )

    coverage_amount: Mapped[float] = mapped_column(
        Float,
        nullable=False,
    )

    premium: Mapped[float] = mapped_column(
        Float,
        nullable=False,
    )

    terms: Mapped[str] = mapped_column(
        Text,
        nullable=False,
    )

    status: Mapped[str] = mapped_column(
        String(50),
        default="active",
        nullable=False,
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=current_time,
        nullable=False,
    )

    purchase: Mapped["Purchase"] = relationship(
        back_populates="policy",
    )

    claims: Mapped[list["InsuranceClaim"]] = relationship(
        back_populates="policy",
    )


class InsuranceClaim(Base):
    __tablename__ = "insurance_claims"

    id: Mapped[int] = mapped_column(
        Integer,
        primary_key=True,
        index=True,
    )

    policy_id: Mapped[int] = mapped_column(
        ForeignKey("insurance_policies.id"),
        nullable=False,
    )

    event_description: Mapped[str] = mapped_column(
        Text,
        nullable=False,
    )

    requested_amount: Mapped[float] = mapped_column(
        Float,
        nullable=False,
    )

    decision: Mapped[str] = mapped_column(
        String(50),
        default="pending",
        nullable=False,
    )

    decision_reason: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
    )

    payout_amount: Mapped[float | None] = mapped_column(
        Float,
        nullable=True,
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=current_time,
        nullable=False,
    )

    policy: Mapped["InsurancePolicy"] = relationship(
        back_populates="claims",
    )
