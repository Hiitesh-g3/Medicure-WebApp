import axios from "axios";
import FormData from "form-data";
import { env } from "../config/env.js";

const internalHeaders = (userId, patientId) => ({
  "X-Internal-Token": env.mlInternalToken,
  "X-User-Id": String(userId),
  "X-Patient-Id": String(patientId),
});

// The ML service is internal: every call carries a shared secret and the
// authenticated owner, which comes from the session and never from the browser.
export async function analyzeImage({ buffer, filename, mimetype, userId, patientId }) {
  const form = new FormData();
  form.append("file", buffer, { filename, contentType: mimetype });
  const res = await axios.post(`${env.mlServiceUrl}/analyze-image`, form, {
    headers: {
      ...form.getHeaders(),
      "X-Internal-Token": env.mlInternalToken,
      "X-User-Id": String(userId),
      "X-Patient-Id": String(patientId),
    },
    timeout: env.mlTimeoutMs,
    maxBodyLength: Infinity,
  });
  return res.data;
}

export async function ingestReport({ buffer, filename, mimetype, userId, patientId, reportId, reportName, reportDate }) {
  const form = new FormData();
  form.append("file", buffer, { filename, contentType: mimetype });
  form.append("report_id", String(reportId));
  form.append("report_name", reportName);
  if (reportDate) form.append("report_date", reportDate);
  const res = await axios.post(`${env.mlServiceUrl}/reports/ingest`, form, {
    headers: { ...form.getHeaders(), ...internalHeaders(userId, patientId) },
    timeout: env.mlTimeoutMs,
    maxBodyLength: Infinity,
  });
  return res.data;
}

export async function deleteReportChunks({ userId, patientId, reportId }) {
  await axios.delete(`${env.mlServiceUrl}/reports/${encodeURIComponent(String(reportId))}`, {
    headers: internalHeaders(userId, patientId),
    timeout: 30000,
  });
}

export async function chatAnswer({ userId, patientId, question, history, summary, memories, reportIds }) {
  const res = await axios.post(
    `${env.mlServiceUrl}/chat/answer`,
    { question, history, summary, memories, report_ids: reportIds?.length ? reportIds : null },
    { headers: internalHeaders(userId, patientId), timeout: 120000 }
  );
  return res.data;
}

export async function summarizeMessages({ userId, patientId, previous, messages }) {
  const res = await axios.post(
    `${env.mlServiceUrl}/chat/summarize`,
    { previous, messages },
    { headers: internalHeaders(userId, patientId), timeout: 120000 }
  );
  return res.data.summary;
}

export async function getProviderInfo() {
  const res = await axios.get(`${env.mlServiceUrl}/provider`, {
    headers: { "X-Internal-Token": env.mlInternalToken },
    timeout: 10000,
  });
  return res.data;
}

export async function extractReportMemories({ userId, patientId, reportId }) {
  const res = await axios.post(
    `${env.mlServiceUrl}/memory/extract-report`,
    { report_id: String(reportId) },
    { headers: internalHeaders(userId, patientId), timeout: 180000 }
  );
  return res.data.candidates;
}

export async function extractMessageMemories({ userId, patientId, text }) {
  const res = await axios.post(
    `${env.mlServiceUrl}/memory/extract-message`,
    { text },
    { headers: internalHeaders(userId, patientId), timeout: 120000 }
  );
  return res.data.candidates;
}
