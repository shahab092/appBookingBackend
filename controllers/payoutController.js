const mongoose = require("mongoose");
const Payout = require("../models/Payout");
const Doctor = require("../models/Docters");
const Appointment = require("../models/Appointment");
const Payment = require("../models/Payment");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const asyncHandler = require("../utils/asyncHandler");
const { getProvider, releaseFunds } = require("../utils/payoutProvider");

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

// Platform commission, 0–1. Override with PLATFORM_COMMISSION_RATE=0.12 etc.
const commissionRate = () => {
  const r = Number(process.env.PLATFORM_COMMISSION_RATE);
  return Number.isFinite(r) && r >= 0 && r <= 1 ? r : 0.1;
};

const round2 = (n) => Math.round(n * 100) / 100;

const maskIban = (iban = "") =>
  iban.length > 8 ? `${iban.slice(0, 4)}••••••••••••${iban.slice(-4)}` : iban;

const assertObjectId = (id, label = "id") => {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new ApiError(400, `Invalid ${label}`);
};

const assertPeriod = (period) => {
  if (!PERIOD_RE.test(period || ""))
    throw new ApiError(400, 'period must be "YYYY-MM", e.g. "2026-11"');
  const [y, m] = period.split("-").map(Number);
  const now = new Date();
  if (y > now.getFullYear() || (y === now.getFullYear() && m > now.getMonth() + 1))
    throw new ApiError(400, "Cannot release a payout for a future period");
};

/**
 * Earnings for one doctor in one period, computed from the database — never
 * from the request. Counts appointments that are completed AND paid, and
 * skips any already covered by a processing/paid payout.
 */
const computeEarnings = async (doctorId, period) => {
  const appointments = await Appointment.find({
    doctorId,
    date: { $regex: `^${period}-` },
    status: "completed",
    paymentStatus: "paid",
    isDeleted: { $ne: true },
  })
    .select("_id appointmentType date")
    .lean();

  const ids = appointments.map((a) => a._id);

  // Exclude appointments already in a live payout
  const covered = await Payout.find({
    appointments: { $in: ids },
    status: { $in: Payout.ACTIVE_STATUSES },
  })
    .select("appointments")
    .lean();
  const coveredSet = new Set(
    covered.flatMap((p) => p.appointments.map((id) => String(id))),
  );

  const eligible = appointments.filter((a) => !coveredSet.has(String(a._id)));
  const eligibleIds = eligible.map((a) => a._id);

  // Amount actually collected per appointment
  const payments = await Payment.aggregate([
    { $match: { appointmentId: { $in: eligibleIds }, status: "paid" } },
    { $group: { _id: "$appointmentId", amount: { $sum: "$amount" } } },
  ]);
  const paidBy = new Map(payments.map((p) => [String(p._id), p.amount]));

  const breakdown = {
    online: { count: 0, amount: 0 },
    inclinic: { count: 0, amount: 0 },
  };
  const included = [];
  const missingPayment = [];

  for (const a of eligible) {
    const amount = paidBy.get(String(a._id));
    // paymentStatus says paid but no paid Payment row: don't guess an amount
    if (!amount) {
      missingPayment.push(a._id);
      continue;
    }
    const type = a.appointmentType === "online" ? "online" : "inclinic";
    breakdown[type].count += 1;
    breakdown[type].amount = round2(breakdown[type].amount + amount);
    included.push(a._id);
  }

  const grossAmount = round2(breakdown.online.amount + breakdown.inclinic.amount);
  const rate = commissionRate();
  const commissionAmount = round2(grossAmount * rate);

  return {
    period,
    appointments: included,
    appointmentCount: included.length,
    breakdown,
    grossAmount,
    commissionRate: rate,
    commissionAmount,
    netAmount: round2(grossAmount - commissionAmount),
    skipped: {
      alreadyPaidOut: appointments.length - eligible.length,
      missingPaymentRecord: missingPayment.length,
    },
  };
};

const loadDoctorWithBank = async (doctorId) => {
  assertObjectId(doctorId, "doctorId");
  const doctor = await Doctor.findById(doctorId).select("+bankDetails name status");
  if (!doctor) throw new ApiError(404, "Doctor not found");
  return doctor;
};

const bankFrom = (doctor) => {
  const b = doctor.bankDetails;
  return b && b.iban
    ? {
        bankName: b.bankName,
        accountTitle: b.accountTitle,
        iban: b.iban,
        accountNumber: b.accountNumber || undefined,
        branchCode: b.branchCode || undefined,
      }
    : null;
};

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

