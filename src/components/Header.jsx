// src/components/Header.jsx
import { Link } from "react-router-dom";

export default function Header({ showNav = false }) {
  return (
    <header className="w-full bg-white">
      <div
        className="flex items-center justify-between p-4"
        style={{ paddingLeft: "1cm", paddingRight: "1rem" }}
      >
        <Link to="/" className="flex items-center gap-3">
          <img
            src="/AlexandriaReviewLogo.jpg"
            alt="Alexandria Review"
            style={{ height: 80 }}
          />
        </Link>

        {showNav && (
          <nav className="flex items-center gap-4">
            {/* put any nav buttons/links here if you want them visible */}
          </nav>
        )}
      </div>
    </header>
  );
}
