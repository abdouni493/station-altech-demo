import { useState, useEffect, useRef } from 'react';
import { dbClient, signOut, type DemoSession, type DemoUser } from '../lib/localDb';

export type UserRole = 'admin' | 'pompiste' | 'chef_brigade' | 'gerant' | 'magasin';

export interface AuthState {
  session:         DemoSession | null;
  user:            DemoUser | null;
  userRole:        UserRole;
  userId:          string | undefined;
  isLoading:       boolean;
  isAuthenticated: boolean;
}

const SIGNED_OUT: AuthState = {
  session:         null,
  user:            null,
  userRole:        'admin',
  userId:          undefined,
  isLoading:       false,
  isAuthenticated: false,
};

/**
 * Authentification de la démonstration.
 *
 * Les comptes vivent dans `src/lib/demoData.ts` — il n'y a ni serveur ni base
 * de données à interroger, la résolution du rôle est donc immédiate. La session
 * est conservée dans le localStorage pour qu'un rechargement de page ne
 * déconnecte pas l'utilisateur en pleine visite.
 */
export function useAuth() {
  const [auth, setAuth] = useState<AuthState>({ ...SIGNED_OUT, isLoading: true });

  // Évite toute mise à jour d'état après démontage du composant.
  const mountedRef = useRef(true);

  /** Force un rôle depuis la page de connexion (flux de login manuel). */
  const setManualAuth = (role: UserRole, userId?: string) => {
    setAuth(prev => ({
      ...prev,
      userRole:        role,
      userId,
      isAuthenticated: true,
      isLoading:       false,
    }));
  };

  const logout = async () => {
    await signOut();
    setAuth(SIGNED_OUT);
  };

  useEffect(() => {
    mountedRef.current = true;

    const resolveRole = async (): Promise<UserRole> => {
      const { data } = await dbClient.rpc('get_my_role');
      return (data as UserRole | null) ?? 'pompiste';
    };

    const applySession = async (session: DemoSession | null) => {
      if (!mountedRef.current) return;
      if (!session?.user) { setAuth(SIGNED_OUT); return; }

      const role = await resolveRole();
      if (!mountedRef.current) return;

      setAuth({
        session,
        user:            session.user,
        userRole:        role,
        userId:          session.user.id,
        isLoading:       false,
        isAuthenticated: true,
      });
    };

    // Session restaurée au démarrage — aucun appel réseau.
    void dbClient.auth.getSession().then(({ data }) => applySession(data.session));

    const { data: { subscription } } = dbClient.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') { if (mountedRef.current) setAuth(SIGNED_OUT); return; }
      if (event === 'SIGNED_IN')  { void applySession(session); }
    });

    return () => {
      mountedRef.current = false;
      subscription.unsubscribe();
    };
  }, []);

  return { ...auth, setManualAuth, logout };
}
