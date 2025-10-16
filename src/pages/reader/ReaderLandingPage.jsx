// src/pages/reader/ReaderLandingPage.jsx
import * as React from 'react'
import { useNavigate } from 'react-router-dom'

const ReaderLandingPage = () => {
  const navigate = useNavigate()

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-purple-50 p-8">
      <header style={{ padding: 24 }}>
        <img
          src="/AlexandriaReviewLogo.jpg"
          alt="Alexandria Review"
          style={{ height: 80 }}
        />
      </header>

      <h1 className="text-3xl font-bold text-purple-800 mb-6">
        Reader Portal
      </h1>

      <p className="text-lg text-gray-700 mb-8 text-center max-w-md">
        Welcome to the Reader Portal. Here you’ll be able to explore published
        research, access open reviews, and discover new journals within the
        Alexandria Review ecosystem.
      </p>

      <div className="space-y-4 w-full max-w-xs">
        <button
          onClick={() => alert('Browse library coming soon!')}
          className="w-full py-3 px-6 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-lg shadow"
        >
          Browse Publications
        </button>

        <button
          onClick={() => alert('Search journals coming soon!')}
          className="w-full py-3 px-6 bg-purple-500 hover:bg-purple-600 text-white rounded-lg text-lg shadow"
        >
          Search Journals
        </button>

        {/* Return to Main Page button */}
        <button
          onClick={() => navigate('/')}
          className="w-full py-3 px-6 bg-gray-500 hover:bg-gray-600 text-white rounded-lg text-lg shadow mt-8"
        >
          Return to Main Page
        </button>
      </div>
    </div>
  )
}

export default ReaderLandingPage
