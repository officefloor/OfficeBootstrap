import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';

import { greetingQuery, personQuery } from '../api';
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
