import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useState, type FormEvent } from 'react';

import { greetingQuery, personQuery, signIn } from '../api';
import { PriceList } from '../price-list';

export const Route = createFileRoute('/')({
  component: Home
});

function Home() {
  const greeting = useQuery(greetingQuery);
  return (
    <>
      <h1>Welcome to the shop</h1>
      <PriceList />
      {greeting.isPending && <p>Loading…</p>}
      {greeting.isError && <p role="alert">Sorry, the shop can not be reached just now. Please try again soon.</p>}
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
  );
}
