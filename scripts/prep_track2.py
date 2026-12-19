"""Turn Lenskart's Track 02 public files into the compact files the agent loads at start-up.

    python scripts/prep_track2.py <track2/public folder> <output folder>

Reads catalog, store stock, stores, shoppers and events. Writes (all outside the repo, the data is
confidential):
  catalog.csv   10,000 frames + how often each was ordered and returned as "didn't suit me"
  stock.csv     store x product x units on hand (units > 0 only)
  stores.csv    store code, name, city, state, zone
  style.json    stylist evidence: for each face shape (per gender) and skin tone, which frame shapes,
                rims and colours people ordered, and how often they sent them back as "didn't suit me"
  shoppers.csv  shoppers with 2+ orders (demo "shopping as" list and memory), face profile + Rx
  orders.csv    those shoppers' orders (date, product)
No values are changed; everything is counted from the files.
"""
import json
import sys
from pathlib import Path

import pandas as pd

SRC, OUT = Path(sys.argv[1]), Path(sys.argv[2])
OUT.mkdir(parents=True, exist_ok=True)

FAMILIES = [("rose gold", "rose gold"), ("gunmetal", "grey"), ("gray", "grey"), ("grey", "grey"), ("demi", "tortoise"),
            ("havana", "tortoise"), ("tortoise", "tortoise"), ("transparent", "transparent"), ("crystal", "transparent"),
            ("clear", "transparent"), ("black", "black"), ("gold", "gold"), ("silver", "silver"), ("blue", "blue"),
            ("navy", "blue"), ("brown", "brown"), ("green", "green"), ("red", "red"), ("maroon", "red"), ("wine", "red"),
            ("pink", "pink"), ("purple", "purple"), ("violet", "purple"), ("white", "white"), ("nude", "nude"),
            ("peach", "pink"), ("yellow", "yellow"), ("orange", "orange")]


def family(c: str) -> str:
    c = str(c).lower()
    for key, fam in FAMILIES:
        if key in c:
            return fam
    return "other"


cat = pd.read_csv(SRC / "catalog.csv", dtype={"product_id": str})
cat["color_family"] = cat.frame_color.map(family)
ev = pd.read_parquet(SRC / "events.parquet", columns=["ts", "shopper_id", "event_type", "product_id", "order_id", "return_reason"])
ev["product_id"] = ev.product_id.astype(str)
orders = ev[ev.event_type == "order"].copy()
rets = ev[(ev.event_type == "return") & (ev.return_reason == "didnt_suit_me")]
cat["orders"] = cat.product_id.map(orders.product_id.value_counts()).fillna(0).astype(int)
cat["didnt_suit"] = cat.product_id.map(rets.product_id.value_counts()).fillna(0).astype(int)
cols = ["product_id", "product_name", "brand_name", "classification", "product_gender", "frame_shape", "rim_type",
        "frame_material", "frame_color", "color_family", "frame_size", "lens_width_mm", "bridge_mm", "frame_width_mm",
        "weight_g", "market_price", "price", "virtual_try_on", "image_url", "launch_date", "orders", "didnt_suit"]
cat[cols].to_csv(OUT / "catalog.csv", index=False)

stock = pd.read_parquet(SRC / "store_stock.parquet")
stock["product_id"] = stock.product_id.astype(str)
stock[stock.qty_on_hand > 0].to_csv(OUT / "stock.csv", index=False)
stores = pd.read_csv(SRC / "stores.csv")
stores[stores.status == "Active"][["store_code", "name", "city", "state", "zone"]].to_csv(OUT / "stores.csv", index=False)

sh = pd.read_parquet(SRC / "shoppers.parquet")
face = sh[["shopper_id", "gender", "face_shape", "skin_tone", "face_proportion"]]
o = orders.merge(face, on="shopper_id").merge(cat[["product_id", "frame_shape", "rim_type", "color_family"]], on="product_id")
r = rets.merge(face, on="shopper_id").merge(cat[["product_id", "frame_shape", "rim_type", "color_family"]], on="product_id")


def table(group: list[str], attr: str, min_orders: int = 30) -> dict:
    """For each group (e.g. male + Round face): every value of attr with orders, didn't-suit returns and lift.
    lift = share of this group's orders with that value / share of everyone's orders with that value."""
    base = o[attr].value_counts(normalize=True)
    out: dict = {}
    for key, g in o.groupby(group):
        n = len(g)
        bad = r
        for col, val in zip(group, key if isinstance(key, tuple) else (key,)):
            bad = bad[bad[col] == val]
        rows = {}
        for val, cnt in g[attr].value_counts().items():
            if cnt < min_orders:
                continue
            ds = int((bad[attr] == val).sum())
            rows[val] = {"orders": int(cnt), "didntSuit": ds, "lift": round(float(cnt / n / base[val]), 3),
                         "suitRate": round(1 - ds / cnt, 4)}
        out["|".join(key if isinstance(key, tuple) else (key,))] = rows
    return out


style = {
    "source": "Track 02 events: orders and 'didnt_suit_me' returns, joined to shopper face scans",
    "orders": int(len(o)),
    "didntSuitReturns": int(len(r)),
    "shapeByFace": table(["gender", "face_shape"], "frame_shape"),
    "rimByFace": table(["gender", "face_shape"], "rim_type"),
    "colorBySkin": table(["skin_tone"], "color_family"),
}
(OUT / "style.json").write_text(json.dumps(style, indent=1))

counts = orders.shopper_id.value_counts()
keep = counts[counts >= 2].index
sh_cols = ["shopper_id", "name", "gender", "age_years", "city", "face_shape", "face_proportion", "skin_tone", "face_width_mm",
           "size_band", "fit_frame_width_min_mm", "fit_frame_width_max_mm", "pd_mm", "sph_right", "cyl_right", "axis_right",
           "sph_left", "cyl_left", "axis_left", "face_scan_date"]
sh[sh.shopper_id.isin(keep)][sh_cols].to_csv(OUT / "shoppers.csv", index=False)
oo = orders[orders.shopper_id.isin(keep)][["shopper_id", "ts", "product_id"]].copy()
oo["date"] = pd.to_datetime(oo.ts).dt.strftime("%Y-%m-%d")
oo[["shopper_id", "date", "product_id"]].to_csv(OUT / "orders.csv", index=False)

print(f"catalog {len(cat)}, stock rows {int((stock.qty_on_hand > 0).sum())}, stores {len(stores)}, "
      f"orders {len(o)}, didn't-suit {len(r)}, demo shoppers {len(keep)}")
