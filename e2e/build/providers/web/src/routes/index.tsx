import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';

import { greetingQuery, personQuery } from '../api';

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
  if (person.isPending) {
    return null;
  }
  if (person.data) {
    return <p>Signed in as {person.data.username}</p>;
  }
  return (
    <p>
      <a href="/api/auth/login/google">Sign in with Google</a>{' '}
      <a href="/api/auth/login/facebook">Sign in with Facebook</a>
    </p>
  );
}
