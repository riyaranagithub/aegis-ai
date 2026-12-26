const resolvedApiUrl = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000').replace(
  /\/$/,
  '',
);

export const clientConfig = {
  apiUrl: resolvedApiUrl,
  wsUrl: (process.env.NEXT_PUBLIC_WS_URL ?? resolvedApiUrl).replace(/\/$/, ''),
} as const;
