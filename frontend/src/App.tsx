import { AuthProvider, useAuth } from './lib/auth';
import { AuthPage } from './pages/AuthPage';
import { CustomerPage } from './pages/CustomerPage';
import { RestaurantPage } from './pages/RestaurantPage';
import { RiderPage } from './pages/RiderPage';
import { AdminPage } from './pages/AdminPage';

function Routes() {
  const { user, loading } = useAuth();
  if (loading) return <div className="boot"><div className="boot-mark">●</div><span>Loading Tomato Live…</span></div>;
  if (!user) return <AuthPage />;
  switch (user.role) {
    case 'RESTAURANT': return <RestaurantPage />;
    case 'RIDER': return <RiderPage riderId={user.id} />;
    case 'ADMIN': return <AdminPage />;
    default: return <CustomerPage />;
  }
}

export default function App() {
  return <AuthProvider><Routes /></AuthProvider>;
}
