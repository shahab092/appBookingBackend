const Review = require('../models/Review');
const Appointment = require('../models/Appointment');
const asyncHandler = require("../utils/asyncHandler");
const ApiError = require("../utils/ApiError");
const ApiResponse = require("../utils/ApiResponse");

const createReview = asyncHandler(async (req, res) => {
    const { doctorId, appointmentId, ratings, comment } = req.body;
    const patientId = req.user._id;

    if (!doctorId || !appointmentId || !ratings || !ratings.overall) {
        throw new ApiError(400, "Doctor ID, Appointment ID, and ratings are required");
    }

    // Verify appointment belongs to patient and is completed
    const appointment = await Appointment.findOne({ _id: appointmentId, patientId, doctorId });
    if (!appointment) {
        throw new ApiError(404, "Appointment not found for this doctor and patient");
    }
    if (appointment.status !== 'completed') {
        throw new ApiError(400, "You can only review completed appointments");
    }

    // Check if patient already reviewed this appointment
    const existingReview = await Review.findOne({ appointmentId });
    if (existingReview) {
        throw new ApiError(400, "You have already reviewed this appointment");
    }

    const review = await Review.create({
        appointmentId,
        doctorId,
        patientId,
        ratings: cleanRatings(ratings),
        comment: comment ? String(comment).trim().slice(0, 1000) : undefined
    });

    res.status(201).json(
        new ApiResponse(201, review, "Review submitted successfully")
    );
});

// Keep only valid 1–5 ratings; "overall" is required.
const cleanRatings = (ratings = {}) => {
    const out = {};
    ["overall", "waitTime", "bedsideManner", "clinicEnvironment"].forEach((k) => {
        const v = Number(ratings[k]);
        if (Number.isInteger(v) && v >= 1 && v <= 5) out[k] = v;
    });
    if (!out.overall) throw new ApiError(400, "Overall rating (1-5) is required");
    return out;
};

// GET /api/reviews/me — the logged-in patient's own reviews
const getMyReviews = asyncHandler(async (req, res) => {
    const reviews = await Review.find({ patientId: req.user._id })
        .select("appointmentId doctorId ratings comment createdAt editedAt doctorReply")
        .sort({ createdAt: -1 });
    res.status(200).json(new ApiResponse(200, reviews, "My reviews fetched successfully"));
});

// PUT /api/reviews/:reviewId — patient edits their own review
const updateReview = asyncHandler(async (req, res) => {
    const { reviewId } = req.params;
    const { ratings, comment } = req.body;

    const review = await Review.findById(reviewId);
    if (!review) throw new ApiError(404, "Review not found");
    if (review.patientId.toString() !== req.user._id.toString()) {
        throw new ApiError(403, "You can only edit your own review");
    }

    if (ratings) review.ratings = cleanRatings(ratings);
    if (comment !== undefined) review.comment = String(comment).trim().slice(0, 1000);
    review.editedAt = Date.now();
    await review.save(); // post-save hook recalculates the doctor's average

    res.status(200).json(new ApiResponse(200, review, "Review updated successfully"));
});

const getDoctorReviews = asyncHandler(async (req, res) => {
    const { doctorId } = req.params;
    const reviews = await Review.find({ doctorId })
        .populate('patientId', 'name image')
        .sort({ createdAt: -1 });

    res.status(200).json(
        new ApiResponse(200, reviews, "Reviews fetched successfully")
    );
});

const replyToReview = asyncHandler(async (req, res) => {
    const { reviewId } = req.params;
    const { text } = req.body;
    
    // In a real app, verify that req.user is the doctor who owns the review
    // For now, assuming auth middleware handles it or we trust the logged-in doctor
    
    if (!text) {
        throw new ApiError(400, "Reply text is required");
    }

    const review = await Review.findById(reviewId);
    if (!review) {
        throw new ApiError(404, "Review not found");
    }

    review.doctorReply = {
        text,
        repliedAt: Date.now()
    };
    
    await review.save();

    res.status(200).json(
        new ApiResponse(200, review, "Reply added successfully")
    );
});

const upvoteReview = asyncHandler(async (req, res) => {
    const { reviewId } = req.params;
    
    const review = await Review.findByIdAndUpdate(
        reviewId,
        { $inc: { helpfulVotes: 1 } },
        { new: true }
    );

    if (!review) {
        throw new ApiError(404, "Review not found");
    }

    res.status(200).json(
        new ApiResponse(200, review, "Review upvoted successfully")
    );
});

module.exports = {
    getMyReviews,
    updateReview,
    createReview,
    getDoctorReviews,
    replyToReview,
    upvoteReview
};
