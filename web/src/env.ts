/** Demo build: fake API in the browser, fictitious data, no downloads (npm run build:demo). */
export const DEMO = import.meta.env.VITE_DEMO === 'true';

/** Shows a short message at the bottom of the screen (see Toasts in Layout). */
export function toast(message: string) {
  window.dispatchEvent(new CustomEvent('app-toast', { detail: message }));
}
