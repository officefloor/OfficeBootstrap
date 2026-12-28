import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';

import { Recaptcha } from '../Recaptcha';
import { forgotPassword, greetingQuery, personQuery, resetPassword, signIn } from '../api';

export const Route = createFileRoute('/')({
  component: Home
});

function Home() {
  const greeting = useQuery(greetingQuery);
  return (
    <>
      <h1>Your application</h1>
      {greeting.isPending && <p>Loading…</p>}
      {greeting.isError && <p role="alert">The application could not be reached. Please try again.</p>}
      {greeting.isSuccess && <p data-testid="greeting">{greeting.data.message}</p>}
      <SignIn />
    </>
  );
}

function SignIn() {
  const person = useQuery(personQuery);
  const client = useQueryClient();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [isRefused, setRefused] = useState(false);
  if (person.isPending) {
    return null;
  }
  if (person.data) {
    return <p>Signed in as {person.data.username}</p>;
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await signIn(username, password);
      setRefused(false);
      await client.invalidateQueries({ queryKey: personQuery.queryKey });
    } catch {
      setRefused(true);
    }
  };
  return (
    <>
    <form onSubmit={submit}>
      <label>
        User name <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" />
      </label>
      <label>
        Password{' '}
        <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" />
      </label>
      <button type="submit" data-action="sign in">
        Sign in
      </button>
      {isRefused && <p role="alert">That user name or password is not right.</p>}
    </form>
    <p>
      <a href="/api/auth/login/google">Sign in with Google</a>{' '}
      <a href="/api/auth/login/facebook">Sign in with Facebook</a>
    </p>
    <Forgotten />
    </>
  );
}

// Resets a forgotten password, with the code emailed
function Forgotten() {
  const [isOpen, setOpen] = useState(false);
  const [username, setUsername] = useState('');
  const [isSent, setSent] = useState(false);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  if (!isOpen) {
    return (
      <button type="button" onClick={() => setOpen(true)}>
        Forgot your password?
      </button>
    );
  }
  const send = async (event: FormEvent) => {
    event.preventDefault();
    await forgotPassword(username, captcha);
    setSent(true);
    setSaid('A code is sent to your email.');
  };
  const reset = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await resetPassword(username, code, password);
      setSaid('Your password is reset. Sign in with it.');
    } catch {
      setSaid('That code is not right.');
    }
  };
  return (
    <form aria-label="Reset your password" onSubmit={isSent ? reset : send}>
      <label>
        Your user name <input value={username} onChange={(event) => setUsername(event.target.value)} />
      </label>
      {!isSent && <Recaptcha onToken={setCaptcha} onFailed={() => setSaid('The check did not load.')} />}
      {isSent && (
        <>
          <label>
            Code <input value={code} onChange={(event) => setCode(event.target.value)} autoComplete="one-time-code" />
          </label>
          <label>
            New password{' '}
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" />
          </label>
        </>
      )}
      <button type="submit" disabled={!isSent && !captcha}>{isSent ? 'Reset my password' : 'Send me a code'}</button>
      {said && <p role="status">{said}</p>}
    </form>
  );
}
