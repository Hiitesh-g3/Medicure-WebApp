import React from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import HomePage from "./pages/HomePage";
import MedicinePage from "./pages/MedicinePage";
import ReportScannerPage from "./pages/ReportScannerPage";
import Layout from "./components/Layout";
import LoginPage from "./pages/LoginPage";
import RegisterPage from "./pages/RegisterPage";
import MyHistory from "./pages/MyHistory";
import ChatPage from "./pages/ChatPage";
import MemoryPage from "./pages/MemoryPage";
import { useAuthUser } from "./hooks/useAuthUser";

const App = () => {
  const { authUser, isLoading } = useAuthUser();
  const isUser = Boolean(authUser);

  if (isLoading) {
    return <div className="h-screen flex items-center justify-center text-gray-500">Loading...</div>;
  }

  // every page except login/register requires a signed-in user
  const guarded = (page) =>
    isUser ? <Layout>{page}</Layout> : <Navigate to="/login" replace />;

  return (
    <div className="h-screen">
      <Routes>
        <Route path="/login" element={isUser ? <Navigate to="/" replace /> : <LoginPage />} />
        <Route path="/register" element={isUser ? <Navigate to="/" replace /> : <RegisterPage />} />
        <Route path="/" element={guarded(<HomePage />)} />
        <Route path="/medicine-id" element={guarded(<MedicinePage />)} />
        <Route path="/report-scanner" element={guarded(<ReportScannerPage />)} />
        <Route path="/chat" element={guarded(<ChatPage />)} />
        <Route path="/chat/:id" element={guarded(<ChatPage />)} />
        <Route path="/health-memory" element={guarded(<MemoryPage />)} />
        <Route path="/my-history" element={guarded(<MyHistory />)} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  );
};

export default App;
