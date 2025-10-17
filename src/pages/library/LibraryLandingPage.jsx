// src/pages/library/LibraryLandingPage.jsx
import * as React from 'react';
import { useNavigate } from 'react-router-dom';

export default function LibraryLandingPage() {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-sky-50 p-8">
      <header style={{ padding: 24 }}>
        <img
          src="/AlexandriaReviewLogo.jpg"
          alt="Alexandria Review"
          style={{ height: 80 }}
        />
      </header>

      <h1 className="text-4xl font-bold text-blue-800 mb-10">
        Library Portal
      </h1>

      <div className="space-y-6 w-full max-w-xs">
        <button
          onClick={() => navigate('/library/login')}
          className="w-full py-3 px-6 bg-black hover:bg-gray-900 text-white rounded-lg text-lg shadow"
        >
          Sign in
        </button>

        <button
          onClick={() => navigate('/library/register')}
          className="w-full py-3 px-6 bg-black hover:bg-gray-900 text-white rounded-lg text-lg shadow"
        >
          Register
        </button>

        <button
          onClick={() => navigate('/')}
          className="w-full py-3 px-6 bg-black hover:bg-gray-900 text-white rounded-lg text-lg shadow"
        >
          Return to Main Page
        </button>
      </div>
    </div>
  );
}
