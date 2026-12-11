import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import './index.css';
import { AppProvider, useApp } from './context';
import Layout from './components/Layout';
import { Spinner } from './components/ui';
import Login from './pages/Login';
import ChangePassword from './pages/ChangePassword';
import AdminDashboard from './pages/AdminDashboard';
import AdminInventory from './pages/AdminInventory';
import AdminReportedEmails from './pages/AdminReportedEmails';
import AdminNotifications from './pages/AdminNotifications';
import AdminSettings from './pages/AdminSettings';
import AdminBuyers from './pages/AdminBuyers';
import AdminPayments from './pages/AdminPayments';
import { BuyerOverview, BuyerSets, BuyerPayments, BuyerNotifications } from './pages/Buyer';

const home = (u) => (u.role === 'BUYER' ? '/buyer' : '/admin');

function Guard({ roles }) {
  const { user, booting } = useApp();
  if (booting) return <Spinner />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.mustChangePassword) return <Navigate to="/change-password" replace />;
  if (!roles.includes(user.role)) return <Navigate to={home(user)} replace />;
  return <Layout />;
}

function Root() {
  const { user, booting } = useApp();
  if (booting) return <Spinner />;
  return <Navigate to={user ? home(user) : '/login'} replace />;
}

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AppProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Root />} />
          <Route path="/login" element={<Login />} />
          <Route path="/change-password" element={<ChangePassword />} />
          <Route path="/admin" element={<Guard roles={['ADMIN', 'SUPER_ADMIN']} />}>
            <Route index element={<AdminDashboard />} />
            <Route path="inventory" element={<AdminInventory />} />
            <Route path="reported" element={<AdminReportedEmails />} />
            <Route path="notifications" element={<AdminNotifications />} />
            <Route path="settings" element={<AdminSettings />} />
            <Route path="buyers" element={<AdminBuyers />} />
            <Route path="payments" element={<AdminPayments />} />
          </Route>
          <Route path="/buyer" element={<Guard roles={['BUYER']} />}>
            <Route index element={<BuyerOverview />} />
            <Route path="sets" element={<BuyerSets />} />
            <Route path="payments" element={<BuyerPayments />} />
            <Route path="notifications" element={<BuyerNotifications />} />
          </Route>
          <Route path="*" element={<Root />} />
        </Routes>
      </BrowserRouter>
    </AppProvider>
  </React.StrictMode>,
);
