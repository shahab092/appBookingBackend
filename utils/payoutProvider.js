/**
 * Payout provider adapter.
 *
 * Every payout goes through `releaseFunds(payout)`. Today the only provider is
 * "manual": the admin transfers the money from the bank portal and then calls
 * PATCH /api/payouts/:id/mark-paid with the bank reference.
 *
 * To add PayFast later:
 *   1. Implement `payfast.release(payout)` — call PayFast's disbursement API
 *      with payout.netAmount and payout.bankSnapshot, return
 *      { status: "processing", reference, raw }.
 *   2. Add a signed webhook route (POST /api/payouts/webhooks/payfast) that
 *      verifies PayFast's signature, finds the payout by reference and sets
 *      status "paid" or "failed". Never trust an unsigned callback.
 *   3. Set PAYOUT_PROVIDER=payfast (+ credentials) in the environment.
 * No controller or route changes are needed for steps 1 and 3.
 */

const providers = {
  manual: {
    name: "manual",
    async release() {
      // Nothing to call — funds are sent outside the system.
      return { status: "processing", reference: null, raw: { mode: "manual" } };
    },
  },

  payfast: {
    name: "payfast",
    async release() {
      const err = new Error(
        "PayFast payouts are not configured yet. Set PAYOUT_PROVIDER=manual.",
      );
      err.statusCode = 501;
      throw err;
    },
  },
};

const getProvider = () => {
  const key = (process.env.PAYOUT_PROVIDER || "manual").toLowerCase();
  return providers[key] || providers.manual;
};

const releaseFunds = async (payout) => getProvider().release(payout);

module.exports = { getProvider, releaseFunds };
