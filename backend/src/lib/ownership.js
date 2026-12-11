import mongoose from "mongoose";

/**
 * Single choke point for reading user-owned data.
 * Every query carries ownerUserId, so a record that belongs to someone else
 * is indistinguishable from one that does not exist (404 in both cases).
 */
export class NotFoundError extends Error {
  constructor(message = "Not found") {
    super(message);
    this.name = "NotFoundError";
    this.status = 404;
  }
}

const OBJECT_ID = /^[a-f\d]{24}$/i;

export const isObjectId = (value) =>
  (typeof value === "string" && OBJECT_ID.test(value)) ||
  value instanceof mongoose.Types.ObjectId;

const requireUser = (userId) => {
  if (!userId) throw new Error("userId is required for owned queries");
};

export async function findOwned(Model, id, userId, { patientId, filter = {} } = {}) {
  requireUser(userId);
  if (!isObjectId(id)) throw new NotFoundError();
  const query = { ...filter, _id: id, ownerUserId: userId };
  if (patientId) query.patientId = patientId;
  const doc = await Model.findOne(query);
  if (!doc) throw new NotFoundError();
  return doc;
}

export async function listOwned(
  Model,
  userId,
  { patientId, filter = {}, sort = { _id: -1 }, limit = 100 } = {}
) {
  requireUser(userId);
  const query = { ...filter, ownerUserId: userId };
  if (patientId) query.patientId = patientId;
  return Model.find(query).sort(sort).limit(limit).lean();
}

export async function createOwned(Model, userId, data) {
  requireUser(userId);
  return Model.create({ ...data, ownerUserId: userId });
}

export async function deleteOwned(Model, id, userId, options) {
  const doc = await findOwned(Model, id, userId, options);
  await doc.deleteOne();
  return doc;
}
