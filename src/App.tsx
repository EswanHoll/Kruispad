import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Toaster } from "sonner";
import { AuthProvider } from "@/auth/AuthContext";
import { AppLayout } from "@/components/AppLayout";
import { RequireAuth } from "@/components/RequireAuth";
import { APP_BASENAME } from "@/lib/paths";
import { AuthCallbackPage } from "@/pages/AuthCallbackPage";
import { DashboardPage } from "@/pages/DashboardPage";
import { ActionPage } from "@/pages/ActionPage";
import { ForgotPasswordPage } from "@/pages/ForgotPasswordPage";
import { LoginPage } from "@/pages/LoginPage";
import { MyRequestsPage } from "@/pages/MyRequestsPage";
import {
  AllRequestsPage,
  ApprovalQueuePage,
  FilingQueuePage,
  PaymentQueuePage,
} from "@/pages/QueuePages";
import { RegisterPage } from "@/pages/RegisterPage";
import { RequestDetailPage } from "@/pages/RequestDetailPage";
import { RequestFormPage } from "@/pages/RequestFormPage";
import { SetPasswordPage } from "@/pages/SetPasswordPage";
import { UsersPage } from "@/pages/UsersPage";

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter basename={APP_BASENAME}>
        <Toaster richColors position="top-right" />
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/auth/callback" element={<AuthCallbackPage />} />
          <Route path="/set-password" element={<SetPasswordPage />} />
          <Route path="/action/:token" element={<ActionPage />} />
          <Route
            element={
              <RequireAuth>
                <AppLayout />
              </RequireAuth>
            }
          >
            <Route path="/" element={<DashboardPage />} />
            <Route
              path="/requests/new"
              element={
                <RequireAuth roles={["requestor", "admin"]}>
                  <RequestFormPage />
                </RequireAuth>
              }
            />
            <Route
              path="/requests/:id/edit"
              element={
                <RequireAuth roles={["requestor", "admin"]}>
                  <RequestFormPage />
                </RequireAuth>
              }
            />
            <Route path="/requests/:id" element={<RequestDetailPage />} />
            <Route
              path="/my-requests"
              element={
                <RequireAuth roles={["requestor", "admin"]}>
                  <MyRequestsPage />
                </RequireAuth>
              }
            />
            <Route
              path="/queues/approval"
              element={
                <RequireAuth roles={["approver_1", "approver_2"]}>
                  <ApprovalQueuePage />
                </RequireAuth>
              }
            />
            <Route
              path="/queues/payment"
              element={
                <RequireAuth roles={["finance"]}>
                  <PaymentQueuePage />
                </RequireAuth>
              }
            />
            <Route
              path="/queues/filing"
              element={
                <RequireAuth roles={["admin"]}>
                  <FilingQueuePage />
                </RequireAuth>
              }
            />
            <Route path="/queues/print" element={<Navigate to="/queues/filing" replace />} />
            <Route
              path="/all-requests"
              element={
                <RequireAuth roles={["admin", "viewer"]}>
                  <AllRequestsPage />
                </RequireAuth>
              }
            />
            <Route
              path="/admin/users"
              element={
                <RequireAuth roles={["admin"]}>
                  <UsersPage />
                </RequireAuth>
              }
            />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
