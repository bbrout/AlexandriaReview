// src/pages/library/LibraryLandingPage.jsx
import { Link } from "react-router-dom";

export default function LibraryLandingPage() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-sky-50 p-8">
      <h1 className="text-2xl font-semibold mb-6">Library Portal</h1>

      <div className="space-y-6 w-full max-w-xs">
        <Link
          to="/library/login"
          className="block w-full text-center py-3 px-6 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-lg shadow"
        >
          Sign in
        </Link>

        <Link
          to="/library/register"
          className="block w-full text-center py-3 px-6 bg-green-600 hover:bg-green-700 text-white rounded-lg text-lg shadow"
        >
          Register
        </Link>

        <Link
          to="/"
          className="block w-full text-center py-3 px-6 bg-black hover:bg-gray-900 text-white rounded-lg text-lg shadow"
        >
          Return to Main Page
        </Link>
      </div>
    </div>
  );
}
