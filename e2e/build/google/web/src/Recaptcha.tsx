import { useEffect, useRef } from 'react';

type Settings = { siteKey: string; script: string };

type Grecaptcha = {
  ready: (callback: () => void) => void;
  render: (container: HTMLElement, options: Record<string, unknown>) => number;
};

declare global {
  interface Window {
    grecaptcha?: Grecaptcha;
  }
}

let loading: Promise<{ grecaptcha: Grecaptcha; siteKey: string }> | undefined;

/** Loads reCAPTCHA once for the page, trying again the next time should it fail. */
function load() {
  loading ??= (async () => {
    const response = await fetch('/api/auth/captcha', { credentials: 'same-origin' });
    if (!response.ok) {
      throw new Error(`/api/auth/captcha answered ${response.status}`);
    }
    const { siteKey, script } = (await response.json()) as Settings;
    await new Promise<void>((resolve, reject) => {
      const element = document.createElement('script');
      element.src = `${script}?render=explicit`;
      element.async = true;
      element.onload = () => resolve();
      element.onerror = () => reject(new Error('reCAPTCHA did not load'));
      document.head.append(element);
    });
    const grecaptcha = window.grecaptcha;
    if (!grecaptcha) {
      throw new Error('reCAPTCHA did not load');
    }
    await new Promise<void>((resolve) => grecaptcha.ready(resolve));
    return { grecaptcha, siteKey };
  })();
  loading.catch(() => {
    loading = undefined;
  });
  return loading;
}

/**
 * Google's "I'm not a robot" checkbox. Gives the token to send as `captcha`, or
 * null while there is none, such as once it expires. A token is good for one
 * request, so show a new checkbox after each by changing its `key`.
 */
export function Recaptcha({ onToken, onFailed }: { onToken: (token: string | null) => void; onFailed: () => void }) {
  const place = useRef<HTMLDivElement>(null);
  const latest = useRef({ onToken, onFailed });
  useEffect(() => {
    latest.current = { onToken, onFailed };
  });
  useEffect(() => {
    let isShown = true;
    // Drawn in an element of its own, as reCAPTCHA draws in each only once
    const box = document.createElement('div');
    place.current?.append(box);
    const none = () => isShown && latest.current.onToken(null);
    load().then(
      ({ grecaptcha, siteKey }) => {
        if (isShown) {
          grecaptcha.render(box, {
            sitekey: siteKey,
            callback: (token: string) => isShown && latest.current.onToken(token),
            'expired-callback': none,
            'error-callback': none
          });
        }
      },
      () => isShown && latest.current.onFailed()
    );
    return () => {
      isShown = false;
      box.remove();
    };
  }, []);
  return <div ref={place} />;
}
