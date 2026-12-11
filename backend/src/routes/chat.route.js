import express from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { audit } from "../lib/audit.js";
import { chatAnswer, getProviderInfo, summarizeMessages } from "../lib/mlClient.js";
import { findOwned, listOwned } from "../lib/ownership.js";
import { resolvePatient } from "../middlewares/patient.middleware.js";
import { validateBody } from "../middlewares/validate.js";
import Conversation from "../models/Conversation.js";
import Message from "../models/Message.js";
import Report from "../models/Report.js";
import { QUEUES } from "../lib/queue.js";
import { enqueueTask } from "../services/jobService.js";
import { hasConsent, memoriesForQuestion } from "../services/memoryService.js";

// only messages that state something about the patient are worth a memory-extraction pass
const SELF_STATEMENT = /\b(allerg\w*|i have|i am on|i take|i'm taking|taking|prescribed|diagnosed|suffer\w*|history of)\b/i;

const router = express.Router();

const createSchema = z.object({
  title: z.string().trim().max(120).optional(),
  reportIds: z.array(z.string()).max(20).optional(),
});
const messageSchema = z.object({
  content: z.string().trim().min(1, "Message cannot be empty").max(env.chat.maxMessageChars),
});

const messageView = (m) => ({
  id: m._id,
  role: m.role,
  content: m.content,
  citations: m.citations,
  grounded: m.grounded,
  provider: m.provider,
  model: m.model,
  createdAt: m.createdAt,
});

router.get("/provider", async (_req, res) => {
  try {
    res.json(await getProviderInfo());
  } catch {
    res.status(502).json({ message: "Assistant is unavailable" });
  }
});

router.post("/conversations", resolvePatient, validateBody(createSchema), async (req, res, next) => {
  try {
    const reportIds = req.body.reportIds || [];
    // every scoped report must belong to this user and patient
    for (const id of reportIds) await findOwned(Report, id, req.user._id, { patientId: req.patient._id });
    const conv = await Conversation.create({
      ownerUserId: req.user._id,
      patientId: req.patient._id,
      title: req.body.title || "New conversation",
      reportIds,
    });
    res.status(201).json({ data: conv });
  } catch (err) {
    next(err);
  }
});

router.get("/conversations", resolvePatient, async (req, res, next) => {
  try {
    const data = await listOwned(Conversation, req.user._id, {
      patientId: req.patient._id,
      sort: { lastMessageAt: -1 },
      limit: 50,
    });
    res.json({ data });
  } catch (err) {
    next(err);
  }
});

// Resuming after a refresh: the full stored history comes back from the database.
router.get("/conversations/:id", async (req, res, next) => {
  try {
    const conv = await findOwned(Conversation, req.params.id, req.user._id);
    const messages = await Message.find({ conversationId: conv._id, ownerUserId: req.user._id }).sort({ createdAt: 1 });
    await audit(req, "read", "Conversation", conv._id);
    res.json({ data: conv, messages: messages.map(messageView) });
  } catch (err) {
    next(err);
  }
});

router.delete("/conversations/:id", async (req, res, next) => {
  try {
    const conv = await findOwned(Conversation, req.params.id, req.user._id);
    await Message.deleteMany({ conversationId: conv._id, ownerUserId: req.user._id });
    await conv.deleteOne();
    await audit(req, "delete", "Conversation", conv._id);
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

/**
 * Folds messages older than the live window into the rolling summary, so context stays bounded
 * without losing earlier turns. Returns the messages still sent verbatim.
 */
async function buildContext(conv, userId) {
  const query = { conversationId: conv._id, ownerUserId: userId };
  if (conv.summarizedUpTo) query.createdAt = { $gt: conv.summarizedUpTo };
  const live = await Message.find(query).sort({ createdAt: 1 });
  const window = env.chat.windowMessages;
  if (live.length <= window) return live;

  const keep = Math.max(2, Math.floor(window / 2));
  const old = live.slice(0, live.length - keep);
  try {
    conv.summary = await summarizeMessages({
      userId,
      patientId: conv.patientId,
      previous: conv.summary,
      messages: old.map((m) => ({ role: m.role, content: m.content })),
    });
    conv.summarizedUpTo = old[old.length - 1].createdAt;
    await conv.save();
    return live.slice(-keep);
  } catch (err) {
    console.error("conversation summary failed:", err.message);
    return live.slice(-window); // degrade to a plain window
  }
}

router.post("/conversations/:id/messages", validateBody(messageSchema), async (req, res, next) => {
  try {
    const conv = await findOwned(Conversation, req.params.id, req.user._id);
    const base = { ownerUserId: req.user._id, patientId: conv.patientId, conversationId: conv._id };

    const history = await buildContext(conv, req.user._id);
    const memories = await memoriesForQuestion(req.user._id, conv.patientId, req.body.content);

    let answer;
    try {
      answer = await chatAnswer({
        userId: req.user._id,
        patientId: conv.patientId,
        question: req.body.content,
        history: history.map((m) => ({ role: m.role, content: m.content })),
        summary: conv.summary,
        memories,
        reportIds: conv.reportIds.map(String),
      });
    } catch (err) {
      console.error("chat answer failed:", err.message);
      return res.status(502).json({ message: "The assistant could not answer right now. Please try again." });
    }

    const userMessage = await Message.create({ ...base, role: "user", content: req.body.content });
    const assistantMessage = await Message.create({
      ...base,
      role: "assistant",
      content: answer.answer,
      citations: answer.citations,
      grounded: answer.grounded,
      provider: answer.provider,
      model: answer.model,
    });

    if (conv.title === "New conversation") conv.title = req.body.content.slice(0, 60);
    conv.lastMessageAt = new Date();
    await conv.save();
    await audit(req, "chat", "Conversation", conv._id);

    if (SELF_STATEMENT.test(req.body.content) && (await hasConsent(req.user._id, conv.patientId))) {
      await enqueueTask({
        userId: req.user._id,
        patientId: conv.patientId,
        type: QUEUES.MEMORY_EXTRACT,
        key: `message:${userMessage._id}`,
        payload: { messageId: String(userMessage._id) },
      }).catch((e) => console.error("memory enqueue failed:", e.message));
    }

    res.json({ user: messageView(userMessage), assistant: messageView(assistantMessage) });
  } catch (err) {
    next(err);
  }
});

export default router;
