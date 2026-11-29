import mongoose from 'mongoose';

const orgSchema = new mongoose.Schema({
  sqliteId: { type: Number, unique: true, index: true },
  name: String,
  domain: String,
  registration_number: String,
  industry: String,
  verification_status: String,
  is_blacklisted: Boolean,
  verified_at: String,
  created_at: String,
});

const userSchema = new mongoose.Schema({
  sqliteId: { type: Number, unique: true, index: true },
  email: { type: String, unique: true, index: true },
  full_name: String,
  role: String,
  organization_id: Number,
  candidate_code: String,
  phone: String,
  title_or_campus: String,
  gender: String,
  profession: String,
  bio: String,
  credential_doc_name: String,
  email_verified: { type: Boolean, default: false },
  consent_allow_offer_check: Boolean,
  consent_allow_comp_details: Boolean,
  is_blacklisted: Boolean,
  created_at: String,
});

const offerSchema = new mongoose.Schema({
  sqliteId: { type: Number, unique: true, index: true },
  offer_code: { type: String, unique: true, index: true },
  candidate_id: Number,
  candidate_email: String,
  candidate_name: String,
  company_id: Number,
  company_name: String,
  role_title: String,
  location: String,
  ctc_amount: Number,
  fixed_amount: Number,
  variable_amount: Number,
  currency: String,
  joining_date: String,
  source_type: String,
  verification_status: String,
  offer_status: String,
  document_hash: String,
  digital_signature: String,
  ai_risk_score: Number,
  ai_flags_json: String,
  verification_notes: String,
  share_comp_consent: Boolean,
  created_at: String,
  updated_at: String,
});

const ledgerSchema = new mongoose.Schema({
  sqliteId: { type: Number, unique: true, index: true },
  offer_id: Number,
  offer_code: String,
  actor_user_id: Number,
  actor_name: String,
  actor_role: String,
  action: String,
  details: String,
  prev_hash: String,
  entry_hash: String,
  created_at: String,
});

const fraudReportSchema = new mongoose.Schema({
  sqliteId: { type: Number, unique: true, index: true },
  report_code: { type: String, unique: true },
  reporter_user_id: Number,
  reporter_name: String,
  reporter_role: String,
  target_type: String,
  target_id: Number,
  target_label: String,
  offer_code: String,
  reason_category: String,
  description: String,
  evidence_hash: String,
  status: String,
  admin_decision_reason: String,
  created_at: String,
});

const blacklistSchema = new mongoose.Schema({
  sqliteId: { type: Number, unique: true, index: true },
  entity_type: String,
  entity_id: Number,
  entity_label: String,
  entity_identifier: String,
  fraud_report_id: Number,
  reason: String,
  status: String,
  appeal_text: String,
  appeal_decision_reason: String,
  created_at: String,
  updated_at: String,
});

const emailOtpSchema = new mongoose.Schema({
  email: { type: String, index: true },
  otp_hash: String,
  expires_at: Date,
  verified: { type: Boolean, default: false },
  created_at: { type: Date, default: Date.now },
});

const recruitmentSchema = new mongoose.Schema({
  sqliteId: { type: Number, unique: true, index: true },
  company_id: Number,
  company_name: String,
  posted_by_user_id: Number,
  title: String,
  profession: String,
  job_type: String,
  location: String,
  comp_range: String,
  description: String,
  skills_csv: String,
  banner_theme: String,
  status: String,
  created_at: String,
});

const jobApplicationSchema = new mongoose.Schema({
  sqliteId: { type: Number, unique: true, index: true },
  recruitment_id: Number,
  candidate_id: Number,
  company_id: Number,
  company_name: String,
  profession: String,
  applicant_name: String,
  applicant_email: String,
  applicant_phone: String,
  applicant_gender: String,
  applicant_description: String,
  resume_filename: String,
  resume_hash: String,
  status: String,
  hr_message: String,
  created_at: String,
});

