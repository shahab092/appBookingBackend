const mongoose = require("mongoose");

/**
 * A payout releases one doctor's earnings for one billing period (a month)
 * to the bank account the doctor saved. Amounts are computed server-side from
 * completed + paid appointments; the bank account is snapshotted at release so
 * later edits by the doctor can't redirect a payout already in flight.
 */

const ACTIVE_STATUSES = ["processing", "paid"];

const lineSchema = new mongoose.Schema(
  {
    count: { type: Number, default: 0 },
    amount: { type: Number, default: 0 },
  },
  { _id: false },
);

const payoutSchema = new mongoose.Schema(
  {
    doctorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Doctor",
      required: true,
      index: true,
    },
    // Billing period, "YYYY-MM"
    period: {
      type: String,
      required: true,
      match: /^\d{4}-(0[1-9]|1[0-2])$/,
    },

    // What this payout covers
    appointments: [{ type: mongoose.Schema.Types.ObjectId, ref: "Appointment" }],
    appointmentCount: { type: Number, required: true },
    breakdown: {
      online: { type: lineSchema, default: () => ({}) },
      inclinic: { type: lineSchema, default: () => ({}) },
    },

    // Money (PKR)
    currency: { type: String, default: "PKR" },
    grossAmount: { type: Number, required: true, min: 0 },
    commissionRate: { type: Number, required: true, min: 0, max: 1 },
    commissionAmount: { type: Number, required: true, min: 0 },
    netAmount: { type: Number, required: true, min: 0 },

    // Destination — copied from Doctor.bankDetails at release time
    bankSnapshot: {
      bankName: { type: String, required: true },
      accountTitle: { type: String, required: true },
      iban: { type: String, required: true },
      accountNumber: String,
      branchCode: String,
    },

    // Lifecycle
    status: {
      type: String,
      enum: ["processing", "paid", "failed", "cancelled"],
      default: "processing",
      index: true,
    },
    provider: {
      type: String,
      enum: ["manual", "payfast"],
      default: "manual",
    },
    providerReference: { type: String, trim: true }, // bank / gateway transaction id
    providerResponse: { type: Object, default: {} },

    releasedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    releasedAt: { type: Date, default: Date.now },
    paidAt: Date,
    failedAt: Date,
    failureReason: String,
    notes: { type: String, trim: true, maxlength: 500 },

    // Lets a client safely retry POST /payouts without double-paying
    idempotencyKey: { type: String, unique: true, sparse: true },
  },
  { timestamps: true },
);

// One live payout per doctor per period. Failed/cancelled ones don't count,
// so the period can be released again after a failure.
payoutSchema.index(
  { doctorId: 1, period: 1 },
  {
    unique: true,
    partialFilterExpression: { status: { $in: ACTIVE_STATUSES } },
  },
);

payoutSchema.statics.ACTIVE_STATUSES = ACTIVE_STATUSES;

module.exports = mongoose.model("Payout", payoutSchema);
