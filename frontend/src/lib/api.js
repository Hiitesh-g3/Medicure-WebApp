import { axiosInstance } from "./axios";

export const getAuthUser = async () => {
  try {
    const response = await axiosInstance.get("/auth/me");
    return response.data;
  } catch {
    return null;
  }
};

export const logoutUser = async () => {
  const response = await axiosInstance.post("/auth/logout");
  return response.data;
};

export const fetchPredictionHistory = async () => {
  try {
    const res = await axiosInstance.get("/prediction/history");
    return res.data;
  } catch {
    return null;
  }
};

// Queues the analysis; the server answers right away with a job id (HTTP 202).
export const predictMedicineFromImage = async (formData) => {
  try {
    const res = await axiosInstance.post("/medicure/analyze", formData, {
      headers: { "Content-Type": "multipart/form-data" },
    });
    return res.data;
  } catch (error) {
    return { success: false, message: error.response?.data?.message || "Upload failed" };
  }
};

export const getJob = async (jobId) => {
  const res = await axiosInstance.get(`/jobs/${jobId}`);
  return res.data.data;
};

// Manual lookup runs against the drug catalog and is mapped to the same shape as an image scan.
export const predictMedicineFromText = async (manualQuery) => {
  try {
    const res = await axiosInstance.post("/pill/manual", { name: manualQuery.trim() });
    const med = res.data?.results?.[0];
    if (!med) return null;
    return {
      success: true,
      result: {
        medicine_name: med.brand_name,
        brand_name: med.brand_name,
        generic_name: med.generic_name,
        composition: (med.active_ingredients || [])
          .map((i) => `${i.name}${i.amount_mg ? ` ${i.amount_mg} mg` : ""}`)
          .join(", "),
        uses: med.description,
        side_effects: (med.side_effects || []).join(", "),
        precautions: "",
        drug_interactions: "",
        notes: "Information from the MediCure drug catalog.",
        alternatives: (med.jan_aushadhi_alternatives || []).map((p) => ({
          name: `Jan Aushadhi (${p.vendor})`,
          availability: "Jan Aushadhi Kendra",
          price_comparison: `₹${p.price_inr}`,
          notes: "",
        })),
      },
    };
  } catch {
    return null;
  }
};

// ---- Reports -------------------------------------------------------------
export const listReports = async () => (await axiosInstance.get("/reports")).data.data;

export const uploadReport = async ({ file, reportDate }) => {
  const form = new FormData();
  form.append("file", file);
  if (reportDate) form.append("reportDate", reportDate);
  const res = await axiosInstance.post("/reports", form, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return res.data;
};

export const deleteReport = async (id) => (await axiosInstance.delete(`/reports/${id}`)).data;
export const retryReport = async (id) => (await axiosInstance.post(`/reports/${id}/retry`)).data;

// ---- Chat ----------------------------------------------------------------
export const getChatProvider = async () => (await axiosInstance.get("/chat/provider")).data;
export const listConversations = async () => (await axiosInstance.get("/chat/conversations")).data.data;
export const createConversation = async (body = {}) =>
  (await axiosInstance.post("/chat/conversations", body)).data.data;
export const getConversation = async (id) => (await axiosInstance.get(`/chat/conversations/${id}`)).data;
export const deleteConversation = async (id) =>
  (await axiosInstance.delete(`/chat/conversations/${id}`)).data;
export const sendMessage = async (id, content) =>
  (await axiosInstance.post(`/chat/conversations/${id}/messages`, { content })).data;

// ---- Health memory -------------------------------------------------------
export const getConsent = async () => (await axiosInstance.get("/memory/consent")).data;
export const setConsent = async (granted, deleteExisting = false) =>
  (await axiosInstance.put("/memory/consent", { granted, deleteExisting })).data;
export const listMemories = async () => (await axiosInstance.get("/memory")).data.data;
export const addMemory = async (body) => (await axiosInstance.post("/memory", body)).data.data;
export const correctMemory = async (id, body) => (await axiosInstance.patch(`/memory/${id}`, body)).data.data;
export const confirmMemory = async (id) => (await axiosInstance.post(`/memory/${id}/confirm`)).data.data;
export const deleteMemory = async (id) => (await axiosInstance.delete(`/memory/${id}`)).data;
export const deleteAllMemories = async () => (await axiosInstance.delete("/memory")).data;
export const getLabTimeline = async (name) =>
  (await axiosInstance.get(`/memory/labs/${encodeURIComponent(name)}/timeline`)).data;

export const listPatients = async () => (await axiosInstance.get("/patients")).data.data;

export const createPatient = async (body) => (await axiosInstance.post("/patients", body)).data.data;
