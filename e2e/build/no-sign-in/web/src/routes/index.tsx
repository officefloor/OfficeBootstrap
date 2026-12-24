import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';

import { greetingQuery } from '../api';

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
    </>
  );
}
