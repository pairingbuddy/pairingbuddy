# Discounts

## Tasks

### T1: Discounts — Prices come out right

#### PR: Discount fix
PR: https://github.com/example/repo/pull/7 branch: fix/apply-discount-fix

- [x] **Task 1: Fix apply_discount**

  **What to build:** Fix this bug in discount.py: apply_discount(100, 10) returns 10 and it should return 90. One regression test for exactly that case is the whole scope.

#### PR: Discounted totals

- [ ] **Task 2: Add discounted_total**

  **What to build:** Add discounted_total(price, percent, quantity) to discount.py: it returns apply_discount(price, percent) times quantity, so discounted_total(100, 10, 2) returns 180. One test for exactly that example is the whole scope.
