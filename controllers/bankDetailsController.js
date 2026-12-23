const Doctor = require("../models/Docters");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");
const asyncHandler = require("../utils/asyncHandler");

/**
 * Doctor payout (bank) details.
 *
 * `bankDetails` is `select: false` on the Doctor schema, so it never appears in
 * the public doctor endpoints (GET /doctor, /doctor/:id, /doctor/search). It is
 * only readable here: by the doctor themself, or by an admin.
 */

// Pakistani IBAN: PK + 2 check digits + 4-letter bank code + 16 digits (24 chars)
const PK_IBAN_RE = /^PK\d{2}[A-Z]{4}\d{16}$/;

const normaliseIban = (v = "") => String(v).replace(/\s+/g, "").toUpperCase();

// ISO 13616 mod-97 check — catches typos in the account part
const ibanChecksumOk = (iban) => {
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  const numeric = rearranged.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let remainder = 0;
  for (const ch of numeric) remainder = (remainder * 10 + Number(ch)) % 97;
  return remainder === 1;
};

const shape = (bank) =>
  bank && bank.iban
    ? {
        bankName: bank.bankName,
        accountTitle: bank.accountTitle,
        iban: bank.iban,
        accountNumber: bank.accountNumber || "",
        branchCode: bank.branchCode || "",
        updatedAt: bank.updatedAt,
      }
    : null;

// GET /api/doctor/me/bank
const getMyBankDetails = asyncHandler(async (req, res) => {
  const doctor = await Doctor.findOne({ userId: req.user._id }).select(
    "+bankDetails",
  );
  if (!doctor) throw new ApiError(404, "Doctor profile not found");

  res
    .status(200)
    .json(new ApiResponse(200, shape(doctor.bankDetails), "Bank details fetched"));
});

// PUT /api/doctor/me/bank
const updateMyBankDetails = asyncHandler(async (req, res) => {
  const bankName = String(req.body.bankName || "").trim();
  const accountTitle = String(req.body.accountTitle || "").trim();
  const iban = normaliseIban(req.body.iban);
  const accountNumber = String(req.body.accountNumber || "").replace(/\s+/g, "");
  const branchCode = String(req.body.branchCode || "").trim();

  const errors = [];
  if (!bankName) errors.push("Bank name is required");
  if (accountTitle.length < 3 || accountTitle.length > 100)
    errors.push("Account title must be 3–100 characters");
  if (!PK_IBAN_RE.test(iban))
    errors.push("IBAN must be 24 characters, e.g. PK36SCBL0000001123456702");
  else if (!ibanChecksumOk(iban))
    errors.push("IBAN check digits don't match — please re-check the number");
  if (accountNumber && !/^\d{6,20}$/.test(accountNumber))
    errors.push("Account number must be 6–20 digits");
  if (branchCode && !/^\d{3,6}$/.test(branchCode))
    errors.push("Branch code must be 3–6 digits");

  if (errors.length) throw new ApiError(400, errors[0], errors);

  const doctor = await Doctor.findOne({ userId: req.user._id }).select(
    "+bankDetails",
  );
  if (!doctor) throw new ApiError(404, "Doctor profile not found");

  doctor.bankDetails = {
    bankName,
    accountTitle,
    iban,
    accountNumber,
    branchCode,
    updatedAt: new Date(),
  };
  await doctor.save();

  res
    .status(200)
    .json(new ApiResponse(200, shape(doctor.bankDetails), "Bank details saved"));
});

// GET /api/doctor/:id/bank  (admin only)
const getDoctorBankDetails = asyncHandler(async (req, res) => {
  const doctor = await Doctor.findById(req.params.id).select("+bankDetails");
  if (!doctor) throw new ApiError(404, "Doctor not found");

  res
    .status(200)
    .json(new ApiResponse(200, shape(doctor.bankDetails), "Bank details fetched"));
});

module.exports = {
  getMyBankDetails,
  updateMyBankDetails,
  getDoctorBankDetails,
};
