// These copies are sent to DevTools; the real Redux state and action stay intact.
export function sanitizeReduxState(state: unknown): unknown {
  if (typeof state !== "object" || state === null || !("auth" in state)) return state;
  const auth = state.auth;
  if (typeof auth !== "object" || auth === null) return state;

  return {
    ...state,
    auth: {
      ...auth,
      token: "token" in auth && auth.token ? "[REDACTED]" : null,
    },
  };
}

export function sanitizeReduxAction(action: { type: string; payload?: unknown }): unknown {
  if (action.type !== "auth/setCredentials" ||
      typeof action.payload !== "object" || action.payload === null) {
    return action;
  }

  return {
    ...action,
    payload: { ...action.payload, token: "[REDACTED]" },
  };
}
