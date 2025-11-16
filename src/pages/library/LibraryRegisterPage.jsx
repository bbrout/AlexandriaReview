// src/pages/library/LibraryRegisterPage.jsx
import React, { useState } from "react";
import { useNavigate, Link } from "react-router-dom";

const API = import.meta.env.VITE_API_BASE;

export default function LibraryRegisterPage() {
  const nav = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  // flag for "this email already exists"
  const [emailExists, setEmailExists] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    setMsg("");
    setEmailExists(false); // reset on each submit

    // Basic client-side checks before calling the API
    if (!password || !confirmPassword) {
      setMsg("Please enter your password twice.");
      return;
    }
    if (password !== confirmPassword) {
      setMsg("Passwords do not match. Please re-enter them.");
      return;
    }
    if (password.length < 8) {
      setMsg("Password should be at least 8 characters long.");
      return;
    }

    setBusy(true);
    try {
      const res = await fetch(`${API}/api/library-auth/register`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });

      // Friendly messages based on status codes
      if (res.status === 200) {
        const data = await res.json().catch(() => ({}));
        setMsg(
          data.message || "Check your inbox to verify your email."
        );
      } else if (res.status === 409) {
        // Email already registered
        setEmailExists(true);
        setMsg("That email is already registered.");
      } else if (res.status === 403) {
        setMsg(
          "This email is already registered but not verified. Please check your inbox for the verification link."
        );
      } else if (res.status === 400) {
        setMsg("Missing email or password.");
      } else {
        const text = await res.text().catch(() => "");
        setMsg(text || "Registration failed. Please try again.");
      }
    } catch (err) {
      setMsg("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-start p-6">
      <div className="w-full max-w-sm">
        <h1 className="text-xl font-semibold mb-4">
          Register library admin
        </h1>

        <form onSubmit={onSubmit} className="space-y-3">
          {/* Email */}
          <input
            className="w-full p-2 rounded border"
            placeholder="Email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />

          {/* Password + Confirm with show/hide toggle */}
          <div className="space-y-2">
            <div className="relative">
              <input
                className="w-full p-2 pr-20 rounded border"
                placeholder="Password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                className="absolute inset-y-0 right-0 px-3 text-xs text-gray-600 hover:text-gray-900"
              >
                {showPassword ? "Hide" : "Show"}
              </button>
            </div>

            <div className="relative">
              <input
                className="w-full p-2 pr-20 rounded border"
                placeholder="Confirm password"
                type={showPassword ? "text" : "password"}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
              />
            </div>

            <p className="text-xs text-gray-500">
              Use a strong password. You can tap &ldquo;Show&rdquo; to
              double-check what you’ve typed.
            </p>
          </div>

          <button
            disabled={busy}
            className="w-full py-3 px-6 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-lg shadow disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {busy ? "Sending…" : "Create account"}
          </button>

          {msg && <div className="text-sm mt-2">{msg}</div>}

          {emailExists && (
            <div className="mt-3">
              <button
                type="button"
                onClick={() => {
                  // “Return to registration” – effectively reloads this form
                  nav("/library/register");
                }}
                className="px-4 py-2 bg-gray-200 hover:bg-gray-300 rounded text-sm"
              >
                Return to registration
              </button>
            </div>
          )}

          <div className="text-sm mt-4">
            Already verified?{" "}
            <button
              type="button"
              className="underline"
              onClick={() => nav("/library/login")}
            >
              Continue to sign in
            </button>
          </div>

          <div className="text-sm mt-2">
            <Link className="underline" to="/">
              Return to Main Page
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}
