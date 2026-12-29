# Payments lane

## `payments`

**Passes when** only verified provider events and authorized server operations can change billing state, and the server works out every amount.

- Webhooks: the signature is verified on the raw body, before parsing, with the endpoint's own secret. A failed check stops the request.
- Replays: an event id is recorded with a unique constraint, in the same transaction as its effect.
- Events that arrive late or out of order do not move a subscription backwards.
- Price, amount, currency, discount, tax and quantity come from the server. A price id from the client is checked against an allowed list.
- Negative, zero, fractional and very large quantities. Money held as floating point. Rounding that differs between the total and its lines.
- The provider's customer id is tied to the signed-in account, and never taken from the request.
- Plan limits are enforced on the server, from stored state, not from a client flag or a redirect back from checkout.
- Refund, cancel, credit and upgrade each check who is asking.
- Success pages that grant access without waiting for the verified event.
- Tax and invoice records that change after they are issued, or are recalculated from current rates.

**Attacks to reason through or test:** an unsigned webhook; a bad signature; the same event twice; a forged upgrade; another customer's provider id; a negative quantity.

## `race-conditions`

**Passes when** concurrent requests cannot break a business rule or leave money or state inconsistent.

- Check then act: a balance, limit, coupon, stock or status is read, then changed in a second statement with no lock or condition.
- Read, modify, write in application code where one atomic update would do.
- Several writes that must agree, with no transaction. A transaction whose isolation level does not prevent the race.
- Uniqueness checked in code with no unique constraint behind it: invoice numbers, usernames, one subscription per account.
- Status transitions that do not state the status they expect in the update's condition.
- Jobs and retries that run twice: emails sent, credits applied or invoices created with no idempotency key.
- External calls inside a transaction, or a charge made before the record that explains it.
- Rate-limit and quota counters that read and then write.

Name the two interleaved requests and the wrong state they leave. If you cannot, it is not a finding.
