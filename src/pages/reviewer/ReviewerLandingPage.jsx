// src/pages/ReviewerLandingPage.jsx
import React from "react";
import { useNavigate } from "react-router-dom";

const ReviewerLandingPage = () => {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-blue-50 px-4">
      <div className="bg-white p-8 rounded-lg shadow-md w-full max-w-md text-center">
        <h1 className="text-2xl font-bold text-blue-800 mb-4">Reviewer Portal</h1>
        <p className="mb-6 text-gray-700">
          Welcome to the Reviewer Portal. Return to the main page to register or log in.
        </p>
        <button
          onClick={() => navigate("/")}
          className="w-full py-2 px-4 bg-gray-500 hover:bg-gray-600 text-white rounded"
        >
          Return to Main Page
        </button>
      </div>
    </div>
  );
};

export default ReviewerLandingPage;
