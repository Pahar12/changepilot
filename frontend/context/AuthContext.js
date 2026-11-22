'use client';

import React, { createContext, useState, useEffect, useCallback } from 'react';
import { apiFetch, ApiError } from '@/lib/api';

export const AuthContext = createContext({
  user: null,
  loading: true,
  error: null,
  login: async () => {},
  register: async () => {},
  logout: async () => {},
  clearError: () => {},
  checkSession: async () => {}
});

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const clearError = useCallback(() => {
    setError(null);
  }, []);

  const checkSession = useCallback(async () => {
    try {
      const res = await apiFetch('/api/auth/me');
      if (res?.data?.user) {
        setUser(res.data.user);
      } else {
        setUser(null);
      }
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    checkSession();
  }, [checkSession]);

  const login = useCallback(async ({ email, password }) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: { email, password }
      });
      const userData = res?.data?.user;
      setUser(userData);
      return { success: true, user: userData };
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Login failed';
      setError(message);
      return {
        success: false,
        error: message,
        status: err.status || 500,
        retryAfter: err.retryAfter
      };
    } finally {
      setLoading(false);
    }
  }, []);

  const register = useCallback(async ({ name, email, password }) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: { name, email, password }
      });
      const userData = res?.data?.user;
      setUser(userData);
      return { success: true, user: userData };
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Registration failed';
      setError(message);
      return {
        success: false,
        error: message,
        status: err.status || 500,
        retryAfter: err.retryAfter
      };
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    setLoading(true);
    try {
      await apiFetch('/api/auth/logout', {
        method: 'POST'
      });
    } catch {
      // Even if network fails, clear local state
    } finally {
      setUser(null);
      setError(null);
      setLoading(false);
    }
  }, []);

  const value = {
    user,
    loading,
    error,
    login,
    register,
    logout,
    clearError,
    checkSession
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
