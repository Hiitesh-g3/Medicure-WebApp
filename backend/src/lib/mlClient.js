import axios from "axios";
import FormData from "form-data";
import { env } from "../config/env.js";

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
