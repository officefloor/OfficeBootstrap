// Calls to the back end's API, each under /api

export type Greeting = { message: string };

async function get<T>(path: string): Promise<T> {
  const response = await fetch(path, { headers: { Accept: 'application/json' } });
  if (!response.ok) {
    throw new Error(`${path} answered ${response.status}`);
  }
  return (await response.json()) as T;
}

/**
 * Sends a body to the back end, as JSON, answering what it responds with, or
 * nothing for 204. CloudFront signs each request to the back end, which needs
 * the SHA 256 of its body, so a POST or PUT without it is refused.
 */
export async function send<T>(method: 'POST' | 'PUT' | 'PATCH', path: string, data: unknown): Promise<T> {
  const body = JSON.stringify(data);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
  const sha256 = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const response = await fetch(path, {
    method,
    headers: { Accept: 'application/json', 'content-type': 'application/json', 'x-amz-content-sha256': sha256 },
    body,
    credentials: 'same-origin'
  });
  if (!response.ok) {
    throw new Error(`${path} answered ${response.status}`);
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export const greetingQuery = {
  queryKey: ['greeting'],
  queryFn: () => get<Greeting>('/api/greeting')
};

export type Person = { subject: string; username: string; groups: string[] };

/** The person signed in, or null when no one is. */
export const personQuery = {
  queryKey: ['person'],
  queryFn: async (): Promise<Person | null> => {
    const response = await fetch('/api/auth/me', { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    if (response.status === 401) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`/api/auth/me answered ${response.status}`);
    }
    return (await response.json()) as Person;
  }
};

export function signIn(username: string, password: string): Promise<Person> {
  return send<Person>('POST', '/api/auth/login', { username, password });
}

/** Sends the code to reset a forgotten password, to the email of the person named, once reCAPTCHA is passed. */
export function forgotPassword(username: string, captcha: string | null): Promise<unknown> {
  return send('POST', '/api/auth/password/forgot', { username, captcha });
}

/** Resets a forgotten password, with the code emailed. */
export function resetPassword(username: string, code: string, password: string): Promise<void> {
  return send<void>('POST', '/api/auth/password/reset', { username, code, password });
}
