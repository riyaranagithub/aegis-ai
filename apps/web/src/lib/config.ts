export const clientConfig = {
  apiUrl: (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000').replace(/\/$/, ''),
  wsUrl: (process.env.NEXT_PUBLIC_WS_URL ?? 'http://localhost:4000').replace(/\/$/, ''),
} as const;
