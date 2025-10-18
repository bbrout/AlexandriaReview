// src/pages/library/LibraryLandingPage.jsx
import * as React from "react";
import { useNavigate } from "react-router-dom";

export default function LibraryLandingPage() {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-sky-50 p-8">
      <h1 className="text-2xl font-semibold mb-6">Library Portal</h1>

      <div className="space-y-6 w-full max-w-xs">
        <button
          onClick={() => navigate("/library/login")}
          className="w-full py-3 px-6 bg-green-600 hover:bg-green-700 text-white rounded-lg text-lg shadow"
        >
          Sign in
        </button>

        <button
          onClick={() => navigate("/library/register")}
          className="w-full py-3 px-6 bg-yellow-500 hover:bg-yellow-600 text-white rounded-lg text-lg shadow"
        >
          Register
        </button>

        <button
          onClick={() => navigate("/")}
          className="w-full py-3 px-6 bg-black hover:bg-gray-900 text-white rounded-lg text-lg shadow"
        >
          Return to Main Page
        </button>
      </div>
    </div>
  );
}