// GET /api/payouts/preview?doctorId=&period=YYYY-MM
const previewPayout = asyncHandler(async (req, res) => {
  const { doctorId, period } = req.query;
  assertPeriod(period);
  const doctor = await loadDoctorWithBank(doctorId);

  const [earnings, existing] = await Promise.all([
    computeEarnings(doctor._id, period),
    Payout.findOne({
      doctorId: doctor._id,
      period,
      status: { $in: Payout.ACTIVE_STATUSES },
    })
      .select("_id status netAmount releasedAt")
      .lean(),
  ]);

  const bank = bankFrom(doctor);
  const blockers = [];
  if (!bank) blockers.push("Doctor has not added bank details");
  if (existing) blockers.push(`A payout for ${period} is already ${existing.status}`);
  if (!earnings.appointmentCount) blockers.push("No unpaid earnings for this period");

  res.status(200).json(
    new ApiResponse(
      200,
      {
        doctor: { id: doctor._id, name: doctor.name, status: doctor.status },
        ...earnings,
        appointments: undefined, // ids aren't useful in a preview
        bankAccount: bank,
        existingPayout: existing,
        provider: getProvider().name,
        canRelease: blockers.length === 0,
        blockers,
      },
      "Payout preview",
    ),
  );
});

// POST /api/payouts   body: { doctorId, period, notes? }   header: Idempotency-Key (optional)
const releasePayout = asyncHandler(async (req, res) => {
  const { doctorId, period, notes } = req.body;
  const idempotencyKey = req.get("Idempotency-Key") || undefined;

  // Safe retry: same key → return the payout already created
  if (idempotencyKey) {
    const prior = await Payout.findOne({ idempotencyKey });
    if (prior) {
      return res
        .status(200)
        .json(new ApiResponse(200, prior, "Payout already released for this request"));
    }
  }

  assertPeriod(period);
  const doctor = await loadDoctorWithBank(doctorId);

  // Funds only ever go to the doctor's own saved account
  const bankSnapshot = bankFrom(doctor);
  if (!bankSnapshot)
    throw new ApiError(400, "Doctor has not added bank details. Payout can't be released.");

  const earnings = await computeEarnings(doctor._id, period);
  if (!earnings.appointmentCount || earnings.netAmount <= 0)
    throw new ApiError(400, `No unpaid earnings for ${period}`);

  const provider = getProvider();
  let payout;
  try {
    payout = await Payout.create({
      doctorId: doctor._id,
      period,
      appointments: earnings.appointments,
      appointmentCount: earnings.appointmentCount,
      breakdown: earnings.breakdown,
      grossAmount: earnings.grossAmount,
      commissionRate: earnings.commissionRate,
      commissionAmount: earnings.commissionAmount,
      netAmount: earnings.netAmount,
      bankSnapshot,
      status: "processing",
      provider: provider.name,
      releasedBy: req.user._id,
      releasedAt: new Date(),
      notes: notes ? String(notes).slice(0, 500) : undefined,
      idempotencyKey,
    });
  } catch (err) {
    if (err.code === 11000)
      throw new ApiError(409, `A payout for ${period} has already been released for this doctor`);
    throw err;
  }

  // Hand off to the provider. If it fails, mark the payout failed so the
  // period can be released again — never leave it stuck in "processing".
  try {
    const result = await releaseFunds(payout);
    payout.status = result.status || "processing";
    payout.providerReference = result.reference || payout.providerReference;
    payout.providerResponse = result.raw || {};
    if (payout.status === "paid") payout.paidAt = new Date();
    await payout.save();
  } catch (err) {
    payout.status = "failed";
    payout.failedAt = new Date();
    payout.failureReason = err.message;
    await payout.save();
    throw new ApiError(err.statusCode || 502, `Payout provider error: ${err.message}`);
  }

  res
    .status(201)
    .json(
      new ApiResponse(
        201,
        payout,
        provider.name === "manual"
          ? "Payout released. Transfer the funds, then mark it paid with the bank reference."
          : "Payout released to the payment provider",
      ),
    );
});

// PATCH /api/payouts/:id/mark-paid   body: { reference, paidAt? }
const markPayoutPaid = asyncHandler(async (req, res) => {
  assertObjectId(req.params.id);
  const reference = String(req.body.reference || "").trim();
  if (reference.length < 3)
    throw new ApiError(400, "Bank / transaction reference is required");

  const payout = await Payout.findById(req.params.id);
  if (!payout) throw new ApiError(404, "Payout not found");
  if (payout.status !== "processing")
    throw new ApiError(409, `Payout is ${payout.status}; only processing payouts can be marked paid`);
  if (payout.provider !== "manual")
    throw new ApiError(409, "This payout is settled by the payment provider, not manually");

  const paidAt = req.body.paidAt ? new Date(req.body.paidAt) : new Date();
  if (Number.isNaN(paidAt.getTime()) || paidAt > new Date())
    throw new ApiError(400, "paidAt must be a valid date, not in the future");

  payout.status = "paid";
  payout.providerReference = reference;
  payout.paidAt = paidAt;
  await payout.save();

  res.status(200).json(new ApiResponse(200, payout, "Payout marked as paid"));
});

