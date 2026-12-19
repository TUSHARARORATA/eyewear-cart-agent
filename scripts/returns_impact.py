"""How many of Lenskart's Track 02 returns would the stylist and the fit rule have prevented?

Usage: python scripts/returns_impact.py <track2/public dir> <out json>
Writes aggregates only (no rows). Style lift is learned on the earlier half of orders and
measured on the later half, so the stylist is not graded on data it learned from.
"""
import json
import sys
from pathlib import Path

import pandas as pd

RARE_LIFT = 0.6  # same cut-off as src/style/style.ts
MIN_ORDERS = 30

src, out = Path(sys.argv[1]), Path(sys.argv[2])
cat = pd.read_parquet(src / "catalog.parquet", columns=["product_id", "frame_shape", "frame_width_mm", "classification"])
shp = pd.read_parquet(src / "shoppers.parquet", columns=["shopper_id", "gender", "face_shape", "fit_frame_width_min_mm", "fit_frame_width_max_mm"])
ev = pd.read_parquet(src / "events.parquet", columns=["ts", "shopper_id", "event_type", "product_id", "order_id", "return_reason"])
for df in (cat, ev):
    df["product_id"] = df["product_id"].astype(str)

types = ev["event_type"].value_counts().to_dict()
buy = ev[ev["event_type"].isin(["purchase", "order", "order_placed"])].copy()
ret = ev[ev["event_type"].isin(["return", "returned"])][["order_id", "product_id", "return_reason"]]
orders = (buy.merge(ret, on=["order_id", "product_id"], how="left", suffixes=("", "_r"))
             .merge(cat, on="product_id").merge(shp, on="shopper_id"))
orders["reason"] = orders["return_reason_r"].fillna("")
orders = orders[orders["frame_width_mm"].notna() & orders["fit_frame_width_min_mm"].notna()]

# 1. Fit: frames outside the shopper's own fit window.
outside = (orders["frame_width_mm"] < orders["fit_frame_width_min_mm"]) | (orders["frame_width_mm"] > orders["fit_frame_width_max_mm"])
size_ret = orders["reason"] == "size_doesnt_fit"
fit = {
    "orders": int(len(orders)),
    "ordersOutsideWindow": int(outside.sum()),
    "sizeReturns": int(size_ret.sum()),
    "sizeReturnsOutsideWindow": int((size_ret & outside).sum()),
    "sizeReturnRateInside": round(float(size_ret[~outside].mean()), 4),
    "sizeReturnRateOutside": round(float(size_ret[outside].mean()), 4) if outside.any() else None,
}
fit["shareOfSizeReturnsBlocked"] = round(fit["sizeReturnsOutsideWindow"] / max(1, fit["sizeReturns"]), 4)

# 2. Style: learn lift on the earlier half, measure didn't-suit returns on the later half.
orders = orders.sort_values("ts")
cut = orders["ts"].iloc[len(orders) // 2]
train, test = orders[orders["ts"] < cut], orders[orders["ts"] >= cut].copy()
train = train.assign(group=train["gender"] + "|" + train["face_shape"])
test = test.assign(group=test["gender"] + "|" + test["face_shape"])
base = train["frame_shape"].value_counts(normalize=True)
lift = {}
for g, gdf in train.groupby("group"):
    if len(gdf) < MIN_ORDERS:
        continue
    share = gdf["frame_shape"].value_counts()
    for shape, n in share.items():
        if n >= MIN_ORDERS:
            lift[(g, shape)] = (n / len(gdf)) / base[shape]
test["lift"] = [lift.get((g, s)) for g, s in zip(test["group"], test["frame_shape"])]
test = test[test["lift"].notna()]
suit_ret = test["reason"] == "didnt_suit_me"
rare = test["lift"] < RARE_LIFT
good = test["lift"] >= 1.0
style = {
    "trainOrders": int(len(train)), "testOrders": int(len(test)), "splitAt": str(cut),
    "didntSuitRateRareShapes": round(float(suit_ret[rare].mean()), 4) if rare.any() else None,
    "didntSuitRateSuitingShapes": round(float(suit_ret[good].mean()), 4),
    "didntSuitRateAll": round(float(suit_ret.mean()), 4),
    "testDidntSuitReturns": int(suit_ret.sum()),
    "testDidntSuitReturnsOnRareShapes": int((suit_ret & rare).sum()),
    "testOrdersOnRareShapes": int(rare.sum()),
}

result = {"source": "Lenskart Track 02 events (purchases + returns), shoppers' fit windows, catalogue widths",
          "eventTypes": {k: int(v) for k, v in types.items()}, "fit": fit, "style": style}
out.write_text(json.dumps(result, indent=2))
print(json.dumps(result, indent=2))
