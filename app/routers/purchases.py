
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Product, Purchase
from app.schemas import PurchaseCreate, PurchaseResponse


router = APIRouter(
    prefix="/api/purchases",
    tags=["Purchases"],
)


@router.post(
    "/",
    response_model=PurchaseResponse,
    status_code=201,
)
def create_purchase(
    data: PurchaseCreate,
    db: Session = Depends(get_db),
):
    product = db.query(Product).filter(
        Product.id == data.product_id
    ).first()

    if product is None:
        raise HTTPException(
            status_code=404,
            detail="Product not found",
        )

    if not product.is_active:
        raise HTTPException(
            status_code=400,
            detail="Product is not available",
        )

    total_price = round(
        product.price * data.quantity,
        2,
    )

    purchase = Purchase(
        product_id=product.id,
        quantity=data.quantity,
        total_price=total_price,
        status="completed",
    )

    db.add(purchase)
    db.commit()
    db.refresh(purchase)

    return purchase


@router.get(
    "/{purchase_id}",
    response_model=PurchaseResponse,
)
def get_purchase(
    purchase_id: int,
    db: Session = Depends(get_db),
):
    purchase = db.query(Purchase).filter(
        Purchase.id == purchase_id
    ).first()

    if purchase is None:
        raise HTTPException(
            status_code=404,
            detail="Purchase not found",
        )

    return purchase
