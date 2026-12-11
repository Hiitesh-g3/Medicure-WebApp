import { env } from "../config/env.js";
import Conversation from "../models/Conversation.js";
import Message from "../models/Message.js";
import ConsentRecord from "../models/ConsentRecord.js";
import PatientMemory from "../models/PatientMemory.js";

const STOP = new Set(
  "the a an and or of to in on for with my me i is are was what how why when which who this that about report reports please tell show explain".split(" ")
);
const COMPARE = /\b(compar\w*|previous|earlier|before|last|history|trend|change[ds]?|differen\w*|improv\w*|worse|progress\w*)\b/i;
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : undefined);
const words = (text) => (String(text).toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter((w) => !STOP.has(w));

export async function hasConsent(userId, patientId) {
  const latest = await ConsentRecord.findOne({ ownerUserId: userId, patientId }).sort({ at: -1, _id: -1 }).lean();
  return Boolean(latest?.granted);
}

/** Observed numeric change between the two most recent values of one test. No interpretation. */
function observedChange(values) {
  const [latest, previous] = values; // sorted newest first
  const a = Number.parseFloat(latest.value);
  const b = Number.parseFloat(previous.value);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  const delta = Math.round((a - b) * 1000) / 1000;
  return {
    type: "observed_change",
    name: latest.name,
    value: `${previous.value} -> ${latest.value} ${latest.unit || ""} (difference ${delta > 0 ? "+" : ""}${delta})`.replace(/\s+/g, " "),
    observedAt: `${day(previous.observedAt)} to ${day(latest.observedAt)}`,
    origin: "report_derived",
  };
}

/**
 * Picks the confirmed memories relevant to a question. Candidates, superseded and deleted
 * memories are never used. Pure function so it is easy to test.
 */
export function selectRelevantMemories(question, memories, { max = 20 } = {}) {
  const confirmed = memories.filter((m) => m.status === "confirmed");
  const q = new Set(words(question));
  const comparing = COMPARE.test(question);
  const picked = new Map();
  const add = (m) => picked.set(String(m._id), m);

  // safety-relevant facts always travel with the question
  confirmed.filter((m) => ["allergy", "condition", "medication"].includes(m.type)).slice(0, 10).forEach(add);

  const labs = confirmed.filter((m) => m.type === "lab_value");
  const byName = new Map();
  for (const m of labs) {
    const key = m.name.toLowerCase();
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(m);
  }
  for (const list of byName.values()) list.sort((a, b) => new Date(b.observedAt || 0) - new Date(a.observedAt || 0));

  const mentioned = [...byName.entries()].filter(([name]) => words(name).some((w) => q.has(w)));
  const targets = mentioned.length ? mentioned : comparing ? [...byName.entries()] : [];
  const changes = [];
  for (const [, list] of targets) {
    list.slice(0, comparing ? 4 : 2).forEach(add);
    if (comparing && list.length >= 2) {
      const change = observedChange(list);
      if (change) changes.push(change);
    }
  }
  confirmed
    .filter((m) => !["lab_value", "allergy", "condition", "medication"].includes(m.type))
    .filter((m) => words(`${m.name} ${m.value || ""}`).some((w) => q.has(w)))
    .forEach(add);

  const out = [...picked.values()].slice(0, max).map((m) => ({
    type: m.type,
    name: m.name,
    value: m.value,
    unit: m.unit,
    observedAt: day(m.observedAt),
    origin: m.origin,
  }));
  return [...out, ...changes].slice(0, max + changes.length);
}

/** Memories for a chat turn. Empty unless the user gave consent. */
export async function memoriesForQuestion(userId, patientId, question) {
  if (!(await hasConsent(userId, patientId))) return [];
  const all = await PatientMemory.find({ ownerUserId: userId, patientId, status: "confirmed" }).lean();
  return selectRelevantMemories(question, all);
}

/** Removes everything derived from a deleted report (values are scrubbed, not just hidden). */
export async function onReportDeleted(report) {
  await scrubMemories({ ownerUserId: report.ownerUserId, "source.reportId": report._id, status: { $ne: "deleted" } });
}

const SCRUB = { value: "", unit: "", referenceRange: "", name: "", "source.evidence": "" };

/** Permanently wipes the content of memories but keeps an id-only tombstone for audit. */
export async function scrubMemories(filter) {
  return PatientMemory.updateMany(filter, {
    $set: { status: "deleted", deletedAt: new Date() },
    $unset: SCRUB,
  });
}

/** Deleting a memory also wipes the older versions it superseded (its whole correction chain). */
export async function deleteMemoryChain(memory) {
  const ids = [memory._id];
  let current = memory;
  while (current.supersedes) {
    const prev = await PatientMemory.findOne({ _id: current.supersedes, ownerUserId: memory.ownerUserId });
    if (!prev) break;
    ids.push(prev._id);
    current = prev;
  }
  await scrubMemories({ _id: { $in: ids }, ownerUserId: memory.ownerUserId });
}

export async function recordConsent(userId, patientId, granted) {
  return ConsentRecord.create({ ownerUserId: userId, patientId, granted });
}

/** Creates a corrected version; the old one stays as history with status "superseded". */
export async function supersedeMemory(old, changes) {
  const next = await PatientMemory.create({
    ownerUserId: old.ownerUserId,
    patientId: old.patientId,
    type: old.type,
    name: changes.name ?? old.name,
    value: changes.value ?? old.value,
    unit: changes.unit ?? old.unit,
    referenceRange: old.referenceRange,
    observedAt: changes.observedAt ?? old.observedAt,
    source: { ...old.source.toObject(), kind: "user_confirmed" },
    origin: "patient_reported",
    confidence: 1,
    status: "confirmed",
    supersedes: old._id,
  });
  old.status = "superseded";
  await old.save();
  return next;
}

/** Applies the retention policy. Returns how many records were removed. */
export async function applyRetention(now = new Date()) {
  const out = { memories: 0, conversations: 0 };
  const dayMs = 24 * 60 * 60 * 1000;
  if (env.retention.memoryDays > 0) {
    const cutoff = new Date(now.getTime() - env.retention.memoryDays * dayMs);
    const res = await scrubMemories({ status: { $ne: "deleted" }, createdAt: { $lt: cutoff } });
    out.memories = res.modifiedCount;
  }
  if (env.retention.conversationDays > 0) {
    const cutoff = new Date(now.getTime() - env.retention.conversationDays * dayMs);
    const old = await Conversation.find({ lastMessageAt: { $lt: cutoff } }).select("_id");
    const ids = old.map((c) => c._id);
    await Message.deleteMany({ conversationId: { $in: ids } });
    await Conversation.deleteMany({ _id: { $in: ids } });
    out.conversations = ids.length;
  }
  return out;
}
