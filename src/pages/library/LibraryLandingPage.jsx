// src/pages/library/LibraryLandingPage.jsx
import { Link } from "react-router-dom";

export default function LibraryLandingPage() {
  return (
    <div className="p-6 max-w-xl mx-auto">
      <h1 className="text-2xl font-semibold mb-4">Library Portal</h1>
      <p className="mb-4">
        To continue, please sign in or create an account.
      </p>
      <div className="flex gap-4">
        <Link className="underline" to="/library/login">Sign in</Link>
        <Link className="underline" to="/library/register">Register</Link>
        <Link className="underline" to="/">Return to Main Page</Link>
      </div>
    </div>
  );
}
