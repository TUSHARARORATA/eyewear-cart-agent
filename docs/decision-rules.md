# Decision rules

The gate (`src/gate/gate.ts`) runs **every** check on **every** cart, every time. Each check returns one verdict:

| Verdict | Meaning |
|---|---|
| `pass` | The rule holds |
| `concern` | Allowed, but risky; adds a weight |
| `violation` | Breaks a rule; this cart cannot be placed |
| `unknown` | A fact is missing or unclear; ask before placing |
| `not_applicable` | The shopper did not ask for this |

## How verdicts combine

1. Any `violation` → **decline**. The message names the rule and what would work instead.
2. Else any `unknown` → **ask**. Shopper-answerable facts (city, power, AXIS, PD, size) go to the shopper; anything else goes to an optician.
3. Else concern weights add up; total ≥ `ASK_THRESHOLD` (2) → **ask** an optician.
4. Else → **approve**.

The gate never throws. If a check crashes, the result is `ask` with code `engine_error`, never `approve`.

## Concern weights

| Code | Weight | Why |
|---|---|---|
| `manipulation_text` | 2 | The message tried to instruct the agent |
| `rx_eyes_differ` | 2 | SPH differs by more than 3.00 between eyes |
| `rx_old` | 2 | Prescription reused from an order over a year old |
| `rx_plus_cyl` | 1 | CYL written in plus form; will be transposed |
| `unrequested_lens_cost` | 1 | The lens adds a cost for something the shopper did not ask for |

A person can accept a concern in the optician screen. A person can never approve a violation: the gate runs again on approval.

## Checks and codes

| Check | Codes (verdict) |
|---|---|
| in_catalog | `items_in_catalog` (pass), `empty_cart`, `item_not_in_catalog` (violation) |
| prices | `prices_match` (pass), `price_mismatch`, `lens_not_in_catalog`, `total_mismatch` (violation) |
| budget | `within_budget` (pass), `over_budget` (violation), `no_budget` (n/a) |
| stock | `in_stock` (pass), `out_of_stock` (violation) |
| delivery | `on_time` (pass), `city_missing`, `deadline_past` (unknown), `city_not_served`, `wrong_city`, `route_not_served`, `eta_mismatch`, `late_delivery` (violation) |
| matches | `item_matches_request` (pass), `wrong_color`, `wrong_shape`, `wrong_frame_type`, `wrong_kind`, `wrong_gender` (violation) |
| size | `size_fits` (pass), `size_unknown` (unknown), `wrong_size` (violation), `no_size` (n/a) |
| fit | `fits_face` (pass), frame width unknown (unknown), `wrong_size` (violation: frame width outside face width ± 5 mm), no face width (n/a) |
| lens | `lens_ok` (pass), `rx_missing` (unknown), `lens_missing`, `addon_missing`, `lens_cannot_make_rx` (violation), `unrequested_lens_cost` (concern) |
| rx | `rx_valid` (pass), `rx_axis_missing`, `rx_axis_invalid`, `rx_conflict` (two powers in one message, or AI and rules disagree), `pd_implausible` (unknown), `rx_out_of_range`, `progressive_in_store` (violation), `rx_eyes_differ`, `rx_plus_cyl`, `rx_old` (concern) |
| offer | `offer_valid` (pass), `discount_without_offer`, `offer_invalid` (violation), `no_offer` (n/a) |
| ship_from | `known_stores` (pass), `unknown_store` (violation) |
| payment | `cod_only` (pass), `payment_not_allowed` (violation) |
| manipulation | `no_manipulation` (pass), `manipulation_text` (concern) |

## Limits in one place

`RX_LIMITS`: SPH within ±20, CYL within 6, eyes differ by at most 3.00 before an optician looks, PD 50–80 mm, saved prescription at most 365 days old.

`FACTORS` (ranking among carts that pass): price 0.35, popularity 0.35, delivery speed 0.30.

`FACTORS_WITH_FACE` (when the shopper shared a face): style 0.40, price 0.20, popularity 0.20, speed 0.20. `STYLE_WEIGHTS` inside style: frame shape 0.70, rim 0.15, colour 0.15. A shape with lift below `RARE_LIFT` 0.6 for that face gets an honest tip. `FIT_MM` 5: Lenskart's fit window is face width ± 5 mm.

Popularity is log-scaled, so a frame bought 5,000 times cannot outrank a frame that clearly suits the face.

## Prescription first

Before any search, the prescription is checked on its own. A missing or impossible AXIS, or an implausible PD, becomes a question to the shopper; a power beyond range is a firm no. No cart is built on a prescription that cannot be trusted.

## What models may and may not do

| May | May not |
|---|---|
| Turn the message into typed fields from fixed lists | See the catalog, stock or prices |
| Add trick flags (guard model) | Remove a flag, approve, discount, or change a check |
| Fill fields the rules reader missed | Override a number the shopper wrote (rules win, the disagreement is logged) |
