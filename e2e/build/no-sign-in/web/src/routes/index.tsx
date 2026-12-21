import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';

import { greetingQuery } from '../api';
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
    </>
  );
}
