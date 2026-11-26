import { NavLink } from "react-router-dom";
import { useAuth } from "../context/AuthContext";

// Top bar shared by every logged-in page
const linkClass = ({ isActive }) =>
  `rounded-lg px-3 py-1.5 text-sm font-medium ${isActive ? "bg-ink text-white" : "text-slate hover:bg-paper"}`;

export default function AppHeader({ wide = false }) {
  const { student, logout } = useAuth();
  return (
    <header className="border-b border-line bg-white">
      <div className={`mx-auto flex items-center justify-between gap-4 py-4 ${wide ? "max-w-[1700px] px-4 sm:px-8" : "max-w-5xl px-6"}`}>
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-marigold font-display font-bold text-ink">R</span>
            <span className="hidden font-display text-lg font-bold sm:block">ResumeFit</span>
          </div>
          <nav className="flex gap-1">
            <NavLink to="/dashboard" className={linkClass}>Profile</NavLink>
            <NavLink to="/resumes" className={linkClass}>Resumes</NavLink>
            <NavLink to="/jobs" className={linkClass}>Jobs</NavLink>
            <NavLink to="/analyses" className={linkClass}>Compare</NavLink>
          </nav>
        </div>
        <div className="flex items-center gap-4">
          <span className="hidden text-sm text-slate md:block">{student.email}</span>
          <button onClick={logout} className="rounded-lg border border-line px-3.5 py-1.5 text-sm font-medium hover:bg-paper">
            Log out
          </button>
        </div>
      </div>
    </header>
  );
}
