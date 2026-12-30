# Logic lane

The other lanes ask who may do something. This one asks whether the application does the right thing when a permitted user does it in the wrong order, too often, or with odd values.

## `business-rules`

**Passes when** every limit, status and ownership rule holds on every path that can change it.

- Plan limits and quotas: each path that uses the resource counts against the same limit, including scheduled, bulk, imported and retried work.
- Status changes: the allowed moves are enforced on the server, and a finished, signed or paid record cannot go back or be edited.
- Transfers, copies, merges and deletes: what happens to billing, numbering, signatures, links, permissions and scheduled work that belonged to the old owner.
- Numbers and codes that must be unique or in sequence, after a copy, an import, a retry or a delete.
- Trials, credits, coupons, referrals and invitations used twice, by the same person, or after they end.
- A feature that is switched off or paused in one place and still reachable in another.
- Invitations and links that still work after the role, plan or membership behind them has changed.

**CWEs:** CWE-841

## `calculations`

**Passes when** a total is computed once, on the server, in exact units, and every place that shows or charges it agrees.

- Tax, discount, credit and currency conversion: the order they apply in, and where rounding happens.
- Rounding per line against rounding on the total, and a remainder that is lost or charged twice.
- Money held as floating point, or mixed units such as cents and whole amounts.
- Zero, negative, fractional and very large quantities and rates.
- Dates that decide money: time zones, month ends, leap days, prorating, and which year a record falls in.
- A stored total that can differ from its lines after an edit.

**Attacks to reason through or test:** use a paid feature past its limit through a second path; edit a record after it was signed; copy an account and look at its invoice numbers; compute a tax total by hand and compare.

Name the steps and the wrong result they leave. A rule you would have designed differently is not a finding.

**CWEs:** CWE-682
