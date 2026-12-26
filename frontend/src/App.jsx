import { useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { AppVersionProvider } from './contexts/AppVersionContext'
import { AuthProvider } from './contexts/AuthContext'
import AppearanceProvider from './components/AppearanceProvider'
import OverlayHistory from './components/OverlayHistory'
import IconsSprite from './components/IconsSprite'
import Layout from './components/Layout'
import OfflineRouteGuard from './components/OfflineRouteGuard'
import ProtectedRoute from './components/ProtectedRoute'
import { ToastProvider } from './components/Toast'
import { useSyncToasts } from './hooks/useSyncToasts'
import { forceSync, initSyncWorker } from './offline/sync'
import { persistOptions, queryClient, refreshRestoredCache } from './query/queryClient'
import ActivatePage from './pages/ActivatePage'
import LoginPage from './pages/LoginPage'
import DashboardPage from './pages/DashboardPage'
import RoutineDetailPage from './pages/RoutineDetailPage'
import RoutineFormPage from './pages/RoutineFormPage'
import HistoryPage from './pages/HistoryPage'
import InventoryPage from './pages/InventoryPage'
import SettingsPage from './pages/SettingsPage'
import AccessPage from './pages/AccessPage'
import UserFormPage from './pages/UserFormPage'
import UsersPage from './pages/UsersPage'
import StockDetailPage from './pages/StockDetailPage'
import StockFormPage from './pages/StockFormPage'
import StockGroupsPage from './pages/StockGroupsPage'

function AppRuntime() {
  // `useSyncToasts` must be mounted inside ToastProvider — keep it in a
  // dedicated child so the surrounding providers don't have to care.
  useSyncToasts()
  useEffect(() => {
    initSyncWorker(queryClient)
    // Fire the first drain after init: bootstrap cleanup of any orphan
    // `syncing` entries from a previous session + replay whatever is
    // queued if the browser is already online.
    void forceSync()
  }, [])
  return null
}

export default function App() {
  return (
    <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions} onSuccess={refreshRestoredCache}>
      <AppVersionProvider>
        <IconsSprite />
        <ToastProvider>
          <AppRuntime />
          <AuthProvider>
            <AppearanceProvider>
              <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
                <OverlayHistory />
                <Routes>
                  <Route path="/login" element={<LoginPage />} />
                  <Route path="/activate" element={<ActivatePage />} />
                  <Route element={<ProtectedRoute />}>
                    <Route element={<Layout />}>
                      <Route path="/" element={<DashboardPage />} />
                      <Route path="/routines/new" element={<RoutineFormPage />} />
                      <Route path="/routines/:id" element={<RoutineDetailPage />} />
                      <Route path="/routines/:id/edit" element={<RoutineFormPage />} />
                      <Route
                        path="/history"
                        element={
                          <OfflineRouteGuard key="history">
                            <HistoryPage />
                          </OfflineRouteGuard>
                        }
                      />
                      <Route path="/inventory" element={<InventoryPage />} />
                      <Route path="/inventory/new" element={<StockFormPage />} />
                      <Route path="/inventory/groups" element={<StockGroupsPage />} />
                      <Route path="/inventory/:id" element={<StockDetailPage />} />
                      <Route path="/inventory/:id/edit" element={<StockFormPage />} />
                      <Route
                        path="/settings"
                        element={
                          <OfflineRouteGuard key="settings">
                            <SettingsPage />
                          </OfflineRouteGuard>
                        }
                      />
                      <Route
                        path="/settings/users"
                        element={
                          <OfflineRouteGuard key="users">
                            <UsersPage />
                          </OfflineRouteGuard>
                        }
                      />
                      <Route
                        path="/settings/access"
                        element={
                          <OfflineRouteGuard key="access">
                            <AccessPage />
                          </OfflineRouteGuard>
                        }
                      />
                      {['/settings/users/new', '/settings/users/:id'].map((path) => (
                        <Route
                          key={path}
                          path={path}
                          element={
                            <OfflineRouteGuard key={path}>
                              <UserFormPage />
                            </OfflineRouteGuard>
                          }
                        />
                      ))}
                    </Route>
                  </Route>
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Routes>
              </BrowserRouter>
            </AppearanceProvider>
          </AuthProvider>
        </ToastProvider>
      </AppVersionProvider>
    </PersistQueryClientProvider>
  )
}
