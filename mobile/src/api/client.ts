// The API client lives in packages/core, shared with the web app.
export * from '@core/client';

export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:8000').replace(/\/$/, '');
