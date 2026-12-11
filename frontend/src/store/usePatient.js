import { create } from "zustand";

const KEY = "medicure.patientId";

// The selected patient profile; sent to the API as X-Patient-Id on every request.
export const usePatient = create((set) => ({
  patientId: localStorage.getItem(KEY) || null,
  setPatientId: (id) => {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
    set({ patientId: id || null });
  },
}));
