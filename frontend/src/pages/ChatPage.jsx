import React, { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Bot, Plus, Send, Trash2 } from "lucide-react";
import {
  createConversation,
  deleteConversation,
  getChatProvider,
  getConversation,
  listConversations,
  sendMessage,
} from "../lib/api";

const providerLabel = (p) =>
  p?.is_medgemma ? "Med-Gemma (fine-tuned)" : p?.provider === "gemini" ? "Google Gemini" : p?.provider;

const Citations = ({ items }) => {
  if (!items?.length) return null;
  return (
    <details className="mt-2 text-xs text-gray-300">
      <summary className="cursor-pointer text-blue-300">Sources ({items.length})</summary>
      <ul className="mt-2 space-y-2">
        {items.map((c) => (
          <li key={`${c.reportId}-${c.chunkIndex}`} className="bg-gray-900/60 rounded-lg p-2">
            <p className="font-semibold">
              [{c.tag}] {c.reportName}, page {c.page}
            </p>
            <p className="text-gray-400 mt-1">{c.snippet}…</p>
          </li>
        ))}
      </ul>
    </details>
  );
};

const ChatPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [text, setText] = useState("");
  const [pending, setPending] = useState(null);
  const [error, setError] = useState("");
  const bottomRef = useRef(null);

  const { data: provider } = useQuery({ queryKey: ["chat-provider"], queryFn: getChatProvider, retry: false });
  const { data: conversations = [] } = useQuery({ queryKey: ["conversations"], queryFn: listConversations });
  const { data: conv } = useQuery({
    queryKey: ["conversation", id],
    queryFn: () => getConversation(id),
    enabled: Boolean(id),
    retry: false,
  });

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [conv?.messages?.length, pending]);

  const send = useMutation({
    mutationFn: (content) => sendMessage(id, content),
    onMutate: (content) => {
      setError("");
      setPending(content);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["conversation", id] });
      queryClient.invalidateQueries({ queryKey: ["conversations"] });
    },
    onError: (e) => setError(e.response?.data?.message || "Something went wrong. Please try again."),
    onSettled: () => setPending(null),
  });

  const startNew = async () => {
    const created = await createConversation();
    queryClient.invalidateQueries({ queryKey: ["conversations"] });
    navigate(`/chat/${created._id}`);
  };

  const remove = async (convId) => {
    if (!window.confirm("Delete this conversation?")) return;
    await deleteConversation(convId);
    queryClient.invalidateQueries({ queryKey: ["conversations"] });
    if (convId === id) navigate("/chat");
  };

  const submit = (e) => {
    e.preventDefault();
    const content = text.trim();
    if (!content || send.isPending) return;
    setText("");
    send.mutate(content);
  };

  return (
    <div className="flex h-[calc(100vh-76px)] bg-gray-900 text-white">
      <aside className="w-64 border-r border-gray-700 p-3 overflow-y-auto hidden md:block">
        <button onClick={startNew} className="w-full bg-blue-600 hover:bg-blue-700 rounded-lg py-2 flex items-center justify-center mb-3">
          <Plus className="h-4 w-4 mr-1" /> New chat
        </button>
        <ul className="space-y-1">
          {conversations.map((c) => (
            <li key={c._id} className={`group flex items-center rounded-lg ${c._id === id ? "bg-gray-700" : "hover:bg-gray-800"}`}>
              <Link to={`/chat/${c._id}`} className="flex-1 truncate px-3 py-2 text-sm">
                {c.title}
              </Link>
              <button onClick={() => remove(c._id)} aria-label="Delete conversation" className="px-2 text-gray-500 hover:text-red-400">
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <section className="flex-1 flex flex-col">
        {!id ? (
          <div className="m-auto text-center text-gray-400 px-6">
            <Bot className="h-12 w-12 mx-auto mb-3 text-blue-400" />
            <p className="mb-4">Ask questions about your uploaded medical reports.</p>
            <button onClick={startNew} className="bg-blue-600 hover:bg-blue-700 text-white px-5 py-2 rounded-lg">
              Start a conversation
            </button>
            <p className="mt-4 text-sm">
              No reports yet? <Link to="/report-scanner" className="text-blue-300 underline">Upload one</Link>.
            </p>
          </div>
        ) : (
          <>
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {conv?.messages?.length === 0 && !pending && (
                <p className="text-gray-400 text-center">Try: “Explain my latest blood test report.”</p>
              )}
              {conv?.messages?.map((m) => (
                <div key={m.id} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                  <div className={`max-w-[80%] rounded-2xl px-4 py-3 whitespace-pre-wrap ${m.role === "user" ? "bg-blue-600" : "bg-gray-800 border border-gray-700"}`}>
                    {m.content}
                    {m.role === "assistant" && !m.grounded && (
                      <p className="mt-2 text-xs text-yellow-300">Not found in your uploaded reports.</p>
                    )}
                    <Citations items={m.citations} />
                    {m.role === "assistant" && m.provider && (
                      <p className="mt-2 text-[11px] text-gray-500">Answered by {providerLabel({ provider: m.provider })}</p>
                    )}
                  </div>
                </div>
              ))}
              {pending && (
                <>
                  <div className="flex justify-end"><div className="max-w-[80%] rounded-2xl px-4 py-3 bg-blue-600">{pending}</div></div>
                  <div className="text-gray-400 text-sm animate-pulse">Reading your reports…</div>
                </>
              )}
              {error && <p className="text-red-400 text-sm">{error}</p>}
              <div ref={bottomRef} />
            </div>
            <form onSubmit={submit} className="border-t border-gray-700 p-4">
              <div className="flex gap-2">
                <input
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  maxLength={2000}
                  placeholder="Ask about your reports…"
                  className="flex-1 bg-gray-800 rounded-lg px-4 py-3 outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button disabled={send.isPending || !text.trim()} className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 px-4 rounded-lg" aria-label="Send">
                  <Send className="h-5 w-5" />
                </button>
              </div>
              <p className="text-[11px] text-gray-500 mt-2">
                {provider ? `Model: ${providerLabel(provider)}. ` : ""}
                This assistant explains what your reports say. It is not a doctor and cannot diagnose or recommend
                treatment; please consult a qualified healthcare professional.
              </p>
            </form>
          </>
        )}
      </section>
    </div>
  );
};

export default ChatPage;
