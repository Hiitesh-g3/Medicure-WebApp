import { FileText, Loader2, MessageSquareText, Trash2, Upload } from "lucide-react";
import React, { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { createConversation, deleteReport, listReports, retryReport, uploadReport } from "../lib/api";

const STATUS_LABEL = {
  PROCESSING: "Reading and indexing your report...",
  READY: "Ready to chat",
  FAILED: "Processing failed",
};

const ReportScannerPage = () => {
  const fileInputRef = useRef(null);
  const [file, setFile] = useState(null);
  const [reportDate, setReportDate] = useState("");
  const [error, setError] = useState("");
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const { data: reports = [] } = useQuery({
    queryKey: ["reports"],
    queryFn: listReports,
    // keep polling while any report is still being processed
    refetchInterval: (q) => (q.state.data?.some((r) => r.status === "PROCESSING") ? 2000 : false),
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["reports"] });

  const upload = useMutation({
    mutationFn: uploadReport,
    onSuccess: () => {
      setFile(null);
      setReportDate("");
      setError("");
      refresh();
    },
    onError: (e) => setError(e.response?.data?.message || "Upload failed. Please try again."),
  });
  const remove = useMutation({ mutationFn: deleteReport, onSuccess: refresh });
  const retry = useMutation({ mutationFn: retryReport, onSuccess: refresh });

  const chatAbout = async (reportIds) => {
    const conv = await createConversation({ reportIds });
    navigate(`/chat/${conv._id}`);
  };

  const confirmDelete = (r) => {
    if (window.confirm(`Delete "${r.name}" and everything derived from it? This cannot be undone.`)) {
      remove.mutate(r.id);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-900 to-green-900 p-8">
      <div className="container mx-auto max-w-4xl">
        <div className="text-center mb-10">
          <div className="bg-green-500/20 w-20 h-20 rounded-3xl flex items-center justify-center mx-auto mb-6">
            <FileText className="h-10 w-10 text-green-400" />
          </div>
          <h1 className="text-4xl font-bold text-white mb-4">Report Scanner &amp; Assistant</h1>
          <p className="text-gray-300 text-lg">
            Upload a PDF or photo of a medical report, then ask questions about it. Answers cite the
            report page they come from.
          </p>
        </div>

        <div className="bg-gray-800/50 rounded-3xl p-8 border border-gray-700">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            className="hidden"
            onChange={(e) => setFile(e.target.files[0] || null)}
          />
          <div className="flex flex-col sm:flex-row gap-4 items-center justify-center">
            <button
              onClick={() => fileInputRef.current.click()}
              className="bg-gray-700 hover:bg-gray-600 text-white px-6 py-3 rounded-xl flex items-center"
            >
              <Upload className="h-5 w-5 mr-2" />
              {file ? file.name : "Choose report (PDF, JPG, PNG, up to 20 MB)"}
            </button>
            <label className="text-gray-300 text-sm flex items-center gap-2">
              Report date
              <input
                type="date"
                value={reportDate}
                onChange={(e) => setReportDate(e.target.value)}
                className="bg-gray-700 text-white rounded-lg px-3 py-2"
              />
            </label>
            <button
              disabled={!file || upload.isPending}
              onClick={() => upload.mutate({ file, reportDate })}
              className="bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white px-6 py-3 rounded-xl font-semibold"
            >
              {upload.isPending ? "Uploading..." : "Upload report"}
            </button>
          </div>
          {error && <p className="text-red-400 text-center mt-4">{error}</p>}
          <p className="text-gray-400 text-xs text-center mt-4">
            Reports are stored encrypted and visible only to you. MediCure explains what a report
            says; it does not diagnose or recommend treatment.
          </p>
        </div>

        <div className="mt-10">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-2xl font-bold text-white">Your reports</h2>
            {reports.some((r) => r.status === "READY") && (
              <button
                onClick={() => chatAbout([])}
                className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg flex items-center"
              >
                <MessageSquareText className="h-5 w-5 mr-2" /> Ask about all my reports
              </button>
            )}
          </div>
          {reports.length === 0 && <p className="text-gray-400">No reports uploaded yet.</p>}
          <ul className="space-y-3">
            {reports.map((r) => (
              <li key={r.id} className="bg-gray-800/60 border border-gray-700 rounded-2xl p-4 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-white font-medium truncate">{r.name}</p>
                  <p className="text-sm flex items-center gap-2 text-gray-400">
                    {r.status === "PROCESSING" && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span className={r.status === "FAILED" ? "text-red-400" : r.status === "READY" ? "text-green-400" : ""}>
                      {STATUS_LABEL[r.status]}
                    </span>
                    {r.reportDate && <span>· {new Date(r.reportDate).toLocaleDateString()}</span>}
                    {r.pages && <span>· {r.pages} page(s)</span>}
                  </p>
                  {r.status === "FAILED" && r.error && <p className="text-xs text-red-300 mt-1">{r.error}</p>}
                </div>
                <div className="flex gap-2 shrink-0">
                  {r.status === "READY" && (
                    <button onClick={() => chatAbout([r.id])} className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-2 rounded-lg text-sm">
                      Chat about this
                    </button>
                  )}
                  {r.status === "FAILED" && (
                    <button onClick={() => retry.mutate(r.id)} className="bg-yellow-600 hover:bg-yellow-700 text-white px-3 py-2 rounded-lg text-sm">
                      Retry
                    </button>
                  )}
                  <button onClick={() => confirmDelete(r)} aria-label={`Delete ${r.name}`} className="text-gray-400 hover:text-red-400 p-2">
                    <Trash2 className="h-5 w-5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
};

export default ReportScannerPage;