export const MongoOrganization = mongoose.models.Organization || mongoose.model('Organization', orgSchema);
export const MongoUser = mongoose.models.User || mongoose.model('User', userSchema);
export const MongoOffer = mongoose.models.Offer || mongoose.model('Offer', offerSchema);
export const MongoAuditLedger = mongoose.models.AuditLedger || mongoose.model('AuditLedger', ledgerSchema);
export const MongoFraudReport = mongoose.models.FraudReport || mongoose.model('FraudReport', fraudReportSchema);
export const MongoBlacklistEntry = mongoose.models.BlacklistEntry || mongoose.model('BlacklistEntry', blacklistSchema);
export const MongoEmailOtp = mongoose.models.EmailOtp || mongoose.model('EmailOtp', emailOtpSchema);
export const MongoRecruitment = mongoose.models.Recruitment || mongoose.model('Recruitment', recruitmentSchema);
export const MongoJobApplication = mongoose.models.JobApplication || mongoose.model('JobApplication', jobApplicationSchema);

let mongoState = {
  configured: false,
  connected: false,
  lastError: null,
  host: null,
};

export function getMongoStatus() {
  return { ...mongoState };
}

export async function connectMongo() {
  const uri = process.env.MONGODB_URI || '';
  if (!uri || uri.includes('<db_password>')) {
    mongoState = {
      configured: false,
      connected: false,
      lastError: uri.includes('<db_password>')
        ? 'MONGODB_URI still contains <db_password> placeholder in .env'
        : 'MONGODB_URI not configured',
      host: null,
    };
    return false;
  }

  mongoState.configured = true;
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 6000 });
    mongoState.connected = true;
    mongoState.lastError = null;
    mongoState.host = mongoose.connection.host;
    console.log(`MongoDB Atlas connected: ${mongoose.connection.host}`);
    return true;
  } catch (err) {
    mongoState.connected = false;
    mongoState.lastError = err.message;
    console.warn(`MongoDB Atlas connection unavailable (using local SQLite): ${err.message}`);
    return false;
  }
}

export async function syncAllToMongo(db) {
  if (!mongoState.connected) return;
  try {
    const orgs = db.prepare('SELECT * FROM organizations').all();
    for (const o of orgs) {
      await MongoOrganization.updateOne(
        { sqliteId: o.id },
        { $set: { ...o, sqliteId: o.id, is_blacklisted: Boolean(o.is_blacklisted) } },
        { upsert: true }
      );
    }

    const users = db.prepare('SELECT * FROM users').all();
    for (const u of users) {
      const { password_hash, ...safeUser } = u;
      await MongoUser.updateOne(
        { sqliteId: u.id },
        {
          $set: {
            ...safeUser,
            sqliteId: u.id,
            email_verified: Boolean(u.email_verified),
            consent_allow_offer_check: Boolean(u.consent_allow_offer_check),
            consent_allow_comp_details: Boolean(u.consent_allow_comp_details),
            is_blacklisted: Boolean(u.is_blacklisted),
          },
        },
        { upsert: true }
      );
    }

    const offers = db.prepare('SELECT * FROM offers').all();
    for (const o of offers) {
      await MongoOffer.updateOne(
        { sqliteId: o.id },
        { $set: { ...o, sqliteId: o.id, share_comp_consent: Boolean(o.share_comp_consent) } },
        { upsert: true }
      );
    }

    const ledgerRows = db.prepare('SELECT * FROM audit_ledger').all();
    for (const l of ledgerRows) {
      await MongoAuditLedger.updateOne({ sqliteId: l.id }, { $set: { ...l, sqliteId: l.id } }, { upsert: true });
    }

    const reports = db.prepare('SELECT * FROM fraud_reports').all();
    for (const r of reports) {
      await MongoFraudReport.updateOne({ sqliteId: r.id }, { $set: { ...r, sqliteId: r.id } }, { upsert: true });
    }

    const bls = db.prepare('SELECT * FROM blacklist_entries').all();
    for (const b of bls) {
      await MongoBlacklistEntry.updateOne({ sqliteId: b.id }, { $set: { ...b, sqliteId: b.id } }, { upsert: true });
    }

    const recs = db.prepare('SELECT * FROM recruitments').all();
    for (const r of recs) {
      await MongoRecruitment.updateOne({ sqliteId: r.id }, { $set: { ...r, sqliteId: r.id } }, { upsert: true });
    }

    const apps = db.prepare('SELECT * FROM job_applications').all();
    for (const a of apps) {
      await MongoJobApplication.updateOne({ sqliteId: a.id }, { $set: { ...a, sqliteId: a.id } }, { upsert: true });
    }
  } catch (err) {
    console.warn('MongoDB sync warning:', err.message);
  }
}
