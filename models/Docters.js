const mongoose = require('mongoose');

const doctorSchema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    name: {
        type: String,
        required: true
    },
    speciality: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Speciality',
        required: false
    },
    superSpeciality: {
        type: String,
        required: false
    },
    email: {
        type: String,
        required: true,
        unique: true
    },
    phone: {
        type: String,
        required: true
    },
    address: {
        street: { type: String, required: false },
        city: { type: String, required: false }
    },
    consultationTime: {
        type: Number,
        default: 15, // Default 15 minutes
    },
    locations: [
        {
            name: { type: String, required: true },
            address: { type: String, required: false }, // Hospital/Clinic address text
            phone: { type: String, required: false }, // Hospital/Clinic number
            coordinates: {
                lat: { type: Number, required: false },
                lng: { type: Number, required: false }
            }
        }
    ],
    availability: [
        {
            day: {
                type: String,
                enum: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
                required: true
            },
            startTime: { type: String, required: true }, // HH:mm
            endTime: { type: String, required: true },   // HH:mm
            locationId: { type: mongoose.Schema.Types.ObjectId }, // References a location in the locations array
            appointmentType: {
                type: String,
                enum: ['online', 'inclinic'],
                default: 'inclinic'
            }
        }
    ],
    registrationDate: {
        type: Date,
        default: Date.now
    },
    education: [
        {
            degree: { type: String, required: true },
            institute: { type: String, required: true },
            startYear: { type: String, required: true },
            endYear: { type: String, required: true }
        }
    ],
    isAvailable: {
        type: Boolean,
        default: true
    },
    pmdcRegistrationNumber: {
        type: String,
        required: true
    },
    status: {
        type: String,
        enum: ['pending', 'inprogress', 'approved', 'away', 'in clinic', 'incomplete'],
        default: 'pending'
    },
    deleted: {
        type: Boolean,
        default: false
    },
    image: {
        type: String, // URL to the image
        required: false
    },
    experience: {
        type: Number, // Years of experience
        default: 0
    },
    averageRating: {
        type: Number,
        default: 0,
        min: 0,
        max: 5
    },
    numReviews: {
        type: Number,
        default: 0
    },
    leaves: [
        {
            type: Date // Dates when the doctor is not available
        }
    ],
    // Weekdays the doctor is off every week (e.g. "Friday")
    weeklyOffDays: {
        type: [{
            type: String,
            enum: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
        }],
        default: []
    },
    completenessScore: {
        type: Number,
        default: 0,
        min: 0,
        max: 100
    },
    about: {
        type: String,
        required: false
    },
    gender: {
        type: String,
        enum: ['Male', 'Female', 'Other'],
        required: false
    },
    languages: {
        type: [String],
        default: []
    },
    awards: [
        {
            name: { type: String },
            year: { type: String }
        }
    ],
    memberships: {
        type: [String],
        default: []
    },
    fees: {
        online: { type: Number, default: 0 },
        inclinic: { type: Number, default: 0 }
    },
    // Payout account. Hidden from every query unless explicitly selected
    // with .select("+bankDetails") — see controllers/bankDetailsController.js
    bankDetails: {
        type: new mongoose.Schema(
            {
                bankName: { type: String, trim: true },
                accountTitle: { type: String, trim: true },
                iban: { type: String, trim: true, uppercase: true },
                accountNumber: { type: String, trim: true },
                branchCode: { type: String, trim: true },
                updatedAt: { type: Date }
            },
            { _id: false }
        ),
        select: false
    }
});

const Doctor = mongoose.model('Doctor', doctorSchema);

module.exports = Doctor;