import axios from "axios";
import { usePatient } from "../store/usePatient";
import { useNotice } from "../store/useNotice";

// An empty VITE_API_BASE_URL means "same origin" (production behind the nginx proxy).
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3001";

export const axiosInstance = axios.create({
  baseURL: `${API_BASE_URL}/api`,
  withCredentials: true,
});

axiosInstance.interceptors.request.use((config) => {
  const patientId = usePatient.getState().patientId;
  if (patientId) config.headers["X-Patient-Id"] = patientId;
  return config;
});

// When the short-lived access token expires, rotate it once through the refresh
// cookie and replay the request. Concurrent 401s share a single refresh call.
let refreshing = null;

axiosInstance.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;
    const isAuthCall = original?.url?.startsWith("/auth/");
    if (error.response?.status === 401 && original && !original._retried && !isAuthCall) {
      original._retried = true;
      refreshing ??= axiosInstance.post("/auth/refresh").finally(() => (refreshing = null));
      try {
        await refreshing;
        return axiosInstance(original);
      } catch {
        return Promise.reject(error);
      }
    }
    if (error.response?.status === 429) {
      const secs = Number(error.response.data?.retryAfterSeconds ?? error.response.headers?.["retry-after"]);
      useNotice
        .getState()
        .show(
          Number.isFinite(secs) && secs > 0
            ? `Too many requests. Please try again in ${secs} seconds.`
            : "Too many requests. Please slow down and try again shortly."
        );
    }
    return Promise.reject(error);
  }
);
