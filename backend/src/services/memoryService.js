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
  await PatientMemory.updateMany(
    { ownerUserId: report.ownerUserId, "source.reportId": report._id },
    {
      $set: { status: "deleted", deletedAt: new Date() },
      $unset: { value: "", unit: "", referenceRange: "", name: "", "source.evidence": "" },
    },
    { strict: false }
  );
}
