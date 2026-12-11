import mongoose from "mongoose";
import bcrypt from "bcryptjs";

const { Schema } = mongoose;

const AuthProviderSchema = new Schema(
  {
    provider: { type: String, enum: ["local", "google"], required: true },
    providerId: { type: String, default: "" },
    linkedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const UserSchema = new Schema(
  {
    fullName: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, select: false },
    authProviders: { type: [AuthProviderSchema], default: [] },
    profilePicture: { type: String, default: "" },
    role: { type: String, enum: ["user", "admin"], default: "user" },
    // ids of the records this user was migrated from (see scripts/migrate-users.js)
    legacy: {
      userId: { type: Schema.Types.ObjectId },
      gUserId: { type: Schema.Types.ObjectId },
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret) => {
        delete ret.passwordHash;
        delete ret.legacy;
        delete ret.__v;
        return ret;
      },
    },
  }
);

UserSchema.methods.setPassword = async function (plain) {
  this.passwordHash = await bcrypt.hash(plain, 10);
};

UserSchema.methods.matchPassword = async function (plain) {
  if (!this.passwordHash) return false;
  return bcrypt.compare(plain, this.passwordHash);
};

UserSchema.methods.hasProvider = function (provider) {
  return this.authProviders.some((p) => p.provider === provider);
};

export default mongoose.models.User || mongoose.model("User", UserSchema);