// PATCH /api/payouts/:id/mark-failed   body: { reason }
const markPayoutFailed = asyncHandler(async (req, res) => {
  assertObjectId(req.params.id);
  const reason = String(req.body.reason || "").trim();
  if (!reason) throw new ApiError(400, "A reason is required");

  const payout = await Payout.findById(req.params.id);
  if (!payout) throw new ApiError(404, "Payout not found");
  if (payout.status !== "processing")
    throw new ApiError(409, `Payout is ${payout.status}; only processing payouts can be failed`);

  payout.status = "failed";
  payout.failedAt = new Date();
  payout.failureReason = reason.slice(0, 500);
  await payout.save();

  res
    .status(200)
    .json(
      new ApiResponse(
        200,
        payout,
        "Payout marked as failed. Its appointments can be released again.",
      ),
    );
});

// GET /api/payouts?doctorId=&status=&period=&page=&limit=
const listPayouts = asyncHandler(async (req, res) => {
  const { doctorId, status, period } = req.query;
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));

  const filter = {};
  if (doctorId) {
    assertObjectId(doctorId, "doctorId");
    filter.doctorId = doctorId;
  }
  if (status) filter.status = status;
  if (period) {
    if (!PERIOD_RE.test(period)) throw new ApiError(400, 'period must be "YYYY-MM"');
    filter.period = period;
  }

  const [items, total, totals] = await Promise.all([
    Payout.find(filter)
      .select("-appointments -providerResponse")
      .populate("doctorId", "name email pmdcRegistrationNumber image")
      .sort({ releasedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Payout.countDocuments(filter),
    Payout.aggregate([
      { $match: { ...filter, ...(filter.doctorId && { doctorId: new mongoose.Types.ObjectId(filter.doctorId) }) } },
      { $group: { _id: "$status", count: { $sum: 1 }, netAmount: { $sum: "$netAmount" } } },
    ]),
  ]);

  res.status(200).json(
    new ApiResponse(
      200,
      {
        items,
        page,
        limit,
        total,
        totalsByStatus: Object.fromEntries(
          totals.map((t) => [t._id, { count: t.count, netAmount: round2(t.netAmount) }]),
        ),
      },
      "Payouts fetched",
    ),
  );
});

// GET /api/payouts/:id
const getPayout = asyncHandler(async (req, res) => {
  assertObjectId(req.params.id);
  const payout = await Payout.findById(req.params.id)
    .populate("doctorId", "name email pmdcRegistrationNumber image")
    .populate("appointments", "date timeSlot appointmentType patientName")
    .populate("releasedBy", "whatsappnumber role")
    .lean();
  if (!payout) throw new ApiError(404, "Payout not found");
  res.status(200).json(new ApiResponse(200, payout, "Payout fetched"));
});

// ---------------------------------------------------------------------------
// Doctor
// ---------------------------------------------------------------------------

// GET /api/payouts/me — the logged-in doctor's own payouts
const getMyPayouts = asyncHandler(async (req, res) => {
  const doctor = await Doctor.findOne({ userId: req.user._id }).select("_id");
  if (!doctor) throw new ApiError(404, "Doctor profile not found");

  const items = await Payout.find({ doctorId: doctor._id })
    .select(
      "period appointmentCount breakdown currency grossAmount commissionRate commissionAmount netAmount status providerReference releasedAt paidAt failureReason bankSnapshot.bankName bankSnapshot.iban",
    )
    .sort({ period: -1, releasedAt: -1 })
    .lean();

  const shaped = items.map((p) => ({
    ...p,
    bankSnapshot: p.bankSnapshot && {
      bankName: p.bankSnapshot.bankName,
      iban: maskIban(p.bankSnapshot.iban),
    },
  }));

  const sum = (s) =>
    round2(shaped.filter((p) => p.status === s).reduce((a, p) => a + p.netAmount, 0));

  res.status(200).json(
    new ApiResponse(
      200,
      { items: shaped, totals: { paid: sum("paid"), processing: sum("processing") } },
      "Your payouts",
    ),
  );
});

module.exports = {
  previewPayout,
  releasePayout,
  markPayoutPaid,
  markPayoutFailed,
  listPayouts,
  getPayout,
  getMyPayouts,
  // exported for tests / future scheduled jobs
  computeEarnings,
};
