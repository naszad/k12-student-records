'use client';

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <section className="rounded-lg border bg-white p-6" role="alert">
      <h1 className="text-lg font-semibold">Couldn’t load the records</h1>
      <p className="mt-2 text-sm text-gray-600">Check the database connection and try again.</p>
      <button type="button" onClick={reset} className="mt-4 rounded bg-blue-600 px-3 py-2 text-white">
        Try again
      </button>
    </section>
  );
}
