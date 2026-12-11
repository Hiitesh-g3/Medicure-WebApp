import React from "react";
import { CheckCircle2, Circle, Loader2, XCircle } from "lucide-react";

const STEPS = [
  { key: "uploaded", label: "Upload successful" },
  { key: "waiting", label: "Waiting for processing" },
  { key: "analysis", label: "OCR and AI analysis in progress" },
  { key: "done", label: "Processing completed" },
];

// Maps the job status from the API to the step the user is on.
const activeStep = (status) => {
  switch (status) {
    case "QUEUED":
      return 1;
    case "PROCESSING":
    case "RETRYING":
      return 2;
    case "COMPLETED":
      return 4;
    default:
      return 1;
  }
};

const JobProgress = ({ job }) => {
  const status = job?.status || "QUEUED";
  const failed = status === "FAILED";
  const current = activeStep(status);

  return (
    <div className="mt-6 rounded-2xl border border-gray-700 bg-gray-800/60 p-5 text-gray-200" role="status">
      <ol className="space-y-3">
        {STEPS.map((step, i) => {
          const done = i < current;
          const active = i === current && !failed;
          return (
            <li key={step.key} className="flex items-center gap-3">
              {done ? (
                <CheckCircle2 className="h-5 w-5 text-green-400" />
              ) : active ? (
                <Loader2 className="h-5 w-5 animate-spin text-blue-400" />
              ) : (
                <Circle className="h-5 w-5 text-gray-500" />
              )}
              <span className={done || active ? "text-white" : "text-gray-500"}>{step.label}</span>
            </li>
          );
        })}
        {failed && (
          <li className="flex items-center gap-3 text-red-400">
            <XCircle className="h-5 w-5" />
            <span>Processing failed. Please try again with a clearer image.</span>
          </li>
        )}
      </ol>
      {status === "RETRYING" && (
        <p className="mt-3 text-sm text-yellow-300">
          A temporary problem occurred, retrying (attempt {job.attemptsMade + 1} of {job.maxAttempts})...
        </p>
      )}
    </div>
  );
};

export default JobProgress;
