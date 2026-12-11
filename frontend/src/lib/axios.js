import axios from "axios";

// An empty VITE_API_BASE_URL means "same origin" (production behind the nginx proxy).
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3001";

export const axiosInstance = axios.create({
  baseURL: `${API_BASE_URL}/api`,
  withCredentials: true,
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
    return Promise.reject(error);
  }
);
