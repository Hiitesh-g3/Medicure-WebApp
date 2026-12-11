import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Brain, Check, Pencil, Trash2, X } from "lucide-react";
import {
  addMemory,
  confirmMemory,
  correctMemory,
  deleteAllMemories,
  deleteMemory,
  getConsent,
  getLabTimeline,
  listMemories,
  setConsent,
} from "../lib/api";

const TYPE_LABEL = {
  lab_value: "Lab values",
  allergy: "Allergies",
  condition: "Conditions",
  medication: "Medications",
  event: "Events",
  concern: "Concerns",
};

const sourceText = (m) => {
  if (m.source?.kind === "report") return `From a report${m.source.page ? `, page ${m.source.page}` : ""}`;
  if (m.source?.kind === "chat") return "Mentioned in a chat (needs your confirmation)";
  return "Entered or confirmed by you";
};
const dateText = (d) => (d ? new Date(d).toLocaleDateString() : "no date");

const MemoryRow = ({ m, onConfirm, onDelete, onSave }) => {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(m.value || "");
  const [timeline, setTimeline] = useState(null);

  const showTimeline = async () => setTimeline(timeline ? null : await getLabTimeline(m.name));

  return (
    <li className="bg-gray-800/60 border border-gray-700 rounded-xl p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-white font-medium">
            {m.name}
            {m.value && !editing && (
              <span className="text-blue-300"> · {m.value} {m.unit}</span>
            )}
            {m.status === "candidate" && (
              <span className="ml-2 text-xs bg-yellow-500/20 text-yellow-300 rounded px-2 py-0.5">needs confirmation</span>
            )}
            {m.status === "superseded" && (
              <span className="ml-2 text-xs bg-gray-600 text-gray-300 rounded px-2 py-0.5">replaced by a correction</span>
            )}
          </p>
          <p className="text-xs text-gray-400 mt-1">
            {sourceText(m)} · {m.origin === "patient_reported" ? "patient reported" : "report derived"} · {dateText(m.observedAt)}
            {m.referenceRange && ` · report range ${m.referenceRange}`}
          </p>
          {m.source?.evidence && <p className="text-xs text-gray-500 mt-1 italic">“{m.source.evidence}”</p>}
          {editing && (
            <div className="mt-2 flex gap-2">
              <input value={value} onChange={(e) => setValue(e.target.value)} className="bg-gray-700 text-white rounded px-2 py-1 w-40" aria-label="Corrected value" />
              <button onClick={() => { onSave(m.id, { value }); setEditing(false); }} className="bg-green-600 text-white rounded px-3 text-sm">Save correction</button>
              <button onClick={() => setEditing(false)} className="text-gray-400 text-sm">Cancel</button>
            </div>
          )}
          {timeline && (
            <div className="mt-3 text-sm text-gray-300">
              {timeline.data.map((p) => (
                <p key={p.id}>{dateText(p.observedAt)}: {p.value} {p.unit}</p>
              ))}
              {timeline.changes.map((c, i) => (
                <p key={i} className="text-gray-400">
                  Observed change {c.previous} → {c.current} {c.unit} ({c.difference > 0 ? "+" : ""}{c.difference})
                </p>
              ))}
              <p className="text-xs text-gray-500 mt-1">{timeline.note}</p>
            </div>
          )}
        </div>
        <div className="flex gap-1 shrink-0">
          {m.status === "candidate" && (
            <button onClick={() => onConfirm(m.id)} aria-label="Confirm" className="p-2 text-green-400 hover:bg-gray-700 rounded"><Check className="h-4 w-4" /></button>
          )}
          {m.type === "lab_value" && m.status === "confirmed" && (
            <button onClick={showTimeline} className="text-xs text-blue-300 px-2">History</button>
          )}
          {m.status !== "superseded" && (
            <button onClick={() => setEditing(!editing)} aria-label="Correct" className="p-2 text-gray-400 hover:bg-gray-700 rounded"><Pencil className="h-4 w-4" /></button>
          )}
          <button onClick={() => onDelete(m.id)} aria-label={m.status === "candidate" ? "Dismiss" : "Delete"} className="p-2 text-gray-400 hover:text-red-400 hover:bg-gray-700 rounded">
            {m.status === "candidate" ? <X className="h-4 w-4" /> : <Trash2 className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </li>
  );
};

const MemoryPage = () => {
  const queryClient = useQueryClient();
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["memories"] });
    queryClient.invalidateQueries({ queryKey: ["consent"] });
  };
  const { data: consent } = useQuery({ queryKey: ["consent"], queryFn: getConsent });
  const { data: memories = [] } = useQuery({
    queryKey: ["memories"],
    queryFn: listMemories,
    // extraction runs in the background after consent or an upload
    refetchInterval: consent?.granted ? 5000 : false,
  });
  const [form, setForm] = useState({ type: "allergy", name: "", value: "" });
  const [error, setError] = useState("");

  const onError = (e) => setError(e.response?.data?.message || "Something went wrong.");
  const grant = useMutation({ mutationFn: () => setConsent(true), onSuccess: refresh, onError });
  const withdraw = useMutation({ mutationFn: (erase) => setConsent(false, erase), onSuccess: refresh, onError });
  const confirm = useMutation({ mutationFn: confirmMemory, onSuccess: refresh, onError });
  const save = useMutation({ mutationFn: ({ id, body }) => correctMemory(id, body), onSuccess: refresh, onError });
  const remove = useMutation({ mutationFn: deleteMemory, onSuccess: refresh, onError });
  const removeAll = useMutation({ mutationFn: deleteAllMemories, onSuccess: refresh, onError });
  const add = useMutation({
    mutationFn: () => addMemory({ ...form, value: form.value || undefined }),
    onSuccess: () => { setForm({ type: "allergy", name: "", value: "" }); refresh(); },
    onError,
  });

  const withdrawFlow = () => {
    const erase = window.confirm("Also delete everything MediCure has remembered about you? OK = delete it all, Cancel = keep it but stop using it.");
    withdraw.mutate(erase);
  };

  const grouped = Object.keys(TYPE_LABEL)
    .map((type) => [type, memories.filter((m) => m.type === type)])
    .filter(([, list]) => list.length);

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-900 to-indigo-950 p-8">
      <div className="container mx-auto max-w-3xl text-white">
        <div className="text-center mb-8">
          <Brain className="h-12 w-12 mx-auto text-indigo-300 mb-3" />
          <h1 className="text-4xl font-bold mb-2">My Health Memory</h1>
          <p className="text-gray-300">
            Facts MediCure may remember across chats, each with its source and date. You can correct or delete any of them.
          </p>
        </div>

        <div className="bg-gray-800/60 border border-gray-700 rounded-2xl p-5 mb-6">
          {consent?.granted ? (
            <div className="flex items-center justify-between gap-4">
              <p className="text-sm text-green-300">Long-term memory is on for this profile.</p>
              <button onClick={withdrawFlow} className="text-sm bg-gray-700 hover:bg-gray-600 rounded-lg px-3 py-2">Turn off</button>
            </div>
          ) : (
            <div>
              <p className="text-sm text-gray-300 mb-3">
                Long-term memory is off. If you turn it on, MediCure reads lab values from your reports and can keep
                health facts you confirm (allergies, conditions, medicines) so later answers can use them. Nothing is
                stored without this consent, and AI guesses are never saved as facts: they wait for your confirmation.
              </p>
              <button onClick={() => grant.mutate()} className="bg-indigo-600 hover:bg-indigo-700 rounded-lg px-4 py-2">
                I agree, turn on memory
              </button>
            </div>
          )}
          {error && <p className="text-red-400 text-sm mt-2">{error}</p>}
        </div>

        {consent?.granted && (
          <>
            <form
              onSubmit={(e) => { e.preventDefault(); if (form.name.trim()) add.mutate(); }}
              className="bg-gray-800/60 border border-gray-700 rounded-2xl p-4 mb-6 flex flex-wrap gap-2 items-end"
            >
              <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className="bg-gray-700 rounded px-2 py-2" aria-label="Type">
                {Object.entries(TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v.replace(/s$/, "")}</option>)}
              </select>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Penicillin" className="bg-gray-700 rounded px-3 py-2 flex-1 min-w-40" aria-label="Name" />
              <input value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} placeholder="details (optional)" className="bg-gray-700 rounded px-3 py-2 w-44" aria-label="Details" />
              <button className="bg-indigo-600 hover:bg-indigo-700 rounded-lg px-4 py-2">Add</button>
            </form>

            {grouped.length === 0 && <p className="text-gray-400 text-center">Nothing remembered yet. Upload a report or add a fact above.</p>}
            {grouped.map(([type, list]) => (
              <div key={type} className="mb-6">
                <h2 className="text-lg font-semibold mb-2">{TYPE_LABEL[type]}</h2>
                <ul className="space-y-2">
                  {list.map((m) => (
                    <MemoryRow
                      key={m.id}
                      m={m}
                      onConfirm={(id) => confirm.mutate(id)}
                      onDelete={(id) => remove.mutate(id)}
                      onSave={(id, body) => save.mutate({ id, body })}
                    />
                  ))}
                </ul>
              </div>
            ))}
            {memories.length > 0 && (
              <button
                onClick={() => window.confirm("Delete all remembered facts for this profile?") && removeAll.mutate()}
                className="text-sm text-red-300 hover:text-red-200 underline"
              >
                Delete everything remembered
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default MemoryPage;
