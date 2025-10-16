// src/pages/MainPage.jsx
import * as React from 'react'
import { useNavigate } from 'react-router-dom'

const MainPage = () => {
  const navigate = useNavigate()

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
        Welcome to the Alexandria Review
      </h1>

      <div className="space-y-6 w-full max-w-xs">
        <button
          onClick={() => navigate('/author')}
          className="w-full py-3 px-6 bg-green-600 hover:bg-green-700 text-white rounded-lg text-lg shadow"
        >
          Author Portal
        </button>

        <button
          onClick={() => navigate('/reviewer')}
          className="w-full py-3 px-6 bg-yellow-500 hover:bg-yellow-600 text-white rounded-lg text-lg shadow"
        >
          Reviewer Portal
        </button>

        <button
          onClick={() => navigate('/library')}
          className="w-full py-3 px-6 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-lg shadow"
        >
          Library Portal
        </button>

        <button
          onClick={() => navigate('/reader')}
          className="w-full py-3 px-6 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-lg shadow"
        >
          Reader Portal
        </button>
      </div>
    </div>
  )
}

export default MainPage
