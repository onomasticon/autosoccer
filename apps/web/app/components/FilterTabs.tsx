import { Link } from "react-router";

export interface FilterOption {
  label: string;
  to: string;
  active: boolean;
}

/**
 * A row of filter links (server-rendered: each is a plain link with its query, so it works without
 * JavaScript and can be shared). The current one is marked for assistive tech and shown as a skewed
 * lavender chip, the site's chip treatment.
 */
export function FilterTabs({ label, options }: { label: string; options: FilterOption[] }) {
  return (
    <nav aria-label={label}>
      <ul className="flex flex-wrap gap-2">
        {options.map((o) => (
          <li key={o.to}>
            <Link
              to={o.to}
              preventScrollReset
              aria-current={o.active ? "page" : undefined}
              className={`parallelogram inline-block px-3 py-1 font-semi text-sm font-bold uppercase tracking-wide ${
                o.active ? "bg-violet-deep text-white" : "bg-lavender text-ink hover:bg-lavender-strong"
              }`}
            >
              {o.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
