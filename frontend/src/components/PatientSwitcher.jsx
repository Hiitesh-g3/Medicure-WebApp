import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createPatient, listPatients } from "../lib/api";
import { usePatient } from "../store/usePatient";

// Lets a user act on behalf of a family member's profile. Data is kept per profile.
const PatientSwitcher = () => {
  const queryClient = useQueryClient();
  const { patientId, setPatientId } = usePatient();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");

  const { data: patients = [] } = useQuery({ queryKey: ["patients"], queryFn: listPatients });

  // Fall back to the first profile when nothing (or a stale id) is selected.
  useEffect(() => {
    if (patients.length && !patients.some((p) => p._id === patientId)) {
      setPatientId(patients[0]._id);
    }
  }, [patients, patientId, setPatientId]);

  const select = (id) => {
    setPatientId(id);
    queryClient.invalidateQueries();
  };

  const add = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    const created = await createPatient({ displayName: name.trim() });
    await queryClient.invalidateQueries({ queryKey: ["patients"] });
    setName("");
    setAdding(false);
    select(created._id);
  };

  return (
    <div className="flex items-center gap-1 text-sm">
      <select
        aria-label="Patient profile"
        className="rounded bg-white/20 px-2 py-1 text-white"
        value={patientId ?? ""}
        onChange={(e) => select(e.target.value)}
      >
        {patients.map((p) => (
          <option key={p._id} value={p._id} className="text-black">
            {p.displayName}
          </option>
        ))}
      </select>
      {adding ? (
        <form onSubmit={add} className="flex gap-1">
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name"
            maxLength={80}
            className="w-24 rounded px-2 py-1 text-black"
          />
          <button className="rounded bg-white/30 px-2">Add</button>
        </form>
      ) : (
        <button onClick={() => setAdding(true)} className="rounded bg-white/20 px-2 py-1" title="Add a profile">
          +
        </button>
      )}
    </div>
  );
};

export default PatientSwitcher;
